import { formErrorClass, pillButtonClass } from '@vuzon/panel'
import { useState } from 'react'

import { DeleteAccountDialog } from '../components/DeleteAccountDialog'
import { useCloudI18n } from '../i18n'
import type { AuthError } from '../lib/session'
import { loginHref } from './SignIn'
import { AuthShell } from './AuthShell'

/**
 * The Cloudflare connection is no longer valid (revoked or invalid refresh): re-authorize (with the
 * same Cloudflare account: with another one, it comes back here with `auth_error=mismatch`). Whoever
 * revoked access to leave vuzon can delete their account here.
 */
export function Reconnect({
  returnTo,
  authError,
  onSignOut,
  onDeleteAccount,
}: {
  returnTo?: string
  authError?: AuthError | null
  onSignOut: () => void
  onDeleteAccount: () => void
}) {
  const { tc } = useCloudI18n()
  const [confirming, setConfirming] = useState(false)
  return (
    <AuthShell>
      <h1 className="m-0 mb-3 text-[15px] font-semibold tracking-[-0.02em]">{tc('cloud.reconnect.title')}</h1>
      <p className="m-0 mb-6 text-[13px] leading-relaxed text-cream/75">{tc('cloud.reconnect.lead')}</p>
      {authError && (
        <p className={`${formErrorClass} mb-5`} role="alert" data-testid="auth-error">
          {tc(`cloud.authError.${authError}`)}
        </p>
      )}
      <a href={loginHref(returnTo)} className={`${pillButtonClass} flex w-full justify-center py-2.5`} data-testid="reconnect">
        {tc('cloud.reconnect.button')}
      </a>
      <button
        type="button"
        onClick={onSignOut}
        className="mt-3 w-full cursor-pointer bg-transparent py-2 text-[12.5px] text-cream/70 hover:text-cream"
      >
        {tc('cloud.account.signOut')}
      </button>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="w-full cursor-pointer bg-transparent py-2 text-[12.5px] text-cream/70 hover:text-cream"
      >
        {tc('cloud.account.delete')}
      </button>
      {confirming && (
        <DeleteAccountDialog
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            onDeleteAccount()
          }}
        />
      )}
    </AuthShell>
  )
}
