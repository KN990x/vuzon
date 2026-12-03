// Rasterises the canonical favicon.svg into the PNG icons a web app manifest and iOS need.
//
//   node packages/panel/scripts/icons.mjs
//
// The PNGs are committed (they ship in the package next to favicon.svg), so this only runs
// when the mark changes. It needs Playwright's Chromium, which is not a dependency of this
// repo: it resolves `playwright` or `@playwright/test` from NODE_PATH or the working
// directory, e.g. `NODE_PATH=<some project>/node_modules node packages/panel/scripts/icons.mjs`.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, '..', 'src');
const INK = '#0a0a0a';

/**
 * - `any` icons keep the transparent corners of the disc, like the favicon.
 * - The maskable one sits on the panel background with the mark at 80 %: the launcher may
 *   crop to any shape inside that safe zone (a circle of 80 % diameter).
 * - iOS ignores transparency on home-screen icons (it fills it with black or white
 *   depending on the version), so the apple-touch icon is opaque from the start.
 */
const ICONS = [
  { file: 'icon-192.png', size: 192, scale: 1, background: null },
  { file: 'icon-512.png', size: 512, scale: 1, background: null },
  { file: 'icon-maskable-512.png', size: 512, scale: 0.8, background: INK },
  { file: 'apple-touch-icon.png', size: 180, scale: 0.84, background: INK },
];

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

const svg = await readFile(path.join(srcDir, 'favicon.svg'), 'utf8');
const chromium = await loadChromium();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const icon of ICONS) {
    const mark = Math.round(icon.size * icon.scale);
    const inset = (icon.size - mark) / 2;
    await page.setViewportSize({ width: icon.size, height: icon.size });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:${icon.background ?? 'transparent'}">
      <div style="position:absolute;left:${inset}px;top:${inset}px;width:${mark}px;height:${mark}px">
        ${svg.replace('<svg ', `<svg style="display:block;width:${mark}px;height:${mark}px" `)}
      </div></body></html>`);
    const png = await page.screenshot({ omitBackground: icon.background === null, type: 'png' });
    await writeFile(path.join(srcDir, icon.file), png);
    console.log(`${icon.file} ${icon.size}x${icon.size}`);
  }
} finally {
  await browser.close();
}
