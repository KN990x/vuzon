import { useEffect, useRef } from 'react'

type StepState = { vuzonStep?: string; vuzonDepth?: number } | null

/** Markers of the history entries the open steps added, oldest first (one per open step). */
const stack: string[] = []
/** Steps left through the UI in the current commit, waiting for {@link flushLeaving}. */
const leaving = new Set<string>()
let flushScheduled = false

/** How many steps deep a history entry is: lower than a step's own means "back", higher "forward". */
const depthOf = (state: unknown) => (state as StepState)?.vuzonDepth ?? 0
const topMarker = () => (window.history.state as StepState)?.vuzonStep

/**
 * Removes the entries of the steps that were left in one go. React runs every cleanup of a commit
 * before any microtask, so this sees them all at once: the purchase and its confirm step closing
 * together (the session expired on the confirm step) take back both entries with one `history.go`.
 * Before, each cleanup checked the top entry on its own; the inner one went back asynchronously, the
 * outer one still saw the inner marker on top and kept its entry, and the next "back" did nothing
 * visible.
 */
function flushLeaving() {
  flushScheduled = false
  let index = stack.lastIndexOf(topMarker() ?? '')
  let steps = 0
  while (index >= 0 && leaving.has(stack[index] ?? '')) {
    steps += 1
    index -= 1
  }
  for (const marker of leaving) stack.splice(stack.indexOf(marker), 1)
  leaving.clear()
  if (steps === 0) return
  // A screen may have changed its entry's URL on the way out (the purchase swaps `/buy` for `/`):
  // after going back, the previous entry keeps that URL, not the old one.
  const url = window.location.href
  const keepUrl = () => {
    window.removeEventListener('popstate', keepUrl)
    if (window.location.href !== url) window.history.replaceState(window.history.state, '', url)
  }
  window.addEventListener('popstate', keepUrl)
  window.history.go(-steps)
}

/**
 * System "back" button on a screen you can return from: while `active`, the screen has its own
 * history entry and "back" calls `onBack` instead of leaving the app (on Android, when installed,
 * "back" on the first entry closes the app).
 *
 * - The entry is added in a `setTimeout`: in development, StrictMode mounts, unmounts and remounts
 *   the effect in the same tick, and the async `history.back()` from the first one's cleanup would
 *   eat the second one's entry.
 * - If the screen is left through one of its buttons (not "back"), its entry is removed so the next
 *   "back" does not land on a step that is gone; steps left together are removed together (see
 *   {@link flushLeaving}).
 * - Nested (the purchase and its confirm step): each one only reacts when history has left ITS
 *   entry, so going back from the inner step does not close the outer one.
 * - "Forward" to the entry of a step already left undoes itself: there is no step to show there.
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
    let depth = 0
    let pushed = false
    let popped = false
    const push = () => {
      depth = depthOf(window.history.state) + 1
      window.history.pushState({ ...(window.history.state as object | null), vuzonStep: marker, vuzonDepth: depth }, '')
    }
    const timer = window.setTimeout(() => {
      push()
      stack.push(marker)
      pushed = true
    })
    const onPopState = (event: PopStateEvent) => {
      if (!pushed || popped || (event.state as StepState)?.vuzonStep === marker) return
      if (depthOf(event.state) > depth) {
        if (stack.at(-1) === marker) window.history.back()
        return
      }
      if (onBackRef.current() === false) {
        push()
        return
      }
      popped = true
      stack.splice(stack.indexOf(marker), 1)
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('popstate', onPopState)
      if (!pushed || popped) return
      leaving.add(marker)
      if (!flushScheduled) {
        flushScheduled = true
        queueMicrotask(flushLeaving)
      }
    }
  }, [active])
}
