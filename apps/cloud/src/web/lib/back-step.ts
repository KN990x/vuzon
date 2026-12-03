import { useEffect, useRef } from 'react'

/**
 * System "back" button on a screen you can return from: while `active`, the screen has its own
 * history entry and "back" calls `onBack` instead of leaving the app (on Android, when installed,
 * "back" on the first entry closes the app).
 *
 * - The entry is added in a `setTimeout`: in development, StrictMode mounts, unmounts and remounts
 *   the effect in the same tick, and the async `history.back()` from the first one's cleanup would
 *   eat the second one's entry.
 * - If the screen is left through one of its buttons (not "back"), the cleanup removes the entry so
 *   the next "back" does not land on a step that is gone, and keeps the URL it was left with.
 * - Nested (the purchase and its confirm step): each one only checks whether history has left ITS
 *   entry, so going back from the inner step does not close the outer one.
 * - `onBack` may return `false` when the screen cannot go back right now (purchase being sent):
 *   the entry is restored. Without that, that "back" was spent doing nothing and the next one landed
 *   on the outer screen's entry and closed it.
 */
export function useBackStep(active: boolean, onBack: () => boolean | void): void {
  const onBackRef = useRef(onBack)
  useEffect(() => {
    onBackRef.current = onBack
  })

  useEffect(() => {
    if (!active) return undefined
    const marker = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    let pushed = false
    let popped = false
    const timer = window.setTimeout(() => {
      window.history.pushState({ ...(window.history.state as object | null), vuzonStep: marker }, '')
      pushed = true
    })
    const onPopState = (event: PopStateEvent) => {
      if (!pushed || popped || (event.state as { vuzonStep?: string } | null)?.vuzonStep === marker) return
      if (onBackRef.current() === false) {
        window.history.pushState({ ...(window.history.state as object | null), vuzonStep: marker }, '')
        return
      }
      popped = true
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('popstate', onPopState)
      if (pushed && !popped && (window.history.state as { vuzonStep?: string } | null)?.vuzonStep === marker) {
        // The screen may have changed its entry's URL on the way out (the purchase swaps `/buy` for `/`):
        // after going back, the previous entry keeps that URL, not the old one.
        const url = window.location.href
        const keepUrl = () => {
          window.removeEventListener('popstate', keepUrl)
          if (window.location.href !== url) window.history.replaceState(window.history.state, '', url)
        }
        window.addEventListener('popstate', keepUrl)
        window.history.back()
      }
    }
  }, [active])
}
