// The user and their Cloudflare connection as the OAuth callback stores them (tokens encrypted).
import { getTokenCrypto, type TokenAad } from '../crypto/token-crypto'
import { revokeToken, type TokenSet } from '../oauth/client'
import { REGISTRAR_SCOPE } from '../oauth/config'

const connectionAad = (connectionId: string, userId: string, field: 'access_token' | 'refresh_token'): TokenAad => ({
  table: 'cf_connections',
  rowId: connectionId,
  userId,
  field,
})

export async function revokeAll(env: Env, tokens: TokenSet): Promise<void> {
  await Promise.all([
    revokeToken(env, tokens.accessToken, 'access_token'),
    tokens.refreshToken ? revokeToken(env, tokens.refreshToken, 'refresh_token') : Promise.resolve(true),
  ])
}

export async function upsertUser(db: D1Database, sub: string): Promise<{ id: string; status: string }> {
  const now = Date.now()
  // A single step: two concurrent callbacks for the same new user do not collide on the UNIQUE.
  const row = await db
    .prepare(
      `INSERT INTO users (id, cf_user_id, created_at, updated_at, last_login_at) VALUES (?1, ?2, ?3, ?3, ?3)
       ON CONFLICT (cf_user_id) DO UPDATE SET updated_at = ?3, last_login_at = ?3
       RETURNING id, status`,
    )
    .bind(crypto.randomUUID(), sub, now)
    .first<{ id: string; status: string }>()
  if (!row) throw new Error('users upsert returned no row')
  return row
}

/**
 * Stores the encrypted tokens in the user's connection (one per user) and marks it active.
 * Returns the previous refresh token, if any, so it can be revoked.
 */
export async function saveConnection(env: Env, userId: string, tokens: TokenSet, granted: string[], retried = false): Promise<string | null> {
  const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
  const now = Date.now()
  const existing = await env.DB.prepare('SELECT id, refresh_token_enc FROM cf_connections WHERE user_id = ?1')
    .bind(userId)
    .first<{ id: string; refresh_token_enc: string | null }>()
  const connectionId = existing?.id ?? crypto.randomUUID()
  const accessEnc = await tokenCrypto.encrypt(tokens.accessToken, connectionAad(connectionId, userId, 'access_token'))
  const refreshEnc = tokens.refreshToken ? await tokenCrypto.encrypt(tokens.refreshToken, connectionAad(connectionId, userId, 'refresh_token')) : null
  const values = [
    granted.join(' '),
    granted.includes(REGISTRAR_SCOPE) ? 1 : 0,
    accessEnc,
    refreshEnc,
    now + tokens.expiresIn * 1000,
    tokens.refreshExpiresIn ? now + tokens.refreshExpiresIn * 1000 : null,
    tokenCrypto.currentKeyId,
    now,
  ]

  if (existing) {
    // `generation + 1`: an in-flight broker refresh with the old generation does not overwrite this.
    await env.DB.prepare(
      `UPDATE cf_connections SET granted_scopes = ?2, has_registrar = ?3, access_token_enc = ?4, refresh_token_enc = ?5,
         access_expires_at = ?6, refresh_expires_at = ?7, key_id = ?8, status = 'active', generation = generation + 1, updated_at = ?9
       WHERE id = ?1`,
    )
      .bind(connectionId, ...values)
      .run()
    if (!existing.refresh_token_enc) return null
    try {
      return await tokenCrypto.decrypt(existing.refresh_token_enc, connectionAad(connectionId, userId, 'refresh_token'))
    } catch {
      return null
    }
  }

  try {
    await env.DB.prepare(
      `INSERT INTO cf_connections (id, user_id, granted_scopes, has_registrar, access_token_enc, refresh_token_enc,
         access_expires_at, refresh_expires_at, key_id, status, created_at, updated_at)
       VALUES (?1, ?10, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9, ?9)`,
    )
      .bind(connectionId, ...values, userId)
      .run()
  } catch (error) {
    // @change Two first sign-ins racing: the loser hits UNIQUE(user_id) and goes again through the UPDATE
    // path (the tokens are encrypted with the row id in their AAD, so the row id must be the stored one).
    if (!retried && /UNIQUE/i.test(String(error))) return saveConnection(env, userId, tokens, granted, true)
    throw error
  }
  return null
}
