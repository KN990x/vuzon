/**
 * Purchase states, as the panel tracks a registration. Cloudflare's own vocabulary is not
 * documented as a closed set (the Registrar API is in beta), so every known spelling maps
 * to one of these and anything else is `unknown` — never guessed as success.
 *
 *   in_progress → succeeded | failed
 *   unknown: the panel could not tell; it keeps polling and says so (registrar.status_unknown)
 */
export const PURCHASE_STATES = Object.freeze({
  IN_PROGRESS: 'in_progress',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
});

const STATE_ALIASES = new Map(/** @type {Array<[string, 'in_progress' | 'succeeded' | 'failed']>} */ ([
  ...['pending', 'in_progress', 'processing', 'queued', 'submitted', 'registering', 'running']
    .map((value) => [value, PURCHASE_STATES.IN_PROGRESS]),
  ...['succeeded', 'success', 'successful', 'completed', 'complete', 'registered', 'active']
    .map((value) => [value, PURCHASE_STATES.SUCCEEDED]),
  ...['failed', 'failure', 'error', 'errored', 'rejected', 'cancelled', 'canceled']
    .map((value) => [value, PURCHASE_STATES.FAILED]),
]));

/**
 * @param {unknown} value Cloudflare's `state` (or `status`) string.
 * @returns {'in_progress' | 'succeeded' | 'failed' | 'unknown'}
 */
export function normalizePurchaseState(value) {
  if (typeof value !== 'string') {
    return PURCHASE_STATES.UNKNOWN;
  }
  return STATE_ALIASES.get(value.trim().toLowerCase().replace(/[\s-]+/g, '_'))
    ?? PURCHASE_STATES.UNKNOWN;
}

/**
 * A state the panel can stop polling at.
 * @param {string} state
 */
export function isFinalPurchaseState(state) {
  return state === PURCHASE_STATES.SUCCEEDED || state === PURCHASE_STATES.FAILED;
}
