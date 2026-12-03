import type { MessageKey } from '../i18n/en';

/**
 * What the alias list says when it has no rows, or `null` for nothing at all.
 *
 * - Before the first refresh lands there is nothing to be empty about: announcing "No aliases
 *   created yet" and then replacing it with a list reads as a glitch.
 * - If listing the rules failed, the partial-load banner already names the endpoint; saying "no
 *   aliases" next to it would claim Cloudflare is empty when we simply could not list them.
 * - With no search and no catch-all, an empty list means no aliases at all: `filterAliasRules`
 *   only ever removes the catch-all.
 */
export function aliasListEmptyKey(state: {
  shown: number;
  loaded: boolean;
  rulesFailed: boolean;
  searching: boolean;
  hasCatchAll: boolean;
}): MessageKey | null {
  if (state.shown > 0) return null;
  if (!state.loaded) return 'aliases.empty.loading';
  if (state.rulesFailed) return null;
  if (state.searching) return 'aliases.empty.noResults';
  if (state.hasCatchAll) return 'aliases.empty.onlyCatchAll';
  return 'aliases.empty.none';
}
