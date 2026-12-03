import { formErrorClass, translateApiError } from '@vuzon/panel'
import type { ReactNode } from 'react'

import { useCloudI18n } from '../../i18n'

/** The onboarding screens: current step, title and explanation (inside `AuthShell`). */
export function StepHeader({ step, title, lead }: { step?: number; title: string; lead: ReactNode }) {
  const { tc } = useCloudI18n()
  return (
    <>
      {step !== undefined && (
        <p className="m-0 mb-2 font-mono text-[11px] uppercase tracking-[0.14em] text-cream/65">
          {tc('cloud.onboarding.step', { current: step, total: ONBOARDING_STEPS })}
        </p>
      )}
      <h1 className="m-0 mb-3 text-[15px] font-semibold tracking-[-0.02em]">{title}</h1>
      <p className="m-0 mb-6 text-[13px] leading-relaxed text-cream/75">{lead}</p>
    </>
  )
}

/** Domain → Email Routing → destination → first alias. */
export const ONBOARDING_STEPS = 4

/** API error translated by its `code` (never Cloudflare's text). */
export function ApiErrorLine({ error }: { error: unknown }) {
  const i18n = useCloudI18n()
  if (!error) return null
  return (
    <p className={`${formErrorClass} mb-5`} role="alert">
      {translateApiError(i18n, error)}
    </p>
  )
}

/** Secondary link or text button, understated. */
export const quietActionClass = 'w-full cursor-pointer bg-transparent py-2 text-center text-[12.5px] text-cream/70 hover:text-cream'

export const CLOUDFLARE_DASHBOARD = 'https://dash.cloudflare.com/'
