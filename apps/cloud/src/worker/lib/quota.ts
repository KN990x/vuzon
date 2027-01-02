// Daily quotas per Cloudflare identity (table `quota_usage`, migration 0003).
//
// Counted by the SHA-256 of the `sub`, not by the vuzon user id: that way "Delete my account" and
// signing in again does not reset the quota. Rows hold nothing else (no email, no domain, no
// Cloudflare ids) and the daily cron deletes the ones that no longer count (older than `QUOTA_WINDOW_MS`).
import { sha256Hex } from './encoding'

/** Window of every daily quota (and how long each row is kept, plus however long the cron takes). */
const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000

export type QuotaAction = 'address.create' | 'registrar.register'

/** Quota subject: SHA-256 of the user's Cloudflare `sub` (or of their id, if there is none). */
export async function quotaSubject(db: D1Database, userId: string): Promise<string> {
  const row = await db.prepare('SELECT cf_user_id FROM users WHERE id = ?1').bind(userId).first<{ cf_user_id: string }>()
  return sha256Hex(row ? `cf:${row.cf_user_id}` : `user:${userId}`)
}

/**
 * Reserves one unit of quota if any is left (fewer than `limit` in the window). Returns the
 * reservation id, or null if the quota is exhausted. Atomic: a single conditional INSERT.
 */
export async function reserveQuota(
  db: D1Database,
  input: { subject: string; action: QuotaAction; limit: number; windowMs?: number; now?: number },
): Promise<number | null> {
  const now = input.now ?? Date.now()
  const row = await db
    .prepare(
      `INSERT INTO quota_usage (subject, action, created_at)
       SELECT ?1, ?2, ?3
       WHERE (SELECT COUNT(*) FROM quota_usage WHERE subject = ?1 AND action = ?2 AND created_at > ?4) < ?5
       RETURNING id`,
    )
    .bind(input.subject, input.action, now, now - (input.windowMs ?? QUOTA_WINDOW_MS), input.limit)
    .first<{ id: number }>()
  return row?.id ?? null
}

/** Releases a reservation that was never used (the operation failed before doing anything). */
export async function releaseQuota(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM quota_usage WHERE id = ?1').bind(id).run()
}

/** Releases one reservation by when it was made, for callers that no longer hold its id. */
export async function releaseQuotaAt(db: D1Database, input: { subject: string; action: QuotaAction; createdAt: number }): Promise<void> {
  await db
    .prepare('DELETE FROM quota_usage WHERE id = (SELECT id FROM quota_usage WHERE subject = ?1 AND action = ?2 AND created_at = ?3 LIMIT 1)')
    .bind(input.subject, input.action, input.createdAt)
    .run()
}

/** Daily cron: drop whatever no longer counts towards any quota. */
export async function purgeQuotaUsage(db: D1Database, now = Date.now()): Promise<number> {
  const result = await db.prepare('DELETE FROM quota_usage WHERE created_at <= ?1').bind(now - QUOTA_WINDOW_MS).run()
  return result.meta.changes ?? 0
}
