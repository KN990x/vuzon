// Return from `/auth/upgrade?scope=registrar`: same session, same Cloudflare person (`sub`).
import type { Context } from 'hono'

import { getTokenCrypto } from '../crypto/token-crypto'
import { exchangeCode, fetchSubject, parseScopes, revokeToken } from '../oauth/client'
import { REGISTRAR_SCOPE, REQUIRED_SCOPES } from '../oauth/config'
import type { AppEnv } from '../types'
import { audit } from './audit'
import { revokeAll, saveConnection } from './connection-store'
import { fail, redirectUri, stateAad, type PendingState } from './flow'
import { readSessionCookie, validateSession } from './sessions'

/** How an upgrade ended (`?upgrade=` on the way back to the SPA). */
export type UpgradeResult = 'granted' | 'denied' | 'scopes' | 'cancelled' | 'mismatch' | 'failed'

/** Where a Registrar upgrade returns unless told otherwise: the purchase screen. */
export const UPGRADE_DEFAULT_RETURN = '/buy'


/** `return_to` (relative, already validated) with `?upgrade=<result>`. */
export function withUpgradeResult(returnTo: string | null, result: UpgradeResult): string {
  const url = new URL(returnTo ?? UPGRADE_DEFAULT_RETURN, 'https://app.invalid')
  url.searchParams.set('upgrade', result)
  return `${url.pathname}${url.search}${url.hash}`
}

/**
 * Return from an upgrade: same session that requested it and same Cloudflare person (`sub`). If the
 * user unticked something required, the previous connection stays and the new token is revoked.
 * If they only unticked Registrar, the connection is updated (new tokens) and the SPA explains it.
 */
export async function finishUpgrade(c: Context<AppEnv>, pending: PendingState) {
  const back = (result: UpgradeResult) => {
    c.header('cache-control', 'no-store')
    return c.redirect(withUpgradeResult(pending.return_to, result), 302)
  }
  const session = await validateSession(c.env.DB, readSessionCookie(c))
  if (!session || !pending.user_id || session.userId !== pending.user_id) return fail(c, 'state')
  const userId = session.userId

  const error = c.req.query('error')
  if (error) return back(error === 'access_denied' ? 'cancelled' : 'failed')
  const code = c.req.query('code')
  if (!code) return back('failed')

  const tokenCrypto = await getTokenCrypto(c.env.TOKEN_ENC_KEYS)
  const verifier = await tokenCrypto.decrypt(pending.verifier_enc, stateAad(pending.id))
  const exchange = await exchangeCode(c.env, { code, verifier, redirectUri: redirectUri(c) })
  if (!exchange.ok) return back('failed')
  const { tokens } = exchange
  // @change Only the token endpoint's answer: the callback's `scope` query is in a URL the user can edit.
  const grantedRaw = tokens.scope ?? null
  if (grantedRaw === null) {
    // Without knowing what was granted we cannot tell whether Registrar is there: leave the connection alone.
    c.executionCtx.waitUntil(revokeAll(c.env, tokens))
    return back('failed')
  }
  const granted = parseScopes(grantedRaw)

  const sub = await fetchSubject(c.env, tokens.accessToken)
  const user = await c.env.DB.prepare('SELECT cf_user_id FROM users WHERE id = ?1').bind(userId).first<{ cf_user_id: string }>()
  if (!sub || !user || user.cf_user_id !== sub) {
    // Another Cloudflare account (another tab, another dashboard session): never mixed.
    c.executionCtx.waitUntil(revokeAll(c.env, tokens))
    await audit(c.env.DB, { userId, action: 'auth.upgrade', outcome: 'denied' })
    return back(sub ? 'mismatch' : 'failed')
  }
  if (REQUIRED_SCOPES.some((scope) => !granted.includes(scope))) {
    c.executionCtx.waitUntil(revokeAll(c.env, tokens))
    return back('scopes')
  }

  const previousRefresh = await saveConnection(c.env, userId, tokens, granted)
  if (previousRefresh) c.executionCtx.waitUntil(revokeToken(c.env, previousRefresh, 'refresh_token'))
  const hasRegistrar = granted.includes(REGISTRAR_SCOPE)
  await audit(c.env.DB, { userId, action: 'auth.upgrade', outcome: hasRegistrar ? 'ok' : 'denied' })
  return back(hasRegistrar ? 'granted' : 'denied')
}
