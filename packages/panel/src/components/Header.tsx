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
}

export function Header({
  loading,
  onRefresh,
  start,
  accountMenuItems,
}: HeaderProps) {
  const { t } = useI18n();
  // The language lives in the account menu when there is one; the GitHub link, in the footer.
  // That leaves refresh and one menu on the right, so the header fits a 390 px phone (KN-255).
  const hasAccountMenu = accountMenuItems !== undefined && accountMenuItems.length > 0;

  return (
    <header className="glass glass-header fixed inset-x-0 top-0 z-50 flex h-16 items-center gap-4 px-6">
      <span className="flex items-center gap-2.5">
        <VuzonMark size={26} />
        <span className="text-xl font-bold tracking-[-0.045em] text-cream">vuzon</span>
      </span>
      {start}
      <div className="ml-auto flex items-center gap-2">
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
        {hasAccountMenu ? <AccountMenu items={accountMenuItems} /> : <LanguageMenu />}
      </div>
    </header>
  );
}
