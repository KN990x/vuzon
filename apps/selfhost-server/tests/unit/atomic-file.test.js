import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { withDurableTempFile, writeFileAtomically } from '../../platform/storage/atomic-file.js';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vuzon-atomic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('writeFileAtomically: replaces the file, owner-only, with no temporary left behind', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'nested', 'state');
  writeFileAtomically(file, 'one\n');
  writeFileAtomically(file, 'two\n');
  assert.equal(fs.readFileSync(file, 'utf8'), 'two\n');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['state']);
});

test('withDurableTempFile: the temporary is removed even when the commit throws', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'state');
  assert.throws(() => withDurableTempFile(file, 'x', () => {
    throw new Error('commit failed');
  }), /commit failed/);
  assert.deepEqual(fs.readdirSync(dir), []);
});
