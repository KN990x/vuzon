import { env } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { FakeScenario } from './fake-cloudflare/handler'
import { REQUIRED_SCOPES } from '../src/worker/oauth/config'
import { Browser, useFakeCloudflare } from './oauth-flow'

let seq = 0

afterEach(() => {
  vi.unstubAllGlobals()
})

const ZONES = [
  { id: 'zone_a', name: 'alpha.example', accountId: 'acc_0001' },
  { id: 'zone_b', name: 'beta.example', accountId: 'acc_0001', mx: ['mx.other-provider.example'] },
]

async function signedIn(scenario: FakeScenario = {}) {
  const fake = useFakeCloudflare({ zones: structuredClone(ZONES), ...scenario, sub: `zones-${++seq}-${crypto.randomUUID()}` })
  const browser = new Browser()
  await browser.login(fake)
  return { fake, browser }
}

describe('user zones', () => {
  it('GET /api/cf/zones lists the Cloudflare zones and flags the added ones', async () => {
    const { browser } = await signedIn()
    const before = await browser.json('GET', '/api/cf/zones')
    expect(before.status).toBe(200)
    expect(before.body.result).toEqual([
      { id: 'zone_a', name: 'alpha.example', status: 'active', added: false },
      { id: 'zone_b', name: 'beta.example', status: 'active', added: false },
    ])
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })).status).toBe(200)
    const after = await browser.json('GET', '/api/cf/zones')
    expect(after.body.result[0]).toMatchObject({ id: 'zone_a', added: true })
  })

  it('POST /api/zones takes name and account from Cloudflare; GET /api/zones lists them', async () => {
    const { browser } = await signedIn()
    const added = await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    expect(added.body).toEqual({ ok: true, result: { id: 'zone_a', accountId: 'acc_0001', name: 'alpha.example', status: 'active' } })
    // Idempotent.
    expect((await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })).status).toBe(200)
    const list = await browser.json('GET', '/api/zones')
    expect(list.body.result).toEqual([{ id: 'zone_a', accountId: 'acc_0001', name: 'alpha.example', status: 'active' }])
  })

  it('POST /api/zones for a zone their Cloudflare cannot see → 404 zone.not_found', async () => {
    const { browser } = await signedIn()
    const response = await browser.json('POST', '/api/zones', { zoneId: 'zone_foreign' })
    expect(response.status).toBe(404)
    expect(response.body.code).toBe('zone.not_found')
    expect((await browser.json('POST', '/api/zones', { zoneId: '' })).body.code).toBe('validation.invalid')
  })

  it('DELETE /api/zones/:zoneId removes it from vuzon without touching Cloudflare', async () => {
    const { browser, fake } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    const calls = fake.state.calls.length
    expect((await browser.json('DELETE', '/api/zones/zone_a')).body).toEqual({ ok: true })
    expect(fake.state.calls.length).toBe(calls)
    expect((await browser.json('GET', '/api/zones')).body.result).toEqual([])
    expect((await browser.json('DELETE', '/api/zones/zone_a')).status).toBe(404)
  })
})

describe('zoneScope', () => {
  it('IDOR: the zone of another user gives 404, same as one that does not exist', async () => {
    const owner = await signedIn()
    await owner.browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    vi.unstubAllGlobals()
    const other = await signedIn()
    for (const path of ['/rules', '/addresses', '/rules/catch-all', '/routing']) {
      const response = await other.browser.json('GET', `/api/zones/zone_a${path}`)
      expect(response.status, path).toBe(404)
      expect(response.body.code).toBe('zone.not_found')
    }
    const missing = await other.browser.json('GET', '/api/zones/zone_zzz/rules')
    expect(missing).toEqual({ status: 404, body: { error: 'Zone not found', code: 'zone.not_found' } })
    const mutation = await other.browser.json('POST', '/api/zones/zone_a/rules', { localPart: 'x', action: { type: 'drop' } })
    expect(mutation.status).toBe(404)
    expect(owner.fake.state.rules.get('zone_a')).toEqual([])
  })

  it('without a session, 401', async () => {
    useFakeCloudflare()
    expect((await new Browser().json('GET', '/api/zones/zone_a/rules')).status).toBe(401)
    expect((await new Browser().json('GET', '/api/zones')).status).toBe(401)
  })

  it('if the account loses access to the zone → 403 zone.lost_access and the zone becomes lost_access', async () => {
    const { browser, fake } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    const index = fake.state.zones.findIndex((zone) => zone.id === 'zone_a')
    const [removed] = fake.state.zones.splice(index, 1)
    const response = await browser.json('GET', '/api/zones/zone_a/rules')
    expect(response.status).toBe(403)
    expect(response.body.code).toBe('zone.lost_access')
    expect(JSON.stringify(response.body)).not.toContain('Invalid zone identifier')
    expect((await browser.json('GET', '/api/zones')).body.result[0].status).toBe('lost_access')

    // Access granted back: the next request that works makes it active again.
    fake.state.zones.splice(index, 0, removed!)
    expect((await browser.json('GET', '/api/zones/zone_a/rules')).status).toBe(200)
    expect((await browser.json('GET', '/api/zones')).body.result[0].status).toBe('active')
  })

  it('a 404 for a rule that does not exist is NOT a loss of access', async () => {
    const { browser } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    const response = await browser.json('DELETE', '/api/zones/zone_a/rules/rule_missing')
    expect(response.status).toBe(404)
    expect(response.body.code).toBe('cloudflare.generic')
    expect(JSON.stringify(response.body)).not.toContain('Rule not found')
    expect((await browser.json('GET', '/api/zones')).body.result[0].status).toBe('active')
  })

  it('token revoked in Cloudflare during a zone operation → 401 auth.reconnect_required', async () => {
    const { browser, fake } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    for (const record of fake.state.accessTokens.values()) record.revoked = true
    const response = await browser.json('GET', '/api/zones/zone_a/rules')
    expect(response.status).toBe(401)
    expect(response.body.code).toBe('auth.reconnect_required')
  })
})

describe('onboarding', () => {
  it('routing: status, enabling, and refusing while there is MX from another provider', async () => {
    const { browser, fake } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    await browser.json('POST', '/api/zones', { zoneId: 'zone_b' })

    expect((await browser.json('GET', '/api/zones/zone_a/routing')).body.result).toMatchObject({ enabled: false, foreignMx: [], canEnable: true, hasPermission: true })
    const enabled = await browser.json('POST', '/api/zones/zone_a/routing/enable', {})
    expect(enabled.body).toMatchObject({ ok: true, result: { enabled: true } })

    const inspect = await browser.json('GET', '/api/zones/zone_b/routing')
    expect(inspect.body.result).toMatchObject({ enabled: false, canEnable: false, foreignMx: [{ content: 'mx.other-provider.example' }] })
    const refused = await browser.json('POST', '/api/zones/zone_b/routing/enable')
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ code: 'routing.foreign_mx', params: { hosts: 'mx.other-provider.example' } })
    expect(fake.state.routing.get('zone_b')?.enabled).toBe(false)
    // The user deletes them in Cloudflare and tries again.
    fake.state.zones.find((zone) => zone.id === 'zone_b')!.mx = []
    expect((await browser.json('POST', '/api/zones/zone_b/routing/enable')).status).toBe(200)
    expect(fake.state.routing.get('zone_b')?.enabled).toBe(true)
  })

  it('without zone-settings.write (unticked when authorizing) it is not enabled: 403 auth.scope_missing', async () => {
    const { browser, fake } = await signedIn({ grantedScope: REQUIRED_SCOPES.join(' ') })
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    expect((await browser.json('GET', '/api/zones/zone_a/routing')).body.result).toMatchObject({ enabled: false, hasPermission: false })
    const refused = await browser.json('POST', '/api/zones/zone_a/routing/enable', {})
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe('auth.scope_missing')
    expect(fake.state.routing.get('zone_a')?.enabled).toBe(false)
    // Not a reason to reconnect: the session stays alive.
    expect((await browser.json('GET', '/api/me')).status).toBe(200)
  })

  it('addresses/:id/status tracks the verification of the destination', async () => {
    const { browser, fake } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    const created = await browser.json('POST', '/api/zones/zone_a/addresses', { email: 'me@inbox.example' })
    const id = created.body.result.id as string
    expect((await browser.json('GET', `/api/zones/zone_a/addresses/${id}/status`)).body.result).toEqual({ id, email: 'me@inbox.example', verified: false })
    fake.verifyAddress('me@inbox.example')
    expect((await browser.json('GET', `/api/zones/zone_a/addresses/${id}/status`)).body.result.verified).toBe(true)
    expect((await browser.json('GET', '/api/zones/zone_a/addresses/addr_nope/status')).body.code).toBe('dest.not_found')
  })

  it('a destination used on another domain of the account is not deleted', async () => {
    const { browser, fake } = await signedIn({ addresses: { 'me@inbox.example': true } })
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    await browser.json('POST', '/api/zones', { zoneId: 'zone_b' })
    await browser.json('POST', '/api/zones/zone_b/rules', { localPart: 'shop', action: { type: 'forward', value: ['me@inbox.example'] } })
    const [{ id }] = (await browser.json('GET', '/api/zones/zone_a/addresses')).body.result
    const refused = await browser.json('DELETE', `/api/zones/zone_a/addresses/${id}`)
    expect(refused.body).toMatchObject({ code: 'dest.in_use', params: { aliases: 'shop@beta.example' } })

    // A domain the account cannot read any more does not block it once vuzon knows.
    fake.state.zones.splice(1, 1)
    expect((await browser.json('DELETE', `/api/zones/zone_a/addresses/${id}`)).body.code).toBe('dest.usage_check_failed')
    await browser.json('GET', '/api/zones/zone_b/rules')
    expect((await browser.json('DELETE', `/api/zones/zone_a/addresses/${id}`)).body).toEqual({ ok: true })
  })

  it('broken JSON → 400 request.malformed', async () => {
    const { browser } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    const response = await browser.fetch('/api/zones/zone_a/rules', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://app.test', 'sec-fetch-site': 'same-origin' },
      body: '{broken',
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'request.malformed' })
  })
})

describe('audit', () => {
  it('adding a zone and enabling routing are recorded in audit_log without Cloudflare data', async () => {
    const { browser } = await signedIn()
    await browser.json('POST', '/api/zones', { zoneId: 'zone_a' })
    await browser.json('POST', '/api/zones/zone_a/routing/enable')
    const rows = await env.DB.prepare(`SELECT action, target FROM audit_log WHERE action IN ('zone.add', 'routing.enable') ORDER BY id DESC LIMIT 2`).all()
    expect(rows.results).toEqual([
      { action: 'routing.enable', target: 'zone_a' },
      { action: 'zone.add', target: 'zone_a' },
    ])
  })
})
