import path from 'node:path';
import { serverPackageDir } from '../config/repo-root.js';

// The SPA package (`@vuzon/web`) is the server package's sibling in the workspace.
export const defaultPublicDir = path.join(serverPackageDir, '..', 'selfhost-web', 'dist');

/**
 * Static directory served by Express.
 * `VUZON_PUBLIC_DIR` (absolute or CWD-relative path) wins; otherwise the sibling SPA package's
 * `dist`, derived from this module's location (independent of the CWD).
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function resolvePublicDir(env = process.env) {
  const raw = typeof env.VUZON_PUBLIC_DIR === 'string' ? env.VUZON_PUBLIC_DIR.trim() : '';
  if (raw) {
    return path.resolve(raw);
  }
  return defaultPublicDir;
}
