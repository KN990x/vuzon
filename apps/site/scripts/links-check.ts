/**
 * Link check for the built website (`dist/`), run by `pnpm run check:all` after `astro build`.
 *
 * It fails when:
 * - an `href`/`src` is relative (not absolute, not `/…`, not `#…`): it would resolve against the
 *   page's own path and 404 (the 2026-12-03 import left `None/docs/…` links that did exactly that);
 * - an internal `/…` link points to no built file and to no `_redirects` source;
 * - a `#fragment` (same page or `/page/#fragment`) names no `id` on the target page;
 * - a docs page exists in one locale and not in the other, or is missing from the sidebar (`docsNavSections`).
 *
 * Usage: node scripts/links-check.ts
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flatDocs } from '../src/lib/docsNav.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const problems: string[] = [];

if (!existsSync(join(dist, 'index.html'))) {
  console.error('links-check: dist/ has no build; run `pnpm run build` first');
  process.exit(1);
}

function htmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return htmlFiles(path);
    return name.endsWith('.html') ? [path] : [];
  });
}

/** `dist/docs/security/index.html` → `/docs/security/`; `dist/404.html` → `/404.html`. */
function urlOf(file: string): string {
  const rel = relative(dist, file).split(sep).join('/');
  return rel.endsWith('index.html') ? `/${rel.slice(0, -'index.html'.length)}` : `/${rel}`;
}

// One pass: chained replacements decode their own output (`&amp;quot;` or `&#38;amp;`, a
// literal entity in the page, came out as `"` or `&`).
const ENTITIES: Record<string, string> = { '&quot;': '"', '&#39;': "'", '&#38;': '&', '&amp;': '&' };
const decode = (value: string) => value.replace(/&(?:quot|#39|#38|amp);/g, (entity) => ENTITIES[entity] ?? entity);

const pages = new Map<string, string>();
for (const file of htmlFiles(dist)) pages.set(urlOf(file), readFileSync(file, 'utf8'));

const idCache = new Map<string, Set<string>>();
function idsOf(url: string): Set<string> {
  let ids = idCache.get(url);
  if (!ids) {
    ids = new Set([...(pages.get(url) ?? '').matchAll(/\sid="([^"]+)"/g)].map((m) => decode(m[1]!)));
    idCache.set(url, ids);
  }
  return ids;
}

const redirects = new Set(
  readFileSync(join(dist, '_redirects'), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/)[0]!),
);

/** The built page (`/x/`) a path resolves to, `''` for a non-HTML file, or `null` if nothing serves it. */
function resolvePath(path: string): string | null {
  if (pages.has(path)) return path;
  if (pages.has(`${path}/`)) return `${path}/`;
  const file = join(dist, decodeURIComponent(path));
  if (existsSync(file) && statSync(file).isFile()) return '';
  return null;
}

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

for (const [page, html] of pages) {
  for (const match of html.matchAll(/\s(href|src)="([^"]*)"/g)) {
    const attr = match[1]!;
    const raw = decode(match[2]!);
    if (!raw || EXTERNAL.test(raw)) continue;
    if (raw.startsWith('#')) {
      const id = decodeURIComponent(raw.slice(1));
      if (id && !idsOf(page).has(id)) problems.push(`${page}: ${attr}="${raw}" names no id on the page`);
      continue;
    }
    if (!raw.startsWith('/')) {
      problems.push(`${page}: ${attr}="${raw}" is relative; use an absolute /… path`);
      continue;
    }
    const [pathAndQuery, fragment] = raw.split('#', 2) as [string, string | undefined];
    const path = pathAndQuery.split('?', 1)[0]!;
    const target = resolvePath(path);
    if (target === null) {
      if (!redirects.has(path)) problems.push(`${page}: ${attr}="${raw}" points to nothing in dist/`);
      continue;
    }
    if (fragment && target && !idsOf(target).has(decodeURIComponent(fragment))) {
      problems.push(`${page}: ${attr}="${raw}" names no id on ${target}`);
    }
  }
}

// Docs: same slugs in both locales, and every page in the sidebar.
const slugsOf = (locale: string) =>
  new Set(
    readdirSync(join(root, 'src/content/docs', locale))
      .filter((name) => name.endsWith('.mdx'))
      .map((name) => name.slice(0, -'.mdx'.length)),
  );
const en = slugsOf('en');
const es = slugsOf('es');
const nav = new Set(flatDocs.map((doc) => doc.slug));
for (const slug of en) if (!es.has(slug)) problems.push(`docs: ${slug} exists in en and not in es`);
for (const slug of es) if (!en.has(slug)) problems.push(`docs: ${slug} exists in es and not in en`);
for (const slug of new Set([...en, ...es])) if (!nav.has(slug)) problems.push(`docs: ${slug} is not in src/lib/docsNav.ts`);

if (problems.length) {
  console.error(`links-check: ${problems.length} problem(s)\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`links-check: ${pages.size} pages, every internal link and anchor resolves`);
