// Domain purchases: `/api/registrar/*`. Needs the Registrar scope, which is not requested at
// sign-in: without it, 403 `registrar.scope_missing` and the SPA offers `/auth/upgrade?scope=registrar`.
//
//   GET  /registrar/accounts                 permission granted? and accounts to buy in
//   GET  /registrar/search?accountId=&q=     suggestions with price (short per-user cache)
//   POST /registrar/quotes                   exact price for a domain → purchase in `quoted`
//   POST /registrar/purchases/:id/register   buy (exactly once; see registrar/purchases.ts)
//   GET  /registrar/purchases/:id            status (asks Cloudflare while in progress)
//   GET  /registrar/purchases                the latest ones, to resume one in progress
import { cloudflareResourceIdSchema } from '@vuzon/core/email-routing/validation'
import { ERROR_CODES, PanelRequestError } from '@vuzon/core/http'
import { domainNameSchema, domainSearchInputSchema, registrarError } from '@vuzon/core/registrar'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { z } from 'zod'

import { cloudflareClientFor, connectionOf, ReconnectRequiredError } from '../cf/connection'
import { CLOUD_ERRORS, requireSession } from '../lib/http'
import { ACCOUNTS_SCOPE, REGISTRAR_SCOPE } from '../oauth/config'
import {
  getPurchase,
  listPurchases,
  PURCHASE_ERRORS,
  quotePurchase,
  refreshPurchase,
  registrarFor,
  submitPurchase,
  toView,
} from '../registrar/purchases'
import type { AppEnv } from '../types'

export const registrar = new Hono<AppEnv>()

const SEARCH_LIMIT = 8
const SEARCH_CACHE_MS = 60_000
const SEARCH_CACHE_MAX = 200
/** Per-isolate search cache: typing and deleting does not ask Cloudflare again. */
const searchCache = new Map<string, { at: number; value: unknown }>()

async function grantedScopes(c: Context<AppEnv>): Promise<string[]> {
  const connection = await connectionOf(c.env.DB, c.get('userId'))
  if (!connection || connection.status !== 'active') throw new ReconnectRequiredError()
  return connection.grantedScopes
}

async function requireRegistrar(c: Context<AppEnv>): Promise<string[]> {
  const scopes = await grantedScopes(c)
  if (!scopes.includes(REGISTRAR_SCOPE)) throw registrarError(ERROR_CODES.REGISTRAR_SCOPE_MISSING)
  return scopes
}

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const text = await c.req.text()
  if (!text.trim()) return {}
  try {
    const value = JSON.parse(text) as unknown
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  } catch {
    throw new PanelRequestError('Malformed request body', { status: 400, code: ERROR_CODES.REQUEST_MALFORMED })
  }
}

type Account = { id: string; name: string | null }
type CloudflareZone = { account?: { id?: unknown; name?: unknown } }
type CloudflareAccount = { id?: unknown; name?: unknown }

/**
 * Accounts the user can buy in: those of their zones and, if `account-settings.read` was granted,
 * those from `GET /accounts` (for users with no zone yet). If that list fails, the zones suffice.
 */
async function accountsFor(c: Context<AppEnv>, scopes: string[]): Promise<Account[]> {
  const cf = cloudflareClientFor(c.env, c.get('userId'))
  const found = new Map<string, Account>()
  const add = (id: unknown, name: unknown) => {
    if (typeof id !== 'string' || !cloudflareResourceIdSchema.safeParse(id).success) return
    const previous = found.get(id)
    found.set(id, { id, name: typeof name === 'string' && name ? name : (previous?.name ?? null) })
  }
  const zones = (await cf.fetchAllCloudflare('/zones')) as CloudflareZone[]
  for (const zone of zones) add(zone?.account?.id, zone?.account?.name)
  if (scopes.includes(ACCOUNTS_SCOPE)) {
    try {
      const accounts = (await cf.fetchAllCloudflare('/accounts')) as CloudflareAccount[]
      for (const account of accounts) add(account?.id, account?.name)
    } catch (error) {
      if (error instanceof ReconnectRequiredError) throw error
    }
  }
  return [...found.values()].toSorted((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id))
}

/** The requested account must be one of theirs (Cloudflare is not asked about others). */
async function ownAccount(c: Context<AppEnv>, scopes: string[], accountId: unknown): Promise<string> {
  const id = cloudflareResourceIdSchema.parse(accountId)
  const accounts = await accountsFor(c, scopes)
  if (!accounts.some((account) => account.id === id)) {
    throw new PanelRequestError('Account not available', { status: 404, code: PURCHASE_ERRORS.NO_ACCOUNT })
  }
  return id
}

registrar.get('/registrar/accounts', requireSession, async (c) => {
  const scopes = await grantedScopes(c)
  if (!scopes.includes(REGISTRAR_SCOPE)) return c.json({ result: { hasPermission: false, accounts: [] } })
  return c.json({ result: { hasPermission: true, accounts: await accountsFor(c, scopes) } })
})

registrar.get('/registrar/search', requireSession, async (c) => {
  const scopes = await requireRegistrar(c)
  const userId = c.get('userId')
  if (c.env.RL_USER && !(await c.env.RL_USER.limit({ key: `registrar-search:${userId}` })).success) {
    throw new PanelRequestError('Too many searches, wait a moment', { status: 429, code: CLOUD_ERRORS.SEARCH_RATE_LIMITED })
  }
  const { q } = domainSearchInputSchema.parse({ q: c.req.query('q') })
  // @change The cache is read before `ownAccount`, which lists the user's zones in Cloudflare: a hit
  // implies this same user already passed that check for this account.
  const requested = c.req.query('accountId') ?? ''
  const key = `${userId}|${requested}|${q.toLowerCase()}`
  const cached = searchCache.get(key)
  if (cached && Date.now() - cached.at < SEARCH_CACHE_MS) return c.json({ result: cached.value })
  const accountId = await ownAccount(c, scopes, requested)

  const offers = await registrarFor(cloudflareClientFor(c.env, userId), accountId).search({ q, limit: SEARCH_LIMIT })
  const result = offers.map((offer) => ({
    name: offer.name,
    available: offer.available,
    reasonCode: offer.reasonCode,
    price: offer.pricing
      ? { currency: offer.pricing.registration.currency, registration: offer.pricing.registration.amount, renewal: offer.pricing.renewal.amount }
      : null,
  }))
  if (searchCache.size >= SEARCH_CACHE_MAX) searchCache.clear()
  searchCache.set(key, { at: Date.now(), value: result })
  return c.json({ result })
})

const quoteSchema = z.object({
  domain: domainNameSchema,
  accountId: z.string(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, 'idempotency_key.invalid'),
})

registrar.post('/registrar/quotes', requireSession, async (c) => {
  const scopes = await requireRegistrar(c)
  const input = quoteSchema.parse(await readJson(c))
  const userId = c.get('userId')
  const accountId = await ownAccount(c, scopes, input.accountId)
  const row = await quotePurchase(c.env.DB, cloudflareClientFor(c.env, userId), {
    userId,
    accountId,
    domain: input.domain,
    idempotencyKey: input.idempotencyKey,
  })
  return c.json({ ok: true, result: toView(row) })
})

async function purchaseOr404(c: Context<AppEnv>) {
  const row = await getPurchase(c.env.DB, c.get('userId'), c.req.param('id') ?? '')
  if (!row) throw new PanelRequestError('Purchase not found', { status: 404, code: PURCHASE_ERRORS.NOT_FOUND })
  return row
}

registrar.post('/registrar/purchases/:id/register', requireSession, async (c) => {
  await requireRegistrar(c)
  const body = await readJson(c)
  if (body.acceptAgreement !== true) {
    throw new PanelRequestError('The domain registration agreement must be accepted', { status: 400, code: PURCHASE_ERRORS.AGREEMENT_UNCONFIRMED })
  }
  const row = await purchaseOr404(c)
  const updated = await submitPurchase(c.env, cloudflareClientFor(c.env, c.get('userId')), row)
  return c.json({ ok: true, result: toView(updated) })
})

registrar.get('/registrar/purchases/:id', requireSession, async (c) => {
  const row = await purchaseOr404(c)
  const updated = await refreshPurchase(c.env, cloudflareClientFor(c.env, c.get('userId')), row)
  return c.json({ result: toView(updated) })
})

registrar.get('/registrar/purchases', requireSession, async (c) => {
  const rows = await listPurchases(c.env.DB, c.get('userId'))
  return c.json({ result: rows.map(toView) })
})
