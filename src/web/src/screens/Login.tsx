import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import {
  apiRequest,
  authFieldClass,
  fieldLabelClass,
  formErrorClass,
  LanguageMenu,
  pillButtonClass,
  useI18n,
  VuzonMark,
} from '@vuzon/panel';
import type { MessageKey } from '@vuzon/panel';
import { buildLoginErrorMessage } from '../lib/login-error';
import { sessionAfterUnauthorized } from '../lib/session';

interface LoginProps {
  onSuccess: () => void;
  /**
   * `POST /api/login` with an empty store answers 409 `auth.setup_required` (not 401).
   * That is the documented password-reset path after deleting `auth.json`: staying on
   * this form with a translated message still hid the wizard until a full reload.
   */
  onSetupRequired: () => void;
  /**
   * One-shot explanation for why the user is looking at this screen (today: they lost the
   * setup race). Held as a key, not as text, so it follows the language switcher like
   * every other message here.
   */
  notice?: MessageKey | null;
  onNoticeDismiss?: () => void;
}

export function Login({
  onSuccess,
  onSetupRequired,
  notice = null,
  onNoticeDismiss,
}: LoginProps) {
  const i18n = useI18n();
  const { t, tRaw } = i18n;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  // The raw error is kept, not its text: translating at render time means the message
  // follows the language switcher instead of freezing in whatever locale was active
  // when it failed.
  const [error, setError] = useState<unknown>(null);
  const [fieldIssue, setFieldIssue] = useState<'username.required' | 'password.required' | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setError(null);
    if (!username.trim()) {
      setFieldIssue('username.required');
      return;
    }
    if (!password.trim()) {
      setFieldIssue('password.required');
      return;
    }
    setFieldIssue(null);
    setSubmitting(true);
    try {
      // 400 (Zod), 401 (credentials) and 429 (rate limit) arrive carrying the server's
      // error code, which buildLoginErrorMessage turns into localised copy.
      await apiRequest('/api/login', 'POST', { username, password });
      onSuccess();
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
        ? err.code
        : undefined;
      if (sessionAfterUnauthorized(code) === 'setup') {
        onSetupRequired();
        return;
      }
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  const errorId = useId();
  const errorMessage = fieldIssue !== null
    ? (tRaw(`error.issue.${fieldIssue}`) ?? '')
    : error === null ? '' : buildLoginErrorMessage(i18n, error);

  return (
    <main className="fade-in flex min-h-dvh items-center justify-center bg-ink px-6 font-sans text-cream">
      <div className="glass relative w-full max-w-sm rounded-panel p-8">
        <div className="mb-7 flex items-center gap-3">
          <span className="flex items-center gap-2.5">
            <VuzonMark size={28} />
            <span className="text-xl font-bold tracking-[-0.045em]">vuzon</span>
          </span>
          {/* The switcher is on the login screen too: the language must be reachable
              before signing in, not only from the panel header. */}
          <span className="ml-auto">
            <LanguageMenu />
          </span>
        </div>

        {/* The screen had no heading at all, unlike the setup wizard. A page with zero
            headings gives a screen-reader user nothing to navigate by and no announcement
            of what they landed on. */}
        <h1 className="m-0 mb-6 text-[15px] font-semibold tracking-[-0.02em]">
          {t('login.title')}
        </h1>

        {notice && (
          <p
            role="status"
            className="m-0 mb-5 rounded-[10px] bg-cream/[0.06] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-cream/80"
          >
            {t(notice)}
          </p>
        )}

        <form
          className="flex flex-col gap-4"
          onSubmit={handleSubmit}
          noValidate
          // The notice explains a past event; once the user starts typing it is no longer
          // what they are doing, and it must not outlive this visit to the screen.
          onInput={onNoticeDismiss}
        >
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>
              {t('login.username')}
            </span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoFocus
              aria-invalid={errorMessage ? true : undefined}
              aria-describedby={errorMessage ? errorId : undefined}
              className={authFieldClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>
              {t('login.password')}
            </span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              aria-invalid={errorMessage ? true : undefined}
              aria-describedby={errorMessage ? errorId : undefined}
              className={authFieldClass}
            />
          </label>
          {errorMessage && (
            <p id={errorId} className={formErrorClass} role="alert">
              {errorMessage}
            </p>
          )}
          <button type="submit" className={`${pillButtonClass} mt-1 py-2.5`} disabled={submitting}>
            {submitting ? t('login.submitting') : t('login.submit')}
          </button>
        </form>
      </div>
    </main>
  );
}
