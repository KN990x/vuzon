import { pillButtonClass } from '@vuzon/panel'

import { useCloudI18n } from '../../i18n'
import type { ManagedZone, RoutingState } from '../../lib/cloud-api'
import { AuthShell } from '../AuthShell'
import { ApiErrorLine, quietActionClass, StepHeader } from './parts'

/** A page of the zone in the Cloudflare dashboard. */
function dashboardUrl(zone: ManagedZone, page: 'email/routing/overview' | 'dns/records'): string {
  return `https://dash.cloudflare.com/${encodeURIComponent(zone.accountId)}/${encodeURIComponent(zone.name)}/${page}`
}

/**
 * Enable Email Routing. If the domain already receives mail at another provider (foreign MX),
 * Cloudflare refuses until those records are gone: the hosts are listed, with the way to its DNS.
 * If the user unticked `zone-settings.write` when authorizing, vuzon cannot enable it: it offers to
 * re-authorize, or to enable it in Cloudflare and check again.
 */
export function EnableRouting({
  zone,
  routing,
  onEnable,
  onRecheck,
  busy,
  error,
}: {
  zone: ManagedZone
  routing: RoutingState
  onEnable: () => void
  onRecheck: () => void
  busy: boolean
  error: unknown
}) {
  const { tc } = useCloudI18n()
  const hosts = [...new Set(routing.foreignMx.map((record) => record.content))].join(', ')
  if (!routing.hasPermission) {
    return (
      <AuthShell>
        <StepHeader step={2} title={tc('cloud.onboarding.routing.title', { domain: zone.name })} lead={tc('cloud.onboarding.routing.lead')} />
        <div className="mb-5 rounded-[10px] border border-accent-dark/40 bg-accent-dark/10 px-3 py-3" data-testid="routing-permission">
          <h2 className="m-0 mb-1.5 text-[13px] font-semibold text-cream">{tc('cloud.onboarding.routing.permissionTitle')}</h2>
          <p className="m-0 text-[12.5px] leading-relaxed text-cream/80">{tc('cloud.onboarding.routing.permissionLead')}</p>
        </div>
        <a href="/auth/login" className={`${pillButtonClass} block w-full py-2.5 text-center no-underline`}>
          {tc('cloud.onboarding.routing.reauthorize')}
        </a>
        <a href={dashboardUrl(zone, 'email/routing/overview')} target="_blank" rel="noreferrer" className={`${quietActionClass} mt-2 block no-underline`}>
          {tc('cloud.onboarding.routing.dashboard')}
        </a>
        <button type="button" className={quietActionClass} disabled={busy} onClick={onRecheck}>
          {tc('cloud.onboarding.routing.recheck')}
        </button>
      </AuthShell>
    )
  }
  if (routing.foreignMx.length > 0) {
    return (
      <AuthShell>
        <StepHeader step={2} title={tc('cloud.onboarding.routing.title', { domain: zone.name })} lead={tc('cloud.onboarding.routing.lead')} />
        <div className="mb-5 rounded-[10px] border border-accent-dark/40 bg-accent-dark/10 px-3 py-3" data-testid="foreign-mx">
          <h2 className="m-0 mb-1.5 text-[13px] font-semibold text-cream">{tc('cloud.onboarding.routing.foreignTitle')}</h2>
          <p className="m-0 text-[12.5px] leading-relaxed text-cream/80">{tc('cloud.onboarding.routing.foreignLead', { hosts })}</p>
        </div>
        <a href={dashboardUrl(zone, 'dns/records')} target="_blank" rel="noreferrer" className={`${pillButtonClass} block w-full py-2.5 text-center no-underline`}>
          {tc('cloud.onboarding.routing.foreignDns')}
        </a>
        <button type="button" className={`${quietActionClass} mt-2`} disabled={busy} onClick={onRecheck}>
          {tc('cloud.onboarding.routing.foreignRecheck')}
        </button>
      </AuthShell>
    )
  }
  return (
    <AuthShell>
      <StepHeader step={2} title={tc('cloud.onboarding.routing.title', { domain: zone.name })} lead={tc('cloud.onboarding.routing.lead')} />
      <ApiErrorLine error={error} />
      <button
        type="button"
        className={`${pillButtonClass} w-full py-2.5 disabled:cursor-not-allowed disabled:opacity-50`}
        disabled={busy}
        onClick={onEnable}
      >
        {tc('cloud.onboarding.routing.enable')}
      </button>
    </AuthShell>
  )
}
