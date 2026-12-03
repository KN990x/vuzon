import { CloudflareApiError } from '../cloudflare/client.js';
import { cloudflareRuleSchema } from '../cloudflare/schemas.js';

/**
 * Validated Cloudflare rule, or 502 when the response does not have the expected shape.
 * @param {unknown} rule
 * @returns {Record<string, unknown> & { enabled?: boolean }}
 */
export function parseCloudflareRule(rule) {
  const parsed = cloudflareRuleSchema.safeParse(rule);
  if (!parsed.success) {
    throw new CloudflareApiError('Cloudflare returned a rule with an unexpected shape', {
      status: 502,
      code: 'invalid_rule_shape',
      retryable: false,
    });
  }
  return parsed.data;
}

/**
 * PUT payload built from the existing rule: Cloudflare demands the full object, so we
 * send back the fields it already had and change only what was asked for.
 *
 * Unknown fields from the `looseObject` parse are preserved — a future Cloudflare
 * property must survive enable/disable. The read-only / echo-only fields returned on GET
 * are stripped because Cloudflare rejects or ignores them on PUT; `readOnlyKeys` below is
 * the list (keep it and this sentence in sync rather than restating it here).
 *
 * An override that is NOT passed leaves the rule's own value in place. That is what lets
 * a Worker rule be renamed or paused without the panel ever writing a `worker` action:
 * the request omits `action`, so `actions` travels back exactly as it arrived.
 * @param {Record<string, unknown>} rule Rule validated by `parseCloudflareRule`.
 * @param {boolean} enabled
 * @param {{ actions?: unknown[], name?: string }} [overrides]
 */
export function buildRuleUpdatePayload(rule, enabled, overrides = {}) {
  // Read-only / echo-only fields Cloudflare returns on GET but rejects or ignores on PUT.
  const readOnlyKeys = new Set([
    'id',
    'tag',
    'created',
    'modified',
    'created_on',
    'modified_on',
    'zone',
    'zone_id',
    'zone_name',
  ]);
  const payload = {};
  for (const [key, value] of Object.entries(rule)) {
    if (!readOnlyKeys.has(key)) {
      payload[key] = value;
    }
  }

  // AFTER the copy, never before: `enabled` is one of the fields Cloudflare returns on
  // GET, so seeding the payload with it first meant the rule's current value overwrote
  // the one we were asked for — and `/enable` and `/disable` both sent the state back
  // unchanged.
  payload.enabled = enabled;

  if (Object.prototype.hasOwnProperty.call(overrides, 'actions')) {
    payload.actions = overrides.actions;
  }
  if (Object.prototype.hasOwnProperty.call(overrides, 'name')) {
    payload.name = overrides.name;
  }

  // `actions` is optional in cloudflareRuleSchema, so a response without it validates.
  // Sending `actions: undefined` would drop the key from the JSON anyway; being explicit
  // keeps the payload honest about what we are and are not changing.
  if (typeof payload.actions === 'undefined') {
    delete payload.actions;
  }

  return payload;
}
