import { env } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MAX_DESTINATIONS_PER_DAY, MAX_ZONES_PER_USER } from '../src/worker/api/zones'
import { MAX_BODY_BYTES } from '../src/worker/lib/http'
import { quotaSubject } from '../src/worker/lib/quota'
import { runDailyPurge } from '../src/worker/maintenance'
import { TURNSTILE_VERIFY_URL } from '../src/worker/lib/turnstile'
import type { FakeCloudflare, FakeScenario } from './fake-cloudflare/handler'
import { APP, Browser, useFakeCloudflare } from './oauth-flow'

let seq = 0

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A limiter that says yes or no, and records the keys it is asked for. */
function limiter(success: boolean) {
  const keys: string[] = []
  const binding = {
    keys,
    limit: async ({ key }: { key: string }) => {
      keys.push(key)
      return { success }
    },
  }
  return binding as unknown as RateLimit & { keys: string[] }
}

async function signedIn(bindings: Env = env, scenario: FakeScenario = {}): Promise<{ fake: FakeCloudflare; browser: Browser }> {
  const fake = useFakeCloudflare({ ...scenario, sub: `hardening-${++seq}-${crypto.randomUUID()}` })
  const browser = new Browser(bindings)
  const callback = await browser.login(fake)
  expect(callback.status).toBe(302)
  return { fake, browser }
}

describe('per-IP limit (RL_IP)', () => {
  it('on /api answers 429 rate_limit.api with Retry-After; the key is the Cloudflare IP', async () => {
    const rl = limiter(false)
    const browser = new Browser({ ...env, RL_IP: rl })
    const response = await browser.fetch('/api/me', { headers: { 'cf-connecting-ip': '203.0.113.7' } })
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('60')
    expect(await response.json()).toMatchObject({ code: 'rate_limit.api' })
    expect(rl.keys).toEqual(['ip:203.0.113.7'])
  })

  it('on /auth (navigation) goes back to the SPA with ?auth_error=rate_limited', async () => {
    const browser = new Browser({ ...env, RL_IP: limiter(false) })
    const response = await browser.fetch('/auth/login')
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/?auth_error=rate_limited')
  })

  it('/healthz is not rate limited', async () => {
    const rl = limiter(false)
    const response = await new Browser({ ...env, RL_IP: rl }).fetch('/healthz')
    expect(response.status).toBe(200)
    expect(rl.keys).toEqual([])
  })
})

describe('sign-in limit (RL_LOGIN)', () => {
  it('an anonymous /auth/login over the limit goes back to the SPA without writing a state', async () => {
    const rl = limiter(false)
    const browser = new Browser({ ...env, RL_LOGIN: rl })
    const before = await env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_states').first<{ n: number }>()
    const response = await browser.fetch('/auth/login', { headers: { 'cf-connecting-ip': '203.0.113.9' } })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/?auth_error=rate_limited')
    expect(response.headers.get('retry-after')).toBe('60')
    expect(rl.keys).toEqual(['login:203.0.113.9'])
    const after = await env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_states').first<{ n: number }>()
    expect(after?.n).toBe(before?.n)
  })

  it('does not apply to reconnecting with a session', async () => {
    // Says yes to the first sign-in only.
    const keys: string[] = []
    const rl = { limit: async ({ key }: { key: string }) => ({ success: keys.push(key) === 1 }) } as unknown as RateLimit
    const { browser } = await signedIn({ ...env, RL_LOGIN: rl })
    const reconnect = await browser.fetch('/auth/login')
    expect(reconnect.headers.get('location')).not.toBe('/?auth_error=rate_limited')
    expect(keys).toHaveLength(1)
  })
})

describe('per-user limit (RL_USER)', () => {
  it('blocks authenticated mutations, not reads', async () => {
    const rl = limiter(false)
    const { browser } = await signedIn({ ...env, RL_USER: rl })
    expect((await browser.json('GET', '/api/zones')).status).toBe(200)
    const blocked = await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })
    expect(blocked.status).toBe(429)
    expect(blocked.body.code).toBe('rate_limit.api')
    expect(rl.keys).toHaveLength(1)
    expect(rl.keys[0]).toMatch(/^user:/)
  })
})

describe('body size cap', () => {
  it(`more than ${MAX_BODY_BYTES} bytes → 413 request.too_large, without reaching the route`, async () => {
    const { browser, fake } = await signedIn()
    const calls = fake.state.calls.length
    const response = await browser.json('POST', '/api/zones', { zoneId: 'zone_0001', padding: 'x'.repeat(MAX_BODY_BYTES) })
    expect(response.status).toBe(413)
    expect(response.body.code).toBe('request.too_large')
    expect(fake.state.calls.length).toBe(calls)
  })
})

describe('quotas in D1', () => {
  it(`zones: at most ${MAX_ZONES_PER_USER} per user; re-adding one they already have is allowed`, async () => {
    const { browser } = await signedIn()
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    const user = await env.DB.prepare('SELECT user_id FROM user_zones WHERE zone_id = ?1 ORDER BY added_at DESC LIMIT 1')
      .bind('zone_0001')
      .first<{ user_id: string }>()
    const userId = user!.user_id
    for (let i = 1; i < MAX_ZONES_PER_USER; i++) {
      await env.DB.prepare(`INSERT INTO user_zones (user_id, zone_id, account_id, zone_name, status, added_at) VALUES (?1, ?2, 'acc_0001', ?3, 'active', ?4)`)
        .bind(userId, `zone_extra_${i}`, `extra-${i}.example`, Date.now())
        .run()
    }
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    await env.DB.prepare('DELETE FROM user_zones WHERE user_id = ?1 AND zone_id = ?2').bind(userId, 'zone_0001').run()
    await env.DB.prepare(`INSERT INTO user_zones (user_id, zone_id, account_id, zone_name, status, added_at) VALUES (?1, 'zone_extra_last', 'acc_0001', 'last.example', 'active', ?2)`)
      .bind(userId, Date.now())
      .run()
    const blocked = await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })
    expect(blocked.status).toBe(409)
    expect(blocked.body).toMatchObject({ code: 'zone.limit_reached', params: { limit: MAX_ZONES_PER_USER } })
  })

  it('zones: parallel adds do not go past the limit', async () => {
    const zones = Array.from({ length: MAX_ZONES_PER_USER + 3 }, (_, i) => ({
      id: `zone_par_${i}`,
      name: `par-${i}.example`,
      accountId: 'acc_0001',
    }))
    const { browser } = await signedIn(env, { zones })
    const results = await Promise.all(zones.map((zone) => browser.json('POST', '/api/zones', { zoneId: zone.id })))
    expect(results.filter((result) => result.status === 200)).toHaveLength(MAX_ZONES_PER_USER)
    expect(results.filter((result) => result.body.code === 'zone.limit_reached')).toHaveLength(3)
  })

  it(`destinations: at most ${MAX_DESTINATIONS_PER_DAY} new ones in 24 h; the audit log stores the id, not the email`, async () => {
    const { browser } = await signedIn()
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    const created = await browser.json('POST', '/api/zones/zone_0001/addresses', { email: 'first@example.net' })
    expect(created.status).toBe(200)
    const row = await env.DB.prepare(`SELECT user_id, target FROM audit_log WHERE action = 'address.create' AND target = ?1`)
      .bind(created.body.result.id)
      .first<{ user_id: string; target: string }>()
    expect(row?.target).toBe(created.body.result.id)
    const audits = await env.DB.prepare(`SELECT target FROM audit_log WHERE user_id = ?1`).bind(row!.user_id).all<{ target: string | null }>()
    expect(JSON.stringify(audits.results)).not.toContain('@')

    // The quota is counted in quota_usage with the hash of the `sub`, without the email or the user id.
    const subject = await quotaSubject(env.DB, row!.user_id)
    const usage = await env.DB.prepare(`SELECT * FROM quota_usage WHERE subject = ?1`).bind(subject).all()
    expect(usage.results).toHaveLength(1)
    expect(JSON.stringify(usage.results)).not.toContain('@')
    expect(JSON.stringify(usage.results)).not.toContain(row!.user_id)

    for (let i = 1; i < MAX_DESTINATIONS_PER_DAY; i++) {
      await env.DB.prepare(`INSERT INTO quota_usage (subject, action, created_at) VALUES (?1, 'address.create', ?2)`).bind(subject, Date.now()).run()
    }
    const blocked = await browser.json('POST', '/api/zones/zone_0001/addresses', { email: 'second@example.net' })
    expect(blocked.status).toBe(429)
    expect(blocked.body).toMatchObject({ code: 'address.daily_limit', params: { limit: MAX_DESTINATIONS_PER_DAY } })

    // Those older than 24 h don't count (and the cron deletes them).
    await env.DB.prepare(`UPDATE quota_usage SET created_at = ?2 WHERE subject = ?1`).bind(subject, Date.now() - 25 * 60 * 60 * 1000).run()
    expect((await browser.json('POST', '/api/zones/zone_0001/addresses', { email: 'second@example.net' })).status).toBe(200)
    expect((await runDailyPurge(env.DB)).quotaUsage).toBeGreaterThanOrEqual(MAX_DESTINATIONS_PER_DAY)
  })

  it('destinations: deleting the account and signing in again does not reset the quota', async () => {
    const { fake, browser } = await signedIn()
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    for (let i = 0; i < MAX_DESTINATIONS_PER_DAY; i++) {
      expect((await browser.json('POST', '/api/zones/zone_0001/addresses', { email: `d${i}@example.net` })).status).toBe(200)
    }
    expect((await browser.json('POST', '/api/account/delete', { confirm: true })).status).toBe(200)

    const again = new Browser()
    expect((await again.login(fake)).status).toBe(302)
    expect((await again.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    const blocked = await again.json('POST', '/api/zones/zone_0001/addresses', { email: 'more@example.net' })
    expect([blocked.status, blocked.body.code]).toEqual([429, 'address.daily_limit'])
  })

  it('destinations: many concurrent requests do not exceed the quota', async () => {
    const { browser } = await signedIn()
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    const results = await Promise.all(
      Array.from({ length: MAX_DESTINATIONS_PER_DAY + 5 }, (_, i) => browser.json('POST', '/api/zones/zone_0001/addresses', { email: `p${i}@example.net` })),
    )
    expect(results.filter((result) => result.status === 200)).toHaveLength(MAX_DESTINATIONS_PER_DAY)
    expect(results.filter((result) => result.status === 429)).toHaveLength(5)
  })

  it('destinations: a 5xx keeps the reservation (Cloudflare may have created it)', async () => {
    const { browser } = await signedIn()
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    const upstream = globalThis.fetch
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/email/routing/addresses')) {
        return Promise.resolve(Response.json({ success: false, errors: [{ code: 10000, message: 'boom' }] }, { status: 500 }))
      }
      return upstream(request)
    })
    const failed = await browser.json('POST', '/api/zones/zone_0001/addresses', { email: 'flaky@example.net' })
    expect(failed.status).toBeGreaterThanOrEqual(500)
    const user = await env.DB.prepare('SELECT user_id FROM user_zones WHERE zone_id = ?1 ORDER BY added_at DESC LIMIT 1').bind('zone_0001').first<{ user_id: string }>()
    const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM quota_usage WHERE subject = ?1').bind(await quotaSubject(env.DB, user!.user_id)).first<{ n: number }>()
    expect(used?.n).toBe(1)
  })

  it('destinations: if Cloudflare does not create it, no quota is spent', async () => {
    const { browser } = await signedIn()
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    const invalid = await browser.json('POST', '/api/zones/zone_0001/addresses', { email: 'not-an-email' })
    expect(invalid.status).toBe(400)
    const user = await env.DB.prepare('SELECT user_id FROM user_zones WHERE zone_id = ?1 ORDER BY added_at DESC LIMIT 1').bind('zone_0001').first<{ user_id: string }>()
    const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM quota_usage WHERE subject = ?1').bind(await quotaSubject(env.DB, user!.user_id)).first<{ n: number }>()
    expect(used?.n).toBe(0)
  })
})

/** Fake siteverify: accepts `good-token` with the `login` action, solved on the app host. */
function stubSiteverify(
  answer: (token: string) => { success: boolean; action?: string; hostname?: string } | 'down' = (token) => ({
    success: token === 'good-token',
    action: 'login',
    hostname: new URL(APP).hostname,
  }),
) {
  const seen: Array<{ secret: string; response: string; remoteip: string | null }> = []
  const original = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.url !== TURNSTILE_VERIFY_URL) return original(request)
    const form = await request.formData()
    const token = String(form.get('response'))
    seen.push({ secret: String(form.get('secret')), response: token, remoteip: form.get('remoteip') as string | null })
    const result = answer(token)
    return result === 'down' ? new Response('nope', { status: 503 }) : Response.json(result)
  })
  return seen
}

describe('Turnstile (behind a flag)', () => {
  const on = { ...env, TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET: 'turnstile-secret' } as unknown as Env

  it('off (default): /api/config says so and login asks for nothing', async () => {
    const browser = new Browser()
    expect(await (await browser.fetch('/api/config')).json()).toEqual({ result: { turnstileSiteKey: null } })
    const login = await browser.fetch('/auth/login')
    expect(login.headers.get('location')).toMatch(/^https:\/\/dash\.cloudflare\.test\//)
  })

  it('on: without a token or with a bad one → ?auth_error=challenge; with a good one, to Cloudflare', async () => {
    const seen = stubSiteverify()
    const browser = new Browser(on)
    expect(await (await browser.fetch('/api/config')).json()).toEqual({ result: { turnstileSiteKey: 'site-key' } })

    expect((await browser.fetch('/auth/login')).headers.get('location')).toBe('/?auth_error=challenge')
    expect((await browser.fetch('/auth/login?cf_turnstile=bad-token')).headers.get('location')).toBe('/?auth_error=challenge')
    const ok = await browser.fetch('/auth/login?cf_turnstile=good-token&return_to=%2Fbuy', { headers: { 'cf-connecting-ip': '198.51.100.4' } })
    expect(ok.headers.get('location')).toMatch(/^https:\/\/dash\.cloudflare\.test\//)
    expect(seen.map((call) => call.response)).toEqual(['bad-token', 'good-token'])
    expect(seen[1]).toEqual({ secret: 'turnstile-secret', response: 'good-token', remoteip: '198.51.100.4' })
  })

  it('with a session (Reconnect) no token is needed', async () => {
    const siteverify = stubSiteverify()
    const fake = useFakeCloudflare({ sub: `hardening-${++seq}-${crypto.randomUUID()}` })
    const browser = new Browser()
    await browser.login(fake)
    const reconnect = await new Browser(on).fetch('/auth/login', { headers: { cookie: [...browser.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } })
    expect(reconnect.headers.get('location')).toMatch(/^https:\/\/dash\.cloudflare\.test\//)
    expect(siteverify).toEqual([])
  })

  it('a token for another action is rejected', async () => {
    stubSiteverify(() => ({ success: true, action: 'signup', hostname: new URL(APP).hostname }))
    const response = await new Browser(on).fetch('/auth/login?cf_turnstile=good-token')
    expect(response.headers.get('location')).toBe('/?auth_error=challenge')
  })

  it('a token solved on another hostname is rejected', async () => {
    stubSiteverify(() => ({ success: true, action: 'login', hostname: 'elsewhere.example' }))
    const response = await new Browser(on).fetch('/auth/login?cf_turnstile=good-token')
    expect(response.headers.get('location')).toBe('/?auth_error=challenge')
  })

  it('fails closed: without a secret or with siteverify down, nobody gets in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubSiteverify(() => 'down')
    const noSecret = { ...env, TURNSTILE_SITE_KEY: 'site-key' } as unknown as Env
    expect((await new Browser(noSecret).fetch('/auth/login?cf_turnstile=good-token')).headers.get('location')).toBe('/?auth_error=challenge')
    expect((await new Browser(on).fetch('/auth/login?cf_turnstile=good-token')).headers.get('location')).toBe('/?auth_error=challenge')
    vi.restoreAllMocks()
  })
})
