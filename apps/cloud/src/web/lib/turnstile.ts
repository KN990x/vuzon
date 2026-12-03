import { apiRequest } from '@vuzon/panel'

// Turnstile on the sign-in screen, only if the Worker has it enabled (`GET /api/config`).
// Off (the usual case today), nothing external is loaded. On, the CSP of `shellHeaders()`
// (`src/shared/routes.ts`) has to allow https://challenges.cloudflare.com.

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
/** Same as the Worker's `TURNSTILE_ACTION`: the token is only valid for sign-in. */
const ACTION = 'login'

type TurnstileApi = {
  render(container: HTMLElement, options: Record<string, unknown>): string
  remove(widgetId: string): void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

export async function loadPublicConfig(): Promise<{ turnstileSiteKey: string | null }> {
  return (await apiRequest<{ result: { turnstileSiteKey: string | null } }>('/api/config')).result
}

let scriptPromise: Promise<TurnstileApi> | null = null

function loadScript(): Promise<TurnstileApi> {
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.addEventListener('load', () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing'))), { once: true })
    script.addEventListener(
      'error',
      () => {
        scriptPromise = null
        reject(new Error('turnstile failed to load'))
      },
      { once: true },
    )
    document.head.append(script)
  })
  return scriptPromise
}

/** Renders the widget in `container`; `onToken(null)` when it expires or fails. Returns how to remove it. */
export async function mountTurnstile(container: HTMLElement, siteKey: string, onToken: (token: string | null) => void): Promise<() => void> {
  const turnstile = await loadScript()
  const id = turnstile.render(container, {
    sitekey: siteKey,
    action: ACTION,
    callback: (token: string) => onToken(token),
    'expired-callback': () => onToken(null),
    'error-callback': () => onToken(null),
  })
  return () => turnstile.remove(id)
}
