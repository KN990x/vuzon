// Fake Cloudflare for the tests (vitest, inside workerd) and the E2E (Node server on
// 127.0.0.1:3102, `pnpm fake-cf`). Mimics just enough of the v4 API (`/client/v4/…`) and of the
// OAuth server (`/oauth2/…`) that vuzon uses, with in-memory state.
//
// Only "erasable" TypeScript (no enums or parameter properties): Node runs it as is.
//
// Response shapes follow Cloudflare's documentation; whatever the phase 0 spike confirmed
// is adjusted here.

type FakeZone = { id: string; name: string; accountId: string; mx?: string[] }

/** How an asynchronous registration ends (or stops, waiting for the user). */
type RegistrationOutcome = 'succeeded' | 'failed' | 'action_required'

export type FakeScenario = {
  accounts?: Array<{ id: string; name: string }>
  zones?: FakeZone[]
  /** Zones with Email Routing already enabled. */
  routingEnabled?: string[]
  /** Destinations already created: email → verified (true) or pending (false). */
  addresses?: Record<string, boolean>
  /** The token endpoint answers `invalid_grant` to any refresh. */
  invalidGrant?: boolean
  /** Rotates the refresh token on every refresh (yes by default). */
  rotateRefresh?: boolean
  /** Access token lifetime in seconds. */
  accessTtl?: number
  /** `sub` returned by userinfo. */
  sub?: string
  /** Scopes granted by the token endpoint (by default, the requested ones). */
  grantedScope?: string
  /** Scopes the user unticks on the consent screen (removed from the requested ones). */
  withholdScopes?: string[]
  /** The token endpoint leaves `scope` out of its answer (the callback URL still carries it). */
  omitTokenScope?: boolean
  /**
   * Registrar (needs `registrar-domains.admin` on the token; otherwise 403 9109 like the real one):
   * - `taken`, `premium`, `unsupportedTlds`: how each domain shows up in `domain-check`.
   * - `price`/`renewal`/`currency`: price (read on every request: changing it simulates a change).
   * - `paymentMissing`: registration fails for lack of a payment method.
   * - `sync`: registration completes immediately (201) even if requested async.
   * - `asyncResult`: with 202, how it ends when the status is queried (without it, it stays in
   *   progress until `completeRegistration`); `asyncError`: why, when it is `failed`.
   * - `checkServerError`: `domain-check` answers 500 (read on every request).
   * - `registerServerError`: the registration happens but the response is a 500 (outcome unknown).
   */
  registrar?: {
    taken?: string[]
    premium?: string[]
    price?: string
    renewal?: string
    currency?: string
    unsupportedTlds?: string[]
    paymentMissing?: boolean
    sync?: boolean
    asyncResult?: RegistrationOutcome
    asyncError?: { code: string; message: string }
    checkServerError?: boolean
    registerServerError?: boolean
  }
  /**
   * GraphQL analytics API (`POST /client/v4/graphql`), with its own API token (not OAuth):
   * - `token`/`accountId`: what it accepts; another token → 403 and another account → `accounts: []`;
   * - `usage`: sums it returns (without it, no group: no data that day);
   * - `graphqlError`: answers 200 with `errors`, as the real one does for an unknown field.
   */
  analytics?: {
    token: string
    accountId: string
    usage?: { rowsRead: number; rowsWritten: number; doRequests: number; workerRequests: number }
    graphqlError?: boolean
  }
}

/** Token scope required by the fake's Registrar routes (like the real one). */
const FAKE_REGISTRAR_SCOPE = 'registrar-domains.admin'
/** Scope required by `GET /accounts` in the fake. */
const FAKE_ACCOUNTS_SCOPE = 'account-settings.read'

type Rule = {
  id: string
  tag: string
  name: string
  enabled: boolean
  priority: number
  matchers: unknown[]
  actions: unknown[]
}

type Address = { id: string; tag: string; email: string; verified: string | null; created: string; modified: string }

type TokenRecord = { sub: string; scope: string; expiresAt: number; revoked: boolean }

type FakeCloudflareState = {
  scenario: FakeScenario
  zones: FakeZone[]
  accounts: Array<{ id: string; name: string }>
  routing: Map<string, { enabled: boolean; status: string }>
  rules: Map<string, Rule[]>
  catchAll: Map<string, Rule>
  addresses: Map<string, Address[]>
  codes: Map<string, { scope: string; redirectUri: string; challenge: string | null }>
  accessTokens: Map<string, TokenRecord>
  refreshTokens: Map<string, TokenRecord>
  registrations: Map<string, { state: string; createdAt: string; accountId: string }>
  /** Received requests (method and path), to check what was called. */
  calls: Array<{ method: string; path: string }>
  /** Variables of each analytics GraphQL query received. */
  analyticsQueries: Array<Record<string, string | undefined>>
  counter: number
}

export type FakeCloudflare = {
  state: FakeCloudflareState
  fetch(request: Request): Promise<Response>
  /** The user clicks the link in a destination's verification email. */
  verifyAddress(email: string): boolean
  /** Issues a token pair directly (for tests that do not go through /oauth2/auth). */
  issueTokens(scope?: string): { accessToken: string; refreshToken: string; expiresIn: number }
  /** Completes an async registration: on success it creates the zone in the account. */
  completeRegistration(domain: string, outcome: RegistrationOutcome): boolean
}

const DEFAULT_ACCOUNT = { id: 'acc_0001', name: 'Example account' }
const DEFAULT_ZONE: FakeZone = { id: 'zone_0001', name: 'example.com', accountId: DEFAULT_ACCOUNT.id }

function nowIso() {
  return new Date().toISOString()
}

function envelope(result: unknown, extra: Record<string, unknown> = {}) {
  return { success: true, errors: [], messages: [], result, ...extra }
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function cfError(status: number, code: number, message: string) {
  return json({ success: false, errors: [{ code, message }], messages: [], result: null }, status)
}

function oauthError(status: number, error: string, description: string) {
  return json({ error, error_description: description }, status)
}

async function formOf(request: Request): Promise<URLSearchParams> {
  const bytes = await request.arrayBuffer()
  return new URLSearchParams(new TextDecoder().decode(bytes))
}

async function s256(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  let binary = ''
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function tokenResponse(tokens: { accessToken: string; refreshToken: string | null; expiresIn: number }, scope: string | null) {
  return json({
    access_token: tokens.accessToken,
    token_type: 'bearer',
    expires_in: tokens.expiresIn,
    ...(scope === null ? {} : { scope }),
    ...(tokens.refreshToken ? { refresh_token: tokens.refreshToken } : {}),
  })
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    return (await request.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

export function createFakeCloudflare(scenario: FakeScenario = {}): FakeCloudflare {
  const accounts = scenario.accounts ?? [DEFAULT_ACCOUNT]
  const zones = scenario.zones ?? [DEFAULT_ZONE]
  const state: FakeCloudflareState = {
    scenario,
    zones,
    accounts,
    routing: new Map(),
    rules: new Map(),
    catchAll: new Map(),
    addresses: new Map(),
    codes: new Map(),
    accessTokens: new Map(),
    refreshTokens: new Map(),
    registrations: new Map(),
    calls: [],
    analyticsQueries: [],
    counter: 0,
  }

  for (const zone of zones) {
    const enabled = scenario.routingEnabled?.includes(zone.name) ?? false
    state.routing.set(zone.id, { enabled, status: enabled ? 'ready' : 'unconfigured' })
    state.rules.set(zone.id, [])
    state.catchAll.set(zone.id, {
      id: `catch_${zone.id}`,
      tag: `catch_${zone.id}`,
      name: '',
      enabled: false,
      priority: 0,
      matchers: [{ type: 'all' }],
      actions: [{ type: 'drop' }],
    })
  }
  for (const account of accounts) {
    const list: Address[] = []
    for (const [email, verified] of Object.entries(scenario.addresses ?? {})) {
      const id = `addr_${++state.counter}`
      list.push({ id, tag: id, email, verified: verified ? nowIso() : null, created: nowIso(), modified: nowIso() })
    }
    state.addresses.set(account.id, list)
  }

  const nextId = (prefix: string) => `${prefix}_${String(++state.counter).padStart(4, '0')}`

  function issueTokens(scope = scenario.grantedScope ?? 'openid offline_access') {
    const ttl = scenario.accessTtl ?? 3600
    const record = { sub: scenario.sub ?? 'cf-user-0001', scope, expiresAt: Date.now() + ttl * 1000, revoked: false }
    const accessToken = `fake-access-${nextId('t')}`
    const refreshToken = `fake-refresh-${nextId('t')}`
    state.accessTokens.set(accessToken, record)
    state.refreshTokens.set(refreshToken, { ...record, expiresAt: Date.now() + 30 * 86_400_000 })
    return { accessToken, refreshToken, expiresIn: ttl }
  }



  async function handleOAuth(request: Request, url: URL): Promise<Response> {
    if (url.pathname === '/oauth2/auth' && request.method === 'GET') {
      // Automatic consent: redirects to the callback with a code (useful in the E2E).
      const redirectUri = url.searchParams.get('redirect_uri') ?? ''
      const target = new URL(redirectUri)
      const stateParam = url.searchParams.get('state')
      if (stateParam) target.searchParams.set('state', stateParam)
      if (url.searchParams.get('fake_deny') === '1') {
        target.searchParams.set('error', 'access_denied')
        return new Response(null, { status: 302, headers: { location: target.toString() } })
      }
      const code = `fake-code-${nextId('c')}`
      const requested = (url.searchParams.get('scope') ?? '').split(/\s+/).filter((scope) => scope && !scenario.withholdScopes?.includes(scope))
      state.codes.set(code, {
        scope: scenario.grantedScope ?? requested.join(' '),
        redirectUri,
        challenge: url.searchParams.get('code_challenge'),
      })
      target.searchParams.set('code', code)
      target.searchParams.set('scope', state.codes.get(code)?.scope ?? '')
      return new Response(null, { status: 302, headers: { location: target.toString() } })
    }

    if (url.pathname === '/oauth2/token' && request.method === 'POST') {
      const auth = request.headers.get('authorization') ?? ''
      if (!auth.startsWith('Basic ')) return oauthError(401, 'invalid_client', 'Client authentication failed')
      const form = await formOf(request)
      const grant = form.get('grant_type')
      if (grant === 'authorization_code') {
        const code = form.get('code') ?? ''
        const entry = state.codes.get(code)
        state.codes.delete(code)
        if (!entry || entry.redirectUri !== form.get('redirect_uri')) return oauthError(400, 'invalid_grant', 'Bad code')
        if (entry.challenge && (await s256(form.get('code_verifier') ?? '')) !== entry.challenge) {
          return oauthError(400, 'invalid_grant', 'PKCE verification failed')
        }
        const tokens = issueTokens(entry.scope)
        return tokenResponse(tokens, scenario.omitTokenScope ? null : entry.scope)
      }
      if (grant === 'refresh_token') {
        const old = form.get('refresh_token') ?? ''
        const record = state.refreshTokens.get(old)
        if (scenario.invalidGrant || !record || record.revoked || record.expiresAt <= Date.now()) {
          return oauthError(400, 'invalid_grant', 'The refresh token is invalid')
        }
        const rotate = scenario.rotateRefresh ?? true
        const tokens = issueTokens(record.scope)
        if (rotate) {
          record.revoked = true
        } else {
          state.refreshTokens.delete(tokens.refreshToken)
        }
        return tokenResponse({ ...tokens, refreshToken: rotate ? tokens.refreshToken : null }, record.scope)
      }
      return oauthError(400, 'unsupported_grant_type', 'Unsupported grant type')
    }

    if (url.pathname === '/oauth2/revoke' && request.method === 'POST') {
      const form = await formOf(request)
      const token = form.get('token') ?? ''
      const record = state.accessTokens.get(token) ?? state.refreshTokens.get(token)
      if (record) record.revoked = true
      return new Response(null, { status: 200 })
    }

    if (url.pathname === '/oauth2/userinfo' && request.method === 'GET') {
      const record = bearer(request)
      if (!record) return oauthError(401, 'invalid_token', 'Token invalid')
      return json({ sub: record.sub })
    }

    return oauthError(404, 'not_found', 'Unknown OAuth endpoint')
  }

  function bearer(request: Request): TokenRecord | null {
    const header = request.headers.get('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    const record = state.accessTokens.get(token)
    if (!record || record.revoked || record.expiresAt <= Date.now()) return null
    return record
  }

  function zoneById(id: string) {
    return state.zones.find((zone) => zone.id === id) ?? null
  }



  async function handleGraphql(request: Request): Promise<Response> {
    const analytics = state.scenario.analytics
    if (!analytics || request.headers.get('authorization') !== `Bearer ${analytics.token}`) return cfError(403, 10000, 'Authentication error')
    const body = (await request.json()) as { query?: string; variables?: { account?: string; day?: string; start?: string; end?: string } }
    state.analyticsQueries.push(body.variables ?? {})
    if (analytics.graphqlError) return json({ data: null, errors: [{ message: 'unknown field' }] })
    if (body.variables?.account !== analytics.accountId) return json({ data: { viewer: { accounts: [] } }, errors: null })
    const usage = analytics.usage
    const groups = <T>(sum: T) => (usage ? [{ sum }] : [])
    return json({
      data: {
        viewer: {
          accounts: [
            {
              d1AnalyticsAdaptiveGroups: groups({ rowsRead: usage?.rowsRead, rowsWritten: usage?.rowsWritten }),
              durableObjectsInvocationsAdaptiveGroups: groups({ requests: usage?.doRequests }),
              workersInvocationsAdaptive: groups({ requests: usage?.workerRequests }),
            },
          ],
        },
      },
      errors: null,
    })
  }

  async function handleApi(request: Request, path: string, url: URL): Promise<Response> {
    if (path === '/graphql' && request.method === 'POST') return handleGraphql(request)
    // Like the real one (spike, 2026-12-02): revoked or unknown token → 403, 9109, "Invalid access token".
    const token = bearer(request)
    if (!token) return cfError(403, 9109, 'Invalid access token')
    const scopes = token.scope.split(/\s+/)
    const method = request.method
    let match: RegExpMatchArray | null

    if (path === '/accounts' && method === 'GET') {
      if (!scopes.includes(FAKE_ACCOUNTS_SCOPE)) return cfError(403, 9109, 'Unauthorized to access requested resource')
      return json(envelope(state.accounts))
    }
    if (path === '/zones' && method === 'GET') {
      const name = url.searchParams.get('name')
      const list = state.zones
        .filter((zone) => !name || zone.name === name)
        .map((zone) => ({ id: zone.id, name: zone.name, status: 'active', account: { id: zone.accountId, name: state.accounts.find((account) => account.id === zone.accountId)?.name } }))
      return json(envelope(list, { result_info: { page: 1, per_page: 50, count: list.length, total_count: list.length, total_pages: 1 } }))
    }

    if ((match = path.match(/^\/zones\/([^/]+)(\/.*)?$/))) {
      const zone = zoneById(match[1] ?? '')
      if (!zone) return cfError(404, 1001, 'Invalid zone identifier')
      const rest = match[2] ?? ''
      const routing = state.routing.get(zone.id) ?? { enabled: false, status: 'unconfigured' }
      const rules = state.rules.get(zone.id) ?? []

      if (rest === '' && method === 'GET') return json(envelope({ id: zone.id, name: zone.name, status: 'active', account: { id: zone.accountId } }))
      if (rest === '/email/routing' && method === 'GET') {
        return json(envelope({ id: zone.id, name: zone.name, enabled: routing.enabled, status: routing.status, created: nowIso(), modified: nowIso() }))
      }
      if (rest === '/email/routing/dns' && method === 'GET') {
        const records = [
          { type: 'MX', name: zone.name, content: 'route1.mx.cloudflare.net', priority: 13 },
          { type: 'MX', name: zone.name, content: 'route2.mx.cloudflare.net', priority: 86 },
          { type: 'TXT', name: zone.name, content: 'v=spf1 include:_spf.mx.cloudflare.net ~all' },
        ]
        return json(envelope(routing.enabled ? [] : records))
      }
      if (rest === '/email/routing/dns' && method === 'POST') {
        // Documented: Email Routing is not enabled over another provider's MX records.
        if (zone.mx?.length) return cfError(400, 2008, 'Non-Cloudflare MX records exist')
        state.routing.set(zone.id, { enabled: true, status: 'ready' })
        return json(envelope({ id: zone.id, name: zone.name, enabled: true, status: 'ready' }))
      }
      if (rest === '/dns_records' && method === 'GET') {
        const mx = (zone.mx ?? []).map((content, index) => ({ id: `dns_${index}`, type: 'MX', name: zone.name, content, priority: 10 }))
        return json(envelope(mx))
      }
      if (rest === '/email/routing/rules' && method === 'GET') {
        return json(envelope(rules, { result_info: { page: 1, per_page: 50, count: rules.length, total_count: rules.length, total_pages: 1 } }))
      }
      if (rest === '/email/routing/rules' && method === 'POST') {
        if (rules.length >= 200) return cfError(400, 2020, 'Maximum number of rules reached')
        const input = await readBody(request)
        const id = nextId('rule')
        const rule: Rule = {
          id,
          tag: id,
          name: String(input.name ?? ''),
          enabled: input.enabled !== false,
          priority: Number(input.priority ?? 0),
          matchers: Array.isArray(input.matchers) ? input.matchers : [],
          actions: Array.isArray(input.actions) ? input.actions : [],
        }
        rules.push(rule)
        return json(envelope(rule))
      }
      if (rest === '/email/routing/rules/catch_all') {
        const catchAll = state.catchAll.get(zone.id)
        if (method === 'GET') return json(envelope(catchAll))
        if (method === 'PUT' && catchAll) {
          const input = await readBody(request)
          if (typeof input.enabled === 'boolean') catchAll.enabled = input.enabled
          if (Array.isArray(input.actions)) catchAll.actions = input.actions
          if (typeof input.name === 'string') catchAll.name = input.name
          return json(envelope(catchAll))
        }
      }
      if ((match = rest.match(/^\/email\/routing\/rules\/([^/]+)$/))) {
        const index = rules.findIndex((rule) => rule.id === match?.[1])
        if (index === -1) return cfError(404, 2003, 'Rule not found')
        const rule = rules[index] as Rule
        if (method === 'GET') return json(envelope(rule))
        if (method === 'PUT') {
          const input = await readBody(request)
          Object.assign(rule, {
            name: typeof input.name === 'string' ? input.name : rule.name,
            enabled: typeof input.enabled === 'boolean' ? input.enabled : rule.enabled,
            matchers: Array.isArray(input.matchers) ? input.matchers : rule.matchers,
            actions: Array.isArray(input.actions) ? input.actions : rule.actions,
          })
          return json(envelope(rule))
        }
        if (method === 'DELETE') {
          rules.splice(index, 1)
          return json(envelope(rule))
        }
      }
      return cfError(404, 7003, 'No route for that URI')
    }

    if ((match = path.match(/^\/accounts\/([^/]+)(\/.*)?$/))) {
      const accountId = match[1] ?? ''
      const account = state.accounts.find((item) => item.id === accountId)
      if (!account) return cfError(403, 9109, 'Unauthorized to access requested resource')
      const rest = match[2] ?? ''
      const addresses = state.addresses.get(accountId) ?? []

      if (rest === '' && method === 'GET') return json(envelope(account))
      if (rest === '/email/routing/addresses' && method === 'GET') {
        return json(envelope(addresses, { result_info: { page: 1, per_page: 50, count: addresses.length, total_count: addresses.length, total_pages: 1 } }))
      }
      if (rest === '/email/routing/addresses' && method === 'POST') {
        const input = await readBody(request)
        const email = String(input.email ?? '').toLowerCase()
        if (!email.includes('@')) return cfError(400, 2008, 'Invalid email')
        if (addresses.some((item) => item.email === email)) return cfError(409, 2032, 'Destination address already exists')
        const id = nextId('addr')
        const address: Address = { id, tag: id, email, verified: null, created: nowIso(), modified: nowIso() }
        addresses.push(address)
        state.addresses.set(accountId, addresses)
        return json(envelope(address))
      }
      if ((match = rest.match(/^\/email\/routing\/addresses\/([^/]+)$/))) {
        const index = addresses.findIndex((item) => item.id === match?.[1])
        if (index === -1) return cfError(404, 2004, 'Address not found')
        const address = addresses[index] as Address
        if (method === 'GET') return json(envelope(address))
        if (method === 'DELETE') {
          addresses.splice(index, 1)
          return json(envelope(address))
        }
      }

      const registrar = scenario.registrar ?? {}
      if (rest.startsWith('/registrar/') && !scopes.includes(FAKE_REGISTRAR_SCOPE)) {
        return cfError(403, 9109, 'Unauthorized to access requested resource')
      }
      const quote = (name: string) => {
        const tld = name.split('.').slice(1).join('.')
        if (registrar.unsupportedTlds?.includes(tld)) return { name, registrable: false, reason: 'extension_not_supported_via_api' }
        const owned = state.zones.some((zone) => zone.name === name) || state.registrations.has(name)
        if (registrar.taken?.includes(name) || owned) return { name, registrable: false, reason: 'domain_unavailable' }
        const premium = registrar.premium?.includes(name) ?? false
        return {
          name,
          registrable: true,
          tier: premium ? 'premium' : 'standard',
          pricing: {
            currency: registrar.currency ?? 'USD',
            registration_cost: premium ? '2500.00' : (registrar.price ?? '10.11'),
            renewal_cost: registrar.renewal ?? registrar.price ?? '10.11',
          },
        }
      }
      if (rest === '/registrar/domain-search' && method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')
        const limit = Number(url.searchParams.get('limit') ?? 5)
        const names = ['com', 'dev', 'app', 'net', 'org'].slice(0, limit).map((tld) => `${q || 'example'}.${tld}`)
        return json(envelope({ domains: names.map(quote) }))
      }
      if (rest === '/registrar/domain-check' && method === 'POST') {
        if (registrar.checkServerError) return cfError(500, 10001, 'Internal server error')
        const input = await readBody(request)
        const domains = Array.isArray(input.domains) ? input.domains.map(String) : []
        if (domains.length === 0 || domains.length > 20) return cfError(400, 1004, 'Between 1 and 20 domains')
        return json(envelope({ domains: domains.map(quote) }))
      }
      if (rest === '/registrar/registrations' && method === 'POST') {
        const input = await readBody(request)
        const name = String(input.domain_name ?? '')
        const quoteResult = quote(name)
        if (!quoteResult.registrable) return cfError(400, 1100, `Domain not registrable: ${quoteResult.reason ?? ''}`)
        if (registrar.paymentMissing) return cfError(400, 1200, 'No default payment method on the account')
        const createdAt = nowIso()
        const async = request.headers.get('prefer') === 'respond-async' && !registrar.sync
        const registrationState = async ? 'in_progress' : 'succeeded'
        state.registrations.set(name, { state: registrationState, createdAt, accountId })
        if (!async) createZone(name, accountId)
        if (registrar.registerServerError) return cfError(500, 10001, 'Internal server error')
        return json(
          envelope({
            domain_name: name,
            state: registrationState,
            completed: !async,
            created_at: createdAt,
            updated_at: createdAt,
            links: {
              self: `/accounts/${accountId}/registrar/registrations/${name}/registration-status`,
              resource: `/accounts/${accountId}/registrar/registrations/${name}`,
            },
          }),
          async ? 202 : 201,
        )
      }
      if ((match = rest.match(/^\/registrar\/registrations\/([^/]+)\/registration-status$/)) && method === 'GET') {
        const name = match[1] ?? ''
        const registration = state.registrations.get(name)
        // Like the real one (spike, 2026-12-02): 404 with code 10000.
        if (!registration) return cfError(404, 10000, 'Registration not found')
        if (registration.state === 'in_progress' && registrar.asyncResult) completeRegistration(name, registrar.asyncResult)
        return json(
          envelope({
            domain_name: name,
            state: registration.state,
            completed: registration.state !== 'in_progress',
            ...(registration.state === 'failed' ? { error: registrar.asyncError ?? { code: 'unknown', message: 'Registration failed' } } : {}),
          }),
        )
      }
      return cfError(404, 7003, 'No route for that URI')
    }

    return cfError(404, 7003, 'No route for that URI')
  }

  function createZone(name: string, accountId: string) {
    const zone: FakeZone = { id: nextId('zone'), name, accountId }
    state.zones.push(zone)
    state.routing.set(zone.id, { enabled: false, status: 'unconfigured' })
    state.rules.set(zone.id, [])
    state.catchAll.set(zone.id, {
      id: `catch_${zone.id}`,
      tag: `catch_${zone.id}`,
      name: '',
      enabled: false,
      priority: 0,
      matchers: [{ type: 'all' }],
      actions: [{ type: 'drop' }],
    })
    return zone
  }

  function completeRegistration(domain: string, outcome: RegistrationOutcome): boolean {
    const registration = state.registrations.get(domain)
    if (!registration) return false
    registration.state = outcome
    if (outcome === 'succeeded' && !state.zones.some((zone) => zone.name === domain)) createZone(domain, registration.accountId)
    return true
  }

  function verifyAddress(email: string): boolean {
    let found = false
    for (const list of state.addresses.values()) {
      for (const address of list) {
        if (address.email === email.toLowerCase()) {
          address.verified = nowIso()
          address.modified = nowIso()
          found = true
        }
      }
    }
    return found
  }

  return {
    state,
    issueTokens,
    verifyAddress,
    completeRegistration,
    async fetch(request) {
      const url = new URL(request.url)
      state.calls.push({ method: request.method, path: url.pathname })
      if (url.pathname.startsWith('/oauth2/')) return handleOAuth(request, url)
      if (url.pathname.startsWith('/client/v4/')) return handleApi(request, url.pathname.slice('/client/v4'.length), url)
      return json({ error: 'not found' }, 404)
    },
  }
}
