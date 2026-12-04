import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findRepoRoot, serverPackageDir } from '../../config/repo-root.js';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vuzon-root-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('findRepoRoot: in the checkout, the workspace root that lists the server package', () => {
  const root = findRepoRoot();
  assert.ok(root, 'no pnpm-workspace.yaml above the server package');
  const relative = path.relative(root, serverPackageDir).split(path.sep).join('/');
  const workspace = fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
  const globs = [...workspace.matchAll(/^\s+-\s+(\S+)\s*$/gm)].map((match) => match[1]);
  assert.ok(
    globs.some((glob) => glob === relative || (glob.endsWith('/*') && glob.slice(0, -2) === path.posix.dirname(relative))),
    `pnpm-workspace.yaml does not include ${relative}`,
  );
  assert.equal(JSON.parse(fs.readFileSync(path.join(serverPackageDir, 'package.json'), 'utf8')).name, '@vuzon/server');
});

test('findRepoRoot: a workspace file inside the package itself does not count (the Docker bundle)', (t) => {
  const bundle = path.join(tempDir(t), 'app');
  fs.mkdirSync(bundle);
  fs.writeFileSync(path.join(bundle, 'pnpm-workspace.yaml'), 'packages: []\n');
  assert.equal(findRepoRoot(bundle), null);
});

test('findRepoRoot: the nearest ancestor with the marker, however deep the package sits', (t) => {
  const root = tempDir(t);
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
  const nested = path.join(root, 'apps', 'selfhost-server');
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(findRepoRoot(nested), root);
});
