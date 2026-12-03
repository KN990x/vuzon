import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

// A single server: Vite serves the SPA and @cloudflare/vite-plugin runs the Worker (Hono, D1,
// Durable Object) inside workerd, for the routes in `assets.run_worker_first` of wrangler.jsonc.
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

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    serviceWorker(),
    cloudflare({
      persistState: e2e ? { path: '.wrangler/e2e-state' } : true,
      // No inspector: two workerd processes on the default port clash across projects.
      inspectorPort: false,
    }),
  ],
  define: { 'import.meta.env.VUZON_PANEL_VERSION': JSON.stringify(panelVersion) },
  server: { host: '127.0.0.1', port: 3100, strictPort: true },
  preview: { host: '127.0.0.1', port: e2e ? 3101 : 3100, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true },
})
