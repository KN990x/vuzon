import { DurableObject } from 'cloudflare:workers'

import { getTokenCrypto, type TokenAad } from '../crypto/token-crypto'
import { refreshAccessToken } from '../oauth/client'
import { REGISTRAR_SCOPE } from '../oauth/config'

// One Durable Object per OAuth connection (`idFromName(connectionId)`). It does two things:
//
// 1. `getAccessToken()`: returns a valid access token and, if it has expired, refreshes it ONCE
//    even when many requests arrive at the same time (in-memory single-flight). In D1 the refresh is
//    stored with `UPDATE … WHERE generation = ?`: if another instance already refreshed (e.g. after
//    the object restarted), it is not overwritten and the stored value is used.
// 2. `lock(key, fn)`: serializes operations on the same key (zone or alias) for the @vuzon/core
//    service, like `createRuleTails` in vuzon self-hosted.
//
// The refresh against Cloudflare (`refreshTokens`, by default `refreshAccessToken` from
// oauth/client.ts, against `CF_OAUTH_BASE`) is injectable for tests. Cloudflare rotates the refresh
// token on every refresh; if it ever did not, the previous one is kept.

const REFRESH_SKEW_MS = 60 * 1000
/**
 * Longest a `lock` holder keeps the next one waiting. The work itself has its own timeouts (each
 * Cloudflare call, 10 s); this only stops a holder that never settles from blocking a key until the
 * object is evicted.
 */
export const LOCK_MAX_WAIT_MS = 60 * 1000

export type RefreshResult =
  | {
      ok: true
      accessToken: string
      /** If Cloudflare rotates the refresh token, the new one; otherwise null and the previous one is kept. */
      refreshToken: string | null
      expiresIn: number
      refreshExpiresIn?: number | null
      scope?: string | null
    }
  | { ok: false; reason: 'invalid_grant' }
  | { ok: false; reason: 'transient'; status?: number }

export type RefreshTokens = (refreshToken: string) => Promise<RefreshResult>

export type AccessTokenResult =
  | { status: 'ok'; accessToken: string; expiresAt: number }
  | { status: 'reauth_required' }
  /** Cloudflare did not answer properly on refresh: retry later (the connection stays active). */
  | { status: 'unavailable'; httpStatus: number | null }

type ConnectionRow = {
  id: string
  user_id: string
  access_token_enc: string | null
  refresh_token_enc: string | null
  access_expires_at: number | null
  refresh_expires_at: number | null
  generation: number
  status: 'active' | 'reauth_required' | 'revoked'
}

function aad(row: ConnectionRow, field: 'access_token' | 'refresh_token'): TokenAad {
  return { table: 'cf_connections', rowId: row.id, userId: row.user_id, field }
}

// @change It was ConnectionBroker until 2026-12-04: renamed so its namespace is created under the
// Worker's current name (migration v2 in wrangler.jsonc).
export class Broker extends DurableObject<Env> {
  /** The real refresh against Cloudflare; tests replace it. */
  refreshTokens: RefreshTokens = (refreshToken) => refreshAccessToken(this.env, refreshToken)

  /** Injectable clock for tests. */
  now: () => number = () => Date.now()

  private inflight: Promise<AccessTokenResult> | null = null
  private readonly locks = new Map<string, Promise<unknown>>()

  async getAccessToken(connectionId: string): Promise<AccessTokenResult> {
    // @change Never throws: a D1 error or a token that no key can decrypt used to cross the RPC as an
    // uncaught exception (a 500) instead of a state the Worker knows how to answer.
    try {
      return await this.accessToken(connectionId)
    } catch (error) {
      if (error instanceof UndecryptableToken) return { status: 'reauth_required' }
      return { status: 'unavailable', httpStatus: null }
    }
  }

  private async accessToken(connectionId: string): Promise<AccessTokenResult> {
    // No row (e.g. disconnected in the meantime): same as a lost connection, without throwing.
    const row = await this.findRow(connectionId)
    if (!row || row.status !== 'active') return { status: 'reauth_required' }
    const fresh = await this.validAccess(row)
    if (fresh) return fresh

    if (!this.inflight) {
      this.inflight = this.refresh(row).finally(() => {
        this.inflight = null
      })
    }
    return this.inflight
  }

  /**
   * Runs `fn` once the previous work on the same key has finished, or once it has held the key for
   * `LOCK_MAX_WAIT_MS`, whichever comes first.
   */
  async lock<T>(key: string, fn: () => Promise<T>, maxHoldMs = LOCK_MAX_WAIT_MS): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve()
    let timer: number | null = null
    // @change The hold time counts from when this holder starts, not from when it queued: counted
    // from the queue, a holder that had waited ~60 s behind its predecessor let the next one in
    // before its own work had even begun. `previous` never rejects (see `tail`).
    const expiry = previous.then(
      () =>
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, maxHoldMs)
        }),
    )
    const run = previous.then(fn)
    // The next holder waits for this run (whatever its outcome) or for the expiry.
    const tail = Promise.race([run.then(() => undefined, () => undefined), expiry])
    this.locks.set(key, tail)
    try {
      return await run
    } finally {
      clearTimeout(timer)
      if (this.locks.get(key) === tail) this.locks.delete(key)
    }
  }

  private async findRow(connectionId: string): Promise<ConnectionRow | null> {
    return this.env.DB.prepare(
      `SELECT id, user_id, access_token_enc, refresh_token_enc, access_expires_at, refresh_expires_at, generation, status
       FROM cf_connections WHERE id = ?1`,
    )
      .bind(connectionId)
      .first<ConnectionRow>()
  }

  private async validAccess(row: ConnectionRow): Promise<AccessTokenResult | null> {
    if (!row.access_token_enc || !row.access_expires_at) return null
    if (row.access_expires_at - this.now() <= REFRESH_SKEW_MS) return null
    const accessToken = await this.decrypt(row.access_token_enc, aad(row, 'access_token'))
    return { status: 'ok', accessToken, expiresAt: row.access_expires_at }
  }

  private async refresh(row: ConnectionRow): Promise<AccessTokenResult> {
    if (!row.refresh_token_enc) return this.markReauth(row)
    const refreshToken = await this.decrypt(row.refresh_token_enc, aad(row, 'refresh_token'))
    const result = await this.refreshTokens(refreshToken)
    const tokenCrypto = await getTokenCrypto(this.env.TOKEN_ENC_KEYS)

    if (!result.ok) {
      // Do not throw: an error crossing the Durable Object RPC arrives as an uncaught exception.
      if (result.reason === 'transient') return { status: 'unavailable', httpStatus: result.status ?? null }
      // invalid_grant: before giving the connection up as lost, check whether someone else refreshed successfully.
      const current = await this.findRow(row.id)
      if (!current) return { status: 'reauth_required' }
      if (current.generation !== row.generation && current.status === 'active') {
        const fresh = await this.validAccess(current)
        if (fresh) return fresh
      }
      return this.markReauth(current)
    }

    const now = this.now()
    const accessExpiresAt = now + result.expiresIn * 1000
    const refreshExpiresAt = result.refreshExpiresIn ? now + result.refreshExpiresIn * 1000 : row.refresh_expires_at
    const accessEnc = await tokenCrypto.encrypt(result.accessToken, aad(row, 'access_token'))
    const refreshEnc = result.refreshToken
      ? await tokenCrypto.encrypt(result.refreshToken, aad(row, 'refresh_token'))
      : row.refresh_token_enc
    // @change `has_registrar` follows the scopes the refresh returns, like `granted_scopes` already did.
    const hasRegistrar = result.scope ? (result.scope.split(/\s+/).includes(REGISTRAR_SCOPE) ? 1 : 0) : null
    const update = await this.env.DB.prepare(
      `UPDATE cf_connections
       SET access_token_enc = ?3, refresh_token_enc = ?4, access_expires_at = ?5, refresh_expires_at = ?6,
           granted_scopes = COALESCE(?7, granted_scopes), has_registrar = COALESCE(?10, has_registrar), key_id = ?8,
           generation = generation + 1, updated_at = ?9
       WHERE id = ?1 AND generation = ?2`,
    )
      .bind(row.id, row.generation, accessEnc, refreshEnc, accessExpiresAt, refreshExpiresAt, result.scope ?? null, tokenCrypto.currentKeyId, now, hasRegistrar)
      .run()

    if ((update.meta.changes ?? 0) === 0) {
      // Another refresh won the race: what it stored is what counts.
      const current = await this.findRow(row.id)
      if (!current || current.status !== 'active') return { status: 'reauth_required' }
      const fresh = await this.validAccess(current)
      if (fresh) return fresh
      return { status: 'ok', accessToken: result.accessToken, expiresAt: accessExpiresAt }
    }
    return { status: 'ok', accessToken: result.accessToken, expiresAt: accessExpiresAt }
  }

  /** A stored token no current key can open (key retired, row tampered with) means signing in again. */
  private async decrypt(value: string, tokenAad: TokenAad): Promise<string> {
    const tokenCrypto = await getTokenCrypto(this.env.TOKEN_ENC_KEYS)
    try {
      return await tokenCrypto.decrypt(value, tokenAad)
    } catch {
      throw new UndecryptableToken()
    }
  }

  private async markReauth(row: ConnectionRow): Promise<AccessTokenResult> {
    await this.env.DB.prepare(
      `UPDATE cf_connections SET status = 'reauth_required', updated_at = ?3 WHERE id = ?1 AND generation = ?2 AND status = 'active'`,
    )
      .bind(row.id, row.generation, this.now())
      .run()
    return { status: 'reauth_required' }
  }
}

class UndecryptableToken extends Error {
  constructor() {
    super('stored token cannot be decrypted')
    this.name = 'UndecryptableToken'
  }
}
