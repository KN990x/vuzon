import { env, runInDurableObject } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

import type { ConnectionBroker, RefreshResult } from '../src/worker/broker/connection-broker'
import { getTokenCrypto } from '../src/worker/crypto/token-crypto'
import { createFakeCloudflare } from './fake-cloudflare/handler'
import { createConnection, createUser } from './helpers'

function brokerFor(connectionId: string) {
  return env.CONNECTION_BROKER.get(env.CONNECTION_BROKER.idFromName(connectionId)) as DurableObjectStub<ConnectionBroker>
}

async function readConnection(id: string) {
  return env.DB.prepare('SELECT * FROM cf_connections WHERE id = ?1').bind(id).first<{
    generation: number
    status: string
    access_token_enc: string
    refresh_token_enc: string
    access_expires_at: number
    user_id: string
  }>()
}

async function expiredConnection() {
  const userId = await createUser()
  const connectionId = await createConnection({ userId, accessToken: 'old-access', refreshToken: 'refresh-1', accessExpiresAt: Date.now() - 1000 })
  return { userId, connectionId }
}

describe('ConnectionBroker', () => {
  it('returns the current access token without refreshing', async () => {
    const userId = await createUser()
    const connectionId = await createConnection({ userId, accessToken: 'current', refreshToken: 'r', accessExpiresAt: Date.now() + 3_600_000 })
    const stub = brokerFor(connectionId)
    let calls = 0
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async () => {
        calls++
        return { ok: false, reason: 'transient' }
      }
    })
    const result = await stub.getAccessToken(connectionId)
    expect(result).toMatchObject({ status: 'ok', accessToken: 'current' })
    expect(calls).toBe(0)
  })

  it('20 concurrent requests with an expired token → a single refresh', async () => {
    const { connectionId } = await expiredConnection()
    const stub = brokerFor(connectionId)
    let calls = 0
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async (refreshToken): Promise<RefreshResult> => {
        calls++
        expect(refreshToken).toBe('refresh-1')
        await new Promise((resolve) => setTimeout(resolve, 50))
        return { ok: true, accessToken: 'new-access', refreshToken: 'refresh-2', expiresIn: 3600, scope: 'openid offline_access zone.read' }
      }
    })
    const results = await Promise.all(Array.from({ length: 20 }, () => stub.getAccessToken(connectionId)))
    expect(calls).toBe(1)
    for (const result of results) expect(result).toMatchObject({ status: 'ok', accessToken: 'new-access' })

    const row = await readConnection(connectionId)
    expect(row?.generation).toBe(1)
    expect(row?.status).toBe('active')
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    const aad = (field: string) => ({ table: 'cf_connections', rowId: connectionId, userId: row?.user_id ?? '', field })
    expect(await tokenCrypto.decrypt(row?.refresh_token_enc ?? '', aad('refresh_token'))).toBe('refresh-2')
    expect(await tokenCrypto.decrypt(row?.access_token_enc ?? '', aad('access_token'))).toBe('new-access')

    // Now current: the next one does not refresh.
    await stub.getAccessToken(connectionId)
    expect(calls).toBe(1)
  })

  it('keeps the refresh token if Cloudflare does not rotate it', async () => {
    const { connectionId } = await expiredConnection()
    const stub = brokerFor(connectionId)
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async () => ({ ok: true, accessToken: 'a2', refreshToken: null, expiresIn: 3600 })
    })
    await stub.getAccessToken(connectionId)
    const row = await readConnection(connectionId)
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    expect(await tokenCrypto.decrypt(row?.refresh_token_enc ?? '', { table: 'cf_connections', rowId: connectionId, userId: row?.user_id ?? '', field: 'refresh_token' })).toBe('refresh-1')
  })

  it('if another refresh won the race (different generation), does not overwrite and uses what was stored', async () => {
    const { userId, connectionId } = await expiredConnection()
    const stub = brokerFor(connectionId)
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async () => {
        // Meanwhile, another instance stores its refresh.
        const enc = await tokenCrypto.encrypt('winner', { table: 'cf_connections', rowId: connectionId, userId, field: 'access_token' })
        await env.DB.prepare('UPDATE cf_connections SET access_token_enc = ?2, access_expires_at = ?3, generation = generation + 1 WHERE id = ?1')
          .bind(connectionId, enc, Date.now() + 3_600_000)
          .run()
        return { ok: true, accessToken: 'loser', refreshToken: 'refresh-x', expiresIn: 3600 }
      }
    })
    expect(await stub.getAccessToken(connectionId)).toMatchObject({ status: 'ok', accessToken: 'winner' })
    expect((await readConnection(connectionId))?.generation).toBe(1)
  })

  it('invalid_grant → reauth_required', async () => {
    const { connectionId } = await expiredConnection()
    const stub = brokerFor(connectionId)
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async () => ({ ok: false, reason: 'invalid_grant' })
    })
    expect(await stub.getAccessToken(connectionId)).toEqual({ status: 'reauth_required' })
    expect((await readConnection(connectionId))?.status).toBe('reauth_required')
    // And the following ones don't even try.
    expect(await stub.getAccessToken(connectionId)).toEqual({ status: 'reauth_required' })
  })

  it('invalid_grant because another one already rotated the refresh: rereads the row and stays active', async () => {
    const { userId, connectionId } = await expiredConnection()
    const stub = brokerFor(connectionId)
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async () => {
        const enc = await tokenCrypto.encrypt('from-other', { table: 'cf_connections', rowId: connectionId, userId, field: 'access_token' })
        await env.DB.prepare('UPDATE cf_connections SET access_token_enc = ?2, access_expires_at = ?3, generation = generation + 1 WHERE id = ?1')
          .bind(connectionId, enc, Date.now() + 3_600_000)
          .run()
        return { ok: false, reason: 'invalid_grant' }
      }
    })
    expect(await stub.getAccessToken(connectionId)).toMatchObject({ status: 'ok', accessToken: 'from-other' })
    expect((await readConnection(connectionId))?.status).toBe('active')
  })

  it('a transient failure does not flag the connection and the next attempt refreshes again', async () => {
    const { connectionId } = await expiredConnection()
    const stub = brokerFor(connectionId)
    let calls = 0
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async () => {
        calls++
        return calls === 1 ? { ok: false, reason: 'transient', status: 503 } : { ok: true, accessToken: 'a2', refreshToken: 'r2', expiresIn: 3600 }
      }
    })
    expect(await stub.getAccessToken(connectionId)).toEqual({ status: 'unavailable', httpStatus: 503 })
    expect((await readConnection(connectionId))?.status).toBe('active')
    expect(await stub.getAccessToken(connectionId)).toMatchObject({ status: 'ok', accessToken: 'a2' })
  })

  it('a revoked connection is not refreshed', async () => {
    const userId = await createUser()
    const connectionId = await createConnection({ userId, accessToken: 'a', refreshToken: 'r', accessExpiresAt: Date.now() + 3_600_000, status: 'revoked' })
    expect(await brokerFor(connectionId).getAccessToken(connectionId)).toEqual({ status: 'reauth_required' })
  })

  it('works with the fake Cloudflare token endpoint (rotation and reuse)', async () => {
    const fake = createFakeCloudflare()
    const issued = fake.issueTokens('openid offline_access')
    const refresh = async (token: string): Promise<RefreshResult> => {
      const response = await fake.fetch(
        new Request('https://dash.cloudflare.test/oauth2/token', {
          method: 'POST',
          headers: { authorization: `Basic ${btoa('c:s')}`, 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token }),
        }),
      )
      const body = (await response.json()) as Record<string, unknown>
      if (body.error === 'invalid_grant') return { ok: false, reason: 'invalid_grant' }
      return { ok: true, accessToken: String(body.access_token), refreshToken: (body.refresh_token as string) ?? null, expiresIn: Number(body.expires_in) }
    }
    const first = await refresh(issued.refreshToken)
    expect(first.ok).toBe(true)
    // The old one is no longer valid after rotating.
    expect(await refresh(issued.refreshToken)).toEqual({ ok: false, reason: 'invalid_grant' })
  })

  it('lock() serializes per key and does not block other keys', async () => {
    const userId = await createUser()
    const connectionId = await createConnection({ userId, accessToken: 'a', refreshToken: 'r', accessExpiresAt: Date.now() + 3_600_000 })
    await runInDurableObject(brokerFor(connectionId), async (instance: ConnectionBroker) => {
      const order: string[] = []
      const task = (name: string, ms: number) => async () => {
        order.push(`${name}:start`)
        await new Promise((resolve) => setTimeout(resolve, ms))
        order.push(`${name}:end`)
        return name
      }
      const results = await Promise.all([
        instance.lock('zone-1', task('a', 30)),
        instance.lock('zone-1', task('b', 1)),
        instance.lock('zone-2', task('c', 1)),
      ])
      expect(results).toEqual(['a', 'b', 'c'])
      expect(order.indexOf('b:start')).toBeGreaterThan(order.indexOf('a:end'))
      expect(order.indexOf('c:end')).toBeLessThan(order.indexOf('a:end'))
      // A failure does not break the queue.
      await expect(instance.lock('zone-1', async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
      expect(await instance.lock('zone-1', async () => 'still-works')).toBe('still-works')
    })
  })

  it('lock() counts the hold time from when each holder starts, not from when it queued', async () => {
    const userId = await createUser()
    const connectionId = await createConnection({ userId, accessToken: 'a', refreshToken: 'r', accessExpiresAt: Date.now() + 3_600_000 })
    await runInDurableObject(brokerFor(connectionId), async (instance: ConnectionBroker) => {
      const started: Record<string, number> = {}
      const task = (name: string, ms: number) => async () => {
        started[name] = Date.now()
        await new Promise((resolve) => setTimeout(resolve, ms))
        return name
      }
      // Hold of 50 ms: `a` and `b` overrun it, so each successor gets in after 50 ms of the
      // previous holder's own run. `c` must not start as soon as `b` does.
      await Promise.all([
        instance.lock('zone-1', task('a', 200), 50),
        instance.lock('zone-1', task('b', 200), 50),
        instance.lock('zone-1', task('c', 1), 50),
      ])
      expect(started.b! - started.a!).toBeGreaterThanOrEqual(40)
      expect(started.c! - started.b!).toBeGreaterThanOrEqual(40)
    })
  })

  it('a stored token no key can decrypt → reauth_required, without throwing across the RPC', async () => {
    const userId = await createUser()
    const connectionId = await createConnection({ userId, accessToken: 'current', refreshToken: 'r', accessExpiresAt: Date.now() + 3_600_000 })
    await env.DB.prepare('UPDATE cf_connections SET access_token_enc = ?2 WHERE id = ?1').bind(connectionId, 'v1.k-retired.AAAA.BBBB').run()
    expect(await brokerFor(connectionId).getAccessToken(connectionId)).toEqual({ status: 'reauth_required' })
  })

  it('a refresh that returns scopes keeps has_registrar in step with them', async () => {
    const { connectionId } = await expiredConnection()
    await env.DB.prepare('UPDATE cf_connections SET has_registrar = 1 WHERE id = ?1').bind(connectionId).run()
    const stub = brokerFor(connectionId)
    await runInDurableObject(stub, (instance: ConnectionBroker) => {
      instance.refreshTokens = async (): Promise<RefreshResult> => ({ ok: true, accessToken: 'a2', refreshToken: 'r2', expiresIn: 3600, scope: 'zone.read email-routing-rule.write' })
    })
    expect(await stub.getAccessToken(connectionId)).toMatchObject({ status: 'ok', accessToken: 'a2' })
    const row = await env.DB.prepare('SELECT has_registrar FROM cf_connections WHERE id = ?1').bind(connectionId).first<{ has_registrar: number }>()
    expect(row?.has_registrar).toBe(0)
  })
})
