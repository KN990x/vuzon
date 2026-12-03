import type { MiddlewareHandler } from 'hono'

// Headers for everything Hono answers on the app host (/api, /auth, /healthz). The SPA shell and
// the PWA files carry their own (`shellHeaders()` in `src/shared/routes.ts`). Nothing here renders as a page: the CSP blocks everything.
const HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  // Two years. No `preload`: it is nearly irreversible and affects all of vuzon.cc; decided separately.
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  // API responses cannot be embedded from another origin (not even with <img> or <script>).
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next()
  for (const [name, value] of Object.entries(HEADERS)) {
    // A route may set its own (e.g. a different Cache-Control); it is not overwritten.
    if (!c.res.headers.has(name)) c.header(name, value)
  }
}
