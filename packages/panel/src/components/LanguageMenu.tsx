import { useId } from 'react';
import { Languages } from 'lucide-react';
import { useI18n } from '../i18n/context';
import { LOCALES } from '../i18n/locale';
import { useMenu } from '../lib/use-menu';
import { useLocaleLabel } from '../i18n/locale-label';
import { LanguageOptions } from './LanguageOptions';
import { iconButtonClass } from './primitives';

/**
 * Language switcher in the header.
 *
 * A menu rather than a two-state toggle: a toggle stops being readable the moment a
 * third language appears, and it never shows which language is currently active.
 */
export function LanguageMenu() {
  const { locale, t } = useI18n();
  const {
    open, toggle, onTriggerKeyDown, close, containerRef, triggerRef, menuRef,
  } = useMenu({
    // Open onto the language that is actually selected. In a `menuitemradio` group,
    // landing on the first item announces "English, not checked" when Spanish is active.
    initialFocus: () => LOCALES.indexOf(locale),
  });
  const menuId = useId();

  const currentLabel = useLocaleLabel()(locale);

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
        title={t('header.languageCurrent', { language: currentLabel })}
        aria-label={t('header.languageCurrent', { language: currentLabel })}
      >
        <Languages size={17} />
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={t('header.language')}
          className="glass glass-menu fade-in absolute right-0 top-11 z-50 min-w-36 overflow-hidden rounded-panel py-1"
        >
          <LanguageOptions onChoose={close} />
        </div>
      )}
    </div>
  );
}
