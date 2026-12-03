import { CloudflareApiError } from '@vuzon/core/cloudflare'
import { ERROR_CODES, resolveApiRouteError } from '@vuzon/core/http'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { account } from './api/account'
import { registrar } from './api/registrar'
import { zones } from './api/zones'
import { auth } from './auth/routes'
import { ReconnectRequiredError, UpstreamUnavailableError } from './cf/connection'
import { fetchAccountUsage } from './lib/cf-analytics'
import { csrfAndJsonOnly, errorJson, MAX_BODY_BYTES } from './lib/http'
import { logEvent } from './lib/log'
import { ipRateLimit } from './lib/rate-limit'
import { securityHeaders } from './lib/security-headers'
import { turnstileSiteKey } from './lib/turnstile'
import { runDailyPurge, runPurchaseSweep } from './maintenance'
import { countRequest, runDailyMetrics } from './metrics'
import type { AppEnv } from './types'

export { ConnectionBroker } from './broker/connection-broker'

// Only the `assets.run_worker_first` routes (wrangler.jsonc) reach here; the rest is the SPA from
// Workers Static Assets.
const app = new Hono<AppEnv>()

app.use(securityHeaders)
for (const path of ['/api/*', '/auth/*']) {
  app.use(path, ipRateLimit)
  app.use(path, csrfAndJsonOnly)
  app.use(
    path,
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => errorJson(c, 413, ERROR_CODES.REQUEST_TOO_LARGE, 'Request body too large') }),
  )
}

app.get('/healthz', (c) => c.json({ ok: true }))

/** Public SPA configuration (no session): today only whether sign-in requires Turnstile. */
app.get('/api/config', (c) => c.json({ result: { turnstileSiteKey: turnstileSiteKey(c.env) } }))

app.route('/auth', auth)
app.route('/api', account)
app.route('/api', zones)
app.route('/api', registrar)

app.notFound((c) => c.json({ error: 'Not found', code: 'route.not_found' }, 404))

// Errors: connection ones with their code; everything else through core's `resolveApiRouteError`
// (Cloudflare text never reaches the client). Core's log (`console.error` with Cloudflare's message
// and details, which may contain emails) is replaced by the allowlist logger.
app.onError((error, c) => {
  if (error instanceof ReconnectRequiredError) return errorJson(c, 401, error.code, 'Reconnect your Cloudflare account')
  if (error instanceof UpstreamUnavailableError) {
    logEvent('warn', 'cf.unavailable', { route: c.req.routePath, method: c.req.method })
    return errorJson(c, 503, error.code, 'Cloudflare is not responding, try again')
  }
  const resolved = resolveApiRouteError(error, { log: () => {} })
  if (resolved.status >= 500) {
    logEvent('error', 'api.error', {
      route: c.req.routePath,
      method: c.req.method,
      status: resolved.status,
      code: resolved.code,
      errorName: error instanceof Error ? error.name : typeof error,
      ...(error instanceof CloudflareApiError ? { cfStatus: error.status, cfCode: error.code } : {}),
    })
  }
  return c.json(
    { error: resolved.message, code: resolved.code, ...(resolved.params ? { params: resolved.params } : {}) },
    resolved.status as 400,
  )
})

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // Request metric (Workers free quota): in memory, flushed to D1 from time to time.
    const flush = countRequest(env.DB)
    if (flush) ctx.waitUntil(flush.catch(() => logEvent('warn', 'metrics.flush_failed')))
    return app.fetch(request, env, ctx)
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runDailyPurge(env.DB).then((summary) => logEvent('info', 'cron.purge', summary)))
    ctx.waitUntil(runPurchaseSweep(env).then((summary) => logEvent('info', 'cron.purchases', summary)))
    ctx.waitUntil(runDailyMetrics(env.DB, Date.now(), (day) => fetchAccountUsage(env, day)).then((summary) => logEvent('info', 'cron.metrics', { day: summary.day, count: summary.warnings.length })))
  },
} satisfies ExportedHandler<AppEnv['Bindings']>
