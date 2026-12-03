// The user's zones and the @vuzon/core panel contract, per zone, under /api/zones/:zoneId/….
//
// - `GET /api/cf/zones`: the zones their Cloudflare account can see (live), flagging the ones
//   already added.
// - `GET /api/zones`, `POST /api/zones` and `DELETE /api/zones/:zoneId`: the ones managed in vuzon
//   (D1). Removing one does not touch Cloudflare.
// - `/api/zones/:zoneId/…`: the panel contract (addresses, rules, catch-all) plus `routing`,
//   `routing/enable` and `addresses/:id/status` for onboarding. Goes through `zoneScope` first.
//
// The rules for what they do live in core's `createEmailRoutingService`: here it is only adapted to
// Hono, as the Express server of vuzon self-hosted does.
import { CloudflareApiError } from '@vuzon/core/cloudflare'
import { createEmailRoutingOnboarding, createEmailRoutingService } from '@vuzon/core/email-routing'
import { cloudflareResourceIdSchema } from '@vuzon/core/email-routing/validation'
import { ERROR_CODES, PanelRequestError } from '@vuzon/core/http'
import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'

import { audit } from '../auth/audit'
import { cloudflareClientFor, connectionOf } from '../cf/connection'
import { CLOUD_ERRORS, errorJson, requireSession } from '../lib/http'
import { quotaSubject, releaseQuota, reserveQuota } from '../lib/quota'
import { ROUTING_ENABLE_SCOPE } from '../oauth/config'
import type { AppEnv, ManagedZone } from '../types'

/**
 * Quotas, so that open access cannot be used as a megaphone:
 * - managed domains per user (ones bought through vuzon get in regardless, uncounted);
 * - new destinations per user in 24 h: each one makes Cloudflare send a verification email to
 *   an arbitrary address. Counted in `quota_usage` per Cloudflare person
 *   (`lib/quota.ts`), so deleting the account and signing in again does not reset the quota.
 */
export const MAX_ZONES_PER_USER = 25
export const MAX_DESTINATIONS_PER_DAY = 10

type CloudflareZone = { id: string; name: string; status?: string; account?: { id?: string; name?: string } }

/** JSON body of a mutation; empty → `{}`. Broken JSON → 400 `request.malformed`. */
async function readJson(c: Context<AppEnv>): Promise<unknown> {
  const text = await c.req.text()
  if (!text.trim()) return {}
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new PanelRequestError('Malformed request body', { status: 400, code: ERROR_CODES.REQUEST_MALFORMED })
  }
}

async function listManagedZones(db: D1Database, userId: string): Promise<ManagedZone[]> {
  const rows = await db
    .prepare('SELECT zone_id, account_id, zone_name, status FROM user_zones WHERE user_id = ?1 ORDER BY zone_name')
    .bind(userId)
    .all<{ zone_id: string; account_id: string; zone_name: string; status: ManagedZone['status'] }>()
  return rows.results.map((row) => ({ id: row.zone_id, accountId: row.account_id, name: row.zone_name, status: row.status }))
}

function zoneNotFound(c: Context<AppEnv>) {
  return errorJson(c, 404, ERROR_CODES.ZONE_NOT_FOUND, 'Zone not found')
}

/** A 5xx, a timeout or a dropped connection: the request may have been carried out. */
function mayHaveReachedCloudflare(error: unknown): boolean {
  return error instanceof CloudflareApiError && error.status >= 500
}

function isNotFoundOrForbidden(error: unknown): boolean {
  return error instanceof CloudflareApiError && (error.status === 403 || error.status === 404)
}

/**
 * `/api/zones/:zoneId/…`: the zone must be in the session user's `user_zones`; otherwise 404
 * without saying whether it exists (or belongs to someone else). Puts the zone and the Cloudflare
 * client in the context.
 *
 * If Cloudflare answers 403/404 during the request, the zone itself is checked: if that is not
 * visible either, the user lost access (the zone becomes `lost_access`, 403 `zone.lost_access`). A
 * 404 for something else (a rule that no longer exists) takes its normal path.
 */
const zoneScope: MiddlewareHandler<AppEnv> = async (c, next) => {
  const parsed = cloudflareResourceIdSchema.safeParse(c.req.param('zoneId'))
  if (!parsed.success) return zoneNotFound(c)
  const userId = c.get('userId')
  const row = await c.env.DB.prepare('SELECT zone_id, account_id, zone_name, status FROM user_zones WHERE user_id = ?1 AND zone_id = ?2')
    .bind(userId, parsed.data)
    .first<{ zone_id: string; account_id: string; zone_name: string; status: ManagedZone['status'] }>()
  if (!row) return zoneNotFound(c)

  const zone: ManagedZone = { id: row.zone_id, accountId: row.account_id, name: row.zone_name, status: row.status }
  const cf = cloudflareClientFor(c.env, userId)
  c.set('zone', zone)
  c.set('cf', cf)
  await next()

  // @change A zone marked `lost_access` that answers again (access granted back) is active again:
  // before, it stayed flagged for good unless the user removed and re-added it.
  if (!c.error && zone.status === 'lost_access' && c.res.ok) {
    await c.env.DB.prepare(`UPDATE user_zones SET status = 'active' WHERE user_id = ?1 AND zone_id = ?2 AND status = 'lost_access'`)
      .bind(userId, zone.id)
      .run()
    return
  }
  if (!c.error || !isNotFoundOrForbidden(c.error)) return
  const lost = await cf.fetchCloudflare(`/zones/${zone.id}`).then(
    () => false,
    (error: unknown) => isNotFoundOrForbidden(error),
  )
  if (!lost) return
  await c.env.DB.prepare(`UPDATE user_zones SET status = 'lost_access' WHERE user_id = ?1 AND zone_id = ?2`).bind(userId, zone.id).run()
  c.error = undefined
  c.res = errorJson(c, 403, ERROR_CODES.ZONE_LOST_ACCESS, 'Your Cloudflare account no longer has access to this zone')
}

/**
 * Per-alias lock across isolates: the zone's Durable Object (`lock:<zoneId>`) serializes creations
 * of the same alias, like vuzon self-hosted's `createKeyedLock` in a single process. `run` executes
 * here (the object only calls it over RPC); its result or error come back without going through
 * RPC serialization, so `PanelRequestError` reaches `resolveApiRouteError` intact.
 */
function zoneLock(env: Env, zoneId: string) {
  const stub = env.CONNECTION_BROKER.get(env.CONNECTION_BROKER.idFromName(`lock:${zoneId}`))
  return async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    let outcome: { ok: true; value: T } | { ok: false; error: unknown } | null = null
    await stub.lock(key, async () => {
      try {
        outcome = { ok: true, value: await run() }
      } catch (error) {
        outcome = { ok: false, error }
      }
    })
    const settled = outcome as { ok: true; value: T } | { ok: false; error: unknown } | null
    if (!settled) throw new Error('zone lock finished without running')
    if (!settled.ok) throw settled.error
    return settled.value
  }
}

function serviceFor(c: Context<AppEnv>) {
  const zone = c.get('zone')
  return createEmailRoutingService({
    cf: c.get('cf'),
    accountId: zone.accountId,
    zoneId: zone.id,
    domain: zone.name,
    lock: zoneLock(c.env, zone.id),
  })
}

/**
 * Did the user grant `zone-settings.write`? It is optional: it can be unticked on Cloudflare's
 * consent screen, and without it Email Routing cannot be enabled from vuzon.
 */
async function canEnableRouting(c: Context<AppEnv>): Promise<boolean> {
  const connection = await connectionOf(c.env.DB, c.get('userId'))
  return Boolean(connection?.grantedScopes.includes(ROUTING_ENABLE_SCOPE))
}

function onboardingFor(c: Context<AppEnv>) {
  return createEmailRoutingOnboarding({ cf: c.get('cf'), zoneId: c.get('zone').id })
}

// --- Panel contract, per zone ------------------------------------------------------------------

const zoneApi = new Hono<AppEnv>()
zoneApi.use(requireSession, zoneScope)

zoneApi.get('/addresses', async (c) => c.json({ result: await serviceFor(c).listAddresses() }))
zoneApi.post('/addresses', async (c) => {
  const userId = c.get('userId')
  const body = await readJson(c)
  // Reserved before requesting it (atomic: two at once do not exceed the limit); if Cloudflare does
  // not end up creating it, it is released.
  const reservation = await reserveQuota(c.env.DB, {
    subject: await quotaSubject(c.env.DB, userId),
    action: 'address.create',
    limit: MAX_DESTINATIONS_PER_DAY,
  })
  if (reservation === null) {
    throw new PanelRequestError('Daily limit of new destinations reached', {
      status: 429,
      code: CLOUD_ERRORS.ADDRESS_DAILY_LIMIT,
      params: { limit: MAX_DESTINATIONS_PER_DAY },
    })
  }
  let result: { id?: unknown }
  try {
    result = (await serviceFor(c).createAddress(body)) as { id?: unknown }
  } catch (error) {
    // @change Kept on a 5xx or a timeout: Cloudflare may have created it anyway, and giving the slot
    // back let a flaky upstream turn into more than MAX_DESTINATIONS_PER_DAY verification emails.
    if (!mayHaveReachedCloudflare(error)) await releaseQuota(c.env.DB, reservation)
    throw error
  }
  // Only the id: the destination email is not stored (minimization).
  await audit(c.env.DB, { userId, action: 'address.create', target: typeof result?.id === 'string' ? result.id : null, outcome: 'ok' })
  return c.json({ ok: true, result })
})
zoneApi.delete('/addresses/:id', async (c) => {
  await serviceFor(c).deleteAddress(c.req.param('id'))
  return c.json({ ok: true })
})

/** Onboarding: is this destination verified? (polled by the AddDestination screen). */
zoneApi.get('/addresses/:id/status', async (c) => {
  const id = cloudflareResourceIdSchema.parse(c.req.param('id'))
  const address = (await serviceFor(c).listAddresses()).find((item: { id: string }) => item.id === id)
  if (!address) throw new PanelRequestError('That destination no longer exists. Refresh the panel.', { status: 404, code: ERROR_CODES.DEST_NOT_FOUND })
  return c.json({ result: { id: address.id, email: address.email, verified: Boolean(address.verified) } })
})

zoneApi.get('/rules', async (c) => c.json({ result: await serviceFor(c).listRules() }))
// `rules/catch-all` BEFORE `rules/:id`: Cloudflare ids allow hyphens and the parameterized
// route would swallow `catch-all`.
zoneApi.get('/rules/catch-all', async (c) => c.json({ result: await serviceFor(c).getCatchAll() }))
zoneApi.put('/rules/catch-all', async (c) => c.json({ ok: true, result: await serviceFor(c).updateCatchAll(await readJson(c)) }))
zoneApi.post('/rules', async (c) => c.json({ ok: true, result: await serviceFor(c).createRule(await readJson(c)) }))
zoneApi.put('/rules/:id', async (c) => c.json({ ok: true, result: await serviceFor(c).updateRule(c.req.param('id'), await readJson(c)) }))
zoneApi.post('/rules/:id/enable', async (c) => c.json({ ok: true, result: await serviceFor(c).setRuleEnabled(c.req.param('id'), true) }))
zoneApi.post('/rules/:id/disable', async (c) => c.json({ ok: true, result: await serviceFor(c).setRuleEnabled(c.req.param('id'), false) }))
zoneApi.delete('/rules/:id', async (c) => {
  await serviceFor(c).deleteRule(c.req.param('id'))
  return c.json({ ok: true })
})

/**
 * Onboarding: Email Routing state, MX from another provider (`foreignMx`, `canEnable`) and whether
 * the connection has the permission to enable it (`hasPermission`).
 */
zoneApi.get('/routing', async (c) => {
  const [state, hasPermission] = await Promise.all([onboardingFor(c).inspect(), canEnableRouting(c)])
  return c.json({ result: { ...state, hasPermission } })
})

/**
 * Enables Email Routing. With MX from another provider it answers 409 `routing.foreign_mx` (with the
 * hosts) unless `replaceForeignMx: true` arrives: the user has seen them and confirmed.
 */
zoneApi.post('/routing/enable', async (c) => {
  const body = (await readJson(c)) as { replaceForeignMx?: unknown }
  const replaceForeignMx = body && typeof body === 'object' && body.replaceForeignMx === true
  if (!(await canEnableRouting(c))) {
    return errorJson(c, 403, CLOUD_ERRORS.SCOPE_MISSING, 'The Cloudflare permission to turn on Email Routing was not granted')
  }
  const result = await onboardingFor(c).enable({ replaceForeignMx })
  await audit(c.env.DB, { userId: c.get('userId'), action: 'routing.enable', target: c.get('zone').id, outcome: 'ok' })
  return c.json({ ok: true, result })
})

// --- User's zones ---------------------------------------------------------------------------------

export const zones = new Hono<AppEnv>()

/** The zones the Cloudflare account can see, to choose which one to manage. */
zones.get('/cf/zones', requireSession, async (c) => {
  const userId = c.get('userId')
  const [cfZones, managed] = await Promise.all([
    cloudflareClientFor(c.env, userId).fetchAllCloudflare('/zones') as Promise<CloudflareZone[]>,
    listManagedZones(c.env.DB, userId),
  ])
  const added = new Set(managed.map((zone) => zone.id))
  const result = cfZones
    .filter((zone) => zone && typeof zone.id === 'string' && typeof zone.name === 'string')
    .map((zone) => ({ id: zone.id, name: zone.name, status: zone.status ?? 'unknown', added: added.has(zone.id) }))
    .toSorted((a, b) => a.name.localeCompare(b.name))
  return c.json({ result })
})

zones.get('/zones', requireSession, async (c) => c.json({ result: await listManagedZones(c.env.DB, c.get('userId')) }))

/**
 * Adds a zone. Requested from Cloudflare with the user's token: only added if their account can see it
 * (name and account are taken from Cloudflare, not from the client). 403/404 → 404 `zone.not_found`.
 */
zones.post('/zones', requireSession, async (c) => {
  const body = (await readJson(c)) as { zoneId?: unknown }
  const zoneId = cloudflareResourceIdSchema.parse(body && typeof body === 'object' ? body.zoneId : undefined)
  const userId = c.get('userId')
  let zone: CloudflareZone
  try {
    zone = (await cloudflareClientFor(c.env, userId).fetchCloudflare(`/zones/${zoneId}`)) as CloudflareZone
  } catch (error) {
    if (isNotFoundOrForbidden(error)) return zoneNotFound(c)
    throw error
  }
  const accountId = zone?.account?.id
  if (!zone || zone.id !== zoneId || typeof zone.name !== 'string' || typeof accountId !== 'string') return zoneNotFound(c)

  // @change One statement: a COUNT and then an INSERT let parallel requests go past the limit.
  // Re-adding a zone the user already has never counts against it.
  const inserted = await c.env.DB.prepare(
    `INSERT INTO user_zones (user_id, zone_id, account_id, zone_name, status, added_at)
     SELECT ?1, ?2, ?3, ?4, 'active', ?5
     WHERE EXISTS (SELECT 1 FROM user_zones WHERE user_id = ?1 AND zone_id = ?2)
        OR (SELECT COUNT(*) FROM user_zones WHERE user_id = ?1) < ?6
     ON CONFLICT (user_id, zone_id) DO UPDATE SET account_id = excluded.account_id, zone_name = excluded.zone_name, status = 'active'`,
  )
    .bind(userId, zoneId, accountId, zone.name, Date.now(), MAX_ZONES_PER_USER)
    .run()
  if (!inserted.meta.changes) {
    throw new PanelRequestError('Domain limit reached', { status: 409, code: CLOUD_ERRORS.ZONE_LIMIT, params: { limit: MAX_ZONES_PER_USER } })
  }
  await audit(c.env.DB, { userId, action: 'zone.add', target: zoneId, outcome: 'ok' })
  const result: ManagedZone = { id: zoneId, accountId, name: zone.name, status: 'active' }
  return c.json({ ok: true, result })
})

/** Stops managing a zone in vuzon. Does not touch Cloudflare: the aliases keep working. */
zones.delete('/zones/:zoneId', requireSession, async (c) => {
  const userId = c.get('userId')
  const result = await c.env.DB.prepare('DELETE FROM user_zones WHERE user_id = ?1 AND zone_id = ?2').bind(userId, c.req.param('zoneId')).run()
  if (!result.meta.changes) return zoneNotFound(c)
  await audit(c.env.DB, { userId, action: 'zone.remove', target: c.req.param('zoneId'), outcome: 'ok' })
  return c.json({ ok: true })
})

zones.route('/zones/:zoneId', zoneApi)

