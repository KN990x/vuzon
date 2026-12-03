import type { CloudflareClient } from './cf/connection'

/** A zone the user manages in vuzon (row of `user_zones`). */
export type ManagedZone = { id: string; accountId: string; name: string; status: 'active' | 'lost_access' }

/**
 * Hono environment for the whole app. `userId` and `sessionId` are set by `requireSession`; `zone`
 * and `cf`, by `zoneScope` (only on /api/zones/:zoneId/…).
 */
export type AppEnv = {
  Bindings: Env
  Variables: { userId: string; sessionId: string; zone: ManagedZone; cf: CloudflareClient }
}
