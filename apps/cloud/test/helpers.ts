import { env } from 'cloudflare:test'

import { getTokenCrypto } from '../src/worker/crypto/token-crypto'

let seq = 0

export async function createUser(now = Date.now()): Promise<string> {
  const id = `user_${++seq}_${crypto.randomUUID()}`
  await env.DB.prepare('INSERT INTO users (id, cf_user_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)')
    .bind(id, `cf_${id}`, now)
    .run()
  return id
}

export async function createConnection(options: {
  userId: string
  accessToken?: string | null
  refreshToken?: string | null
  accessExpiresAt?: number | null
  status?: 'active' | 'reauth_required' | 'revoked'
}): Promise<string> {
  const id = `conn_${++seq}_${crypto.randomUUID()}`
  const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
  const aad = (field: string) => ({ table: 'cf_connections', rowId: id, userId: options.userId, field })
  const accessEnc = options.accessToken ? await tokenCrypto.encrypt(options.accessToken, aad('access_token')) : null
  const refreshEnc = options.refreshToken ? await tokenCrypto.encrypt(options.refreshToken, aad('refresh_token')) : null
  const now = Date.now()
  await env.DB.prepare(
    `INSERT INTO cf_connections (id, user_id, access_token_enc, refresh_token_enc, access_expires_at, key_id, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`,
  )
    .bind(id, options.userId, accessEnc, refreshEnc, options.accessExpiresAt ?? null, tokenCrypto.currentKeyId, options.status ?? 'active', now)
    .run()
  return id
}
