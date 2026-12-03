import { ERROR_CODES } from '../http/error-codes.js';
import { PanelRequestError } from '../http/panel-request-error.js';

/**
 * Diagnosis of why creating an alias failed.
 *
 * Cloudflare publishes no stable error-code table for Email Routing, and
 * `api-route-error.js` flattens its text into a generic message so nothing upstream
 * leaks. The result until now: the two mistakes users actually make ("the destination
 * is not verified", "that alias already exists") both arrived as the generic
 * `cloudflare.generic` message.
 *
 * Here the cause is deduced from state the panel already knows how to query, and we
 * write the resulting message ourselves. The invariant still holds: no Cloudflare text reaches the client.
 */

/** Strings Cloudflare has used for a verified destination (see `isVerifiedAddress`). */
const POSITIVE_VERIFICATION_STRINGS = new Set([
  'true',
  '1',
  'yes',
  'verified',
  'active',
  'enabled',
]);

const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * @param {string} value
 * @returns {boolean}
 */
function isIsoTimestampString(value) {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  if (!ISO_TIMESTAMP_REGEX.test(trimmed)) {
    return false;
  }
  return !Number.isNaN(Date.parse(trimmed));
}

/**
 * Mirror of `isVerifiedStatus` in packages/panel/src/lib/verification.ts.
 * Cloudflare has returned this field as a boolean, a string and a timestamp depending
 * on the API version, so any of those shapes is accepted. Both sides are checked
 * against ./verified-status-cases.json.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isVerifiedAddress(value) {
  if (value === true || value === 1) {
    return true;
  }
  if (typeof value === 'string') {
    const normalized = value.toLowerCase().trim();
    if (POSITIVE_VERIFICATION_STRINGS.has(normalized)) {
      return true;
    }
    return isIsoTimestampString(value);
  }
  if (typeof value === 'object' && value !== null) {
    const record = /** @type {{ status?: unknown, verification_status?: unknown }} */ (value);
    return record.status === 'verified' || record.verification_status === 'active';
  }
  return false;
}

/**
 * @param {unknown[]} addresses Result of /email/routing/addresses.
 * @param {string} email
 * @returns {{ exists: boolean, verified: boolean, email: string | null }}
 */
export function inspectDestination(addresses, email) {
  // Entries are untrusted JSON: every field is read as `unknown` and checked before use.
  const list = /** @type {Array<{ email?: unknown, verified?: unknown } | null | undefined>} */ (
    Array.isArray(addresses) ? addresses : []
  );
  const target = email.trim().toLowerCase();
  const match = list.find(
    (address) => typeof address?.email === 'string' && address.email.trim().toLowerCase() === target,
  );

  return {
    exists: Boolean(match),
    verified: Boolean(match) && isVerifiedAddress(match.verified),
    // Exact form stored in Cloudflare — write this, not the raw request string.
    email: typeof match?.email === 'string' ? match.email : null,
  };
}

/**
 * Panel action → the exact `actions[0]` object to send to Cloudflare.
 *
 * Every forwarded address must exist in the account AND be verified: Cloudflare refuses
 * a forward to an unverified address with a generic error, and the panel would rather say
 * which address and why. The email written is the one Cloudflare stores, not the string
 * the client typed.
 *
 * @param {{ type: 'forward', value: string[] } | { type: 'drop' }} action
 * @param {unknown[]} addresses Result of /email/routing/addresses.
 * @returns {{ type: 'forward', value: string[] } | { type: 'drop' }}
 */
export function resolvePanelAction(action, addresses) {
  if (action.type === 'drop') {
    return { type: 'drop' };
  }

  return {
    type: 'forward',
    value: action.value.map((email) => {
      const destination = inspectDestination(addresses, email);
      if (!destination.exists || !destination.email) {
        throw unknownDestinationError(email);
      }
      if (!destination.verified) {
        throw unverifiedDestinationError(email);
      }
      return destination.email;
    }),
  };
}

/**
 * How many rules match exactly this address (literal `to` matcher)?
 * Cloudflare accepts duplicate patterns but only the first rule processes the mail, so
 * creating a duplicate leaves an alias that looks like it works and does not.
 * @param {unknown[]} rules Result of /email/routing/rules.
 * @param {string} aliasEmail
 * @returns {number}
 */
export function countRulesForAlias(rules, aliasEmail) {
  const list = /** @type {Array<{ matchers?: unknown } | null | undefined>} */ (
    Array.isArray(rules) ? rules : []
  );
  const target = aliasEmail.trim().toLowerCase();
  let count = 0;

  for (const rule of list) {
    if (!Array.isArray(rule?.matchers)) {
      continue;
    }
    const matches = rule.matchers.some(
      (matcher) => matcher
        && matcher.type === 'literal'
        && matcher.field === 'to'
        && typeof matcher.value === 'string'
        && matcher.value.trim().toLowerCase() === target,
    );
    if (matches) {
      count += 1;
    }
  }

  return count;
}

/**
 * @param {unknown[]} rules Result of /email/routing/rules.
 * @param {string} aliasEmail
 * @returns {boolean}
 */
export function hasRuleForAlias(rules, aliasEmail) {
  return countRulesForAlias(rules, aliasEmail) > 0;
}

/**
 * @param {string} destEmail
 * @returns {PanelRequestError}
 */
export function unverifiedDestinationError(destEmail) {
  return new PanelRequestError(
    `The destination ${destEmail} is not verified in Cloudflare. `
      + 'Check its inbox and confirm the address before creating the alias.',
    { code: ERROR_CODES.DEST_UNVERIFIED, params: { email: destEmail } },
  );
}

/**
 * @param {string} aliasEmail
 * @returns {PanelRequestError}
 */
export function duplicateAliasError(aliasEmail) {
  return new PanelRequestError(
    `The alias ${aliasEmail} already exists.`,
    { code: ERROR_CODES.RULES_DUPLICATE_ALIAS, params: { alias: aliasEmail } },
  );
}

/**
 * Adding a destination the account already holds.
 *
 * Cloudflare answers a generic 4xx for this, which reached the user as
 * `cloudflare.generic` ("Could not complete the operation…") — technically true and
 * completely unhelpful, since the fix is simply "it is already there".
 *
 * @param {string} destEmail
 * @returns {PanelRequestError}
 */
export function duplicateDestinationError(destEmail) {
  return new PanelRequestError(
    `${destEmail} is already one of the account's destinations.`,
    { code: ERROR_CODES.DEST_DUPLICATE, params: { email: destEmail } },
  );
}

/**
 * @param {string} destEmail
 * @returns {PanelRequestError}
 */
export function unknownDestinationError(destEmail) {
  return new PanelRequestError(
    `${destEmail} is not in the account's destination list. Add it as a destination first.`,
    { code: ERROR_CODES.DEST_UNKNOWN, params: { email: destEmail } },
  );
}
