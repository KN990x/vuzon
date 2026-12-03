import { useI18n } from '../i18n/context';

/** The domain as title, with the count of active aliases and the catch-all state beside it. */
export function DashboardSummary({
  domain,
  activeCount,
  catchAllLabel,
}: {
  domain: string;
  activeCount: number;
  catchAllLabel: string;
}) {
  const { t, tn } = useI18n();
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.22em] text-cream/65">
          {t('dashboard.eyebrow')}
        </div>
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.035em]">{domain || '…'}</h1>
      </div>
      {/* w-full on narrow viewports: intentional stack under the domain, not an accidental wrap
          fighting the H1. sm+ sits beside the title again. */}
      <div className="flex w-full gap-4 font-mono text-xs text-cream/65 sm:w-auto sm:gap-6">
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <span className="font-sans text-[22px] font-bold text-cream">{activeCount}</span>
          {/* The number is rendered separately, so the label carries no {count} — but it still
              has to agree with it. A static label read "1 active aliases", and in Spanish it
              broke adjective agreement too ("1 alias activos"). */}
          {tn('dashboard.activeAliases', activeCount)}
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          {/* uppercase, not a hardcoded 'ON': the label is translated, so its casing has to
              come from CSS rather than from the string. */}
          <span className="font-sans text-[22px] font-bold uppercase text-accent">{catchAllLabel}</span>
          {t('dashboard.catchAll')}
        </div>
      </div>
    </div>
  );
}
