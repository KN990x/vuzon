import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'

import { randomToken, sha256Hex } from '../lib/encoding'

// vuzon sessions in D1 (`sessions` table).
//
// - The token (32 random bytes) only lives in the cookie; D1 stores its SHA-256.
// - Expires after 7 days idle and, at most, 30 days after creation.
// - Using it "touches" it (extends the idle window) at most once per minute, to avoid writing to D1
//   on every request.
// - Cookie `__Host-vuzon_session`: Secure, HttpOnly, SameSite=Lax, Path=/ and no Domain (required by
//   the `__Host-` prefix).

export const SESSION_COOKIE = 'vuzon_session'
export const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000
export const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000
export const SESSION_TOUCH_INTERVAL_MS = 60 * 1000

export type SessionRecord = {
  id: string
  user_id: string
  created_at: number
  last_seen_at: number
  idle_expires_at: number
  absolute_expires_at: number
  user_agent_hash: string | null
}

export type ValidSession = {
  sessionId: string
  userId: string
  expiresAt: number
  /** The idle window moved forward: the cookie has to be sent again with the new `Max-Age`. */
  touched: boolean
}

export async function createSession(
  db: D1Database,
  userId: string,
  options: { now?: number; userAgent?: string | null } = {},
): Promise<{ token: string; sessionId: string; expiresAt: number }> {
  const now = options.now ?? Date.now()
  const token = randomToken(32)
  const sessionId = await sha256Hex(token)
  const absolute = now + SESSION_ABSOLUTE_MS
  const idle = Math.min(now + SESSION_IDLE_MS, absolute)
  const userAgentHash = options.userAgent ? await sha256Hex(options.userAgent) : null
  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, created_at, last_seen_at, idle_expires_at, absolute_expires_at, user_agent_hash)
       VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6)`,
    )
    .bind(sessionId, userId, now, idle, absolute, userAgentHash)
    .run()
  return { token, sessionId, expiresAt: idle }
}

/**
 * Returns the session if valid (touching it when due), or null. An expired session, or one whose
 * user is no longer `active`, is deleted.
 */
export async function validateSession(db: D1Database, token: string | undefined | null, now = Date.now()): Promise<ValidSession | null> {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  const sessionId = await sha256Hex(token)
  // @change Joined with `users`: a disabled user kept every open session until it expired.
  const row = await db
    .prepare('SELECT s.*, u.status AS user_status FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?1')
    .bind(sessionId)
    .first<SessionRecord & { user_status: string }>()
  if (!row) return null

  if (row.user_status !== 'active' || now >= row.idle_expires_at || now >= row.absolute_expires_at) {
    await db.prepare('DELETE FROM sessions WHERE id = ?1').bind(sessionId).run()
    return null
  }

  let expiresAt = row.idle_expires_at
  let touched = false
  if (now - row.last_seen_at >= SESSION_TOUCH_INTERVAL_MS) {
    touched = true
    expiresAt = Math.min(now + SESSION_IDLE_MS, row.absolute_expires_at)
    await db
      .prepare('UPDATE sessions SET last_seen_at = ?2, idle_expires_at = ?3 WHERE id = ?1')
      .bind(sessionId, now, expiresAt)
      .run()
  }
  return { sessionId, userId: row.user_id, expiresAt, touched }
}

export async function revokeSession(db: D1Database, token: string | undefined | null): Promise<void> {
  if (!token) return
  await db.prepare('DELETE FROM sessions WHERE id = ?1').bind(await sha256Hex(token)).run()
}

export async function revokeSessionById(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE id = ?1').bind(sessionId).run()
}

/** Ends all of a user's sessions; returns how many there were. */
export async function revokeAllSessionsForUser(db: D1Database, userId: string): Promise<number> {
  const result = await db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(userId).run()
  return result.meta.changes ?? 0
}

/** Deletes expired sessions (daily cron); returns how many. */
export async function purgeExpiredSessions(db: D1Database, now = Date.now()): Promise<number> {
  const result = await db
    .prepare('DELETE FROM sessions WHERE idle_expires_at <= ?1 OR absolute_expires_at <= ?1')
    .bind(now)
    .run()
  return result.meta.changes ?? 0
}

export function readSessionCookie(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE, 'host')
}

export function setSessionCookie(c: Context, token: string, expiresAt: number, now = Date.now()): void {
  setCookie(c, SESSION_COOKIE, token, {
    prefix: 'host',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: Math.max(0, Math.floor((expiresAt - now) / 1000)),
  })
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { prefix: 'host', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' })
}
