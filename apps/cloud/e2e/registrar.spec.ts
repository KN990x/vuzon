import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { collectCspViolations, heading, resetFake, seriousA11yViolations, signIn } from './support'

// Buying a domain with Cloudflare Registrar, against the fake Cloudflare (never the real one:
// a real purchase costs money). Signs in with no zones and buys from "Or buy one here".

/** No zones → "Or buy one here" → Registrar permission on (fake) Cloudflare → back to /buy. */
async function openBuyWithUpgrade(page: Page) {
  await signIn(page)
  await expect(heading(page)).toHaveText('Add a domain to Cloudflare')
  await page.getByTestId('no-zones-buy').click()
  await expect(heading(page)).toHaveText('Let vuzon buy domains for you')
  await page.getByRole('link', { name: 'Authorize on Cloudflare' }).click()
}

test('full purchase: permission → search → confirm → in progress (202) → done → Email Routing', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-buy', zones: [], registrar: { asyncResult: 'succeeded' } })
  const violations = await collectCspViolations(page)
  const a11y: string[] = []
  await openBuyWithUpgrade(page)

  // Search.
  await expect(heading(page)).toHaveText('Buy a domain')
  expect(new URL(page.url()).search).toBe('')
  a11y.push(...(await seriousA11yViolations(page)))
  await expect(page.getByPlaceholder('yourname')).toBeVisible()
  await page.getByLabel('Domain or word').fill('acme')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Buy acme.dev' }).click()

  // Confirm: exact price, renewal, who charges and the registration agreement.
  await expect(heading(page)).toHaveText('Buy acme.dev')
  await expect(page.getByTestId('buy-price')).toContainText('$10.11')
  await expect(page.getByTestId('buy-price')).toContainText('$10.11 per year')
  await expect(page.getByText('charged to the card on your Cloudflare account')).toBeVisible()
  await expect(page.getByText('with auto-renew off')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cloudflare domain registration agreement' })).toHaveAttribute('href', 'https://www.cloudflare.com/domain-registration-agreement/')
  const buy = page.getByRole('button', { name: 'Buy for $10.11' })
  await expect(buy).toBeDisabled()
  a11y.push(...(await seriousA11yViolations(page)))
  await page.getByRole('checkbox', { name: /I accept the/ }).check()
  await buy.click()

  // In progress (Cloudflare answered 202) and, once the status is polled, done.
  await expect(heading(page)).toHaveText('Registering acme.dev…')
  a11y.push(...(await seriousA11yViolations(page)))
  await expect(heading(page)).toHaveText('acme.dev is yours', { timeout: 15_000 })
  await expect(page.getByTestId('buy-auto-renew')).toHaveAttribute('href', 'https://dash.cloudflare.com/acc_0001/domains/registrations')
  a11y.push(...(await seriousA11yViolations(page)))
  await page.getByRole('button', { name: 'Set up email for acme.dev' }).click()

  // The new zone already belongs to the user in vuzon: onboarding continues.
  await expect(heading(page)).toHaveText('Turn on Email Routing for acme.dev')
  expect(new URL(page.url()).pathname).toBe('/')

  expect(violations).toEqual([])
  expect(a11y).toEqual([])
})

test('leaving the confirm step in one go (access revoked) leaves no purchase steps in history', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-buy-revoked', zones: [] })
  await openBuyWithUpgrade(page)
  await expect(heading(page)).toHaveText('Buy a domain')
  await page.getByLabel('Domain or word').fill('acme')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Buy acme.dev' }).click()
  await expect(heading(page)).toHaveText('Buy acme.dev')
  // The purchase and its confirm step each added a history entry.
  await expect.poll(() => page.evaluate(() => (window.history.state as { vuzonStep?: string } | null)?.vuzonStep ?? null)).not.toBeNull()

  // Access revoked just as the purchase goes out. Answered here, before the Worker: a real
  // attempt would leave acme.dev "in flight" (unknown outcome) for the other purchase tests.
  await page.route('**/api/registrar/purchases/*/register', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Reconnect', code: 'auth.reconnect_required' }) }),
  )
  await page.getByRole('checkbox', { name: /I accept the/ }).check()
  await page.getByRole('button', { name: 'Buy for $10.11' }).click()
  await expect(heading(page)).toHaveText('Reconnect your Cloudflare account')
  // Both entries are gone at once: the next "back" is not spent on a step that no longer exists.
  await expect.poll(() => page.evaluate(() => (window.history.state as { vuzonStep?: string } | null)?.vuzonStep ?? null)).toBeNull()
})

test('connection lost while buying: vuzon asks how the purchase stands instead of showing an error', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-buy-cut', zones: [], registrar: { asyncResult: 'action_required' } })
  await openBuyWithUpgrade(page)
  await page.getByLabel('Domain or word').fill('cutoff')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Buy cutoff.dev' }).click()
  // The purchase reaches vuzon; its answer never reaches the browser.
  await page.route('**/api/registrar/purchases/*/register', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await page.getByRole('checkbox', { name: /I accept the/ }).check()
  await page.getByRole('button', { name: 'Buy for $10.11' }).click()

  // Cloudflare needs the user to do something: no spinner, and the way to its dashboard.
  await expect(heading(page)).toHaveText('cutoff.dev needs you in Cloudflare')
  await expect(page.getByTestId('buy-action-required')).toHaveAttribute('href', 'https://dash.cloudflare.com/acc_0001/domains/registrations')
  expect(await seriousA11yViolations(page)).toEqual([])
  await page.getByRole('button', { name: 'Choose another domain' }).click()
  await expect(heading(page)).toHaveText('Buy a domain')
})

test('no payment method: the error says so and links to the account billing page on Cloudflare', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-buy-payment', zones: [], registrar: { paymentMissing: true } })
  const violations = await collectCspViolations(page)
  await openBuyWithUpgrade(page)

  await page.getByLabel('Domain or word').fill('acme')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Buy acme.dev' }).click()
  await page.getByRole('checkbox', { name: /I accept the/ }).check()
  await page.getByRole('button', { name: 'Buy for $10.11' }).click()

  await expect(page.getByRole('alert')).toContainText('payment')
  await expect(page.getByTestId('buy-dashboard-fix')).toHaveAttribute('href', 'https://dash.cloudflare.com/acc_0001/billing/payment-info')
  // The failed purchase is spent: the price is requested again (new idempotency key).
  await expect(page.getByRole('button', { name: 'Check the price again' })).toBeVisible()
  expect(await seriousA11yViolations(page)).toEqual([])
  expect(violations).toEqual([])
})

test('Registrar permission unchecked on Cloudflare: a clear screen, not a generic error', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-buy-denied', zones: [], withholdScopes: ['registrar-domains.admin'] })
  const violations = await collectCspViolations(page)
  await openBuyWithUpgrade(page)

  await expect(heading(page)).toHaveText('Let vuzon buy domains for you')
  await expect(page.getByTestId('upgrade-notice')).toHaveText(/You left the Registrar permission unchecked/)
  await expect(page.getByRole('link', { name: 'Authorize on Cloudflare' })).toHaveAttribute('href', '/auth/upgrade?scope=registrar&return_to=%2Fbuy')
  expect(await seriousA11yViolations(page)).toEqual([])

  // Going back leaves the account as it was (no zones).
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(heading(page)).toHaveText('Add a domain to Cloudflare')
  expect(new URL(page.url()).pathname).toBe('/')
  expect(violations).toEqual([])
})
