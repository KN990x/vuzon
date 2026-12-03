import { Fragment, useId } from 'react';
import { Check, User } from 'lucide-react';
import { useI18n } from '../i18n/context';
import { LOCALES } from '../i18n/locale';
import type { Locale } from '../i18n/locale';
import { useMenu } from '../lib/use-menu';
import { iconButtonClass } from './primitives';

/** One entry of the header's account menu, supplied by the host. */
export interface AccountMenuItem {
  /** Stable React key. */
  key: string;
  /** Already-translated label. */
  label: string;
  onSelect: () => void;
  /** Draws a divider above this entry (e.g. before "Sign out"). */
  separatorBefore?: boolean;
}

interface AccountMenuProps {
  items: AccountMenuItem[];
}

const LOCALE_LABEL_KEY = {
  en: 'language.en',
  es: 'language.es',
} as const;

const menuItemClass =
  'flex w-full cursor-pointer items-center px-3.5 py-2 text-left text-[13px] '
  + 'text-cream/75 transition-colors duration-200 hover:bg-white/[0.06] hover:text-cream';

/**
 * Account control in the header: one user button with the language first and then the
 * host's actions (in the self-hosted panel: password, username, sign out). Same open/close
 * mechanics as LanguageMenu — click outside and Escape.
 *
 * The language sits here rather than in its own header button: with a zone switcher on the
 * left, logo + switcher + refresh + account + GitHub + language did not fit a 390 px phone
 * (KN-255). It is a labelled `group` of `menuitemradio`, each with its own `lang`, so a
 * screen reader still hears which one is checked and pronounces "Español" in Spanish.
 */
export function AccountMenu({ items }: AccountMenuProps) {
  const { locale, setLocale, t } = useI18n();
  const {
    open, toggle, onTriggerKeyDown, close, containerRef, triggerRef, menuRef,
  } = useMenu({
    // Open onto the checked language (the first items of the menu), as LanguageMenu does.
    initialFocus: () => LOCALES.indexOf(locale),
  });
  const menuId = useId();
  const languageLabelId = useId();

  function choose(action: () => void) {
    // `close` parks focus on the trigger before the dialog mounts, so AccountDialog's
    // "restore previousActive" lands back on this button when the dialog closes.
    close();
    action();
  }

  function chooseLocale(next: Locale) {
    setLocale(next);
    close();
  }

  return (
    <div ref={containerRef} className="relative flex">
      <button
        ref={triggerRef}
        type="button"
        className={iconButtonClass}
        onClick={toggle}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={t('header.account')}
        aria-label={t('header.account')}
      >
        <User size={17} />
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={t('header.account')}
          className="glass glass-menu fade-in absolute right-0 top-11 z-50 min-w-48 overflow-hidden rounded-panel py-1"
        >
          <div role="group" aria-labelledby={languageLabelId}>
            <div
              id={languageLabelId}
              className="px-3.5 pb-1 pt-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-cream/50"
            >
              {t('header.language')}
            </div>
            {LOCALES.map((option) => {
              const active = option === locale;
              return (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  lang={option}
                  onClick={() => chooseLocale(option)}
                  className={`flex w-full cursor-pointer items-center gap-2 px-3.5 py-2 text-left text-[13px] transition-colors duration-200 hover:bg-white/[0.06] ${
                    active ? 'text-accent' : 'text-cream/75 hover:text-cream'
                  }`}
                >
                  <span className="flex size-3.5 flex-none items-center justify-center">
                    {active && <Check size={13} aria-hidden />}
                  </span>
                  {t(LOCALE_LABEL_KEY[option])}
                </button>
              );
            })}
          </div>
          {items.map((item, index) => (
            <Fragment key={item.key}>
              {/* The language group sits above, so the first host item always gets a divider. */}
              {(index === 0 || item.separatorBefore) && (
                <div className="my-1 h-px bg-white/[0.08]" aria-hidden />
              )}
              <button
                type="button"
                role="menuitem"
                className={menuItemClass}
                onClick={() => choose(item.onSelect)}
              >
                {item.label}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
