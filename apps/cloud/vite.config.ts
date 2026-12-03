import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

import { headersFile } from './src/shared/headers-file.ts'
import { SITE_HEADER_HOSTS } from './src/shared/routes.ts'

// A single server: Vite serves the SPA and @cloudflare/vite-plugin runs the Worker (Hono, D1,
// Durable Object) inside workerd, for the routes in `assets.run_worker_first` of wrangler.jsonc.
// The SPA's HTML entry is `_app/index.html` and its bundle goes under `/_app/assets/`: the root of
// the assets belongs to the website (apps/site), which the build merges in (`mergeSite`). The
// Worker serves the shell on the SPA's routes (src/worker/hosts.ts).
//
// E2E (`scripts/e2e.ts`): `CLOUDFLARE_ENV=e2e` builds the `env.e2e` environment (the Worker against
// the fake Cloudflare on 127.0.0.1:3102). `vite preview` serves that build with `VUZON_E2E=1` and no
// CLOUDFLARE_ENV (the compiled wrangler.json is already the environment's). In both cases, port 3101
// and separate local state (`.wrangler/e2e-state`), so it does not mix with that of `pnpm dev`.
const e2e = process.env.CLOUDFLARE_ENV === 'e2e' || process.env.VUZON_E2E === '1'

// The @vuzon/panel version being built (the account menu footer: "vuzon · v2.2.0").
const panelVersion = (JSON.parse(readFileSync('node_modules/@vuzon/panel/package.json', 'utf8')) as { version: string }).version

/**
 * Service worker (src/web/pwa/sw.js → dist/client/sw.js), client build only. Its cache is named
 * after a fingerprint of the build: its file names (they carry a hash), sw.js itself and the
 * contents of public/. Every deploy with changes gets a fresh cache, and the new SW's `activate`
 * deletes the old one. public/ counts because the offline page (offline.html, offline.css) is
 * precached and has no hash: without it in the fingerprint, changing only that page left sw.js
 * byte-for-byte identical, the browser saw no new version and the installed app kept the old one.
 * There is no SW in `pnpm dev` (main.tsx only registers it in production).
 */
function serviceWorker(): Plugin {
  return {
    name: 'vuzon-sw',
    apply: 'build',
    applyToEnvironment: (environment) => environment.name === 'client',
    generateBundle(_options, bundle) {
      const source = readFileSync('src/web/pwa/sw.js', 'utf8')
      const hash = createHash('sha256').update(Object.keys(bundle).toSorted().join('\n')).update(source)
      const publicFiles = readdirSync('public', { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
      for (const file of publicFiles.toSorted()) hash.update(`\n${file}\n`).update(readFileSync(`public/${file}`))
      const buildId = hash.digest('hex').slice(0, 12)
      if (!source.includes('__BUILD_ID__')) throw new Error('src/web/pwa/sw.js has no __BUILD_ID__')
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: source.replaceAll('__BUILD_ID__', buildId) })
    },
  }
}

const SITE_DIST = path.resolve(import.meta.dirname, '../site/dist')
/** Files both builds emit; allowed only when byte-identical (the brand files are copies of @vuzon/panel's). */
const SHARED_FILES = new Set(['favicon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'])

function filesUnder(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  )
}

/**
 * Merges the website's build (apps/site/dist, built first) into the client output, so one Static
 * Assets directory serves both hosts. Any file both builds emit fails the build unless it is one
 * of the shared brand files and identical. `_headers` is generated (src/shared/headers-file.ts).
 */
function mergeSite(): Plugin {
  return {
    name: 'vuzon-merge-site',
    apply: 'build',
    applyToEnvironment: (environment) => environment.name === 'client',
    writeBundle(options) {
      const out = options.dir
      if (!out) throw new Error('vuzon-merge-site: no output directory')
      if (!existsSync(path.join(SITE_DIST, 'index.html'))) {
        throw new Error('apps/site/dist is missing: build the website first (pnpm --filter @vuzon/site run build)')
      }
      const own = new Set(filesUnder(out))
      for (const file of filesUnder(SITE_DIST)) {
        if (file === '_headers' || !own.has(file)) continue
        const same = readFileSync(path.join(out, file)).equals(readFileSync(path.join(SITE_DIST, file)))
        if (!SHARED_FILES.has(file) || !same) throw new Error(`vuzon-merge-site: the app and the website both emit ${file}`)
      }
      cpSync(SITE_DIST, out, { recursive: true, filter: (source) => statSync(source).isDirectory() || path.basename(source) !== '_headers' })
      const siteHeaders = readFileSync(path.join(SITE_DIST, '_headers'), 'utf8')
      writeFileSync(path.join(out, '_headers'), headersFile(siteHeaders, [...SITE_HEADER_HOSTS]))
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    serviceWorker(),
    mergeSite(),
    cloudflare({
      persistState: e2e ? { path: '.wrangler/e2e-state' } : true,
      // No inspector: two workerd processes on the default port clash across projects.
      inspectorPort: false,
    }),
  ],
  define: { 'import.meta.env.VUZON_PANEL_VERSION': JSON.stringify(panelVersion) },
  server: { host: '127.0.0.1', port: 3100, strictPort: true },
  preview: { host: '127.0.0.1', port: e2e ? 3101 : 3100, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: '_app/assets',
    rollupOptions: { input: '_app/index.html' },
  },
})
