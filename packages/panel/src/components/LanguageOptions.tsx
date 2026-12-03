import { Check } from 'lucide-react';
import { useI18n } from '../i18n/context';
import { LOCALES } from '../i18n/locale';
import type { Locale } from '../i18n/locale';
import { menuItemClass } from './primitives';

const LOCALE_LABEL_KEY = {
  en: 'language.en',
  es: 'language.es',
} as const;

/** The name of a language, in the current one ("Spanish" / "Español"). */
export function useLocaleLabel() {
  const { t } = useI18n();
  return (locale: Locale) => t(LOCALE_LABEL_KEY[locale]);
}

/**
 * The language rows of every language menu (header, account menu, a host's own picker).
 *
 * Each row is a `menuitemradio` with `aria-checked`, and carries its own `lang` so a screen
 * reader pronounces "Español" in Spanish while the rest of the page is English. The rows are
 * `menuItemClass`: 44 px tall on touch screens.
 */
export function LanguageOptions({ onChoose }: { onChoose: (locale: Locale) => void }) {
  const { locale, setLocale } = useI18n();
  const label = useLocaleLabel();
  return LOCALES.map((option) => {
    const active = option === locale;
    return (
      <button
        key={option}
        type="button"
        role="menuitemradio"
        aria-checked={active}
        lang={option}
        onClick={() => {
          setLocale(option);
          onChoose(option);
        }}
        className={`${menuItemClass} ${active ? 'text-accent' : 'text-cream/75 hover:text-cream'}`}
      >
        <span className="flex size-3.5 flex-none items-center justify-center">
          {active && <Check size={13} aria-hidden />}
        </span>
        {label(option)}
      </button>
    );
  });
}
