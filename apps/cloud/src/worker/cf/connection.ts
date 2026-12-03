// A user's Cloudflare connection: access token (via ConnectionBroker) and the @vuzon/core API
// client with that token. If Cloudflare stops accepting the token, the connection becomes
// `reauth_required` and the request ends in 401 `auth.reconnect_required` (Reconnect screen).
import { CloudflareApiError, createCloudflareClient } from '@vuzon/core/cloudflare'
import { ERROR_CODES } from '@vuzon/core/http'

import { CLOUD_ERRORS } from '../lib/http'

export class ReconnectRequiredError extends Error {
  readonly code = ERROR_CODES.AUTH_RECONNECT_REQUIRED
  constructor() {
    super('Cloudflare connection must be re-authorized')
    this.name = 'ReconnectRequiredError'
  }
}

export class UpstreamUnavailableError extends Error {
  readonly code = CLOUD_ERRORS.UPSTREAM_UNAVAILABLE
  constructor() {
    super('Cloudflare is not responding')
    this.name = 'UpstreamUnavailableError'
  }
}

export type ConnectionSummary = { id: string; status: 'active' | 'reauth_required' | 'revoked'; grantedScopes: string[]; hasRegistrar: boolean }

export async function connectionOf(db: D1Database, userId: string): Promise<ConnectionSummary | null> {
  const row = await db
    .prepare('SELECT id, status, granted_scopes, has_registrar FROM cf_connections WHERE user_id = ?1')
    .bind(userId)
    .first<{ id: string; status: ConnectionSummary['status']; granted_scopes: string; has_registrar: number }>()
  if (!row) return null
  return { id: row.id, status: row.status, grantedScopes: row.granted_scopes.split(/\s+/).filter(Boolean), hasRegistrar: row.has_registrar === 1 }
}

/**
 * Flags the connection whose token Cloudflare rejected. `tokenExpiresAt` identifies that token: a
 * refresh or a reconnection in the meantime stores a new one (same row, new expiry), and a late 401
 * for the old token must not flag the new one.
 */
// @change Matched on the token's expiry: a 401 from a request started before a reconnection flagged the fresh connection.
export async function markReauthRequired(db: D1Database, connectionId: string, tokenExpiresAt: number): Promise<void> {
  await db
    .prepare(`UPDATE cf_connections SET status = 'reauth_required', updated_at = ?2 WHERE id = ?1 AND status = 'active' AND access_expires_at = ?3`)
    .bind(connectionId, Date.now(), tokenExpiresAt)
    .run()
}

function brokerFor(env: Env, connectionId: string) {
  return env.CONNECTION_BROKER.get(env.CONNECTION_BROKER.idFromName(connectionId))
}

/** The user's current access token (refreshing it if needed, one refresh at a time). */
export async function accessTokenFor(env: Env, userId: string): Promise<{ connectionId: string; accessToken: string; expiresAt: number }> {
  const connection = await connectionOf(env.DB, userId)
  if (!connection || connection.status !== 'active') throw new ReconnectRequiredError()
  const result = await brokerFor(env, connection.id).getAccessToken(connection.id)
  if (result.status === 'ok') return { connectionId: connection.id, accessToken: result.accessToken, expiresAt: result.expiresAt }
  if (result.status === 'reauth_required') throw new ReconnectRequiredError()
  throw new UpstreamUnavailableError()
}

/** Does this API error say the token is no longer valid (revoked or expired)? */
export function isTokenRejected(error: unknown): boolean {
  if (!(error instanceof CloudflareApiError)) return false
  // Observed against real Cloudflare: a revoked token gives 403 with code 9109 and the message
  // "Invalid access token". The same 9109 with "Unauthorized to access requested
  // resource", or 10000 "Authentication error", means a missing scope or no access to a resource, not
  // a dead token: that does not call for reconnecting.
  if (error.status === 401) return true
  return error.status === 403 && Number(error.code) === 9109 && /invalid access token/i.test(error.message)
}

export type CloudflareClient = ReturnType<typeof createCloudflareClient>

/**
 * The user's Cloudflare API client (the @vuzon/core one). A rejected token flags the connection
 * and turns into `ReconnectRequiredError`.
 */
export function cloudflareClientFor(env: Env, userId: string): CloudflareClient {
  let token: { connectionId: string; expiresAt: number } | null = null
  const client = createCloudflareClient({
    baseUrl: env.CF_API_BASE,
    getToken: async () => {
      const { connectionId, accessToken, expiresAt } = await accessTokenFor(env, userId)
      token = { connectionId, expiresAt }
      return accessToken
    },
  })
  const guard =
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        return await fn(...args)
      } catch (error) {
        if (isTokenRejected(error)) {
          if (token) await markReauthRequired(env.DB, token.connectionId, token.expiresAt)
          throw new ReconnectRequiredError()
        }
        throw error
      }
    }
  return {
    fetchCloudflare: guard(client.fetchCloudflare),
    fetchAllCloudflare: guard(client.fetchAllCloudflare),
    fetchCloudflareResponse: guard(client.fetchCloudflareResponse),
  }
}
