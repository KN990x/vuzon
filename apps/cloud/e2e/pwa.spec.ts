import { expect, test } from '@playwright/test'

import { collectCspViolations, resetFake, signIn } from './support'

// Installable app: manifest, icons and service worker (src/web/pwa/sw.js). The SW must never serve
// the API or the session: `/api/me` always goes to the network.

test('the manifest is valid JSON, with its content type and icons', async ({ request }) => {
  const response = await request.get('/manifest.webmanifest')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('application/manifest+json')
  const manifest = (await response.json()) as {
    name: string
    short_name: string
    start_url: string
    scope: string
    display: string
    icons: { src: string; sizes: string; type: string; purpose: string }[]
  }
  expect(manifest).toMatchObject({ name: 'vuzon', short_name: 'vuzon', start_url: '/?source=pwa', scope: '/', display: 'standalone' })
  expect(manifest.icons.map((icon) => icon.purpose)).toEqual(['any', 'any', 'maskable'])
  for (const icon of [...manifest.icons, { src: '/apple-touch-icon.png' }]) {
    const image = await request.get(icon.src)
    expect(image.status(), icon.src).toBe(200)
    expect(image.headers()['content-type'], icon.src).toBe('image/png')
  }
})

test('the service worker is served uncached and with the build version', async ({ request }) => {
  const response = await request.get('/sw.js')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('javascript')
  expect(response.headers()['cache-control']).toBe('no-cache')
  const source = await response.text()
  expect(source).not.toContain('__BUILD_ID__')
  expect(source).toMatch(/const CACHE = 'vuzon-[0-9a-f]{12}'/)
  expect((await request.get('/offline')).status()).toBe(200)
})

test('the service worker controls the app but does not touch /api/me; offline, the offline page', async ({ page, context, request }) => {
  await resetFake(request, { sub: 'e2e-pwa', routingEnabled: ['example.com'], addresses: { 'me@inbox.example': true } })
  const violations = await collectCspViolations(page)
  await signIn(page)
  await page.getByRole('button', { name: 'example.com' }).click()
  await expect(page.getByTestId('zone-switcher')).toBeVisible()
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
  expect(scope).toBe('http://127.0.0.1:3101/')

  // With the SW already active: the page comes from it (network first), the session does not.
  const me = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/me')
  const navigation = await page.reload()
  expect(navigation?.fromServiceWorker()).toBe(true)
  expect((await me).fromServiceWorker()).toBe(false)
  await expect(page.getByTestId('zone-switcher')).toBeVisible()
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).navigationPreload.getState())).toMatchObject({ enabled: true })

  // Signing in again goes through the worker (its navigation preload): the single-use OAuth
  // callback is requested once, so the session still comes out of it (a second request would fail).
  await page.getByRole('banner').getByRole('button', { name: 'Account' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await page.getByTestId('signin').click()
  await page.getByRole('button', { name: 'example.com' }).or(page.getByTestId('zone-switcher')).first().waitFor()
  expect(await page.evaluate(async () => (await fetch('/api/me')).status)).toBe(200)

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re offline')
  await expect(page.getByRole('link', { name: /Try again/ })).toHaveAttribute('href', '/')
  await context.setOffline(false)
  expect(violations).toEqual([])
})
