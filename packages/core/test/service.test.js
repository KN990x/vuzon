import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudflareApiError } from '../src/cloudflare/client.js';
import { createFakeCloudflare } from '../src/contract/fake-cloudflare.js';
import { createEmailRoutingService } from '../src/email-routing/service.js';
import { PanelRequestError } from '../src/http/panel-request-error.js';

function serviceFor(cf, extra = {}) {
  return createEmailRoutingService({
    cf: cf.client,
    accountId: cf.accountId,
    zoneId: cf.zoneId,
    domain: cf.domain,
    ...extra,
  });
}

test('service: domain may be a function, read when an alias is built', async () => {
  const cf = createFakeCloudflare();
  let reads = 0;
  const service = serviceFor(cf, {
    domain: () => {
      reads += 1;
      return 'example.org';
    },
  });
  await service.listRules();
  assert.equal(reads, 0);
  await service.createRule({ localPart: 'news', action: { type: 'drop' } });
  assert.equal(reads, 1);
  assert.equal(cf.state.rules[0].matchers[0].value, 'news@example.org');
});

test('service: creates go through the injected lock, keyed by alias', async () => {
  const cf = createFakeCloudflare();
  const keys = [];
  const service = serviceFor(cf, {
    lock: (key, run) => {
      keys.push(key);
      return run();
    },
  });
  await service.createRule({ localPart: 'a', action: { type: 'drop' } });
  assert.deepEqual(keys, ['a@example.com']);
});

test('service: a twin that appears during a create is rolled back', async () => {
  const cf = createFakeCloudflare();
  // Another writer adds the same alias between the pre-check and the POST.
  const racingClient = {
    ...cf.client,
    async fetchCloudflare(path, method, body) {
      if (method === 'POST' && path.endsWith('/email/routing/rules')) {
        cf.addRule('race', [{ type: 'drop' }]);
      }
      return cf.client.fetchCloudflare(path, method, body);
    },
  };
  const service = serviceFor(cf, { cf: racingClient });
  await assert.rejects(
    service.createRule({ localPart: 'race', action: { type: 'drop' } }),
    (err) => err instanceof PanelRequestError && err.code === 'rules.duplicate_alias',
  );
  assert.equal(cf.state.rules.length, 1, 'only the other writer\'s rule is left');
});

test('service: a create whose recount fails still reports the created rule', async () => {
  const cf = createFakeCloudflare();
  let posted = false;
  const flakyClient = {
    ...cf.client,
    async fetchCloudflare(path, method, body) {
      const result = await cf.client.fetchCloudflare(path, method, body);
      if (method === 'POST' && path.endsWith('/email/routing/rules')) posted = true;
      return result;
    },
    async fetchAllCloudflare(path) {
      if (posted && path.endsWith('/email/routing/rules')) throw new Error('Cloudflare did not respond in time');
      return cf.client.fetchAllCloudflare(path);
    },
  };
  const created = await serviceFor(cf, { cf: flakyClient }).createRule({ localPart: 'late', action: { type: 'drop' } });
  assert.equal(created.matchers[0].value, 'late@example.com');
  assert.equal(cf.state.rules.length, 1);
});

test('service: deleteAddress never deletes when usage cannot be checked', async () => {
  const cf = createFakeCloudflare();
  const address = cf.addDestination('dest@example.net');
  cf.failNext({ method: 'GET', path: '/email/routing/rules/catch_all', status: 403 });
  await assert.rejects(
    serviceFor(cf).deleteAddress(address.id),
    (err) => err instanceof PanelRequestError && err.code === 'dest.usage_check_failed',
  );
  assert.equal(cf.state.addresses.length, 1);
});

/** A second zone of the same account, next to the fake's own: its rules list and its catch-all. */
function withSecondZone(cf, { rules = [], catchAll = { id: 'ca', matchers: [{ type: 'all' }], actions: [{ type: 'drop' }] }, error } = {}) {
  const mine = (path) => path.startsWith('/zones/zone_two/');
  return {
    otherZones: async () => [{ id: 'zone_two', name: 'beta.example' }],
    cf: {
      ...cf.client,
      async fetchCloudflare(path, method, body) {
        return mine(path) ? catchAll : cf.client.fetchCloudflare(path, method, body);
      },
      async fetchAllCloudflare(path) {
        if (!mine(path)) return cf.client.fetchAllCloudflare(path);
        if (error) throw error;
        return rules;
      },
    },
  };
}
const forward = (email) => [{ type: 'forward', value: [email] }];

test('service: deleteAddress refuses a destination another zone of the account uses', async () => {
  const cf = createFakeCloudflare();
  const address = cf.addDestination('dest@example.net');
  const alias = { id: 'r1', matchers: [{ type: 'literal', field: 'to', value: 'shop@beta.example' }], actions: forward('dest@example.net') };
  const catchAll = { id: 'ca', matchers: [{ type: 'all' }], actions: forward('dest@example.net') };
  for (const zone of [{ rules: [alias], catchAll }, { rules: [alias, catchAll] }]) {
    await assert.rejects(
      serviceFor(cf, withSecondZone(cf, zone)).deleteAddress(address.id),
      (err) => err.code === 'dest.in_use' && err.params.aliases === 'shop@beta.example, catch-all (beta.example)',
    );
  }
  assert.equal(cf.state.addresses.length, 1);
  await serviceFor(cf, withSecondZone(cf)).deleteAddress(address.id);
  assert.equal(cf.state.addresses.length, 0);
});

test('service: deleteAddress never deletes when another zone cannot be checked', async () => {
  const cf = createFakeCloudflare();
  const address = cf.addDestination('dest@example.net');
  const denied = new CloudflareApiError('denied', { status: 403 });
  await assert.rejects(
    serviceFor(cf, withSecondZone(cf, { error: denied })).deleteAddress(address.id),
    (err) => err.code === 'dest.usage_check_failed' && err.cause === denied,
  );
  // Not a Cloudflare answer (the host asking to reconnect the account): left as it is.
  const reconnect = new Error('reconnect');
  await assert.rejects(
    serviceFor(cf, withSecondZone(cf, { error: reconnect })).deleteAddress(address.id),
    (err) => err === reconnect,
  );
  assert.equal(cf.state.addresses.length, 1);
});

test('service: refuses an account or zone id that would change the request path', () => {
  const cf = createFakeCloudflare();
  for (const bad of ['../zones', 'z1?x=1', 'a/b', '', undefined]) {
    assert.throws(() => createEmailRoutingService({ cf: cf.client, accountId: bad, zoneId: cf.zoneId, domain: cf.domain }));
    assert.throws(() => createEmailRoutingService({ cf: cf.client, accountId: cf.accountId, zoneId: bad, domain: cf.domain }));
  }
});
