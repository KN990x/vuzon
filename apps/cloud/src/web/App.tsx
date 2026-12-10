import { formErrorClass, PanelSkeleton, pillButtonClass } from '@vuzon/panel'
import { useCallback, useEffect, useState } from 'react'

import { Notice } from './components/Notice'
import { useCloudI18n } from './i18n'
import { currentPath, deleteAccount, disconnect, loadSession, logout, stateForUnauthorized, takeAuthError } from './lib/session'
import type { AuthError, SessionState } from './lib/session'
import { AuthShell } from './screens/AuthShell'
import { Reconnect } from './screens/Reconnect'
import { SignIn } from './screens/SignIn'
import { lastZone, Workspace } from './screens/Workspace'

type View = SessionState | { kind: 'loading' } | { kind: 'error' }

/**
 * SPA root: picks the screen from `GET /api/me`.
 *   401 `auth.unauthorized` → SignIn · 401 `auth.reconnect_required` → Reconnect · 200 → Workspace
 *   (onboarding or panel). A later 401, from any screen, comes back here the same way.
 */
export function App() {
  const { tc } = useCloudI18n()
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [authError] = useState<AuthError | null>(() => takeAuthError())
  const [notice, setNotice] = useState<string | null>(null)
  const [authErrorDismissed, setAuthErrorDismissed] = useState(false)
  const [returnTo] = useState(() => currentPath())

  const refresh = useCallback(() => {
    setView({ kind: 'loading' })
    loadSession().then(setView, () => setView({ kind: 'error' }))
  }, [])

  useEffect(refresh, [refresh])

  const signOut = useCallback(() => {
    // A failed logout (offline) still leaves the screen: the cookie expires on its own.
    logout()
      .catch(() => undefined)
      .finally(() => setView({ kind: 'signed-out' }))
  }, [])

  const unauthorized = useCallback((code?: string) => setView(stateForUnauthorized(code)), [])

  // @change A failed disconnect no longer shows the sign-in screen as if it had worked: it reloads the
  // session like a failed deletion (still connected → the panel, to retry; cookie gone → sign-in).
  const disconnectAccount = useCallback(() => {
    disconnect()
      .then(({ revoked }) => {
        setNotice(revoked ? null : tc('cloud.account.disconnectedNotRevoked'))
        setView({ kind: 'signed-out' })
      })
      .catch(refresh)
  }, [tc, refresh])

  const deleteMyAccount = useCallback(() => {
    deleteAccount()
      .then(({ revoked }) => {
        setNotice(tc(revoked ? 'cloud.account.deleted' : 'cloud.account.deletedNotRevoked'))
        setView({ kind: 'signed-out' })
      })
      // A failure (network, 429) leaves the session as it was: it reloads and can be retried.
      .catch(refresh)
  }, [tc, refresh])

  switch (view.kind) {
    case 'loading':
      // Someone who already had a domain open almost always returns to the panel: show its skeleton,
      // without the "Loading…" card in between (Workspace keeps the same skeleton until the panel paints).
      if (lastZone() !== null) return <PanelSkeleton />
      return (
        <AuthShell>
          <p className="m-0 text-[13px] text-cream/75" role="status">
            {tc('cloud.loading')}
          </p>
        </AuthShell>
      )
    case 'error':
      return (
        <AuthShell>
          <p className={`${formErrorClass} mb-5`} role="alert">
            {tc('cloud.loadError')}
          </p>
          <button type="button" onClick={refresh} className={`${pillButtonClass} w-full py-2.5`}>
            {tc('cloud.retry')}
          </button>
        </AuthShell>
      )
    case 'signed-out':
      return (
        <>
          <SignIn returnTo={returnTo} authError={authError} />
          {notice && <Notice message={notice} onClose={() => setNotice(null)} />}
        </>
      )
    case 'reconnect':
      return <Reconnect returnTo={returnTo} authError={authError} onSignOut={signOut} onDeleteAccount={deleteMyAccount} />
    case 'signed-in':
      return (
        <>
          <Workspace onUnauthorized={unauthorized} onSignOut={signOut} onDisconnect={disconnectAccount} onDeleteAccount={deleteMyAccount} />
          {/* Re-authorizing from inside (e.g. the Email Routing permission) and something failed. */}
          {authError && !authErrorDismissed && (
            <Notice message={tc(`cloud.authError.${authError}`)} tone="alert" testId="auth-error" onClose={() => setAuthErrorDismissed(true)} />
          )}
        </>
      )
  }
}
