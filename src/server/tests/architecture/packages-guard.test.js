import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const architectureDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(architectureDir, '..', '..', '..', '..');
const packagesDir = path.join(repoRoot, 'packages');

/** Every package under packages/, with its parsed manifest. */
function listPackages() {
  return fs.readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()
      && fs.existsSync(path.join(packagesDir, entry.name, 'package.json')))
    .map((entry) => {
      const dir = path.join(packagesDir, entry.name);
      return { dir, manifest: JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) };
    });
}

test('packages: core and panel are both present', () => {
  const names = listPackages().map(({ manifest }) => manifest.name).sort();
  assert.deepEqual(names, ['@vuzon/core', '@vuzon/panel']);
});

/**
 * packages/* are installed from outside this workspace (a git dependency pinned by commit,
 * or a tarball from `pnpm pack`). A `workspace:` range only resolves inside this workspace,
 * so in `dependencies` or `peerDependencies` it breaks every outside install. It is fine in
 * `devDependencies`, which consumers never install.
 */
test('packages: no workspace: ranges in what a consumer installs', () => {
  for (const { manifest } of listPackages()) {
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [name, range] of Object.entries(manifest[field] ?? {})) {
        assert.ok(
          !String(range).startsWith('workspace:'),
          `${manifest.name} ${field}.${name} is "${range}": use a semver range`,
        );
      }
    }
  }
});

/**
 * A sibling in what a consumer installs (even as a peer) has to be fetched from the npm
 * registry by `pnpm deploy --legacy` in the Dockerfile, where it does not exist: the image
 * build fails. Siblings belong in devDependencies (`workspace:*`), for tests only.
 */
test('packages: no package depends on a sibling at runtime', () => {
  const packages = listPackages();
  const siblings = new Set(packages.map(({ manifest }) => manifest.name));
  for (const { manifest } of packages) {
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        assert.ok(!siblings.has(name), `${manifest.name} ${field}.${name}: move it to devDependencies`);
      }
    }
  }
});

function exportTargets(exportsField) {
  if (typeof exportsField === 'string') return [exportsField];
  return Object.values(exportsField ?? {}).flatMap((value) => exportTargets(value));
}

/** An export pointing at a missing file only fails in the consumer's build. */
test('packages: every exports target exists and is published', () => {
  for (const { dir, manifest } of listPackages()) {
    const targets = exportTargets(manifest.exports);
    assert.ok(targets.length > 0, `${manifest.name} declares no exports`);
    for (const target of targets) {
      const pattern = target.replace(/^\.\//, '');
      // Subpath patterns (`./src/x/*.js`): the folder must exist.
      const onDisk = pattern.includes('*') ? path.dirname(pattern) : pattern;
      assert.ok(fs.existsSync(path.join(dir, onDisk)), `${manifest.name}: ${target} does not exist`);
      if (pattern !== 'package.json') {
        assert.ok(
          (manifest.files ?? []).some((entry) => pattern === entry || pattern.startsWith(`${entry}/`)),
          `${manifest.name}: ${target} is not under "files", so it is left out of the package`,
        );
      }
    }
  }
});
