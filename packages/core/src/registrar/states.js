/**
 * Purchase states, as the panel tracks a registration. Cloudflare documents `in_progress`,
 * `succeeded`, `failed`, `action_required` and `blocked`, but the Registrar API is in beta: every
 * known spelling maps to one of these and anything else is `unknown` — never guessed as success.
 *
 *   in_progress → succeeded | failed | action_required
 *   `blocked` (a third party, such as the registry, holds it up) is still in progress.
 *   action_required: it will not move until the user does something in Cloudflare; stop polling.
 *   unknown: the panel could not tell; it keeps polling and says so (registrar.status_unknown)
 */
export const PURCHASE_STATES = Object.freeze({
  IN_PROGRESS: 'in_progress',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  ACTION_REQUIRED: 'action_required',
  UNKNOWN: 'unknown',
});

const STATE_ALIASES = new Map(/** @type {Array<[string, 'in_progress' | 'succeeded' | 'failed' | 'action_required']>} */ ([
  ...['pending', 'in_progress', 'processing', 'queued', 'submitted', 'registering', 'running', 'blocked']
    .map((value) => [value, PURCHASE_STATES.IN_PROGRESS]),
  ...['succeeded', 'success', 'successful', 'completed', 'complete', 'registered', 'active']
    .map((value) => [value, PURCHASE_STATES.SUCCEEDED]),
  ...['failed', 'failure', 'error', 'errored', 'rejected', 'cancelled', 'canceled']
    .map((value) => [value, PURCHASE_STATES.FAILED]),
  ['action_required', PURCHASE_STATES.ACTION_REQUIRED],
]));

/**
 * @param {unknown} value Cloudflare's `state` (or `status`) string.
 * @returns {'in_progress' | 'succeeded' | 'failed' | 'action_required' | 'unknown'}
 */
export function normalizePurchaseState(value) {
  if (typeof value !== 'string') {
    return PURCHASE_STATES.UNKNOWN;
  }
  return STATE_ALIASES.get(value.trim().toLowerCase().replace(/[\s-]+/g, '_'))
    ?? PURCHASE_STATES.UNKNOWN;
}
