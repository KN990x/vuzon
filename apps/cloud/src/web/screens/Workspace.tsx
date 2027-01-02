import { ApiError, formErrorClass, PanelSkeleton, pillButtonClass, UnauthorizedError } from '@vuzon/panel'
import type { Destination } from '@vuzon/panel'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Notice } from '../components/Notice'
import { OnboardingAccountProvider } from '../components/OnboardingAccount'
import { useCloudI18n } from '../i18n'
import { addZone, enableRouting, getRouting, listAddresses, listCloudflareZones, listManagedZones, removeZone } from '../lib/cloud-api'
import type { CloudflareZone, ManagedZone, RoutingState } from '../lib/cloud-api'
import { useBackStep } from '../lib/back-step'
import { leaveBuyPath, onBuyPath, takeUpgradeResult } from '../lib/registrar'
import type { UpgradeResult } from '../lib/registrar'
import { AuthShell } from './AuthShell'
import { BuyDomain } from './buy/BuyDomain'
import { AddDestination, isVerified } from './onboarding/AddDestination'
import { EnableRouting } from './onboarding/EnableRouting'
import { FirstAlias } from './onboarding/FirstAlias'
import { NoZones } from './onboarding/NoZones'
import { quietActionClass } from './onboarding/parts'
import { PickZone } from './onboarding/PickZone'
import { Panel } from './Panel'

// Signed in: which screen to show, derived from Cloudflare on every load (there is no "saved step"):
//   no zones in vuzon → NoZones (Cloudflare has none) or PickZone
//   on /buy (back from /auth/upgrade) or from the menu → BuyDomain → the purchased zone continues the same way
//   zone with Email Routing off → EnableRouting
//   no verified destination → AddDestination (waits for verification)
//   just verified → FirstAlias (can be skipped) → panel
type Stage =
  // `panel`: loading something that will (almost always) end in the panel → its skeleton, not the card.
  | { kind: 'loading'; panel?: boolean }
  | { kind: 'error' }
  | { kind: 'no-zones' }
  | { kind: 'pick'; zones: CloudflareZone[]; canCancel: boolean }
  | { kind: 'routing'; zone: ManagedZone; routing: RoutingState }
  | { kind: 'destination'; zone: ManagedZone; pending: Destination | null }
  | { kind: 'first-alias'; zone: ManagedZone; destination: string }
  | { kind: 'panel'; zone: ManagedZone }
  | { kind: 'lost'; zone: ManagedZone }
  | { kind: 'buy'; upgrade: UpgradeResult | null; canCancel: boolean }

const LAST_ZONE_KEY = 'vuzon.cloud.zone'

/** Onboarding steps: the `AuthShell` footer carries "Sign out" and "Delete my account". */
const ONBOARDING_STAGES = new Set<Stage['kind']>(['no-zones', 'pick', 'routing', 'destination', 'first-alias'])

function rememberZone(zoneId: string | null) {
  try {
    if (zoneId) window.localStorage.setItem(LAST_ZONE_KEY, zoneId)
    else window.localStorage.removeItem(LAST_ZONE_KEY)
  } catch {
    // Storage blocked: the first zone opens.
  }
}

/** The last zone opened in this browser (App reads it to render the panel skeleton at startup). */
export function lastZone(): string | null {
  try {
    return window.localStorage.getItem(LAST_ZONE_KEY)
  } catch {
    return null
  }
}

export function Workspace({
  onUnauthorized,
  onSignOut,
  onDisconnect,
  onDeleteAccount,
}: {
  onUnauthorized: (code?: string) => void
  onSignOut: () => void
  onDisconnect: () => void
  onDeleteAccount: () => void
}) {
  const { tc } = useCloudI18n()
  const [zones, setZones] = useState<ManagedZone[]>([])
  // With a remembered zone it usually ends in the panel: its skeleton. Without one (first time), the card.
  const [stage, setStage] = useState<Stage>(() => ({ kind: 'loading', panel: lastZone() !== null }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  // Domain switch from the panel: the current panel stays on screen (with the picker busy)
  // while the new one's state is checked, instead of a full-screen "Loading…" between two
  // identical panels.
  const [switching, setSwitching] = useState<string | null>(null)
  // @change A domain switch that fails keeps the current panel and says so in a notice, instead of
  // replacing the whole panel with the error screen.
  const [switchFailed, setSwitchFailed] = useState<string | null>(null)
  const previousStage = useRef<Stage | null>(null)
  // Read once on mount: `?upgrade=` must not survive a reload.
  const [landing] = useState(() => ({ buy: onBuyPath(), upgrade: takeUpgradeResult() }))
  const landingUsed = useRef(false)

  /** Errors: a 401 leaves here (SignIn or Reconnect); everything else is shown on screen. */
  const fail = useCallback(
    (caught: unknown, fatal = false) => {
      if (caught instanceof UnauthorizedError) return onUnauthorized(caught.code)
      if (fatal) setStage({ kind: 'error' })
      else setError(caught)
    },
    [onUnauthorized],
  )

  // @change The latest openZone wins: switching zones again before the first answer arrives used to
  // let the slower, older answer overwrite the screen (or the spinner) of the newer one.
  const openRequest = useRef(0)

  const openZone = useCallback(
    async (
      zone: ManagedZone,
      { inPlace = false, skeleton = false, from }: { inPlace?: boolean; skeleton?: boolean; from?: ManagedZone } = {},
    ) => {
      const request = ++openRequest.current
      const current = () => request === openRequest.current
      rememberZone(zone.id)
      setError(null)
      setSwitchFailed(null)
      if (zone.status === 'lost_access') return setStage({ kind: 'lost', zone })
      if (inPlace) setSwitching(zone.id)
      else setStage({ kind: 'loading', panel: skeleton })
      try {
        const routing = await getRouting(zone.id)
        if (!current()) return
        if (!routing.enabled) return setStage({ kind: 'routing', zone, routing })
        const addresses = await listAddresses(zone.id)
        if (!current()) return
        if (!addresses.some(isVerified)) {
          return setStage({ kind: 'destination', zone, pending: addresses.find((item) => !isVerified(item)) ?? null })
        }
        setStage({ kind: 'panel', zone })
      } catch (caught) {
        if (caught instanceof ApiError && caught.code === 'zone.lost_access') {
          const lost = { ...zone, status: 'lost_access' as const }
          setZones((list) => list.map((item) => (item.id === zone.id ? lost : item)))
          if (current()) setStage({ kind: 'lost', zone: lost })
          return
        }
        if (!current()) return
        // Switching from a panel: that panel is still on screen and still works, so it stays.
        if (inPlace && from && !(caught instanceof UnauthorizedError)) {
          rememberZone(from.id)
          setSwitchFailed(zone.name)
          return
        }
        fail(caught, true)
      } finally {
        if (inPlace && current()) setSwitching(null)
      }
    },
    [fail],
  )

  const showPicker = useCallback(
    async (canCancel: boolean) => {
      setError(null)
      setBusy(true)
      try {
        const available = await listCloudflareZones()
        setStage(available.length ? { kind: 'pick', zones: available, canCancel } : { kind: 'no-zones' })
      } catch (caught) {
        fail(caught, true)
      } finally {
        setBusy(false)
      }
    },
    [fail],
  )

  const start = useCallback(async () => {
    setStage({ kind: 'loading', panel: lastZone() !== null })
    try {
      const list = await listManagedZones()
      setZones(list)
      if (!landingUsed.current && (landing.buy || landing.upgrade)) {
        landingUsed.current = true
        return setStage({ kind: 'buy', upgrade: landing.upgrade, canCancel: true })
      }
      if (!list.length) return showPicker(false)
      const remembered = lastZone()
      await openZone(list.find((zone) => zone.id === remembered) ?? (list[0] as ManagedZone), { skeleton: true })
    } catch (caught) {
      fail(caught, true)
    }
  }, [fail, landing, openZone, showPicker])

  useEffect(() => {
    void start()
  }, [start])

  const pick = useCallback(
    async (candidate: CloudflareZone) => {
      setBusy(true)
      setError(null)
      try {
        const zone = await addZone(candidate.id)
        setZones((list) => [...list.filter((item) => item.id !== zone.id), zone].toSorted((a, b) => a.name.localeCompare(b.name)))
        await openZone(zone)
      } catch (caught) {
        fail(caught)
      } finally {
        setBusy(false)
      }
    },
    [fail, openZone],
  )

  const enable = useCallback(
    async (zone: ManagedZone) => {
      setBusy(true)
      setError(null)
      try {
        await enableRouting(zone.id)
        await openZone(zone)
      } catch (caught) {
        // Another provider appeared in the meantime: check again and show the warning.
        if (caught instanceof ApiError && caught.code === 'routing.foreign_mx') {
          const routing = await getRouting(zone.id).catch(() => null)
          if (routing) setStage({ kind: 'routing', zone, routing })
        }
        fail(caught)
      } finally {
        setBusy(false)
      }
    },
    [fail, openZone],
  )

  const remove = useCallback(
    async (zone: ManagedZone) => {
      try {
        await removeZone(zone.id)
        rememberZone(null)
        await start()
      } catch (caught) {
        fail(caught, true)
      }
    },
    [fail, start],
  )

  const addAnother = useCallback(() => {
    previousStage.current = stage
    void showPicker(true)
  }, [showPicker, stage])

  const buyDomain = useCallback(() => {
    previousStage.current = stage
    setError(null)
    setStage({ kind: 'buy', upgrade: null, canCancel: true })
  }, [stage])

  /** The purchased domain's zone is already in `user_zones`: open it and continue onboarding. */
  const bought = useCallback(
    async (zoneId: string) => {
      leaveBuyPath()
      previousStage.current = null
      setStage({ kind: 'loading' })
      try {
        const list = await listManagedZones()
        setZones(list)
        const zone = list.find((item) => item.id === zoneId)
        if (zone) await openZone(zone)
        else await start()
      } catch (caught) {
        fail(caught, true)
      }
    },
    [fail, openZone, start],
  )

  const leaveBuy = useCallback(() => {
    leaveBuyPath()
    const previous = previousStage.current
    previousStage.current = null
    if (!previous || previous.kind === 'buy' || previous.kind === 'loading') return void start()
    setStage(previous)
    // A purchase that finished meanwhile already added its domain: show it in the panel's menu.
    void listManagedZones().then(setZones, () => {})
  }, [start])

  const accountActions = useMemo(() => ({ onSignOut, onDeleteAccount }), [onSignOut, onDeleteAccount])

  const backToPanel = useCallback(() => {
    const previous = previousStage.current
    previousStage.current = null
    if (previous && previous.kind === 'panel') setStage(previous)
    else void start()
  }, [start])

  // System "back" on screens you can return from: goes back to the panel instead of leaving the app.
  useBackStep(stage.kind === 'pick' && stage.canCancel, backToPanel)
  useBackStep(stage.kind === 'buy' && stage.canCancel, leaveBuy)

  const screen = renderStage()
  // Onboarding steps (no panel or account menu yet): footer with sign out and delete account.
  const onboarding = ONBOARDING_STAGES.has(stage.kind) && !(stage.kind === 'pick' && stage.canCancel)
  return onboarding ? <OnboardingAccountProvider value={accountActions}>{screen}</OnboardingAccountProvider> : screen

  function renderStage() {
    switch (stage.kind) {
      case 'loading':
        if (stage.panel) return <PanelSkeleton />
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
            <button type="button" onClick={() => void start()} className={`${pillButtonClass} w-full py-2.5`}>
              {tc('cloud.retry')}
            </button>
          </AuthShell>
        )
      case 'no-zones':
        return <NoZones busy={busy} onRetry={() => void showPicker(false)} onBuy={buyDomain} />
      case 'pick':
        return (
          <PickZone
            zones={stage.zones}
            busy={busy}
            error={error}
            onPick={(zone) => void pick(zone)}
            onCancel={stage.canCancel ? backToPanel : undefined}
          />
        )
      case 'routing':
        return (
          <EnableRouting
            zone={stage.zone}
            routing={stage.routing}
            busy={busy}
            error={error}
            onEnable={() => void enable(stage.zone)}
            onRecheck={() => void openZone(stage.zone)}
          />
        )
      case 'destination':
        return (
          <AddDestination
            zone={stage.zone}
            initialPending={stage.pending}
            onUnauthorized={onUnauthorized}
            onVerified={(destination) => setStage({ kind: 'first-alias', zone: stage.zone, destination: destination.email })}
          />
        )
      case 'first-alias':
        return (
          <FirstAlias
            zone={stage.zone}
            destination={stage.destination}
            onUnauthorized={onUnauthorized}
            onDone={() => setStage({ kind: 'panel', zone: stage.zone })}
          />
        )
      case 'lost':
        return (
          <AuthShell>
            <h1 className="m-0 mb-3 text-[15px] font-semibold tracking-[-0.02em]">{tc('cloud.zones.lostTitle', { domain: stage.zone.name })}</h1>
            <p className="m-0 mb-6 text-[13px] leading-relaxed text-cream/75">{tc('cloud.zones.lostLead')}</p>
            <button type="button" className={`${pillButtonClass} w-full py-2.5`} onClick={() => void remove(stage.zone)}>
              {tc('cloud.zones.lostRemove')}
            </button>
            <button type="button" className={`${quietActionClass} mt-2`} onClick={onSignOut}>
              {tc('cloud.account.signOut')}
            </button>
          </AuthShell>
        )
      case 'buy':
        return <BuyDomain upgrade={stage.upgrade} onBought={(zoneId) => void bought(zoneId)} onCancel={leaveBuy} onUnauthorized={onUnauthorized} />
      case 'panel':
        return (
          <>
            <Panel
              zone={stage.zone}
              zones={zones}
              switchingTo={switching}
              onSelectZone={(zone) => void openZone(zone, { inPlace: true, from: stage.zone })}
              onAddZone={addAnother}
              onBuyDomain={buyDomain}
              onRemoveZone={(zone) => void remove(zone)}
              onSignOut={onSignOut}
              onDisconnect={onDisconnect}
              onDeleteAccount={onDeleteAccount}
              onUnauthorized={onUnauthorized}
            />
            {switchFailed && (
              <Notice
                message={tc('cloud.zones.switchFailed', { domain: switchFailed, current: stage.zone.name })}
                tone="alert"
                testId="switch-failed"
                onClose={() => setSwitchFailed(null)}
              />
            )}
          </>
        )
    }
  }
}
