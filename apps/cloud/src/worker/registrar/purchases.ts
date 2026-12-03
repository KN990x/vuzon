// Domain purchases with Cloudflare Registrar (phase 5). The Registrar logic (exact prices,
// `registrar.*` errors, re-checking the price before buying, `Prefer: respond-async`) is
// @vuzon/core's; what lives here is specific to the hosted service: the `domain_purchases` row, the
// quota, never repeating a registration, and adding the new zone to the user.
//
// Money rules:
// - A registration is requested ONCE: the row moves from `quoted` to `pending` with a conditional
//   UPDATE before calling Cloudflare, so two clicks (or two tabs) do not buy twice.
// - If the outcome is unknown (timeout, 5xx, network, token dropped midway), the row stays in
//   `unknown` and Cloudflare is asked for the status; the registration is never requested again.
// - A 4xx from Cloudflare is a clear answer (not registered): `failed` with its code.
import { CloudflareApiError } from '@vuzon/core/cloudflare'
import { ERROR_CODES, PanelRequestError } from '@vuzon/core/http'
import { createRegistrarService, PURCHASE_STATES, registrarError } from '@vuzon/core/registrar'

import { audit } from '../auth/audit'
import { quotaSubject, releaseQuota, reserveQuota } from '../lib/quota'
import type { CloudflareClient } from '../cf/connection'
import { ReconnectRequiredError } from '../cf/connection'

export type PurchaseState = 'quoted' | 'pending' | 'succeeded' | 'failed' | 'unknown'

export type PurchaseRow = {
  id: string
  user_id: string
  account_id: string
  domain: string
  currency: string
  registration_amount: string
  renewal_amount: string
  idempotency_key: string
  state: PurchaseState
  error_code: string | null
  zone_id: string | null
  created_at: number
  updated_at: number
  submitted_at: number | null
  completed_at: number | null
}

/** What the SPA sees of a purchase. */
export type PurchaseView = {
  id: string
  domain: string
  accountId: string
  state: PurchaseState
  errorCode: string | null
  zoneId: string | null
  price: { currency: string; registration: string; renewal: string }
}

/**
 * Purchases submitted to Cloudflare per person in 24 h (`quoted` ones don't count). Counted in
 * `quota_usage` by the Cloudflare `sub` (`lib/quota.ts`): deleting the account does not reset it.
 */
export const DAILY_PURCHASE_LIMIT = 3
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * An `unknown` (or `pending`) purchase whose status Cloudflare cannot find (404) is considered not
 * registered only after this margin: right after submitting it, the status may not exist yet.
 */
export const NOT_FOUND_GRACE_MS = 10 * 60 * 1000

/** Purchase codes specific to the hosted service (core's `registrar.*` ones are separate). */
export const PURCHASE_ERRORS = {
  NOT_FOUND: 'registrar.purchase_not_found',
  DAILY_LIMIT: 'registrar.daily_limit',
  AGREEMENT_UNCONFIRMED: 'registrar.agreement_unconfirmed',
  NO_ACCOUNT: 'registrar.no_account',
} as const

export function toView(row: PurchaseRow): PurchaseView {
  return {
    id: row.id,
    domain: row.domain,
    accountId: row.account_id,
    state: row.state,
    errorCode: row.error_code,
    zoneId: row.zone_id,
    price: { currency: row.currency, registration: row.registration_amount, renewal: row.renewal_amount },
  }
}

/** The status of a registration Cloudflare does not know (404): not a Registrar error. */
class RegistrationNotFound extends Error {
  constructor() {
    super('registration not found')
    this.name = 'RegistrationNotFound'
  }
}

/**
 * Core's Registrar service over the user's client. The 404 for a registration status is turned
 * into `RegistrationNotFound` before reaching core: its text-based mapping could read Cloudflare's
 * message as something else.
 */
export function registrarFor(cf: CloudflareClient, accountId: string) {
  const statusPath = /\/registrar\/registrations\/[^/]+\/registration-status$/
  const fetchCloudflare: CloudflareClient['fetchCloudflare'] = async (path, ...rest) => {
    try {
      return await cf.fetchCloudflare(path, ...rest)
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 404 && statusPath.test(path)) throw new RegistrationNotFound()
      throw error
    }
  }
  return createRegistrarService({ cf: { ...cf, fetchCloudflare }, accountId })
}

export async function getPurchase(db: D1Database, userId: string, id: string): Promise<PurchaseRow | null> {
  return db.prepare('SELECT * FROM domain_purchases WHERE id = ?1 AND user_id = ?2').bind(id, userId).first<PurchaseRow>()
}

export async function listPurchases(db: D1Database, userId: string): Promise<PurchaseRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM domain_purchases WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 10')
    .bind(userId)
    .all<PurchaseRow>()
  return results
}

/**
 * Moves a purchase to `state`. Final states are final: a `failed`, `pending` or `unknown` write only
 * lands on a row that is still in flight, so a slower poll and the cron (or two tabs) racing on the
 * same row can never undo a `succeeded`. `succeeded` is always accepted: it is Cloudflare saying the
 * domain was bought (money was spent), and it also carries the zone once it appears.
 * Returns whether the row changed; callers read the row again either way.
 */
async function setState(db: D1Database, id: string, state: PurchaseState, extra: { errorCode?: string | null; zoneId?: string } = {}): Promise<boolean> {
  const now = Date.now()
  const final = state === 'succeeded' || state === 'failed'
  // @change Guarded on the current state: an unguarded UPDATE let a stale poll turn `succeeded` back into `pending`.
  const result = await db
    .prepare(
      `UPDATE domain_purchases SET state = ?2, error_code = COALESCE(?3, error_code), zone_id = COALESCE(?4, zone_id),
         completed_at = CASE WHEN ?5 = 1 THEN COALESCE(completed_at, ?6) ELSE completed_at END, updated_at = ?6
       WHERE id = ?1 AND (?2 = 'succeeded' OR state NOT IN ('succeeded', 'failed'))`,
    )
    .bind(id, state, extra.errorCode ?? null, extra.zoneId ?? null, final ? 1 : 0, now)
    .run()
  return (result.meta.changes ?? 0) > 0
}

/**
 * Requests a domain's price and leaves the purchase in `quoted`. Repeating with the same
 * idempotency key returns the same row (without asking Cloudflare again).
 */
export async function quotePurchase(
  db: D1Database,
  cf: CloudflareClient,
  input: { userId: string; accountId: string; domain: string; idempotencyKey: string },
): Promise<PurchaseRow> {
  const existing = await db.prepare('SELECT * FROM domain_purchases WHERE idempotency_key = ?1').bind(input.idempotencyKey).first<PurchaseRow>()
  if (existing) {
    if (existing.user_id !== input.userId) throw new PanelRequestError('Purchase not found', { status: 404, code: PURCHASE_ERRORS.NOT_FOUND })
    return existing
  }

  const [offer] = await registrarFor(cf, input.accountId).check({ domains: [input.domain] })
  if (!offer) throw registrarError(ERROR_CODES.REGISTRAR_STATUS_UNKNOWN, { domain: input.domain })
  if (offer.reasonCode) throw registrarError(offer.reasonCode, { domain: offer.name })
  if (!offer.pricing) throw registrarError(ERROR_CODES.REGISTRAR_UNAVAILABLE, { domain: offer.name })

  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO domain_purchases (id, user_id, account_id, domain, currency, registration_amount, renewal_amount,
         idempotency_key, state, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'quoted', ?9, ?9)
       ON CONFLICT (idempotency_key) DO NOTHING`,
    )
    .bind(
      crypto.randomUUID(),
      input.userId,
      input.accountId,
      offer.name,
      offer.pricing.registration.currency,
      offer.pricing.registration.amount,
      offer.pricing.renewal.amount,
      input.idempotencyKey,
      now,
    )
    .run()
  const row = await db.prepare('SELECT * FROM domain_purchases WHERE idempotency_key = ?1').bind(input.idempotencyKey).first<PurchaseRow>()
  if (!row || row.user_id !== input.userId) throw new PanelRequestError('Purchase not found', { status: 404, code: PURCHASE_ERRORS.NOT_FOUND })
  return row
}

/**
 * Buys a domain at the confirmed price. Idempotent: if the row is no longer `quoted`, returns
 * its state without calling Cloudflare again.
 */
export async function submitPurchase(env: Env, cf: CloudflareClient, row: PurchaseRow): Promise<PurchaseRow> {
  const db = env.DB
  if (row.state !== 'quoted') return row

  // Quota: reserved atomically (two concurrent purchases can't both get past the limit) and
  // released if the row never gets submitted to Cloudflare.
  const reservation = await reserveQuota(db, {
    subject: await quotaSubject(db, row.user_id),
    action: 'registrar.register',
    limit: DAILY_PURCHASE_LIMIT,
    windowMs: DAY_MS,
  })
  if (reservation === null) {
    throw new PanelRequestError('Daily purchase limit reached', { status: 429, code: PURCHASE_ERRORS.DAILY_LIMIT, params: { limit: DAILY_PURCHASE_LIMIT } })
  }

  // The only step that "spends" the row: only one of two concurrent attempts succeeds. The unique
  // index on in-flight purchases for the same domain and account stops a second, different row.
  const now = Date.now()
  let claimed: number
  try {
    const result = await db
      .prepare(`UPDATE domain_purchases SET state = 'pending', submitted_at = ?2, updated_at = ?2 WHERE id = ?1 AND state = 'quoted'`)
      .bind(row.id, now)
      .run()
    claimed = result.meta.changes ?? 0
  } catch (error) {
    await releaseQuota(db, reservation)
    if (/UNIQUE/i.test(String(error))) throw registrarError(ERROR_CODES.REGISTRAR_IN_PROGRESS, { domain: row.domain })
    throw error
  }
  if (!claimed) {
    await releaseQuota(db, reservation)
    return (await getPurchase(db, row.user_id, row.id)) ?? row
  }

  const expectedPrice = { currency: row.currency, amount: row.registration_amount }
  let outcome: { state: string }
  try {
    outcome = await registrarFor(cf, row.account_id).register({ domain: row.domain, expectedPrice })
  } catch (error) {
    if (error instanceof PanelRequestError) {
      // Cloudflare already has a registration in progress for this domain: it may be this one. Ask.
      if (error.code === ERROR_CODES.REGISTRAR_IN_PROGRESS) {
        await setState(db, row.id, 'unknown')
      } else {
        // Clear answer before or during registration (price changed, no payment method…): not bought.
        await setState(db, row.id, 'failed', { errorCode: error.code ?? ERROR_CODES.REGISTRAR_FAILED })
      }
      await audit(db, { userId: row.user_id, action: 'registrar.register', target: row.domain, outcome: 'error' })
      throw error
    }
    if (error instanceof CloudflareApiError && error.status >= 400 && error.status < 500) {
      await setState(db, row.id, 'failed', { errorCode: ERROR_CODES.REGISTRAR_FAILED })
      await audit(db, { userId: row.user_id, action: 'registrar.register', target: row.domain, outcome: 'error' })
      throw registrarError(ERROR_CODES.REGISTRAR_FAILED, { domain: row.domain })
    }
    // Timeout, 5xx, network or token dropped midway: unknown. Never retried: we ask instead.
    await setState(db, row.id, 'unknown')
    await audit(db, { userId: row.user_id, action: 'registrar.register', target: row.domain, outcome: 'error' })
    if (error instanceof ReconnectRequiredError) throw error
    return (await getPurchase(db, row.user_id, row.id)) ?? row
  }

  await audit(db, { userId: row.user_id, action: 'registrar.register', target: row.domain, outcome: 'ok' })
  if (outcome.state === PURCHASE_STATES.SUCCEEDED) {
    await setState(db, row.id, 'succeeded')
    return finishPurchase(env, cf, (await getPurchase(db, row.user_id, row.id)) ?? row)
  }
  if (outcome.state === PURCHASE_STATES.UNKNOWN) await setState(db, row.id, 'unknown')
  return (await getPurchase(db, row.user_id, row.id)) ?? row
}

type CloudflareZone = { id?: unknown; name?: unknown; account?: { id?: unknown } }

/** Looks up in Cloudflare the zone of the purchased domain (in its account). */
async function findZone(cf: CloudflareClient, row: PurchaseRow): Promise<{ id: string; name: string } | null> {
  const zones = (await cf.fetchAllCloudflare(`/zones?name=${encodeURIComponent(row.domain)}`)) as CloudflareZone[]
  const zone = zones.find((item) => item?.name === row.domain && item.account?.id === row.account_id && typeof item.id === 'string')
  return zone ? { id: zone.id as string, name: row.domain } : null
}

/**
 * Purchase done: the zone Cloudflare creates joins the user's zones. If it does not show up yet,
 * it is checked again on the next poll (or in the cron).
 */
async function finishPurchase(env: Env, cf: CloudflareClient, row: PurchaseRow): Promise<PurchaseRow> {
  if (row.state !== 'succeeded' || row.zone_id) return row
  const zone = await findZone(cf, row)
  if (!zone) return row
  await env.DB.prepare(
    `INSERT INTO user_zones (user_id, zone_id, account_id, zone_name, status, added_at) VALUES (?1, ?2, ?3, ?4, 'active', ?5)
     ON CONFLICT (user_id, zone_id) DO UPDATE SET account_id = excluded.account_id, zone_name = excluded.zone_name, status = 'active'`,
  )
    .bind(row.user_id, zone.id, row.account_id, zone.name, Date.now())
    .run()
  await setState(env.DB, row.id, 'succeeded', { zoneId: zone.id })
  await audit(env.DB, { userId: row.user_id, action: 'zone.add', target: zone.id, outcome: 'ok' })
  return (await getPurchase(env.DB, row.user_id, row.id)) ?? row
}

/**
 * Brings an in-flight purchase up to date by asking Cloudflare (SPA polling and cron). Never
 * requests the registration again.
 */
export async function refreshPurchase(env: Env, cf: CloudflareClient, row: PurchaseRow, now = Date.now()): Promise<PurchaseRow> {
  if (row.state === 'succeeded') return finishPurchase(env, cf, row)
  if (row.state !== 'pending' && row.state !== 'unknown') return row

  let state: string
  try {
    state = (await registrarFor(cf, row.account_id).registrationStatus(row.domain)).state
  } catch (error) {
    if (!(error instanceof RegistrationNotFound)) throw error
    if (now - (row.submitted_at ?? row.created_at) < NOT_FOUND_GRACE_MS) return row
    // Cloudflare has no such registration: if the zone exists in its account, it was bought anyway; if not, it wasn't.
    if (await findZone(cf, row)) {
      await setState(env.DB, row.id, 'succeeded')
      return finishPurchase(env, cf, (await getPurchase(env.DB, row.user_id, row.id)) ?? row)
    }
    await setState(env.DB, row.id, 'failed', { errorCode: ERROR_CODES.REGISTRAR_FAILED })
    return (await getPurchase(env.DB, row.user_id, row.id)) ?? row
  }

  if (state === PURCHASE_STATES.SUCCEEDED) {
    await setState(env.DB, row.id, 'succeeded')
    return finishPurchase(env, cf, (await getPurchase(env.DB, row.user_id, row.id)) ?? row)
  }
  if (state === PURCHASE_STATES.FAILED) {
    await setState(env.DB, row.id, 'failed', { errorCode: ERROR_CODES.REGISTRAR_FAILED })
  } else if (state === PURCHASE_STATES.IN_PROGRESS && row.state === 'unknown') {
    await setState(env.DB, row.id, 'pending')
  }
  return (await getPurchase(env.DB, row.user_id, row.id)) ?? row
}
