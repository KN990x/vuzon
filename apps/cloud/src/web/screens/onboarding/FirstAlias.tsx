import { authFieldClass, pillButtonClass, UnauthorizedError } from '@vuzon/panel'
import { useId, useState } from 'react'
import type { FormEvent } from 'react'

import { useCloudI18n } from '../../i18n'
import { createForwardAlias } from '../../lib/cloud-api'
import type { ManagedZone } from '../../lib/cloud-api'
import { AuthShell } from '../AuthShell'
import { ApiErrorLine, quietActionClass, StepHeader } from './parts'

/** The first alias, to the just-verified destination. Can be skipped. */
export function FirstAlias({
  zone,
  destination,
  onDone,
  onUnauthorized,
}: {
  zone: ManagedZone
  destination: string
  onDone: () => void
  onUnauthorized: (code?: string) => void
}) {
  const { tc } = useCloudI18n()
  const inputId = useId()
  const [localPart, setLocalPart] = useState('')
  const [created, setCreated] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await createForwardAlias(zone.id, localPart.trim(), destination)
      setCreated(`${localPart.trim()}@${zone.name}`)
    } catch (caught) {
      if (caught instanceof UnauthorizedError) return onUnauthorized(caught.code)
      setError(caught)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell>
      <StepHeader step={4} title={tc('cloud.onboarding.alias.title')} lead={tc('cloud.onboarding.alias.lead', { email: destination })} />
      <ApiErrorLine error={error} />
      {created ? (
        <>
          <p className="m-0 mb-5 text-[13px] leading-relaxed text-cream" role="status" data-testid="alias-created">
            {tc('cloud.onboarding.alias.created', { alias: created, email: destination })}
          </p>
          <button type="button" className={`${pillButtonClass} w-full py-2.5`} onClick={onDone}>
            {tc('cloud.onboarding.alias.open')}
          </button>
        </>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor={inputId} className="font-mono text-[11px] uppercase tracking-[0.14em] text-cream/70">
            {tc('cloud.onboarding.alias.label')}
          </label>
          <div className="flex items-center gap-2">
            <input
              id={inputId}
              required
              autoComplete="off"
              spellCheck={false}
              className={`${authFieldClass} min-w-0 flex-1`}
              value={localPart}
              onChange={(event) => setLocalPart(event.target.value)}
            />
            <span className="font-mono text-[13px] text-cream/75">@{zone.name}</span>
          </div>
          <button type="submit" className={`${pillButtonClass} mt-2 w-full py-2.5`} disabled={busy}>
            {tc('cloud.onboarding.alias.submit')}
          </button>
          <button type="button" className={quietActionClass} onClick={onDone}>
            {tc('cloud.onboarding.alias.skip')}
          </button>
        </form>
      )}
    </AuthShell>
  )
}
