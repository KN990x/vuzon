import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { I18nContext } from './context';
import { createTranslator, persistLocale, resolveInitialLocale } from './locale';
import type { ExtraCatalogues, Locale } from './locale';

/**
 * Language state for the whole SPA.
 *
 * It also keeps `<html lang>` in sync: screen readers pick the voice from it, and it is
 * what makes the browser offer (or not offer) to translate the page. `index.html` ships
 * `lang="en"` so the very first paint already matches the default.
 *
 * `catalogues` adds a host's own messages per locale. The panel's keys always win, so a
 * host cannot silently reword the panel; it can only add.
 */
export function I18nProvider({
  children,
  catalogues,
}: {
  children: ReactNode;
  catalogues?: ExtraCatalogues;
}) {
  const [locale, setLocaleState] = useState<Locale>(resolveInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    persistLocale(next);
  }, []);

  const value = useMemo(
    () => ({ locale, setLocale, ...createTranslator(locale, catalogues?.[locale]) }),
    [locale, setLocale, catalogues],
  );

  return <I18nContext value={value}>{children}</I18nContext>;
}
