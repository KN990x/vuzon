import { env } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { cloudflareClientFor, ReconnectRequiredError } from '../src/worker/cf/connection'
import { getTokenCrypto } from '../src/worker/crypto/token-crypto'
import { LOGIN_SCOPES, REGISTRAR_UPGRADE_SCOPES } from '../src/worker/oauth/config'
import { safeReturnTo } from '../src/worker/oauth/return-to'
import { APP, Browser, useFakeCloudflare } from './oauth-flow'

let seq = 0
const uniqueSub = () => `cf-sub-${++seq}-${crypto.randomUUID()}`

afterEach(() => {
  vi.unstubAllGlobals()
})

async function userBySub(sub: string) {
  return env.DB.prepare('SELECT * FROM users WHERE cf_user_id = ?1').bind(sub).first<{ id: string; last_login_at: number }>()
}

async function connectionOf(userId: string) {
  return env.DB.prepare('SELECT * FROM cf_connections WHERE user_id = ?1').bind(userId).first<{
    id: string
    status: string
    generation: number
    granted_scopes: string
    access_token_enc: string
    refresh_token_enc: string
  }>()
}

async function decrypt(row: { id: string }, userId: string, field: 'access_token' | 'refresh_token', enc: string) {
  const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
  return tokenCrypto.decrypt(enc, { table: 'cf_connections', rowId: row.id, userId, field })
}

describe('/auth/login', () => {
  it('redirects to Cloudflare with PKCE S256, state and the __Host-vuzon_oauth cookie', async () => {
    useFakeCloudflare()
    const browser = new Browser()
    const response = await browser.fetch('/auth/login')
    expect(response.status).toBe(302)
    const location = new URL(response.headers.get('location') ?? '')
    expect(`${location.origin}${location.pathname}`).toBe('https://dash.cloudflare.test/oauth2/auth')
    expect(location.searchParams.get('response_type')).toBe('code')
    expect(location.searchParams.get('client_id')).toBe('test-client')
    expect(location.searchParams.get('redirect_uri')).toBe(`${APP}/auth/callback`)
    expect(location.searchParams.get('code_challenge_method')).toBe('S256')
    expect(location.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(location.searchParams.get('scope')?.split(' ')).toEqual([...LOGIN_SCOPES])
    const state = location.searchParams.get('state') ?? ''
    expect(browser.cookies.get('__Host-vuzon_oauth')).toBe(state)
    const setCookie = response.headers.getSetCookie().join('\n')
    expect(setCookie).toMatch(/__Host-vuzon_oauth=.*Secure/)
    expect(setCookie).toMatch(/HttpOnly/)

    // In D1, only the hash of the state and the encrypted verifier.
    const rows = await env.DB.prepare('SELECT id, verifier_enc FROM oauth_states').all<{ id: string; verifier_enc: string }>()
    expect(rows.results.some((row) => row.id === state)).toBe(false)
    expect(rows.results.every((row) => row.verifier_enc.startsWith('v1.'))).toBe(true)
  })
})

describe('/auth/callback', () => {
  it('full login: user, connection with encrypted tokens, session and back to return_to', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    const response = await browser.login(fake, { returnTo: '/zones?x=1' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/zones?x=1')
    expect(browser.cookies.has('__Host-vuzon_session')).toBe(true)
    expect(browser.cookies.has('__Host-vuzon_oauth')).toBe(false)

    const user = await userBySub(sub)
    expect(user).not.toBeNull()
    const connection = await connectionOf(user?.id ?? '')
    expect(connection?.status).toBe('active')
    expect(connection?.granted_scopes.split(' ')).toEqual([...LOGIN_SCOPES])
    expect(connection?.access_token_enc).not.toContain('fake-access')
    const access = await decrypt(connection!, user!.id, 'access_token', connection!.access_token_enc)
    expect(access).toMatch(/^fake-access-/)

    const me = await browser.fetch('/api/me')
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({ result: { connection: { status: 'active', hasRegistrar: false } } })
  })

  it('the state is single use and must match the cookie', async () => {
    const fake = useFakeCloudflare({ sub: uniqueSub() })
    const browser = new Browser()
    const login = await browser.fetch('/auth/login')
    const consent = await fake.fetch(new Request(login.headers.get('location') ?? ''))
    const callback = new URL(consent.headers.get('location') ?? '')
    const path = `${callback.pathname}${callback.search}`

    // Another browser (without the cookie) cannot use that state: login CSRF.
    const other = await new Browser().fetch(path)
    expect(other.headers.get('location')).toBe('/?auth_error=state')
    // And it was already consumed: it doesn't work afterwards in the right browser either.
    const again = await browser.fetch(path)
    expect(again.headers.get('location')).toBe('/?auth_error=state')
    expect(browser.cookies.has('__Host-vuzon_session')).toBe(false)
  })

  it('an unexpected failure (a verifier no key can open) → /?auth_error=failed, never a JSON 500', async () => {
    const fake = useFakeCloudflare({ sub: uniqueSub() })
    const browser = new Browser()
    const login = await browser.fetch('/auth/login')
    await env.DB.prepare(`UPDATE oauth_states SET verifier_enc = 'v1.k-retired.AAAA.BBBB'`).run()
    const consent = await fake.fetch(new Request(login.headers.get('location') ?? ''))
    const callback = new URL(consent.headers.get('location') ?? '')
    const response = await browser.fetch(`${callback.pathname}${callback.search}`)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/?auth_error=failed')
    expect(browser.cookies.has('__Host-vuzon_session')).toBe(false)
  })

  it('access_denied → /?auth_error=access_denied without creating anything', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    const response = await browser.login(fake, { deny: true })
    expect(response.headers.get('location')).toBe('/?auth_error=access_denied')
    expect(await userBySub(sub)).toBeNull()
  })

  it('if required scopes are missing, cancels, revokes the tokens and does not create the user', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub, grantedScope: 'offline_access zone.read' })
    const response = await new Browser().login(fake)
    expect(response.headers.get('location')).toBe('/?auth_error=scopes')
    expect(await userBySub(sub)).toBeNull()
    expect(fake.state.calls.some((call) => call.path === '/oauth2/revoke')).toBe(true)
  })

  it('return_to from another origin is ignored', async () => {
    const fake = useFakeCloudflare({ sub: uniqueSub() })
    const response = await new Browser().login(fake, { returnTo: '//evil.example/x' })
    expect(response.headers.get('location')).toBe('/')
  })

  it('return_to with dot segments that normalise into another origin is ignored', async () => {
    const fake = useFakeCloudflare({ sub: uniqueSub() })
    const response = await new Browser().login(fake, { returnTo: '/.//evil.example/x' })
    expect(response.headers.get('location')).toBe('/')
  })

  it('an active session gets its cookie again when the idle window moves', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    // Within the first minute nothing is written, so the cookie is not sent again.
    expect((await browser.fetch('/api/me')).headers.get('set-cookie')).toBeNull()
    const user = await userBySub(sub)
    await env.DB.prepare('UPDATE sessions SET last_seen_at = last_seen_at - 3600000 WHERE user_id = ?1').bind(user!.id).run()
    const cookie = (await browser.fetch('/api/me')).headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/^__Host-vuzon_session=/)
    expect(cookie).toMatch(/Max-Age=60479\d/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/Secure/)
  })

  it('signing in again reuses user and connection, bumps the generation and revokes the previous refresh token', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    const user = await userBySub(sub)
    const first = await connectionOf(user!.id)
    const firstRefresh = await decrypt(first!, user!.id, 'refresh_token', first!.refresh_token_enc)

    const second = new Browser()
    await second.login(fake)
    const again = await connectionOf(user!.id)
    expect(again?.id).toBe(first?.id)
    expect(again?.generation).toBe((first?.generation ?? 0) + 1)
    expect(fake.state.refreshTokens.get(firstRefresh)?.revoked).toBe(true)
    const users = await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE cf_user_id = ?1').bind(sub).first<{ n: number }>()
    expect(users?.n).toBe(1)
  })

  it('replaces any existing session in the browser (no session fixation)', async () => {
    const fake = useFakeCloudflare({ sub: uniqueSub() })
    const browser = new Browser()
    await browser.login(fake)
    const before = browser.cookies.get('__Host-vuzon_session')
    await browser.login(fake)
    const after = browser.cookies.get('__Host-vuzon_session')
    expect(after).not.toBe(before)
    const stale = new Browser()
    stale.cookies.set('__Host-vuzon_session', before ?? '')
    expect((await stale.fetch('/api/me')).status).toBe(401)
  })
})

const scopeOf = (response: Response) => new URL(response.headers.get('location') ?? '').searchParams.get('scope')?.split(' ')

describe('Reconnect (login with a session)', () => {
  it('without a session requests only LOGIN_SCOPES; with a session, also the optional ones already granted (Registrar)', async () => {
    const fake = useFakeCloudflare({ sub: uniqueSub() })
    const browser = new Browser()
    await browser.login(fake)
    // With a session, without Registrar granted: same as login.
    expect(scopeOf(await browser.fetch('/auth/login'))).toEqual([...LOGIN_SCOPES])

    expect((await browser.upgrade(fake)).headers.get('location')).toBe('/buy?upgrade=granted')
    expect(scopeOf(await browser.fetch('/auth/login'))).toEqual([...LOGIN_SCOPES, ...REGISTRAR_UPGRADE_SCOPES])
    expect(scopeOf(await new Browser().fetch('/auth/login'))).toEqual([...LOGIN_SCOPES])
  })

  it('reconnecting keeps the Registrar permission (also after a revoked token)', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    await browser.upgrade(fake)
    const user = await userBySub(sub)
    await env.DB.prepare(`UPDATE cf_connections SET status = 'reauth_required' WHERE user_id = ?1`).bind(user!.id).run()

    const callback = await browser.login(fake)
    expect(callback.headers.get('location')).toBe('/')
    expect((await browser.json('GET', '/api/me')).body.result.connection).toEqual({ status: 'active', hasRegistrar: true })
    expect((await connectionOf(user!.id))?.granted_scopes.split(' ')).toEqual(expect.arrayContaining([...REGISTRAR_UPGRADE_SCOPES]))
  })

  it('if another account signs in at Cloudflare (different sub): ?auth_error=mismatch, does not mix accounts and revokes the new tokens', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    const user = await userBySub(sub)
    const before = await connectionOf(user!.id)
    const session = browser.cookies.get('__Host-vuzon_session')

    const other = uniqueSub()
    fake.state.scenario.sub = other
    const callback = await browser.login(fake)
    expect(callback.headers.get('location')).toBe('/?auth_error=mismatch')
    // No new user, no connection touched, no session changed.
    expect(await userBySub(other)).toBeNull()
    const after = await connectionOf(user!.id)
    expect([after?.generation, after?.access_token_enc]).toEqual([before?.generation, before?.access_token_enc])
    expect(browser.cookies.get('__Host-vuzon_session')).toBe(session)
    expect((await browser.json('GET', '/api/me')).status).toBe(200)
    const tokens = [...fake.state.accessTokens.values()].filter((record) => record.sub === other)
    expect(tokens.length).toBeGreaterThan(0)
    expect(tokens.every((record) => record.revoked)).toBe(true)
  })

  it('if the session expired in between, the same sub signs in normally; another sub, mismatch', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    const login = await browser.fetch('/auth/login')
    const consent = await fake.fetch(new Request(login.headers.get('location') ?? ''))
    const callback = new URL(consent.headers.get('location') ?? '')
    browser.cookies.delete('__Host-vuzon_session')
    const response = await browser.fetch(`${callback.pathname}${callback.search}`)
    expect(response.headers.get('location')).toBe('/')
    expect((await browser.json('GET', '/api/me')).status).toBe(200)

    const again = await browser.fetch('/auth/login')
    fake.state.scenario.sub = uniqueSub()
    const other = new URL((await fake.fetch(new Request(again.headers.get('location') ?? ''))).headers.get('location') ?? '')
    browser.cookies.delete('__Host-vuzon_session')
    const refused = await browser.fetch(`${other.pathname}${other.search}`)
    expect(refused.headers.get('location')).toBe('/?auth_error=mismatch')
    expect((await browser.json('GET', '/api/me')).status).toBe(401)
  })
})

describe('session and account', () => {
  it('a disabled user is signed out and cannot sign in again', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    await browser.login(fake)
    await env.DB.prepare(`UPDATE users SET status = 'disabled' WHERE cf_user_id = ?1`).bind(sub).run()
    expect((await browser.json('GET', '/api/me')).status).toBe(401)
    expect((await browser.login(fake)).headers.get('location')).toBe('/?auth_error=disabled')
    expect((await browser.json('GET', '/api/me')).status).toBe(401)
  })

  it('without a session, /api/me gives 401 auth.unauthorized', async () => {
    const response = await new Browser().fetch('/api/me')
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: 'auth.unauthorized' })
  })

  it('POST /auth/logout ends the session', async () => {
    const fake = useFakeCloudflare({ sub: uniqueSub() })
    const browser = new Browser()
    await browser.login(fake)
    const response = await browser.post('/auth/logout')
    expect(response.status).toBe(200)
    expect(browser.cookies.has('__Host-vuzon_session')).toBe(false)
    expect((await browser.fetch('/api/me')).status).toBe(401)
  })

  it('POST /api/account/disconnect revokes in Cloudflare, deletes the connection and ends every session', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    const browser = new Browser()
    const otherDevice = new Browser()
    await browser.login(fake)
    await otherDevice.login(fake)
    const user = await userBySub(sub)
    const connection = await connectionOf(user!.id)
    const refresh = await decrypt(connection!, user!.id, 'refresh_token', connection!.refresh_token_enc)
    const access = await decrypt(connection!, user!.id, 'access_token', connection!.access_token_enc)

    const response = await browser.post('/api/account/disconnect')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, result: { revoked: true } })
    expect(fake.state.refreshTokens.get(refresh)?.revoked).toBe(true)
    expect(fake.state.accessTokens.get(access)?.revoked).toBe(true)
    expect(await connectionOf(user!.id)).toBeNull()
    expect((await otherDevice.fetch('/api/me')).status).toBe(401)
  })
})

describe('refresh and reconnection', () => {
  it('/api/me refreshes with the real token endpoint (refresh token rotation)', async () => {
    const sub = uniqueSub()
    // Lifetime shorter than the refresh margin (60 s): every use refreshes.
    const fake = useFakeCloudflare({ sub, accessTtl: 30 })
    const browser = new Browser()
    await browser.login(fake)
    const user = await userBySub(sub)
    const before = await connectionOf(user!.id)
    const oldRefresh = await decrypt(before!, user!.id, 'refresh_token', before!.refresh_token_enc)

    expect((await browser.fetch('/api/me')).status).toBe(200)
    const after = await connectionOf(user!.id)
    expect(after?.generation).toBe((before?.generation ?? 0) + 1)
    const newRefresh = await decrypt(after!, user!.id, 'refresh_token', after!.refresh_token_enc)
    expect(newRefresh).not.toBe(oldRefresh)
    const refreshCall = fake.state.calls.filter((call) => call.path === '/oauth2/token')
    expect(refreshCall.length).toBe(2)
  })

  it('if Cloudflare does not rotate the refresh token, the previous one is kept', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub, accessTtl: 30, rotateRefresh: false })
    const browser = new Browser()
    await browser.login(fake)
    const user = await userBySub(sub)
    const before = await connectionOf(user!.id)
    const oldRefresh = await decrypt(before!, user!.id, 'refresh_token', before!.refresh_token_enc)
    expect((await browser.fetch('/api/me')).status).toBe(200)
    const after = await connectionOf(user!.id)
    expect(await decrypt(after!, user!.id, 'refresh_token', after!.refresh_token_enc)).toBe(oldRefresh)
  })

  it('invalid refresh (invalid_grant) → 401 auth.reconnect_required and connection reauth_required', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub, accessTtl: 30 })
    const browser = new Browser()
    await browser.login(fake)
    fake.state.scenario.invalidGrant = true
    const me = await browser.fetch('/api/me')
    expect(me.status).toBe(401)
    expect(await me.json()).toMatchObject({ code: 'auth.reconnect_required' })
    const user = await userBySub(sub)
    expect((await connectionOf(user!.id))?.status).toBe('reauth_required')

    // Signing in again reactivates it.
    fake.state.scenario.invalidGrant = false
    await browser.login(fake)
    expect((await connectionOf(user!.id))?.status).toBe('active')
  })

  it('a token rejected by the Cloudflare API (revoked) → ReconnectRequiredError and reauth_required', async () => {
    const sub = uniqueSub()
    const fake = useFakeCloudflare({ sub })
    await new Browser().login(fake)
    const user = await userBySub(sub)
    // The user removes access from their Cloudflare dashboard.
    for (const record of fake.state.accessTokens.values()) record.revoked = true

    const client = cloudflareClientFor(env, user!.id)
    await expect(client.fetchCloudflare('/zones')).rejects.toBeInstanceOf(ReconnectRequiredError)
    expect((await connectionOf(user!.id))?.status).toBe('reauth_required')
  })
})

describe('CSRF and content type', () => {
  it('rejects a cross-site mutation (403 csrf.blocked)', async () => {
    const response = await new Browser().fetch('/auth/logout', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'csrf.blocked' })
  })

  it('JSON only: a form gives 415', async () => {
    const response = await new Browser().fetch('/auth/logout', {
      method: 'POST',
      headers: { origin: APP, 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=1',
    })
    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ code: 'request.unsupported_media_type' })
  })

  it('an /api route that does not exist gives 404 even without a session', async () => {
    const response = await new Browser().fetch('/api/does-not-exist')
    expect(response.status).toBe(404)
  })

  it('no CORS: there are no Access-Control-* headers', async () => {
    const response = await new Browser().fetch('/api/me', { headers: { origin: 'https://evil.example' } })
    expect([...response.headers.keys()].some((key) => key.startsWith('access-control-'))).toBe(false)
  })
})

describe('callback', () => {
  it('an unknown state does not open a session', async () => {
    const callback = await new Browser().fetch('/auth/callback?state=x&code=y')
    expect(callback.status).toBe(302)
    expect(callback.headers.get('location')).toBe('/?auth_error=state')
  })
})

describe('safeReturnTo', () => {
  it.each([
    ['/zones', '/zones'],
    ['/a?b=1#c', '/a?b=1#c'],
    ['//evil.example', null],
    ['/\\evil.example', null],
    // Dot segments that normalise into `//host` (another origin for the browser).
    ['/.//evil.example', null],
    ['/a/..//evil.example/x', null],
    ['/%2e//evil.example', null],
    ['/%2e%2e//evil.example', null],
    ['/./%2e//evil.example', null],
    // ...but a double slash further in is just a path.
    ['/a//b', '/a//b'],
    ['/a/../b', '/b'],
    ['https://evil.example/', null],
    ['zones', null],
    ['/auth/login', null],
    ['/api/me', null],
    ['/a\nb', null],
    ['', null],
    [`/${'a'.repeat(600)}`, null],
  ])('%s → %s', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected)
  })
})
