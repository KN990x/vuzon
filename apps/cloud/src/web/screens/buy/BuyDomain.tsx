import { ApiError, authFieldClass, pillButtonClass, translateApiError, UnauthorizedError } from '@vuzon/panel'
import { ChevronDown, LoaderCircle } from 'lucide-react'
import type { FormEvent } from 'react'
import { useCallback, useEffect, useId, useState } from 'react'

import { useCloudI18n } from '../../i18n'
import {
  formatPrice,
  paymentInfoUrl,
  purchaseStatus,
  quoteDomain,
  recentPurchases,
  registerDomain,
  registrarAccounts,
  REGISTRATION_AGREEMENT_URL,
  registrationsUrl,
  searchDomains,
  UPGRADE_URL,
} from '../../lib/registrar'
import type { DomainOffer, Purchase, RegistrarAccount, UpgradeResult } from '../../lib/registrar'
import { Callout } from '../../components/Callout'
import { useBackStep } from '../../lib/back-step'
import { AuthShell } from '../AuthShell'
import { ApiErrorLine, quietActionClass, StepHeader } from '../onboarding/parts'

// Buy a domain with Cloudflare Registrar: permission → search → confirm → in progress → done.
// The Worker makes the purchase exactly once (see src/worker/registrar/purchases.ts); here we only
// poll the status. If the page is closed midway, the in-progress purchase resumes on return.
type Step =
  | { kind: 'loading' }
  | { kind: 'load-failed' }
  | { kind: 'permission' }
  | { kind: 'no-account' }
  | { kind: 'search' }
  | { kind: 'confirm'; purchase: Purchase }
  | { kind: 'progress'; purchase: Purchase }
  | { kind: 'done'; purchase: Purchase }
  | { kind: 'failed'; purchase: Purchase }

/** Delays between status polls: fast at first, then every 30 s. */
const POLL_DELAYS_MS = [2_000, 3_000, 5_000, 8_000, 13_000, 20_000, 30_000]
/** After this long, warn that it is slow (but keep polling). */
const POLL_SLOW_MS = 5 * 60_000
/**
 * @change After this long, stop polling from this page: the daily cron and the next visit (which
 * resumes the purchase) take over. Without it, a forgotten tab polled every 30 s forever.
 */
const POLL_MAX_MS = 30 * 60_000

/** Cloudflare waits for the user to do something in its dashboard: polling will not move it. */
const needsAction = (purchase: Purchase) => purchase.state === 'pending' && purchase.errorCode === 'registrar.action_required'

const inFlight = (purchase: Purchase) =>
  purchase.state === 'pending' || purchase.state === 'unknown' || (purchase.state === 'succeeded' && !purchase.zoneId)

/** The answer never arrived (or not from vuzon): the purchase may have gone out or not. */
const outcomeLost = (caught: unknown): boolean => caught instanceof ApiError && (caught.status === 0 || caught.status >= 500)

/** What vuzon cannot fix is fixed in the Cloudflare dashboard: the relevant link. */
function dashboardFix(code: string | undefined, accountId: string): { href: string; label: 'payment' | 'registrations' } | null {
  if (code === 'registrar.payment_method_missing' || code === 'registrar.payment_failed') return { href: paymentInfoUrl(accountId), label: 'payment' }
  if (code === 'registrar.contact_missing' || code === 'registrar.agreement_required') return { href: registrationsUrl(accountId), label: 'registrations' }
  return null
}

export function BuyDomain({
  upgrade,
  onBought,
  onCancel,
  onUnauthorized,
}: {
  upgrade: UpgradeResult | null
  onBought: (zoneId: string) => void
  onCancel?: () => void
  onUnauthorized: (code?: string) => void
}) {
  const i18n = useCloudI18n()
  const { tc, locale } = i18n
  const [step, setStep] = useState<Step>({ kind: 'loading' })
  const [accounts, setAccounts] = useState<RegistrarAccount[]>([])
  const [accountId, setAccountId] = useState('')
  const [query, setQuery] = useState('')
  const [offers, setOffers] = useState<DomainOffer[] | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  /** What is waiting on the network: the search or a domain's price (to show it in the right place). */
  const [waiting, setWaiting] = useState<{ kind: 'search' } | { kind: 'quote'; domain: string } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [slow, setSlow] = useState(false)
  /** Goes up to poll again from the start. */
  const [pollRound, setPollRound] = useState(0)
  const queryId = useId()
  const hintId = useId()
  const accountFieldId = useId()
  const agreementId = useId()

  // System "back" on the confirm step: returns to the search, like its "Choose another
  // domain" button. Once the purchase is sent it stays (the result arrives anyway and renders its step):
  // `false` restores the entry, and a second "back" does not leave a half-sent purchase either.
  useBackStep(step.kind === 'confirm', () => {
    if (busy) return false
    setError(null)
    setStep({ kind: 'search' })
  })

  const price = (amount: string, currency: string) => formatPrice(amount, currency, locale)

  /** 401 signs out; without the Registrar permission, go request it; everything else, on screen. */
  const fail = useCallback(
    (caught: unknown) => {
      if (caught instanceof UnauthorizedError) return onUnauthorized(caught.code)
      if (caught instanceof ApiError && caught.code === 'registrar.scope_missing') return setStep({ kind: 'permission' })
      setError(caught)
    },
    [onUnauthorized],
  )

  /** The step of a purchase that was submitted, by its state. */
  const follow = useCallback((purchase: Purchase) => {
    if (purchase.state === 'succeeded' && purchase.zoneId) setStep({ kind: 'done', purchase })
    else if (purchase.state === 'failed') setStep({ kind: 'failed', purchase })
    else setStep({ kind: 'progress', purchase })
  }, [])

  const load = useCallback(async () => {
    setStep({ kind: 'loading' })
    setError(null)
    try {
      const access = await registrarAccounts()
      if (!access.hasPermission) return setStep({ kind: 'permission' })
      setAccounts(access.accounts)
      setAccountId((current) => current || (access.accounts[0]?.id ?? ''))
      if (!access.accounts.length) return setStep({ kind: 'no-account' })
      // A half-finished purchase (the page was closed or reloaded): resume it.
      const pending = (await recentPurchases()).find(inFlight)
      setStep(pending ? { kind: 'progress', purchase: pending } : { kind: 'search' })
    } catch (caught) {
      fail(caught)
      // @change Without the accounts there is nothing to search in: offer a retry, not an empty form.
      setStep((current) => (current.kind === 'loading' ? { kind: 'load-failed' } : current))
    }
  }, [fail])

  useEffect(() => {
    void load()
  }, [load])

  // In progress: poll the status with growing delays until it finishes.
  const progressId = step.kind === 'progress' ? step.purchase.id : null
  useEffect(() => {
    if (!progressId) return
    let cancelled = false
    let attempt = 0
    let timer = 0
    const started = Date.now()
    setSlow(false)
    const schedule = () => {
      const delay = POLL_DELAYS_MS[Math.min(attempt, POLL_DELAYS_MS.length - 1)]
      attempt += 1
      timer = window.setTimeout(() => void tick(), delay)
    }
    const tick = async () => {
      try {
        const purchase = await purchaseStatus(progressId)
        if (cancelled) return
        follow(purchase)
        if (!inFlight(purchase) || needsAction(purchase)) return
      } catch (caught) {
        if (cancelled) return
        if (caught instanceof UnauthorizedError) return onUnauthorized(caught.code)
        // Network or Cloudflare down for a moment: keep waiting.
      }
      const elapsed = Date.now() - started
      if (elapsed >= POLL_SLOW_MS) setSlow(true)
      if (elapsed < POLL_MAX_MS) schedule()
    }
    schedule()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [progressId, pollRound, follow, onUnauthorized])

  async function search(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setWaiting({ kind: 'search' })
    setError(null)
    try {
      setOffers(await searchDomains(accountId, query.trim()))
    } catch (caught) {
      fail(caught)
    } finally {
      setBusy(false)
      setWaiting(null)
    }
  }

  async function choose(domain: string) {
    setBusy(true)
    setWaiting({ kind: 'quote', domain })
    setError(null)
    try {
      const purchase = await quoteDomain(accountId, domain)
      setAgreed(false)
      setStep({ kind: 'confirm', purchase })
    } catch (caught) {
      fail(caught)
    } finally {
      setBusy(false)
      setWaiting(null)
    }
  }

  /** Price again (new purchase in `quoted`): after a price change or fixing the payment. */
  async function requote(purchase: Purchase) {
    setBusy(true)
    setError(null)
    try {
      const requoted = await quoteDomain(purchase.accountId, purchase.domain)
      setAgreed(false)
      setStep({ kind: 'confirm', purchase: requoted })
    } catch (caught) {
      fail(caught)
    } finally {
      setBusy(false)
    }
  }

  async function buy(event: FormEvent, purchase: Purchase) {
    event.preventDefault()
    if (!agreed || busy) return
    setBusy(true)
    setError(null)
    try {
      follow(await registerDomain(purchase.id))
    } catch (caught) {
      // The purchase may have gone out: never show an error without asking how it stands.
      if (outcomeLost(caught)) {
        const current = await purchaseStatus(purchase.id).catch(() => null)
        if (current && current.state !== 'quoted') return follow(current)
      }
      // Another tab is already buying it: follow that one.
      if (caught instanceof ApiError && caught.code === 'registrar.in_progress') {
        const other = (await recentPurchases().catch(() => [])).find((item) => item.domain === purchase.domain && inFlight(item))
        if (other) return setStep({ kind: 'progress', purchase: other })
      }
      fail(caught)
    } finally {
      setBusy(false)
    }
  }

  const upgradeNotice =
    upgrade && upgrade !== 'granted' ? (
      <Callout tone={upgrade === 'cancelled' ? 'info' : 'warning'} role="alert" testId="upgrade-notice" className="mb-5">
        {tc(`cloud.buy.upgrade.${upgrade}`)}
      </Callout>
    ) : null

  const back = onCancel ? (
    <button type="button" className={`${quietActionClass} mt-2`} onClick={onCancel}>
      {tc('cloud.buy.cancel')}
    </button>
  ) : null

  switch (step.kind) {
    case 'loading':
      return (
        <AuthShell>
          <p className="m-0 text-[13px] text-cream/75" role="status">
            {tc('cloud.loading')}
          </p>
        </AuthShell>
      )
    case 'load-failed':
      return (
        <AuthShell wide>
          <ApiErrorLine error={error} />
          <button type="button" className={`${pillButtonClass} w-full py-2.5`} onClick={() => void load()}>
            {tc('cloud.retry')}
          </button>
          {back}
        </AuthShell>
      )
    case 'permission':
      return (
        <AuthShell wide>
          <StepHeader title={tc('cloud.buy.permission.title')} lead={tc('cloud.buy.permission.lead')} />
          {upgradeNotice}
          <a href={UPGRADE_URL} className={`${pillButtonClass} block w-full py-2.5 text-center no-underline`}>
            {tc('cloud.buy.permission.button')}
          </a>
          {back}
        </AuthShell>
      )
    case 'no-account':
      return (
        <AuthShell wide>
          <StepHeader title={tc('cloud.buy.noAccountTitle')} lead={tc('cloud.buy.noAccount')} />
          {back}
        </AuthShell>
      )
    case 'search':
      return (
        <AuthShell wide>
          <StepHeader title={tc('cloud.buy.search.title')} lead={tc('cloud.buy.search.lead')} />
          {upgradeNotice}
          <ApiErrorLine error={error} />
          <form onSubmit={search} className="mb-4 flex flex-col gap-3">
            {accounts.length > 1 && (
              <>
                <label htmlFor={accountFieldId} className="font-mono text-[11px] uppercase tracking-[0.14em] text-cream/70">
                  {tc('cloud.buy.search.account')}
                </label>
                <div className="relative">
                  <select
                    id={accountFieldId}
                    className={`${authFieldClass} w-full cursor-pointer appearance-none pr-9`}
                    value={accountId}
                    onChange={(event) => {
                      setAccountId(event.target.value)
                      setOffers(null)
                    }}
                  >
                    {accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name ?? account.id}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={15} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-cream/60" />
                </div>
              </>
            )}
            <label htmlFor={queryId} className="font-mono text-[11px] uppercase tracking-[0.14em] text-cream/70">
              {tc('cloud.buy.search.label')}
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id={queryId}
                type="search"
                required
                minLength={2}
                maxLength={63}
                autoComplete="off"
                spellCheck={false}
                placeholder={tc('cloud.buy.search.placeholder')}
                aria-describedby={hintId}
                className={`${authFieldClass} min-w-0 flex-1`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <button type="submit" className={`${pillButtonClass} flex shrink-0 items-center justify-center gap-2 px-5 py-2.5`} disabled={busy}>
                {waiting?.kind === 'search' && <LoaderCircle size={14} aria-hidden className="animate-spin" />}
                {tc(waiting?.kind === 'search' ? 'cloud.buy.search.searching' : 'cloud.buy.search.submit')}
              </button>
            </div>
            <p id={hintId} className="m-0 text-[12px] leading-relaxed text-cream/60">
              {tc('cloud.buy.search.hint')}
            </p>
          </form>
          {offers && !offers.length && (
            <p className="m-0 mb-4 text-[13px] text-cream/75" role="status">
              {tc('cloud.buy.search.empty')}
            </p>
          )}
          {offers && offers.length > 0 && (
            <ul className="m-0 mb-4 flex list-none flex-col gap-2 p-0" aria-label={tc('cloud.buy.search.results')}>
              {offers.map((offer) => {
                const quoting = waiting?.kind === 'quote' && waiting.domain === offer.name
                const dimmed = waiting?.kind === 'quote' && !quoting
                return (
                  <li key={offer.name} className={`transition-opacity duration-200 ${dimmed ? 'opacity-45' : ''}`}>
                    {offer.available && offer.price ? (
                      <button
                        type="button"
                        disabled={busy}
                        aria-busy={quoting || undefined}
                        onClick={() => void choose(offer.name)}
                        aria-label={tc('cloud.buy.search.choose', { domain: offer.name })}
                        className={`group flex w-full cursor-pointer items-center justify-between gap-3 rounded-[12px] border px-3.5 py-3 text-left font-mono text-[13px] text-cream transition-colors duration-200 hover:border-accent/50 hover:bg-white/[0.07] disabled:cursor-wait ${
                          quoting ? 'border-accent/50 bg-white/[0.07]' : 'border-cream/20 bg-white/[0.04]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="truncate">{offer.name}</span>
                          <span className="shrink-0 rounded-full bg-positive/15 px-2 py-0.5 font-sans text-[10.5px] font-medium uppercase tracking-[0.08em] text-positive">
                            {tc('cloud.buy.search.available')}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-[12px] text-cream/85">
                          {quoting ? (
                            <>
                              <LoaderCircle size={13} aria-hidden className="animate-spin text-accent" />
                              <span className="font-sans">{tc('cloud.buy.search.quoting')}</span>
                            </>
                          ) : (
                            tc('cloud.buy.search.perYear', { price: price(offer.price.registration, offer.price.currency) })
                          )}
                        </span>
                      </button>
                    ) : (
                      <div className="flex w-full items-center justify-between gap-3 rounded-[12px] border border-cream/10 px-3.5 py-3 font-mono text-[13px] text-cream/55">
                        <span className="truncate line-through decoration-cream/30">{offer.name}</span>
                        <span className="shrink-0 text-right font-sans text-[11.5px] text-cream/65">
                          {translateApiError(i18n, { code: offer.reasonCode ?? 'registrar.unavailable' })}
                        </span>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {back}
        </AuthShell>
      )
    case 'confirm': {
      const { purchase } = step
      const code = error instanceof ApiError ? error.code : undefined
      const fix = dashboardFix(code, purchase.accountId)
      // After a registration error, the purchase is no longer valid: the price must be requested again.
      // Not if it never went out or nobody knows: pressing again is safe, the Worker buys it only once.
      const stale = Boolean(error) && !outcomeLost(error) && code !== 'registrar.daily_limit' && code !== 'rate_limit.api'
      const total = price(purchase.price.registration, purchase.price.currency)
      return (
        <AuthShell wide>
          <StepHeader title={tc('cloud.buy.confirm.title', { domain: purchase.domain })} lead={tc('cloud.buy.confirm.lead')} />
          <dl
            className="m-0 mb-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 rounded-[12px] border border-cream/15 bg-white/[0.03] px-4 py-3.5 text-[13px]"
            data-testid="buy-price"
          >
            <dt className="text-cream/70">{tc('cloud.buy.confirm.price')}</dt>
            <dd className="m-0 text-right font-mono text-cream">{total}</dd>
            <dt className="text-cream/70">{tc('cloud.buy.confirm.renewal')}</dt>
            <dd className="m-0 text-right font-mono text-cream">
              {tc('cloud.buy.confirm.renewalValue', { price: price(purchase.price.renewal, purchase.price.currency) })}
            </dd>
          </dl>
          <Callout className="mb-5">
            {tc('cloud.buy.confirm.charge')} {tc('cloud.buy.confirm.autoRenew')}
          </Callout>
          <ApiErrorLine error={error} />
          {fix && (
            <a href={fix.href} target="_blank" rel="noreferrer" className={`${quietActionClass} mb-3 block no-underline`} data-testid="buy-dashboard-fix">
              {tc(fix.label === 'payment' ? 'cloud.buy.confirm.payment' : 'cloud.buy.confirm.registrations')}
            </a>
          )}
          {stale ? (
            <button
              type="button"
              className={`${pillButtonClass} flex w-full items-center justify-center gap-2 py-2.5`}
              disabled={busy}
              onClick={() => void requote(purchase)}
            >
              {busy && <LoaderCircle size={14} aria-hidden className="animate-spin" />}
              {tc('cloud.buy.confirm.requote')}
            </button>
          ) : (
            <form onSubmit={(event) => void buy(event, purchase)} className="flex flex-col gap-4">
              <div className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-cream/85">
                <input
                  id={agreementId}
                  type="checkbox"
                  required
                  checked={agreed}
                  onChange={(event) => setAgreed(event.target.checked)}
                  className="mt-1 size-4 shrink-0 cursor-pointer accent-cream"
                />
                <label htmlFor={agreementId} className="cursor-pointer">
                  {tc('cloud.buy.confirm.agreement')}{' '}
                  <a href={REGISTRATION_AGREEMENT_URL} target="_blank" rel="noreferrer" className="text-cream underline">
                    {tc('cloud.buy.confirm.agreementLink')}
                  </a>
                </label>
              </div>
              <button type="submit" className={`${pillButtonClass} flex w-full items-center justify-center gap-2 py-2.5`} disabled={busy || !agreed}>
                {busy && <LoaderCircle size={14} aria-hidden className="animate-spin" />}
                {tc('cloud.buy.confirm.submit', { price: total })}
              </button>
            </form>
          )}
          <button
            type="button"
            className={`${quietActionClass} mt-2`}
            onClick={() => {
              setError(null)
              setStep({ kind: 'search' })
            }}
          >
            {tc('cloud.buy.confirm.back')}
          </button>
        </AuthShell>
      )
    }
    case 'progress': {
      const another = (
        <button type="button" className={`${quietActionClass} mt-2`} onClick={() => setStep({ kind: 'search' })}>
          {tc('cloud.buy.confirm.back')}
        </button>
      )
      if (needsAction(step.purchase)) {
        return (
          <AuthShell wide>
            <StepHeader
              title={tc('cloud.buy.action.title', { domain: step.purchase.domain })}
              lead={tc('cloud.buy.action.lead')}
            />
            <a
              href={registrationsUrl(step.purchase.accountId)}
              target="_blank"
              rel="noreferrer"
              className={`${pillButtonClass} mb-2 block w-full py-2.5 text-center no-underline`}
              data-testid="buy-action-required"
            >
              {tc('cloud.buy.confirm.registrations')}
            </a>
            <button
              type="button"
              className={quietActionClass}
              onClick={() => {
                setStep({ kind: 'progress', purchase: { ...step.purchase, errorCode: null } })
                setPollRound((round) => round + 1)
              }}
            >
              {tc('cloud.buy.action.recheck')}
            </button>
            {another}
            {back}
          </AuthShell>
        )
      }
      return (
        <AuthShell wide>
          <StepHeader title={tc('cloud.buy.progress.title', { domain: step.purchase.domain })} lead={tc('cloud.buy.progress.lead')} />
          <div className="mb-3 flex items-start gap-3 rounded-[12px] border border-cream/15 bg-white/[0.03] px-4 py-3.5">
            <LoaderCircle size={16} aria-hidden className="mt-0.5 flex-none animate-spin text-accent" />
            <p className="m-0 text-[13px] leading-relaxed text-cream" role="status" data-testid="buy-progress">
              {step.purchase.state === 'succeeded' ? tc('cloud.buy.progress.zone') : slow ? tc('cloud.buy.progress.slow') : tc('cloud.buy.progress.waiting')}
            </p>
          </div>
          {another}
          {back}
        </AuthShell>
      )
    }
    case 'done':
      return (
        <AuthShell wide>
          <StepHeader title={tc('cloud.buy.done.title', { domain: step.purchase.domain })} lead={tc('cloud.buy.done.lead')} />
          <Callout className="mb-5">
            {tc('cloud.buy.done.autoRenew')}{' '}
            <a href={registrationsUrl(step.purchase.accountId)} target="_blank" rel="noreferrer" className="text-cream underline" data-testid="buy-auto-renew">
              {tc('cloud.buy.done.autoRenewLink')}
            </a>
          </Callout>
          <button type="button" className={`${pillButtonClass} w-full py-2.5`} onClick={() => step.purchase.zoneId && onBought(step.purchase.zoneId)}>
            {tc('cloud.buy.done.continue', { domain: step.purchase.domain })}
          </button>
        </AuthShell>
      )
    case 'failed': {
      const fix = dashboardFix(step.purchase.errorCode ?? undefined, step.purchase.accountId)
      return (
        <AuthShell wide>
          <StepHeader title={tc('cloud.buy.failed.title')} lead={translateApiError(i18n, { code: step.purchase.errorCode ?? 'registrar.failed' })} />
          {fix && (
            <a href={fix.href} target="_blank" rel="noreferrer" className={`${quietActionClass} mb-3 block no-underline`} data-testid="buy-dashboard-fix">
              {tc(fix.label === 'payment' ? 'cloud.buy.confirm.payment' : 'cloud.buy.confirm.registrations')}
            </a>
          )}
          <button
            type="button"
            className={`${pillButtonClass} w-full py-2.5`}
            onClick={() => {
              setError(null)
              setStep({ kind: 'search' })
            }}
          >
            {tc('cloud.buy.failed.again')}
          </button>
          {back}
        </AuthShell>
      )
    }
  }
}
