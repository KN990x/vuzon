import { AxeBuilder } from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'

// Shared E2E helpers: the fake Cloudflare (127.0.0.1:3102, reset with a scenario per test),
// the CSP, axe and signing in.
export const FAKE = 'http://127.0.0.1:3102'

export async function resetFake(request: APIRequestContext, scenario: Record<string, unknown>) {
  expect((await request.post(`${FAKE}/__reset`, { data: scenario })).status()).toBe(204)
}

export async function collectCspViolations(page: Page): Promise<string[]> {
  const violations: string[] = []
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text())
  })
  await page.exposeFunction('reportCsp', (text: string) => violations.push(text))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      ;(window as unknown as { reportCsp: (text: string) => void }).reportCsp(`${event.violatedDirective} ${event.blockedURI}`)
    })
  })
  return violations
}

/** Serious or critical accessibility violations on the current screen (axe, WCAG 2.1 AA). */
export async function seriousA11yViolations(page: Page): Promise<string[]> {
  // @change Wait for running animations first: mid fade-in, text is drawn at partial opacity and
  // axe reports a contrast failure that a slower machine (the CI runner) hits and a fast one does not.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))))
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)
}

export async function signIn(page: Page) {
  await page.goto('/')
  await page.getByTestId('signin').click()
}

export const heading = (page: Page) => page.getByRole('heading', { level: 1 })
