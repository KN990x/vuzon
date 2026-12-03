import { env } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { getTokenCrypto } from '../src/worker/crypto/token-crypto'
import { Browser, useFakeCloudflare } from './oauth-flow'

let seq = 0

afterEach(() => {
  vi.unstubAllGlobals()
})

const USER_TABLES = ['cf_connections', 'user_zones', 'sessions', 'oauth_states', 'audit_log', 'domain_purchases'] as const

async function rowsFor(userId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of USER_TABLES) {
    const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?1`).bind(userId).first<{ n: number }>()
    counts[table] = row?.n ?? 0
  }
  return counts
}

describe('POST /api/account/delete ("Delete my account")', () => {
  it('revokes in Cloudflare and deletes the user and everything theirs in cascade, without touching their aliases', async () => {
    const sub = `delete-${++seq}-${crypto.randomUUID()}`
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    const otherDevice = new Browser()
    await browser.login(fake)
    await otherDevice.login(fake)
    const user = await env.DB.prepare('SELECT id FROM users WHERE cf_user_id = ?1').bind(sub).first<{ id: string }>()
    const userId = user!.id

    // Something in every table: zone, destination (audit), a half-done upgrade and a purchase.
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_0001' })).status).toBe(200)
    expect((await browser.json('POST', '/api/zones/zone_0001/addresses', { email: 'dest@example.net' })).status).toBe(200)
    expect((await browser.fetch('/auth/upgrade?scope=registrar')).status).toBe(302)
    await env.DB.prepare(
      `INSERT INTO domain_purchases (id, user_id, account_id, domain, currency, registration_amount, renewal_amount, idempotency_key, state, created_at, updated_at)
       VALUES (?1, ?2, 'acc_0001', 'bought.example', 'USD', '10.00', '10.00', ?3, 'succeeded', ?4, ?4)`,
    )
      .bind(crypto.randomUUID(), userId, crypto.randomUUID(), Date.now())
      .run()
    const before = await rowsFor(userId)
    for (const table of USER_TABLES) expect(before[table], table).toBeGreaterThan(0)

    const connection = await env.DB.prepare('SELECT id, refresh_token_enc FROM cf_connections WHERE user_id = ?1')
      .bind(userId)
      .first<{ id: string; refresh_token_enc: string }>()
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    const refresh = await tokenCrypto.decrypt(connection!.refresh_token_enc, { table: 'cf_connections', rowId: connection!.id, userId, field: 'refresh_token' })
    const callsBefore = fake.state.calls.length

    const response = await browser.json('POST', '/api/account/delete', { confirm: true })
    expect(response).toEqual({ status: 200, body: { ok: true, result: { revoked: true } } })

    expect(fake.state.refreshTokens.get(refresh)?.revoked).toBe(true)
    expect(await env.DB.prepare('SELECT id FROM users WHERE id = ?1').bind(userId).first()).toBeNull()
    expect(await rowsFor(userId)).toEqual(Object.fromEntries(USER_TABLES.map((table) => [table, 0])))
    // In Cloudflare only the tokens are revoked: not a single API call (aliases, destinations, zones).
    expect(fake.state.calls.slice(callsBefore).filter((call) => !call.path.startsWith('/oauth2/'))).toEqual([])
    expect(browser.cookies.has('__Host-vuzon_session')).toBe(false)
    expect((await otherDevice.fetch('/api/me')).status).toBe(401)

    const trace = await env.DB.prepare(`SELECT user_id, target FROM audit_log WHERE action = 'account.delete' ORDER BY id DESC LIMIT 1`).first<{
      user_id: string | null
      target: string | null
    }>()
    expect(trace).toEqual({ user_id: null, target: null })

    // Signing in again creates a new user, with nothing from before.
    await browser.login(fake)
    const again = await env.DB.prepare('SELECT id FROM users WHERE cf_user_id = ?1').bind(sub).first<{ id: string }>()
    expect(again?.id).not.toBe(userId)
    expect((await browser.json('GET', '/api/zones')).body.result).toEqual([])
  })

  it('without `confirm: true` deletes nothing (400 account.delete_unconfirmed)', async () => {
    const sub = `delete-${++seq}-${crypto.randomUUID()}`
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    for (const body of [undefined, {}, { confirm: 'yes' }]) {
      const response = await browser.json('POST', '/api/account/delete', body)
      expect(response.status).toBe(400)
      expect(response.body.code).toBe('account.delete_unconfirmed')
    }
    expect((await browser.fetch('/api/me')).status).toBe(200)
  })

  it('without a session, 401; from another origin, 403 (CSRF)', async () => {
    const browser = new Browser()
    expect((await browser.json('POST', '/api/account/delete', { confirm: true })).status).toBe(401)
    const crossSite = await browser.fetch('/api/account/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ confirm: true }),
    })
    expect(crossSite.status).toBe(403)
  })

  it('still revokes the access token when revoking the refresh token fails', async () => {
    const sub = `delete-${++seq}-${crypto.randomUUID()}`
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    const connection = await env.DB.prepare(
      'SELECT c.id, c.user_id, c.access_token_enc FROM cf_connections c JOIN users u ON u.id = c.user_id WHERE u.cf_user_id = ?1',
    )
      .bind(sub)
      .first<{ id: string; user_id: string; access_token_enc: string }>()
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    const access = await tokenCrypto.decrypt(connection!.access_token_enc, { table: 'cf_connections', rowId: connection!.id, userId: connection!.user_id, field: 'access_token' })
    // A refresh token that no longer decrypts: its revocation fails before reaching Cloudflare.
    await env.DB.prepare(`UPDATE cf_connections SET refresh_token_enc = 'v1.broken' WHERE id = ?1`).bind(connection!.id).run()

    const response = await browser.json('POST', '/api/account/delete', { confirm: true })
    expect(response).toEqual({ status: 200, body: { ok: true, result: { revoked: false } } })
    expect(fake.state.accessTokens.get(access)?.revoked).toBe(true)
  })

  it('also deletes when the connection is already revoked in Cloudflare (Reconnect screen)', async () => {
    const sub = `delete-${++seq}-${crypto.randomUUID()}`
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    await env.DB.prepare(`UPDATE cf_connections SET status = 'reauth_required' WHERE user_id = (SELECT id FROM users WHERE cf_user_id = ?1)`).bind(sub).run()
    const response = await browser.json('POST', '/api/account/delete', { confirm: true })
    expect(response.status).toBe(200)
    expect(await env.DB.prepare('SELECT id FROM users WHERE cf_user_id = ?1').bind(sub).first()).toBeNull()
  })
})
