import { useSyncExternalStore } from 'react'

// "Install the app": Chrome and Edge fire `beforeinstallprompt` when the app is installable
// (manifest, icons and a service worker with `fetch`); the event is kept and the account menu
// triggers it. Safari on iOS has no such event: there the option explains the steps (Share → Add to
// Home Screen). Once installed (`display-mode: standalone`), the option does not show.

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type InstallOption = 'prompt' | 'ios' | null

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of listeners) listener()
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
}

/** iPhone, iPod or iPad (a modern iPad presents itself as a Mac, but with a touch screen). */
function isIos(): boolean {
  const { userAgent, maxTouchPoints } = navigator
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
}

/** Called by `main.tsx` at startup: the event arrives early and is not repeated. */
export function listenForInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Without this Chrome shows its own bar; the app offers installing from its menu.
    event.preventDefault()
    deferred = event as BeforeInstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    notify()
  })
}

function snapshot(): InstallOption {
  if (isStandalone()) return null
  if (deferred) return 'prompt'
  return isIos() ? 'ios' : null
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** What to offer: the browser dialog, the iOS steps or nothing. */
export function useInstallOption(): InstallOption {
  return useSyncExternalStore(subscribe, snapshot, () => null)
}

/** Opens the browser's install dialog (only possible once per event). */
export async function promptInstall(): Promise<void> {
  const event = deferred
  if (!event) return
  deferred = null
  notify()
  await event.prompt()
  await event.userChoice.catch(() => undefined)
}
