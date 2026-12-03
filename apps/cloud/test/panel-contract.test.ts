// oxlint-disable vitest/no-standalone-expect, vitest/expect-expect, vitest/valid-title -- core's suite
// defines the tests and calls these assertions from inside each one; the linter can't see that.
// @vuzon/core's panel contract suite against the real Worker: the panel is the same as in
// vuzon self-hosted, so /api/zones/:zoneId/… must answer exactly like its /api.
import { runPanelApiContract } from '@vuzon/core/contract/panel-api'
import { env } from 'cloudflare:test'
import { expect, it, vi } from 'vitest'

import { Browser, useSplitCloudflare } from './oauth-flow'

type CoreFake = { domain: string; accountId: string; zoneId: string; fetch: typeof fetch }

let seq = 0

async function createHarness({ cloudflare }: { cloudflare: CoreFake }) {
  // The zone itself: core's fake only serves Email Routing; `zoneScope` queries it when
  // Cloudflare answers 403/404, to tell "you lost access" apart from any other error.
  const zonePath = `/client/v4/zones/${cloudflare.zoneId}`
  const api = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.pathname === zonePath && (init?.method ?? 'GET') === 'GET') {
      const result = { id: cloudflare.zoneId, name: cloudflare.domain, account: { id: cloudflare.accountId } }
      return Promise.resolve(Response.json({ success: true, errors: [], messages: [], result }))
    }
    return cloudflare.fetch(input, init)
  }
  const sub = `contract-${++seq}-${crypto.randomUUID()}`
  const oauth = useSplitCloudflare(api, { sub })
  const browser = new Browser()
  await browser.login(oauth)
  const user = await env.DB.prepare('SELECT id FROM users WHERE cf_user_id = ?1').bind(sub).first<{ id: string }>()
  await env.DB.prepare(`INSERT INTO user_zones (user_id, zone_id, account_id, zone_name, added_at) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(user?.id, cloudflare.zoneId, cloudflare.accountId, cloudflare.domain, Date.now())
    .run()
  const base = `/api/zones/${cloudflare.zoneId}`
  return {
    request: (method: string, path: string, body?: unknown) => browser.json(method, `${base}${path}`, body),
    close: () => {
      vi.unstubAllGlobals()
    },
  }
}

runPanelApiContract({
  test: (name, fn) => it(name, fn),
  assert: {
    equal: (actual, expected, message) => expect(actual, message).toBe(expected),
    deepEqual: (actual, expected, message) => expect(actual, message).toEqual(expected),
    ok: (value, message) => expect(value, message).toBeTruthy(),
  },
  createHarness: createHarness as never,
  prefix: 'vuzon /api/zones/:zoneId',
})
