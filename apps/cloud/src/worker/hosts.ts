// One Worker, two hosts: the app (app.vuzon.cc) and the website (vuzon.cc). Only the
// `assets.run_worker_first` routes of wrangler.jsonc reach the Worker; everything else is a static
// asset (the website, the SPA bundle under /_app/), served without invoking it.
//
// The host gate runs before anything else. A host in neither list gets a bare 404: the app's
// security (the OAuth redirect_uri derived from the origin, `__Host-` cookies, the Origin check)
// assumes it only ever answers on its own host.

import { shellHeaders } from '../shared/routes'

/** Hosts from a comma-separated var (`APP_HOSTS`, `SITE_HOSTS`). Hosts carry the port, if any. */
export function parseHosts(value: string | undefined): Set<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  )
}

export type HostKind = 'app' | 'site' | null

export function hostKind(url: URL, appHosts: Set<string>, siteHosts: Set<string>): HostKind {
  const host = url.host.toLowerCase()
  if (appHosts.has(host)) return 'app'
  if (siteHosts.has(host)) return 'site'
  return null
}

/** The SPA shell for one of its routes, with the app's headers. */
export async function shell(request: Request, assets: Fetcher, dev: boolean): Promise<Response> {
  const asset = await assets.fetch(new Request(new URL('/_app/', request.url), { method: request.method, headers: request.headers }))
  const response = new Response(asset.body, asset)
  for (const [name, value] of Object.entries(shellHeaders(dev))) response.headers.set(name, value)
  return response
}

/** app.vuzon.cc is the app, not a website: nothing to index (the website is vuzon.cc). */
export function appRobots(): Response {
  return new Response('User-agent: *\nDisallow: /\n', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
  })
}

/**
 * The website host. The Worker only sees its `run_worker_first` paths: `/` and `/robots.txt` are the
 * website's own files, served untouched (the Worker never rewrites the website's HTML or adds the
 * app's headers to it); every app path is the website's localized 404 page. The one route of its own,
 * the owner's details, is in owner.ts.
 */
export function site(request: Request, assets: Fetcher): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname === '/' || url.pathname === '/robots.txt') return assets.fetch(request)
  // A path that never exists: `not_found_handling: "404-page"` answers it with 404.html and a 404.
  return assets.fetch(new Request(new URL('/__not_found', url), { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers: request.headers }))
}

export function unknownHost(): Response {
  return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } })
}
