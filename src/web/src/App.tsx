import { useEffect, useRef, useState } from 'react';
import {
  apiRequest,
  createHttpPanelApi,
  Dashboard,
  LanguageMenu,
  pillButtonClass,
  translateApiError,
  UnauthorizedError,
  useI18n,
} from '@vuzon/panel';
import type { DashboardHandle, MessageKey, Profile } from '@vuzon/panel';
import { sessionAfterUnauthorized } from './lib/session';
import { AccountDialog } from './components/AccountDialog';
import type { AccountChangeKind } from './components/AccountDialog';
import { Login } from './screens/Login';
import { Setup } from './screens/Setup';

/** The self-hosted server mounts the panel API at /api (see @vuzon/core's contract). */
const panelApi = createHttpPanelApi({ base: '/api' });

type Session = 'checking' | 'setup' | 'anon' | 'authed' | 'error';

/**
 * Login is a state of the SPA: if GET /api/me answers 401 the login screen is shown;
 * if it answers 200, the panel. There are no server-side redirects.
 * A network failure or 5xx does NOT end the session: a retry is offered instead.
 *
 * The same 401 carries `auth.setup_required` while the server has no credentials yet, and
 * that is what selects the first-install wizard — no extra endpoint to ask "are you
 * configured?", just the call the panel already made.
 */
export default function App() {
  const i18n = useI18n();
  const { t } = i18n;
  const [session, setSession] = useState<Session>('checking');
  // Kept from the session check that authorised the panel, so Dashboard does not flash an
  // empty domain (and cannot create aliases) while a second GET /api/me is in flight.
  const [profile, setProfile] = useState<Profile | null>(null);
  // One-shot message handed to the login screen. Losing the setup race used to drop the
  // user straight onto an unexplained login form: the wizard 409s, App re-checks, the
  // re-check answers a plain 401, and the reason they were moved never reached the screen.
  const [loginNotice, setLoginNotice] = useState<MessageKey | null>(null);
  const [accountMode, setAccountMode] = useState<AccountChangeKind | null>(null);
  const dashboardRef = useRef<DashboardHandle>(null);
  const loggingOutRef = useRef(false);

  useEffect(() => {
    if (session !== 'checking') {
      return;
    }

    let cancelled = false;
    apiRequest<Profile>('/api/me')
      .then((value) => {
        if (!cancelled) {
          setProfile(value);
          setSession('authed');
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProfile(null);
        if (!(err instanceof UnauthorizedError)) {
          setSession('error');
          return;
        }
        setSession(sessionAfterUnauthorized(err.code));
      });

    return () => {
      cancelled = true;
    };
  }, [session]);

  if (session === 'checking') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-ink font-mono text-cream/70">
        {/* `sr-only` heading: the screen is a single status line, but a page with no
            heading at all leaves a screen-reader user with nothing to orient by. */}
        <h1 className="sr-only">{t('app.loading')}</h1>
        <p role="status" className="m-0 text-[13px] uppercase tracking-[0.22em]">
          {t('app.loading')}
        </p>
      </main>
    );
  }

  if (session === 'error') {
    return (
      <main className="relative flex min-h-screen flex-col items-center justify-center gap-5 bg-ink px-6 font-sans text-cream">
        {/* Login and Setup both offer the switcher; this screen is where a user is most
            likely to be stuck, and it was the one place they could not change language. */}
        <div className="absolute right-5 top-5">
          <LanguageMenu />
        </div>
        <h1 className="sr-only">{t('app.sessionCheckFailed')}</h1>
        <p role="alert" className="m-0 text-center font-mono text-[13px] text-cream/70">
          {t('app.sessionCheckFailed')}
        </p>
        <button type="button" className={pillButtonClass} onClick={() => setSession('checking')}>
          {t('app.retry')}
        </button>
      </main>
    );
  }

  if (session === 'setup') {
    return (
      <Setup
        onSuccess={() => {
          setLoginNotice(null);
          setSession('checking');
        }}
        onAlreadyConfigured={() => {
          setLoginNotice('error.setup.already_done');
          setSession('checking');
        }}
      />
    );
  }

  if (session === 'anon') {
    return (
      <Login
        onSuccess={() => {
          setLoginNotice(null);
          setSession('checking');
        }}
        onSetupRequired={() => {
          setLoginNotice(null);
          setSession('setup');
        }}
        notice={loginNotice}
        onNoticeDismiss={() => setLoginNotice(null)}
      />
    );
  }

  if (!profile) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-ink font-mono text-cream/70">
        <h1 className="sr-only">{t('app.loading')}</h1>
        <p role="status" className="m-0 text-[13px] uppercase tracking-[0.22em]">
          {t('app.loading')}
        </p>
      </main>
    );
  }

  // Any 401 from the panel, the account dialog or logout: back to whatever the code says.
  function handleUnauthorized(code?: string) {
    setAccountMode(null);
    const next = sessionAfterUnauthorized(code);
    // The setup-race notice is one-shot. Leaving it set meant a later logout
    // remounted Login still explaining a claim that had already happened.
    if (next === 'anon') {
      setLoginNotice(null);
    }
    setSession(next);
  }

  async function logout() {
    // A plain guard is enough to stop the second click from firing another POST; the
    // panel is about to be replaced by the login screen either way.
    if (loggingOutRef.current) {
      return;
    }
    loggingOutRef.current = true;
    try {
      await apiRequest('/api/logout', 'POST');
    } catch {
      // The cookie may still be live, but there is nothing the user can do about it from
      // here and the panel is about to be replaced by the login screen either way.
    } finally {
      loggingOutRef.current = false;
    }
    handleUnauthorized();
  }

  return (
    <>
      <Dashboard
        ref={dashboardRef}
        api={panelApi}
        profile={profile}
        onUnauthorized={handleUnauthorized}
        slots={{
          accountMenuItems: [
            { key: 'password', label: t('account.password.title'), onSelect: () => setAccountMode('password') },
            { key: 'username', label: t('account.username.title'), onSelect: () => setAccountMode('username') },
            { key: 'logout', label: t('header.logout'), onSelect: () => void logout(), separatorBefore: true },
          ],
        }}
      />
      {accountMode !== null && (
        <AccountDialog
          mode={accountMode}
          currentUsername={profile.username}
          onClose={() => setAccountMode(null)}
          onUnauthorized={handleUnauthorized}
          onChanged={(kind) => {
            setAccountMode(null);
            dashboardRef.current?.notify(
              kind === 'username' ? t('account.username.done') : t('account.password.done'),
            );
            if (kind === 'username') {
              apiRequest<Profile>('/api/me')
                .then((value) => {
                  setProfile(value || { rootDomain: '', username: '' });
                })
                // The rename already landed; only the displayed copy is stale. Say so
                // instead of leaving the old name on screen with no explanation.
                .catch((err: unknown) => {
                  if (err instanceof UnauthorizedError) {
                    handleUnauthorized(err.code);
                    return;
                  }
                  dashboardRef.current?.notify(t('dashboard.status.profileError', {
                    message: translateApiError(i18n, err),
                  }));
                });
            }
          }}
        />
      )}
    </>
  );
}
