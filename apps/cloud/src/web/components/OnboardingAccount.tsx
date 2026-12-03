import { createContext, useContext, useState } from 'react'
import type { ReactNode } from 'react'

import { useCloudI18n } from '../i18n'
import { DeleteAccountDialog } from './DeleteAccountDialog'

type AccountActions = { onSignOut: () => void; onDeleteAccount: () => void }

/**
 * Account actions in the onboarding footer: someone who has not reached the panel (and its account
 * menu) yet can still sign out or delete their account. `Workspace` provides it only to the
 * onboarding steps; `AuthShell` renders the footer when present.
 */
const OnboardingAccountContext = createContext<AccountActions | null>(null)

export function OnboardingAccountProvider({ value, children }: { value: AccountActions; children: ReactNode }) {
  return <OnboardingAccountContext.Provider value={value}>{children}</OnboardingAccountContext.Provider>
}

const footerActionClass = 'cursor-pointer bg-transparent p-0 text-[12px] text-cream/70 hover:text-cream'

export function OnboardingAccountFooter() {
  const actions = useContext(OnboardingAccountContext)
  const { tc } = useCloudI18n()
  const [confirming, setConfirming] = useState(false)
  if (!actions) return null
  return (
    <div className="mt-6 flex justify-center gap-5 border-t border-cream/10 pt-4" data-testid="onboarding-account">
      <button type="button" className={footerActionClass} onClick={actions.onSignOut}>
        {tc('cloud.account.signOut')}
      </button>
      <button type="button" className={footerActionClass} onClick={() => setConfirming(true)}>
        {tc('cloud.account.delete')}
      </button>
      {confirming && (
        <DeleteAccountDialog
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            actions.onDeleteAccount()
          }}
        />
      )}
    </div>
  )
}
