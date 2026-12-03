// Service worker for app.vuzon.cc: just enough for the app to install and open fast, with no real
// offline mode (vuzon needs Cloudflare for everything). Emitted by the `vuzon-sw` plugin in
// vite.config.ts, which replaces __BUILD_ID__ with a build fingerprint: every deploy gets a fresh
// cache and `activate` deletes the old ones.
//
// Rules:
// - Never touches /api/*, /auth/*, /healthz, other origins or anything that is not GET: session,
//   OAuth and data always go to the network, with no cache in between.
// - Navigations: network first; when offline, /offline (public/offline.html, precached).
// - /_app/assets/* (hashed file names): cache first.
// - No skipWaiting: the new version takes over on the next launch, not mid-flow (OAuth,
//   purchase) with one version's HTML and another's JS.
const CACHE = 'vuzon-__BUILD_ID__'
// `/offline`, not `/offline.html`: Workers Static Assets redirects `.html` to the extensionless path,
// and a response that came from a redirect cannot serve a navigation (the browser rejects it).
const OFFLINE = '/offline'
const PRECACHE = [OFFLINE, '/offline.css', '/favicon.svg']
const NEVER = /^\/(?:api|auth)(?:\/|$)|^\/healthz$|^\/sw\.js$/

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('vuzon-') && key !== CACHE).map((key) => caches.delete(key))))
      // Only matters on the first install (there is no other version to take pages from).
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const page = await caches.match(OFFLINE)
        // Clean copy (without the `redirected` flag), in case the cache stored a redirected response.
        return page ? new Response(page.body, { headers: page.headers }) : Response.error()
      }),
    )
    return
  }

  if (url.pathname.startsWith('/_app/assets/')) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(request)
        if (cached) return cached
        const response = await fetch(request)
        if (response.ok) await cache.put(request, response.clone())
        return response
      }),
    )
  }
})
