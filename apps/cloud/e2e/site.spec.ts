import { readFileSync } from 'node:fs'

import { expect, test } from '@playwright/test'

import { collectCspViolations, seriousA11yViolations } from './support'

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

// @change Every page of the sitemap, not a sample: no CSP violation, no serious axe finding
// (WCAG 2.1 AA) and reciprocal hreflang pairs. Reads the sitemap of the build under test.
test('every sitemap page passes the CSP, axe and has its hreflang pair', async ({ page }) => {
  test.setTimeout(300_000)
  const sitemap = readFileSync(new URL('../../site/dist/sitemap-0.xml', import.meta.url), 'utf8')
  const paths = [...sitemap.matchAll(/<loc>https:\/\/vuzon\.cc([^<]*)<\/loc>/g)].map((match) => match[1] ?? '/')
  expect(paths.length).toBeGreaterThan(20)

  const violations = await collectCspViolations(page)
  // Reduced motion: no decorative animation left running for axe to wait on.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const alternates = new Map<string, Record<string, string>>()
  const problems: string[] = []
  for (const path of paths) {
    const response = await page.goto(`${SITE}${path}`)
    if (response?.status() !== 200) {
      problems.push(`${path}: HTTP ${response?.status()}`)
      continue
    }
    for (const finding of await seriousA11yViolations(page)) problems.push(`${path}: ${finding}`)
    const links = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((nodes) =>
      Object.fromEntries(nodes.map((node) => [node.getAttribute('hreflang') ?? '', new URL(node.getAttribute('href') ?? '').pathname])),
    )
    alternates.set(path, links)
  }
  for (const [path, links] of alternates) {
    const own = path.startsWith('/es/') ? 'es' : 'en'
    const other = own === 'es' ? 'en' : 'es'
    if (links[own] !== path) problems.push(`${path}: hreflang="${own}" is ${links[own] ?? 'missing'}, not itself`)
    const pair = links[other]
    if (!pair) problems.push(`${path}: no hreflang="${other}"`)
    else if (alternates.get(pair)?.[own] !== path) problems.push(`${path}: its ${other} pair ${pair} does not link back`)
  }
  expect(problems).toEqual([])
  expect(violations).toEqual([])
})
