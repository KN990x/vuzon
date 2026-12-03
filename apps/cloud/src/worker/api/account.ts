// Account: who am I (and whether the Cloudflare connection is still alive), disconnect and delete the account.
import { PanelRequestError } from '@vuzon/core/http'
import { Hono } from 'hono'

import { audit } from '../auth/audit'
import { clearSessionCookie, revokeAllSessionsForUser } from '../auth/sessions'
import { accessTokenFor } from '../cf/connection'
import { getTokenCrypto } from '../crypto/token-crypto'
import { CLOUD_ERRORS, requireSession } from '../lib/http'
import { revokeToken } from '../oauth/client'
import type { AppEnv } from '../types'

export const account = new Hono<AppEnv>()

/**
 * Revokes the user's connection tokens at Cloudflare and deletes it from D1. Returns whether
 * Cloudflare confirmed the revocation (no connection: true, there is nothing to revoke).
 */
async function revokeAndDeleteConnection(env: Env, userId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT id, access_token_enc, refresh_token_enc FROM cf_connections WHERE user_id = ?1')
    .bind(userId)
    .first<{ id: string; access_token_enc: string | null; refresh_token_enc: string | null }>()
  if (!row) return true
  const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
  const aad = (field: 'access_token' | 'refresh_token') => ({ table: 'cf_connections', rowId: row.id, userId, field })
  const revokeField = async (enc: string | null, field: 'access_token' | 'refresh_token') => {
    if (!enc) return true
    try {
      return await revokeToken(env, await tokenCrypto.decrypt(enc, aad(field)), field)
    } catch {
      return false
    }
  }
  // Refresh first (revoking it invalidates the family in Hydra), then access.
  // @change Both always run: with `&&`, a failed refresh revocation skipped the access token, which
  // then stayed valid at Cloudflare for up to an hour after the row was gone.
  const refreshRevoked = await revokeField(row.refresh_token_enc, 'refresh_token')
  const accessRevoked = await revokeField(row.access_token_enc, 'access_token')
  const revoked = refreshRevoked && accessRevoked
  await env.DB.prepare('DELETE FROM cf_connections WHERE id = ?1').bind(row.id).run()
  return revoked
}

// `requireSession` per route, not with `use('*')`: the router is mounted on /api and a global `use`
// would turn the 404 of any nonexistent route into a 401.
/**
 * GET /api/me: the first thing the SPA requests. Checks that the connection works (refreshing the
 * token if needed): if not, 401 `auth.reconnect_required` (converted by the onError in index.ts).
 */
account.get('/me', requireSession, async (c) => {
  const userId = c.get('userId')
  await accessTokenFor(c.env, userId)
  const connection = await c.env.DB.prepare('SELECT has_registrar FROM cf_connections WHERE user_id = ?1')
    .bind(userId)
    .first<{ has_registrar: number }>()
  return c.json({ result: { connection: { status: 'active', hasRegistrar: connection?.has_registrar === 1 } } })
})

/**
 * POST /api/account/disconnect: revokes the tokens at Cloudflare, deletes the connection and ends
 * all sessions. The aliases keep working: they are Email Routing rules in the user's Cloudflare. The
 * chosen zones are kept until "Delete my account".
 */
account.post('/account/disconnect', requireSession, async (c) => {
  const userId = c.get('userId')
  const revoked = await revokeAndDeleteConnection(c.env, userId)
  await revokeAllSessionsForUser(c.env.DB, userId)
  clearSessionCookie(c)
  await audit(c.env.DB, { userId, action: 'account.disconnect', outcome: revoked ? 'ok' : 'error' })
  // `revoked: false`: deleted here, but Cloudflare did not confirm the revocation (the SPA warns that
  // access can be removed by hand in Cloudflare).
  return c.json({ ok: true, result: { revoked } })
})

/**
 * POST /api/account/delete `{ "confirm": true }`: "Delete my account". Revokes at Cloudflare and
 * deletes the user; the rest cascades (connection, chosen zones, sessions, states, purchases and their
 * audit). Does not touch Cloudflare beyond the revocation: aliases, destinations and purchased
 * domains stay in the user's account and keep working. One audit row without a user remains
 * (`account.delete`) for metrics.
 */
account.post('/account/delete', requireSession, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { confirm?: unknown } | null
  if (body?.confirm !== true) {
    throw new PanelRequestError('Confirm the deletion', { status: 400, code: CLOUD_ERRORS.DELETE_UNCONFIRMED })
  }
  const userId = c.get('userId')
  const revoked = await revokeAndDeleteConnection(c.env, userId)
  await c.env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(userId).run()
  clearSessionCookie(c)
  await audit(c.env.DB, { userId: null, action: 'account.delete', outcome: revoked ? 'ok' : 'error' })
  return c.json({ ok: true, result: { revoked } })
})
