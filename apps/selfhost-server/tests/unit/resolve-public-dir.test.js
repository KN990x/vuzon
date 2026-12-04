import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { resolvePublicDir } from '../../bootstrap/resolve-public-dir.js';

test('resolvePublicDir: VUZON_PUBLIC_DIR wins', () => {
  const dir = resolvePublicDir({ VUZON_PUBLIC_DIR: '/var/custom/public' });
  assert.equal(dir, path.resolve('/var/custom/public'));
});

test('resolvePublicDir: by default it points at the dist of the SPA package (@vuzon/web)', () => {
  const dir = resolvePublicDir({});
  assert.equal(path.basename(dir), 'dist');
  const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(dir), 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@vuzon/web');
});
