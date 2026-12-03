import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRuleUpdatePayload } from '../src/email-routing/rule-update-payload.js';

test('buildRuleUpdatePayload: basic API alias without source', () => {
  const payload = buildRuleUpdatePayload(
    {
      name: 'a@example.com',
      matchers: [{ type: 'literal', field: 'to', value: 'a@example.com' }],
      actions: [{ type: 'forward', value: ['d@x.com'] }],
      priority: 10,
    },
    false,
  );
  assert.deepEqual(payload, {
    name: 'a@example.com',
    enabled: false,
    matchers: [{ type: 'literal', field: 'to', value: 'a@example.com' }],
    actions: [{ type: 'forward', value: ['d@x.com'] }],
    priority: 10,
  });
});

test('buildRuleUpdatePayload: the requested enabled state wins over the rule current one', () => {
  // Regression: the payload used to be seeded with `enabled` and then overwritten by the
  // copy of the rule, which carries its own `enabled` on every GET. The result was that
  // POST /api/rules/:id/disable sent `enabled: true` and the alias never paused.
  const fromCloudflare = {
    id: 'rule_abc',
    name: 'a@example.com',
    enabled: true,
    matchers: [{ type: 'literal', field: 'to', value: 'a@example.com' }],
    actions: [{ type: 'forward', value: ['d@x.com'] }],
  };

  assert.equal(buildRuleUpdatePayload(fromCloudflare, false).enabled, false);
  assert.equal(buildRuleUpdatePayload({ ...fromCloudflare, enabled: false }, true).enabled, true);
});

test('buildRuleUpdatePayload: preserves source and owner_worker_tag from wrangler rules', () => {
  const payload = buildRuleUpdatePayload(
    {
      name: 'worker-route',
      matchers: [{ type: 'literal', field: 'to', value: 'w@example.com' }],
      actions: [{ type: 'worker', value: ['email-worker'] }],
      source: 'wrangler',
      owner_worker_tag: 'tag_abc123',
    },
    true,
  );
  assert.equal(payload.source, 'wrangler');
  assert.equal(payload.owner_worker_tag, 'tag_abc123');
  assert.equal(payload.enabled, true);
});

test('buildRuleUpdatePayload: strips zone echo fields Cloudflare returns on GET', () => {
  // List responses include a zone object (and sometimes zone_id / zone_name). PUT
  // .../rules/{id} rejects those — same class as id/tag/created_on.
  const payload = buildRuleUpdatePayload(
    {
      id: 'rule_abc',
      name: 'a@example.com',
      matchers: [{ type: 'literal', field: 'to', value: 'a@example.com' }],
      actions: [{ type: 'forward', value: ['d@x.com'] }],
      zone: { id: 'zone_xyz', name: 'example.com' },
      zone_id: 'zone_xyz',
      zone_name: 'example.com',
      source: 'api',
      owner_worker_tag: 'keep-me',
    },
    true,
  );

  assert.equal('zone' in payload, false);
  assert.equal('zone_id' in payload, false);
  assert.equal('zone_name' in payload, false);
  assert.equal(payload.source, 'api');
  assert.equal(payload.owner_worker_tag, 'keep-me');
  assert.equal(payload.enabled, true);
});

test('buildRuleUpdatePayload: preserves unknown passthrough fields on enable/disable', () => {
  const payload = buildRuleUpdatePayload(
    {
      id: 'rule_abc',
      tag: 'tag_xyz',
      created_on: '2024-01-01T00:00:00Z',
      modified_on: '2024-06-01T00:00:00Z',
      name: 'a@example.com',
      matchers: [{ type: 'literal', field: 'to', value: 'a@example.com' }],
      actions: [{ type: 'forward', value: ['d@x.com'] }],
      some_future_field: 'keep-me',
    },
    false,
  );

  assert.equal(payload.some_future_field, 'keep-me');
  assert.equal(payload.enabled, false);
  assert.equal('id' in payload, false);
  assert.equal('tag' in payload, false);
  assert.equal('created_on' in payload, false);
  assert.equal('modified_on' in payload, false);
});

test('buildRuleUpdatePayload: overrides.actions replaces the rule actions', () => {
  const payload = buildRuleUpdatePayload(
    {
      name: 'a@example.com',
      matchers: [{ type: 'literal', field: 'to', value: 'a@example.com' }],
      actions: [{ type: 'forward', value: ['old@x.com'] }],
    },
    true,
    { actions: [{ type: 'forward', value: ['new@x.com'] }] },
  );

  assert.deepEqual(payload.actions, [{ type: 'forward', value: ['new@x.com'] }]);
});

test('buildRuleUpdatePayload: overrides.name renames without touching the action', () => {
  const payload = buildRuleUpdatePayload(
    {
      name: 'w@example.com',
      matchers: [{ type: 'literal', field: 'to', value: 'w@example.com' }],
      actions: [{ type: 'worker', value: ['email-worker'] }],
    },
    true,
    { name: 'Support inbox' },
  );

  assert.equal(payload.name, 'Support inbox');
  assert.deepEqual(payload.actions, [{ type: 'worker', value: ['email-worker'] }]);
});

test('buildRuleUpdatePayload: an omitted override preserves the Worker action verbatim', () => {
  // This is what makes pausing or renaming a Worker rule safe: the panel never writes a
  // `worker` action, it hands back the one Cloudflare gave it.
  const actions = [{ type: 'worker', value: ['email-worker'] }];
  const payload = buildRuleUpdatePayload({ name: 'w@example.com', actions }, false);

  assert.deepEqual(payload.actions, actions);
  assert.equal(payload.enabled, false);
});

test('buildRuleUpdatePayload: unknown and Worker-owned fields survive the round trip', () => {
  // The Worker-preservation invariant is not only about `actions`. Cloudflare returns
  // `owner_worker_tag` on a Worker rule, and `cloudflareRuleSchema` is a `looseObject`
  // precisely so fields this version has never heard of travel back untouched. Dropping
  // them on a plain enable/disable would silently rewrite a rule the panel did not create.
  const rule = {
    name: 'w@example.com',
    matchers: [{ type: 'literal', field: 'to', value: 'w@example.com' }],
    actions: [{ type: 'worker', value: ['email-worker'] }],
    owner_worker_tag: 'tag-abc123',
    priority: 42,
    some_future_cloudflare_field: { nested: true },
  };

  const payload = buildRuleUpdatePayload(rule, false);

  assert.equal(payload.owner_worker_tag, 'tag-abc123');
  assert.equal(payload.priority, 42);
  assert.deepEqual(payload.some_future_cloudflare_field, { nested: true });
  assert.deepEqual(payload.actions, rule.actions);
});

test('buildRuleUpdatePayload: read-only fields Cloudflare rejects on PUT are stripped', () => {
  const payload = buildRuleUpdatePayload(
    {
      id: 'rule1',
      tag: 'tag1',
      created: '2024-01-01',
      modified: '2024-01-02',
      created_on: '2024-01-01',
      modified_on: '2024-01-02',
      zone: 'z',
      zone_id: 'zid',
      zone_name: 'example.com',
      name: 'a@example.com',
      actions: [{ type: 'drop' }],
    },
    true,
  );

  for (const key of [
    'id', 'tag', 'created', 'modified', 'created_on', 'modified_on',
    'zone', 'zone_id', 'zone_name',
  ]) {
    assert.equal(Object.hasOwn(payload, key), false, `${key} must not be sent on PUT`);
  }
  assert.equal(payload.name, 'a@example.com');
});
