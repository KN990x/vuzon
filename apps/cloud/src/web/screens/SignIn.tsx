import { formErrorClass } from '@vuzon/panel'
import { useEffect, useRef, useState } from 'react'

import { useCloudI18n } from '../i18n'
import type { AuthError } from '../lib/session'
import { loadPublicConfig, mountTurnstile } from '../lib/turnstile'
import { AuthShell } from './AuthShell'

/** Link to /auth/login (full navigation: redirects to Cloudflare's consent). */
export function loginHref(returnTo?: string, turnstileToken?: string | null): string {
  const params = new URLSearchParams()
  if (returnTo && returnTo !== '/') params.set('return_to', returnTo)
  if (turnstileToken) params.set('cf_turnstile', turnstileToken)
  const query = params.toString()
  return query ? `/auth/login?${query}` : '/auth/login'
}

/**
 * No session. No marketing: logo, "Sign in with Cloudflare" and links to vuzon.cc. If the Worker
 * requires Turnstile, the button waits for the widget to provide its token.
 */
export function SignIn({ returnTo, authError }: { returnTo?: string; authError?: AuthError | null }) {
  const { tc } = useCloudI18n()
  const widget = useRef<HTMLDivElement>(null)
  const [siteKey, setSiteKey] = useState<string | null>(null)
  const [token, setToken] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    // Without config (network error), the button stays: if the Worker requires Turnstile, it says so with `challenge`.
    loadPublicConfig().then(
      (config) => alive && setSiteKey(config.turnstileSiteKey),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!siteKey || !widget.current) return
    let remove: (() => void) | null = null
    let alive = true
    mountTurnstile(widget.current, siteKey, setToken).then(
      (unmount) => (alive ? (remove = unmount) : unmount()),
      () => {},
    )
    return () => {
      alive = false
      remove?.()
    }
  }, [siteKey])

  const waiting = Boolean(siteKey) && !token
  return (
    <AuthShell>
      <h1 className="m-0 mb-3 text-[15px] font-semibold tracking-[-0.02em]">{tc('cloud.signin.title')}</h1>
      <p className="m-0 mb-6 text-[13px] leading-relaxed text-cream/75">{tc('cloud.signin.lead')}</p>
      {authError && (
        <p className={`${formErrorClass} mb-5`} role="alert" data-testid="auth-error">
          {tc(`cloud.authError.${authError}`)}
        </p>
      )}
      {siteKey && <div ref={widget} className="mb-4 flex justify-center" data-testid="turnstile" />}
      <a
        href={waiting ? undefined : loginHref(returnTo, token)}
        aria-disabled={waiting || undefined}
        // Solid primary button (accent on ink), not the outline pill: it is the screen's only
        // action. At least 44 px tall on any screen.
        className={`flex min-h-11 w-full cursor-pointer items-center justify-center rounded-full bg-accent px-5 text-[13.5px] font-semibold text-ink no-underline transition-colors duration-200 hover:bg-accent-dark focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-accent ${waiting ? 'pointer-events-none opacity-50' : ''}`}
        data-testid="signin"
      >
        {tc('cloud.signin.button')}
      </a>
    </AuthShell>
  )
}
