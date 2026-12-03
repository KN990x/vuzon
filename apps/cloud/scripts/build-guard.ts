// Build guard: no secrets file may end up in what `wrangler deploy` uploads.
//
// `vite build` (@cloudflare/vite-plugin) copies `.dev.vars` to `dist/vuzon_cloud/` so that `vite
// preview` has the local secrets. `wrangler deploy` does not upload it (only the Worker module and
// the assets in `dist/client`, and `.assetsignore` excludes `.dev.vars`; checked on 2026-12-02 with
// `--dry-run`), but this guard does not take that for granted:
//   - fails if the assets (`dist/client`) contain a `.dev.vars*` or `.env*` file;
//   - fails if `.assetsignore` stops excluding `.dev.vars`;
//   - with `--strip` (used by `scripts/deploy.ts` before deploying), deletes the `.dev.vars*` files in `dist/`.
// It never reads the contents of any secrets file: it only looks at names.
//
// Usage: node scripts/build-guard.ts [--strip]
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

const DIST = 'dist'
const ASSETS = path.join(DIST, 'client')
const SECRET_FILE = /^\.(dev\.vars|env)(\..*)?$/

const fail = (message: string): never => {
  console.error(`[build-guard] ✗ ${message}`)
  process.exit(1)
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

if (!existsSync(ASSETS)) fail(`${ASSETS} does not exist: build first (vite build).`)

const leaked = walk(ASSETS).filter((file) => SECRET_FILE.test(path.basename(file)))
if (leaked.length) fail(`secrets files among the assets to upload: ${leaked.join(', ')}`)

const ignoreFile = path.join(ASSETS, '.assetsignore')
const ignored = existsSync(ignoreFile) ? readFileSync(ignoreFile, 'utf8').split('\n').map((line) => line.trim()) : []
if (!ignored.includes('.dev.vars')) fail(`${ignoreFile} no longer excludes .dev.vars: check @cloudflare/vite-plugin.`)

if (process.argv.includes('--strip')) {
  const copies = walk(DIST).filter((file) => SECRET_FILE.test(path.basename(file)))
  for (const file of copies) rmSync(file, { force: true })
  console.log(`[build-guard] ✓ no secrets in the assets; ${copies.length} .dev.vars copy(ies) removed from ${DIST}/.`)
} else {
  console.log('[build-guard] ✓ no secrets in the assets.')
}
