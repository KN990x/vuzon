import { useI18n } from '../i18n/context';
import type { MessageKey } from '../i18n/en';
import { translateApiError } from '../i18n/api-errors';
import { pillButtonClass } from './primitives';

/** One failed endpoint of the last refresh, kept untranslated so it follows the switcher. */
export interface LoadFailure {
  labelKey: MessageKey;
  error: unknown;
}

/**
 * A partial load used to live only in the 5 s toast; once it expired the user was left with an
 * apparently empty panel and no explanation. This stays on screen, with a retry, until a refresh
 * succeeds — which is also why failures are translated here, at render, and never stored as text.
 */
export function LoadFailureBanner({
  failures,
  retrying,
  onRetry,
}: {
  failures: LoadFailure[];
  retrying: boolean;
  onRetry: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  if (failures.length === 0) {
    return null;
  }
  return (
    <div
      role="alert"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-card bg-accent-dark/10 px-4 py-3"
    >
      <p className="m-0 min-w-0 font-mono text-xs text-accent-dark">
        {t('dashboard.status.partialLoad', {
          details: failures
            .map(({ labelKey, error }) => `${t(labelKey)}: ${translateApiError(i18n, error)}`)
            .join(' · '),
        })}
      </p>
      <button type="button" className={pillButtonClass} disabled={retrying} onClick={onRetry}>
        {t('app.retry')}
      </button>
    </div>
  );
}
