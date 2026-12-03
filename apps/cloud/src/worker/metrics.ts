// Daily metrics (`daily_metrics`) and a warning at 60 % of the free quotas (free plan quotas).
//
// What is measured, without writing to D1 on every request:
//   - `worker.requests`: requests that reach the Worker, on both hosts (the `run_worker_first`
//     routes; everything else is served by Static Assets, which does not count), and
//     `worker.requests.site`, the share of them on the website host. In-memory counters per
//     isolate, flushed to D1 every `FLUSH_EVERY` requests or `FLUSH_MS`, with an UPSERT
//     `value = value + n`. If Cloudflare recycles the isolate before flushing, at most those are
//     lost: they are lower bounds.
//   - in the cron, for the previous day (UTC, like Cloudflare's quotas): users, sign-ups, logins,
//     zones, connections, sessions, destinations created, purchases and the D1 size.
// What CANNOT be measured from inside (D1 rows read/written, Durable Object requests and the
// requests of every Worker in the account) comes from Cloudflare's analytics API
// (`lib/cf-analytics.ts`), only if its optional secrets are set; otherwise those metrics are not stored.
//
// Warning: if a metric with a quota goes over 60 %, `logEvent('warn', 'quota.warning')` and a row
// `quota.<metric>.percent` in `daily_metrics`. Routine maintenance reviews them.

import type { AccountUsage } from './lib/cf-analytics'
import { logEvent } from './lib/log'

/**
 * Free plan quotas (2026-12). The `account.*` ones cover the whole account and are only measured
 * with the analytics API; `worker.requests` is this Worker's lower bound (own counter).
 */
export const FREE_QUOTAS = {
  'worker.requests': 100_000,
  'd1.size_bytes': 500 * 1024 * 1024,
  'account.worker.requests': 100_000,
  'account.d1.rows_read': 5_000_000,
  'account.d1.rows_written': 100_000,
  'account.do.requests': 100_000,
} as const

type QuotaMetric = keyof typeof FREE_QUOTAS

/** Account usage on a UTC day (the analytics API), or null if there is none. */
export type AccountUsageSource = (day: string) => Promise<AccountUsage | null>

export const QUOTA_WARNING_PERCENT = 60
export const METRICS_RETENTION_DAYS = 400

const FLUSH_EVERY = 50
const FLUSH_MS = 60_000
const DAY_MS = 24 * 60 * 60 * 1000

/** UTC day (`2026-12-02`) of an instant. */
export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

export async function addMetric(db: D1Database, day: string, metric: string, value: number): Promise<void> {
  await db
    .prepare('INSERT INTO daily_metrics (day, metric, value) VALUES (?1, ?2, ?3) ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value')
    .bind(day, metric, value)
    .run()
}

async function setMetric(db: D1Database, day: string, metric: string, value: number): Promise<void> {
  await db
    .prepare('INSERT INTO daily_metrics (day, metric, value) VALUES (?1, ?2, ?3) ON CONFLICT (day, metric) DO UPDATE SET value = excluded.value')
    .bind(day, metric, value)
    .run()
}

// --- Request counter (per isolate) -------------------------------------------------------------

const pending = new Map<string, number>()
let pendingDay = ''
let lastFlush = 0

function flushPending(db: D1Database, day: string): Array<Promise<void>> {
  const writes = [...pending].filter(([, count]) => count > 0).map(([metric, count]) => addMetric(db, day, metric, count))
  pending.clear()
  return writes
}

/**
 * Counts a request (`site`: it came in on the website host). Returns the D1 writes when it is time
 * to flush (for `ctx.waitUntil`), or null. When the UTC day changes, whatever is pending is flushed
 * into its own day.
 */
export function countRequest(db: D1Database, now = Date.now(), site = false): Promise<void> | null {
  const day = utcDay(now)
  const flushes: Array<Promise<void>> = []
  if (pendingDay && pendingDay !== day) flushes.push(...flushPending(db, pendingDay))
  pendingDay = day
  pending.set('worker.requests', (pending.get('worker.requests') ?? 0) + 1)
  if (site) pending.set('worker.requests.site', (pending.get('worker.requests.site') ?? 0) + 1)
  if (lastFlush === 0) lastFlush = now
  if ((pending.get('worker.requests') ?? 0) >= FLUSH_EVERY || now - lastFlush >= FLUSH_MS) {
    flushes.push(...flushPending(db, day))
    lastFlush = now
  }
  return flushes.length ? Promise.all(flushes).then(() => undefined) : null
}

/** Tests only: resets the isolate's counter. */
export function resetRequestCounter(): void {
  pending.clear()
  pendingDay = ''
  lastFlush = 0
}

// --- Cron ------------------------------------------------------------------------------------------

export type MetricsSummary = { day: string; metrics: Record<string, number>; warnings: string[] }

/** Metrics for the UTC day before `now`, quota warnings and purge of old ones. */
export async function runDailyMetrics(db: D1Database, now = Date.now(), accountUsage: AccountUsageSource = async () => null): Promise<MetricsSummary> {
  const day = utcDay(now - DAY_MS)
  const from = Date.parse(`${day}T00:00:00.000Z`)
  const to = from + DAY_MS

  const count = async (sql: string, ...params: unknown[]) => {
    const row = await db.prepare(sql).bind(...params).first<{ n: number }>()
    return row?.n ?? 0
  }
  const audited = (action: string) => count('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?1 AND created_at >= ?2 AND created_at < ?3', action, from, to)

  const sizeProbe = await db.prepare('SELECT 1').run()
  const metrics: Record<string, number> = {
    'users.total': await count('SELECT COUNT(*) AS n FROM users'),
    'users.new': await count('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?1 AND created_at < ?2', from, to),
    'auth.logins': await count(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auth.login' AND outcome = 'ok' AND created_at >= ?1 AND created_at < ?2`, from, to),
    'connections.active': await count(`SELECT COUNT(*) AS n FROM cf_connections WHERE status = 'active'`),
    'sessions.total': await count('SELECT COUNT(*) AS n FROM sessions'),
    'zones.total': await count('SELECT COUNT(*) AS n FROM user_zones'),
    'addresses.created': await audited('address.create'),
    'purchases.submitted': await count('SELECT COUNT(*) AS n FROM domain_purchases WHERE submitted_at >= ?1 AND submitted_at < ?2', from, to),
    'd1.size_bytes': sizeProbe.meta.size_after ?? 0,
  }
  // Optional: without secrets or if the API fails, null and none of this is stored.
  const account = await accountUsage(day)
  if (account) Object.assign(metrics, account)
  for (const [metric, value] of Object.entries(metrics)) await setMetric(db, day, metric, value)

  // The day's requests are already in the table (`countRequest` flushes them).
  const requests = await db.prepare(`SELECT value FROM daily_metrics WHERE day = ?1 AND metric = 'worker.requests'`).bind(day).first<{ value: number }>()
  const usage: Partial<Record<QuotaMetric, number>> = { ...account, 'worker.requests': requests?.value ?? 0, 'd1.size_bytes': metrics['d1.size_bytes'] ?? 0 }

  const warnings: string[] = []
  for (const [metric, limit] of Object.entries(FREE_QUOTAS) as Array<[QuotaMetric, number]>) {
    const value = usage[metric]
    if (value === undefined) continue
    const percent = Math.round((value / limit) * 100)
    if (percent < QUOTA_WARNING_PERCENT) continue
    warnings.push(metric)
    await setMetric(db, day, `quota.${metric}.percent`, percent)
    logEvent('warn', 'quota.warning', { day, metric, value, limit, percent })
  }

  const cutoff = utcDay(now - METRICS_RETENTION_DAYS * DAY_MS)
  await db.prepare('DELETE FROM daily_metrics WHERE day < ?1').bind(cutoff).run()
  return { day, metrics: { ...metrics, 'worker.requests': requests?.value ?? 0 }, warnings }
}
