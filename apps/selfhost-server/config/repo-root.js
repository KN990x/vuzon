import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The server package (`@vuzon/server`): where this module's parent directory is. */
export const serverPackageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The repo root: the nearest directory ABOVE `packageDir` that holds `pnpm-workspace.yaml`, or
 * null when there is none (the Docker image, where `pnpm deploy` leaves the server package alone
 * at `/app`).
 *
 * Found by its marker file rather than by counting `..`: the count silently broke whenever the
 * package moved, and in the image it walked up to `/` and read `/.env`. The package directory
 * itself never counts, so a workspace file that ended up inside the bundle cannot make the
 * image read a `.env` from `/app`.
 *
 * @param {string} [packageDir]
 * @returns {string | null}
 */
export function findRepoRoot(packageDir = serverPackageDir) {
  let dir = path.dirname(path.resolve(packageDir));
  for (;;) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
