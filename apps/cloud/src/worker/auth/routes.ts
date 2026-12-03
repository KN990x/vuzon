// "Sign in with Cloudflare": /auth/login, /auth/upgrade, /auth/callback and /auth/logout.
//
// - `/auth/upgrade?scope=registrar`: a signed-in user re-authorizes, also asking for the
//   Registrar permission (buying domains). The callback requires the same session and the same `sub`;
//   it returns to the SPA with `?upgrade=<granted|denied|scopes|cancelled|mismatch|failed>` and does
//   not open a new session.
//
// - `/auth/login` with a session (Reconnect): asks again for the optional scopes already held (Registrar)
//   and the callback requires the same `sub`; for another account, `?auth_error=mismatch`, no change.
//
// - Single-use `state` (10 min): D1 stores only its SHA-256, with the encrypted PKCE verifier, and
//   a `__Host-vuzon_oauth` cookie binds the sign-in to this browser (against login CSRF).
// - PKCE S256 and `client_secret_basic`. The redirect URI is the request origin + /auth/callback.
// - Callback failures return to the SPA as `/?auth_error=<reason>`: never with Cloudflare's
//   text.
import { Hono } from 'hono'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'

import { getTokenCrypto } from '../crypto/token-crypto'
import { randomToken, sha256Hex } from '../lib/encoding'
import { logEvent } from '../lib/log'
import { clientIp, RATE_LIMITED_RETRY_AFTER_S, signInAllowed } from '../lib/rate-limit'
import { turnstileSiteKey, verifyTurnstile } from '../lib/turnstile'
import { authorizeUrl, createPkce, exchangeCode, fetchSubject, parseScopes, revokeToken } from '../oauth/client'
import { connectionOf } from '../cf/connection'
import {
  LOGIN_SCOPES,
  OAUTH_STATE_TTL_MS,
  RECONNECT_KEEPS_SCOPES,
  REGISTRAR_UPGRADE_SCOPES,
  REQUIRED_SCOPES,
} from '../oauth/config'
import { safeReturnTo } from '../oauth/return-to'
import type { AppEnv } from '../types'
import { audit } from './audit'
import { clearSessionCookie, createSession, readSessionCookie, revokeSession, setSessionCookie, validateSession } from './sessions'
import { revokeAll, saveConnection, upsertUser } from './connection-store'
import { fail, OAUTH_COOKIE, redirectUri, stateAad, type PendingState } from './flow'
import { finishUpgrade, UPGRADE_DEFAULT_RETURN } from './upgrade'

export const auth = new Hono<AppEnv>()

async function startAuthorization(
  c: Context<AppEnv>,
  options: { purpose: 'login' | 'upgrade'; userId: string | null; scopes: readonly string[]; returnTo: string | null },
) {
  const state = randomToken(32)
  const stateId = await sha256Hex(state)
  const { verifier, challenge } = await createPkce()
  const tokenCrypto = await getTokenCrypto(c.env.TOKEN_ENC_KEYS)
  const now = Date.now()
  await c.env.DB.prepare(
    `INSERT INTO oauth_states (id, purpose, user_id, verifier_enc, return_to, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  )
    .bind(stateId, options.purpose, options.userId, await tokenCrypto.encrypt(verifier, stateAad(stateId)), options.returnTo, now, now + OAUTH_STATE_TTL_MS)
    .run()

  setCookie(c, OAUTH_COOKIE, state, {
    prefix: 'host',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: OAUTH_STATE_TTL_MS / 1000,
  })
  c.header('cache-control', 'no-store')
  return c.redirect(authorizeUrl(c.env, { redirectUri: redirectUri(c), scopes: options.scopes, state, challenge }), 302)
}

/**
 * Starts the sign-in. With Turnstile enabled (`TURNSTILE_SITE_KEY`), it first requires the SPA
 * widget's token in `?cf_turnstile=` (single use; invocation logs, which would store the URL, are
 * off).
 *
 * With a valid session it is "Reconnect" (Reconnect screen, or re-authorizing from onboarding):
 * no Turnstile, it asks for `LOGIN_SCOPES` plus the optional scopes already granted
 * (`RECONNECT_KEEPS_SCOPES`, e.g. Registrar) so they are not lost, and the `state` stores the user:
 * the callback requires the same Cloudflare person to come back (same `sub`).
 */
auth.get('/login', async (c) => {
  const session = await validateSession(c.env.DB, readSessionCookie(c))
  // @change Its own limit before anything else: an anonymous sign-in writes a row to D1.
  if (!session && !(await signInAllowed(c))) {
    c.header('Retry-After', String(RATE_LIMITED_RETRY_AFTER_S))
    return c.redirect('/?auth_error=rate_limited', 302)
  }
  if (turnstileSiteKey(c.env) && !session) {
    const outcome = await verifyTurnstile(c.env, c.req.query('cf_turnstile'), c.req.header('cf-connecting-ip') ? clientIp(c) : null, new URL(c.req.url).hostname)
    if (outcome === 'misconfigured' || outcome === 'unavailable') logEvent('error', `turnstile.${outcome}`)
    if (outcome !== 'ok') return fail(c, 'challenge')
  }
  const returnTo = safeReturnTo(c.req.query('return_to'))
  if (!session) return startAuthorization(c, { purpose: 'login', userId: null, scopes: LOGIN_SCOPES, returnTo })
  const granted = (await connectionOf(c.env.DB, session.userId))?.grantedScopes ?? []
  const kept = RECONNECT_KEEPS_SCOPES.filter((scope) => granted.includes(scope))
  return startAuthorization(c, { purpose: 'login', userId: session.userId, scopes: [...LOGIN_SCOPES, ...kept], returnTo })
})

/**
 * Ask a signed-in user for one more permission (only Registrar today). The sign-in scopes and those
 * already held are requested again (Cloudflare's consent issues a token with what is ticked now),
 * plus the new ones. Without a session, back to the SPA (which shows "Sign in").
 */
auth.get('/upgrade', async (c) => {
  const session = await validateSession(c.env.DB, readSessionCookie(c))
  if (!session) return c.redirect('/', 302)
  if (c.req.query('scope') !== 'registrar') return c.redirect(`${UPGRADE_DEFAULT_RETURN}?upgrade=failed`, 302)
  const connection = await connectionOf(c.env.DB, session.userId)
  const scopes = [...new Set([...LOGIN_SCOPES, ...(connection?.grantedScopes ?? []), ...REGISTRAR_UPGRADE_SCOPES])]
  const returnTo = safeReturnTo(c.req.query('return_to')) ?? UPGRADE_DEFAULT_RETURN
  return startAuthorization(c, { purpose: 'upgrade', userId: session.userId, scopes, returnTo })
})

/**
 * The browser lands here from Cloudflare: whatever goes wrong (a verifier no key can open, D1, an
 * unexpected answer), it gets the SPA's sign-in error, never a JSON 500.
 */
// @change Wrapped: an exception used to reach the app-wide onError and show raw JSON to a navigation.
auth.get('/callback', async (c) => {
  try {
    return await callback(c)
  } catch (error) {
    logEvent('error', 'auth.callback_failed', { errorName: error instanceof Error ? error.name : typeof error })
    return fail(c, 'failed')
  }
})

async function callback(c: Context<AppEnv>) {
  const cookieState = getCookie(c, OAUTH_COOKIE, 'host')
  deleteCookie(c, OAUTH_COOKIE, { prefix: 'host', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' })
  const state = c.req.query('state')

  // The state is ALWAYS consumed when it arrives (even if the user cancelled): it is single-use.
  const pending = state
    ? await c.env.DB.prepare(`DELETE FROM oauth_states WHERE id = ?1 RETURNING id, purpose, user_id, verifier_enc, return_to, expires_at`)
        .bind(await sha256Hex(state))
        .first<PendingState>()
    : null
  if (!state || !cookieState || cookieState !== state || !pending || pending.expires_at <= Date.now()) {
    return fail(c, 'state')
  }
  if (pending.purpose === 'upgrade') return finishUpgrade(c, pending)
  if (pending.purpose !== 'login') return fail(c, 'state')

  const error = c.req.query('error')
  if (error) return fail(c, error === 'access_denied' ? 'access_denied' : 'failed')
  const code = c.req.query('code')
  if (!code) return fail(c, 'failed')

  const tokenCrypto = await getTokenCrypto(c.env.TOKEN_ENC_KEYS)
  const verifier = await tokenCrypto.decrypt(pending.verifier_enc, stateAad(pending.id))
  const exchange = await exchangeCode(c.env, { code, verifier, redirectUri: redirectUri(c) })
  if (!exchange.ok) return fail(c, 'failed')
  const { tokens } = exchange

  // Granted scopes: those in the token endpoint response, which includes them (verified against
  // Cloudflare). If they ever stopped arriving, the requested ones are assumed.
  // @change Not the callback's `scope` query any more: that one is in a URL the user can edit.
  const grantedRaw = tokens.scope ?? null
  const granted = grantedRaw === null ? [...LOGIN_SCOPES] : parseScopes(grantedRaw)
  if (REQUIRED_SCOPES.some((scope) => !granted.includes(scope))) {
    c.executionCtx.waitUntil(revokeAll(c.env, tokens))
    return fail(c, 'scopes')
  }

  const sub = await fetchSubject(c.env, tokens.accessToken)
  if (!sub) {
    c.executionCtx.waitUntil(revokeAll(c.env, tokens))
    return fail(c, 'failed')
  }

  // Reconnect (sign-in started with a session): the same Cloudflare person must come back. If it is
  // someone else, accounts are not mixed: the new tokens are dropped and session and connection stay as they were.
  if (pending.user_id) {
    const current = await validateSession(c.env.DB, readSessionCookie(c))
    if (current && current.userId !== pending.user_id) {
      c.executionCtx.waitUntil(revokeAll(c.env, tokens))
      return fail(c, 'state')
    }
    const owner = await c.env.DB.prepare('SELECT cf_user_id FROM users WHERE id = ?1').bind(pending.user_id).first<{ cf_user_id: string }>()
    if (!owner || owner.cf_user_id !== sub) {
      c.executionCtx.waitUntil(revokeAll(c.env, tokens))
      if (owner) await audit(c.env.DB, { userId: pending.user_id, action: 'auth.login', outcome: 'denied' })
      return fail(c, owner ? 'mismatch' : 'state')
    }
  }

  const user = await upsertUser(c.env.DB, sub)
  if (user.status !== 'active') {
    c.executionCtx.waitUntil(revokeAll(c.env, tokens))
    return fail(c, 'disabled')
  }
  const previousRefresh = await saveConnection(c.env, user.id, tokens, granted)
  if (previousRefresh) c.executionCtx.waitUntil(revokeToken(c.env, previousRefresh, 'refresh_token'))

  // New session (and drop any existing one in this browser: no session fixation).
  await revokeSession(c.env.DB, readSessionCookie(c))
  const session = await createSession(c.env.DB, user.id, { userAgent: c.req.header('user-agent') ?? null })
  setSessionCookie(c, session.token, session.expiresAt)
  await audit(c.env.DB, { userId: user.id, action: 'auth.login', outcome: 'ok' })

  c.header('cache-control', 'no-store')
  return c.redirect(pending.return_to ?? '/', 302)
}

auth.post('/logout', async (c) => {
  await revokeSession(c.env.DB, readSessionCookie(c))
  clearSessionCookie(c)
  return c.json({ ok: true })
})
