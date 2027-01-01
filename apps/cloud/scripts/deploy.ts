// `pnpm run deploy:worker` (from the repository root): deploys `origin/main` to the production Worker.
// It is the only way to deploy; there is no token in CI.
//
//   0. Refuses unless this clone names the Cloudflare account to deploy to (see ACCOUNT_KEY).
//   1. Refuses unless both workflows (CI and Apps) passed on that exact commit.
//   2. Checks the commit out in a clean worktree (no local secrets, no stale build output) and
//      installs from the lockfile. If that commit has the "View owner details" button on
//      (apps/site/src/lib/owner.ts), refuses unless the Worker already has its secrets.
//   3. Builds and checks the website, then runs the app's `check` (which builds both into one set
//      of assets) and strips any `.dev.vars` copy from the build.
//   4. Records the rollback points: the D1 Time Travel bookmark and the live Worker version.
//   5. Applies the remote D1 migrations (always backward compatible: expand, then contract).
//   6. `wrangler deploy`, then the production smoke test.
//   7. Writes `<git-common-dir>/deploy/last.json` (before the smoke test, with its outcome after)
//      and prints how to roll back.
//
// Usage: pnpm run deploy:worker [--force]   (--force: even if that commit is already the last deploy)
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { missingSecrets } from './owner-secrets.ts'

const PLACEHOLDER_DATABASE_ID = '00000000-0000-0000-0000-000000000000'
const DATABASE = 'vuzon-db'
const REQUIRED_WORKFLOWS = ['CI', 'Apps']
// The Cloudflare account, in this clone's git config: a login can reach several accounts, and
// Wrangler must never have to pick one. It is not in wrangler.jsonc because the repository is public.
const ACCOUNT_KEY = 'vuzon.cloudflareAccountId'

const force = process.argv.includes('--force')
const log = (message: string) => console.log(`[deploy] ${message}`)
const fail = (message: string): never => {
  console.error(`[deploy] ✗ ${message}`)
  process.exit(1)
}

const read = (bin: string, args: string[], cwd?: string, env = process.env): string =>
  execFileSync(bin, args, { encoding: 'utf8', cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const step = (bin: string, args: string[], cwd: string, env = process.env): boolean =>
  spawnSync(bin, args, { cwd, env, stdio: 'inherit' }).status === 0

const root = read('git', ['rev-parse', '--show-toplevel'])
const commonDir = path.resolve(root, read('git', ['rev-parse', '--git-common-dir'], root))
const recordFile = path.join(commonDir, 'deploy', 'last.json')
const worktree = path.join(commonDir, 'deploy', 'worktree')

/** The account to deploy to. Never prints the value it finds. */
function productionAccountId(): string {
  const id = spawnSync('git', ['config', '--get', ACCOUNT_KEY], { cwd: root, encoding: 'utf8' }).stdout.trim()
  if (!/^[0-9a-f]{32}$/.test(id)) {
    fail(
      `${id ? `git config ${ACCOUNT_KEY} is not a Cloudflare account id` : 'no Cloudflare account set for this clone'}: nothing was touched.\n` +
        `    Set it with: git config --local ${ACCOUNT_KEY} <account id>`,
    )
  }
  return id
}

// @change Every Wrangler call against production goes through these two, which pin the account
// (it wins over an inherited CLOUDFLARE_ACCOUNT_ID and over Wrangler's cached choice).
const wranglerEnv = { ...process.env, CLOUDFLARE_ACCOUNT_ID: productionAccountId() }
const readWrangler = (args: string[], cwd: string): string => read('pnpm', ['exec', 'wrangler', ...args], cwd, wranglerEnv)
const stepWrangler = (args: string[], cwd: string): boolean => step('pnpm', ['exec', 'wrangler', ...args], cwd, wranglerEnv)

/** `database_id` of the production D1 (the top-level one in wrangler.jsonc). */
function productionDatabaseId(file: string): string | null {
  // JSONC: drop the `//` comments that are not inside a string.
  const json = readFileSync(file, 'utf8').replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (_match, string?: string) => string ?? '')
  const config = JSON.parse(json) as { d1_databases?: { binding?: string; database_id?: string }[] }
  return config.d1_databases?.find((db) => db.binding === 'DB')?.database_id ?? null
}

type Run = { workflowName: string; status: string; conclusion: string; createdAt: string }

/** Both workflows must have a finished, successful run on the commit (the latest one counts). */
function requireGreenWorkflows(sha: string): void {
  const runs = JSON.parse(
    read('gh', ['run', 'list', '--commit', sha, '--limit', '50', '--json', 'workflowName,status,conclusion,createdAt'], root),
  ) as Run[]
  for (const name of REQUIRED_WORKFLOWS) {
    const latest = runs.filter((run) => run.workflowName === name).toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (!latest) fail(`no ${name} run on ${sha.slice(0, 7)}: push it and wait for the workflows.`)
    else if (latest.status !== 'completed') fail(`${name} is still running on ${sha.slice(0, 7)}: wait for it (gh run watch).`)
    else if (latest.conclusion !== 'success') fail(`${name} is ${latest.conclusion} on ${sha.slice(0, 7)}: not deploying.`)
  }
}

function liveVersion(cwd: string): string | null {
  try {
    const status = JSON.parse(readWrangler(['deployments', 'status', '--env=', '--json'], cwd)) as {
      versions?: { version_id: string; percentage: number }[]
    }
    return status.versions?.find((version) => version.percentage === 100)?.version_id ?? null
  } catch {
    return null
  }
}

function d1Bookmark(cwd: string): string {
  let bookmark: string | undefined
  try {
    bookmark = (JSON.parse(readWrangler(['d1', 'time-travel', 'info', DATABASE, '--json'], cwd)) as { bookmark?: string }).bookmark
  } catch {
    // Handled below: no bookmark.
  }
  if (!bookmark) {
    fail(
      `could not read the D1 Time Travel bookmark: not deploying without a way back. Is ${DATABASE} in the account of ` +
        `git config ${ACCOUNT_KEY}, and is Wrangler logged in (wrangler whoami)?`,
    )
  }
  return bookmark as string
}

// --- 1. What to deploy, and whether it may be deployed

read('git', ['fetch', 'origin', 'main', '--quiet'], root)
const sha = read('git', ['rev-parse', 'origin/main'], root)
const short = sha.slice(0, 7)

type DeployRecord = { sha?: string; date?: string; smoke?: 'pending' | 'passed' | 'failed' }
const last = existsSync(recordFile) ? (JSON.parse(readFileSync(recordFile, 'utf8')) as DeployRecord) : null
// A deploy whose smoke test failed (or never finished) is not "done": running again retries it.
if (last?.sha === sha && (last.smoke ?? 'passed') === 'passed' && !force) {
  log(`origin/main (${short}) is already deployed (${last.date}). Nothing to do (--force to repeat).`)
  process.exit(0)
}

requireGreenWorkflows(sha)

// --- 2. Clean worktree at that commit

if (existsSync(worktree)) {
  spawnSync('git', ['worktree', 'remove', '--force', worktree], { cwd: root, stdio: 'ignore' })
  rmSync(worktree, { recursive: true, force: true })
}
read('git', ['worktree', 'prune'], root)
mkdirSync(path.dirname(worktree), { recursive: true })
read('git', ['worktree', 'add', '--detach', worktree, sha], root)
// Removed on every way out, `fail` (process.exit) included.
process.on('exit', () => {
  spawnSync('git', ['worktree', 'remove', '--force', worktree], { cwd: root, stdio: 'ignore' })
})
const app = path.join(worktree, 'apps', 'cloud')

{
  const databaseId = productionDatabaseId(path.join(app, 'wrangler.jsonc'))
  if (!databaseId || databaseId === PLACEHOLDER_DATABASE_ID) fail('the production D1 has no real id in wrangler.jsonc.')

  log(`deploying origin/main ${short} from a clean worktree.`)
  if (!step('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', '--filter', '@vuzon/cloud...', '--filter', '@vuzon/site...'], worktree)) {
    fail('`pnpm install` failed in the worktree.')
  }

  // @change The switch is read from the commit being deployed, not from this checkout. Before the
  // build: no configuration redirected by it yet, and nothing touched in production.
  const ownerModule = pathToFileURL(path.join(worktree, 'apps', 'site', 'src', 'lib', 'owner.ts')).href
  const owner = (await import(ownerModule)) as typeof import('../../site/src/lib/owner.ts')
  if (owner.OWNER_DETAILS_PUBLISHED) {
    let list = ''
    try {
      list = readWrangler(['secret', 'list', '--env=', '--format', 'json'], app)
    } catch {
      // Handled below: no list.
    }
    const missing = missingSecrets(list, Object.values(owner.OWNER_SECRETS))
    if (!missing) fail('OWNER_DETAILS_PUBLISHED is on and `wrangler secret list` could not be read: not deploying.')
    else if (missing.length > 0) fail(`OWNER_DETAILS_PUBLISHED is on and the Worker has no ${missing.join(', ')}: not deploying.`)
  }

  // --- 3. Check and build (the website first: the app's build merges it into the same assets)

  if (!step('pnpm', ['run', 'check:all'], path.join(worktree, 'apps', 'site'))) fail('the website check failed: not deploying.')
  if (!step('pnpm', ['run', 'check'], app)) fail('`check` failed: not deploying.')
  if (!step('node', ['scripts/build-guard.ts', '--strip'], app)) fail('the build guard found secrets: not deploying.')

  // --- 4. Rollback points

  const bookmark = d1Bookmark(app)
  const previousVersion = liveVersion(app)
  log(`D1 bookmark before the migrations: ${bookmark}`)
  log(`live Worker version before the deploy: ${previousVersion ?? '(unknown)'}`)

  // --- 5 and 6. Migrations, deploy, smoke test

  if (!stepWrangler(['d1', 'migrations', 'apply', 'DB', '--env=', '--remote'], app)) {
    fail('the remote D1 migrations failed: production still runs the previous version. Fix it and rerun `pnpm run deploy:worker`.')
  }
  if (!stepWrangler(['deploy', '--env='], app)) {
    fail('`wrangler deploy` failed (the migrations are applied; they are backward compatible). Rerun `pnpm run deploy:worker`.')
  }
  const version = liveVersion(app)

  // Recorded before the smoke test (it says what is live and how to go back even if the smoke test
  // dies midway), then again with its outcome.
  const record = (smoke: DeployRecord['smoke']) => {
    mkdirSync(path.dirname(recordFile), { recursive: true })
    writeFileSync(recordFile, `${JSON.stringify({ sha, date: new Date().toISOString(), version, previousVersion, bookmark, smoke }, null, 2)}\n`)
  }
  record('pending')

  // The Worker first: migrations are backward compatible, so the previous version runs on the new
  // schema. Restoring D1 is the last resort: it throws away everything written since the bookmark.
  // The commands read the account from git config: pinned like the deploy, and never printed.
  const wrangler = `CLOUDFLARE_ACCOUNT_ID=$(git config ${ACCOUNT_KEY}) pnpm exec wrangler`
  const rollback = [
    previousVersion ? `    1. Worker: cd apps/cloud && ${wrangler} rollback ${previousVersion} --env=` : `    1. Worker: previous version unknown: cd apps/cloud && ${wrangler} deployments list --env=`,
    `    2. Only if the data is damaged, D1: cd apps/cloud && ${wrangler} d1 time-travel restore ${DATABASE} --bookmark=${bookmark}`,
    '       ⚠ This discards every write since the bookmark: sign-ins, sessions, zones and domain purchases.',
  ].join('\n')

  if (!step('node', ['scripts/prod-smoke.ts'], app)) {
    record('failed')
    fail(`the production smoke test failed after deploying ${short}. To roll back:\n${rollback}`)
  }
  record('passed')

  log(`✅ origin/main ${short} deployed (version ${version ?? 'unknown'}). Record: ${recordFile}`)
  log(`To roll back:\n${rollback}`)
}
