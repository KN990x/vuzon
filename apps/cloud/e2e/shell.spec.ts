import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// The SPA: the Worker serves its shell (/_app/index.html from Static Assets) with the app headers
// (src/shared/routes.ts) and the @vuzon/panel theme. CSP violations are collected from the browser (`securitypolicyviolation`) and
// the console, so none slips through unseen.
async function collectCspViolations(page: Page): Promise<string[]> {
  const violations: string[] = []
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text())
  })
  await page.exposeFunction('reportCsp', (text: string) => violations.push(text))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      ;(window as unknown as { reportCsp: (text: string) => void }).reportCsp(
        `${event.violatedDirective} ${event.blockedURI}`,
      )
    })
  })
  return violations
}

test('the SPA loads with the sign-in screen', async ({ page }) => {
  const response = await page.goto('/')
  expect(response?.status()).toBe(200)
  await expect(page).toHaveTitle('vuzon')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Manage your email aliases')
  await expect(page.getByTestId('signin')).toHaveAttribute('href', '/auth/login')
})

test('the SPA routes return the shell; other paths and /api do not', async ({ page, request }) => {
  const response = await page.goto('/buy')
  expect(response?.status()).toBe(200)
  await expect(page.getByTestId('signin')).toBeVisible()

  // Not an app route: in production a zone redirect sends it to the website; here, its 404 page.
  const other = await request.get('/some/spa/route')
  expect(other.status()).toBe(404)
  expect(other.headers()['content-type']).toContain('text/html')

  const api = await request.get('/api/does-not-exist')
  expect(api.status()).toBe(404)
  expect(await api.json()).toMatchObject({ code: 'route.not_found' })
})

test('zero CSP violations and the shell carries the app headers', async ({ page }) => {
  const violations = await collectCspViolations(page)
  const response = await page.goto('/')
  const csp = response?.headers()['content-security-policy'] ?? ''
  expect(csp).toContain("script-src 'self'")
  expect(csp).not.toContain('unsafe-inline')
  expect(csp).toContain("frame-ancestors 'none'")
  const headers = response?.headers() ?? {}
  expect(headers['strict-transport-security']).toBe('max-age=63072000; includeSubDomains')
  expect(headers['x-robots-tag']).toBe('noindex, nofollow')
  expect(headers['referrer-policy']).toBe('no-referrer')
  expect(headers['cross-origin-opener-policy']).toBe('same-origin')
  await expect(page.getByTestId('signin')).toBeVisible()
  // Fonts are requested on paint: wait for them to load before accepting the page.
  await page.evaluate(() => document.fonts.ready)
  expect(violations).toEqual([])
})

test('the computed accent colour is the panel theme one (#ff8a1e)', async ({ page }) => {
  await page.goto('/')
  const button = page.getByTestId('signin')
  await expect(button).toBeVisible()
  // The theme token and its actual use: the primary button is solid accent (`bg-accent`) with ink text.
  const token = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim())
  expect(token.toLowerCase()).toBe('#ff8a1e')
  const style = await button.evaluate((element) => {
    const computed = getComputedStyle(element)
    return { background: computed.backgroundColor, color: computed.color }
  })
  expect(style).toEqual({ background: 'rgb(255, 138, 30)', color: 'rgb(10, 10, 10)' })
})

test('switching language uses the hosted app catalogue', async ({ page }) => {
  await page.goto('/')
  // Not while it loads: the sign-in screen replaces that one, open menu included.
  await expect(page.getByTestId('signin')).toBeVisible()
  await page.getByRole('button', { name: /language|idioma/i }).click()
  await page.getByRole('menuitemradio', { name: /español/i }).click()
  await expect(page.getByTestId('signin')).toHaveText('Entrar con Cloudflare')
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
})

test('Worker responses carry their security headers', async ({ request }) => {
  const response = await request.get('/healthz')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-security-policy']).toContain("default-src 'none'")
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(response.headers()['strict-transport-security']).toBe('max-age=63072000; includeSubDomains')
  expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow')
  expect(response.headers()['referrer-policy']).toBe('no-referrer')
  expect(response.headers()['cross-origin-resource-policy']).toBe('same-origin')
  for (const path of ['/auth/logout', '/api/me']) {
    const other = path === '/auth/logout' ? await request.post(path) : await request.get(path)
    expect(other.headers()['cache-control'], path).toBe('no-store')
  }
})

test('robots.txt blocks everything (and is not the SPA)', async ({ request }) => {
  const response = await request.get('/robots.txt')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/plain')
  expect(await response.text()).toMatch(/User-agent: \*\s+Disallow: \/\s*$/)
})
