// Per-IP and per-user limits (Workers rate limit bindings, `RL_IP` and `RL_USER` in
// wrangler.jsonc). They are per Cloudflare location and approximate: they curb abuse, they don't
// count exactly. If the binding is missing (some tests), they don't limit.
//
// - Per IP: all of /api and /auth (120/min). On /auth (browser navigations) we go back to the SPA
//   with `?auth_error=rate_limited`; on /api, 429 `rate_limit.api` (the panel already translates it).
// - Per user: authenticated mutations (60/min), inside `requireSession`.
// - Per IP, starting a sign-in without a session (10/min, `RL_LOGIN`): each one writes an
//   `oauth_states` row, and D1 writes are a quota shared by the whole account.
import { ERROR_CODES } from '@vuzon/core/http'
import type { Context, MiddlewareHandler } from 'hono'

import type { AppEnv } from '../types'

export const RATE_LIMITED_RETRY_AFTER_S = 60

/** Client IP according to Cloudflare. Locally there is no header: everyone shares the key. */
export function clientIp(c: Context): string {
  return c.req.header('cf-connecting-ip') ?? 'local'
}

export function rateLimitedJson(c: Context) {
  c.header('Retry-After', String(RATE_LIMITED_RETRY_AFTER_S))
  return c.json({ error: 'Too many requests, wait a moment', code: ERROR_CODES.RATE_LIMIT_API }, 429)
}

async function allowed(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) return true
  return (await limiter.limit({ key })).success
}

export const ipRateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (await allowed(c.env.RL_IP, `ip:${clientIp(c)}`)) return next()
  if (c.req.path.startsWith('/auth/') && c.req.method === 'GET') {
    c.header('Retry-After', String(RATE_LIMITED_RETRY_AFTER_S))
    return c.redirect('/?auth_error=rate_limited', 302)
  }
  return rateLimitedJson(c)
}

/** Can this user make another mutation now? */
export function userMutationAllowed(env: Env, userId: string): Promise<boolean> {
  return allowed(env.RL_USER, `user:${userId}`)
}

/** Can this IP start another sign-in without a session now? */
export function signInAllowed(c: Context<AppEnv>): Promise<boolean> {
  return allowed(c.env.RL_LOGIN, `login:${clientIp(c)}`)
}
