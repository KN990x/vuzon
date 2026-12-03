import { ArrowRight, Pencil, Trash2 } from 'lucide-react';
import type { Destination, Rule, RuleEditorPatch } from '../lib/types';
import { describeRuleActions, getRuleAlias, getRuleDest } from '../lib/rules';
import { useI18n } from '../i18n/context';
import { Switch } from './Switch';
import { RuleEditor } from './RuleEditor';
import {
  rowDeleteButtonClass,
  rowDividerClass,
  rowEditButtonClass,
  rowPaddingClass,
  SelectField,
  SelectOption,
} from './primitives';

interface AliasRowProps {
  rule: Rule;
  /** An update of this rule is in flight. */
  pending: boolean;
  verifiedDests: Destination[];
  /** This row's editor is open (only one at a time; the card decides). */
  editing: boolean;
  /** Id of the editor region, for `aria-controls`. */
  editorId: string;
  onToggle: () => void;
  onChangeDest: (destEmail: string) => void;
  /** Resolves true when the patch landed, so the editor can collapse. */
  onEdit: (patch: RuleEditorPatch) => Promise<boolean>;
  onDelete: () => void;
  onToggleEditor: () => void;
  onCloseEditor: () => void;
}

/** One alias of the list: its destination, its switch, edit and delete, and its editor. */
export function AliasRow({
  rule, pending, verifiedDests, editing, editorId,
  onToggle, onChangeDest, onEdit, onDelete, onToggleEditor, onCloseEditor,
}: AliasRowProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const enabled = Boolean(rule.enabled);
  const summary = describeRuleActions(rule);
  // The dropdown is the fast path for the common case. Everything else (Worker,
  // drop, fan-out) is changed from the editor, where the consequences are spelled
  // out — and a rule whose action the panel cannot describe is not editable at all,
  // because a PUT would replace what we failed to understand.
  const quickSwap = summary.kind === 'forward' && verifiedDests.length > 0;
  const currentDest = summary.destinations[0] ?? '';
  const editable = summary.kind !== 'unknown';
  const alias = getRuleAlias(rule);
  const aliasName = alias || t('aliases.row.fallbackName');
  const freeName = typeof rule.name === 'string' ? rule.name.trim() : '';
  const showFreeName = freeName !== '' && freeName !== alias;
  const kindBadge =
    summary.kind === 'worker'
      ? { key: 'aliases.row.badge.worker' as const, title: undefined }
      : summary.kind === 'fanout'
        ? { key: 'aliases.row.badge.fanout' as const, title: undefined }
        : summary.kind === 'unknown'
          ? {
              key: 'aliases.row.badge.readOnly' as const,
              title: t('rules.editor.unknownNotice'),
            }
          : null;
  return (
    <li className={rowDividerClass}>
      {/* A paused row is NOT dimmed. `opacity-45` over the row took the alias itself
          (13px, text-accent-soft) down to ~3.1:1, below AA, and paused aliases are
          exactly the ones a user scans for. The state is already carried by the
          active/paused label and the switch beside it. */}
      <div className={`flex items-center gap-3.5 ${rowPaddingClass}`}>
        <span className="min-w-0 flex-1 truncate">
          <span className="block truncate font-mono text-[13px] text-accent-soft">
            {aliasName}
          </span>
          {showFreeName && (
            <span className="block truncate font-mono text-[10px] text-cream/60">
              {t('aliases.row.nameLabel', { name: freeName })}
            </span>
          )}
        </span>
        <ArrowRight size={14} className="flex-none text-cream/65" aria-hidden />
        {quickSwap ? (
          <div className="min-w-0 flex-1">
            <SelectField
              compact
              value={currentDest}
              disabled={pending}
              onChange={(e) => onChangeDest(e.target.value)}
              aria-label={t('aliases.row.destLabel', { alias: aliasName })}
              className="text-cream/70 disabled:cursor-wait disabled:opacity-60"
            >
              {/* The current destination may have become unverified: it is kept as an
                  option so we do not misrepresent what is configured in Cloudflare. */}
              {!verifiedDests.some((d) => d.email === currentDest) && (
                <SelectOption value={currentDest}>{currentDest}</SelectOption>
              )}
              {verifiedDests.map((d) => (
                <SelectOption key={d.id} value={d.email}>{d.email}</SelectOption>
              ))}
            </SelectField>
          </div>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
            {kindBadge && (
              <span
                // The read-only badge's explanation used to live ONLY in a `title`,
                // which never appears for a keyboard or touch user — and it is the
                // one badge that explains why the row has no controls. It is exposed
                // to assistive tech here and rendered visibly below the row too.
                aria-label={kindBadge.title ? `${t(kindBadge.key)}: ${kindBadge.title}` : undefined}
                title={kindBadge.title}
                className="flex-none font-mono text-[10px] uppercase tracking-[0.08em] text-cream/55"
              >
                {t(kindBadge.key)}
              </span>
            )}
            <span className="min-w-0 truncate font-mono text-[13px] text-cream/70">
              {getRuleDest(i18n, rule, summary) || '—'}
            </span>
          </span>
        )}
        {/* Hidden on narrow screens: the switch beside it already says the same
            thing, and its fixed 72px was squeezing the alias down to an ellipsis
            once the row grew an edit button. */}
        <span
          className={`hidden w-[72px] flex-none text-right font-mono text-[10px] uppercase tracking-[0.08em] sm:block ${
            enabled ? 'text-positive' : 'text-cream/60'
          }`}
        >
          {enabled ? t('aliases.row.active') : t('aliases.row.paused')}
        </span>
        <Switch
          on={enabled}
          busy={pending}
          // A rule whose action the panel cannot describe is not toggleable at all —
          // a different thing from "an update is in flight".
          disabled={!editable}
          label={enabled ? t('aliases.row.pause') : t('aliases.row.enable')}
          onToggle={onToggle}
        />
        {editable && (
          <button
            type="button"
            onClick={onToggleEditor}
            disabled={pending}
            aria-expanded={editing}
            aria-controls={editing ? editorId : undefined}
            title={t('aliases.row.edit')}
            aria-label={t('aliases.row.editNamed', { alias: aliasName })}
            className={rowEditButtonClass(editing)}
          >
            <Pencil size={14} />
          </button>
        )}
        {/* Delete is offered even when the action is not describable: only EDITING is
            unsafe there (a PUT would rewrite what the panel failed to read), and
            hiding delete too left a corrupt rule removable only from Cloudflare's own
            dashboard. The confirmation spells out what is unknown. */}
        <button
          type="button"
          onClick={onDelete}
          disabled={pending}
          title={t('aliases.row.delete')}
          aria-label={t('aliases.row.deleteNamed', { alias: aliasName })}
          className={rowDeleteButtonClass}
        >
          <Trash2 size={14} />
        </button>
      </div>
      {/* An unknown-action row has no switch and no edit (a PUT would rewrite what the
          panel failed to read), and nothing on screen said why — the explanation was
          hidden in a `title`. Deleting it IS allowed; the confirmation says so. */}
      {summary.kind === 'unknown' && (
        <p className={`m-0 pb-3 font-mono text-[10.5px] leading-relaxed text-cream/60 ${rowPaddingClass} pt-0`}>
          {t('rules.editor.unknownNotice')}
        </p>
      )}
      {editing && (
        <div className="fade-in" id={editorId}>
          <RuleEditor
            // Remounts on a refresh so the draft always starts from what Cloudflare
            // holds, never from a stale copy of the row.
            key={`${rule.id}:${summary.kind}:${summary.destinations.join(',')}`}
            summary={summary}
            verifiedDests={verifiedDests}
            busy={pending}
            name={rule.name ?? ''}
            onCancel={onCloseEditor}
            onSave={(patch) => {
              // Collapse only on success: updateRule resolves false when the save fails.
              void onEdit(patch).then((ok) => {
                if (ok) onCloseEditor();
              });
            }}
          />
        </div>
      )}
    </li>
  );
}
