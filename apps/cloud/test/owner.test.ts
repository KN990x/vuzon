import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { OWNER_DETAILS_PATH, OWNER_DETAILS_PUBLISHED, OWNER_SECRETS } from '../../site/src/lib/owner'
import { missingSecrets } from '../scripts/owner-secrets'
import worker from '../src/worker/index'
import { ownerDetails } from '../src/worker/owner'

/** Invented. */
const SECRETS = {
  TITULAR_NOMBRE: 'Invented Name',
  TITULAR_NIF: 'EXAMPLE-ID',
  TITULAR_DIRECCION: '1 Example Street',
  TITULAR_TELEFONO: '000 000 000',
}
const ASSETS = {
  fetch: async () => new Response('website 404 page', { status: 404, headers: { 'content-type': 'text/html', 'cache-control': 'public, max-age=0' } }),
} as unknown as Fetcher
const request = new Request(`https://site.test${OWNER_DETAILS_PATH}`)

async function call(url: string, init?: RequestInit): Promise<Response> {
  const ctx = createExecutionContext()
  const response = await worker.fetch(new Request(url, init), { ...env, ...SECRETS, ASSETS } as unknown as Env, ctx)
  await waitOnExecutionContext(ctx)
  return response
}

afterEach(() => vi.restoreAllMocks())

describe('owner details', () => {
  it('off: the website 404, never cached, even with the secrets set', async () => {
    const response = await ownerDetails(request, { ASSETS, ...SECRETS }, false)
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toBe('website 404 page')
  })

  it('on: the four values, neither cached nor indexed', async () => {
    const response = await ownerDetails(request, { ASSETS, ...SECRETS }, true)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-robots-tag')).toBe('noindex')
    expect(await response.json()).toEqual({ name: 'Invented Name', taxId: 'EXAMPLE-ID', address: '1 Example Street', phone: '000 000 000' })
  })

  it.each(Object.values(OWNER_SECRETS))('on without %s (missing or blank): 503, and only its name in the log', async (secret) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const value of [undefined, '  ']) {
      const response = await ownerDetails(request, { ASSETS, ...SECRETS, [secret]: value }, true)
      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('x-robots-tag')).toBe('noindex')
      expect(await response.json()).toEqual({ error: 'unavailable' })
    }
    const lines = log.mock.calls.flat().join('\n')
    expect(lines).toContain(secret)
    for (const value of Object.values(SECRETS)) expect(lines).not.toContain(value)
  })

  it('the Worker answers it on the website host as the switch says, and only to reads', async () => {
    const response = await call(`https://site.test${OWNER_DETAILS_PATH}`)
    expect(response.status).toBe(OWNER_DETAILS_PUBLISHED ? 200 : 404)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect((await call(`https://site.test${OWNER_DETAILS_PATH}`, { method: 'POST' })).status).toBe(404)
  })

  it('the app host has no such route', async () => {
    const response = await call(`https://app.test${OWNER_DETAILS_PATH}`)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('Invented')
  })
})

/** What `wrangler secret list --format json` prints. */
const list = (names: string[]) => JSON.stringify(names.map((name) => ({ name, type: 'secret_text' })))

describe('deploy guard', () => {
  const required = Object.values(OWNER_SECRETS)

  it('names the missing secrets', () => {
    expect(missingSecrets(list(['OAUTH_CLIENT_ID', ...required]), required)).toEqual([])
    expect(missingSecrets(list(['TITULAR_NOMBRE', 'TITULAR_TELEFONO']), required)).toEqual(['TITULAR_NIF', 'TITULAR_DIRECCION'])
    expect(missingSecrets('[]', required)).toEqual(required)
  })

  it('does not take an unreadable list for a complete one', () => {
    for (const output of ['', 'not JSON', '{}', 'null']) expect(missingSecrets(output, required)).toBeNull()
  })
})
