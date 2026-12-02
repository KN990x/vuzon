import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSameOriginAllowed } from '../src/http/same-origin.js';

test('same-origin: safe methods always pass', () => {
  assert.equal(isSameOriginAllowed({ method: 'GET', fetchSite: 'cross-site', origin: 'https://evil.example.com', host: 'panel.example.com' }), true);
});

test('same-origin: mutations', () => {
  const host = 'panel.example.com';
  assert.equal(isSameOriginAllowed({ method: 'POST', fetchSite: 'same-origin', host }), true);
  assert.equal(isSameOriginAllowed({ method: 'POST', fetchSite: 'none', host }), true);
  assert.equal(isSameOriginAllowed({ method: 'POST', host }), true, 'scriptable clients pass');
  assert.equal(isSameOriginAllowed({ method: 'DELETE', fetchSite: 'same-site', origin: 'https://other.example.com', host }), false);
  assert.equal(isSameOriginAllowed({ method: 'PUT', fetchSite: 'cross-site', origin: 'https://panel.example.com', host }), true);
  assert.equal(isSameOriginAllowed({ method: 'PUT', origin: 'not a url', host }), false);
  assert.equal(isSameOriginAllowed({ method: 'POST', fetchSite: 'cross-site', host }), false);
});
