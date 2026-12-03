// Pieces of the OAuth flow shared by sign-in (routes.ts) and the Registrar upgrade (upgrade.ts).
import type { Context } from 'hono'

import type { TokenAad } from '../crypto/token-crypto'
import { CALLBACK_PATH } from '../oauth/config'
import type { AppEnv } from '../types'

export const OAUTH_COOKIE = 'vuzon_oauth'

/**
 * Reasons the SPA knows how to show (`auth_error`). `challenge`: Turnstile (enabled) did not pass;
 * `rate_limited`: set by `ipRateLimit` on the /auth routes; `mismatch`: reconnected with a different
 * Cloudflare account than the session's (accounts are never mixed: nothing changes).
 */
export type AuthErrorReason = 'access_denied' | 'state' | 'scopes' | 'failed' | 'disabled' | 'challenge' | 'rate_limited' | 'mismatch'

/** A row of `oauth_states`, read once by the callback. */
export type PendingState = { id: string; purpose: string; user_id: string | null; verifier_enc: string; return_to: string | null; expires_at: number }

export const stateAad = (stateId: string): TokenAad => ({ table: 'oauth_states', rowId: stateId, userId: '-', field: 'verifier' })

export function redirectUri(c: Context<AppEnv>): string {
  return `${new URL(c.req.url).origin}${CALLBACK_PATH}`
}

export function fail(c: Context<AppEnv>, reason: AuthErrorReason) {
  return c.redirect(`/?auth_error=${reason}`, 302)
}
