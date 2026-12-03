/**
 * Where the product lives. vuzon is one product in one repository (KN990x/vuzon): the
 * self-hosted panel, the hosted app at app.vuzon.cc and this site.
 */

/** vuzon, the hosted panel (sign in with Cloudflare). */
export const APP_URL = 'https://app.vuzon.cc/';

/** Open repository: self-host image and the shared logic and UI of both products. */
export const GITHUB_URL = 'https://github.com/KN990x/vuzon';

/**
 * `packages/core` (Cloudflare logic) and `packages/panel` (the panel UI): the hosted app runs
 * this exact code, from the same repository.
 */
export const PACKAGES_URL = `${GITHUB_URL}/tree/main/packages`;

/**
 * Help with the app at app.vuzon.cc (vuzon is a KN990x project, so it uses the KN990x support
 * address). Self-host problems go to GitHub issues.
 */
export const SUPPORT_EMAIL = 'support@kn990x.dev';

/** Author (KN990x, one person under a pseudonym — always a Person in JSON-LD). */
export const AUTHOR = { name: 'KN990x', url: 'https://kn990x.dev' } as const;
