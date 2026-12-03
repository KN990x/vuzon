import { Fragment, useId } from 'react';
import type { ReactNode } from 'react';
import { Check, User } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n/context';
import { LOCALES } from '../i18n/locale';
import type { Locale } from '../i18n/locale';
import { useMenu } from '../lib/use-menu';
import { iconButtonClass } from './primitives';

/**
 * One entry of the header's account menu, supplied by the host.
 *
 * Only `key` and `label` are required, plus `onSelect` or `href`: the self-hosted panel's
 * three plain actions are still written exactly as before. The rest is for hosts with a
 * richer menu (vuzon's hosted service groups help, legal and session entries).
 */
export interface AccountMenuItem {
  /** Stable React key. */
  key: string;
  /** Already-translated label. */
  label: string;
  /** Runs after the menu closes. With `href`, it runs as the link is followed. */
  onSelect?: () => void;
  /**
   * Makes the entry a link. One to another origin opens in a new tab (which, in an
   * installed app, is the system browser) with `rel="noopener noreferrer"`.
   */
  href?: string;
  /** Leading icon (a lucide-react icon component). */
  icon?: LucideIcon;
  /** `danger` draws the entry in the destructive colour (e.g. "Delete my account"). */
  tone?: 'danger';
  /**
   * Group title, already translated. Consecutive entries with the same `group` are drawn
   * under that title as a labelled `role="group"`, with a divider above.
   */
  group?: string;
  /** Draws a divider above this entry (e.g. before "Sign out"). */
  separatorBefore?: boolean;
}

interface AccountMenuProps {
  items: AccountMenuItem[];
  /** Non-interactive context at the top of the menu (e.g. "Connected to Cloudflare"). */
  summary?: ReactNode;
  /** Non-interactive line at the bottom of the menu (e.g. the version). */
  footer?: ReactNode;
}

const LOCALE_LABEL_KEY = {
  en: 'language.en',
  es: 'language.es',
} as const;

/** Menu rows: 44 px tall on touch screens (pointer: coarse), the denser 36 px elsewhere. */
export const menuItemClass =
  'flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-[13px] no-underline '
  + 'transition-colors duration-200 hover:bg-white/[0.06] focus-visible:bg-white/[0.06] '
  + 'pointer-coarse:min-h-11';

const menuLabelClass =
  'px-3.5 pb-1 pt-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-cream/50';

function isExternal(href: string): boolean {
  if (!/^https?:\/\//i.test(href)) {
    return false;
  }
  try {
    return new URL(href).origin !== window.location.origin;
  } catch {
    return true;
  }
}

/** Splits the host items into runs: one per `group` title, one per ungrouped item. */
function toSections(items: AccountMenuItem[]) {
  const sections: { group?: string; items: AccountMenuItem[] }[] = [];
  for (const item of items) {
    const last = sections.at(-1);
    if (item.group !== undefined && last?.group === item.group) {
      last.items.push(item);
    } else {
      sections.push({ group: item.group, items: [item] });
    }
  }
  return sections;
}

/**
 * Account control in the header: one user button with the language first and then the
 * host's actions (in the self-hosted panel: password, username, sign out). Same open/close
 * mechanics as LanguageMenu — click outside and Escape.
 *
 * The language sits here rather than in its own header button: with a zone switcher on the
 * left, logo + switcher + refresh + account + GitHub + language did not fit a 390 px phone
 * (KN-255). It is a labelled `group` of `menuitemradio`, each with its own `lang`, so a
 * screen reader still hears which one is checked and pronounces "Español" in Spanish.
 *
 * `summary` and `footer` sit OUTSIDE the `role="menu"` element, in the same popup: a menu
 * may only contain items, groups and separators, and they are context, not choices.
 */
export function AccountMenu({ items, summary, footer }: AccountMenuProps) {
  const { locale, setLocale, t } = useI18n();
  const {
    open, toggle, onTriggerKeyDown, close, containerRef, triggerRef, menuRef,
  } = useMenu({
    // Open onto the checked language (the first items of the menu), as LanguageMenu does.
    initialFocus: () => LOCALES.indexOf(locale),
  });
  const menuId = useId();
  const groupIdPrefix = useId();
  const languageLabelId = useId();

  function choose(action: (() => void) | undefined) {
    // `close` parks focus on the trigger before the dialog mounts, so AccountDialog's
    // "restore previousActive" lands back on this button when the dialog closes.
    close();
    action?.();
  }

  function chooseLocale(next: Locale) {
    setLocale(next);
    close();
  }

  function renderItem(item: AccountMenuItem) {
    const Icon = item.icon;
    const className = `${menuItemClass} ${
      item.tone === 'danger'
        ? 'text-accent-dark hover:text-accent'
        : 'text-cream/75 hover:text-cream'
    }`;
    const content = (
      <>
        {Icon && <Icon size={15} strokeWidth={1.8} aria-hidden className="flex-none opacity-80" />}
        <span className="min-w-0">{item.label}</span>
      </>
    );
    if (item.href !== undefined) {
      const external = isExternal(item.href);
      return (
        <a
          role="menuitem"
          href={item.href}
          target={external ? '_blank' : undefined}
          rel={external ? 'noopener noreferrer' : undefined}
          className={className}
          // The browser follows the link; closing only tidies the menu away behind it.
          onClick={() => choose(item.onSelect)}
        >
          {content}
        </a>
      );
    }
    return (
      <button
        type="button"
        role="menuitem"
        className={className}
        onClick={() => choose(item.onSelect)}
      >
        {content}
      </button>
    );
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
          data-testid="account-menu"
          // Capped to the viewport: with every group of the hosted service the list is
          // taller than a landscape phone, and a fixed header cannot scroll it into view.
          // The cap leaves out the safe-area insets: under a notch the header (and so the
          // popup) starts lower, and the last rows must stay above the home indicator.
          className="glass glass-menu fade-in absolute right-0 top-11 z-50 flex max-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-max min-w-56 max-w-[min(20rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-panel pointer-coarse:top-12"
        >
          {summary !== undefined && (
            <div className="flex-none border-b border-white/[0.08] px-3.5 py-2.5 text-[12px] text-cream/70">
              {summary}
            </div>
          )}
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={t('header.account')}
            className="min-h-0 overflow-y-auto overscroll-contain py-1"
          >
            <div role="group" aria-labelledby={languageLabelId}>
              <div id={languageLabelId} className={menuLabelClass}>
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
                    className={`${menuItemClass} gap-2 ${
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
            {toSections(items).map((section, index) => {
              const first = section.items[0];
              if (first === undefined) {
                return null;
              }
              // The language group sits above, so the first host section always gets a
              // divider; after that, every group does, and loose items when they ask to.
              if (section.group === undefined) {
                return (
                  <Fragment key={first.key}>
                    {(index === 0 || first.separatorBefore) && (
                      <div role="separator" className="my-1 h-px bg-white/[0.08]" />
                    )}
                    {renderItem(first)}
                  </Fragment>
                );
              }
              const labelId = `${groupIdPrefix}-group-${index}`;
              return (
                <Fragment key={first.key}>
                  <div role="separator" className="my-1 h-px bg-white/[0.08]" />
                  <div role="group" aria-labelledby={labelId}>
                    <div id={labelId} className={menuLabelClass}>
                      {section.group}
                    </div>
                    {section.items.map((item) => (
                      <Fragment key={item.key}>{renderItem(item)}</Fragment>
                    ))}
                  </div>
                </Fragment>
              );
            })}
          </div>
          {footer !== undefined && (
            <div className="flex-none border-t border-white/[0.08] px-3.5 py-2 font-mono text-[10.5px] text-cream/50">
              {footer}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
