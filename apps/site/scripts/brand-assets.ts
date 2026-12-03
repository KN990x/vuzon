/**
 * Renders the site's raster brand assets into public/:
 *   - og.png / og-es.png: the social cards (1200×630), one per language;
 *   - apple-touch-icon.png (180), icon-192.png, icon-512.png: from public/favicon.svg.
 *
 * Run by hand when the copy or the logo changes: `node scripts/brand-assets.ts`.
 * It uses the Playwright + Chromium preinstalled on the dev server (not a dependency of
 * this repo, so Workers Builds never downloads a browser); point NODE_PATH at any
 * node_modules that holds `playwright` if it is not resolvable from here. The PNGs are
 * committed: the build does not render anything.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');

const root = fileURLToPath(new URL('..', import.meta.url));
const pub = (name: string) => `${root}public/${name}`;
// Inlined as data: URLs: a page built with setContent cannot load file:// fonts.
const font = async (pkg: string, file: string) =>
  `data:font/woff2;base64,${(await readFile(`${root}node_modules/@fontsource/${pkg}/files/${file}`)).toString('base64')}`;
const fonts = {
  sg500: await font('space-grotesk', 'space-grotesk-latin-500-normal.woff2'),
  sg700: await font('space-grotesk', 'space-grotesk-latin-700-normal.woff2'),
  jm400: await font('jetbrains-mono', 'jetbrains-mono-latin-400-normal.woff2'),
  jm500: await font('jetbrains-mono', 'jetbrains-mono-latin-500-normal.woff2'),
};

const copy = {
  en: {
    pre: 'Your',
    word: 'mailbox',
    post: 'Your domain.',
    sub: 'Unlimited email aliases on your own domain with Cloudflare Email Routing. Free, nothing to install — your mail never passes through vuzon.',
    chips: ['Free', 'Open source', 'Sign in with Cloudflare'],
  },
  es: {
    pre: 'Tu',
    word: 'buzón',
    post: 'Tu dominio.',
    sub: 'Alias de correo ilimitados en tu dominio con Cloudflare Email Routing. Gratis y sin instalar nada: tu correo nunca pasa por vuzon.',
    chips: ['Gratis', 'Código abierto', 'Entra con Cloudflare'],
  },
} as const;

const favicon = await readFile(pub('favicon.svg'), 'utf8');
const mark = favicon.replace(/<!--[\s\S]*?-->/g, '');

function ogHtml(lang: keyof typeof copy): string {
  const t = copy[lang];
  return `<!doctype html><html lang="${lang}"><head><style>
  @font-face { font-family: SG; font-weight: 500; src: url(${fonts.sg500}); }
  @font-face { font-family: SG; font-weight: 700; src: url(${fonts.sg700}); }
  @font-face { font-family: JM; font-weight: 400; src: url(${fonts.jm400}); }
  @font-face { font-family: JM; font-weight: 500; src: url(${fonts.jm500}); }
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; background: #0a0a0a; color: #f4efe6; font-family: SG; overflow: hidden;
    background-image: radial-gradient(900px 520px at 88% 8%, rgba(255,138,30,.16), transparent 60%),
      radial-gradient(700px 420px at 0% 100%, rgba(255,138,30,.08), transparent 60%); }
  .card { position: absolute; inset: 36px; border-radius: 36px; padding: 56px 64px; display: flex; flex-direction: column;
    background: rgba(255,138,30,.03); box-shadow: inset 0 0 0 1px rgba(255,180,110,.22), 0 24px 70px rgba(0,0,0,.45); }
  .brand { display: flex; align-items: center; gap: 16px; font-size: 34px; font-weight: 700; letter-spacing: -.045em; }
  .brand svg { width: 52px; height: 52px; }
  .url { margin-left: auto; font-family: JM; font-size: 22px; color: rgba(244,239,230,.6); }
  h1 { margin-top: 40px; font-size: 92px; line-height: 1.02; font-weight: 700; letter-spacing: -.05em; }
  .hl { font-family: JM; font-weight: 500; color: #ff8a1e; background: rgba(255,138,30,.15); padding: 0 18px 6px; border-radius: 16px; }
  p { margin-top: 30px; max-width: 900px; font-size: 27px; line-height: 1.45; color: rgba(244,239,230,.72); font-weight: 500; }
  .chips { margin-top: auto; padding-top: 24px; display: flex; gap: 14px; }
  .chip { font-family: JM; font-size: 19px; padding: 10px 20px; border-radius: 999px; color: #ff8a1e;
    background: rgba(255,138,30,.1); box-shadow: inset 0 0 0 1px rgba(255,138,30,.3); }
  </style></head><body><div class="card">
    <div class="brand">${mark}<span>vuzon</span><span class="url">vuzon.cc</span></div>
    <h1>${t.pre} <span class="hl">${t.word}</span>.<br>${t.post}</h1>
    <p>${t.sub}</p>
    <div class="chips">${t.chips.map((c) => `<span class="chip">${c}</span>`).join('')}</div>
  </div></body></html>`;
}

function iconHtml(size: number, opaque: boolean): string {
  // Opaque icons (iOS fills transparency with black, Android masks): the round mark on
  // the brand ink with a small margin.
  const inner = opaque ? Math.round(size * 0.84) : size;
  return `<!doctype html><html><head><style>
  * { margin: 0; } body { width: ${size}px; height: ${size}px; display: grid; place-items: center;
    background: ${opaque ? '#0a0a0a' : 'transparent'}; }
  svg { width: ${inner}px; height: ${inner}px; display: block; }
  </style></head><body>${mark}</body></html>`;
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  for (const lang of ['en', 'es'] as const) {
    await page.setContent(ogHtml(lang), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: pub(lang === 'en' ? 'og.png' : 'og-es.png') });
  }
  for (const [name, size, opaque] of [
    ['apple-touch-icon.png', 180, true],
    ['icon-192.png', 192, false],
    ['icon-512.png', 512, false],
  ] as const) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(iconHtml(size, opaque), { waitUntil: 'load' });
    await page.screenshot({ path: pub(name), omitBackground: !opaque });
  }
} finally {
  await browser.close();
}
console.log('brand assets written to public/');
