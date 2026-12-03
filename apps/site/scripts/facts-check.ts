// pnpm --filter @vuzon/site run facts:check — does vuzon.cc still say what the product does?
//
// Compares what the site shows with the source of truth elsewhere in this repository, with no
// network access:
//
// - design tokens of src/styles/global.css = packages/panel/src/theme.css (working tree);
// - the self-hosted edition is described as of its LATEST RELEASE (the newest `v*` tag), read with
//   `git show <tag>:<path>`: the docker-compose.yml snippet byte for byte, PRODUCT_VERSION, the
//   environment variables of .env.example and the API token permissions of the README table;
// - the hosted service (apps/cloud, working tree): the numbers of src/lib/cloudFacts.ts, the
//   Cloudflare permissions (ids, and which are optional) quoted by the docs, /cloud/ and the
//   privacy policy, and the app labels (menus, buttons) the service docs quote (apps/cloud and
//   @vuzon/panel catalogues). The site and the app deploy together, so they must agree now.
//
// Needs the release tags in the checkout (`fetch-depth: 0` in CI). Exit code 1 on any difference.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { composeYaml } from '../src/lib/snippets.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const repoRoot = new URL('../../../', import.meta.url);
const git = (args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });

/** A file of the working tree, relative to the repository root. */
const workTree = (path: string) => readFileSync(new URL(path, repoRoot), 'utf8');

/** The newest self-hosted release tag (`v2.3.0`). */
let tag: string | undefined;
function latestRelease(): string {
  tag ??= git(['describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD']).trim();
  return tag;
}

/** A file as it was in the latest self-hosted release. */
const atRelease = (path: string) => git(['show', `${latestRelease()}:${path}`]);

/** `--name: value;` declarations of a CSS block (comments dropped, whitespace normalised). */
function cssVars(css: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const match of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars.set(match[1], match[2].trim().replace(/\s+/g, ' ').toLowerCase());
  }
  return vars;
}

/** First family of a font stack: `'Space Grotesk', sans-serif` → `space grotesk`. */
const firstFamily = (stack: string) => stack.split(',')[0].trim().replace(/^['"]|['"]$/g, '').toLowerCase();

type Check = { name: string; run: () => string[] | Promise<string[]> };


/** Site token → product token (packages/panel/src/theme.css). Fonts compare the first family. */
const TOKEN_MAP: Record<string, string> = {
  '--accent': '--color-accent',
  '--accent-dark': '--color-accent-dark',
  '--accent-soft': '--color-accent-soft',
  '--bg': '--color-ink',
  '--surface': '--color-surface',
  '--ink': '--color-cream',
  '--green': '--color-positive',
  '--radius': '--radius-card',
  '--radius-panel': '--radius-panel',
  '--font-sans': '--font-sans',
  '--font-mono': '--font-mono',
};

export const productChecks: Check[] = [
  {
    name: 'design tokens = @vuzon/panel theme.css',
    run() {
      const site = cssVars(read('src/styles/global.css'));
      const product = cssVars(workTree('packages/panel/src/theme.css'));
      const problems: string[] = [];
      for (const [mine, theirs] of Object.entries(TOKEN_MAP)) {
        const a = site.get(mine);
        const b = product.get(theirs);
        if (a === undefined || b === undefined) {
          problems.push(`${mine} ↔ ${theirs}: missing on ${a === undefined ? 'the site' : 'the product'}`);
          continue;
        }
        const same = mine.startsWith('--font-') ? firstFamily(a) === firstFamily(b) : a === b;
        if (!same) problems.push(`${mine} is ${a}, the product's ${theirs} is ${b}`);
      }
      const mapped = new Set(Object.values(TOKEN_MAP));
      for (const name of product.keys()) {
        if (!mapped.has(name)) problems.push(`new product token ${name}: map it in scripts/facts-check.ts (TOKEN_MAP)`);
      }
      return problems;
    },
  },
  {
    name: 'docker-compose.yml snippet = latest release',
    run() {
      const product = atRelease('docker-compose.yml').trimEnd();
      return composeYaml.trimEnd() === product
        ? []
        : ['src/lib/snippets.ts composeYaml differs from docker-compose.yml: copy it again'];
    },
  },
  {
    name: 'PRODUCT_VERSION = latest vuzon release',
    run() {
      const declared = read('src/lib/seo.ts').match(/PRODUCT_VERSION\s*=\s*'([^']+)'/)?.[1];
      const released = latestRelease().replace(/^v/, '');
      if (!declared) return ['PRODUCT_VERSION not found in src/lib/seo.ts'];
      return declared === released ? [] : [`PRODUCT_VERSION is ${declared}, the latest release is ${released}`];
    },
  },
  {
    name: 'environment variables = latest release (.env.example, README, CONTRIBUTING)',
    run() {
      const problems: string[] = [];
      const example = atRelease('.env.example');
      // Every variable of the template, set (`NAME=`) or commented out (`# NAME=`).
      const template = new Set([...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
      const productText = example + atRelease('README.md') + atRelease('CONTRIBUTING.md');
      for (const locale of ['en', 'es']) {
        const page = `src/content/docs/${locale}/configuration.mdx`;
        const documented = new Set([...read(page).matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|/gm)].map((m) => m[1]));
        for (const name of template) {
          if (!documented.has(name)) problems.push(`${page}: ${name} is in .env.example but not documented`);
        }
        for (const name of documented) {
          if (!new RegExp(`\\b${name}\\b`).test(productText)) {
            problems.push(`${page}: ${name} is documented but the product no longer mentions it`);
          }
        }
      }
      return problems;
    },
  },
  {
    name: 'self-host API token permissions = latest release README',
    run() {
      // Rows like `| **Zone** → **Email Routing Rules** | **Edit** |` → `zone/email routing rules/edit`.
      const rows = (text: string) =>
        new Set(
          [...text.matchAll(/^\s*\|\s*\*\*(Account|Zone)\*\*\s*→\s*\**([^|*]+?)\**\s*\|\s*\*\*(\w+)\*\*/gm)].map(
            (m) => `${m[1]}/${m[2].trim()}/${m[3]}`.toLowerCase(),
          ),
        );
      // The README repeats the table in English and Spanish; the scope names are the same.
      const product = rows(atRelease('README.md'));
      if (!product.size) return ['no permission table found in the vuzon README: update the parser'];
      const problems: string[] = [];
      for (const locale of ['en', 'es']) {
        const page = `src/content/docs/${locale}/cloudflare.mdx`;
        const site = rows(read(page));
        for (const row of product) if (!site.has(row)) problems.push(`${page}: missing ${row}`);
        for (const row of site) if (!product.has(row)) problems.push(`${page}: ${row} is not in the README`);
      }
      return problems;
    },
  },
];

/** `const NAME = …` of a TypeScript source: a number expression (`7 * 24 * 60`), a string or a list. */
function tsConstants(source: string): Map<string, number | string | string[]> {
  const raw = new Map<string, string>();
  for (const match of source.matchAll(/^(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=\s*([\s\S]*?)(?:\s+as\s+const)?\s*$/gm)) {
    raw.set(match[1], match[2].trim());
  }
  // Lists span lines: `= [` … `] as const`.
  for (const match of source.matchAll(/^(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=\s*\[([\s\S]*?)\](?:\s+as\s+const)?/gm)) {
    raw.set(match[1], `[${match[2]}]`);
  }
  const values = new Map<string, number | string | string[]>();
  const resolve = (token: string): string | undefined => {
    const quoted = token.match(/^'([^']*)'$/)?.[1];
    if (quoted !== undefined) return quoted;
    const value = values.get(token);
    return typeof value === 'string' ? value : undefined;
  };
  for (let pass = 0; pass < 3; pass += 1) {
    for (const [name, expr] of raw) {
      if (/^[\d\s*_]+$/.test(expr)) {
        values.set(name, expr.split('*').reduce((product, part) => product * Number(part.replaceAll('_', '').trim()), 1));
      } else if (expr.startsWith('[')) {
        const items = expr.slice(1, -1).split(',').map((item) => item.trim()).filter(Boolean).map(resolve);
        if (items.every((item) => item !== undefined)) values.set(name, items as string[]);
      } else {
        const value = resolve(expr);
        if (value !== undefined) values.set(name, value);
      }
    }
  }
  return values;
}

/** All the Cloud constants the site depends on, read from apps/cloud. */
function cloudConstants() {
  const files = [
    'src/worker/oauth/config.ts',
    'src/worker/registrar/purchases.ts',
    'src/worker/maintenance.ts',
    'src/worker/auth/sessions.ts',
    'src/worker/api/zones.ts',
    'src/worker/lib/quota.ts',
  ];
  const merged = new Map<string, number | string | string[]>();
  for (const file of files) for (const [name, value] of tsConstants(workTree(`apps/cloud/${file}`))) merged.set(name, value);
  const number = (name: string) => {
    const value = merged.get(name);
    if (typeof value !== 'number') throw new Error(`${name} not found as a number in apps/cloud`);
    return value;
  };
  const list = (name: string) => {
    const value = merged.get(name);
    if (!Array.isArray(value)) throw new Error(`${name} not found as a list in apps/cloud`);
    return value;
  };
  const text = (name: string) => {
    const value = merged.get(name);
    if (typeof value !== 'string') throw new Error(`${name} not found as a string in apps/cloud`);
    return value;
  };
  // Rate limits: the top-level `ratelimits` of wrangler.jsonc (the `e2e` env repeats them with
  // higher numbers, hence the first match only), as requests per minute.
  const wrangler = workTree('apps/cloud/wrangler.jsonc');
  const perMinute = (name: string) => {
    const m = wrangler.match(new RegExp(`"name":\\s*"${name}"[^}]*"limit":\\s*(\\d+),\\s*"period":\\s*(\\d+)`));
    if (!m) throw new Error(`rate limit ${name} not found in apps/cloud/wrangler.jsonc`);
    return (Number(m[1]) * 60) / Number(m[2]);
  };
  return { number, list, text, perMinute };
}

let cloudCache: ReturnType<typeof cloudConstants> | undefined;
const cloud = () => (cloudCache ??= cloudConstants());

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Permission ids as Cloudflare writes them: `zone.read`, `registrar-domains.admin`, `offline_access`. */
const SCOPE_ID = /\b(offline_access|[a-z]+(?:-[a-z]+)*\.(?:read|write|admin))\b/g;
const OPTIONAL = /optional|opcional/i;

/**
 * Checks one file: it names exactly `expected`, and each line that names one says «optional» if and
 * only if that permission is optional.
 */
function scopesIn(path: string, expected: Set<string>, optional: Set<string>): string[] {
  const problems: string[] = [];
  const found = new Set<string>();
  for (const line of read(path).split('\n')) {
    const ids = [...line.matchAll(SCOPE_ID)].map((match) => match[1]);
    for (const id of ids) found.add(id);
    // Only lines about a single permission say whether it is optional (tables, lists).
    if (ids.length === 1 && expected.has(ids[0]) && OPTIONAL.test(line) !== optional.has(ids[0])) {
      problems.push(`${path}: ${ids[0]} should ${optional.has(ids[0]) ? '' : 'not '}be marked optional`);
    }
  }
  for (const id of expected) if (!found.has(id)) problems.push(`${path}: missing ${id}`);
  for (const id of found) if (!expected.has(id)) problems.push(`${path}: ${id} is not asked for by vuzon`);
  return problems;
}

export const cloudChecks: Check[] = [
  {
    name: 'src/lib/cloudFacts.ts = apps/cloud constants',
    async run() {
      const { CLOUD } = await import('../src/lib/cloudFacts.ts');
      const c = cloud();
      const pairs: [keyof typeof CLOUD, number, string][] = [
        ['purchaseLimit', c.number('DAILY_PURCHASE_LIMIT'), 'DAILY_PURCHASE_LIMIT'],
        ['purchaseWindowHours', c.number('DAY_MS') / HOUR, 'DAY_MS'],
        ['quoteRetentionHours', c.number('QUOTE_RETENTION_MS') / HOUR, 'QUOTE_RETENTION_MS'],
        ['auditRetentionDays', c.number('AUDIT_RETENTION_MS') / DAY, 'AUDIT_RETENTION_MS'],
        ['sessionIdleDays', c.number('SESSION_IDLE_MS') / DAY, 'SESSION_IDLE_MS'],
        ['sessionMaxDays', c.number('SESSION_ABSOLUTE_MS') / DAY, 'SESSION_ABSOLUTE_MS'],
        ['signInMinutes', c.number('OAUTH_STATE_TTL_MS') / (60 * 1000), 'OAUTH_STATE_TTL_MS'],
        ['quotaWindowHours', c.number('QUOTA_WINDOW_MS') / HOUR, 'QUOTA_WINDOW_MS'],
        ['maxDomainsPerUser', c.number('MAX_ZONES_PER_USER'), 'MAX_ZONES_PER_USER'],
        ['maxDestinationsPerDay', c.number('MAX_DESTINATIONS_PER_DAY'), 'MAX_DESTINATIONS_PER_DAY'],
        ['requestsPerIpPerMinute', c.perMinute('RL_IP'), 'RL_IP (wrangler.jsonc)'],
        ['requestsPerUserPerMinute', c.perMinute('RL_USER'), 'RL_USER (wrangler.jsonc)'],
      ];
      return pairs
        .filter(([key, value]) => CLOUD[key] !== value)
        .map(([key, value, constant]) => `CLOUD.${key} is ${CLOUD[key]}, apps/cloud's ${constant} means ${value}`);
    },
  },
  {
    name: 'Cloudflare permissions in the docs and /cloud/ = apps/cloud',
    run() {
      const c = cloud();
      const login = c.list('LOGIN_SCOPES');
      const required = new Set(c.list('REQUIRED_SCOPES'));
      const upgrade = c.list('REGISTRAR_UPGRADE_SCOPES');
      const registrar = c.text('REGISTRAR_SCOPE');
      const all = new Set([...login, ...upgrade]);
      // Sign-in: optional if the app works without it. Upgrade: only Registrar is needed to buy.
      const optional = new Set([...login.filter((id) => !required.has(id)), ...upgrade.filter((id) => id !== registrar)]);
      return [
        ...scopesIn('src/content/docs/en/cloud-permissions.mdx', all, optional),
        ...scopesIn('src/content/docs/es/cloud-permissions.mdx', all, optional),
        ...scopesIn('src/components/pages/Cloud.astro', all, optional),
        ...scopesIn('src/content/docs/en/cloud-buy-domain.mdx', new Set(upgrade), optional),
        ...scopesIn('src/content/docs/es/cloud-buy-domain.mdx', new Set(upgrade), optional),
      ];
    },
  },
];

/** `'key': 'value'` pairs of an i18n catalog (apps/cloud's cloud.*.ts, the panel's en.ts / es.ts). */
function catalog(source: string): Map<string, string> {
  return new Map([...source.matchAll(/^\s*'([\w.]+)':\s*'((?:[^'\\]|\\.)*)',?\s*$/gm)].map((m) => [m[1], m[2]]));
}

/**
 * The labels of the app that the service docs quote in bold (menus, buttons). The panel's own keys
 * come from @vuzon/panel; the rest from apps/cloud/src/web/i18n/cloud.<locale>.ts.
 * `{domain}` is written as the example domain of each locale.
 */
const QUOTED_LABELS = {
  panel: ['header.language'],
  cloud: [
    'cloud.signin.button',
    'cloud.onboarding.routing.recheck',
    'cloud.zones.add',
    'cloud.zones.buy',
    'cloud.zones.remove',
    'cloud.menu.help',
    'cloud.menu.guide',
    'cloud.menu.howItWorks',
    'cloud.menu.support',
    'cloud.menu.app',
    'cloud.menu.install',
    'cloud.menu.kofi',
    'cloud.menu.legal',
    'cloud.menu.privacy',
    'cloud.menu.terms',
    'cloud.menu.session',
    'cloud.account.disconnect',
    'cloud.account.signOut',
    'cloud.account.delete',
  ],
};
const EXAMPLE_DOMAIN = { en: 'yourdomain.com', es: 'tudominio.com' } as const;

export const labelChecks: Check[] = [
  {
    name: 'app labels quoted in the service docs = apps/cloud and @vuzon/panel',
    run() {
      const problems: string[] = [];
      for (const locale of ['en', 'es'] as const) {
        const page = `src/content/docs/${locale}/cloud-getting-started.mdx`;
        const text = read(page);
        const sources = {
          panel: catalog(workTree(`packages/panel/src/i18n/${locale}.ts`)),
          cloud: catalog(workTree(`apps/cloud/src/web/i18n/cloud.${locale}.ts`)),
        };
        for (const [source, keys] of Object.entries(QUOTED_LABELS) as [keyof typeof sources, string[]][]) {
          for (const key of keys) {
            const value = sources[source].get(key);
            if (value === undefined) {
              problems.push(`${key} no longer exists in ${source === 'panel' ? '@vuzon/panel' : 'apps/cloud'} (${locale}): update QUOTED_LABELS`);
              continue;
            }
            const label = value.replaceAll('{domain}', EXAMPLE_DOMAIN[locale]);
            if (!text.includes(`**${label}**`)) problems.push(`${page}: does not quote **${label}** (${key})`);
          }
        }
        // The iPhone steps quote the Share button and the home-screen action from the app's dialog.
        const ios = sources.cloud.get('cloud.install.iosMessage') ?? '';
        for (const quoted of text.match(/Safari[^\n]*/)?.[0].matchAll(/\*\*([^*]+)\*\*/g) ?? []) {
          if (!ios.includes(quoted[1])) problems.push(`${page}: «${quoted[1]}» is not in cloud.install.iosMessage`);
        }
      }
      return problems;
    },
  },
];

export async function runChecks(checks: Check[]): Promise<void> {
  let failed = 0;
  for (const check of checks) {
    let problems: string[];
    try {
      problems = await check.run();
    } catch (error) {
      problems = [`could not run: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`];
    }
    if (problems.length) {
      failed += 1;
      console.log(`✗ ${check.name}`);
      for (const problem of problems) console.log(`  - ${problem}`);
    } else {
      console.log(`✓ ${check.name}`);
    }
  }
  if (failed) {
    console.log(`\n${failed} check(s) failed: update the site, or the source of truth if the site is right.`);
    process.exit(1);
  }
}

if (import.meta.main) await runChecks([...productChecks, ...cloudChecks, ...labelChecks]);
