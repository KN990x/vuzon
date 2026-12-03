import { apiRequest, UnauthorizedError } from '@vuzon/panel'

export type Me = { connection: { status: 'active'; hasRegistrar: boolean } }

/** What the SPA knows about the user at startup. */
export type SessionState = { kind: 'signed-in'; me: Me } | { kind: 'signed-out' } | { kind: 'reconnect' }

export const RECONNECT_CODE = 'auth.reconnect_required'

/** Session state from a 401 (or its `code`). */
export function stateForUnauthorized(code: string | undefined): SessionState {
  return code === RECONNECT_CODE ? { kind: 'reconnect' } : { kind: 'signed-out' }
}

export async function loadSession(): Promise<SessionState> {
  try {
    const { result } = await apiRequest<{ result: Me }>('/api/me')
    return { kind: 'signed-in', me: result }
  } catch (error) {
    if (error instanceof UnauthorizedError) return stateForUnauthorized(error.code)
    throw error
  }
}

export async function logout(): Promise<void> {
  await apiRequest('/auth/logout', 'POST')
}

/** Revokes at Cloudflare and deletes the connection. `revoked: false` if Cloudflare did not confirm it. */
export async function disconnect(): Promise<{ revoked: boolean }> {
  const { result } = await apiRequest<{ ok: true; result: { revoked: boolean } }>('/api/account/disconnect', 'POST')
  return result
}

/**
 * "Delete my account": revokes at Cloudflare and deletes everything vuzon holds. The aliases stay in
 * the user's Cloudflare. `revoked: false` if Cloudflare did not confirm the revocation.
 */
export async function deleteAccount(): Promise<{ revoked: boolean }> {
  const { result } = await apiRequest<{ ok: true; result: { revoked: boolean } }>('/api/account/delete', 'POST', { confirm: true })
  return result
}

/** `?auth_error=` reasons set by /auth/callback. */
export const AUTH_ERRORS = ['access_denied', 'state', 'scopes', 'failed', 'disabled', 'challenge', 'rate_limited', 'mismatch'] as const
export type AuthError = (typeof AUTH_ERRORS)[number]

/** Reads `?auth_error=` and removes it from the URL (it must not survive a reload). */
export function takeAuthError(): AuthError | null {
  const url = new URL(window.location.href)
  const value = url.searchParams.get('auth_error')
  if (value === null) return null
  url.searchParams.delete('auth_error')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  return (AUTH_ERRORS as readonly string[]).includes(value) ? (value as AuthError) : 'failed'
}

/** Current path, to return to it after signing in. */
export function currentPath(): string {
  const { pathname, search, hash } = window.location
  return `${pathname}${search}${hash}`
}
