// Fake Cloudflare server for the E2E tests: `pnpm fake-cf` → http://127.0.0.1:3102.
// Node runs it as is (erasable TypeScript). `wrangler dev --env e2e` points here
// (CF_API_BASE and CF_OAUTH_BASE in wrangler.jsonc). Optional scenario: FAKE_CF_SCENARIO=<json>.
// Control routes (E2E only): POST /__reset [JSON scenario], POST /__verify {email}, POST /__mx {zone, mx},
// POST /__revoke_all and POST /__registrar/complete {domain, outcome}.
import { createServer } from 'node:http'

import { createFakeCloudflare, type FakeScenario } from '../test/fake-cloudflare/handler.ts'

const PORT = Number(process.env.FAKE_CF_PORT ?? 3102)
const scenario = JSON.parse(process.env.FAKE_CF_SCENARIO ?? '{}') as FakeScenario
let fake = createFakeCloudflare(scenario)

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const url = `http://127.0.0.1:${PORT}${req.url ?? '/'}`

  // E2E only: resets the state (POST /__reset with an optional JSON scenario).
  if (req.url === '/__reset' && req.method === 'POST') {
    const text = Buffer.concat(chunks).toString('utf8')
    fake = createFakeCloudflare(text ? (JSON.parse(text) as FakeScenario) : scenario)
    res.writeHead(204).end()
    return
  }
  // E2E only: the user clicks the link in the verification email (POST /__verify {email}).
  if (req.url === '/__verify' && req.method === 'POST') {
    const { email } = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { email?: string }
    res.writeHead(fake.verifyAddress(String(email ?? '')) ? 204 : 404).end()
    return
  }
  // E2E only: the user changes the domain's MX records in their Cloudflare dashboard (POST /__mx).
  if (req.url === '/__mx' && req.method === 'POST') {
    const { zone: id, mx } = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { zone?: string; mx?: string[] }
    const zone = fake.state.zones.find((item) => item.id === id)
    if (zone) zone.mx = mx
    res.writeHead(zone ? 204 : 404).end()
    return
  }
  // E2E only: the user removes access from their Cloudflare dashboard (revokes every token).
  if (req.url === '/__revoke_all' && req.method === 'POST') {
    for (const record of fake.state.accessTokens.values()) record.revoked = true
    for (const record of fake.state.refreshTokens.values()) record.revoked = true
    res.writeHead(204).end()
    return
  }

  // E2E only: Cloudflare finishes an asynchronous registration (POST /__registrar/complete).
  if (req.url === '/__registrar/complete' && req.method === 'POST') {
    const { domain, outcome } = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { domain?: string; outcome?: string }
    const done = fake.completeRegistration(String(domain ?? ''), outcome === 'failed' ? 'failed' : 'succeeded')
    res.writeHead(done ? 204 : 404).end()
    return
  }

  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value)
  }
  const request = new Request(url, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
  })
  const response = await fake.fetch(request)
  const responseHeaders: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    responseHeaders[key] = value
  })
  res.writeHead(response.status, responseHeaders)
  res.end(Buffer.from(await response.arrayBuffer()))
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[fake-cf] fake Cloudflare on http://127.0.0.1:${PORT}`)
})
