// Allowlist logger. Everything the Worker writes to the logs goes through here, as one JSON
// line (Workers Logs indexes it by field).
//
// Never reaches the logs: tokens (OAuth, session, state), the callback `code`, emails, Cloudflare
// bodies or messages, URLs with a query. By construction:
//   - only the fields in `FIELDS` are written; anything else is dropped;
//   - values are numbers, booleans or short "machine" strings (`SAFE_TEXT`): no `@`,
//     spaces, `?`, `=` or `%`, so neither an email nor a query string fits;
//   - a token-looking string (32 or more consecutive alphanumeric characters) is replaced.
// Proven by `test/log.test.ts`, including a full sign-in against the fake Cloudflare.

/** Fields that may be written. Adding one here is a privacy decision: think it through. */
const FIELDS = new Set([
  'event', // what happened: `api.error`, `cron.purge`, `quota.warning`…
  'route', // Hono route pattern (`/api/zones/:zoneId/rules`), never the URL
  'method',
  'status',
  'code', // our own or @vuzon/core error code (`cloudflare.generic`…)
  'errorName', // error class (`TypeError`, `CloudflareApiError`)
  'cfStatus', // HTTP status Cloudflare returned
  'cfCode', // Cloudflare error code (numeric) or from core's client (`upstream_timeout`)
  'metric',
  'value',
  'limit',
  'percent',
  'day',
  'count',
  'failed',
  'sessions',
  'oauthStates',
  'auditLog',
  'quotes',
  'quotaUsage',
  'checked',
])

const SAFE_TEXT = /^[A-Za-z0-9_.:/-]{1,80}$/
const TOKEN_LIKE = /[A-Za-z0-9_-]{32,}/
const REDACTED = '[redacted]'

type Value = string | number | boolean | null | undefined
export type LogFields = Record<string, Value>

function clean(value: Value): string | number | boolean | null | undefined {
  if (value === undefined) return undefined
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return REDACTED
  return SAFE_TEXT.test(value) && !TOKEN_LIKE.test(value) ? value : REDACTED
}

/** Only the allowed fields, with sanitized values. Exported for tests. */
export function sanitize(event: string, fields: Record<string, unknown> = {}): Record<string, string | number | boolean | null> {
  const entry: Record<string, string | number | boolean | null> = {}
  const safeEvent = clean(event)
  entry.event = typeof safeEvent === 'string' ? safeEvent : REDACTED
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'event' || !FIELDS.has(key)) continue
    const cleaned = clean(value as Value)
    if (cleaned !== undefined) entry[key] = cleaned
  }
  return entry
}

export type LogLevel = 'info' | 'warn' | 'error'

export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, ...sanitize(event, fields) })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}
