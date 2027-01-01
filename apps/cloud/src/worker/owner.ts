// GET /api/owner on the website host: the owner's details for the "View owner details" button of the
// legal pages (apps/site/src/components/OwnerDetails.astro). They are personal data, so they only
// exist as Worker secrets; nothing here logs or caches a value.

import { OWNER_DETAILS_PUBLISHED, OWNER_SECRETS } from '../../../site/src/lib/owner'
import type { OwnerDetails } from '../../../site/src/lib/owner'
import { site } from './hosts'
import { logEvent } from './lib/log'

// Optional on purpose, and not in `secrets.required` (wrangler.jsonc): with the switch off a deploy
// must not need them. With it on, scripts/deploy.ts does.
export type OwnerEnv = { ASSETS: Fetcher } & { [Secret in (typeof OWNER_SECRETS)[keyof typeof OWNER_SECRETS]]?: string }

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' }

export async function ownerDetails(request: Request, env: OwnerEnv, published = OWNER_DETAILS_PUBLISHED): Promise<Response> {
  // @change Off means the website's usual 404 even with the secrets set; `no-store` so that no
  // cache still holds that 404 on the day the switch is turned on.
  if (!published) {
    const page = await site(request, env.ASSETS)
    const response = new Response(page.body, page)
    response.headers.set('Cache-Control', 'no-store')
    return response
  }

  const entries = Object.entries(OWNER_SECRETS).map(([field, secret]) => ({ field, secret, value: env[secret]?.trim() ?? '' }))
  const missing = entries.filter(({ value }) => !value)
  if (missing.length > 0) {
    // The secret's name, never a value.
    for (const { secret } of missing) logEvent('error', 'owner.secret_missing', { code: secret })
    return Response.json({ error: 'unavailable' }, { status: 503, headers: HEADERS })
  }
  return Response.json(Object.fromEntries(entries.map(({ field, value }) => [field, value])) as OwnerDetails, { headers: HEADERS })
}
