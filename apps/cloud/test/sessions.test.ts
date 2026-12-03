import { env } from 'cloudflare:test'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import {
  clearSessionCookie,
  createSession,
  readSessionCookie,
  revokeAllSessionsForUser,
  revokeSession,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  setSessionCookie,
  validateSession,
} from '../src/worker/auth/sessions'
import { sha256Hex } from '../src/worker/lib/encoding'
import { runDailyPurge } from '../src/worker/maintenance'
import { createUser } from './helpers'

const HOUR = 3_600_000
const DAY = 24 * HOUR

describe('sessions', () => {
  it('stores only the SHA-256 of the token', async () => {
    const userId = await createUser()
    const { token, sessionId } = await createSession(env.DB, userId)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(sessionId).toBe(await sha256Hex(token))
    const row = await env.DB.prepare('SELECT * FROM sessions WHERE id = ?1').bind(sessionId).first()
    expect(JSON.stringify(row)).not.toContain(token)
  })

  it('validates and returns the user', async () => {
    const userId = await createUser()
    const { token } = await createSession(env.DB, userId)
    expect((await validateSession(env.DB, token))?.userId).toBe(userId)
    expect(await validateSession(env.DB, 'x'.repeat(43))).toBeNull()
    expect(await validateSession(env.DB, 'short')).toBeNull()
    expect(await validateSession(env.DB, undefined)).toBeNull()
  })

  it('ends the sessions of a user who is no longer active', async () => {
    const userId = await createUser()
    const { token, sessionId } = await createSession(env.DB, userId)
    await env.DB.prepare(`UPDATE users SET status = 'disabled' WHERE id = ?1`).bind(userId).run()
    expect(await validateSession(env.DB, token)).toBeNull()
    expect(await env.DB.prepare('SELECT id FROM sessions WHERE id = ?1').bind(sessionId).first()).toBeNull()
  })

  it('expires after 7 days of inactivity and deletes it', async () => {
    const userId = await createUser()
    const t0 = Date.now()
    const { token, sessionId } = await createSession(env.DB, userId, { now: t0 })
    expect(await validateSession(env.DB, token, t0 + SESSION_IDLE_MS - 1)).not.toBeNull()
    // That validation touched it: inactivity counts from there.
    expect(await validateSession(env.DB, token, t0 + 2 * SESSION_IDLE_MS - 2)).not.toBeNull()
    expect(await validateSession(env.DB, token, t0 + 3 * SESSION_IDLE_MS)).toBeNull()
    expect(await env.DB.prepare('SELECT id FROM sessions WHERE id = ?1').bind(sessionId).first()).toBeNull()
  })

  it('does not last beyond 30 days even if used daily', async () => {
    const userId = await createUser()
    const t0 = Date.now()
    const { token } = await createSession(env.DB, userId, { now: t0 })
    for (let day = 1; day < 30; day++) {
      expect(await validateSession(env.DB, token, t0 + day * DAY), `day ${day}`).not.toBeNull()
    }
    expect(await validateSession(env.DB, token, t0 + SESSION_ABSOLUTE_MS)).toBeNull()
  })

  it('writes at most once per minute', async () => {
    const userId = await createUser()
    const t0 = Date.now()
    const { token, sessionId } = await createSession(env.DB, userId, { now: t0 })
    await validateSession(env.DB, token, t0 + 30_000)
    const first = await env.DB.prepare('SELECT last_seen_at FROM sessions WHERE id = ?1').bind(sessionId).first<{ last_seen_at: number }>()
    expect(first?.last_seen_at).toBe(t0)
    await validateSession(env.DB, token, t0 + 61_000)
    const second = await env.DB.prepare('SELECT last_seen_at FROM sessions WHERE id = ?1').bind(sessionId).first<{ last_seen_at: number }>()
    expect(second?.last_seen_at).toBe(t0 + 61_000)
  })

  it('says when it moved the idle window, which never goes past the absolute limit', async () => {
    const userId = await createUser()
    const t0 = Date.now()
    const { token } = await createSession(env.DB, userId, { now: t0 })
    expect((await validateSession(env.DB, token, t0 + 30_000))?.touched).toBe(false)
    const touched = await validateSession(env.DB, token, t0 + 61_000)
    expect(touched).toMatchObject({ touched: true, expiresAt: t0 + 61_000 + SESSION_IDLE_MS })
    // Used every 5 days: near the end, the window stops at the absolute limit.
    for (let day = 5; day < 30; day += 5) await validateSession(env.DB, token, t0 + day * DAY)
    const late = await validateSession(env.DB, token, t0 + SESSION_ABSOLUTE_MS - DAY)
    expect(late).toMatchObject({ touched: true, expiresAt: t0 + SESSION_ABSOLUTE_MS })
  })

  it('revokes one session and all sessions of a user', async () => {
    const userId = await createUser()
    const other = await createUser()
    const a = await createSession(env.DB, userId)
    const b = await createSession(env.DB, userId)
    const c = await createSession(env.DB, other)
    await revokeSession(env.DB, a.token)
    expect(await validateSession(env.DB, a.token)).toBeNull()
    expect(await validateSession(env.DB, b.token)).not.toBeNull()
    expect(await revokeAllSessionsForUser(env.DB, userId)).toBe(1)
    expect(await validateSession(env.DB, b.token)).toBeNull()
    expect(await validateSession(env.DB, c.token)).not.toBeNull()
  })

  it('the daily purge removes expired sessions, expired states and audit entries older than 90 days', async () => {
    const userId = await createUser()
    const t0 = Date.now()
    await createSession(env.DB, userId, { now: t0 - 40 * DAY })
    const live = await createSession(env.DB, userId, { now: t0 })
    await env.DB.prepare("INSERT INTO oauth_states (id, purpose, verifier_enc, created_at, expires_at) VALUES ('s-old', 'login', 'x', 0, ?1), ('s-new', 'login', 'x', 0, ?2)")
      .bind(t0 - 1, t0 + 600_000)
      .run()
    await env.DB.prepare("INSERT INTO audit_log (user_id, action, outcome, created_at) VALUES (?1, 'old', 'ok', ?2), (?1, 'new', 'ok', ?3)")
      .bind(userId, t0 - 91 * DAY, t0 - DAY)
      .run()
    const summary = await runDailyPurge(env.DB, t0)
    expect(summary.sessions).toBeGreaterThanOrEqual(1)
    expect(summary.oauthStates).toBeGreaterThanOrEqual(1)
    expect(summary.auditLog).toBeGreaterThanOrEqual(1)
    expect(await validateSession(env.DB, live.token, t0)).not.toBeNull()
    expect(await env.DB.prepare("SELECT id FROM oauth_states WHERE id = 's-new'").first()).not.toBeNull()
  })

  it('the cookie is __Host-, Secure, HttpOnly, SameSite=Lax and Path=/', async () => {
    const app = new Hono()
    app.get('/set', (c) => {
      setSessionCookie(c, 'tok', Date.now() + HOUR)
      return c.text('ok')
    })
    app.get('/read', (c) => c.text(readSessionCookie(c) ?? 'none'))
    app.get('/clear', (c) => {
      clearSessionCookie(c)
      return c.text('ok')
    })
    const set = (await app.request('/set')).headers.get('set-cookie') ?? ''
    expect(set).toMatch(/^__Host-vuzon_session=tok;/)
    expect(set).toMatch(/Max-Age=3[56]\d\d/)
    for (const part of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax']) expect(set).toContain(part)
    expect(set).not.toMatch(/Domain=/i)
    expect(await (await app.request('/read', { headers: { cookie: '__Host-vuzon_session=abc' } })).text()).toBe('abc')
    expect(await (await app.request('/read', { headers: { cookie: 'vuzon_session=abc' } })).text()).toBe('none')
    expect((await app.request('/clear')).headers.get('set-cookie')).toMatch(/^__Host-vuzon_session=;.*Max-Age=0/)
  })
})
