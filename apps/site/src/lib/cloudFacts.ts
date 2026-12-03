/**
 * Numbers of vuzon that its docs, /cloud/ and the privacy policy quote. They mirror
 * constants of the hosted service in apps/cloud (the file and constant after each one):
 * change them here, never in the texts.
 */
export const CLOUD = {
  /** `DAILY_PURCHASE_LIMIT` — src/worker/registrar/purchases.ts */
  purchaseLimit: 3,
  /** `DAY_MS` — src/worker/registrar/purchases.ts (the window of the purchase limit) */
  purchaseWindowHours: 24,
  /** `QUOTE_RETENTION_MS` — src/worker/maintenance.ts (price quotes never confirmed) */
  quoteRetentionHours: 24,
  /** `AUDIT_RETENTION_MS` — src/worker/maintenance.ts */
  auditRetentionDays: 90,
  /** `SESSION_IDLE_MS` — src/worker/auth/sessions.ts */
  sessionIdleDays: 7,
  /** `SESSION_ABSOLUTE_MS` — src/worker/auth/sessions.ts */
  sessionMaxDays: 30,
  /** `OAUTH_STATE_TTL_MS` — src/worker/oauth/config.ts (sign-in state and its cookie) */
  signInMinutes: 10,
  /** `MAX_ZONES_PER_USER` — src/worker/api/zones.ts */
  maxDomainsPerUser: 25,
  /** `MAX_DESTINATIONS_PER_DAY` — src/worker/api/zones.ts (new destination addresses per user per day) */
  maxDestinationsPerDay: 10,
  /** `QUOTA_WINDOW_MS` — src/worker/lib/quota.ts (how long a counted action stays in the daily quota) */
  quotaWindowHours: 24,
  /** `RL_IP` — wrangler.jsonc `ratelimits` (requests per IP address per minute) */
  requestsPerIpPerMinute: 120,
  /** `RL_USER` — wrangler.jsonc `ratelimits` (requests per signed-in user per minute) */
  requestsPerUserPerMinute: 60,
  /** `RL_LOGIN` — wrangler.jsonc `ratelimits` (sign-ins started per IP address per minute) */
  signInsPerIpPerMinute: 10,
} as const;
