import { expect, test } from '@playwright/test'

import { OWNER_DETAILS_PATH, OWNER_DETAILS_PUBLISHED, OWNER_LABELS } from '../../site/src/lib/owner'
import { collectCspViolations, seriousA11yViolations } from './support'

// The "View owner details" button of the website's legal pages. Each block runs in one position of the
// switch, so the change that turns it on is the one that gets the button tested. The values are the
// invented ones of `env.e2e` (wrangler.jsonc).
const SITE = 'http://localhost:3101'
const PAGES = [
  ['en', '/legal/'],
  ['en', '/privacy/'],
  ['es', '/es/legal/'],
  ['es', '/es/privacy/'],
] as const

test.describe('owner details, switch off', () => {
  test.skip(OWNER_DETAILS_PUBLISHED, 'the switch is on')

  test('the route is an uncached 404', async ({ request }) => {
    const response = await request.get(`${SITE}${OWNER_DETAILS_PATH}`)
    expect(response.status()).toBe(404)
    expect(response.headers()['cache-control']).toBe('no-store')
    expect(await response.text()).not.toContain('Invented Name')
  })

  for (const [lang, path] of PAGES) {
    test(`no button on ${path}, and the details are given on request`, async ({ page }) => {
      await page.goto(`${SITE}${path}`)
      await expect(page.getByRole('main')).toContainText(lang === 'es' ? 'a quien los solicite' : 'provided on request')
      await expect(page.locator('[data-owner]')).toHaveCount(0)
      await expect(page.getByRole('button', { name: OWNER_LABELS[lang].show })).toHaveCount(0)
    })
  }
})

test.describe('owner details, switch on', () => {
  test.skip(!OWNER_DETAILS_PUBLISHED, 'the switch is off')

  test('the route is neither cached nor indexed', async ({ request }) => {
    const response = await request.get(`${SITE}${OWNER_DETAILS_PATH}`)
    expect(response.status()).toBe(200)
    expect(response.headers()['cache-control']).toBe('no-store')
    expect(response.headers()['x-robots-tag']).toBe('noindex')
  })

  for (const [lang, path] of PAGES) {
    test(`by keyboard on ${path}: loading, error, retry and details`, async ({ page }) => {
      const t = OWNER_LABELS[lang]
      const violations = await collectCspViolations(page)
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      await page.route(`**${OWNER_DETAILS_PATH}`, async (route) => {
        await held
        await route.fulfill({ status: 503, json: {} })
      })
      const html = await (await page.goto(`${SITE}${path}`))?.text()
      expect(html).not.toContain('Invented Name')
      await expect(page.getByRole('main')).not.toContainText(/on request|a quien los solicite/)

      const button = page.locator('[data-owner-show]')
      await expect(button).toHaveText(t.show)
      await button.focus()
      await page.keyboard.press('Enter')
      await expect(button).toHaveText(t.loading)
      await expect(button).toHaveAttribute('aria-busy', 'true')
      release()
      await expect(page.getByRole('alert')).toContainText(t.error)
      await expect(button).toBeFocused()
      await expect(button).toHaveText(t.show)

      // The retry reaches the Worker.
      await page.unroute(`**${OWNER_DETAILS_PATH}`)
      await page.keyboard.press('Enter')
      const card = page.locator('[data-owner-card]')
      await expect(card).toBeFocused()
      for (const value of ['Invented Name', 'KN990x', 'EXAMPLE-ID', '1 Example Street, Example City', '000 000 000', 'hello@kn990x.dev']) {
        await expect(card).toContainText(value)
      }
      await expect(card.getByRole('link', { name: '000 000 000' })).toHaveAttribute('href', 'tel:000000000')
      await expect(button).toBeHidden()
      await expect(page.getByRole('alert')).toBeHidden()
      expect(await seriousA11yViolations(page)).toEqual([])
      expect(violations).toEqual([])
    })
  }
})
