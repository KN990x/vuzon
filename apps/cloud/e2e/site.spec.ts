import { expect, test } from '@playwright/test'

// The website host. The same server as the app, reached as `localhost` instead of `127.0.0.1`: the
// Worker's host gate tells them apart (APP_HOSTS / SITE_HOSTS of `env.e2e` in wrangler.jsonc).
// Host-scoped `_headers` rules (the website's HSTS, frame-ancestors) are not checked here: they name
// the production hosts, so the generated file is pinned by test/hosts.test.ts and production by
// `prod:smoke`. An unknown host never reaches the Worker here (`vite preview` refuses it first):
// test/hosts.test.ts covers it.
const SITE = 'http://localhost:3101'

test('the landing page and its Spanish version are the website, not the app', async ({ page }) => {
  for (const [path, lang] of [['/', 'en'], ['/es/', 'es']] as const) {
    const response = await page.goto(`${SITE}${path}`)
    expect(response?.status(), path).toBe(200)
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await expect(page.getByTestId('signin')).toHaveCount(0)
    const headers = response?.headers() ?? {}
    expect(headers['x-robots-tag'], path).toBeUndefined()
    expect(headers['content-security-policy'] ?? '', path).not.toContain("default-src 'self'; script-src 'self';")
  }
})

test('docs pages, the website 404 and its redirects are served as assets', async ({ request }) => {
  expect((await request.get(`${SITE}/docs/`)).status()).toBe(200)
  const missing = await request.get(`${SITE}/does-not-exist/`)
  expect(missing.status()).toBe(404)
  expect(missing.headers()['content-type']).toContain('text/html')
  const moved = await request.get(`${SITE}/open-source/`, { maxRedirects: 0 })
  expect(moved.status()).toBe(301)
  expect(moved.headers()['location']).toMatch(/\/quickstart\/$/)
})

test('robots.txt allows crawling and points at the sitemap', async ({ request }) => {
  const response = await request.get(`${SITE}/robots.txt`)
  expect(response.status()).toBe(200)
  const text = await response.text()
  expect(text).toMatch(/Allow: \//)
  expect(text).toContain('Sitemap: https://vuzon.cc/sitemap-index.xml')
})

test('no app route exists on the website host', async ({ request }) => {
  for (const path of ['/buy', '/api/me', '/api/config', '/auth/login', '/healthz', '/sw.js', '/manifest.webmanifest', '/offline']) {
    const response = await request.get(`${SITE}${path}`, { maxRedirects: 0 })
    expect(response.status(), path).toBe(404)
    expect(response.headers()['set-cookie'], path).toBeUndefined()
  }
})
