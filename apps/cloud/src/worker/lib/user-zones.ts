/**
 * The one write of `user_zones`: adding a zone (from the zone picker or after a purchase).
 *
 * @change One upsert for both callers, so they cannot drift (re-adding reactivates a `lost_access`
 * zone and refreshes its name and account in both). With `limit`, the cap is checked in the same
 * statement (a COUNT and then an INSERT let parallel requests go past it), and re-adding a zone the
 * user already has never counts against it. A purchased zone joins without a limit: the user paid
 * for it.
 */
export async function upsertUserZone(
  db: D1Database,
  zone: { userId: string; zoneId: string; accountId: string; zoneName: string },
  limit?: number,
): Promise<boolean> {
  const values = [zone.userId, zone.zoneId, zone.accountId, zone.zoneName, Date.now()]
  const guard =
    limit === undefined
      ? ''
      : `WHERE EXISTS (SELECT 1 FROM user_zones WHERE user_id = ?1 AND zone_id = ?2)
          OR (SELECT COUNT(*) FROM user_zones WHERE user_id = ?1) < ?6`
  const result = await db
    .prepare(
      `INSERT INTO user_zones (user_id, zone_id, account_id, zone_name, status, added_at)
       SELECT ?1, ?2, ?3, ?4, 'active', ?5 ${guard}
       ON CONFLICT (user_id, zone_id) DO UPDATE SET account_id = excluded.account_id, zone_name = excluded.zone_name, status = 'active'`,
    )
    .bind(...(limit === undefined ? values : [...values, limit]))
    .run()
  return result.meta.changes > 0
}
