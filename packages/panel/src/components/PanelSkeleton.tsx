import type { ReactNode } from 'react';
import { useI18n } from '../i18n/context';
import { VuzonMark } from './primitives';

const block = 'rounded-card bg-white/[0.04] motion-safe:animate-pulse';

/**
 * The Dashboard's silhouette while the host works out what to show: same header, same
 * column layout, grey blocks where the cards go.
 *
 * A host that waits on something before mounting the Dashboard (the session, a zone's
 * onboarding state) used to swap the whole screen for a centred "Loading…" card, so every
 * start-up and every zone switch flashed a different layout in between two identical ones.
 * `headerStart` keeps the host's own header control (a zone switcher) in place meanwhile.
 */
export function PanelSkeleton({ headerStart }: { headerStart?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="min-h-dvh bg-ink font-sans text-cream">
      <header className="safe-header glass glass-header fixed inset-x-0 top-0 z-50 flex items-center gap-3 sm:gap-4">
        <span className="flex flex-none items-center gap-2.5">
          <VuzonMark size={26} />
          <span className={`text-xl font-bold tracking-[-0.045em] text-cream ${headerStart ? 'hidden sm:inline' : ''}`}>
            vuzon
          </span>
        </span>
        {headerStart}
      </header>
      <main className="safe-main mx-auto max-w-[1180px] pb-12" aria-busy="true">
        <p role="status" className="sr-only">{t('app.loading')}</p>
        <div className="mb-7" aria-hidden>
          <div className={`${block} mb-3 h-3 w-24`} />
          <div className={`${block} h-9 w-56 max-w-full`} />
        </div>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start" aria-hidden>
          <div className={`${block} h-[420px] min-w-0 flex-1`} />
          <div className="flex w-full flex-none flex-col gap-6 lg:w-80">
            <div className={`${block} h-40`} />
            <div className={`${block} h-56`} />
          </div>
        </div>
      </main>
    </div>
  );
}
