import { CloudflareApiError } from '@vuzon/core/cloudflare'
import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

import { isTokenRejected, markReauthRequired } from '../src/worker/cf/connection'
import { createConnection, createUser } from './helpers'

// Responses seen against real Cloudflare in the phase 0 spike (2026-12-02).
const error = (status: number, code: number, message: string) => new CloudflareApiError(message, { status, code: String(code) })

describe('isTokenRejected', () => {
  it('revoked token: 403, 9109, "Invalid access token" → reconnect', () => {
    expect(isTokenRejected(error(403, 9109, 'Invalid access token'))).toBe(true)
  })

  it('401 → reconnect', () => {
    expect(isTokenRejected(error(401, 10000, 'Authentication error'))).toBe(true)
  })

  it('missing scope (9109 "Unauthorized to access requested resource") → do not reconnect', () => {
    expect(isTokenRejected(error(403, 9109, 'Unauthorized to access requested resource'))).toBe(false)
  })

  it('missing scope (10000 "Authentication error", e.g. Email Routing without Zone Settings) → do not reconnect', () => {
    expect(isTokenRejected(error(403, 10000, 'Authentication error'))).toBe(false)
  })

  it('a non-Cloudflare error → no', () => {
    expect(isTokenRejected(new Error('boom'))).toBe(false)
  })
})

const status = async (id: string) =>
  (await env.DB.prepare('SELECT status FROM cf_connections WHERE id = ?1').bind(id).first<{ status: string }>())?.status

describe('markReauthRequired', () => {
  it('flags only the token that was rejected, not one stored after it', async () => {
    const userId = await createUser()
    const current = Date.now() + 3_600_000
    const connectionId = await createConnection({ userId, accessToken: 'new', refreshToken: 'r', accessExpiresAt: current })
    // A late 401 for the token this row held before a reconnection.
    await markReauthRequired(env.DB, connectionId, current - 3_600_000)
    expect(await status(connectionId)).toBe('active')
    await markReauthRequired(env.DB, connectionId, current)
    expect(await status(connectionId)).toBe('reauth_required')
  })
})
