import { describe, expect, it } from 'vitest';
import { aliasListEmptyKey } from './alias-list';

const base = { shown: 0, loaded: true, rulesFailed: false, searching: false, hasCatchAll: false };

describe('aliasListEmptyKey', () => {
  it('says nothing while there are rows to show', () => {
    expect(aliasListEmptyKey({ ...base, shown: 2, loaded: false, rulesFailed: true })).toBeNull();
  });

  it('says it is loading before the first refresh lands', () => {
    expect(aliasListEmptyKey({ ...base, loaded: false, rulesFailed: true })).toBe('aliases.empty.loading');
  });

  it('stays silent when listing the rules failed (the banner explains it)', () => {
    expect(aliasListEmptyKey({ ...base, rulesFailed: true, searching: true })).toBeNull();
  });

  it('tells a search with no match from an empty panel', () => {
    expect(aliasListEmptyKey({ ...base, searching: true, hasCatchAll: true })).toBe('aliases.empty.noResults');
    expect(aliasListEmptyKey({ ...base, hasCatchAll: true })).toBe('aliases.empty.onlyCatchAll');
    expect(aliasListEmptyKey(base)).toBe('aliases.empty.none');
  });
});
