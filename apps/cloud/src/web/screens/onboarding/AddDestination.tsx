import { ApiError, authFieldClass, isVerifiedStatus, pillButtonClass, UnauthorizedError } from '@vuzon/panel'
import type { Destination } from '@vuzon/panel'
import { useEffect, useId, useState } from 'react'
import type { FormEvent } from 'react'

import { useCloudI18n } from '../../i18n'
import { addressStatus, createAddress, listAddresses } from '../../lib/cloud-api'
import type { ManagedZone } from '../../lib/cloud-api'
import { AuthShell } from '../AuthShell'
import { ApiErrorLine, quietActionClass, StepHeader } from './parts'

/** Delay between checks: fast at first (the user usually has their inbox open). */
const POLL_DELAYS_MS = [2_000, 3_000, 5_000, 8_000, 13_000, 20_000, 30_000]
/** After this, automatic checking stops; the "Check again" button remains. */
const POLL_GIVE_UP_MS = 10 * 60 * 1000

/** Verified as the panel sees it (`isVerifiedStatus`: every shape Cloudflare returns it in). */
export const isVerified = (destination: Destination) => isVerifiedStatus(destination.verified)

/**
 * The destination mailbox: Cloudflare sends it a verification email and this screen waits (with
 * backoff) for the user to click the link. With a destination already pending, it starts waiting.
 */
export function AddDestination({
  zone,
  initialPending,
  onVerified,
  onUnauthorized,
}: {
  zone: ManagedZone
  initialPending: Destination | null
  onVerified: (destination: Destination) => void
  onUnauthorized: (code?: string) => void
}) {
  const { tc } = useCloudI18n()
  const inputId = useId()
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState<Destination | null>(initialPending)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [stalled, setStalled] = useState(false)
  // Bumped to restart the wait ("Check again").
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (!pending) return undefined
    let cancelled = false
    let timer: number | undefined
    const started = Date.now()
    let attempt = 0
    setStalled(false)

    const tick = async () => {
      try {
        const status = await addressStatus(zone.id, pending.id)
        if (cancelled) return
        if (status.verified) {
          onVerified({ id: status.id, email: status.email, verified: true })
          return
        }
      } catch (caught) {
        if (cancelled) return
        if (caught instanceof UnauthorizedError) return onUnauthorized(caught.code)
        if (caught instanceof ApiError && caught.code === 'dest.not_found') {
          setPending(null)
          return
        }
        // A network or Cloudflare failure does not stop the wait: retry at the next interval.
      }
      if (Date.now() - started >= POLL_GIVE_UP_MS) {
        setStalled(true)
        return
      }
      schedule()
    }
    const schedule = () => {
      const delay = POLL_DELAYS_MS[Math.min(attempt, POLL_DELAYS_MS.length - 1)]
      attempt += 1
      timer = window.setTimeout(() => void tick(), delay)
    }
    schedule()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [pending, round, zone.id, onVerified, onUnauthorized])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    const wanted = email.trim()
    try {
      setPending(await createAddress(zone.id, wanted))
    } catch (caught) {
      if (caught instanceof UnauthorizedError) return onUnauthorized(caught.code)
      // Already in their account: continue with that one (verified or pending).
      if (caught instanceof ApiError && caught.code === 'dest.duplicate') {
        const existing = (await listAddresses(zone.id).catch(() => [])).find((item) => item.email.toLowerCase() === wanted.toLowerCase())
        if (existing) {
          if (isVerified(existing)) onVerified(existing)
          else setPending(existing)
          return
        }
      }
      setError(caught)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell>
      <StepHeader step={3} title={tc('cloud.onboarding.destination.title')} lead={tc('cloud.onboarding.destination.lead')} />
      <ApiErrorLine error={error} />
      {pending ? (
        <div data-testid="destination-pending">
          <p className="m-0 mb-5 text-[13px] leading-relaxed text-cream" role="status">
            {stalled ? tc('cloud.onboarding.destination.stalled') : tc('cloud.onboarding.destination.waiting', { email: pending.email })}
          </p>
          <button type="button" className={`${pillButtonClass} w-full py-2.5`} onClick={() => setRound((value) => value + 1)}>
            {tc('cloud.onboarding.destination.check')}
          </button>
          <button type="button" className={`${quietActionClass} mt-2`} onClick={() => setPending(null)}>
            {tc('cloud.onboarding.destination.other')}
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor={inputId} className="font-mono text-[11px] uppercase tracking-[0.14em] text-cream/70">
            {tc('cloud.onboarding.destination.label')}
          </label>
          <input
            id={inputId}
            type="email"
            required
            autoComplete="email"
            className={authFieldClass}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button type="submit" className={`${pillButtonClass} mt-2 w-full py-2.5`} disabled={busy}>
            {tc('cloud.onboarding.destination.submit')}
          </button>
        </form>
      )}
    </AuthShell>
  )
}
