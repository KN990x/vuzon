import { describe, expect, it } from 'vitest'

import { createFakeCloudflare } from './fake-cloudflare/handler'

const API = 'https://api.cloudflare.test/client/v4'

function client(scenario = {}, scope?: string) {
  const fake = createFakeCloudflare(scenario)
  const { accessToken } = fake.issueTokens(scope)
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fake.fetch(
      new Request(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
    return { status: response.status, body: (await response.json()) as { success: boolean; result: any; errors: Array<{ code: number }> } }
  }
  return { fake, call }
}

describe('Fake Cloudflare', () => {
  it('requires a valid bearer', async () => {
    const fake = createFakeCloudflare()
    const response = await fake.fetch(new Request(`${API}/zones`))
    expect(response.status).toBe(403)
  })

  it('enables Email Routing and does rule CRUD and the catch-all', async () => {
    const { call } = client()
    expect((await call('GET', '/zones/zone_0001/email/routing')).body.result.enabled).toBe(false)
    await call('POST', '/zones/zone_0001/email/routing/dns', {})
    expect((await call('GET', '/zones/zone_0001/email/routing')).body.result.enabled).toBe(true)

    const created = await call('POST', '/zones/zone_0001/email/routing/rules', {
      name: 'a',
      enabled: true,
      matchers: [{ type: 'literal', field: 'to', value: 'a@example.com' }],
      actions: [{ type: 'drop' }],
    })
    const id = created.body.result.id
    expect((await call('GET', '/zones/zone_0001/email/routing/rules')).body.result).toHaveLength(1)
    expect((await call('PUT', `/zones/zone_0001/email/routing/rules/${id}`, { enabled: false })).body.result.enabled).toBe(false)
    await call('DELETE', `/zones/zone_0001/email/routing/rules/${id}`)
    expect((await call('GET', '/zones/zone_0001/email/routing/rules')).body.result).toHaveLength(0)

    expect((await call('PUT', '/zones/zone_0001/email/routing/rules/catch_all', { enabled: true })).body.result.enabled).toBe(true)
    expect((await call('GET', '/zones/zone_9999/email/routing')).status).toBe(404)
  })

  it('destinations: unverified creation, duplicate and deletion', async () => {
    const { call } = client({ addresses: { 'ok@example.net': true } })
    expect((await call('GET', '/accounts/acc_0001/email/routing/addresses')).body.result[0].verified).not.toBeNull()
    const created = await call('POST', '/accounts/acc_0001/email/routing/addresses', { email: 'new@example.net' })
    expect(created.body.result.verified).toBeNull()
    expect((await call('POST', '/accounts/acc_0001/email/routing/addresses', { email: 'new@example.net' })).status).toBe(409)
    await call('DELETE', `/accounts/acc_0001/email/routing/addresses/${created.body.result.id}`)
    expect((await call('GET', '/accounts/acc_0001/email/routing/addresses')).body.result).toHaveLength(1)
  })

  it('Registrar: search, check with reasons and sync and async registration', async () => {
    const { fake, call } = client({ registrar: { taken: ['taken.com'], unsupportedTlds: ['uk'] } }, 'offline_access registrar-domains.admin')
    expect((await call('GET', '/accounts/acc_0001/registrar/domain-search?q=Acme%20Mail&limit=2')).body.result.domains.map((d: { name: string }) => d.name)).toEqual(['acmemail.com', 'acmemail.dev'])
    const check = await call('POST', '/accounts/acc_0001/registrar/domain-check', { domains: ['free.dev', 'taken.com', 'brand.uk'] })
    expect(check.body.result.domains.map((d: { registrable: boolean; reason?: string }) => d.reason ?? d.registrable)).toEqual([true, 'domain_unavailable', 'extension_not_supported_via_api'])

    const sync = await call('POST', '/accounts/acc_0001/registrar/registrations', { domain_name: 'free.dev' })
    expect(sync.status).toBe(201)
    expect(fake.state.zones.some((zone) => zone.name === 'free.dev')).toBe(true)
    const later = await call('POST', '/accounts/acc_0001/registrar/registrations', { domain_name: 'later.dev' }, { prefer: 'respond-async' })
    expect(later.status).toBe(202)
    expect((await call('GET', '/accounts/acc_0001/registrar/registrations/later.dev/registration-status')).body.result.state).toBe('in_progress')
    expect(fake.completeRegistration('later.dev', 'succeeded')).toBe(true)
    expect(fake.state.zones.some((zone) => zone.name === 'later.dev')).toBe(true)
    const missing = await call('GET', '/accounts/acc_0001/registrar/registrations/nope.dev/registration-status')
    expect([missing.status, missing.body.errors[0]?.code]).toEqual([404, 10000])
  })

  it('Registrar and /accounts require their scope, like the real one (403 9109)', async () => {
    const { call } = client({}, 'offline_access zone.read')
    const search = await call('GET', '/accounts/acc_0001/registrar/domain-search?q=x')
    expect([search.status, search.body.errors[0]?.code]).toEqual([403, 9109])
    expect((await call('GET', '/accounts')).status).toBe(403)
    const withScope = client({}, 'offline_access account-settings.read')
    expect((await withScope.call('GET', '/accounts')).body.result).toEqual([{ id: 'acc_0001', name: 'Example account' }])
  })

  it('OAuth: code with PKCE, userinfo and revocation', async () => {
    const fake = createFakeCloudflare({ sub: 'cf-sub-42' })
    const verifier = 'v'.repeat(50)
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const auth = await fake.fetch(
      new Request(`https://dash.cloudflare.test/oauth2/auth?redirect_uri=${encodeURIComponent('http://127.0.0.1:3101/auth/callback')}&state=st&scope=openid&code_challenge=${challenge}`),
    )
    const location = new URL(auth.headers.get('location') ?? '')
    expect(location.searchParams.get('state')).toBe('st')
    const token = async (verifierValue: string, code: string) =>
      fake.fetch(
        new Request('https://dash.cloudflare.test/oauth2/token', {
          method: 'POST',
          headers: { authorization: `Basic ${btoa('c:s')}`, 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'http://127.0.0.1:3101/auth/callback', code_verifier: verifierValue }),
        }),
      )
    const code = location.searchParams.get('code') ?? ''
    const good = (await (await token(verifier, code)).json()) as { access_token: string }
    expect(good.access_token).toMatch(/^fake-access-/)
    expect((await token(verifier, code)).status).toBe(400)

    const userinfo = await fake.fetch(new Request('https://dash.cloudflare.test/oauth2/userinfo', { headers: { authorization: `Bearer ${good.access_token}` } }))
    expect(await userinfo.json()).toEqual({ sub: 'cf-sub-42' })
    await fake.fetch(
      new Request('https://dash.cloudflare.test/oauth2/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: good.access_token }),
      }),
    )
    expect((await fake.fetch(new Request(`${API}/zones`, { headers: { authorization: `Bearer ${good.access_token}` } }))).status).toBe(403)
  })
})
