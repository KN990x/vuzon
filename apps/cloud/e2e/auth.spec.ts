import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'

// Full OAuth login against the fake Cloudflare (127.0.0.1:3102), which grants consent
// without a screen. Each test resets the fake with its own scenario.
const FAKE = 'http://127.0.0.1:3102'

async function resetFake(request: APIRequestContext, scenario: Record<string, unknown> = {}) {
  const response = await request.post(`${FAKE}/__reset`, { data: scenario })
  expect(response.status()).toBe(204)
}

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

async function signIn(page: Page) {
  await page.goto('/')
  await page.getByTestId('signin').click()
}

// After signing in, with no domains added: the first onboarding step.
const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'Choose a domain' })

/** Straight to the panel: zone with Email Routing enabled and a verified destination (no onboarding). */
async function signInToPanel(page: Page, request: APIRequestContext, sub: string) {
  await resetFake(request, { sub, routingEnabled: ['example.com'], addresses: { 'me@inbox.example': true } })
  await signIn(page)
  await page.getByRole('button', { name: 'example.com' }).click()
  await expect(page.getByTestId('zone-switcher')).toBeVisible()
}

async function accountMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Account' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

test('login with (fake) Cloudflare: returns to the app with a __Host- session and no CSP violations', async ({ page, context, request }) => {
  await resetFake(request, { sub: 'e2e-user-login' })
  const violations = await collectCspViolations(page)
  await signIn(page)
  await expect(home(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/')

  const cookies = await context.cookies()
  const session = cookies.find((cookie) => cookie.name === '__Host-vuzon_session')
  expect(session).toMatchObject({ httpOnly: true, secure: true, path: '/', sameSite: 'Lax' })
  // The state cookie is single-use: the callback deletes it.
  expect(cookies.some((cookie) => cookie.name === '__Host-vuzon_oauth')).toBe(false)

  // Still signed in after reloading.
  await page.reload()
  await expect(home(page)).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(violations).toEqual([])
})

test('returns to the SPA route the sign-in started from (return_to)', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-user-return' })
  await page.goto('/?x=1')
  await expect(page.getByTestId('signin')).toHaveAttribute('href', `/auth/login?return_to=${encodeURIComponent('/?x=1')}`)
  await page.getByTestId('signin').click()
  await expect(home(page)).toBeVisible()
  expect(page.url()).toBe('http://127.0.0.1:3101/?x=1')
})

test('cancelling on Cloudflare shows the notice and leaves a clean URL', async ({ page, request }) => {
  await resetFake(request)
  await page.goto('/')
  // /auth/login from the browser context (sets the state cookie) without following the redirect,
  // then consent with `fake_deny=1`: the fake returns to the callback with `error=access_denied`.
  const login = await page.context().request.get('/auth/login', { maxRedirects: 0 })
  expect(login.status()).toBe(302)
  const authorize = new URL(login.headers()['location'] ?? '')
  authorize.searchParams.set('fake_deny', '1')
  await page.goto(authorize.toString())
  await expect(page.getByTestId('auth-error')).toHaveText('You cancelled the sign-in on Cloudflare. Nothing was shared.')
  expect(page.url()).toBe('http://127.0.0.1:3101/')
})

test('sign out from the panel account menu', async ({ page, request }) => {
  await signInToPanel(page, request, 'e2e-user-logout')
  await accountMenu(page, 'Sign out')
  await expect(page.getByTestId('signin')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('signin')).toBeVisible()
})

test('disconnecting Cloudflare asks for confirmation and revokes', async ({ page, request }) => {
  await signInToPanel(page, request, 'e2e-user-disconnect')
  await accountMenu(page, 'Disconnect Cloudflare')
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Disconnect your Cloudflare account?')
  await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await expect(page.getByTestId('signin')).toBeVisible()
  // The revocation was confirmed: no "could not revoke" notice.
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('a failed disconnect keeps the session instead of pretending it signed out', async ({ page, request }) => {
  await signInToPanel(page, request, 'e2e-user-disconnect-fails')
  await page.route('**/api/account/disconnect', (route) => route.fulfill({ status: 503, json: { error: 'Unavailable', code: 'internal' } }))
  await accountMenu(page, 'Disconnect Cloudflare')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect', exact: true }).click()
  // Nothing was disconnected: the panel comes back (so it can be retried), not the sign-in screen.
  await expect(page.getByTestId('zone-switcher')).toBeVisible()
  await expect(page.getByTestId('signin')).toHaveCount(0)
})

test('delete the account from the menu: confirmation, back to sign-in and the account is gone', async ({ page, request }) => {
  await signInToPanel(page, request, 'e2e-user-delete')
  await accountMenu(page, 'Delete my account')
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Delete your vuzon account?')
  await expect(dialog).toContainText('keep working')
  await dialog.getByRole('button', { name: 'Delete account', exact: true }).click()
  await expect(page.getByTestId('signin')).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Your vuzon account was deleted. Your aliases keep working in Cloudflare.')
  await page.reload()
  await expect(page.getByTestId('signin')).toBeVisible()
})

test('delete the account from the Reconnect screen', async ({ page, request }) => {
  await signInToPanel(page, request, 'e2e-user-delete-reconnect')
  const refresh = page.getByRole('button', { name: 'Refresh' })
  await expect(refresh).toBeEnabled()
  await request.post(`${FAKE}/__revoke_all`)
  await refresh.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reconnect your Cloudflare account')
  await page.getByRole('button', { name: 'Delete my account' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete account', exact: true }).click()
  await expect(page.getByTestId('signin')).toBeVisible()
  // The tokens were already revoked: depending on how Cloudflare answers the second revocation, the notice may add the note.
  await expect(page.getByRole('status')).toContainText('Your vuzon account was deleted')
})

test('delete the account from the onboarding footer, before finishing setup', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-user-delete-onboarding' })
  await signIn(page)
  await expect(home(page)).toBeVisible()
  const footer = page.getByTestId('onboarding-account')
  await footer.getByRole('button', { name: 'Delete my account' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Delete your vuzon account?')
  // Cancelling deletes nothing.
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(home(page)).toBeVisible()

  await footer.getByRole('button', { name: 'Delete my account' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete account', exact: true }).click()
  await expect(page.getByTestId('signin')).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Your vuzon account was deleted. Your aliases keep working in Cloudflare.')
  await page.reload()
  await expect(page.getByTestId('signin')).toBeVisible()
})

test('the onboarding footer also signs out, and is absent from the panel (it lives in the account menu)', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-user-onboarding-footer', routingEnabled: ['example.com'], addresses: { 'me@inbox.example': true } })
  await signIn(page)
  await expect(home(page)).toBeVisible()
  await expect(page.getByTestId('onboarding-account')).toBeVisible()
  await page.getByRole('button', { name: 'example.com' }).click()
  await expect(page.getByTestId('zone-switcher')).toBeVisible()
  await expect(page.getByTestId('onboarding-account')).toHaveCount(0)

  await accountMenu(page, 'Sign out')
  await resetFake(request, { sub: 'e2e-user-onboarding-footer-2' })
  await signIn(page)
  await expect(home(page)).toBeVisible()
  await page.getByTestId('onboarding-account').getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByTestId('signin')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('signin')).toBeVisible()
})

test('access revoked on Cloudflare while the panel is open → Reconnect screen', async ({ page, request }) => {
  await signInToPanel(page, request, 'e2e-user-revoked')
  // The panel finishes its first load (with the refresh button disabled meanwhile).
  const refresh = page.getByRole('button', { name: 'Refresh' })
  await expect(refresh).toBeEnabled()
  await request.post(`${FAKE}/__revoke_all`)
  await refresh.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reconnect your Cloudflare account')
})

test('refresh rejected by Cloudflare → Reconnect screen; reconnecting fixes it', async ({ page, request }) => {
  // 30 s access token (less than the refresh margin): /api/me refreshes and Cloudflare rejects it.
  await resetFake(request, { sub: 'e2e-user-reconnect', invalidGrant: true, accessTtl: 30 })
  await signIn(page)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reconnect your Cloudflare account')

  await resetFake(request, { sub: 'e2e-user-reconnect' })
  await page.getByTestId('reconnect').click()
  await expect(home(page)).toBeVisible()
})

test('the callback without a valid state does not sign in', async ({ page }) => {
  await page.goto('/auth/callback?state=fake&code=fake')
  await expect(page.getByTestId('auth-error')).toHaveText('The sign-in link expired or was already used. Try again.')
})
