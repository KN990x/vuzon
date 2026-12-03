import { LOCALES, menuItemClass, useI18n, useMenu } from '@vuzon/panel'
import type { Locale } from '@vuzon/panel'
import { Check, Globe } from 'lucide-react'
import { useId } from 'react'

const LABEL_KEY = { en: 'language.en', es: 'language.es' } as const

/**
 * Language picker on the screens without the panel (sign-in, onboarding): a globe with the code
 * ("EN", "ES") instead of the icon-only `LanguageMenu`, which on phones was not recognised as the
 * language. Same menu (`useMenu`, `menuItemClass` rows) and the same accessible text as the panel's.
 *
 * It lives in the app because only its screens use it; if vuzon self-hosted wanted it on its login,
 * it would move to @vuzon/panel.
 */
export function LanguagePill() {
  const { locale, setLocale, t } = useI18n()
  const menuId = useId()
  const { open, toggle, onTriggerKeyDown, close, containerRef, triggerRef, menuRef } = useMenu({
    initialFocus: () => LOCALES.indexOf(locale),
  })
  const current = t(LABEL_KEY[locale])

  const choose = (next: Locale) => {
    setLocale(next)
    close()
  }

  return (
    <div ref={containerRef} className="relative flex">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={t('header.languageCurrent', { language: current })}
        className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-cream/20 bg-white/[0.03] px-3 font-mono text-[11.5px] tracking-[0.08em] text-cream/80 transition-colors duration-200 hover:border-cream/40 hover:text-cream pointer-coarse:min-h-11"
      >
        <Globe size={14} aria-hidden className="flex-none" />
        {/* Name from content rather than `aria-label`: that way it includes the visible code ("EN"),
            as WCAG 2.5.3 requires (axe, label-content-name-mismatch). */}
        <span className="sr-only">{t('header.languageCurrent', { language: current })}, </span>
        <span>{locale.toUpperCase()}</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={t('header.language')}
          className="glass glass-menu fade-in absolute right-0 top-11 z-50 min-w-40 overflow-hidden rounded-panel py-1 pointer-coarse:top-12"
        >
          {LOCALES.map((option) => {
            const active = option === locale
            return (
              <button
                key={option}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                lang={option}
                onClick={() => choose(option)}
                className={`${menuItemClass} ${active ? 'text-accent' : 'text-cream/75 hover:text-cream'}`}
              >
                <span className="flex size-3.5 flex-none items-center justify-center">{active && <Check size={13} aria-hidden />}</span>
                {t(LABEL_KEY[option])}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
