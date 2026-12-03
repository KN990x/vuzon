import { ERROR_CODES, isSameOriginAllowed, PanelRequestError } from '@vuzon/core/http'
import type { Context, MiddlewareHandler } from 'hono'

import { readSessionCookie, setSessionCookie, validateSession } from '../auth/sessions'
import type { AppEnv } from '../types'
import { rateLimitedJson, userMutationAllowed } from './rate-limit'

// Error codes specific to the hosted service. The @vuzon/core ones live in ERROR_CODES, including those
// for multi-zone hosts (`auth.reconnect_required`, `zone.not_found`, `zone.lost_access`). Same
// `{ error, code }` envelope: `error` is a fallback English text; the SPA translates by `code`.
export const CLOUD_ERRORS = {
  /** JSON only on mutations. */
  UNSUPPORTED_MEDIA_TYPE: 'request.unsupported_media_type',
  /** Cloudflare did not respond (when refreshing the token). Retry later. */
  UPSTREAM_UNAVAILABLE: 'cloudflare.unavailable',
  /** An optional permission is missing (the user unticked it in Cloudflare): re-authorize. */
  SCOPE_MISSING: 'auth.scope_missing',
  /** Per-user domain quota (`MAX_ZONES_PER_USER`). */
  ZONE_LIMIT: 'zone.limit_reached',
  /** Quota of new destinations per user per day (`MAX_DESTINATIONS_PER_DAY`). */
  ADDRESS_DAILY_LIMIT: 'address.daily_limit',
  /** Domain searches per user (`RL_USER`, `registrar-search:` key). */
  SEARCH_RATE_LIMITED: 'request.rate_limited',
  /** `POST /api/account/delete` without `{ confirm: true }`. */
  DELETE_UNCONFIRMED: 'account.delete_unconfirmed',
  /** No route here (JSON 404 of the app host's API). */
  ROUTE_NOT_FOUND: 'route.not_found',
} as const

export function errorJson(c: Context, status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 502 | 503, code: string, error: string) {
  return c.json({ error, code }, status)
}

/**
 * Body size cap for requests to /api and /auth (413 `request.too_large`). The largest thing the SPA
 * sends is a rule with a few destinations (< 2 KB). Besides curbing abuse, it keeps zod from
 * validating huge collections.
 */
export const MAX_BODY_BYTES = 16 * 1024

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * CSRF defense for /api and /auth: core's `isSameOriginAllowed` (Sec-Fetch-Site / Origin) and, on
 * mutations, JSON-only bodies (415 otherwise). No CORS: preflights get no answer and no
 * Access-Control-* header is added, so a foreign origin cannot read anything.
 */
export const csrfAndJsonOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  const req = c.req
  const allowed = isSameOriginAllowed({
    method: req.method,
    fetchSite: req.header('sec-fetch-site') ?? null,
    origin: req.header('origin') ?? null,
    host: req.header('host') ?? null,
  })
  if (!allowed) return errorJson(c, 403, ERROR_CODES.CSRF_BLOCKED, 'Cross-site request blocked')

  if (MUTATING.has(req.method)) {
    const type = (req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
    const length = Number(req.header('content-length') ?? '0')
    const hasBody = length > 0 || req.header('transfer-encoding') !== undefined
    // With a type, it must be JSON; without a type, only allowed with no body (e.g. an empty POST).
    if ((type && type !== 'application/json') || (!type && hasBody)) {
      return errorJson(c, 415, CLOUD_ERRORS.UNSUPPORTED_MEDIA_TYPE, 'Only application/json is accepted')
    }
  }
  await next()
}

/**
 * 401 `auth.unauthorized` without a valid session; otherwise sets `userId` and `sessionId`. Mutations
 * also go through the per-user limit (429 `rate_limit.api`).
 */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = readSessionCookie(c)
  const session = await validateSession(c.env.DB, token)
  if (!session) return errorJson(c, 401, ERROR_CODES.AUTH_UNAUTHORIZED, 'Not signed in')
  // @change Send the cookie again when the idle window moves: its `Max-Age` was set once at sign-in,
  // so the browser dropped an active session 7 days after it began and the 30-day cap never applied.
  if (session.touched && token) setSessionCookie(c, token, session.expiresAt)
  if (MUTATING.has(c.req.method) && !(await userMutationAllowed(c.env, session.userId))) return rateLimitedJson(c)
  c.set('userId', session.userId)
  c.set('sessionId', session.sessionId)
  await next()
}

// @change One body reader for every mutation (zones and registrar had their own copies).
/** JSON body of a mutation; empty → `{}`. Broken JSON → 400 `request.malformed`. */
export async function readJson(c: Context<AppEnv>): Promise<unknown> {
  const text = await c.req.text()
  if (!text.trim()) return {}
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new PanelRequestError('Malformed request body', { status: 400, code: ERROR_CODES.REQUEST_MALFORMED })
  }
}

/** Like `readJson`, but anything that is not an object reads as `{}` (the schemas then reject it). */
export async function readJsonObject(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const value = await readJson(c)
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}
