import { CloudflareApiError } from '@vuzon/core/cloudflare'
import { describe, expect, it } from 'vitest'

import { isTokenRejected } from '../src/worker/cf/connection'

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
