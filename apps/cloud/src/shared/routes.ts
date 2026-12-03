// Which paths reach the Worker and which headers the app's pages carry. Shared by the Worker
// (src/worker/hosts.ts) and the build (vite.config.ts writes them into `_headers`), so the shell the
// Worker serves and the app files Static Assets serves cannot drift apart. No runtime APIs here.

/** The SPA's own routes: each one answers with the shell (`/_app/index.html`). */
export const SPA_ROUTES = ['/', '/buy'] as const

/** App files the Worker hands to Static Assets as they are (their headers come from `_headers`). */
export const APP_ASSET_ROUTES = ['/sw.js', '/manifest.webmanifest', '/offline', '/offline.html', '/offline.css'] as const

/**
 * Every path that must reach the Worker, in the form `assets.run_worker_first` takes. A test keeps
 * wrangler.jsonc equal to this list: anything else is a static asset and costs no invocation.
 */
export const WORKER_FIRST = [...SPA_ROUTES, '/api/*', '/auth/*', '/healthz', '/robots.txt', ...APP_ASSET_ROUTES] as const

/** The SPA shell's headers. They live here and not in `_headers` because dev does not apply that file. */
export function shellHeaders(dev = false): Record<string, string> {
  return {
    // Strict CSP: everything from 'self', no inline scripts. `style-src 'self'` is enough because
    // React applies `style` through the CSSOM and Tailwind ships in a .css file. `frame-src
    // https://ko-fi.com`: the panel's support dialog embeds the Ko-fi widget. Turnstile (off) would
    // need https://challenges.cloudflare.com in `script-src` and `frame-src`. Not in dev: Vite
    // injects inline scripts there.
    ...(dev
      ? {}
      : {
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src https://ko-fi.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        }),
    // Two years, no `preload` on the app host.
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  }
}


/**
 * Website hosts whose `_headers` rules the build writes (src/shared/headers-file.ts). The same hosts
 * as `SITE_HOSTS` in wrangler.jsonc (a test compares them). next.vuzon.cc is the rehearsal host:
 * kept out of search engines.
 */
/** A website host and whether it must stay out of search engines (the rehearsal host). */
export type SiteHost = { host: string; noindex?: boolean }

export const SITE_HEADER_HOSTS: readonly SiteHost[] = [{ host: 'vuzon.cc' }, { host: 'next.vuzon.cc', noindex: true }]
