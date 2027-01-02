import { expect, test } from '@playwright/test'

import { collectCspViolations, FAKE, heading, resetFake, seriousA11yViolations, signIn } from './support'

// Onboarding and panel against the fake Cloudflare (127.0.0.1:3102). Each test resets the
// fake with its own scenario; `POST /__verify` stands in for "clicking the link in the verification email".

test('full onboarding: domain → Email Routing (with foreign MX) → verified destination → first alias → panel', async ({ page, request }) => {
  await resetFake(request, {
    sub: 'e2e-onboarding',
    zones: [{ id: 'zone_0001', name: 'example.com', accountId: 'acc_0001', mx: ['mx.other-provider.example'] }],
  })
  const violations = await collectCspViolations(page)
  const a11y: string[] = []
  await signIn(page)

  // 1. Choose a domain.
  await expect(heading(page)).toHaveText('Choose a domain')
  a11y.push(...(await seriousA11yViolations(page)))
  await page.getByRole('button', { name: 'example.com' }).click()

  // 2. Email Routing: MX records from another provider → their host and the way to Cloudflare's DNS.
  // Cloudflare refuses while they exist, so nothing to turn on until they are gone.
  await expect(heading(page)).toHaveText('Turn on Email Routing for example.com')
  await expect(page.getByTestId('foreign-mx')).toContainText('mx.other-provider.example')
  await expect(page.getByRole('link', { name: 'Open its DNS in Cloudflare' })).toHaveAttribute(
    'href',
    'https://dash.cloudflare.com/acc_0001/example.com/dns/records',
  )
  const enable = page.getByRole('button', { name: 'Turn on Email Routing' })
  await expect(enable).toHaveCount(0)
  a11y.push(...(await seriousA11yViolations(page)))
  expect((await request.post(`${FAKE}/__mx`, { data: { zone: 'zone_0001', mx: [] } })).status()).toBe(204)
  await page.getByRole('button', { name: 'I’ve deleted them, check again' }).click()
  await enable.click()

  // 3. Destination: Cloudflare sends the email; the screen waits (polling) until it is verified.
  await expect(heading(page)).toHaveText('Where should your mail go?')
  a11y.push(...(await seriousA11yViolations(page)))
  await page.getByLabel('Your inbox').fill('me@inbox.example')
  await page.getByRole('button', { name: 'Send the verification email' }).click()
  await expect(page.getByTestId('destination-pending')).toContainText('me@inbox.example')
  expect((await request.post(`${FAKE}/__verify`, { data: { email: 'me@inbox.example' } })).status()).toBe(204)

  // 4. First alias.
  await expect(heading(page)).toHaveText('Create your first alias', { timeout: 10_000 })
  a11y.push(...(await seriousA11yViolations(page)))
  await page.getByLabel('Alias').fill('hello')
  await page.getByRole('button', { name: 'Create alias' }).click()
  await expect(page.getByTestId('alias-created')).toHaveText('hello@example.com now forwards to me@inbox.example.')
  await page.getByRole('button', { name: 'Open the panel' }).click()

  // 5. The @vuzon/panel panel, with the newly created alias and the domain switcher.
  await expect(page.getByTestId('zone-switcher')).toHaveAttribute('data-zone', 'zone_0001')
  await expect(page.getByText('hello@example.com').first()).toBeVisible()
  a11y.push(...(await seriousA11yViolations(page)))

  // On reload there is no onboarding any more: straight to the panel.
  await page.reload()
  await expect(page.getByTestId('zone-switcher')).toBeVisible()

  await page.evaluate(() => document.fonts.ready)
  expect(violations).toEqual([])
  expect(a11y).toEqual([])
})

test('several domains: add another from the switcher and switch between them', async ({ page, request }) => {
  await resetFake(request, {
    sub: 'e2e-multizone',
    zones: [
      { id: 'zone_a', name: 'alpha.example', accountId: 'acc_0001' },
      { id: 'zone_b', name: 'beta.example', accountId: 'acc_0001' },
    ],
    routingEnabled: ['alpha.example', 'beta.example'],
    addresses: { 'me@inbox.example': true },
  })
  await signIn(page)
  await page.getByRole('button', { name: 'alpha.example' }).click()
  const switcher = page.getByTestId('zone-switcher')
  await expect(switcher).toHaveAttribute('data-zone', 'zone_a')
  await expect(switcher).toHaveAccessibleName('Domain: alpha.example')

  await switcher.click()
  await page.getByRole('menuitem', { name: 'Add a domain…' }).click()
  await expect(heading(page)).toHaveText('Choose a domain')
  await page.getByRole('button', { name: 'beta.example' }).click()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_b')

  // The menu: the domains (the current one checked) and, separately, the domain actions.
  await switcher.click()
  const menu = page.getByRole('menu', { name: 'Domain' })
  await expect(menu.getByRole('menuitemradio')).toHaveText(['alpha.example', 'beta.example'])
  await expect(menu.getByRole('menuitemradio', { name: 'beta.example' })).toHaveAttribute('aria-checked', 'true')
  await expect(menu.getByRole('menuitem')).toHaveText(['Add a domain…', 'Buy a domain…', 'Remove beta.example from vuzon'])
  // It opens on the current domain; Escape closes it and focus returns to the button.
  await expect(menu.getByRole('menuitemradio', { name: 'beta.example' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(switcher).toBeFocused()

  // Back to the first with the mouse and to the second with the keyboard: each switch mounts that zone's panel.
  await switcher.click()
  await page.getByRole('menuitemradio', { name: 'alpha.example' }).click()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_a')
  await switcher.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitemradio', { name: 'alpha.example' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(switcher).toHaveAttribute('data-zone', 'zone_b')
  // The other zone's panel remounts (with its switcher): focus stays on the switcher, not on <body>.
  await expect(switcher).toBeFocused()

  // "Buy a domain" from the menu leads to the purchase (here, to requesting the Registrar permission).
  await switcher.click()
  await page.getByRole('menuitem', { name: 'Buy a domain…' }).click()
  await expect(heading(page)).toHaveText('Let vuzon buy domains for you')
})

test('a domain that fails to open keeps the current panel and says so', async ({ page, request }) => {
  await resetFake(request, {
    sub: 'e2e-switch-fails',
    zones: [
      { id: 'zone_a', name: 'alpha.example', accountId: 'acc_0001' },
      { id: 'zone_b', name: 'beta.example', accountId: 'acc_0001' },
    ],
    routingEnabled: ['alpha.example', 'beta.example'],
    addresses: { 'me@inbox.example': true },
  })
  await signIn(page)
  await page.getByRole('button', { name: 'alpha.example' }).click()
  const switcher = page.getByTestId('zone-switcher')
  await switcher.click()
  await page.getByRole('menuitem', { name: 'Add a domain…' }).click()
  await page.getByRole('button', { name: 'beta.example' }).click()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_b')

  // Back to alpha.example, but its routing cannot be read right now.
  await page.route('**/api/zones/zone_a/routing', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Unavailable', code: 'internal' }) }),
  )
  await switcher.click()
  await page.getByRole('menuitemradio', { name: 'alpha.example' }).click()
  const notice = page.getByTestId('switch-failed')
  await expect(notice).toHaveText(/Could not open alpha\.example\. You are still on beta\.example/)
  await expect(notice).toHaveAttribute('role', 'alert')
  await expect(switcher).toHaveAttribute('data-zone', 'zone_b')

  // It reopens on the domain that stayed on screen, and a later switch that works clears the notice.
  await page.reload()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_b')
  await page.unroute('**/api/zones/zone_a/routing')
  await switcher.click()
  await page.getByRole('menuitemradio', { name: 'alpha.example' }).click()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_a')
  await expect(notice).toBeHidden()
})

test('Space follows a link in a menu, like Enter', async ({ page, request, context }) => {
  await resetFake(request, {
    sub: 'e2e-menu-space',
    zones: [{ id: 'zone_a', name: 'alpha.example', accountId: 'acc_0001' }],
    routingEnabled: ['alpha.example'],
    addresses: { 'me@inbox.example': true },
  })
  await context.route('https://vuzon.cc/terms/', (route) => route.fulfill({ contentType: 'text/plain', body: 'terms' }))
  await signIn(page)
  await page.getByRole('button', { name: 'alpha.example' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'Account' }).click()
  const terms = page.getByRole('menu', { name: 'Account' }).getByRole('menuitem', { name: 'Terms' })
  await terms.focus()
  const popup = page.waitForEvent('popup')
  await page.keyboard.press(' ')
  expect((await popup).url()).toBe('https://vuzon.cc/terms/')
})

test('remove a domain from its menu: confirms and opens the remaining one', async ({ page, request }) => {
  await resetFake(request, {
    sub: 'e2e-remove-zone',
    zones: [
      { id: 'zone_a', name: 'alpha.example', accountId: 'acc_0001' },
      { id: 'zone_b', name: 'beta.example', accountId: 'acc_0001' },
    ],
    routingEnabled: ['alpha.example', 'beta.example'],
    addresses: { 'me@inbox.example': true },
  })
  await signIn(page)
  await page.getByRole('button', { name: 'alpha.example' }).click()
  const switcher = page.getByTestId('zone-switcher')
  await expect(switcher).toHaveAttribute('data-zone', 'zone_a')

  // System "Back" from "Add a domain" returns to the panel (in the installed app it does not close it).
  await switcher.click()
  await page.getByRole('menuitem', { name: 'Add a domain…' }).click()
  await expect(heading(page)).toHaveText('Choose a domain')
  await page.goBack()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_a')
  expect(new URL(page.url()).pathname).toBe('/')

  await switcher.click()
  await page.getByRole('menuitem', { name: 'Add a domain…' }).click()
  await page.getByRole('button', { name: 'beta.example' }).click()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_b')

  // The account menu no longer has domain actions.
  await page.getByRole('button', { name: 'Account' }).click()
  await expect(page.getByRole('menu', { name: 'Account' }).getByRole('menuitem', { name: /domain|from vuzon/i })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await switcher.click()
  await page.getByRole('menuitem', { name: 'Remove beta.example from vuzon' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Remove beta.example from vuzon?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Remove' }).click()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_a')
  await switcher.click()
  await expect(page.getByRole('menu', { name: 'Domain' }).getByRole('menuitemradio')).toHaveText(['alpha.example'])
})

test('header: language lives in the account menu and GitHub in the footer', async ({ page, request }) => {
  await resetFake(request, {
    sub: 'e2e-header',
    zones: [{ id: 'zone_a', name: 'alpha.example', accountId: 'acc_0001' }],
    routingEnabled: ['alpha.example'],
    addresses: { 'me@inbox.example': true },
  })
  await signIn(page)
  await page.getByRole('button', { name: 'alpha.example' }).click()
  await expect(page.getByTestId('zone-switcher')).toHaveAttribute('data-zone', 'zone_a')

  // Only the switcher, refresh and account remain in the header (fits on a 390 px phone).
  const banner = page.getByRole('banner')
  await expect(banner.getByRole('link')).toHaveCount(0)
  await expect(banner.getByRole('button', { name: /language|idioma/i })).toHaveCount(0)

  // Language, at the top of the account menu: opens on the checked one and changing it closes the menu.
  const account = banner.getByRole('button', { name: 'Account' })
  await account.click()
  const language = page.getByRole('menu', { name: 'Account' }).getByRole('group', { name: 'Language' })
  await expect(language.getByRole('menuitemradio')).toHaveText(['English', 'Español'])
  await expect(language.getByRole('menuitemradio', { name: 'English' })).toBeFocused()
  await language.getByRole('menuitemradio', { name: 'Español' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(banner.getByRole('button', { name: 'Cuenta' })).toBeFocused()

  // GitHub, in the footer next to Ko-fi.
  const footer = page.getByRole('contentinfo')
  await expect(footer.getByRole('link', { name: /GitHub/ })).toHaveAttribute('href', 'https://github.com/KN990x/vuzon')
  await expect(footer.getByRole('button', { name: /Ko-fi/ })).toBeVisible()
})

test('IDOR: another user\'s zone returns 404 even if it exists in their Cloudflare', async ({ browser, request }) => {
  await resetFake(request, { sub: 'e2e-owner', routingEnabled: ['example.com'], addresses: { 'me@inbox.example': true } })
  const owner = await browser.newPage()
  await signIn(owner)
  await owner.getByRole('button', { name: 'example.com' }).click()
  await expect(owner.getByTestId('zone-switcher')).toBeVisible()

  // Another person (another `sub`), in another browser, who has not added that zone.
  await resetFake(request, { sub: 'e2e-intruder', routingEnabled: ['example.com'] })
  const intruder = await browser.newPage()
  await signIn(intruder)
  await expect(heading(intruder)).toHaveText('Choose a domain')
  for (const path of ['/rules', '/addresses', '/rules/catch-all', '/routing']) {
    const response = await intruder.request.get(`/api/zones/zone_0001${path}`)
    expect(response.status(), path).toBe(404)
    expect(await response.json()).toEqual({ error: 'Zone not found', code: 'zone.not_found' })
  }
  const write = await intruder.request.post('/api/zones/zone_0001/rules', {
    data: { localPart: 'x', action: { type: 'drop' } },
    headers: { origin: 'http://127.0.0.1:3101' },
  })
  expect(write.status()).toBe(404)
  await owner.close()
  await intruder.close()
})

test('no domains on Cloudflare: NoZones with the link to Cloudflare', async ({ page, request }) => {
  await resetFake(request, { sub: 'e2e-nozones', zones: [] })
  await signIn(page)
  await expect(heading(page)).toHaveText('Add a domain to Cloudflare')
  await expect(page.getByRole('link', { name: 'Add a domain in Cloudflare' })).toHaveAttribute('href', 'https://dash.cloudflare.com/')
  expect(await seriousA11yViolations(page)).toEqual([])
})

test('without the permission to turn on Email Routing (unchecked on Cloudflare): authorize again or turn it on there', async ({ page, request }) => {
  await resetFake(request, {
    sub: 'e2e-noscope',
    grantedScope: 'offline_access zone.read dns.read zone-settings.read email-routing-rule.write email-routing-address.write',
    zones: [{ id: 'zone_0001', name: 'example.com', accountId: 'acc_0001' }],
  })
  const violations = await collectCspViolations(page)
  await signIn(page)
  await page.getByRole('button', { name: 'example.com' }).click()
  await expect(heading(page)).toHaveText('Turn on Email Routing for example.com')
  await expect(page.getByTestId('routing-permission')).toContainText('vuzon can’t turn it on for you')
  await expect(page.getByRole('button', { name: 'Turn on Email Routing' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Authorize again' })).toHaveAttribute('href', '/auth/login')
  await expect(page.getByRole('link', { name: 'Turn it on in Cloudflare' })).toHaveAttribute(
    'href',
    'https://dash.cloudflare.com/acc_0001/example.com/email/routing/overview',
  )
  await page.getByRole('button', { name: 'I’ve turned it on, check again' }).click()
  await expect(page.getByTestId('routing-permission')).toBeVisible()
  expect(await seriousA11yViolations(page)).toEqual([])
  expect(violations).toEqual([])
})
