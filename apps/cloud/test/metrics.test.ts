import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchAccountUsage } from '../src/worker/lib/cf-analytics'
import { countRequest, FREE_QUOTAS, resetRequestCounter, runDailyMetrics, utcDay } from '../src/worker/metrics'
import { createUser } from './helpers'
import { useFakeCloudflare } from './oauth-flow'

const DAY_MS = 24 * 60 * 60 * 1000

async function metric(day: string, name: string): Promise<number | null> {
  const row = await env.DB.prepare('SELECT value FROM daily_metrics WHERE day = ?1 AND metric = ?2').bind(day, name).first<{ value: number }>()
  return row?.value ?? null
}

beforeEach(async () => {
  resetRequestCounter()
  await env.DB.prepare('DELETE FROM daily_metrics').run()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('request counter', () => {
  it('flushes to D1 every 50 requests (not on each one)', async () => {
    const now = Date.parse('2031-03-04T10:00:00Z')
    const writes: Array<Promise<void>> = []
    for (let i = 0; i < 49; i++) {
      const write = countRequest(env.DB, now + i)
      if (write) writes.push(write)
    }
    expect(writes).toHaveLength(0)
    writes.push(countRequest(env.DB, now + 50)!)
    await Promise.all(writes)
    expect(await metric('2031-03-04', 'worker.requests')).toBe(50)
  })

  it('flushes after a minute and, when the UTC day changes, pending counts go to their own day', async () => {
    const start = Date.parse('2031-03-04T23:59:00Z')
    expect(countRequest(env.DB, start)).toBeNull()
    expect(countRequest(env.DB, start + 1000)).toBeNull()
    await countRequest(env.DB, start + 61_000)
    expect(await metric('2031-03-04', 'worker.requests')).toBe(2)
    expect(await metric('2031-03-05', 'worker.requests')).toBe(1)
  })

  it('counts website host requests in the total and on their own', async () => {
    const start = Date.parse('2031-03-06T10:00:00Z')
    expect(countRequest(env.DB, start, true)).toBeNull()
    expect(countRequest(env.DB, start + 1000)).toBeNull()
    await countRequest(env.DB, start + 61_000, true)
    expect(await metric('2031-03-06', 'worker.requests')).toBe(3)
    expect(await metric('2031-03-06', 'worker.requests.site')).toBe(2)
  })
})

describe('runDailyMetrics (cron)', () => {
  it('stores the metrics of the previous day (UTC) and does not warn below 60 %', async () => {
    const now = Date.parse('2031-03-05T03:17:00Z')
    const yesterday = Date.parse('2031-03-04T12:00:00Z')
    const userId = await createUser(yesterday)
    await env.DB.prepare(`INSERT INTO audit_log (user_id, action, outcome, created_at) VALUES (?1, 'auth.login', 'ok', ?2), (?1, 'auth.login', 'ok', ?3)`)
      .bind(userId, yesterday, now)
      .run()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const summary = await runDailyMetrics(env.DB, now)
    expect(summary.day).toBe('2031-03-04')
    expect(summary.warnings).toEqual([])
    expect(await metric('2031-03-04', 'users.new')).toBeGreaterThanOrEqual(1)
    expect(await metric('2031-03-04', 'auth.logins')).toBe(1)
    expect(await metric('2031-03-04', 'd1.size_bytes')).toBeGreaterThan(0)
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns at 60 % of a free quota (log and quota.*.percent row)', async () => {
    const now = Date.parse('2031-03-05T03:17:00Z')
    await env.DB.prepare(`INSERT INTO daily_metrics (day, metric, value) VALUES ('2031-03-04', 'worker.requests', ?1)`)
      .bind(Math.ceil(FREE_QUOTAS['worker.requests'] * 0.61))
      .run()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const summary = await runDailyMetrics(env.DB, now)
    expect(summary.warnings).toEqual(['worker.requests'])
    expect(await metric('2031-03-04', 'quota.worker.requests.percent')).toBe(61)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({ level: 'warn', event: 'quota.warning', metric: 'worker.requests', percent: 61 })
  })

  it('purges metrics older than 400 days', async () => {
    const now = Date.parse('2031-03-05T03:17:00Z')
    const old = utcDay(now - 401 * DAY_MS)
    const recent = utcDay(now - 300 * DAY_MS)
    await env.DB.prepare(`INSERT INTO daily_metrics (day, metric, value) VALUES (?1, 'users.total', 1), (?2, 'users.total', 2)`).bind(old, recent).run()
    await runDailyMetrics(env.DB, now)
    expect(await metric(old, 'users.total')).toBeNull()
    expect(await metric(recent, 'users.total')).toBe(2)
  })
})

describe('account usage (GraphQL analytics API, optional)', () => {
  const TOKEN = 'fake-analytics-token'
  const ACCOUNT = 'acc-analytics-1'
  const configured = { CF_API_BASE: env.CF_API_BASE, CF_ANALYTICS_TOKEN: TOKEN, CF_ANALYTICS_ACCOUNT_ID: ACCOUNT }
  const usage = { rowsRead: 1_200_000, rowsWritten: 70_000, doRequests: 900, workerRequests: 4_000 }
  const now = Date.parse('2031-03-05T03:17:00Z')

  it('without the secrets it does not call the API and metrics stay as before', async () => {
    const fake = useFakeCloudflare({ analytics: { token: TOKEN, accountId: ACCOUNT, usage } })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await fetchAccountUsage({ CF_API_BASE: env.CF_API_BASE }, '2031-03-04')).toBeNull()
    expect(await fetchAccountUsage({ ...configured, CF_ANALYTICS_ACCOUNT_ID: '' }, '2031-03-04')).toBeNull()
    expect(fake.state.analyticsQueries).toEqual([])

    const summary = await runDailyMetrics(env.DB, now, (day) => fetchAccountUsage({ CF_API_BASE: env.CF_API_BASE }, day))
    expect(summary.metrics['account.d1.rows_read']).toBeUndefined()
    expect(await metric('2031-03-04', 'account.d1.rows_read')).toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })

  it('with the secrets it stores D1 rows, Durable Object requests and Workers requests of the previous day', async () => {
    const fake = useFakeCloudflare({ analytics: { token: TOKEN, accountId: ACCOUNT, usage } })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const summary = await runDailyMetrics(env.DB, now, (day) => fetchAccountUsage(configured, day))
    expect(fake.state.analyticsQueries).toEqual([{ account: ACCOUNT, day: '2031-03-04', start: '2031-03-04T00:00:00Z', end: '2031-03-04T23:59:59Z' }])
    expect(await metric('2031-03-04', 'account.d1.rows_read')).toBe(1_200_000)
    expect(await metric('2031-03-04', 'account.d1.rows_written')).toBe(70_000)
    expect(await metric('2031-03-04', 'account.do.requests')).toBe(900)
    expect(await metric('2031-03-04', 'account.worker.requests')).toBe(4_000)
    // 70,000 of 100,000 rows written: 70 % → warning; 1.2 M of 5 M read (24 %), no.
    expect(summary.warnings).toEqual(['account.d1.rows_written'])
    expect(await metric('2031-03-04', 'quota.account.d1.rows_written.percent')).toBe(70)
  })

  it('a day without data is zeros, not a failure', async () => {
    useFakeCloudflare({ analytics: { token: TOKEN, accountId: ACCOUNT } })
    expect(await fetchAccountUsage(configured, '2031-03-04')).toEqual({
      'account.d1.rows_read': 0,
      'account.d1.rows_written': 0,
      'account.do.requests': 0,
      'account.worker.requests': 0,
    })
  })

  it('rejected token, GraphQL errors, another account or network down → null, a warning without secrets and the cron carries on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    useFakeCloudflare({ analytics: { token: 'other-token', accountId: ACCOUNT, usage } })
    expect(await fetchAccountUsage(configured, '2031-03-04')).toBeNull()
    vi.unstubAllGlobals()
    useFakeCloudflare({ analytics: { token: TOKEN, accountId: ACCOUNT, usage, graphqlError: true } })
    expect(await fetchAccountUsage(configured, '2031-03-04')).toBeNull()
    vi.unstubAllGlobals()
    useFakeCloudflare({ analytics: { token: TOKEN, accountId: 'other-account', usage } })
    expect(await fetchAccountUsage(configured, '2031-03-04')).toBeNull()
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('network down')))
    const summary = await runDailyMetrics(env.DB, now, (day) => fetchAccountUsage(configured, day))
    expect(summary.day).toBe('2031-03-04')
    expect(await metric('2031-03-04', 'users.total')).not.toBeNull()

    const lines = warn.mock.calls.map((call) => String(call[0]))
    expect(lines).toHaveLength(4)
    for (const line of lines) {
      expect(JSON.parse(line)).toMatchObject({ event: 'analytics.failed', day: '2031-03-04' })
      expect(line).not.toContain(TOKEN)
      expect(line).not.toContain(ACCOUNT)
    }
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ cfStatus: 403 })
    expect(JSON.parse(lines[3] ?? '')).toMatchObject({ errorName: 'TypeError' })
  })
})
