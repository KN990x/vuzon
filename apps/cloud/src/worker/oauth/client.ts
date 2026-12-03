// Calls to Cloudflare's OAuth server (authorization code with PKCE S256, refresh, revocation
// and userinfo). No text Cloudflare returns leaves here towards the client: failures are
// reduced to a `reason`.
import type { RefreshResult } from '../broker/connection-broker'
import { bytesToBase64Url, randomToken } from '../lib/encoding'
import { DEFAULT_ACCESS_TTL_S, OAUTH_PATHS } from './config'

export type OAuthEnv = Pick<Env, 'CF_OAUTH_BASE' | 'OAUTH_CLIENT_ID' | 'OAUTH_CLIENT_SECRET'>

export type TokenSet = {
  accessToken: string
  refreshToken: string | null
  expiresIn: number
  refreshExpiresIn: number | null
  scope: string | null
}

const TIMEOUT_MS = 10_000

function endpoint(env: OAuthEnv, path: string): string {
  return `${env.CF_OAUTH_BASE.replace(/\/+$/, '')}${path}`
}

function basicAuth(env: OAuthEnv): string {
  // RFC 6749 §2.3.1: id and secret are form-url-encoded before the base64.
  const id = encodeURIComponent(env.OAUTH_CLIENT_ID)
  const secret = encodeURIComponent(env.OAUTH_CLIENT_SECRET)
  return `Basic ${btoa(`${id}:${secret}`)}`
}

/** PKCE verifier (43 base64url characters, 256 bits) and its S256 challenge. */
export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(32)
  return { verifier, challenge: await pkceChallenge(verifier) }
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return bytesToBase64Url(new Uint8Array(digest))
}

export function authorizeUrl(
  env: OAuthEnv,
  options: { redirectUri: string; scopes: readonly string[]; state: string; challenge: string },
): string {
  const url = new URL(endpoint(env, OAUTH_PATHS.authorize))
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', env.OAUTH_CLIENT_ID)
  url.searchParams.set('redirect_uri', options.redirectUri)
  url.searchParams.set('scope', options.scopes.join(' '))
  url.searchParams.set('state', options.state)
  url.searchParams.set('code_challenge', options.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

type RawTokenResponse = {
  access_token?: unknown
  refresh_token?: unknown
  expires_in?: unknown
  refresh_token_expires_in?: unknown
  scope?: unknown
  error?: unknown
}

async function tokenRequest(env: OAuthEnv, form: Record<string, string>): Promise<{ status: number; body: RawTokenResponse | null }> {
  const response = await fetch(endpoint(env, OAUTH_PATHS.token), {
    method: 'POST',
    headers: {
      authorization: basicAuth(env),
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = (await response.json().catch(() => null)) as RawTokenResponse | null
  return { status: response.status, body }
}

function toTokenSet(body: RawTokenResponse): TokenSet | null {
  if (typeof body.access_token !== 'string' || !body.access_token) return null
  const expiresIn = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : DEFAULT_ACCESS_TTL_S
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null,
    expiresIn,
    refreshExpiresIn: typeof body.refresh_token_expires_in === 'number' ? body.refresh_token_expires_in : null,
    scope: typeof body.scope === 'string' ? body.scope : null,
  }
}

export async function exchangeCode(
  env: OAuthEnv,
  options: { code: string; verifier: string; redirectUri: string },
): Promise<{ ok: true; tokens: TokenSet } | { ok: false; reason: 'invalid_grant' | 'failed' }> {
  try {
    const { status, body } = await tokenRequest(env, {
      grant_type: 'authorization_code',
      code: options.code,
      redirect_uri: options.redirectUri,
      code_verifier: options.verifier,
    })
    const tokens = body && status === 200 ? toTokenSet(body) : null
    if (tokens) return { ok: true, tokens }
    return { ok: false, reason: body?.error === 'invalid_grant' ? 'invalid_grant' : 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** The real refresh the ConnectionBroker uses. */
export async function refreshAccessToken(env: OAuthEnv, refreshToken: string): Promise<RefreshResult> {
  try {
    const { status, body } = await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: refreshToken })
    const tokens = body && status === 200 ? toTokenSet(body) : null
    if (tokens) {
      return {
        ok: true,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        refreshExpiresIn: tokens.refreshExpiresIn,
        scope: tokens.scope,
      }
    }
    // 400/401 with invalid_grant: the refresh token is no longer valid (revoked, expired or reused).
    if (body?.error === 'invalid_grant') return { ok: false, reason: 'invalid_grant' }
    return { ok: false, reason: 'transient', status }
  } catch {
    return { ok: false, reason: 'transient' }
  }
}

/** Revokes a token (RFC 7009). Never throws: returns whether Cloudflare accepted it. */
export async function revokeToken(env: OAuthEnv, token: string, hint: 'access_token' | 'refresh_token'): Promise<boolean> {
  try {
    const response = await fetch(endpoint(env, OAUTH_PATHS.revoke), {
      method: 'POST',
      headers: { authorization: basicAuth(env), 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, token_type_hint: hint }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok
  } catch {
    return false
  }
}

/** The user's `sub` (the only personal data stored: an opaque Cloudflare id). */
export async function fetchSubject(env: OAuthEnv, accessToken: string): Promise<string | null> {
  try {
    const response = await fetch(endpoint(env, OAUTH_PATHS.userinfo), {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return null
    const body = (await response.json().catch(() => null)) as { sub?: unknown } | null
    return typeof body?.sub === 'string' && body.sub ? body.sub : null
  } catch {
    return null
  }
}

/** Scopes of a `scope` string (space-separated). */
export function parseScopes(scope: string | null | undefined): string[] {
  return (scope ?? '').split(/\s+/).filter(Boolean)
}
