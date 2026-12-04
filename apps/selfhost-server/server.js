import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { startServer } from './bootstrap/start-server.js';
import { findRepoRoot } from './config/repo-root.js';

/**
 * Load the repo-root `.env` — in development only.
 *
 * The root is found by its `pnpm-workspace.yaml` (config/repo-root.js), not relative to cwd,
 * because `pnpm --filter` runs from the package directory. In the Docker image there is no repo
 * root (`pnpm deploy` flattens the bundle to `/app`): the configuration arrives through
 * `env_file`/`environment`, and reading an arbitrary dotfile from the filesystem is not
 * something a production container should be doing at all.
 *
 * `existsSync` rather than `NODE_ENV`: it is the condition that actually matters (is there
 * a repo-root .env to read?), and it keeps working for anyone running the backend directly
 * with NODE_ENV=production set for other reasons.
 */
const repoRoot = findRepoRoot();
const envPath = repoRoot ? path.join(repoRoot, '.env') : null;
if (envPath && fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

startServer();
