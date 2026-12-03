import { useId } from 'react';
import { Check, Copy, Plus, Shuffle } from 'lucide-react';
import type { Destination } from '../lib/types';
import { DROP_DEST_VALUE } from '../lib/dest-selection';
import { useI18n } from '../i18n/context';
import { formErrorClass, pillButtonClass, rowPaddingClass, SelectField, SelectOption, textFieldClass } from './primitives';

interface NewAliasFormProps {
  domain: string;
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

/** The new-alias form at the bottom of the aliases card. */
export function NewAliasForm({
  domain, newLocal, onLocalChange, onGenerate, previewText, copied, onCopyPreview,
  dest, onDestChange, verifiedDests, canCreate, loading, onCreate, aliasError,
}: NewAliasFormProps) {
  const { t } = useI18n();
  const aliasErrorId = useId();

  return (
    <form
      className={`flex flex-col gap-3 ${rowPaddingClass}`}
      onSubmit={(e) => {
        e.preventDefault();
        onCreate();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex text-cream/65" aria-hidden>
          <Plus size={15} />
        </span>
        <input
          value={newLocal}
          onChange={(e) => onLocalChange(e.target.value)}
          placeholder={t('aliases.new.placeholder')}
          aria-label={t('aliases.new.label')}
          aria-invalid={aliasError ? true : undefined}
          aria-describedby={aliasError ? aliasErrorId : undefined}
          className={`${textFieldClass} min-w-0 flex-1 text-[13px] sm:w-[130px] sm:flex-none`}
        />
        <span className="font-mono text-[13px] text-cream/60">@{domain || '…'}</span>
        <button
          type="button"
          onClick={onGenerate}
          title={t('aliases.new.generate')}
          aria-label={t('aliases.new.generate')}
          className="cursor-pointer text-cream/65 transition-colors duration-200 hover:text-accent"
        >
          <Shuffle size={14} />
        </button>
        <button
          type="button"
          onClick={onCopyPreview}
          title={t('aliases.new.copy', { address: previewText })}
          aria-label={t('aliases.new.copy', { address: previewText })}
          className={`cursor-pointer transition-colors duration-200 ${
            copied ? 'text-positive' : 'text-cream/65 hover:text-accent'
          }`}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="min-w-0 w-full sm:flex-1">
          <SelectField
            value={dest}
            onChange={(e) => onDestChange(e.target.value)}
            aria-label={t('aliases.new.destLabel')}
            className="rounded-[10px]"
          >
            {verifiedDests.length === 0 && (
              <SelectOption value="">{t('aliases.new.noVerifiedDests')}</SelectOption>
            )}
            {verifiedDests.map((d) => (
              <SelectOption key={d.id} value={d.email}>{d.email}</SelectOption>
            ))}
            {/* An alias that discards the mail: useful to make an address look valid
                without receiving anything. It rides in the same select rather than adding
                a control to a row that is already crowded. */}
            <SelectOption value={DROP_DEST_VALUE}>{t('aliases.new.discard')}</SelectOption>
          </SelectField>
        </div>
        <button
          type="submit"
          className={`${pillButtonClass} w-full sm:w-auto`}
          disabled={!canCreate || loading}
        >
          {t('aliases.new.submit')}
        </button>
      </div>
      {/* role="alert": alias errors (charset, duplicate, unverified destination) land in
          card state rather than the toast, so without a live region a screen-reader user
          was told nothing at all while the submit button quietly re-enabled. */}
      {aliasError && <p id={aliasErrorId} role="alert" className={formErrorClass}>{aliasError}</p>}
    </form>
  );
}
