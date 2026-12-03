import { afterEach, describe, expect, it, vi } from 'vitest'

import { logEvent, sanitize } from '../src/worker/lib/log'
import type { FakeCloudflare } from './fake-cloudflare/handler'
import { Browser, useSplitCloudflare } from './oauth-flow'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Everything written to the console while `run` runs. */
async function captureConsole(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = []
  const record = (...args: unknown[]) => {
    lines.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg, Object.getOwnPropertyNames(arg ?? {})))).join(' '))
  }
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation(record)
  await run()
  return lines
}

describe('sanitize', () => {
  it('drops fields that are not on the allowlist', () => {
    expect(sanitize('api.error', { status: 500, email: 'ana@example.com', token: 'x', body: '{}' })).toEqual({ event: 'api.error', status: 500 })
  })

  it('replaces with [redacted] text that is not "machine-like": emails, spaces, queries, tokens', () => {
    const entry = sanitize('api.error', {
      code: 'ana@example.com',
      errorName: 'Something went wrong',
      route: '/auth/callback?code=abc&state=def',
      cfCode: 'Zx9kLmN0pQrStUvWxYz0123456789abcdefGHIJ',
    })
    expect(entry).toEqual({ event: 'api.error', code: '[redacted]', errorName: '[redacted]', route: '[redacted]', cfCode: '[redacted]' })
  })

  it('lets codes, Hono routes, numbers and booleans through', () => {
    expect(sanitize('api.error', { route: '/api/zones/:zoneId/rules', code: 'cloudflare.generic', cfStatus: 502, cfCode: 10000, failed: 0 })).toEqual({
      event: 'api.error',
      route: '/api/zones/:zoneId/rules',
      code: 'cloudflare.generic',
      cfStatus: 502,
      cfCode: 10000,
      failed: 0,
    })
  })

  it('an event containing data is redacted entirely', () => {
    expect(sanitize('login ana@example.com').event).toBe('[redacted]')
  })

  it('logEvent writes one JSON line with the level', async () => {
    const lines = await captureConsole(async () => logEvent('warn', 'quota.warning', { metric: 'worker_requests', percent: 61, secret: 'nope' }))
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] ?? '')).toEqual({ level: 'warn', event: 'quota.warning', metric: 'worker_requests', percent: 61 })
  })
})

describe('logs of a full session', () => {
  it('no tokens, callback code, session, emails or Cloudflare text reach the console', async () => {
    const LEAKY_EMAIL = 'leak-me@example.com'
    let fake: FakeCloudflare | null = null
    // The API is the fake, except for creating a destination: Cloudflare answers garbage with the email inside
    // (core turns it into a 502 and, by default, would write it with `console.error`).
    fake = useSplitCloudflare((input, init) => {
      const request = new Request(input, init)
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/email/routing/addresses')) {
        return Promise.resolve(new Response(`upstream exploded for ${LEAKY_EMAIL}`, { status: 200 }))
      }
      return fake!.fetch(request)
    })
    const browser = new Browser()
    const secrets: string[] = [LEAKY_EMAIL]

    const lines = await captureConsole(async () => {
      const login = await browser.fetch('/auth/login')
      const authorize = new URL(login.headers.get('location') ?? '')
      secrets.push(authorize.searchParams.get('state') ?? 'missing-state')
      const consent = await fake!.fetch(new Request(authorize))
      const callback = new URL(consent.headers.get('location') ?? '')
      secrets.push(callback.searchParams.get('code') ?? 'missing-code')
      expect((await browser.fetch(`${callback.pathname}${callback.search}`)).status).toBe(302)

      expect((await browser.json('GET', '/api/me')).status).toBe(200)
      expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
      const created = await browser.json('POST', '/api/zones/zone_0001/addresses', { email: LEAKY_EMAIL })
      expect(created.status).toBeGreaterThanOrEqual(500)
      expect(JSON.stringify(created.body)).not.toContain(LEAKY_EMAIL)
    })

    for (const token of fake.state.accessTokens.keys()) secrets.push(token)
    for (const token of fake.state.refreshTokens.keys()) secrets.push(token)
    for (const cookie of browser.cookies.values()) secrets.push(cookie)
    expect(secrets.length).toBeGreaterThan(4)

    const output = lines.join('\n')
    for (const secret of secrets) expect(output).not.toContain(secret)
    expect(output).not.toContain('upstream exploded')

    // And what does get written is the error, with its allowed fields.
    const errors = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((entry) => entry.event === 'api.error')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ level: 'error', route: '/api/zones/:zoneId/addresses', method: 'POST', status: 502, errorName: 'CloudflareApiError' })
  })
})
