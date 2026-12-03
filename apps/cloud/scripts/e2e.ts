// `pnpm test:e2e`: Playwright E2E tests against the app built for `env.e2e`.
//
//   1. Fresh local state in `.wrangler/e2e-state` (separate from `pnpm dev`'s) with the migrations.
//   2. `vite build` of the e2e environment into `dist-e2e/` (does not overwrite `dist/`, the production build).
//   3. Playwright starts the fake Cloudflare (3102) and `vite preview` (3101) and stops them at the end.
//
// The E2E tests do not depend on `.dev.vars`: the e2e environment carries synthetic values (wrangler.jsonc).
//
// Usage: pnpm test:e2e [playwright test arguments]
import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'

const STATE = '.wrangler/e2e-state'
const env = { ...process.env, CLOUDFLARE_ENV: 'e2e' }

// The build leaves `.wrangler/deploy/config.json` pointing at dist-e2e (`vite preview` needs it).
// It is removed at the end, whatever happens: no later wrangler command (dry-run, deploy)
// may use the E2E configuration.
const REDIRECT = '.wrangler/deploy/config.json'

function step(bin: string, args: string[], stepEnv: NodeJS.ProcessEnv = env): void {
  const result = spawnSync(bin, args, { stdio: 'inherit', env: stepEnv })
  if (result.status !== 0) {
    rmSync(REDIRECT, { force: true })
    process.exit(result.status ?? 1)
  }
}

rmSync(STATE, { recursive: true, force: true })
step('pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--env', 'e2e', '--persist-to', STATE])
step('pnpm', ['exec', 'vite', 'build', '--outDir', 'dist-e2e', '--logLevel', 'warn'])
// Without CLOUDFLARE_ENV: `vite preview` (playwright.config.ts) serves the already resolved build.
const { CLOUDFLARE_ENV: _omit, ...previewEnv } = env
step('pnpm', ['exec', 'playwright', 'test', ...process.argv.slice(2)], previewEnv)
rmSync(REDIRECT, { force: true })
