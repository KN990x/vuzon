// Turnstile on login, behind a flag and OFF initially (phase 6).
//
// It is turned on with two things:
//   - the var `TURNSTILE_SITE_KEY` (empty = off) and the secret `TURNSTILE_SECRET`
//     (`wrangler secret put`);
//   - `https://challenges.cloudflare.com` in `script-src` and `frame-src` of `shellHeaders()`
//     (`src/shared/routes.ts`).
// When on, `/auth/login` requires `?cf_turnstile=<token>` (single use, 300 s) and checks it with
// siteverify (action and hostname must match). If the secret is missing, it fails closed: nobody gets in and the error is logged.

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
/** `action` of the SPA widget: a token from another form is not valid here. */
export const TURNSTILE_ACTION = 'login'

type TurnstileEnv = { TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET?: string }

/** Public key of the widget, or null if it is off. */
export function turnstileSiteKey(env: Env): string | null {
  const key = (env as Env & TurnstileEnv).TURNSTILE_SITE_KEY?.trim()
  return key ? key : null
}

export type TurnstileOutcome = 'ok' | 'missing' | 'invalid' | 'misconfigured' | 'unavailable'

/**
 * `hostname`: the host the login came from. @change A token solved on another site that uses the
 * same widget is rejected, not only one for another action.
 */
export async function verifyTurnstile(env: Env, token: string | undefined, remoteIp: string | null, hostname: string): Promise<TurnstileOutcome> {
  const secret = (env as Env & TurnstileEnv).TURNSTILE_SECRET
  if (!secret) return 'misconfigured'
  if (!token || token.length > 2048) return 'missing'
  const body = new FormData()
  body.set('secret', secret)
  body.set('response', token)
  if (remoteIp) body.set('remoteip', remoteIp)
  body.set('idempotency_key', crypto.randomUUID())
  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(5000) })
    if (!response.ok) return 'unavailable'
    const result = (await response.json()) as { success?: boolean; action?: string; hostname?: string }
    return result.success === true && result.action === TURNSTILE_ACTION && result.hostname === hostname ? 'ok' : 'invalid'
  } catch {
    return 'unavailable'
  }
}
