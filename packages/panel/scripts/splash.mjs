// Renders the iOS launch screens (`apple-touch-startup-image`) for both hosts.
//
//   NODE_PATH=apps/cloud/node_modules node packages/panel/scripts/splash.mjs
//
// iOS does not build a launch screen from the manifest: without one of these an installed
// app opens on a blank (white) screen until the first paint. Each image must match the
// device's screen in physical pixels exactly, or iOS ignores it, so there is one per screen
// size. Same rendering as icons.mjs (Playwright's Chromium, not a dependency of this repo).
//
// The PNGs are committed in apps/selfhost-web/public/splash/ and apps/cloud/public/_app/splash/ (identical,
// checked by repository-guard), and both index.html list them with a matching `media` query.
// A new iPhone screen size: add it to SCREENS, run this, add the <link> to both index.html.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..', '..');
const HOSTS = [
  path.join(repoRoot, 'apps', 'selfhost-web', 'public', 'splash'),
  // Under /_app/ on the hosted app: app.vuzon.cc sends every path it does not know to the website, and
  // /_app/ is already one of the app's own prefixes.
  path.join(repoRoot, 'apps', 'cloud', 'public', '_app', 'splash'),
];
const INK = '#0a0a0a';

/** Portrait screens in CSS points and their pixel ratio (iPhone SE 2 → iPhone 17 Pro Max). */
export const SCREENS = [
  { width: 375, height: 667, ratio: 2 },
  { width: 414, height: 896, ratio: 2 },
  { width: 375, height: 812, ratio: 3 },
  { width: 414, height: 896, ratio: 3 },
  { width: 390, height: 844, ratio: 3 },
  { width: 428, height: 926, ratio: 3 },
  { width: 393, height: 852, ratio: 3 },
  { width: 430, height: 932, ratio: 3 },
  { width: 402, height: 874, ratio: 3 },
  { width: 420, height: 912, ratio: 3 },
  { width: 440, height: 956, ratio: 3 },
];

/** File name of a screen: its size in physical pixels. */
export const splashFile = ({ width, height, ratio }) => `${width * ratio}x${height * ratio}.png`;

async function loadChromium() {
  const require = createRequire(path.join(process.cwd(), 'noop.js'));
  for (const name of ['playwright', '@playwright/test']) {
    try {
      return require(name).chromium;
    } catch {
      // Try the next one.
    }
  }
  throw new Error('Playwright not found: set NODE_PATH to a node_modules that has it.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const svg = await readFile(path.join(here, '..', 'src', 'favicon.svg'), 'utf8');
  const chromium = await loadChromium();
  const browser = await chromium.launch();
  try {
    for (const dir of HOSTS) await mkdir(dir, { recursive: true });
    for (const screen of SCREENS) {
      // The mark at 96 points, centred: the size of the logo on a native launch screen.
      const page = await browser.newPage({
        viewport: { width: screen.width, height: screen.height },
        deviceScaleFactor: screen.ratio,
      });
      await page.setContent(`<!doctype html><html><body style="margin:0;height:100vh;display:grid;place-items:center;background:${INK}">
        ${svg.replace('<svg ', '<svg style="display:block;width:96px;height:96px" ')}
      </body></html>`);
      const png = await page.screenshot({ type: 'png' });
      await page.close();
      for (const dir of HOSTS) await writeFile(path.join(dir, splashFile(screen)), png);
      console.log(splashFile(screen));
    }
  } finally {
    await browser.close();
  }
}
