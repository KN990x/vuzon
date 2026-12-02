import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as core from '../src/index.js';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// A host composes, extends or parses with these schemas using its own copy of zod. Mixing a
// zod 3 host with zod 4 schemas (or the reverse) fails at runtime, not at install time, so
// the peer range, the schemas themselves and CORE_API_VERSION have to move together.
test('zod contract: the peer range is zod 4', () => {
  assert.match(manifest.peerDependencies.zod, /^\^4\./);
});

test('zod contract: every exported schema is a zod 4 schema', () => {
  const schemas = Object.entries(core).filter(([name]) => name.endsWith('Schema'));
  assert.ok(schemas.length > 0, 'no exported schemas found');
  for (const [name, schema] of schemas) {
    assert.ok(schema?._zod?.version?.major === 4, `${name} is not a zod 4 schema`);
  }
});

test('zod contract: CORE_API_VERSION 2.x is the zod 4 surface', () => {
  assert.equal(Number(core.CORE_API_VERSION.split('.')[0]), 2);
});
