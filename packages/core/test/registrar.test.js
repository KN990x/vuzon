import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudflareApiError } from '../src/cloudflare/client.js';
import { PanelRequestError } from '../src/http/panel-request-error.js';
import {
  createRegistrarService,
  failedRegistrationCode,
  mapRegistrarError,
  normalizePrice,
  normalizePricing,
  normalizePurchaseState,
  samePrice,
  unregistrableReasonCode,
} from '../src/registrar/index.js';

const PRICING = { currency: 'USD', registration_cost: '10.11', renewal_cost: '10.11' };

test('registrar: prices are exact decimal strings', () => {
  assert.deepEqual(normalizePrice('10.1', 'USD'), { currency: 'USD', amount: '10.10', minor: 1010 });
  assert.deepEqual(normalizePrice('007', 'USD'), { currency: 'USD', amount: '7.00', minor: 700 });
  assert.deepEqual(normalizePrice('1500', 'JPY'), { currency: 'JPY', amount: '1500', minor: 1500 });
  assert.equal(normalizePrice('10.111', 'USD'), null, 'more precision than the currency');
  assert.equal(normalizePrice('1500.5', 'JPY'), null);
  assert.equal(normalizePrice('-1', 'USD'), null);
  assert.equal(normalizePrice(10.11, 'USD'), null, 'numbers are refused: prices travel as text');
  assert.equal(normalizePrice('10', 'usd'), null);
  assert.equal(normalizePricing({ ...PRICING, renewal_cost: 'n/a' }), null);
  assert.equal(normalizePricing(PRICING).registration.minor, 1011);
  assert.equal(samePrice({ currency: 'USD', amount: '10.1' }, { currency: 'USD', amount: '10.10' }), true);
  assert.equal(samePrice({ currency: 'USD', amount: '10.10' }, { currency: 'EUR', amount: '10.10' }), false);
  assert.equal(samePrice(null, { currency: 'USD', amount: '1' }), false);
});

test('registrar: purchase states map to a closed set, unknown is never success', () => {
  assert.equal(normalizePurchaseState('Completed'), 'succeeded');
  assert.equal(normalizePurchaseState('in-progress'), 'in_progress');
  assert.equal(normalizePurchaseState('FAILED'), 'failed');
  assert.equal(normalizePurchaseState('blocked'), 'in_progress', 'held up by a third party: keep waiting');
  assert.equal(normalizePurchaseState('action_required'), 'action_required');
  assert.equal(normalizePurchaseState('something_new'), 'unknown');
  assert.equal(normalizePurchaseState(undefined), 'unknown');
});

test('registrar: reasons and tiers map to registrar codes', () => {
  assert.equal(unregistrableReasonCode({ registrable: true, tier: 'standard' }), null);
  assert.equal(unregistrableReasonCode({ registrable: true, tier: 'premium' }), 'registrar.premium_unsupported');
  assert.equal(unregistrableReasonCode({ registrable: false, reason: 'domain_unavailable' }), 'registrar.unavailable');
  for (const reason of ['extension_not_supported_via_api', 'extension_not_supported', 'extension_disallows_registration']) {
    assert.equal(unregistrableReasonCode({ registrable: false, reason }), 'registrar.tld_unsupported');
  }
  assert.equal(unregistrableReasonCode({ registrable: false, reason: 'new_reason' }), 'registrar.unavailable');
});

test('registrar: Cloudflare errors map to codes without their text', () => {
  const cfError = (status, message) => new CloudflareApiError(message, {
    status,
    details: { errors: [{ code: 1, message }] },
  });
  const cases = [
    [cfError(403, 'Authentication error'), 'registrar.scope_missing'],
    [cfError(400, 'No default payment method on file'), 'registrar.payment_method_missing'],
    [cfError(402, 'Your card was declined'), 'registrar.payment_failed'],
    [cfError(400, 'Missing default registrant contact'), 'registrar.contact_missing'],
    [cfError(400, 'You must accept the registration agreement'), 'registrar.agreement_required'],
    [cfError(409, 'Registration already in progress'), 'registrar.in_progress'],
    [cfError(400, 'Domain is not available'), 'registrar.unavailable'],
    [cfError(400, 'Domain is already registered'), 'registrar.unavailable'],
  ];
  for (const [err, code] of cases) {
    const mapped = mapRegistrarError(err);
    assert.ok(mapped instanceof PanelRequestError, `${err.message} → ${code}`);
    assert.equal(mapped.code, code);
    assert.ok(!mapped.message.includes(err.message));
  }
  const unknown = cfError(400, 'Something went wrong, contact support');
  assert.equal(mapRegistrarError(unknown), unknown, 'unrecognised stays a Cloudflare error');
  const upstream = cfError(500, 'payment backend down');
  assert.equal(mapRegistrarError(upstream), upstream, '5xx is never read as a payment problem');
});

test('registrar: why an accepted registration failed afterwards', () => {
  assert.equal(failedRegistrationCode({ code: 'payment_failed', message: 'zzz' }), 'registrar.payment_failed');
  assert.equal(failedRegistrationCode({ code: 1, message: 'The domain is already registered' }), 'registrar.unavailable');
  assert.equal(failedRegistrationCode({ message: 'Another registration is in progress' }), 'registrar.failed', 'it is over');
  assert.equal(failedRegistrationCode(null), 'registrar.failed');
});

function registrarStub({ check, registration = { status: 202, result: { state: 'pending' } }, status } = {}) {
  const calls = [];
  return {
    calls,
    async fetchCloudflare(path, method = 'GET', body = null) {
      calls.push({ path, method, body });
      if (path.endsWith('/registrar/domain-check')) {
        return check ?? { domains: body.domains.map((name) => ({ name, registrable: true, tier: 'standard', pricing: PRICING })) };
      }
      if (path.includes('/registrar/domain-search?')) {
        return [{ name: 'shop.example', registrable: true, pricing: PRICING }, { name: 'taken.example', registrable: false, reason: 'domain_unavailable' }];
      }
      if (path.endsWith('/registration-status')) {
        return status ?? { state: 'completed' };
      }
      throw new Error(`unexpected ${method} ${path}`);
    },
    async fetchCloudflareResponse(path, method, body, options) {
      calls.push({ path, method, body, headers: options?.headers });
      return registration;
    },
  };
}

test('registrar: search and check return offers with exact prices', async () => {
  const cf = registrarStub();
  const registrar = createRegistrarService({ cf, accountId: 'acct' });
  const offers = await registrar.search({ q: 'shop', limit: 5 });
  assert.equal(cf.calls[0].path, '/accounts/acct/registrar/domain-search?q=shop&limit=5');
  assert.deepEqual(offers.map((offer) => [offer.name, offer.available, offer.reasonCode]), [
    ['shop.example', true, null],
    ['taken.example', false, 'registrar.unavailable'],
  ]);
  assert.equal(offers[0].pricing.registration.amount, '10.11');

  const [checked] = await registrar.check({ domains: ['Shop.Example.COM'] });
  assert.equal(checked.name, 'shop.example.com');
  await assert.rejects(registrar.check({ domains: [] }), { name: 'ZodError' });
  await assert.rejects(registrar.check({ domains: Array.from({ length: 21 }, (_, i) => `d${i}.example`) }), { name: 'ZodError' });
});

test('registrar: a domain list Cloudflare returns malformed is its error, not the user\'s', async () => {
  const registrar = createRegistrarService({ cf: registrarStub({ check: { domains: [{ name: 1 }] } }), accountId: 'acct' });
  await assert.rejects(registrar.check({ domains: ['shop.example'] }), (err) => err instanceof CloudflareApiError && err.status === 502);
});

test('registrar: register re-checks price, asks for an async answer, reports 201/202', async () => {
  const cf = registrarStub();
  const registrar = createRegistrarService({ cf, accountId: 'acct' });
  const running = await registrar.register({ domain: 'shop.example', expectedPrice: { currency: 'USD', amount: '10.11' } });
  assert.deepEqual(running, { domain: 'shop.example', state: 'in_progress', httpStatus: 202 });
  const post = cf.calls.find((call) => call.method === 'POST' && call.path.endsWith('/registrations'));
  assert.deepEqual(post.body, { domain_name: 'shop.example' });
  assert.deepEqual(post.headers, { Prefer: 'respond-async' });

  const done = createRegistrarService({
    cf: registrarStub({ registration: { status: 201, result: { domain_name: 'shop.example' } } }),
    accountId: 'acct',
  });
  assert.deepEqual(
    await done.register({ domain: 'shop.example', expectedPrice: { currency: 'USD', amount: '10.11' } }),
    { domain: 'shop.example', state: 'succeeded', httpStatus: 201 },
  );
});

test('registrar: register refuses a changed price, premium and unavailable domains before buying', async () => {
  const expectError = async (cf, code) => {
    const registrar = createRegistrarService({ cf, accountId: 'acct' });
    await assert.rejects(
      registrar.register({ domain: 'shop.example', expectedPrice: { currency: 'USD', amount: '9.99' } }),
      (err) => err instanceof PanelRequestError && err.code === code,
    );
    assert.ok(!cf.calls.some((call) => call.path.endsWith('/registrations')), `${code}: nothing was bought`);
  };
  await expectError(registrarStub(), 'registrar.price_changed');
  await expectError(registrarStub({ check: [{ name: 'shop.example', registrable: true, tier: 'premium', pricing: { ...PRICING, registration_cost: '9.99' } }] }), 'registrar.premium_unsupported');
  await expectError(registrarStub({ check: [{ name: 'shop.example', registrable: false, reason: 'extension_not_supported_via_api' }] }), 'registrar.tld_unsupported');
});

test('registrar: registrationStatus normalises the state', async () => {
  const statusOf = (status) => createRegistrarService({ cf: registrarStub({ status }), accountId: 'acct' }).registrationStatus('Shop.Example');
  assert.deepEqual(await statusOf({ state: 'failed' }), { domain: 'shop.example', state: 'failed', errorCode: 'registrar.failed' });
  assert.deepEqual(
    await statusOf({ state: 'failed', error: { code: 'payment_failed', message: 'Card declined' } }),
    { domain: 'shop.example', state: 'failed', errorCode: 'registrar.payment_failed' },
  );
  // An odd `error` does not hide the state.
  assert.deepEqual(await statusOf({ state: 'succeeded', error: 'none' }), { domain: 'shop.example', state: 'succeeded', errorCode: null });
  const registrar = createRegistrarService({ cf: registrarStub(), accountId: 'acct' });
  await assert.rejects(registrar.registrationStatus('../x'), { name: 'ZodError' });
});

test('registrar: refuses an account id that would change the request path', () => {
  for (const bad of ['../zones', 'acct?x=1', 'a/b', '']) {
    assert.throws(() => createRegistrarService({ cf: {}, accountId: bad }));
  }
});
