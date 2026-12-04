import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createSetupHostPolicy,
  hostnameFromHostHeader,
  parseAllowedHosts,
} from '../../platform/http/setup-host-guard.js';

/**
 * The setup wizard is the one public route that hands the panel to whoever calls it first,
 * so it must not answer a DNS-rebinding page (a host name its author re-points at the
 * panel's private IP). These cases pin which names count as "local" and which do not.
 */

const policy = (env = {}) => createSetupHostPolicy({ env, warn: () => {} });

test('setup-host-guard: parses the Host header into a bare, lowercased name', () => {
  assert.equal(hostnameFromHostHeader('192.168.1.10:8001'), '192.168.1.10');
  assert.equal(hostnameFromHostHeader('[::1]:8001'), '::1');
  assert.equal(hostnameFromHostHeader('[fd00::2]'), 'fd00::2');
  assert.equal(hostnameFromHostHeader('NAS.Local.'), 'nas.local');
  assert.equal(hostnameFromHostHeader('vuzon.example.com:443'), 'vuzon.example.com');

  for (const bad of [undefined, '', ' ', '::1', '[::1', '[::1]x', '[nas]', 'a b', 'host:port',
    'host:80:80', '.example.com', 'a..b', 'evil.example/x', 'user@host']) {
    assert.equal(hostnameFromHostHeader(bad), '', `expected ${JSON.stringify(bad)} to be rejected`);
  }
});

test('setup-host-guard: IP literals, localhost and single-label names may set the panel up', () => {
  const allowed = policy();
  for (const host of ['127.0.0.1:8001', '192.168.1.10:8001', '10.0.0.5', '[::1]:8001',
    '[fd00::2]:8001', 'localhost:8001', 'LOCALHOST', 'nas:8001', 'homeserver']) {
    assert.equal(allowed(host), true, host);
  }
});

test('setup-host-guard: private-use suffixes may set the panel up', () => {
  const allowed = policy();
  for (const host of ['vuzon.localhost:8001', 'nas.local:8001', 'nas.lan', 'nas.home.arpa',
    'nas.internal', 'nas.tail1234.ts.net']) {
    assert.equal(allowed(host), true, host);
  }
});

test('setup-host-guard: public host names, and look-alikes of the private suffixes, are refused', () => {
  const allowed = policy();
  for (const host of [undefined, '', 'rebind.attacker.example', 'rebind.attacker.example:8001',
    'evil-local.com', 'nas.local.attacker.example', 'lan.attacker.example',
    'ts.net.attacker.example', 'attackerts.net', 'x.internal.evil.example']) {
    assert.equal(allowed(host), false, String(host));
  }
});

test('setup-host-guard: the panel DOMAIN and its subdomains may set it up', () => {
  const allowed = policy({ DOMAIN: ' Example.COM ' });
  assert.equal(allowed('example.com'), true);
  assert.equal(allowed('vuzon.example.com:443'), true);
  assert.equal(allowed('a.b.example.com'), true);
  assert.equal(allowed('notexample.com'), false);
  assert.equal(allowed('example.com.attacker.example'), false);
});

test('setup-host-guard: VUZON_ALLOWED_HOSTS adds exact names, and subdomains with a leading dot', () => {
  const allowed = policy({ VUZON_ALLOWED_HOSTS: 'panel.example.net, .home.example.org ,' });
  assert.equal(allowed('panel.example.net'), true);
  assert.equal(allowed('x.panel.example.net'), false);
  assert.equal(allowed('home.example.org'), true);
  assert.equal(allowed('nas.home.example.org:8001'), true);
  assert.equal(allowed('example.org'), false);
});

test('setup-host-guard: malformed VUZON_ALLOWED_HOSTS entries are reported and ignored', () => {
  const warnings = [];
  const parsed = parseAllowedHosts('ok.example.net, https://bad.example.net, *.wild.example, a b', {
    warn: (message) => warnings.push(message),
  });
  assert.deepEqual([...parsed.exact], ['ok.example.net']);
  assert.deepEqual(parsed.suffixes, []);
  assert.equal(warnings.length, 3);
  assert.ok(warnings.every((message) => message.startsWith('VUZON_ALLOWED_HOSTS:')));
});
