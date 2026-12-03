import { VuzonMark } from '@vuzon/panel'
import type { ReactNode } from 'react'

import { LanguagePill } from '../components/LanguagePill'
import { OnboardingAccountFooter } from '../components/OnboardingAccount'
import { useCloudI18n } from '../i18n'
import { siteLinks } from '../lib/links'

/**
 * Centered card for the screens without the panel (sign in, reconnect, loading, onboarding). On the
 * onboarding steps it also carries the footer with "Sign out" and "Delete my account". `wide` gives
 * more room to screens with lists (the domain purchase: results and prices).
 *
 * On mobile: `dvh` height (no jump from the browser bar), margins that respect the notch and the
 * installed app's home indicator, and 44 px tall links on touch screens.
 *
 * Links to vuzon.cc open separately (`target=_blank`, like the account menu ones): in the installed
 * app that is the system browser, and the app does not navigate itself away to another site.
 *
 * @change Fixes the four links breaking into loose rows on mobile, for symmetric rows like the
 * vuzon.cc footer. They are pills in a 2 × 2 grid
 * (and 4 across on the wide card), with the same stroke as the website and panel footer pills.
 */
const linkClass =
  'flex min-w-0 items-center justify-center truncate rounded-full border border-cream/12 bg-accent/[0.02] px-1.5 py-1.5 text-cream/70 transition-colors duration-200 hover:border-accent/35 hover:bg-accent/[0.07] hover:text-accent focus-visible:border-accent/35 focus-visible:text-accent pointer-coarse:min-h-11'
const external = { target: '_blank', rel: 'noopener noreferrer' } as const

export function AuthShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { tc, locale } = useCloudI18n()
  return (
    <main className="fade-in flex min-h-dvh items-center justify-center bg-ink pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] font-sans text-cream">
      <div className={`glass relative w-full rounded-panel p-6 sm:p-8 ${wide ? 'max-w-xl' : 'max-w-sm'}`}>
        <div className="mb-7 flex items-center gap-3">
          <span className="flex items-center gap-2.5">
            <VuzonMark size={28} />
            <span className="text-xl font-bold tracking-[-0.045em]">{tc('cloud.name')}</span>
          </span>
          <span className="ml-auto">
            <LanguagePill />
          </span>
        </div>
        {children}
        <OnboardingAccountFooter />
        <nav className={`mt-6 grid grid-cols-2 gap-2 font-mono text-[11px] ${wide ? 'sm:grid-cols-4' : ''}`}>
          <a className={linkClass} href={siteLinks.demo(locale)} {...external}>
            {tc('cloud.signin.demo')}
          </a>
          <a className={linkClass} href={siteLinks.docs(locale)} {...external}>
            {tc('cloud.signin.docs')}
          </a>
          <a className={linkClass} href={siteLinks.privacy(locale)} {...external}>
            {tc('cloud.signin.privacy')}
          </a>
          <a className={linkClass} href={siteLinks.terms(locale)} {...external}>
            {tc('cloud.signin.terms')}
          </a>
        </nav>
      </div>
    </main>
  )
}
