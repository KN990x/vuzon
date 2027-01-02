import { ApiError } from './api';
import { translateApiError } from '../i18n/api-errors';
import type { Translator } from '../i18n/locale';
import type { Rule } from './types';

/** Email Routing catch-all rule (matcher type all, or same id as the dedicated slot). */
export function ruleMatchesCatchAllSlot(rule: Rule, catchAll: Rule | null): boolean {
  if (Array.isArray(rule.matchers) && rule.matchers.some((m) => m && m.type === 'all')) {
    return true;
  }
  if (catchAll?.id && rule.id === catchAll.id) {
    return true;
  }
  return false;
}

/**
 * `actions[].value` has been a string and an array of strings depending on the endpoint
 * and the API version, so both shapes are normalized here once.
 * Mirror of `actionValues` in @vuzon/core (`packages/core/src/email-routing/rule-actions.js`).
 */
function actionValues(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

type RuleActionKind = 'forward' | 'drop' | 'worker' | 'fanout' | 'unknown';

export interface RuleActionSummary {
  kind: RuleActionKind;
  // `readonly`: UNKNOWN_SUMMARY is a single frozen object handed to every caller, so a
  // `.push` on it would corrupt the shared instance. Typed as a mutable array, that call
  // compiled fine and threw at runtime; typed like this the compiler refuses it.
  readonly destinations: readonly string[];
  workerName: string | null;
}

// Frozen like its mirror in core's rule-actions.js: one object is handed to every
// caller, so an accidental mutation of `destinations` would corrupt it globally.
const UNKNOWN_SUMMARY: RuleActionSummary = Object.freeze({
  kind: 'unknown',
  destinations: Object.freeze([]),
  workerName: null,
});

/**
 * What does this rule actually do?
 *
 * Exact mirror of `describeRuleActions` in @vuzon/core (the panel does not depend on core
 * at runtime) — the panel decides what to render from it, the server decides what it is
 * allowed to rewrite. They must agree, or the UI offers an edit the API then refuses: both
 * run the shared table `@vuzon/core/rule-action-cases.json` in their tests.
 */
export function describeRuleActions(rule: Rule | null | undefined): RuleActionSummary {
  const actions = rule?.actions;
  if (!Array.isArray(actions) || actions.length !== 1) {
    return UNKNOWN_SUMMARY;
  }

  const [action] = actions;
  if (!action || typeof action !== 'object') {
    return UNKNOWN_SUMMARY;
  }

  const values = actionValues(action.value);

  if (action.type === 'drop') {
    return { kind: 'drop', destinations: [], workerName: null };
  }
  if (action.type === 'worker') {
    return { kind: 'worker', destinations: [], workerName: values[0] ?? null };
  }
  if (action.type === 'forward') {
    if (values.length === 0) {
      return UNKNOWN_SUMMARY;
    }
    return {
      kind: values.length === 1 ? 'forward' : 'fanout',
      destinations: values,
      workerName: null,
    };
  }

  return UNKNOWN_SUMMARY;
}

/** Everything the panel can describe, it can also put back unchanged. */
export function isPanelEditableRule(rule: Rule | null | undefined): boolean {
  return describeRuleActions(rule).kind !== 'unknown';
}

/**
 * Human-readable destination of a rule. It takes the translator because a Worker or a
 * `drop` rule is described with words, not with an address.
 */
export function getRuleDest(
  { t }: Translator,
  rule: Rule | null | undefined,
  summary: RuleActionSummary = describeRuleActions(rule),
): string {
  switch (summary.kind) {
    case 'forward':
    case 'fanout':
      return summary.destinations.join(', ');
    case 'drop':
      return t('rule.action.drop');
    case 'worker':
      return summary.workerName
        ? t('rule.action.worker', { value: summary.workerName })
        : t('rule.action.workerDefault');
    default:
      // An action the panel does not model still deserves to show *something*, so the
      // raw values are printed rather than an empty row.
      return (rule?.actions ?? []).flatMap((action) => actionValues(action?.value)).join(' · ');
  }
}

/**
 * Destination of a rule that forwards to ONE single address, or null — i.e. the rules
 * whose destination can be swapped straight from the list, with no editor.
 */
export function getSingleForwardDestination(rule: Rule | null | undefined): string | null {
  const summary = describeRuleActions(rule);
  // `?? null` rather than a non-null assertion: `kind === 'forward'` is only ever produced
  // from a length-1 array a few lines above, but that is an invariant of this module, not
  // something the type carries. Coercing here keeps the guarantee at the boundary.
  return summary.kind === 'forward' ? summary.destinations[0] ?? null : null;
}

/**
 * Identity of a rule for the UI: the alias lives in matchers, not in `name`.
 * Mirror of `ruleAliasLabel` in destination-usage.js — returns '' instead of 'unknown'
 * so the component can translate the fallback.
 */
/**
 * Identity token for the catch-all, NOT user-facing copy.
 *
 * `getRuleAlias` is a matching function as much as a labelling one (the search box
 * lowercases its result and compares), so it has to return something stable rather than a
 * translated string. Callers that put the value on screen translate it — see
 * `findAliasesUsingDestination` and AliasesCard. Both catalogues happen to say "catch-all"
 * today, which is exactly why the raw literal went unnoticed here.
 */
const CATCH_ALL_ALIAS = 'catch-all';

export function getRuleAlias(rule: Rule | null | undefined): string {
  if (!rule) {
    return '';
  }

  const { matchers, name, id } = rule;
  if (Array.isArray(matchers)) {
    for (const matcher of matchers) {
      if (!matcher) {
        continue;
      }
      if (matcher.type === 'all') {
        return CATCH_ALL_ALIAS;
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
  return '';
}

/**
 * Does the catch-all take the mail an alias stops handling? Cloudflare falls through to it when
 * the alias is paused or deleted, so neither cuts the mail off unless the catch-all discards it.
 */
export function catchAllTakesMail(catchAll: Rule | null): boolean {
  return Boolean(catchAll?.enabled) && describeRuleActions(catchAll).kind !== 'drop';
}

/** A few labels and how many more there are: a destination may be behind hundreds of aliases. */
export function shortAliasList(labels: string[]): string {
  const rest = labels.length - 5;
  return labels.slice(0, 5).join(', ') + (rest > 0 ? ` +${rest}` : '');
}

/**
 * Alias rows for the dashboard list: usable id, no catch-all slot, optional search
 * against alias and free-form name. Does not require `name` — Cloudflare leaves it empty
 * on rules created from its own panel.
 */
export function filterAliasRules(
  rules: Rule[],
  catchAll: Rule | null,
  search = '',
): Rule[] {
  const needle = search.trim().toLowerCase();
  return rules.filter((rule) => {
    if (typeof rule.id !== 'string' || rule.id.trim() === '') {
      return false;
    }
    if (ruleMatchesCatchAllSlot(rule, catchAll)) {
      return false;
    }
    if (!needle) {
      return true;
    }
    const alias = getRuleAlias(rule).toLowerCase();
    const name = typeof rule.name === 'string' ? rule.name.trim().toLowerCase() : '';
    return alias.includes(needle) || (name !== '' && name.includes(needle));
  });
}

/**
 * Alias labels (or "catch-all") for rules that forward to this destination.
 * Used by the delete-destination dialog so the user sees the block before the API answers.
 *
 * Takes a `Translator` for the same reason `getRuleDest` does: a rule whose alias cannot be
 * read still has to be listed, and the label for that case is copy. It used to fall back to
 * the literal 'unknown', which was interpolated straight into a Spanish sentence.
 */
export function findAliasesUsingDestination(
  { t }: Translator,
  rules: Rule[],
  destEmail: string,
  catchAll: Rule | null = null,
): string[] {
  const target = destEmail.trim().toLowerCase();
  if (!target) {
    return [];
  }

  const list = catchAll ? [...rules, catchAll] : rules;
  const labels: string[] = [];

  for (const rule of list) {
    const actions = rule?.actions;
    if (!Array.isArray(actions)) {
      continue;
    }
    // Walks `actions` directly rather than through describeRuleActions: the warning must
    // also fire for rules the panel cannot edit. Erring towards "still in use" is the
    // safe direction — mirrors findRulesUsingDestination on the server.
    const usesDest = actions.some((action) => (
      action?.type === 'forward'
      && actionValues(action.value).some((value) => value.toLowerCase() === target)
    ));
    if (!usesDest) {
      continue;
    }

    const alias = getRuleAlias(rule);
    // The catch-all's identity token becomes copy the moment it is read out to the user,
    // so it goes through the translator here rather than being rendered as the raw
    // constant — the same treatment `aliases.row.unknownAlias` already gets.
    let label = alias || t('aliases.row.unknownAlias');
    if (alias === CATCH_ALL_ALIAS) {
      label = t('dashboard.catchAll');
    }
    if (!labels.includes(label)) {
      labels.push(label);
    }
  }

  return labels;
}

const ALIAS_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * Local generation, no backend: 8 characters from [0-9a-z].
 * Uses crypto instead of Math.random: a predictable alias defeats the panel's purpose.
 * The modulo is handled by rejection so the first characters are not favoured.
 */
export function generateRandomLocalPart(): string {
  const limit = 256 - (256 % ALIAS_CHARS.length);
  let result = '';

  while (result.length < 8) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);

    for (const byte of bytes) {
      if (byte < limit) {
        result += ALIAS_CHARS.charAt(byte % ALIAS_CHARS.length);
        if (result.length === 8) {
          break;
        }
      }
    }
  }

  return result;
}

/**
 * Cloudflare errors always arrive with the generic message from `api-route-error.js`,
 * so the only distinguishable rate limit is the 429 from the panel's own limiter, which
 * does keep its status (and now its own `rate_limit.*` code, translated like the rest).
 */
export function interpretAddDestError(translator: Translator, err: unknown): string {
  if (err instanceof ApiError && err.status === 429) {
    return translateApiError(translator, err);
  }

  return translator.t('dashboard.status.error', {
    message: translateApiError(translator, err),
  });
}
