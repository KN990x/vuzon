import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const architectureDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(architectureDir, '..', '..', '..', '..');
const coreSrc = path.join(repoRoot, 'packages', 'core', 'src');

function listSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

/** Comments may talk about processes; only code counts. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const FORBIDDEN = [
  { pattern: /\bfrom\s+['"]node:|\bimport\(\s*['"]node:/, what: 'a node: import' },
  { pattern: /\brequire\s*\(/, what: 'require()' },
  { pattern: /\bprocess\b/, what: 'process' },
  { pattern: /\bBuffer\b/, what: 'Buffer' },
];

/**
 * @vuzon/core runs wherever the panel's API does: Node in the self-hosted image, and runtimes
 * without Node's built-ins elsewhere. Configuration comes in as arguments (`getToken`,
 * `fetch`…), never from the environment, so nothing here may reach for Node APIs.
 * The contract suite and the fake Cloudflare under src/contract count too: they are exported.
 */
test('core: sources use no Node-only API', () => {
  const sources = listSources(coreSrc);
  assert.ok(sources.length > 0);
  for (const file of sources) {
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    for (const { pattern, what } of FORBIDDEN) {
      assert.ok(!pattern.test(code), `${path.relative(repoRoot, file)} uses ${what}`);
    }
  }
});
