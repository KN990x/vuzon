// `pnpm prod:smoke`: quick production check, with no credentials and without changing anything for
// users. Exits with a non-zero code if anything fails.
//
// App host:
//   1. `/` → 200 with the SPA shell and the app headers (src/shared/routes.ts).
//   2. `/healthz` → 200 `{"ok":true}` with the Worker's headers (`lib/security-headers.ts`).
//   3. `/api/me` without a session → 401 `auth.unauthorized`.
//   4. `/auth/login` → 302 to `dash.cloudflare.com/oauth2/auth` with `LOGIN_SCOPES`, PKCE S256, the
//      app's `redirect_uri` and the `__Host-vuzon_oauth` cookie. Leaves an unused `oauth_states` row,
//      which the cron purges (it expires after 10 minutes).
//   5. `/manifest.webmanifest` → 200 JSON with its content type, and `/sw.js` → 200 JavaScript, not
//      cached and carrying the build version (the installable app), and `/robots.txt` → Disallow.
//   6. Every other app route (`SPA_ROUTES`, `APP_ASSET_ROUTES`, the files in `public/`) → 200 from
//      the app itself: a 301 means the zone's Single Redirect to vuzon.cc is missing its exclusion.
//   6b. Website pages (`/cloud/`, `/privacy/`, `/es/`) → 301 to the website: without the Single
//      Redirect they would be served on the app's origin, outside the app's CSP.
// Website hosts (SITE_HEADER_HOSTS in src/shared/routes.ts):
//   7. `/` → 200 with the website's HTML and headers (HSTS with preload, frame-ancestors), never the
//      app's; `noindex` only on the rehearsal host. `/robots.txt` allows crawling. The app's routes
//      (`/api/me`, `/auth/login`, `/sw.js`, `/buy`) → 404. `/api/owner` (the "View owner details"
//      button) → 404, or 200 if its switch is on; never cached. Its body is never printed.
//
// Variables:
//   SMOKE_URL         origin to test (default https://app.vuzon.cc).
//   SMOKE_OAUTH_BASE  expected OAuth server (default https://dash.cloudflare.com).
//   SMOKE_IP          connect to this IP instead of resolving the name (e.g. 104.16.0.1 to force an
//                     edge IP when the local network blocks Cloudflare). SNI is still the host.
import { readdirSync, statSync } from 'node:fs'
import type { LookupFunction } from 'node:net'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

import { OWNER_DETAILS_PATH, OWNER_DETAILS_PUBLISHED } from '../../site/src/lib/owner.ts'
import { APP_ASSET_ROUTES, SITE_HEADER_HOSTS, SPA_ROUTES } from '../src/shared/routes.ts'
import { LOGIN_SCOPES } from '../src/worker/oauth/config.ts'

const base = new URL(process.env.SMOKE_URL ?? 'https://app.vuzon.cc')
const oauthBase = process.env.SMOKE_OAUTH_BASE ?? 'https://dash.cloudflare.com'
const forcedIp = process.env.SMOKE_IP ?? ''
const TIMEOUT_MS = 15_000

type Reply = { status: number; headers: Record<string, string | string[] | undefined>; body: string }

function get(path: string, origin: URL = base): Promise<Reply> {
  const url = new URL(path, origin)
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method: 'GET',
        headers: { 'user-agent': 'vuzon-prod-smoke', accept: '*/*' },
        timeout: TIMEOUT_MS,
        ...(forcedIp
          ? {
              lookup: ((_host, options, callback) => {
                const family = forcedIp.includes(':') ? 6 : 4
                if (options.all) callback(null, [{ address: forcedIp, family }])
                else callback(null, forcedIp, family)
              }) as LookupFunction,
            }
          : {}),
      },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
      },
    )
    req.on('timeout', () => req.destroy(new Error(`timeout after ${TIMEOUT_MS / 1000} s`)))
    req.on('error', reject)
    req.end()
  })
}

const header = (reply: Reply, name: string): string => {
  const value = reply.headers[name.toLowerCase()]
  return Array.isArray(value) ? value.join(', ') : (value ?? '')
}

let failures = 0
const ok = (message: string) => console.log(`  ✓ ${message}`)
const bad = (message: string) => {
  failures += 1
  console.log(`  ✗ ${message}`)
}
const expect = (condition: boolean, message: string, detail = '') => (condition ? ok(message) : bad(detail ? `${message} (${detail})` : message))

/** Headers shared by the SPA and the Worker. */
function commonHeaders(reply: Reply) {
  expect(/frame-ancestors 'none'/.test(header(reply, 'content-security-policy')), "CSP with frame-ancestors 'none'", header(reply, 'content-security-policy') || 'no CSP')
  expect(/max-age=(\d+)/.test(header(reply, 'strict-transport-security')) && Number(/max-age=(\d+)/.exec(header(reply, 'strict-transport-security'))?.[1]) >= 31_536_000, 'HSTS of one year or more', header(reply, 'strict-transport-security') || 'no HSTS')
  expect(header(reply, 'x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff')
  expect(header(reply, 'referrer-policy') === 'no-referrer', 'Referrer-Policy: no-referrer')
  expect(header(reply, 'cross-origin-opener-policy') === 'same-origin', 'Cross-Origin-Opener-Policy: same-origin')
  expect(/noindex/.test(header(reply, 'x-robots-tag')), 'X-Robots-Tag: noindex')
}

async function step(name: string, run: () => Promise<void>) {
  console.log(name)
  try {
    await run()
  } catch (error) {
    bad(`no response: ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log(`[prod:smoke] ${base.origin}${forcedIp ? ` (connecting to ${forcedIp})` : ''}`)

await step('/ (SPA)', async () => {
  const reply = await get('/')
  expect(reply.status === 200, '200', `HTTP ${reply.status}`)
  expect(header(reply, 'content-type').startsWith('text/html'), 'HTML', header(reply, 'content-type'))
  expect(reply.body.includes('<div id="root"></div>') && reply.body.includes('<title>vuzon</title>'), 'is the app index.html')
  expect(/<script type="module"[^>]+src="\/_app\/assets\//.test(reply.body), 'loads the compiled bundle (/_app/assets/…)')
  commonHeaders(reply)
  expect(/script-src 'self'(;|$)/.test(header(reply, 'content-security-policy')), "SPA CSP: script-src 'self' without inline")
})

await step('/healthz', async () => {
  const reply = await get('/healthz')
  expect(reply.status === 200, '200', `HTTP ${reply.status}`)
  let body: unknown = null
  try {
    body = JSON.parse(reply.body)
  } catch {
    // stays null
  }
  expect((body as { ok?: unknown } | null)?.ok === true, '{"ok":true}', reply.body.slice(0, 80))
  commonHeaders(reply)
  expect(/default-src 'none'/.test(header(reply, 'content-security-policy')), "Worker CSP: default-src 'none'")
  expect(header(reply, 'cache-control').includes('no-store'), 'Cache-Control: no-store')
})

await step('/api/me without a session', async () => {
  const reply = await get('/api/me')
  expect(reply.status === 401, '401', `HTTP ${reply.status}`)
  expect(/"code":\s*"auth\.unauthorized"/.test(reply.body), 'code auth.unauthorized', reply.body.slice(0, 80))
})

await step('/auth/login', async () => {
  const reply = await get('/auth/login')
  expect(reply.status === 302, '302', `HTTP ${reply.status}`)
  const location = header(reply, 'location')
  let target: URL | null = null
  try {
    target = new URL(location)
  } catch {
    // stays null
  }
  if (!target) return bad(`redirects to ${location || '(nothing)'}`)
  expect(`${target.origin}${target.pathname}` === `${oauthBase}/oauth2/auth`, `goes to ${oauthBase}/oauth2/auth`, `${target.origin}${target.pathname}`)
  const params = target.searchParams
  expect(params.get('scope') === LOGIN_SCOPES.join(' '), 'scopes = LOGIN_SCOPES', params.get('scope') ?? 'no scope')
  expect(params.get('response_type') === 'code', 'response_type=code')
  expect(params.get('code_challenge_method') === 'S256' && Boolean(params.get('code_challenge')), 'PKCE S256')
  expect(params.get('redirect_uri') === `${base.origin}/auth/callback`, `redirect_uri = ${base.origin}/auth/callback`, params.get('redirect_uri') ?? '')
  expect(Boolean(params.get('state')) && Boolean(params.get('client_id')), 'state and client_id')
  const cookie = header(reply, 'set-cookie')
  expect(/__Host-vuzon_oauth=/.test(cookie) && /;\s*Secure/i.test(cookie) && /;\s*HttpOnly/i.test(cookie), 'cookie __Host-vuzon_oauth Secure and HttpOnly')
})

await step('/manifest.webmanifest', async () => {
  const reply = await get('/manifest.webmanifest')
  expect(reply.status === 200, '200', `HTTP ${reply.status}`)
  expect(header(reply, 'content-type').startsWith('application/manifest+json'), 'application/manifest+json', header(reply, 'content-type'))
  type Manifest = { name?: unknown; start_url?: unknown; icons?: unknown }
  let manifest: Manifest | null = null
  try {
    manifest = JSON.parse(reply.body) as Manifest
  } catch {
    // stays null
  }
  expect(manifest?.name === 'vuzon' && manifest.start_url === '/?source=pwa' && Array.isArray(manifest.icons), 'valid JSON (name, start_url, icons)', reply.body.slice(0, 80))
})

await step('/sw.js', async () => {
  const reply = await get('/sw.js')
  expect(reply.status === 200, '200', `HTTP ${reply.status}`)
  expect(/javascript/.test(header(reply, 'content-type')), 'JavaScript', header(reply, 'content-type'))
  expect(header(reply, 'cache-control') === 'no-cache', 'Cache-Control: no-cache', header(reply, 'cache-control') || 'no Cache-Control')
  expect(/const CACHE = 'vuzon-[0-9a-f]{12}'/.test(reply.body), 'with the build version', reply.body.slice(0, 80))
})

await step('/robots.txt', async () => {
  const reply = await get('/robots.txt')
  expect(reply.status === 200 && /Disallow: \/\s*$/.test(reply.body), 'Disallow: /', `HTTP ${reply.status}`)
})

await step('app routes are served by the app, not redirected', async () => {
  // `/offline.html` is the asset behind `/offline`: Static Assets sends it there (307, same host).
  // @change Every file under public/, not its top-level entries: a directory (`_app/splash/`) is not a path.
  const publicDir = new URL('../public/', import.meta.url)
  const files = readdirSync(publicDir, { recursive: true, encoding: 'utf8' })
    .filter((name) => statSync(new URL(name, publicDir)).isFile())
    .map((name) => `/${name.replaceAll('\\', '/')}`)
  const paths = new Set<string>([...SPA_ROUTES, ...APP_ASSET_ROUTES, ...files])
  paths.delete('/')
  for (const path of paths) {
    const reply = await get(path)
    if (path === '/offline.html') {
      expect(reply.status === 307 && header(reply, 'location').endsWith('/offline'), `${path} → 307 /offline`, `HTTP ${reply.status} ${header(reply, 'location')}`)
      continue
    }
    expect(reply.status === 200, `${path} → 200`, `HTTP ${reply.status}${header(reply, 'location') ? ` → ${header(reply, 'location')}` : ''}`)
  }
})

// @change Defense in depth: the app origin must never serve website HTML (it would run next to the
// session cookie without the app's CSP). Only the zone's Single Redirect, outside this repo, keeps it so.
await step('website pages are not served on the app host', async () => {
  const website = SITE_HEADER_HOSTS[0]?.host
  for (const path of ['/cloud/', '/privacy/', '/es/']) {
    const reply = await get(path)
    const location = header(reply, 'location')
    const toWebsite = website !== undefined && location.startsWith(`https://${website}/`)
    expect(reply.status === 301 && toWebsite, `${path} → 301 https://${website}${path}`, `HTTP ${reply.status}${location ? ` → ${location}` : ''}`)
  }
})

for (const { host, noindex } of SITE_HEADER_HOSTS) {
  const site = new URL(`https://${host}`)
  await step(`${host} / (website)`, async () => {
    const reply = await get('/', site)
    expect(reply.status === 200, '200', `HTTP ${reply.status}`)
    expect(/<html lang="en"/.test(reply.body) && !reply.body.includes('<div id="root"></div>'), 'is the website, not the app shell')
    expect(/preload/.test(header(reply, 'strict-transport-security')), 'HSTS with preload', header(reply, 'strict-transport-security') || 'no HSTS')
    expect(header(reply, 'content-security-policy') === "frame-ancestors 'none'", "CSP header: frame-ancestors 'none' only", header(reply, 'content-security-policy'))
    expect(header(reply, 'x-frame-options') === 'DENY', 'X-Frame-Options: DENY')
    const robotsTag = header(reply, 'x-robots-tag')
    expect(noindex ? /noindex/.test(robotsTag) : robotsTag === '', noindex ? 'noindex (rehearsal host)' : 'indexable', robotsTag || 'no X-Robots-Tag')
  })
  await step(`${host} /robots.txt`, async () => {
    const reply = await get('/robots.txt', site)
    expect(reply.status === 200 && /Allow: \//.test(reply.body) && /Sitemap:/.test(reply.body), 'Allow and Sitemap', `HTTP ${reply.status}`)
  })
  await step(`${host} ${OWNER_DETAILS_PATH} (switch ${OWNER_DETAILS_PUBLISHED ? 'on' : 'off'})`, async () => {
    const reply = await get(OWNER_DETAILS_PATH, site)
    const expected = OWNER_DETAILS_PUBLISHED ? 200 : 404
    expect(reply.status === expected, String(expected), `HTTP ${reply.status}`)
    expect(header(reply, 'cache-control') === 'no-store', 'Cache-Control: no-store', header(reply, 'cache-control') || 'no Cache-Control')
    if (OWNER_DETAILS_PUBLISHED) expect(/noindex/.test(header(reply, 'x-robots-tag')), 'X-Robots-Tag: noindex')
  })
  await step(`${host}: no app routes`, async () => {
    for (const path of ['/api/me', '/auth/login', '/sw.js', '/buy']) {
      const reply = await get(path, site)
      expect(reply.status === 404 && !header(reply, 'set-cookie'), `${path} → 404`, `HTTP ${reply.status}`)
    }
  })
}

if (failures > 0) {
  console.error(`[prod:smoke] ✗ ${failures} check(s) failed.`)
  process.exit(1)
}
console.log('[prod:smoke] ✅ all good.')
