import { ERROR_CODES } from '../http/error-codes.js';
import { PanelRequestError } from '../http/panel-request-error.js';
import { actionValues } from './rule-actions.js';

/**
 * Does any action of this rule forward mail to `target` (already lowercased)?
 *
 * This walks `actions` directly instead of going through `describeRuleActions`: the usage
 * check must also see rules the panel cannot edit (several actions, an unknown type
 * alongside a forward). Refusing to delete a destination is a safety answer — it has to
 * err towards "still in use", never towards "I did not recognise the rule".
 * @param {unknown} rule
 * @param {string} target
 * @returns {boolean}
 */
function ruleForwardsTo(rule, target) {
  if (!rule || typeof rule !== 'object') {
    return false;
  }
  const { actions } = /** @type {{ actions?: unknown }} */ (rule);
  if (!Array.isArray(actions)) {
    return false;
  }

  return actions.some((action) => {
    if (!action || typeof action !== 'object' || action.type !== 'forward') {
      return false;
    }
    return actionValues(action.value).some((value) => value.toLowerCase() === target);
  });
}

/**
 * Human-readable label for a rule that references a destination (alias address,
 * or "catch-all"). Used in `params.aliases` — must be a plain string for i18n.
 * @param {unknown} rule
 * @returns {string}
 */
export function ruleAliasLabel(rule) {
  if (!rule || typeof rule !== 'object') {
    return 'unknown';
  }

  const { matchers, name, id } = /** @type {{
    matchers?: unknown,
    name?: unknown,
    id?: unknown,
  }} */ (rule);

  if (Array.isArray(matchers)) {
    for (const matcher of matchers) {
      if (!matcher || typeof matcher !== 'object') {
        continue;
      }
      if (matcher.type === 'all') {
        return 'catch-all';
      }
      if (
        matcher.type === 'literal'
        && matcher.field === 'to'
        && typeof matcher.value === 'string'
        && matcher.value.trim() !== ''
      ) {
        return matcher.value.trim();
      }
    }
  }

  if (typeof name === 'string' && name.trim() !== '') {
    return name.trim();
  }
  if (typeof id === 'string' && id.trim() !== '') {
    return id.trim();
  }
  return 'unknown';
}

/**
 * Can this catch-all payload be scanned for destination usage?
 *
 * A successful GET that is `null` or `{}` used to be skipped: the usage scan then ran
 * over aliases alone and DELETE went ahead even when the catch-all still forwarded there.
 * Fail closed unless we can see `actions` or a matcher of `type: 'all'`.
 * @param {unknown} catchAll
 * @returns {boolean}
 */
export function isUsableCatchAllForUsageScan(catchAll) {
  if (!catchAll || typeof catchAll !== 'object' || Array.isArray(catchAll)) {
    return false;
  }

  const { actions, matchers } = /** @type {{ actions?: unknown, matchers?: unknown }} */ (catchAll);
  if (Array.isArray(actions)) {
    return true;
  }
  return Array.isArray(matchers)
    && matchers.some((matcher) => matcher && typeof matcher === 'object' && matcher.type === 'all');
}

/**
 * Rules whose forward actions include this destination email.
 * Mirror of `hasRuleForAlias` (rule-diagnostics.js): same trim/lowercase, same
 * scalar-or-array `actions[].value` handling as `describeRuleActions`.
 *
 * @param {unknown[]} rules Result of /email/routing/rules (plus catch-all if fetched).
 * @param {string} destEmail
 * @returns {unknown[]}
 */
export function findRulesUsingDestination(rules, destEmail) {
  const list = Array.isArray(rules) ? rules : [];
  const target = destEmail.trim().toLowerCase();
  if (!target) {
    return [];
  }

  return list.filter((rule) => ruleForwardsTo(rule, target));
}

/** A destination may be behind hundreds of aliases: name a few and count the rest. */
const MAX_NAMED_ALIASES = 5;

/**
 * @param {string} destEmail
 * @param {string[]} aliasLabels
 * @returns {PanelRequestError}
 */
export function destinationInUseError(destEmail, aliasLabels) {
  const rest = aliasLabels.length - MAX_NAMED_ALIASES;
  const aliases = aliasLabels.slice(0, MAX_NAMED_ALIASES).join(', ') + (rest > 0 ? ` +${rest}` : '');
  return new PanelRequestError(
    `Cannot delete ${destEmail}: it is still used by ${aliases}. `
      + 'Remove or re-point those rules first.',
    {
      code: ERROR_CODES.DEST_IN_USE,
      params: { email: destEmail, aliases },
    },
  );
}
