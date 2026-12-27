import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const architectureDir = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.join(architectureDir, '..', '..'); // apps/selfhost-server (@vuzon/server)
const repoRoot = path.join(serverDir, '..', '..'); // workspace root

test('tree: the server entrypoint and bootstrap exist', () => {
  assert.ok(fs.existsSync(path.join(serverDir, 'server.js')));
  assert.ok(fs.existsSync(path.join(serverDir, 'bootstrap', 'create-app.js')));
  assert.ok(fs.existsSync(path.join(serverDir, 'bootstrap', 'start-server.js')));
});

test('tree: no re-export shims over @vuzon/core in the server', () => {
  // The Email Routing logic moved to core; the server imports `@vuzon/core/...` directly. A
  // file that only re-exports core is a second path to the same code, and the tests used to
  // reach core through them instead of living next to it (packages/core/test).
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'tests') return [];
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.name.endsWith('.js') ? [full] : [];
  });
  const shims = walk(serverDir).filter((file) => {
    const code = fs.readFileSync(file, 'utf8').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').trim();
    return code !== '' && code.split('\n').every((line) => /^export (\*|\{[^}]*\}) from '@vuzon\/core/.test(line.trim()) || !line.trim());
  });
  assert.deepEqual(shims.map((file) => path.relative(serverDir, file)), []);
});

test('tree: everything deployable lives in apps/, the shared packages in packages/', () => {
  assert.ok(fs.existsSync(path.join(repoRoot, 'apps', 'selfhost-web', 'package.json')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'apps', 'selfhost-web', 'vite.config.ts')));
  assert.equal(path.relative(repoRoot, serverDir).split(path.sep).join('/'), 'apps/selfhost-server');
  // The self-hosted panel lived in src/ until it moved next to the hosted app and the website.
  assert.equal(fs.existsSync(path.join(repoRoot, 'src')), false);
});

test('package: native pnpm workspace (single lockfile + packageManager, no package-lock)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.match(pkg.packageManager ?? '', /^pnpm@/);
  assert.ok(fs.existsSync(path.join(repoRoot, 'pnpm-lock.yaml')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'pnpm-workspace.yaml')));
  assert.equal(fs.existsSync(path.join(repoRoot, 'package-lock.json')), false);
  assert.equal(fs.existsSync(path.join(repoRoot, 'yarn.lock')), false);
  // Unified-workspace invariant: the frontend no longer has its own lockfile.
  assert.equal(fs.existsSync(path.join(repoRoot, 'apps', 'selfhost-web', 'pnpm-lock.yaml')), false);
});

function readJsonFile(...segments) {
  return JSON.parse(fs.readFileSync(path.join(...segments), 'utf8'));
}

/** Every manifest a release bumps together (`scripts/release-prep.mjs`). */
const MANIFESTS = [
  ['package.json'],
  ['apps', 'selfhost-server', 'package.json'],
  ['apps', 'selfhost-web', 'package.json'],
  ['packages', 'core', 'package.json'],
  ['packages', 'panel', 'package.json'],
];

test('package: the version does not drift between the root and the workspace packages', () => {
  const root = readJsonFile(repoRoot, 'package.json');
  for (const segments of MANIFESTS) {
    assert.equal(
      readJsonFile(repoRoot, ...segments).version,
      root.version,
      `${segments.join('/')} must be at ${root.version}`,
    );
  }
});

test('package: release-prep bumps exactly the manifests the version test checks', () => {
  const script = fs.readFileSync(path.join(repoRoot, 'scripts', 'release-prep.mjs'), 'utf8');
  const listed = script.match(/const MANIFESTS = \[([^\]]*)\]/)?.[1] ?? '';
  const bumped = [...listed.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
  assert.deepEqual(bumped, MANIFESTS.map((segments) => segments.join('/')).sort());
});

test('package: no manifest defines a "deploy" script', () => {
  // `pnpm --filter @vuzon/server deploy` in the Dockerfile is pnpm's built-in deploy command, but a
  // script named "deploy" in the workspace shadows it and the image build fails.
  for (const segments of [...MANIFESTS, ['apps', 'cloud', 'package.json'], ['apps', 'site', 'package.json']]) {
    assert.equal(readJsonFile(repoRoot, ...segments).scripts?.deploy, undefined, `${segments.join('/')} scripts.deploy`);
  }
});

test('deploy: only the app\'s Wrangler config can reach a domain', () => {
  // The website is served by the app's Worker. Its own Wrangler config is for the local preview,
  // so it must not name a route: deployed by mistake, it would take vuzon.cc away from the app's
  // Worker.
  const readJsonc = (...segments) => {
    const text = fs.readFileSync(path.join(repoRoot, ...segments), 'utf8');
    return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (_match, string) => string ?? ''));
  };
  const config = readJsonc('apps', 'site', 'wrangler.jsonc');
  const app = readJsonc('apps', 'cloud', 'wrangler.jsonc');
  assert.equal(config.routes, undefined, 'apps/site/wrangler.jsonc routes');
  assert.equal(config.route, undefined, 'apps/site/wrangler.jsonc route');
  assert.equal(config.workers_dev, false, 'apps/site/wrangler.jsonc workers_dev');
  assert.equal(config.preview_urls, false, 'apps/site/wrangler.jsonc preview_urls');
  // The production Worker is named `vuzon` (it was `vuzon-cloud` until 2026-12-04): deploying under
  // any other name would create a second Worker without the domains, secrets or Durable Object.
  assert.equal(app.name, 'vuzon', 'apps/cloud/wrangler.jsonc name: the production Worker');
  assert.notEqual(config.name, app.name, 'apps/site/wrangler.jsonc must not deploy over the app');
});

test('deploy: without a Cloudflare account it stops before touching anything', (t) => {
  // Runs the real script in an empty repository: no remote, no `gh`, no Wrangler. If the account
  // check were missing or came later, it would die in `git fetch` with another message.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vuzon-deploy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Without the GIT_* variables a hook sets, which would point at the real repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', CLOUDFLARE_ACCOUNT_ID: 'f'.repeat(32) });
  execFileSync('git', ['init', '--quiet', dir], { env });
  const deploy = () => spawnSync(process.execPath, [path.join(repoRoot, 'apps', 'cloud', 'scripts', 'deploy.ts')], { cwd: dir, env, encoding: 'utf8' });

  // An inherited CLOUDFLARE_ACCOUNT_ID does not count: only this clone's git config does.
  const missing = deploy();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no Cloudflare account set for this clone: nothing was touched/);

  execFileSync('git', ['config', '--local', 'vuzon.cloudflareAccountId', 'not-an-id'], { cwd: dir, env });
  const malformed = deploy();
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /is not a Cloudflare account id: nothing was touched/);
  assert.equal(fs.existsSync(path.join(dir, '.git', 'deploy')), false);
});

test('deploy: the script only calls Wrangler with the account pinned', () => {
  const script = fs.readFileSync(path.join(repoRoot, 'apps', 'cloud', 'scripts', 'deploy.ts'), 'utf8');
  const calls = script.split('\n').filter((line) => line.includes("'wrangler'"));
  assert.equal(calls.length, 2, 'only readWrangler and stepWrangler may run Wrangler');
  for (const line of calls) assert.match(line, /wranglerEnv\)/);
});

test('package: the Node engine constraint does not drift between the manifests', () => {
  const root = readJsonFile(repoRoot, 'package.json');

  // The server manifest is the one that matters most: `pnpm --filter @vuzon/server deploy`
  // copies it into /prod as the ENTIRE manifest of the runtime bundle. Declared only at the
  // root, the constraint was checked at install time in this workspace and then vanished —
  // a derived image on node:20 crashed at runtime instead of refusing to install.
  // The apps carry no version (release-prep leaves them alone) but run on the same Node.
  for (const segments of [...MANIFESTS, ['apps', 'cloud', 'package.json'], ['apps', 'site', 'package.json']]) {
    assert.equal(
      readJsonFile(repoRoot, ...segments).engines?.node,
      root.engines?.node,
      `${segments.join('/')} engines.node`,
    );
  }
  assert.match(String(root.engines?.node), /^>=\d+$/);
});

test('package: .nvmrc pins the same Node major as engines.node', () => {
  const root = readJsonFile(repoRoot, 'package.json');
  const nvmrc = fs.readFileSync(path.join(repoRoot, '.nvmrc'), 'utf8').trim();
  const enginesMajor = String(root.engines?.node).match(/^>=(\d+)$/)?.[1];
  assert.equal(
    nvmrc,
    enginesMajor,
    `.nvmrc (${nvmrc}) must match the major in engines.node (${root.engines?.node})`,
  );
});

test('tree: no leftovers from the workspace migration', () => {
  // The HTTP contract lives in tests/integration/server/app.test.js, not in a separate .md.
  assert.equal(fs.existsSync(path.join(repoRoot, 'API_CONTRACT.md')), false);
  // create-vite README boilerplate: deleted once everything was documented in CONTRIBUTING.md.
  assert.equal(fs.existsSync(path.join(repoRoot, 'apps', 'selfhost-web', 'README.md')), false);
  // A root-level `public/` got confused with VUZON_PUBLIC_DIR; images live in docs/.
  assert.equal(fs.existsSync(path.join(repoRoot, 'public')), false);
  assert.ok(fs.existsSync(path.join(repoRoot, 'docs', 'assets', 'logo.svg')));
});

// The canonical favicon ships in @vuzon/panel (`@vuzon/panel/favicon.svg`), so every host of
// the panel serves the same mark: the self-hosted SPA, the hosted app and the website each keep
// a copy in their public folder.
const panelFaviconPath = path.join(repoRoot, 'packages', 'panel', 'src', 'favicon.svg');
const BRAND_HOSTS = [['apps', 'selfhost-web', 'public'], ['apps', 'cloud', 'public'], ['apps', 'site', 'public']];

test('brand: every host serves the panel package\'s favicon, byte for byte', () => {
  for (const host of BRAND_HOSTS) {
    const served = fs.readFileSync(path.join(repoRoot, ...host, 'favicon.svg'), 'utf8');
    assert.equal(
      served,
      fs.readFileSync(panelFaviconPath, 'utf8'),
      `${host.join('/')}/favicon.svg drifted from packages/panel/src/favicon.svg: copy the package one over it.`,
    );
  }
});

// The PNG app icons are rasterised from that favicon (packages/panel/scripts/icons.mjs) and
// ship next to it; the hosts serve copies (the self-hosted SPA needs all of them for its manifest).
const PANEL_ICONS = ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];

test('brand: the app icons every host serves are the panel package\'s, byte for byte', () => {
  for (const icon of PANEL_ICONS) {
    const canonical = fs.readFileSync(path.join(repoRoot, 'packages', 'panel', 'src', icon));
    for (const host of BRAND_HOSTS) {
      const file = path.join(repoRoot, ...host, icon);
      if (!fs.existsSync(file)) {
        assert.notEqual(host[1], 'selfhost-web', `apps/selfhost-web/public/${icon} is missing`);
        continue;
      }
      assert.ok(
        fs.readFileSync(file).equals(canonical),
        `${host.join('/')}/${icon} drifted from packages/panel/src/${icon}: copy the package one over it.`,
      );
    }
  }
});

test('brand: the web app manifest only lists icons that exist', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'apps', 'selfhost-web', 'public', 'manifest.webmanifest'), 'utf8'),
  );
  assert.equal(manifest.name, 'vuzon');
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'), 'manifest needs a maskable icon');
  for (const icon of manifest.icons) {
    assert.ok(
      fs.existsSync(path.join(repoRoot, 'apps', 'selfhost-web', 'public', icon.src.replace(/^\//, ''))),
      `manifest.webmanifest lists ${icon.src}, which is not in apps/selfhost-web/public/`,
    );
  }
});

test('brand: the favicon uses the panel amber, not another brand palette', () => {
  const favicon = fs.readFileSync(panelFaviconPath, 'utf8');
  // theme.css in @vuzon/panel is the single source of the tokens.
  const theme = fs.readFileSync(path.join(repoRoot, 'packages', 'panel', 'src', 'theme.css'), 'utf8');

  // The favicon's accent must be the same token the UI uses.
  const accent = theme.match(/--color-accent:\s*(#[0-9a-f]{6})/i)?.[1];
  assert.ok(accent, 'could not read --color-accent from packages/panel/src/theme.css');
  assert.ok(
    favicon.toLowerCase().includes(accent.toLowerCase()),
    `favicon.svg should use the theme accent (${accent}).`,
  );

  // Regression: the original favicon was violet/cyan, from another brand.
  for (const foreign of ['#863bff', '#7e14ff', '#47bfff']) {
    assert.equal(
      favicon.toLowerCase().includes(foreign),
      false,
      `favicon.svg contains ${foreign}, which is not part of the vuzon palette.`,
    );
  }
});

test('brand: the three copies of the mailbox cannot diverge', () => {
  // The mark lives in three places and all of them are vector on purpose: that way they
  // can be compared against each other and CI catches any drift. The favicon is canonical.
  const favicon = fs.readFileSync(panelFaviconPath, 'utf8');

  const copies = {
    'docs/assets/logo.svg': path.join(repoRoot, 'docs', 'assets', 'logo.svg'),
    'VuzonMark (primitives.tsx)': path.join(
      repoRoot, 'packages', 'panel', 'src', 'components', 'primitives.tsx',
    ),
  };

  const shapes = [...favicon.matchAll(/\sd="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(shapes.length >= 2, 'expected the mailbox strokes in favicon.svg');

  for (const [label, copyPath] of Object.entries(copies)) {
    const copy = fs.readFileSync(copyPath, 'utf8');
    for (const shape of shapes) {
      assert.ok(
        copy.includes(shape),
        `${label} no longer shares geometry with favicon.svg. `
          + 'Update all three copies so the mark stays a single one.',
      );
    }
  }
});

test('frontend: public/ does not accumulate orphan assets', () => {
  // icons.svg (Bluesky, Discord, X…) was left over from the previous version and nobody
  // referenced it, yet it was copied into dist/ and served.
  const publicDir = path.join(repoRoot, 'apps', 'selfhost-web', 'public');
  // The rest are the favicon, the manifest and the app icons it lists (all checked above).
  assert.deepEqual(
    fs.readdirSync(publicDir).sort(),
    ['favicon.svg', 'manifest.webmanifest', 'splash', ...PANEL_ICONS].sort(),
  );
});

// iOS 26+ blurs the top of an installed web app unless the status bar band is covered and a
// fixed opaque box at the top tells WebKit what colour to fill it with. black-translucent
// uncovers the band (the blur then stays whatever the page does), and the strip must be in
// the HTML so it is there from the first paint. See `.ios-top-edge` in theme.css.
test('brand: every app shell leaves the iOS status bar opaque and carries the top-edge strip', () => {
  for (const shell of [
    ['apps', 'selfhost-web', 'index.html'],
    ['apps', 'cloud', '_app', 'index.html'],
    ['apps', 'cloud', 'public', 'offline.html'],
  ]) {
    const page = fs.readFileSync(path.join(repoRoot, ...shell), 'utf8');
    assert.doesNotMatch(page, /<meta name="apple-mobile-web-app-status-bar-style"/, `${shell.join('/')}: no status-bar-style meta`);
    assert.match(page, /<body>\s*(<!--[\s\S]*?-->\s*)?<div class="ios-top-edge" aria-hidden="true"><\/div>/, `${shell.join('/')}: the strip opens <body>`);
  }
});

// iOS launch screens (packages/panel/scripts/splash.mjs). iOS shows one only when its pixel size
// and its `media` query match the device exactly, and silently falls back to a white screen
// otherwise, so a typo here would only ever show up on a phone.
const SPLASH_HOSTS = [
  { dir: ['apps', 'selfhost-web', 'public', 'splash'], href: '/splash/', html: ['apps', 'selfhost-web', 'index.html'] },
  // Under /_app/ on the hosted app: app.vuzon.cc redirects any path it does not know to the website.
  { dir: ['apps', 'cloud', 'public', '_app', 'splash'], href: '/_app/splash/', html: ['apps', 'cloud', '_app', 'index.html'] },
];

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file) {
  const bytes = fs.readFileSync(file);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('brand: every iOS launch screen is linked, exists and has the size its media query names', () => {
  const [canonical, ...copies] = SPLASH_HOSTS.map(({ dir }) => path.join(repoRoot, ...dir));
  const files = fs.readdirSync(canonical).sort();
  assert.ok(files.length > 0, 'no launch screens: run packages/panel/scripts/splash.mjs');
  for (const copy of copies) {
    assert.deepEqual(fs.readdirSync(copy).sort(), files, `${copy} lists other launch screens`);
    for (const file of files) {
      assert.ok(
        fs.readFileSync(path.join(copy, file)).equals(fs.readFileSync(path.join(canonical, file))),
        `${path.relative(repoRoot, copy)}/${file} drifted: rerun packages/panel/scripts/splash.mjs`,
      );
    }
  }
  for (const { dir, href, html } of SPLASH_HOSTS) {
    const page = fs.readFileSync(path.join(repoRoot, ...html), 'utf8');
    const links = [...page.matchAll(/<link rel="apple-touch-startup-image" href="([^"]+)" media="([^"]+)" \/>/g)]
      .map(([, url, media]) => {
        assert.ok(url.startsWith(href), `${html.join('/')}: ${url} should live under ${href}`);
        return [url, url.slice(href.length), media];
      });
    assert.deepEqual(links.map((link) => link[1]).sort(), files, `${html.join('/')} must link every launch screen once`);
    for (const [, file, media] of links) {
      const query = /^\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\) and \(orientation: portrait\)$/.exec(media);
      assert.ok(query, `${html.join('/')}: unexpected media query for ${file}`);
      const [, width, height, ratio] = query.map(Number);
      assert.deepEqual(pngSize(path.join(repoRoot, ...dir, file)), { width: width * ratio, height: height * ratio }, file);
      assert.equal(file, `${width * ratio}x${height * ratio}.png`);
    }
  }
});

test('frontend: no framer-motion (the Toast animates with CSS)', () => {
  const web = readJsonFile(repoRoot, 'apps', 'selfhost-web', 'package.json');
  const declared = { ...web.dependencies, ...web.devDependencies };
  assert.equal(Object.hasOwn(declared, 'framer-motion'), false);
});

test('frontend: no window.confirm / alert / prompt', () => {
  // The panel uses ConfirmDialog so buttons follow the catalogue, not the browser language.
  // Comments documenting that choice mention the names; strip them before grepping calls.
  const webSrc = path.join(repoRoot, 'apps', 'selfhost-web', 'src');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(webSrc);

  for (const file of files) {
    const code = fs.readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const rel = path.relative(repoRoot, file);
    assert.equal(
      /window\.confirm\s*\(/.test(code),
      false,
      `${rel} calls window.confirm; use ConfirmDialog`,
    );
    assert.equal(/\balert\s*\(/.test(code), false, `${rel} calls alert()`);
    assert.equal(/\bprompt\s*\(/.test(code), false, `${rel} calls prompt()`);
  }
});

test('package: Dockerfile corepack pnpm matches packageManager', () => {
  const pkg = readJsonFile(repoRoot, 'package.json');
  const dockerfile = fs.readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf8');
  const pin = pkg.packageManager;
  assert.match(String(pin), /^pnpm@/);
  assert.ok(
    dockerfile.includes(`corepack prepare ${pin} --activate`),
    `Dockerfile must corepack prepare ${pin} (got a different pin, or none)`,
  );
});
