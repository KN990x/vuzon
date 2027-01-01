import { CloudflareApiError } from '@vuzon/core/cloudflare'
import { ERROR_CODES, resolveApiRouteError } from '@vuzon/core/http'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { account } from './api/account'
import { registrar } from './api/registrar'
import { zones } from './api/zones'
import { auth } from './auth/routes'
import { ReconnectRequiredError, UpstreamUnavailableError } from './cf/connection'
import { OWNER_DETAILS_PATH } from '../../../site/src/lib/owner'
import { APP_ASSET_ROUTES, SPA_ROUTES } from '../shared/routes'
import { appRobots, hostKind, parseHosts, shell, site, unknownHost } from './hosts'
import { fetchAccountUsage } from './lib/cf-analytics'
import { cronJob } from './lib/cron'
import { CLOUD_ERRORS, csrfAndJsonOnly, errorJson, MAX_BODY_BYTES } from './lib/http'
import { logEvent } from './lib/log'
import { ipRateLimit } from './lib/rate-limit'
import { securityHeaders } from './lib/security-headers'
import { turnstileSiteKey } from './lib/turnstile'
import { runDailyPurge, runPurchaseSweep } from './maintenance'
import { countRequest, runDailyMetrics } from './metrics'
import { ownerDetails } from './owner'
import type { AppEnv } from './types'

export { Broker } from './broker/connection-broker'

// The app host's API: only the `assets.run_worker_first` routes (wrangler.jsonc) reach the Worker,
// and `fetch` below hands the shell, robots.txt and the PWA files out before this.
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

app.notFound((c) => errorJson(c, 404, CLOUD_ERRORS.ROUTE_NOT_FOUND, 'Not found'))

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

const DEV_SERVER = import.meta.env.MODE === 'development'
const SPA = new Set<string>(SPA_ROUTES)
const APP_ASSETS = new Set<string>(APP_ASSET_ROUTES)

export default {
  // @change One Worker for app.vuzon.cc and vuzon.cc: the host gate comes first (hosts.ts).
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url)
    const appHosts = parseHosts(env.APP_HOSTS)
    // `pnpm dev` (vite dev only; not tests, not builds): the local server is the app host.
    if (DEV_SERVER) appHosts.add(url.host)
    const kind = hostKind(url, appHosts, parseHosts(env.SITE_HOSTS))
    if (!kind) return unknownHost()

    // Request metric (Workers free quota): in memory, flushed to D1 from time to time.
    const flush = countRequest(env.DB, Date.now(), kind === 'site')
    if (flush) ctx.waitUntil(flush.catch(() => logEvent('warn', 'metrics.flush_failed')))

    const read = request.method === 'GET' || request.method === 'HEAD'
    if (kind === 'site') return read && url.pathname === OWNER_DETAILS_PATH ? ownerDetails(request, env) : site(request, env.ASSETS)
    if (read && SPA.has(url.pathname)) return shell(request, env.ASSETS, DEV_SERVER)
    if (read && APP_ASSETS.has(url.pathname)) return env.ASSETS.fetch(request)
    if (read && url.pathname === '/robots.txt') return appRobots()
    return app.fetch(request, env, ctx)
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(cronJob('cron.purge', () => runDailyPurge(env.DB)))
    ctx.waitUntil(cronJob('cron.purchases', () => runPurchaseSweep(env)))
    ctx.waitUntil(
      cronJob('cron.metrics', async () => {
        const summary = await runDailyMetrics(env.DB, Date.now(), (day) => fetchAccountUsage(env, day))
        return { day: summary.day, count: summary.warnings.length }
      }),
    )
  },
} satisfies ExportedHandler<AppEnv['Bindings']>

