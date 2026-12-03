import { pillButtonClass } from '@vuzon/panel'

import { useCloudI18n } from '../../i18n'
import { AuthShell } from '../AuthShell'
import { CLOUDFLARE_DASHBOARD, quietActionClass, StepHeader } from './parts'

/** Their Cloudflare account has no zones: add a domain there or buy one from here. */
export function NoZones({ onRetry, onBuy, busy }: { onRetry: () => void; onBuy: () => void; busy: boolean }) {
  const { tc } = useCloudI18n()
  return (
    <AuthShell>
      <StepHeader step={1} title={tc('cloud.onboarding.noZones.title')} lead={tc('cloud.onboarding.noZones.lead')} />
      <a href={CLOUDFLARE_DASHBOARD} target="_blank" rel="noreferrer" className={`${pillButtonClass} flex w-full justify-center py-2.5`}>
        {tc('cloud.onboarding.noZones.cloudflare')}
      </a>
      <button type="button" className={`${quietActionClass} mt-3`} onClick={onBuy} disabled={busy} data-testid="no-zones-buy">
        {tc('cloud.onboarding.noZones.buy')}
      </button>
      <button type="button" className={quietActionClass} onClick={onRetry} disabled={busy} data-testid="no-zones-retry">
        {tc('cloud.onboarding.noZones.retry')}
      </button>
    </AuthShell>
  )
}
