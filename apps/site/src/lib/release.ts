import { execFileSync } from 'node:child_process';

/**
 * Newest self-hosted release tag (`v2.3.0`), read from git when the site is built.
 *
 * Stable tags only (`v*` without a pre-release suffix). The site describes the self-hosted
 * edition as of this tag, and reading it here means a new release needs no edit of the site to
 * show its version (a hard-coded copy turned the apps CI red on every release until bumped).
 */
export function latestReleaseTag(cwd: URL = new URL('../../../../', import.meta.url)): string {
  try {
    return execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', '--exclude', '*-*', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw new Error('No v* release tag in this checkout: fetch the tags (git fetch --tags; fetch-depth: 0 in CI).');
  }
}

/** Latest released product version, without the `v` (`2.3.0`). */
export const PRODUCT_VERSION = latestReleaseTag().replace(/^v/, '');
