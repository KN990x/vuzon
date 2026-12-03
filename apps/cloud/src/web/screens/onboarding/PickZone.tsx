import type { CloudflareZone } from '../../lib/cloud-api'
import { useCloudI18n } from '../../i18n'
import { AuthShell } from '../AuthShell'
import { ApiErrorLine, CLOUDFLARE_DASHBOARD, quietActionClass, StepHeader } from './parts'

/** Choose which zone of their Cloudflare to manage. Ones already added open directly. */
export function PickZone({
  zones,
  onPick,
  onCancel,
  busy,
  error,
}: {
  zones: CloudflareZone[]
  onPick: (zone: CloudflareZone) => void
  onCancel?: () => void
  busy: boolean
  error: unknown
}) {
  const { tc } = useCloudI18n()
  return (
    <AuthShell>
      <StepHeader step={onCancel ? undefined : 1} title={tc('cloud.onboarding.pick.title')} lead={tc('cloud.onboarding.pick.lead')} />
      <ApiErrorLine error={error} />
      <ul className="m-0 mb-4 flex list-none flex-col gap-2 p-0" aria-label={tc('cloud.onboarding.pick.title')}>
        {zones.map((zone) => (
          <li key={zone.id}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(zone)}
              className="flex w-full cursor-pointer items-center justify-between rounded-[10px] border border-cream/20 bg-white/[0.04] px-3 py-2.5 text-left font-mono text-[13px] text-cream transition-colors duration-200 hover:border-cream/40 hover:bg-white/[0.07] disabled:cursor-wait"
            >
              <span>{zone.name}</span>
              {zone.added && <span className="text-[11px] uppercase tracking-[0.14em] text-cream/65">{tc('cloud.onboarding.pick.added')}</span>}
            </button>
          </li>
        ))}
      </ul>
      <a href={CLOUDFLARE_DASHBOARD} target="_blank" rel="noreferrer" className={`${quietActionClass} block`}>
        {tc('cloud.onboarding.pick.missing')}
      </a>
      {onCancel && (
        <button type="button" className={quietActionClass} onClick={onCancel}>
          {tc('cloud.onboarding.pick.cancel')}
        </button>
      )}
    </AuthShell>
  )
}
