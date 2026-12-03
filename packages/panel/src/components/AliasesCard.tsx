import { useId, useState } from 'react';
import { Mail, Search } from 'lucide-react';
import type { Destination, Rule, RuleEditorPatch } from '../lib/types';
import { useI18n } from '../i18n/context';
import { AliasRow } from './AliasRow';
import { NewAliasForm } from './NewAliasForm';
import { CardIcon, cardTitleClass, rowDividerClass, rowPaddingClass, textFieldClass } from './primitives';

interface AliasesCardProps {
  domain: string;
  rules: Rule[];
  totalCount: number;
  emptyMessage: string;
  search: string;
  onSearchChange: (value: string) => void;
  isRulePending: (id: string) => boolean;
  onToggleRule: (rule: Rule) => void;
  onChangeRuleDest: (rule: Rule, destEmail: string) => void;
  onEditRule: (rule: Rule, patch: RuleEditorPatch) => Promise<boolean>;
  onDeleteRule: (id: string) => void;
  newLocal: string;
  onLocalChange: (value: string) => void;
  onGenerate: () => void;
  previewText: string;
  copied: boolean;
  onCopyPreview: () => void;
  dest: string;
  onDestChange: (value: string) => void;
  verifiedDests: Destination[];
  canCreate: boolean;
  loading: boolean;
  onCreate: () => void;
  aliasError: string;
}

export function AliasesCard(props: AliasesCardProps) {
  const {
    domain, rules, totalCount, emptyMessage, search, onSearchChange,
    isRulePending, onToggleRule, onChangeRuleDest, onEditRule, onDeleteRule,
    newLocal, onLocalChange, onGenerate, previewText, copied, onCopyPreview,
    dest, onDestChange, verifiedDests, canCreate, loading, onCreate, aliasError,
  } = props;

  const i18n = useI18n();
  const { t, tn } = i18n;
  // Only one row is expanded at a time: the editor is tall and two open at once turns the
  // list into a wall. `null` means every row is collapsed.
  const [editingId, setEditingId] = useState<string | null>(null);
  // Prefix for the per-row editor ids that `aria-controls` points at.
  const editorIdPrefix = useId();
  const titleId = useId();

  return (
    // A <section> with no accessible name is not a landmark, and a <span> title is not a
    // heading — the whole dashboard exposed exactly one heading (the domain <h1>) and three
    // anonymous regions, which makes heading navigation useless. Naming the section from a
    // real <h2> fixes both at once.
    <section aria-labelledby={titleId} className="overflow-hidden rounded-card bg-surface">
      <div className="flex items-center justify-between gap-3 px-[18px] py-3.5 shadow-[inset_0_-1px_0_rgba(255,255,255,0.06)]">
        <div className="flex items-center gap-2.5">
          <CardIcon>
            <Mail size={14} />
          </CardIcon>
          <h2 id={titleId} className={`m-0 ${cardTitleClass}`}>{t('aliases.title')}</h2>
        </div>
        <div className="flex min-w-0 items-center gap-3">
          <label className="flex min-w-0 items-center gap-2 text-cream/65">
            <Search size={13} className="flex-none" aria-hidden />
            <input
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t('aliases.search.placeholder')}
              aria-label={t('aliases.search.label')}
              className={`${textFieldClass} w-28 min-w-0 text-xs`}
            />
          </label>
          {/* While a search is active the plain total read as a lie: "12 rules" over a
              one-row list. Show both numbers instead. */}
          <span className="flex-none font-mono text-[11px] text-cream/60">
            {search.trim() === ''
              ? tn('aliases.count', totalCount)
              : t('aliases.countFiltered', { shown: rules.length, total: totalCount })}
          </span>
        </div>
      </div>

      {/* A real list, not a stack of divs: without it nothing announces "list, 12 items" or
          "item 3 of 12", so a screen-reader user had no idea how many aliases there were or
          where they were in them. `list-none`/`m-0`/`p-0` keep the visual result identical. */}
      <ul role="list" className="m-0 list-none p-0">
        {rules.map((rule) => (
          <AliasRow
            key={rule.id}
            rule={rule}
            pending={isRulePending(rule.id)}
            verifiedDests={verifiedDests}
            editing={editingId === rule.id}
            editorId={`${editorIdPrefix}-${rule.id}`}
            onToggle={() => onToggleRule(rule)}
            onChangeDest={(destEmail) => onChangeRuleDest(rule, destEmail)}
            onEdit={(patch) => onEditRule(rule, patch)}
            onDelete={() => onDeleteRule(rule.id)}
            onToggleEditor={() => setEditingId(editingId === rule.id ? null : rule.id)}
            onCloseEditor={() => setEditingId(null)}
          />
        ))}
      </ul>

      {rules.length === 0 && emptyMessage !== '' && (
        <div className={`${rowPaddingClass} font-mono text-xs text-cream/60 ${rowDividerClass}`}>
          {emptyMessage}
        </div>
      )}

      <NewAliasForm
        domain={domain}
        newLocal={newLocal}
        onLocalChange={onLocalChange}
        onGenerate={onGenerate}
        previewText={previewText}
        copied={copied}
        onCopyPreview={onCopyPreview}
        dest={dest}
        onDestChange={onDestChange}
        verifiedDests={verifiedDests}
        canCreate={canCreate}
        loading={loading}
        onCreate={onCreate}
        aliasError={aliasError}
      />
    </section>
  );
}
