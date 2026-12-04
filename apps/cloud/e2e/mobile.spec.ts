import { expect, test } from '@playwright/test'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

import { collectCspViolations, resetFake, seriousA11yViolations, signIn } from './support'

// The app on a 390 × 844 phone with a touch screen (`pointer: coarse`): nothing overflows
// sideways, menus fit on screen and every touch target is at least 44 px tall (WCAG 2.5.5, and what
// Apple and Google ask for). Each test resets the fake Cloudflare: they run one after another.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 })

const WIDTH = 390
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

async function expectNoHorizontalOverflow(page: Page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(WIDTH)
}

async function expectInsideViewport(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  if (!box) return
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(WIDTH + 1)
  // +1: half a pixel of rounding in the dialogs' bottom sheet.
  expect(box.y + box.height).toBeLessThanOrEqual(844 + 1)
}

/** Height of each element: at least 44 px. */
async function expectTouchTargets(locator: Locator) {
  const heights = await locator.evaluateAll((elements) =>
    elements.map((element) => ({ name: element.textContent?.trim() || element.getAttribute('aria-label'), height: element.getBoundingClientRect().height })),
  )
  expect(heights.length).toBeGreaterThan(0)
  for (const { name, height } of heights) expect(height, `${name}`).toBeGreaterThanOrEqual(44)
}

async function openPanel(page: Page, request: APIRequestContext, sub: string) {
  await resetFake(request, {
    sub,
    zones: [
      { id: 'zone_a', name: 'alpha.example', accountId: 'acc_0001' },
      { id: 'zone_b', name: 'a-rather-long-domain-name.example', accountId: 'acc_0001' },
    ],
    routingEnabled: ['alpha.example', 'a-rather-long-domain-name.example'],
    addresses: { 'me@inbox.example': true },
  })
  await signIn(page)
  await page.getByRole('button', { name: 'alpha.example' }).click()
  await expect(page.getByTestId('zone-switcher')).toHaveAttribute('data-zone', 'zone_a')
}

test('sign-in: solid 44 px button, links to vuzon.cc (with Terms) and language with its code', async ({ page }) => {
  const violations = await collectCspViolations(page)
  await page.goto('/')
  const signin = page.getByTestId('signin')
  await expect(signin).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await expectTouchTargets(signin)

  const nav = page.getByRole('navigation')
  await expect(nav.getByRole('link')).toHaveText(['Try the demo', 'How it works', 'Privacy', 'Terms'])
  await expect(nav.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', 'https://vuzon.cc/terms/')
  await expect(nav.getByRole('link', { name: 'Try the demo' })).toHaveAttribute('href', 'https://vuzon.cc/demo/')
  // They open separately, like the account menu ones: the installed app never navigates away from itself.
  for (const link of await nav.getByRole('link').all()) {
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  }
  await expectTouchTargets(nav.getByRole('link'))

  const language = page.getByRole('button', { name: 'Language: English, EN' })
  await expect(language.locator('span:not(.sr-only)')).toHaveText('EN')
  await expectTouchTargets(language)
  await language.click()
  await expectInsideViewport(page.getByRole('menu', { name: 'Language' }))
  await page.getByRole('menuitemradio', { name: 'Español' }).click()
  await expect(nav.getByRole('link', { name: 'Condiciones' })).toHaveAttribute('href', 'https://vuzon.cc/es/terms/')

  expect(await seriousA11yViolations(page)).toEqual([])
  expect(violations).toEqual([])
})

test('panel: the header fits and the domain menu does not overflow, with "Remove" and 44 px rows', async ({ page, request }) => {
  await openPanel(page, request, 'e2e-mobile-zones')
  await expectNoHorizontalOverflow(page)
  const banner = page.getByRole('banner')
  for (const control of await banner.getByRole('button').all()) await expectInsideViewport(control)
  await expectTouchTargets(banner.getByRole('button'))

  // With the long domain added and open: the menu stays on screen.
  const switcher = page.getByTestId('zone-switcher')
  await switcher.click()
  await page.getByRole('menuitem', { name: 'Add a domain…' }).click()
  await page.getByRole('button', { name: 'a-rather-long-domain-name.example' }).click()
  await expect(switcher).toHaveAttribute('data-zone', 'zone_b')
  await switcher.click()
  const menu = page.getByRole('menu', { name: 'Domain' })
  await expectInsideViewport(menu)
  await expect(menu.getByRole('menuitem')).toHaveText(['Add a domain…', 'Buy a domain…', 'Remove a-rather-long-domain-name.example from vuzon'])
  await expectTouchTargets(menu.locator('[role^="menuitem"]'))
  expect(await seriousA11yViolations(page)).toEqual([])
})

test('panel: the account menu, grouped, on screen and with Terms linked', async ({ page, request }) => {
  const violations = await collectCspViolations(page)
  await openPanel(page, request, 'e2e-mobile-account')
  await page.getByRole('banner').getByRole('button', { name: 'Account' }).click()
  const popup = page.getByTestId('account-menu')
  await expectInsideViewport(popup)
  await expect(popup).toContainText('Connected to Cloudflare')
  await expect(popup).toContainText(/vuzon · v\d+\.\d+\.\d+/)

  const menu = page.getByRole('menu', { name: 'Account' })
  await expect(menu.getByRole('group')).toHaveText([/^Language/, /^Help/, /^App/, /^Legal/, /^Session/])
  // "Install the app" only shows if the browser offers it: ignored here.
  const items = (await menu.getByRole('menuitem').allTextContents()).filter((name) => name !== 'Install the app')
  expect(items).toEqual([
    'Panel guide',
    'How it works and what it stores',
    'Contact support',
    'Support vuzon',
    'Privacy',
    'Terms',
    'Disconnect Cloudflare',
    'Sign out',
    'Delete my account',
  ])
  const terms = menu.getByRole('menuitem', { name: 'Terms' })
  await expect(terms).toHaveAttribute('href', 'https://vuzon.cc/terms/')
  await expect(terms).toHaveAttribute('target', '_blank')
  await expect(terms).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(menu.getByRole('menuitem', { name: 'Contact support' })).toHaveAttribute('href', 'mailto:support@kn990x.dev')
  await expectTouchTargets(menu.locator('[role^="menuitem"]'))
  expect(await seriousA11yViolations(page)).toEqual([])

  // "Support vuzon" opens the panel's Ko-fi dialog.
  await menu.getByRole('menuitem', { name: 'Support vuzon' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(violations.filter((text) => !/ko-fi/i.test(text))).toEqual([])
})

// @change An installed iPhone app paints under the status bar: the header's strip behind the clock
// must be solid ink and the controls must sit below it. Chromium has no notch, so the inset is forced
// through the variable theme.css reads it into.
/**
 * What iOS 26+ finds at the top centre, 4px down, to decide between its own blur and a solid
 * fill of the status bar band: a fixed, full-width, opaque box over 10px tall, without
 * backdrop-filter. WebKit's first pass ignores `pointer-events`; elementsFromPoint does not,
 * so the strip's is lifted here.
 */
async function topEdge(page: Page) {
  return page.evaluate(() => {
    const strip = document.querySelector<HTMLElement>('.ios-top-edge')
    strip?.style.setProperty('pointer-events', 'auto')
    const hit = document.elementsFromPoint(window.innerWidth / 2, 4)[0]
    strip?.style.removeProperty('pointer-events')
    const box = (hit?.closest('header, .ios-top-edge') ?? null) as HTMLElement | null
    if (!box) return null
    const style = getComputedStyle(box)
    const rect = box.getBoundingClientRect()
    return {
      element: box.tagName === 'HEADER' ? 'header' : 'strip',
      position: style.position,
      background: style.backgroundColor,
      backdrop: style.backdropFilter,
      top: rect.top,
      fullWidth: rect.width === window.innerWidth,
      tall: rect.height > 10,
    }
  })
}

const SOLID_EDGE = { position: 'fixed', background: 'rgb(10, 10, 10)', backdrop: 'none', top: 0, fullWidth: true, tall: true }

test('sign-in: iOS finds the opaque top strip, so it does not blur the status bar band', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('signin')).toBeVisible()
  expect(await topEdge(page)).toEqual({ element: 'strip', ...SOLID_EDGE })
})

test('panel: the top strip never covers the header; installed, the header is the opaque bar iOS finds', async ({ page, request }) => {
  await openPanel(page, request, 'e2e-mobile-safe-area')
  // Every header control is reachable from its very top edge: nothing sits over the header.
  for (const control of await page.getByRole('banner').getByRole('button').all()) {
    const covered = await control.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 1)
      return !(hit && element.contains(hit))
    })
    expect(covered, (await control.getAttribute('aria-label')) ?? (await control.textContent()) ?? '').toBe(false)
  }
  // In the browser the header keeps its glass.
  expect((await topEdge(page))?.element).toBe('header')
  // Installed (display-mode: standalone), it turns solid and that is what iOS finds. Chromium
  // cannot emulate display-mode, so the built stylesheet's standalone rule is applied by hand.
  const applied = await page.evaluate(() => {
    const header = document.querySelector('header')
    if (!header) return 0
    let count = 0
    const visit = (rules: CSSRuleList, standalone: boolean) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSMediaRule) visit(rule.cssRules, standalone || rule.conditionText.includes('display-mode: standalone'))
        else if (rule instanceof CSSLayerBlockRule || rule instanceof CSSSupportsRule) visit(rule.cssRules, standalone)
        else if (standalone && rule instanceof CSSStyleRule && header.matches(rule.selectorText)) {
          for (const name of Array.from(rule.style)) header.style.setProperty(name, rule.style.getPropertyValue(name))
          count += 1
        }
      }
    }
    for (const sheet of Array.from(document.styleSheets)) visit(sheet.cssRules, false)
    return count
  })
  expect(applied).toBeGreaterThan(0)
  expect(await topEdge(page)).toEqual({ element: 'header', ...SOLID_EDGE })
  await page.evaluate(() => document.querySelector('header')?.removeAttribute('style'))

  // Nothing in <main> starts under the header.
  const header = await page.getByRole('banner').boundingBox()
  const firstContent = await page.locator('main > *').first().boundingBox()
  expect(firstContent).not.toBeNull()
  expect(firstContent?.y ?? 0).toBeGreaterThanOrEqual(header?.height ?? 64)

  // Every field is at least 16 px on a touch screen, so iOS does not zoom in when one takes focus.
  const sizes = await page.locator('input:not([type=checkbox]):not([type=radio]), select, textarea').evaluateAll((fields) =>
    fields.map((field) => Number.parseFloat(getComputedStyle(field).fontSize)),
  )
  expect(sizes.length).toBeGreaterThan(0)
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(16)
})

test.describe('on an iPhone', () => {
  test.use({ userAgent: IPHONE_UA })

  test('"Install the app" explains the Safari steps', async ({ page, request }) => {
    await openPanel(page, request, 'e2e-mobile-ios')
    await page.getByRole('banner').getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitem', { name: 'Install the app' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Install vuzon on your iPhone or iPad' })
    await expect(dialog).toContainText('Add to Home Screen')
    await expectInsideViewport(dialog)
    await dialog.getByRole('button').click()
    await expect(dialog).toBeHidden()
  })
})
