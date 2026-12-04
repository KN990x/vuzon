import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// This repository is public. Every tracked path has to fit an explicit allowlist, so a file that
// was never meant to be published (local notes, editor state, build output, credentials) fails
// `check` instead of reaching GitHub. Adding a new top-level file or directory is a deliberate
// change to this list.

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

const ROOT_FILES = new Set([
  '.dockerignore',
  '.env.example',
  '.gitignore',
  '.gitleaks.toml',
  '.nvmrc',
  '.oxlintrc.json',
  'CONTRIBUTING.md',
  'Dockerfile',
  'LICENSE',
  'README.md',
  'SECURITY.md',
  'docker-compose.build.yml',
  'docker-compose.yml',
  'eslint.config.js',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
]);

const ROOT_DIRS = [
  '.github/',
  'apps/cloud/',
  'apps/selfhost-server/',
  'apps/selfhost-web/',
  'apps/site/',
  'docs/assets/',
  'packages/',
  'scripts/',
];

// Never published, wherever they sit in the tree.
const FORBIDDEN_SEGMENTS = new Set([
  '.astro',
  '.claude',
  '.direnv',
  '.idea',
  '.vscode',
  '.wrangler',
  'coverage',
  'dist',
  'dist-e2e',
  'node_modules',
  'playwright-report',
  'test-results',
]);
const FORBIDDEN_BASENAMES = [/^AGENTS\.md$/i, /^CLAUDE\.md$/i, /^\.env(\..+)?$/, /^\.dev\.vars(\..+)?$/, /\.(pem|key|p12|pfx)$/];
const ALLOWED_BASENAMES = new Set(['.env.example', '.dev.vars.example']);

function trackedFiles() {
  try {
    return execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\0')
      .filter(Boolean);
  } catch {
    return null;
  }
}

/** @param {string} file */
export function publicPathProblem(file) {
  const segments = file.split('/');
  const base = segments.at(-1) ?? '';
  if (segments.some((segment) => FORBIDDEN_SEGMENTS.has(segment))) return 'contains a directory that is never published';
  if (!ALLOWED_BASENAMES.has(base) && FORBIDDEN_BASENAMES.some((re) => re.test(base))) return 'is a file that is never published';
  if (segments.length === 1) return ROOT_FILES.has(file) ? null : 'is a root file outside the allowlist';
  return ROOT_DIRS.some((dir) => file.startsWith(dir)) ? null : 'is outside the allowlisted directories';
}

test('public tree: every tracked path is on the allowlist', (t) => {
  const files = trackedFiles();
  if (files === null) {
    t.skip('not a git checkout');
    return;
  }
  assert.ok(files.length > 0, 'git ls-files returned nothing');
  const problems = files.flatMap((file) => {
    const problem = publicPathProblem(file);
    return problem ? [`${file} ${problem}`] : [];
  });
  assert.deepEqual(problems, []);
});

test('public tree: the allowlist rejects what must stay local', () => {
  for (const file of [
    'AGENTS.md',
    'CLAUDE.md',
    'apps/cloud/AGENTS.md',
    '.claude/settings.json',
    'private/INDEX.md',
    'scratch/plan.md',
    'apps/cloud/.dev.vars',
    'apps/cloud/.wrangler/state/d1.sqlite',
    'apps/site/.astro/types.d.ts',
    'apps/site/dist/index.html',
    '.env',
    'apps/selfhost-server/.env.local',
    'apps/other/index.ts',
    'random.txt',
  ]) {
    assert.ok(publicPathProblem(file), `${file} should be rejected`);
  }
  for (const file of ['apps/cloud/.dev.vars.example', '.env.example', 'apps/site/src/pages/index.astro', 'README.md']) {
    assert.equal(publicPathProblem(file), null, `${file} should be allowed`);
  }
});

// Local agent notes and the issue tracker are not part of the project: published files must
// not point at them. This file is skipped: its fixtures name those files on purpose.
const FORBIDDEN_CONTENT = [/AGENTS\.md/, /CLAUDE\.md/, /\bKN-\d+\b/];
const SELF = path.relative(repoRoot, fileURLToPath(import.meta.url)).split(path.sep).join('/');
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|zip|gz)$/i;

test('public tree: no tracked file points at the local notes or the issue tracker', async (t) => {
  const files = trackedFiles();
  if (files === null) {
    t.skip('not a git checkout');
    return;
  }
  const { readFileSync } = await import('node:fs');
  const hits = [];
  for (const file of files) {
    if (BINARY.test(file) || file === 'pnpm-lock.yaml' || file === SELF) continue;
    let text;
    try {
      text = readFileSync(path.join(repoRoot, file), 'utf8');
    } catch {
      continue; // deleted in the working tree but still in the index
    }
    for (const re of FORBIDDEN_CONTENT) {
      const line = text.split('\n').findIndex((l) => re.test(l));
      if (line !== -1) hits.push(`${file}:${line + 1} matches ${re}`);
    }
  }
  assert.deepEqual(hits, []);
});
