import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createEmailRoutingOnboarding,
  findForeignMxRecords,
  isCloudflareMxHost,
  normalizeRoutingSettings,
} from '../src/email-routing/onboarding.js';
import { PanelRequestError } from '../src/http/panel-request-error.js';

const CF_MX = [
  { type: 'MX', name: 'example.com', content: 'route1.mx.cloudflare.net', priority: 13 },
  { type: 'MX', name: 'example.com', content: 'route2.mx.cloudflare.net.', priority: 86 },
];
const FOREIGN_MX = [{ type: 'MX', name: 'example.com', content: 'mx.mail.example.net', priority: 10 }];

function stubClient({ settings = { enabled: false, status: 'unconfigured', name: 'example.com' }, mx = [] } = {}) {
  const calls = [];
  return {
    calls,
    async fetchCloudflare(path, method = 'GET', body = null) {
      calls.push({ path, method, body });
      if (path === '/zones/z1/email/routing' && method === 'GET') {
        return settings;
      }
      if (path === '/zones/z1/email/routing/dns' && method === 'POST') {
        settings = { ...settings, enabled: true, status: 'ready' };
        return [];
      }
      throw new Error(`unexpected ${method} ${path}`);
    },
    async fetchAllCloudflare(path) {
      calls.push({ path, method: 'GET' });
      assert.equal(path, '/zones/z1/dns_records?type=MX');
      return mx;
    },
  };
}

test('onboarding: Cloudflare MX hosts are recognised, others are foreign', () => {
  assert.equal(isCloudflareMxHost('route3.mx.cloudflare.net'), true);
  assert.equal(isCloudflareMxHost('ROUTE1.MX.CLOUDFLARE.NET.'), true);
  assert.equal(isCloudflareMxHost('route1.mx.cloudflare.net.evil.example'), false);
  assert.deepEqual(findForeignMxRecords([...CF_MX, ...FOREIGN_MX, { type: 'TXT', content: 'x' }], 'example.com'), [
    { name: 'example.com', content: 'mx.mail.example.net', priority: 10 },
  ]);
  assert.deepEqual(findForeignMxRecords(null, 'example.com'), []);
});

test('onboarding: the MX records of a subdomain do not count', () => {
  const sending = { type: 'MX', name: 'send.example.com', content: 'feedback-smtp.example.net', priority: 10 };
  assert.deepEqual(findForeignMxRecords([sending], 'example.com'), []);
  assert.equal(findForeignMxRecords([sending, { ...FOREIGN_MX[0], name: 'Example.com.' }], 'example.com').length, 1);
});

test('onboarding: settings are normalised', () => {
  assert.deepEqual(normalizeRoutingSettings({ enabled: true, status: 'ready', name: 'example.com', tag: 'x' }), {
    enabled: true,
    status: 'ready',
    name: 'example.com',
  });
  assert.deepEqual(normalizeRoutingSettings(null), { enabled: false, status: 'unknown', name: null });
});

test('onboarding: inspect reports whether the zone can be enabled', async () => {
  const free = createEmailRoutingOnboarding({ cf: stubClient({ mx: CF_MX }), zoneId: 'z1', domain: 'example.com' });
  assert.deepEqual(await free.inspect(), {
    enabled: false, status: 'unconfigured', name: 'example.com', foreignMx: [], canEnable: true,
  });
  const taken = createEmailRoutingOnboarding({ cf: stubClient({ mx: FOREIGN_MX }), zoneId: 'z1', domain: 'example.com' });
  const report = await taken.inspect();
  assert.equal(report.canEnable, false);
  assert.equal(report.foreignMx.length, 1);
});

test('onboarding: enable refuses over another provider until its MX records are gone', async () => {
  const mx = [...FOREIGN_MX];
  const cf = stubClient({ mx });
  const onboarding = createEmailRoutingOnboarding({ cf, zoneId: 'z1', domain: 'example.com' });
  await assert.rejects(onboarding.enable(), (err) => (
    err instanceof PanelRequestError
    && err.code === 'routing.foreign_mx'
    && err.status === 409
    && err.params.hosts === 'mx.mail.example.net'
  ));
  assert.ok(!cf.calls.some((call) => call.method === 'POST'), 'nothing was enabled');

  mx.length = 0;
  const enabled = await onboarding.enable();
  assert.equal(enabled.enabled, true);
  assert.ok(cf.calls.some((call) => call.method === 'POST' && call.path === '/zones/z1/email/routing/dns'));
});

test('onboarding: refuses a zone id that would change the request path', () => {
  for (const bad of ['../accounts', 'z1?x=1', 'a/b', '']) {
    assert.throws(() => createEmailRoutingOnboarding({ cf: stubClient({ mx: CF_MX }), zoneId: bad, domain: 'example.com' }));
  }
});
