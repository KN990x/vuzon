import { formErrorClass } from '@vuzon/panel'
import { useCloudI18n } from '../i18n'
import type { AuthError } from '../lib/session'
import { AuthShell } from './AuthShell'

/** Link to /auth/login (full navigation: redirects to Cloudflare's consent). */
export function loginHref(returnTo?: string): string {
  const params = new URLSearchParams()
  if (returnTo && returnTo !== '/') params.set('return_to', returnTo)
  const query = params.toString()
  return query ? `/auth/login?${query}` : '/auth/login'
}

/** No session. No marketing: logo, "Sign in with Cloudflare" and links to vuzon.cc. */
export function SignIn({ returnTo, authError }: { returnTo?: string; authError?: AuthError | null }) {
  const { tc } = useCloudI18n()
  return (
    <AuthShell>
      <h1 className="m-0 mb-3 text-[15px] font-semibold tracking-[-0.02em]">{tc('cloud.signin.title')}</h1>
      <p className="m-0 mb-6 text-[13px] leading-relaxed text-cream/75">{tc('cloud.signin.lead')}</p>
      {authError && (
        <p className={`${formErrorClass} mb-5`} role="alert" data-testid="auth-error">
          {tc(`cloud.authError.${authError}`)}
        </p>
      )}
      <a
        href={loginHref(returnTo)}
        // Solid primary button (accent on ink), not the outline pill: it is the screen's only
        // action. At least 44 px tall on any screen.
        className="flex min-h-11 w-full cursor-pointer items-center justify-center rounded-full bg-accent px-5 text-[13.5px] font-semibold text-ink no-underline transition-colors duration-200 hover:bg-accent-dark focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-accent"
        data-testid="signin"
      >
        {tc('cloud.signin.button')}
      </a>
    </AuthShell>
  )
}
