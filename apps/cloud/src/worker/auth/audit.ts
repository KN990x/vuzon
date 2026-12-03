// Minimal audit (`audit_log` table): action, target (an id, never an email) and outcome.
export async function audit(
  db: D1Database,
  entry: { userId: string | null; action: string; target?: string | null; outcome: 'ok' | 'denied' | 'error' },
): Promise<void> {
  await db
    .prepare('INSERT INTO audit_log (user_id, action, target, outcome, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(entry.userId, entry.action, entry.target ?? null, entry.outcome, Date.now())
    .run()
}
