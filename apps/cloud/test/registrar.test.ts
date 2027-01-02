import { env } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { cloudflareClientFor } from '../src/worker/cf/connection'
import { runDailyPurge, runPurchaseSweep, SWEEP_MAX_AGE_MS } from '../src/worker/maintenance'
import { NOT_FOUND_GRACE_MS, refreshPurchase, type PurchaseRow } from '../src/worker/registrar/purchases'
import { createUser } from './helpers'
import type { FakeCloudflare, FakeScenario } from './fake-cloudflare/handler'
import { Browser, useFakeCloudflare } from './oauth-flow'

let seq = 0

afterEach(() => {
  vi.unstubAllGlobals()
})

const key = () => crypto.randomUUID()

async function signedIn(scenario: FakeScenario = {}) {
  const fake = useFakeCloudflare({ ...scenario, sub: scenario.sub ?? `registrar-${++seq}-${crypto.randomUUID()}` })
  const browser = new Browser()
  await browser.login(fake)
  return { fake, browser }
}

/** Signed in and with the Registrar permission granted. */
async function withRegistrar(scenario: FakeScenario = {}) {
  const session = await signedIn(scenario)
  const upgrade = await session.browser.upgrade(session.fake)
  expect(upgrade.headers.get('location')).toBe('/buy?upgrade=granted')
  return session
}

async function quote(browser: Browser, domain: string, idempotencyKey = key()) {
  return browser.json('POST', '/api/registrar/quotes', { accountId: 'acc_0001', domain, idempotencyKey })
}

async function buy(browser: Browser, purchaseId: string) {
  return browser.json('POST', `/api/registrar/purchases/${purchaseId}/register`, { acceptAgreement: true })
}

const registrationCalls = (fake: FakeCloudflare) =>
  fake.state.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/registrar/registrations')).length

describe('Registrar permission (upgrade)', () => {
  it('login does not request it; the upgrade does, with the same session, and returns to /buy', async () => {
    const { fake, browser } = await signedIn()
    expect((await browser.json('GET', '/api/registrar/accounts')).body.result).toEqual({ hasPermission: false, accounts: [] })
    const search = await browser.json('GET', '/api/registrar/search?accountId=acc_0001&q=acme')
    expect([search.status, search.body.code]).toEqual([403, 'registrar.scope_missing'])

    const upgrade = await browser.upgrade(fake)
    expect(upgrade.status).toBe(302)
    expect(upgrade.headers.get('location')).toBe('/buy?upgrade=granted')
    // It requested the login scopes, what it already had, Registrar and the account list.
    const requested = fake.state.calls.filter((call) => call.path === '/oauth2/auth')
    expect(requested).toHaveLength(2)
    const me = await browser.json('GET', '/api/me')
    expect(me.body.result.connection.hasRegistrar).toBe(true)
    expect((await browser.json('GET', '/api/registrar/accounts')).body.result).toEqual({
      hasPermission: true,
      accounts: [{ id: 'acc_0001', name: 'Example account' }],
    })
  })

  it('unticking Registrar leaves the connection with the new tokens and without purchase permission', async () => {
    const { fake, browser } = await signedIn({ withholdScopes: ['registrar-domains.admin'] })
    const upgrade = await browser.upgrade(fake)
    expect(upgrade.headers.get('location')).toBe('/buy?upgrade=denied')
    expect((await browser.json('GET', '/api/me')).status).toBe(200)
    expect((await browser.json('GET', '/api/registrar/accounts')).body.result.hasPermission).toBe(false)
  })

  it('unticking a required permission: ?upgrade=scopes and the previous connection stays', async () => {
    const { fake, browser } = await signedIn()
    fake.state.scenario.withholdScopes = ['zone.read']
    const upgrade = await browser.upgrade(fake)
    expect(upgrade.headers.get('location')).toBe('/buy?upgrade=scopes')
    expect((await browser.json('GET', '/api/cf/zones')).status).toBe(200)
    expect((await browser.json('GET', '/api/me')).body.result.connection.hasRegistrar).toBe(false)
  })

  it('another Cloudflare account on the consent screen (different sub): ?upgrade=mismatch and nothing is touched', async () => {
    const { fake, browser } = await signedIn()
    fake.state.scenario.sub = 'other-person'
    const upgrade = await browser.upgrade(fake)
    expect(upgrade.headers.get('location')).toBe('/buy?upgrade=mismatch')
    expect((await browser.json('GET', '/api/me')).body.result.connection.hasRegistrar).toBe(false)
    // The other account's token is revoked.
    const revoked = [...fake.state.accessTokens.values()].filter((record) => record.sub === 'other-person')
    expect(revoked.every((record) => record.revoked)).toBe(true)
  })

  it('never trusts the scopes in the callback URL, only those of the token endpoint', async () => {
    const { fake, browser } = await signedIn()
    fake.state.scenario.withholdScopes = ['registrar-domains.admin']
    fake.state.scenario.omitTokenScope = true
    const start = await browser.fetch('/auth/upgrade?scope=registrar')
    const authorize = new URL(start.headers.get('location') ?? '')
    const consent = await fake.fetch(new Request(authorize))
    const callback = new URL(consent.headers.get('location') ?? '')
    // Hand-edited callback: claims every requested scope, Registrar included.
    callback.searchParams.set('scope', authorize.searchParams.get('scope') ?? '')
    const upgrade = await browser.fetch(`${callback.pathname}${callback.search}`)
    expect(upgrade.headers.get('location')).toBe('/buy?upgrade=failed')
    expect((await browser.json('GET', '/api/me')).body.result.connection.hasRegistrar).toBe(false)
  })

  it('cancelling at Cloudflare: ?upgrade=cancelled; without a session, to the SPA; and honours return_to', async () => {
    const { fake, browser } = await signedIn()
    expect((await browser.upgrade(fake, { deny: true })).headers.get('location')).toBe('/buy?upgrade=cancelled')
    expect((await browser.upgrade(fake, { returnTo: '/somewhere?x=1' })).headers.get('location')).toBe('/somewhere?x=1&upgrade=granted')
    const anonymous = await new Browser().fetch('/auth/upgrade?scope=registrar')
    expect([anonymous.status, anonymous.headers.get('location')]).toEqual([302, '/'])
  })
})

describe('search and quote', () => {
  it('searches with price and reasons; the cache avoids asking twice', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { taken: ['acme.com'] } })
    const first = await browser.json('GET', '/api/registrar/search?accountId=acc_0001&q=acme')
    expect(first.status).toBe(200)
    expect(first.body.result[0]).toEqual({ name: 'acme.com', available: false, reasonCode: 'registrar.unavailable', price: null })
    expect(first.body.result[1]).toMatchObject({ name: 'acme.dev', available: true, reasonCode: null })
    const searches = () => fake.state.calls.filter((call) => call.path.endsWith('/domain-search')).length
    expect(searches()).toBe(1)
    await browser.json('GET', '/api/registrar/search?accountId=acc_0001&q=ACME')
    expect(searches()).toBe(1)
  })

  it('an account that is not theirs → 404 registrar.no_account, and its Registrar is never asked', async () => {
    const { fake, browser } = await withRegistrar()
    const response = await browser.json('GET', '/api/registrar/search?accountId=acc_foreign&q=acme')
    expect([response.status, response.body.code]).toEqual([404, 'registrar.no_account'])
    expect((await browser.json('POST', '/api/registrar/quotes', { accountId: 'acc_foreign', domain: 'a.dev', idempotencyKey: key() })).body.code).toBe('registrar.no_account')
    expect(fake.state.calls.some((call) => call.path.includes('/registrar/'))).toBe(false)
  })

  it('without zones, the account comes from GET /accounts (account-settings.read)', async () => {
    const { browser } = await withRegistrar({ zones: [] })
    expect((await browser.json('GET', '/api/registrar/accounts')).body.result.accounts).toEqual([{ id: 'acc_0001', name: 'Example account' }])
  })

  it('quote: unavailable, premium and unsupported extension with their code', async () => {
    const { browser } = await withRegistrar({ registrar: { taken: ['taken.com'], premium: ['gold.com'], unsupportedTlds: ['uk'] } })
    expect((await quote(browser, 'taken.com')).body).toMatchObject({ code: 'registrar.unavailable' })
    expect((await quote(browser, 'gold.com')).body).toMatchObject({ code: 'registrar.premium_unsupported' })
    expect((await quote(browser, 'brand.uk')).body).toMatchObject({ code: 'registrar.tld_unsupported' })
    expect((await quote(browser, 'not a domain')).body.code).toBe('validation.invalid')
  })

  it('the same idempotency key returns the same purchase', async () => {
    const { fake, browser } = await withRegistrar()
    const idempotencyKey = key()
    const first = await quote(browser, 'fresh.dev', idempotencyKey)
    expect(first.body.result).toMatchObject({ domain: 'fresh.dev', state: 'quoted', price: { currency: 'USD', registration: '10.11', renewal: '10.11' } })
    const checks = fake.state.calls.filter((call) => call.path.endsWith('/domain-check')).length
    const again = await quote(browser, 'fresh.dev', idempotencyKey)
    expect(again.body.result.id).toBe(first.body.result.id)
    expect(fake.state.calls.filter((call) => call.path.endsWith('/domain-check')).length).toBe(checks)
  })
})

describe('buy', () => {
  it('immediate purchase (201): the zone joins the zones of the user automatically; repeating does not buy again', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { sync: true } })
    const quoted = await quote(browser, 'mine.dev')
    const bought = await buy(browser, quoted.body.result.id)
    expect(bought.status).toBe(200)
    expect(bought.body.result).toMatchObject({ domain: 'mine.dev', state: 'succeeded', zoneId: expect.any(String) })
    const zones = (await browser.json('GET', '/api/zones')).body.result
    expect(zones).toEqual([{ id: bought.body.result.zoneId, accountId: 'acc_0001', name: 'mine.dev', status: 'active' }])
    // Double click / another tab: same response, no further registration.
    expect((await buy(browser, quoted.body.result.id)).body.result.state).toBe('succeeded')
    expect(registrationCalls(fake)).toBe(1)
  })

  it('async purchase (202): in progress → polling completes it and adds the zone', async () => {
    const { fake, browser } = await withRegistrar()
    const quoted = await quote(browser, 'later.dev')
    const id = quoted.body.result.id as string
    expect((await buy(browser, id)).body.result).toMatchObject({ state: 'pending', zoneId: null })
    expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result.state).toBe('pending')
    fake.completeRegistration('later.dev', 'succeeded')
    const done = await browser.json('GET', `/api/registrar/purchases/${id}`)
    expect(done.body.result).toMatchObject({ state: 'succeeded', zoneId: expect.any(String) })
    expect((await browser.json('GET', '/api/registrar/purchases')).body.result[0]).toMatchObject({ id, state: 'succeeded' })
  })

  it('an async purchase that fails ends in failed with registrar.failed', async () => {
    const { browser } = await withRegistrar({ registrar: { asyncResult: 'failed' } })
    const quoted = await quote(browser, 'nope.dev')
    await buy(browser, quoted.body.result.id)
    expect((await browser.json('GET', `/api/registrar/purchases/${quoted.body.result.id}`)).body.result).toMatchObject({ state: 'failed', errorCode: 'registrar.failed' })
  })

  it('an async purchase that fails says why, without the text of Cloudflare', async () => {
    const asyncError = { code: 'payment_failed', message: 'Card ending in 4242 was declined' }
    const { browser } = await withRegistrar({ registrar: { asyncResult: 'failed', asyncError } })
    const quoted = await quote(browser, 'declined.dev')
    await buy(browser, quoted.body.result.id)
    const { body } = await browser.json('GET', `/api/registrar/purchases/${quoted.body.result.id}`)
    expect(body.result).toMatchObject({ state: 'failed', errorCode: 'registrar.payment_failed' })
    expect(JSON.stringify(body)).not.toContain('4242')
  })

  it('action_required: still pending, with its code until Cloudflare moves on', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { asyncResult: 'action_required' } })
    const quoted = await quote(browser, 'review.dev')
    const id = quoted.body.result.id as string
    await buy(browser, id)
    const status = async () => (await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result
    expect(await status()).toMatchObject({ state: 'pending', errorCode: 'registrar.action_required' })
    fake.completeRegistration('review.dev', 'succeeded')
    expect(await status()).toMatchObject({ state: 'succeeded', errorCode: null, zoneId: expect.any(String) })
  })

  it('price changed between quote and purchase: 409 registrar.price_changed and nothing is bought', async () => {
    const { fake, browser } = await withRegistrar()
    const quoted = await quote(browser, 'pricey.dev')
    fake.state.scenario.registrar = { price: '12.00' }
    const bought = await buy(browser, quoted.body.result.id)
    expect([bought.status, bought.body.code]).toEqual([409, 'registrar.price_changed'])
    expect(registrationCalls(fake)).toBe(0)
    expect((await browser.json('GET', `/api/registrar/purchases/${quoted.body.result.id}`)).body.result).toMatchObject({ state: 'failed', errorCode: 'registrar.price_changed' })
  })

  it('no payment method: 402 registrar.payment_method_missing', async () => {
    const { browser } = await withRegistrar({ registrar: { paymentMissing: true } })
    const quoted = await quote(browser, 'card.dev')
    const bought = await buy(browser, quoted.body.result.id)
    expect([bought.status, bought.body.code]).toEqual([402, 'registrar.payment_method_missing'])
    expect(JSON.stringify(bought.body)).not.toMatch(/No default payment method/)
  })

  it('without accepting the registration agreement: 400 and the purchase is not touched', async () => {
    const { fake, browser } = await withRegistrar()
    const quoted = await quote(browser, 'terms.dev')
    const response = await browser.json('POST', `/api/registrar/purchases/${quoted.body.result.id}/register`, {})
    expect([response.status, response.body.code]).toEqual([400, 'registrar.agreement_unconfirmed'])
    expect(registrationCalls(fake)).toBe(0)
  })

  it('quota: 3 purchases submitted in 24 h; the fourth gives 429 registrar.daily_limit', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { sync: true } })
    for (const domain of ['one.dev', 'two.dev', 'three.dev']) {
      expect((await buy(browser, (await quote(browser, domain)).body.result.id)).status).toBe(200)
    }
    const fourth = await buy(browser, (await quote(browser, 'four.dev')).body.result.id)
    expect([fourth.status, fourth.body.code]).toEqual([429, 'registrar.daily_limit'])
    expect(registrationCalls(fake)).toBe(3)
  })

  it('quota: a purchase that fails gives it back, at once or later', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { paymentMissing: true } })
    for (const domain of ['f1.dev', 'f2.dev', 'f3.dev']) {
      expect((await buy(browser, (await quote(browser, domain)).body.result.id)).status).toBe(402)
    }
    fake.state.scenario.registrar = { asyncResult: 'failed' }
    for (const domain of ['f4.dev', 'f5.dev', 'f6.dev']) {
      const id = (await quote(browser, domain)).body.result.id as string
      expect((await buy(browser, id)).body.result.state).toBe('pending')
      expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result.state).toBe('failed')
    }
    expect((await buy(browser, (await quote(browser, 'f7.dev')).body.result.id)).status).toBe(200)
  })

  it('quota: buying several at once does not exceed 3, and deleting the account does not reset it', async () => {
    const sub = `registrar-quota-${crypto.randomUUID()}`
    const { fake, browser } = await withRegistrar({ sub, registrar: { sync: true } })
    const quotes = await Promise.all(['a1.dev', 'a2.dev', 'a3.dev', 'a4.dev', 'a5.dev'].map((domain) => quote(browser, domain)))
    const results = await Promise.all(quotes.map((quoted) => buy(browser, quoted.body.result.id)))
    expect(results.filter((result) => result.status === 200)).toHaveLength(3)
    expect(results.filter((result) => result.body.code === 'registrar.daily_limit')).toHaveLength(2)
    expect(registrationCalls(fake)).toBe(3)

    expect((await browser.json('POST', '/api/account/delete', { confirm: true })).status).toBe(200)
    const again = new Browser()
    await again.login(fake)
    expect((await again.upgrade(fake)).headers.get('location')).toBe('/buy?upgrade=granted')
    const blocked = await buy(again, (await quote(again, 'a6.dev')).body.result.id)
    expect([blocked.status, blocked.body.code]).toEqual([429, 'registrar.daily_limit'])
    expect(registrationCalls(fake)).toBe(3)
  })

  it('two concurrent purchases of the same domain: the second gives 409 registrar.in_progress', async () => {
    const { fake, browser } = await withRegistrar()
    const first = await quote(browser, 'twice.dev')
    const second = await quote(browser, 'twice.dev')
    expect((await buy(browser, first.body.result.id)).body.result.state).toBe('pending')
    const again = await buy(browser, second.body.result.id)
    expect([again.status, again.body.code]).toEqual([409, 'registrar.in_progress'])
    expect(registrationCalls(fake)).toBe(1)
  })

  it('without the Registrar permission nothing is bought (403 registrar.scope_missing)', async () => {
    const { browser } = await signedIn()
    const response = await browser.json('POST', '/api/registrar/purchases/x/register', { acceptAgreement: true })
    expect([response.status, response.body.code]).toEqual([403, 'registrar.scope_missing'])
  })

  it('IDOR: the purchase of another user gives 404', async () => {
    const owner = await withRegistrar()
    const ownerKey = key()
    const quoted = await quote(owner.browser, 'owned.dev', ownerKey)
    const id = quoted.body.result.id as string
    vi.unstubAllGlobals()
    const intruder = await withRegistrar()
    for (const response of [
      await intruder.browser.json('GET', `/api/registrar/purchases/${id}`),
      await buy(intruder.browser, id),
      // Not even reusing their idempotency key.
      await quote(intruder.browser, 'owned.dev', ownerKey),
    ]) {
      expect([response.status, response.body.code]).toEqual([404, 'registrar.purchase_not_found'])
    }
    expect((await intruder.browser.json('GET', '/api/registrar/purchases')).body.result).toEqual([])
  })
})

describe('purchases with an unknown outcome', () => {
  it('Cloudflare down before the registration goes out: failed, not unknown', async () => {
    const { fake, browser } = await withRegistrar()
    const quoted = await quote(browser, 'early.dev')
    fake.state.scenario.registrar = { checkServerError: true }
    const bought = await buy(browser, quoted.body.result.id)
    expect(bought.body.result).toMatchObject({ state: 'failed', errorCode: 'cloudflare.unavailable' })
    expect(registrationCalls(fake)).toBe(0)
  })

  it('5xx error on registration: unknown, never retried, and polling resolves it', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { registerServerError: true } })
    const quoted = await quote(browser, 'maybe.dev')
    const id = quoted.body.result.id as string
    const bought = await buy(browser, id)
    expect(bought.status).toBe(200)
    expect(bought.body.result.state).toBe('unknown')
    expect((await buy(browser, id)).body.result.state).toBe('unknown')
    expect(registrationCalls(fake)).toBe(1)
    // Cloudflare was in fact registering it.
    expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result.state).toBe('pending')
    fake.completeRegistration('maybe.dev', 'succeeded')
    expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result).toMatchObject({ state: 'succeeded', zoneId: expect.any(String) })
  })

  it('cron: an unknown purchase Cloudflare does not know after the margin → failed; old quoted ones are deleted', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { registerServerError: true } })
    const quoted = await quote(browser, 'ghost.dev')
    const id = quoted.body.result.id as string
    await buy(browser, id)
    fake.state.registrations.delete('ghost.dev')
    // Within the margin nothing is decided.
    expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result.state).toBe('unknown')
    const summary = await runPurchaseSweep(env, Date.now() + NOT_FOUND_GRACE_MS + 60_000)
    // The test D1 is shared: it may go over purchases from other tests.
    expect(summary.checked).toBeGreaterThanOrEqual(1)
    expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result).toMatchObject({ state: 'failed', errorCode: 'registrar.failed' })

    const stale = await quote(browser, 'stale.dev')
    const purge = await runDailyPurge(env.DB, Date.now() + 25 * 60 * 60 * 1000)
    expect(purge.quotes).toBeGreaterThanOrEqual(1)
    expect(await env.DB.prepare('SELECT id FROM domain_purchases WHERE id = ?1').bind(stale.body.result.id).first()).toBeNull()
    // The resolved purchase (failed) is kept.
    expect(await env.DB.prepare('SELECT id FROM domain_purchases WHERE id = ?1').bind(id).first()).not.toBeNull()
  })

  it('cron: a completed purchase whose zone did not exist yet adds it once it appears', async () => {
    const { fake, browser } = await withRegistrar()
    const quoted = await quote(browser, 'slow.dev')
    const id = quoted.body.result.id as string
    await buy(browser, id)
    fake.state.registrations.set('slow.dev', { state: 'succeeded', createdAt: new Date().toISOString(), accountId: 'acc_0001' })
    expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result).toMatchObject({ state: 'succeeded', zoneId: null })
    fake.completeRegistration('slow.dev', 'succeeded')
    await runPurchaseSweep(env, Date.now() + 10 * 60 * 1000)
    expect((await browser.json('GET', '/api/zones')).body.result.map((zone: { name: string }) => zone.name)).toContain('slow.dev')
  })
})

describe('purchase state races', () => {
  it('a stale poll never takes a succeeded purchase back to pending', async () => {
    const { fake, browser } = await withRegistrar({ registrar: { registerServerError: true } })
    const quoted = await quote(browser, 'race.dev')
    const id = quoted.body.result.id as string
    await buy(browser, id)
    // Snapshot of the row as a slower poll (or the cron) read it, while it was still unknown.
    const stale = (await env.DB.prepare('SELECT * FROM domain_purchases WHERE id = ?1').bind(id).first<PurchaseRow>())!
    expect(stale.state).toBe('unknown')
    fake.completeRegistration('race.dev', 'succeeded')
    expect((await browser.json('GET', `/api/registrar/purchases/${id}`)).body.result.state).toBe('succeeded')
    // Cloudflare answers the stale check with "in progress": the write must not land.
    fake.state.registrations.set('race.dev', { state: 'in_progress', createdAt: new Date().toISOString(), accountId: 'acc_0001' })
    await refreshPurchase(env, cloudflareClientFor(env, stale.user_id), stale)
    const row = await env.DB.prepare('SELECT state FROM domain_purchases WHERE id = ?1').bind(id).first<{ state: string }>()
    expect(row?.state).toBe('succeeded')
  })
})

async function stuckPurchase(userId: string, submittedAt: number) {
  const id = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO domain_purchases (id, user_id, account_id, domain, currency, registration_amount, renewal_amount,
       idempotency_key, state, created_at, updated_at, submitted_at)
     VALUES (?1, ?2, 'acc_none', ?3, 'USD', '10.00', '10.00', ?4, 'unknown', ?5, 0, ?5)`,
  )
    .bind(id, userId, `${id}.dev`, crypto.randomUUID(), submittedAt)
    .run()
  return id
}
const updatedAt = async (id: string) =>
  (await env.DB.prepare('SELECT updated_at FROM domain_purchases WHERE id = ?1').bind(id).first<{ updated_at: number }>())?.updated_at

describe('purchase sweep order', () => {
  it('stamps every row it checks, so failing rows rotate to the back; skips purchases older than the cap', async () => {
    const now = Date.now() + 60 * 60 * 1000
    // No connection: every check of these rows fails.
    const userId = await createUser()
    const recent = await stuckPurchase(userId, now - 60 * 60 * 1000)
    const ancient = await stuckPurchase(userId, now - SWEEP_MAX_AGE_MS - 1)
    const summary = await runPurchaseSweep(env, now)
    expect(summary.failed).toBeGreaterThanOrEqual(1)
    expect(await updatedAt(recent)).toBe(now)
    expect(await updatedAt(ancient)).toBe(0)
  })
})

describe('0002_domain_purchases.sql', () => {
  it('valid states, one in-flight purchase per domain and cascade deletion', async () => {
    const { browser } = await withRegistrar()
    const quoted = await quote(browser, 'cascade.dev')
    const row = await env.DB.prepare('SELECT user_id FROM domain_purchases WHERE id = ?1').bind(quoted.body.result.id).first<{ user_id: string }>()
    await expect(env.DB.prepare(`UPDATE domain_purchases SET state = 'bogus' WHERE id = ?1`).bind(quoted.body.result.id).run()).rejects.toThrow(/CHECK/)
    await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(row?.user_id).run()
    expect(await env.DB.prepare('SELECT id FROM domain_purchases WHERE id = ?1').bind(quoted.body.result.id).first()).toBeNull()
  })
})
