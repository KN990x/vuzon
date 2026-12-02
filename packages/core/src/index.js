/**
 * @vuzon/core: the panel's Email Routing logic, independent of any HTTP framework or
 * runtime (no Node APIs: it runs in Node and in a Worker alike).
 *
 * `CORE_API_VERSION` is the version of this package's public surface — the exports, the
 * service's methods, `ERROR_CODES` and the panel API contract. It moves only when that
 * surface changes in a way a consumer must react to (a major bump breaks consumers).
 */
export const CORE_API_VERSION = '1.0.0';

export * from './cloudflare/index.js';
export * from './email-routing/index.js';
export * from './http/index.js';
export * from './registrar/index.js';
