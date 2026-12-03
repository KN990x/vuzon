import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

import wranglerText from '../wrangler.jsonc?raw'
import { headersFile, parseHeadersFile } from '../src/shared/headers-file'
import { SITE_HEADER_HOSTS, WORKER_FIRST } from '../src/shared/routes'
import worker from '../src/worker/index'

type WranglerConfig = {
  routes?: { pattern: string; custom_domain?: boolean }[]
  workers_dev?: boolean
  preview_urls?: boolean
  observability?: { logs?: { invocation_logs?: boolean }; traces?: { enabled?: boolean } }
  assets?: { run_worker_first?: string[]; not_found_handling?: string }
  vars?: Record<string, string>
}

// JSONC: drop the `//` comments that are not inside a string.
const wrangler = JSON.parse(wranglerText.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (_m, string?: string) => string ?? '')) as WranglerConfig

/** Static Assets stand-in: echoes the path it was asked for; `/__not_found` is the 404 page. */
function fakeAssets(seen: string[] = []): Fetcher {
  return {
    fetch: async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      seen.push(url.pathname)
      if (url.pathname === '/__not_found') return new Response('website 404 page', { status: 404, headers: { 'content-type': 'text/html' } })
      return new Response(`asset ${url.pathname}`, { headers: { 'content-type': 'text/html' } })
    },
  } as unknown as Fetcher
}

async function call(url: string, seen: string[] = [], init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext()
  const response = await worker.fetch(new Request(url, init), { ...env, ASSETS: fakeAssets(seen) }, ctx)
  await waitOnExecutionContext(ctx)
  return response
}

describe('wrangler.jsonc', () => {
  it('only the routes that need code invoke the Worker', () => {
    expect(wrangler.assets?.run_worker_first).toEqual([...WORKER_FIRST])
    expect(wrangler.assets?.not_found_handling).toBe('404-page')
  })

  it('the website hosts are the ones the build writes headers for', () => {
    expect(wrangler.vars?.SITE_HOSTS?.split(',')).toEqual(SITE_HEADER_HOSTS.map(({ host }) => host))
  })

  // @change The custom domains and the host gate's lists are the same hosts: a domain missing from
  // the lists would only ever answer 404, and a listed host without its domain is never served.
  it('every custom domain is a known host, and every known host has its domain', () => {
    const domains = (wrangler.routes ?? []).map((route) => {
      expect(route.custom_domain).toBe(true)
      return route.pattern
    })
    const hosts = [wrangler.vars?.APP_HOSTS, wrangler.vars?.SITE_HOSTS].flatMap((value) => value?.split(',') ?? [])
    expect(domains.toSorted()).toEqual(hosts.toSorted())
  })

  it('no second origin and no request logging', () => {
    expect(wrangler.workers_dev).toBe(false)
    expect(wrangler.preview_urls).toBe(false)
    expect(wrangler.observability?.logs?.invocation_logs).toBe(false)
    expect(wrangler.observability?.traces?.enabled).toBe(false)
  })
})

describe('host gate', () => {
  it('an unknown host gets a bare 404 and nothing else runs', async () => {
    const seen: string[] = []
    for (const path of ['/', '/api/me', '/auth/login', '/robots.txt']) {
      const response = await call(`https://elsewhere.example${path}`, seen)
      expect(response.status).toBe(404)
      expect(response.headers.get('set-cookie')).toBeNull()
    }
    expect(seen).toEqual([])
  })

  it('app host: the SPA routes get the shell with the app headers', async () => {
    for (const path of ['/', '/buy']) {
      const seen: string[] = []
      const response = await call(`https://app.test${path}`, seen)
      expect(response.status).toBe(200)
      expect(seen).toEqual(['/_app/'])
      expect(response.headers.get('content-security-policy')).toMatch(/^default-src 'self'; script-src 'self';/)
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(response.headers.get('strict-transport-security')).toBe('max-age=63072000; includeSubDomains')
    }
  })

  it('app host: robots.txt disallows everything, the PWA files come from Static Assets', async () => {
    const robots = await call('https://app.test/robots.txt')
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n')
    const seen: string[] = []
    expect((await call('https://app.test/sw.js', seen)).status).toBe(200)
    expect(seen).toEqual(['/sw.js'])
  })

  it('app host: the API keeps its own headers', async () => {
    const response = await call('https://app.test/healthz')
    expect(await response.json()).toEqual({ ok: true })
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
  })

  it('website host: / and robots.txt are its own files, untouched', async () => {
    for (const path of ['/', '/robots.txt']) {
      const seen: string[] = []
      const response = await call(`https://site.test${path}`, seen)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(`asset ${path}`)
      expect(seen).toEqual([path])
      for (const header of ['content-security-policy', 'x-robots-tag', 'strict-transport-security', 'cache-control']) {
        expect(response.headers.get(header), header).toBeNull()
      }
    }
  })

  it('website host: no app route exists there', async () => {
    for (const path of ['/buy', '/api/me', '/api/config', '/auth/login', '/healthz', '/sw.js', '/manifest.webmanifest', '/offline']) {
      const response = await call(`https://site.test${path}`)
      expect(response.status, path).toBe(404)
      expect(await response.text()).toBe('website 404 page')
      expect(response.headers.get('set-cookie')).toBeNull()
    }
    const post = await call('https://site.test/api/zones', [], { method: 'POST', body: '{}' })
    expect(post.status).toBe(404)
  })
})

describe('_headers of the merged build', () => {
  const site = `/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n\n# all pages\n/*\n  X-Frame-Options: DENY\n  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload\n`
  const rules = parseHeadersFile(headersFile(site, [{ host: 'vuzon.cc' }, { host: 'rehearsal.vuzon.test', noindex: true }]))
  const rule = (pattern: string) => rules.find((r) => r.pattern === pattern)?.headers ?? []

  it('the website catch-all only applies on the website hosts', () => {
    expect(rules.some((r) => r.pattern === '/*')).toBe(false)
    expect(rule('https://vuzon.cc/*')).toContain('Strict-Transport-Security: max-age=31536000; includeSubDomains; preload')
    expect(rule('https://vuzon.cc/*').some((h) => h.startsWith('X-Robots-Tag'))).toBe(false)
    expect(rule('https://rehearsal.vuzon.test/*')).toContain('X-Robots-Tag: noindex, nofollow')
    expect(rule('/_astro/*')).toEqual(['Cache-Control: public, max-age=31536000, immutable'])
  })

  it('the app headers only go on the app paths', () => {
    for (const pattern of ['/_app/*', '/sw.js', '/manifest.webmanifest', '/offline', '/offline.html', '/offline.css']) {
      expect(rule(pattern).some((h) => h.startsWith("Content-Security-Policy: default-src 'self'")), pattern).toBe(true)
      expect(rule(pattern), pattern).toContain('X-Robots-Tag: noindex, nofollow')
    }
    expect(rule('/sw.js')).toContain('Cache-Control: no-cache')
  })

  it('host rules are never written by hand in the website file', () => {
    expect(() => headersFile('https://vuzon.cc/*\n  X-Test: 1\n', [])).toThrow(/host rules/)
  })
})
