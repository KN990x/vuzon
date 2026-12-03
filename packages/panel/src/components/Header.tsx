import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n/context';
import { iconButtonClass, VuzonMark } from './primitives';
import { AccountMenu } from './AccountMenu';
import type { AccountMenuItem } from './AccountMenu';
import { LanguageMenu } from './LanguageMenu';

interface HeaderProps {
  loading: boolean;
  onRefresh: () => void;
  /** Host content right after the logo (DashboardSlots.headerStart). */
  start?: ReactNode;
  /** Account menu entries (DashboardSlots.accountMenuItems); none, no menu. */
  accountMenuItems?: AccountMenuItem[];
  /** Context at the top of the account menu (DashboardSlots.accountSummary). */
  accountSummary?: ReactNode;
  /** Line at the bottom of the account menu (DashboardSlots.accountMenuFooter). */
  accountMenuFooter?: ReactNode;
}

export function Header({
  loading,
  onRefresh,
  start,
  accountMenuItems,
  accountSummary,
  accountMenuFooter,
}: HeaderProps) {
  const { t } = useI18n();
  // The language lives in the account menu when there is one; the GitHub link, in the footer.
  // That leaves refresh and one menu on the right, so the header fits a 390 px phone (KN-255).
  const hasAccountMenu = accountMenuItems !== undefined && accountMenuItems.length > 0;

  return (
    // `safe-header` (theme.css) sets the height and the side padding: under a notch
    // (viewport-fit=cover, an installed app) the bar grows by the top inset and keeps its
    // controls clear of it.
    <header className="safe-header glass glass-header fixed inset-x-0 top-0 z-50 flex items-center gap-3 sm:gap-4">
      <span className="flex flex-none items-center gap-2.5">
        <VuzonMark size={26} />
        {/* With a host control beside it (a zone switcher), the wordmark gives way on a
            phone: the mark alone still says which app this is. */}
        <span className={`text-xl font-bold tracking-[-0.045em] text-cream ${start ? 'hidden sm:inline' : ''}`}>
          vuzon
        </span>
      </span>
      {start}
      <div className="ml-auto flex flex-none items-center gap-1 sm:gap-2">
        <button
          type="button"
          className={iconButtonClass}
          onClick={onRefresh}
          disabled={loading}
          title={t('header.refresh')}
          aria-label={t('header.refresh')}
        >
          <RefreshCw size={17} className={loading ? 'animate-spin' : undefined} />
        </button>
        {hasAccountMenu
          ? <AccountMenu items={accountMenuItems} summary={accountSummary} footer={accountMenuFooter} />
          : <LanguageMenu />}
      </div>
    </header>
  );
}
