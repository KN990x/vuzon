// Account usage from Cloudflare's GraphQL Analytics API (optional).
//
// What the Worker cannot measure from inside (D1 rows read and written, Durable Objects
// requests, requests across all Workers in the account) comes from this API. It needs two
// optional secrets, set by hand as Worker secrets:
//   - `CF_ANALYTICS_TOKEN`: API token with only "Account Analytics: Read";
//   - `CF_ANALYTICS_ACCOUNT_ID`: the account to query.
// Without them, or if the API fails, `fetchAccountUsage` returns null and the metrics go on without
// these values: it never breaks the cron.
//
// The figures cover the WHOLE account (Free quotas are per account, and the account hosts other
// projects), not just vuzon.

import { logEvent } from './log'

export type AnalyticsEnv = {
  CF_API_BASE: string
  CF_ANALYTICS_TOKEN?: string
  CF_ANALYTICS_ACCOUNT_ID?: string
}

/** Metrics read from the API (full UTC day). */
export type AccountUsage = {
  'account.d1.rows_read': number
  'account.d1.rows_written': number
  'account.do.requests': number
  'account.worker.requests': number
}

const TIMEOUT_MS = 10_000

// Fields per Cloudflare's documentation (2026-12): D1 and Durable Objects filter by `date_*`
// and Workers by `datetime_*`. Not tested with a real token: if a name changes, the API
// answers with `errors` and this degrades to null (reported as `analytics.failed` in the logs).
export const ACCOUNT_USAGE_QUERY = `query AccountUsage($account: String!, $day: Date!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      d1AnalyticsAdaptiveGroups(limit: 1, filter: { date_geq: $day, date_leq: $day }) { sum { rowsRead rowsWritten } }
      durableObjectsInvocationsAdaptiveGroups(limit: 1, filter: { date_geq: $day, date_leq: $day }) { sum { requests } }
      workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: $start, datetime_leq: $end }) { sum { requests } }
    }
  }
}`

type Groups<T> = Array<{ sum?: T | null }> | null | undefined
type UsageResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        d1AnalyticsAdaptiveGroups?: Groups<{ rowsRead?: number; rowsWritten?: number }>
        durableObjectsInvocationsAdaptiveGroups?: Groups<{ requests?: number }>
        workersInvocationsAdaptive?: Groups<{ requests?: number }>
      }>
    } | null
  } | null
  errors?: unknown[] | null
}

/** Sums a field across all groups (without dimensions there is just one; with no data, none → 0). */
function total<T>(groups: Groups<T>, field: keyof T): number {
  let sum = 0
  for (const group of groups ?? []) {
    const value = group.sum?.[field]
    if (typeof value === 'number' && Number.isFinite(value)) sum += value
  }
  return sum
}

/** Are both secrets set? Without them the API is not called. */
export function analyticsConfigured(env: AnalyticsEnv): boolean {
  return Boolean(env.CF_ANALYTICS_TOKEN && env.CF_ANALYTICS_ACCOUNT_ID)
}

/** Account usage on UTC day `day` (`2026-12-02`), or null if not configured or it fails. */
export async function fetchAccountUsage(env: AnalyticsEnv, day: string): Promise<AccountUsage | null> {
  if (!analyticsConfigured(env)) return null
  try {
    const response = await fetch(`${env.CF_API_BASE}/graphql`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: ACCOUNT_USAGE_QUERY, variables: { account: env.CF_ANALYTICS_ACCOUNT_ID, day, start: `${day}T00:00:00Z`, end: `${day}T23:59:59Z` } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      logEvent('warn', 'analytics.failed', { cfStatus: response.status, day })
      return null
    }
    const body = (await response.json()) as UsageResponse
    const account = body.data?.viewer?.accounts?.[0]
    if ((body.errors && body.errors.length > 0) || !account) {
      logEvent('warn', 'analytics.failed', { code: 'graphql', count: body.errors?.length ?? 0, day })
      return null
    }
    return {
      'account.d1.rows_read': total(account.d1AnalyticsAdaptiveGroups, 'rowsRead'),
      'account.d1.rows_written': total(account.d1AnalyticsAdaptiveGroups, 'rowsWritten'),
      'account.do.requests': total(account.durableObjectsInvocationsAdaptiveGroups, 'requests'),
      'account.worker.requests': total(account.workersInvocationsAdaptive, 'requests'),
    }
  } catch (error) {
    logEvent('warn', 'analytics.failed', { errorName: error instanceof Error ? error.name : 'unknown', day })
    return null
  }
}
