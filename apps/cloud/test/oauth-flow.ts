// Helpers to test login end to end inside workerd: the real Worker (`worker.fetch`)
// with the global `fetch` redirected to the fake Cloudflare.
import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { vi } from 'vitest'

import worker from '../src/worker/index'
import { createFakeCloudflare, type FakeCloudflare, type FakeScenario } from './fake-cloudflare/handler'

export const APP = 'https://app.test'

/** Redirects the global `fetch` (Worker and Durable Object share the isolate) to the fake Cloudflare. */
export function useFakeCloudflare(scenario: FakeScenario = {}): FakeCloudflare {
  const fake = createFakeCloudflare(scenario)
  const original = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const host = new URL(request.url).hostname
    if (host.endsWith('cloudflare.test')) return fake.fetch(request)
    return original(request)
  })
  return fake
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/**
 * Like `useFakeCloudflare`, but the API (`api.cloudflare.test`) is served by `api`: e.g. the
 * fake Cloudflare of @vuzon/core's contract suite. OAuth stays on the fake defined here.
 */
export function useSplitCloudflare(api: FetchLike, scenario: FakeScenario = {}): FakeCloudflare {
  const fake = createFakeCloudflare(scenario)
  const original = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === 'api.cloudflare.test') return api(input, init)
    if (url.hostname.endsWith('cloudflare.test')) return fake.fetch(new Request(input, init))
    return original(input, init)
  })
  return fake
}

export class Browser {
  readonly cookies = new Map<string, string>()

  /** `bindings`: the Worker's env; a test may pass one with some binding changed. */
  constructor(readonly bindings: Env = env) {}

  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    if (this.cookies.size) headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '))
    const request = new Request(new URL(path, APP), { ...init, headers, redirect: 'manual' })
    const ctx = createExecutionContext()
    const response = await worker.fetch(request, this.bindings, ctx)
    await waitOnExecutionContext(ctx)
    for (const cookie of response.headers.getSetCookie()) {
      const [pair, ...attrs] = cookie.split(';')
      const [name, ...rest] = (pair ?? '').split('=')
      if (!name) continue
      const expired = attrs.some((a) => /max-age=0\b/i.test(a.trim()))
      if (expired) this.cookies.delete(name.trim())
      else this.cookies.set(name.trim(), rest.join('='))
    }
    return response
  }

  /** Same-origin JSON request (like the panel's `apiRequest`), with the response already read. */
  async json(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const response = await this.fetch(path, {
      method,
      headers: { 'content-type': 'application/json', origin: APP, 'sec-fetch-site': 'same-origin' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : null }
  }

  /** Same-origin JSON POST, as the SPA would do it. */
  post(path: string, body?: unknown): Promise<Response> {
    return this.fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP, 'sec-fetch-site': 'same-origin' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }

  /** Full login: /auth/login → consent (fake) → /auth/callback. Returns the callback response. */
  async login(fake: FakeCloudflare, options: { returnTo?: string; deny?: boolean } = {}): Promise<Response> {
    const login = await this.fetch(`/auth/login${options.returnTo ? `?return_to=${encodeURIComponent(options.returnTo)}` : ''}`)
    const authorize = new URL(login.headers.get('location') ?? '')
    if (options.deny) authorize.searchParams.set('fake_deny', '1')
    const consent = await fake.fetch(new Request(authorize))
    const callback = new URL(consent.headers.get('location') ?? '')
    return this.fetch(`${callback.pathname}${callback.search}`)
  }

  /** Registrar upgrade while signed in: /auth/upgrade → consent (fake) → /auth/callback. */
  async upgrade(fake: FakeCloudflare, options: { returnTo?: string; deny?: boolean } = {}): Promise<Response> {
    const start = await this.fetch(`/auth/upgrade?scope=registrar${options.returnTo ? `&return_to=${encodeURIComponent(options.returnTo)}` : ''}`)
    const location = start.headers.get('location') ?? ''
    if (!location.startsWith('http')) return start
    const authorize = new URL(location)
    if (options.deny) authorize.searchParams.set('fake_deny', '1')
    const consent = await fake.fetch(new Request(authorize))
    const callback = new URL(consent.headers.get('location') ?? '')
    return this.fetch(`${callback.pathname}${callback.search}`)
  }
}
