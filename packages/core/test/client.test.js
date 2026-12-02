import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudflareApiError, createCloudflareClient } from '../src/cloudflare/client.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('client: getToken is required', () => {
  assert.throws(() => createCloudflareClient({}), TypeError);
});

test('client: uses the injected fetch, base URL and token (sync or async)', async () => {
  for (const getToken of [() => 'tok-sync', async () => 'tok-sync']) {
    const calls = [];
    const cf = createCloudflareClient({
      getToken,
      baseUrl: 'https://cf.example.com/v4',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return jsonResponse({ success: true, result: { ok: 1 } });
      },
    });

    const res = await cf.fetchCloudflare('/zones/z1', 'GET');
    assert.deepEqual(res, { ok: 1 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://cf.example.com/v4/zones/z1');
    assert.equal(new Headers(calls[0].init.headers).get('authorization'), 'Bearer tok-sync');
  }
});

test('client: the token is read per request (rotation without a new client)', async () => {
  let token = 'first';
  const seen = [];
  const cf = createCloudflareClient({
    getToken: () => token,
    fetch: async (_url, init) => {
      seen.push(new Headers(init.headers).get('authorization'));
      return jsonResponse({ success: true, result: [] });
    },
  });
  await cf.fetchCloudflare('/a');
  token = 'second';
  await cf.fetchCloudflare('/a');
  assert.deepEqual(seen, ['Bearer first', 'Bearer second']);
});

test('client: a 4xx becomes a CloudflareApiError without retries', async () => {
  let calls = 0;
  const cf = createCloudflareClient({
    getToken: () => 't',
    fetch: async () => {
      calls += 1;
      return jsonResponse({ success: false, errors: [{ code: 1000, message: 'bad' }] }, 400);
    },
  });
  await assert.rejects(cf.fetchCloudflare('/a', 'POST', { x: 1 }), (err) => {
    assert.ok(err instanceof CloudflareApiError);
    assert.equal(err.status, 400);
    return true;
  });
  assert.equal(calls, 1);
});
