import { purgeExpiredSessions } from './auth/sessions'
import { cloudflareClientFor } from './cf/connection'
import { purgeQuotaUsage } from './lib/quota'
import { refreshPurchase, type PurchaseRow } from './registrar/purchases'

// Daily cleanup (cron in wrangler.jsonc). Metrics and quota alerts live in metrics.ts.

export const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
export const QUOTE_RETENTION_MS = 24 * 60 * 60 * 1000

export type PurgeSummary = { sessions: number; oauthStates: number; auditLog: number; quotes: number; quotaUsage: number }

export async function runDailyPurge(db: D1Database, now = Date.now()): Promise<PurgeSummary> {
  const sessions = await purgeExpiredSessions(db, now)
  const states = await db.prepare('DELETE FROM oauth_states WHERE expires_at <= ?1').bind(now).run()
  const audit = await db.prepare('DELETE FROM audit_log WHERE created_at <= ?1').bind(now - AUDIT_RETENTION_MS).run()
  // Requested quotes that were never confirmed: they never reached Cloudflare, no need to keep them.
  const quotes = await db.prepare(`DELETE FROM domain_purchases WHERE state = 'quoted' AND created_at <= ?1`).bind(now - QUOTE_RETENTION_MS).run()
  const quotaUsage = await purgeQuotaUsage(db, now)
  return { sessions, oauthStates: states.meta.changes ?? 0, auditLog: audit.meta.changes ?? 0, quotes: quotes.meta.changes ?? 0, quotaUsage }
}

/** The cron does not touch purchases newer than this: the SPA polling takes care of those. */
export const SWEEP_MIN_AGE_MS = 5 * 60 * 1000

/**
 * Backup for the SPA polling: submitted purchases whose outcome is still unknown (`pending`, `unknown`)
 * or completed ones whose zone has not been added yet. It only asks Cloudflare; it never buys again. A
 * failure on one (e.g. the user's connection expired) does not stop the others.
 */
export async function runPurchaseSweep(env: Env, now = Date.now()): Promise<{ checked: number; failed: number }> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM domain_purchases
     WHERE (state IN ('pending', 'unknown') OR (state = 'succeeded' AND zone_id IS NULL)) AND submitted_at <= ?1
     ORDER BY submitted_at LIMIT 50`,
  )
    .bind(now - SWEEP_MIN_AGE_MS)
    .all<PurchaseRow>()
  let failed = 0
  for (const row of results) {
    try {
      await refreshPurchase(env, cloudflareClientFor(env, row.user_id), row, now)
    } catch {
      failed += 1
    }
  }
  return { checked: results.length, failed }
}
