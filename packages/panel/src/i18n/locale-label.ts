import { useI18n } from './context';
import type { Locale } from './locale';

const LOCALE_LABEL_KEY = {
  en: 'language.en',
  es: 'language.es',
} as const;

/** The name of a language, in the current one ("Spanish" / "Español"). */
export function useLocaleLabel() {
  const { t } = useI18n();
  return (locale: Locale) => t(LOCALE_LABEL_KEY[locale]);
}
