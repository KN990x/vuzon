import { ERROR_CODES } from '../http/error-codes.js';
import { createFakeCloudflare } from './fake-cloudflare.js';

/**
 * The panel API contract: what every host of the panel API must answer, whatever it runs
 * on. The self-hosted Express server runs it (apps/selfhost-server/tests/contract/), and so must any
 * other host — the panel UI (@vuzon/panel) is written against exactly this.
 *
 * The suite is framework-neutral: it receives the test runner and the assertions, and a
 * `createHarness` that starts the host against a fake Cloudflare. Paths are relative to
 * wherever the host mounts the API (`/addresses`, not `/api/addresses`).
 *
 * Envelopes: reads `{ result }`; mutations `{ ok: true }` (+ `result` when Cloudflare
 * returns the resource); errors `{ error, code, params? }` with the matching status.
 *
 * @typedef {{ status: number, body: any }} ContractResponse
 * @typedef {{
 *   request: (method: string, path: string, body?: unknown) => Promise<ContractResponse>,
 *   close: () => Promise<void> | void,
 * }} ContractHarness
 *
 * @param {{
 *   test: (name: string, fn: () => Promise<void>) => unknown,
 *   assert: {
 *     equal: (actual: unknown, expected: unknown, message?: string) => void,
 *     deepEqual: (actual: unknown, expected: unknown, message?: string) => void,
 *     ok: (value: unknown, message?: string) => void,
 *   },
 *   createHarness: (options: {
 *     cloudflare: ReturnType<typeof createFakeCloudflare>,
 *   }) => Promise<ContractHarness>,
 *   prefix?: string,
 * }} options `prefix` is prepended to every test name.
 */
export function runPanelApiContract({ test, assert, createHarness, prefix = 'panel API contract' }) {
  /**
   * Fresh fake Cloudflare + host for one case; the host is closed afterwards.
   * @param {(cf: ReturnType<typeof createFakeCloudflare>) => void} seed
   * @param {(ctx: { api: ContractHarness, cf: ReturnType<typeof createFakeCloudflare> }) => Promise<void>} run
   */
  async function withHost(seed, run) {
    const cf = createFakeCloudflare();
    seed(cf);
    const api = await createHarness({ cloudflare: cf });
    try {
      await run({ api, cf });
    } finally {
      await api.close();
    }
  }

  const forwardTo = (email) => [{ type: 'forward', value: [email] }];

  function assertError(res, status, code) {
    assert.equal(res.status, status, `expected HTTP ${status} (${code}), got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body?.code, code);
    assert.equal(typeof res.body?.error, 'string');
  }

  test(`${prefix}: GET /addresses lists destinations as { email, id, verified }`, () => withHost(
    (cf) => {
      cf.addDestination('dest@example.net');
      cf.addDestination('pending@example.net', { verified: false });
    },
    async ({ api }) => {
      const res = await api.request('GET', '/addresses');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body?.result));
      assert.equal(res.body.result.length, 2);
      for (const address of res.body.result) {
        assert.deepEqual(Object.keys(address).sort(), ['email', 'id', 'verified']);
      }
      assert.equal(res.body.result[0].email, 'dest@example.net');
    },
  ));

  test(`${prefix}: POST /addresses adds a destination`, () => withHost(
    () => {},
    async ({ api, cf }) => {
      const res = await api.request('POST', '/addresses', { email: 'new@example.net' });
      assert.equal(res.status, 200);
      assert.equal(res.body?.ok, true);
      assert.equal(res.body?.result?.email, 'new@example.net');
      assert.equal(cf.state.addresses.length, 1);
    },
  ));

  test(`${prefix}: POST /addresses names a duplicate destination`, () => withHost(
    (cf) => {
      cf.addDestination('dest@example.net');
    },
    async ({ api }) => {
      const res = await api.request('POST', '/addresses', { email: 'dest@example.net' });
      assertError(res, 400, ERROR_CODES.DEST_DUPLICATE);
      assert.equal(res.body?.params?.email, 'dest@example.net');
    },
  ));

  test(`${prefix}: invalid input answers validation.invalid with the issue slugs`, () => withHost(
    () => {},
    async ({ api, cf }) => {
      const res = await api.request('POST', '/rules', { localPart: '-bad', action: { type: 'drop' } });
      assertError(res, 400, ERROR_CODES.VALIDATION_INVALID);
      assert.ok(Array.isArray(res.body?.params?.issues));
      assert.equal(cf.state.rules.length, 0, 'nothing reaches Cloudflare');
    },
  ));

  test(`${prefix}: GET /rules and GET /rules/catch-all`, () => withHost(
    (cf) => {
      cf.addDestination('dest@example.net');
      cf.addRule('hello', forwardTo('dest@example.net'));
    },
    async ({ api }) => {
      const rules = await api.request('GET', '/rules');
      assert.equal(rules.status, 200);
      assert.equal(rules.body?.result?.length, 1);
      assert.equal(rules.body.result[0].matchers[0].value, 'hello@example.com');

      const catchAll = await api.request('GET', '/rules/catch-all');
      assert.equal(catchAll.status, 200);
      assert.deepEqual(catchAll.body?.result?.matchers, [{ type: 'all' }]);
    },
  ));

  test(`${prefix}: POST /rules creates a forward alias on the host's domain`, () => withHost(
    (cf) => {
      cf.addDestination('dest@example.net');
    },
    async ({ api, cf }) => {
      const res = await api.request('POST', '/rules', {
        localPart: 'shop',
        action: { type: 'forward', value: ['dest@example.net'] },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body?.ok, true);
      assert.equal(cf.state.rules.length, 1);
      const [rule] = cf.state.rules;
      assert.deepEqual(rule.matchers, [{ type: 'literal', field: 'to', value: 'shop@example.com' }]);
      assert.deepEqual(rule.actions, forwardTo('dest@example.net'));
      assert.equal(rule.enabled, true);
    },
  ));

  test(`${prefix}: POST /rules creates a drop alias`, () => withHost(
    () => {},
    async ({ api, cf }) => {
      const res = await api.request('POST', '/rules', { localPart: 'void', action: { type: 'drop' } });
      assert.equal(res.status, 200);
      assert.deepEqual(cf.state.rules[0]?.actions, [{ type: 'drop' }]);
    },
  ));

  test(`${prefix}: POST /rules refuses a duplicate alias before calling Cloudflare`, () => withHost(
    (cf) => {
      cf.addRule('taken', [{ type: 'drop' }]);
    },
    async ({ api, cf }) => {
      const res = await api.request('POST', '/rules', { localPart: 'taken', action: { type: 'drop' } });
      assertError(res, 400, ERROR_CODES.RULES_DUPLICATE_ALIAS);
      assert.equal(res.body?.params?.alias, 'taken@example.com');
      assert.equal(cf.state.rules.length, 1, 'no twin rule was created');
    },
  ));

  test(`${prefix}: POST /rules names an unknown or unverified destination`, () => withHost(
    (cf) => {
      cf.addDestination('pending@example.net', { verified: false });
    },
    async ({ api, cf }) => {
      const unverified = await api.request('POST', '/rules', {
        localPart: 'a1',
        action: { type: 'forward', value: ['pending@example.net'] },
      });
      assertError(unverified, 400, ERROR_CODES.DEST_UNVERIFIED);

      const unknown = await api.request('POST', '/rules', {
        localPart: 'a2',
        action: { type: 'forward', value: ['nobody@example.net'] },
      });
      assertError(unknown, 400, ERROR_CODES.DEST_UNKNOWN);
      assert.equal(cf.state.rules.length, 0);
    },
  ));

  test(`${prefix}: PUT /rules/catch-all always writes matchers [all]`, () => withHost(
    (cf) => {
      cf.addDestination('dest@example.net');
    },
    async ({ api, cf }) => {
      const res = await api.request('PUT', '/rules/catch-all', {
        enabled: true,
        action: { type: 'forward', value: ['dest@example.net'] },
        matchers: [{ type: 'literal', field: 'to', value: 'x@example.com' }],
      });
      assert.equal(res.status, 200);
      assert.equal(res.body?.ok, true);
      assert.deepEqual(cf.state.catchAll.matchers, [{ type: 'all' }]);
      assert.deepEqual(cf.state.catchAll.actions, forwardTo('dest@example.net'));
      assert.equal(cf.state.catchAll.enabled, true);
    },
  ));

  test(`${prefix}: the generic rule routes refuse the catch-all`, () => withHost(
    () => {},
    async ({ api, cf }) => {
      /** @type {Array<[method: string, path: string, body?: unknown]>} */
      const calls = [
        ['PUT', '/rules/catch_all', { enabled: true }],
        ['POST', '/rules/catch_all/enable'],
        ['DELETE', '/rules/catch_all'],
        ['PUT', `/rules/${cf.state.catchAll.id}`, { enabled: true }],
      ];
      for (const [method, path, body] of calls) {
        const res = await api.request(method, path, body);
        assertError(res, 400, ERROR_CODES.RULES_CATCH_ALL_READONLY);
      }
      assert.equal(cf.state.catchAll.enabled, false);
    },
  ));

  test(`${prefix}: PUT /rules/:id edits an alias, and refuses one it cannot describe`, () => withHost(
    (cf) => {
      cf.addDestination('dest@example.net');
      cf.addDestination('other@example.net');
      cf.addRule('edit', forwardTo('dest@example.net'));
      cf.addRule('odd', [{ type: 'future_action' }]);
    },
    async ({ api, cf }) => {
      const [editable, odd] = cf.state.rules;
      const res = await api.request('PUT', `/rules/${editable.id}`, {
        action: { type: 'forward', value: ['other@example.net'] },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(cf.state.rules[0].actions, forwardTo('other@example.net'));

      const refused = await api.request('PUT', `/rules/${odd.id}`, { action: { type: 'drop' } });
      assertError(refused, 400, ERROR_CODES.RULES_NOT_EDITABLE);
      assert.deepEqual(cf.state.rules[1].actions, [{ type: 'future_action' }]);
    },
  ));

  test(`${prefix}: POST /rules/:id/disable and /enable`, () => withHost(
    (cf) => {
      cf.addRule('toggle', [{ type: 'drop' }]);
    },
    async ({ api, cf }) => {
      const { id } = cf.state.rules[0];
      const off = await api.request('POST', `/rules/${id}/disable`);
      assert.equal(off.status, 200);
      assert.equal(cf.state.rules[0].enabled, false);
      const on = await api.request('POST', `/rules/${id}/enable`);
      assert.equal(on.status, 200);
      assert.equal(cf.state.rules[0].enabled, true);
    },
  ));

  test(`${prefix}: DELETE /rules/:id removes an alias`, () => withHost(
    (cf) => {
      cf.addRule('gone', [{ type: 'drop' }]);
    },
    async ({ api, cf }) => {
      const res = await api.request('DELETE', `/rules/${cf.state.rules[0].id}`);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { ok: true });
      assert.equal(cf.state.rules.length, 0);
    },
  ));

  test(`${prefix}: DELETE /addresses/:id refuses a destination in use, deletes an unused one`, () => withHost(
    (cf) => {
      cf.addDestination('used@example.net');
      cf.addDestination('free@example.net');
      cf.addRule('uses', forwardTo('used@example.net'));
    },
    async ({ api, cf }) => {
      const [used, free] = cf.state.addresses;
      const refused = await api.request('DELETE', `/addresses/${used.id}`);
      assertError(refused, 400, ERROR_CODES.DEST_IN_USE);
      assert.equal(refused.body?.params?.email, 'used@example.net');

      const deleted = await api.request('DELETE', `/addresses/${free.id}`);
      assert.equal(deleted.status, 200);
      assert.deepEqual(deleted.body, { ok: true });
      assert.deepEqual(cf.state.addresses.map((address) => address.email), ['used@example.net']);

      const missing = await api.request('DELETE', `/addresses/${free.id}`);
      assertError(missing, 404, ERROR_CODES.DEST_NOT_FOUND);
    },
  ));

  test(`${prefix}: a Cloudflare failure answers cloudflare.generic without Cloudflare's text`, () => withHost(
    (cf) => {
      cf.failNext({ method: 'GET', path: '/email/routing/rules', status: 403, message: 'upstream secret detail' });
    },
    async ({ api }) => {
      const res = await api.request('GET', '/rules');
      assertError(res, 502, ERROR_CODES.CLOUDFLARE_GENERIC);
      assert.ok(!JSON.stringify(res.body).includes('upstream secret detail'), 'no upstream text reaches the client');
    },
  ));
}
