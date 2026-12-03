// `return_to` of /auth/login: only relative paths of the app itself, never another origin.
const MAX_LENGTH = 512
const BASE = 'https://app.invalid'

/** Returns the path (with query and hash) if it is safe, or null. */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || value.length > MAX_LENGTH) return null
  // Absolute app paths: they start with a single `/` (`//host` and `/\host` are another origin to
  // browsers) and have no control characters.
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null
  // oxlint-disable-next-line no-control-regex -- that is exactly what we look for
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null
  let url: URL
  try {
    url = new URL(value, BASE)
  } catch {
    return null
  }
  if (url.origin !== BASE) return null
  // @change Checked again AFTER normalising: dot segments collapse `/.//evil.example`,
  // `/a/..//evil.example` and `/%2e//evil.example` into `//evil.example`, which the prefix check
  // above never saw and a browser reads as another origin (open redirect after sign-in).
  if (url.pathname.startsWith('//')) return null
  // Going back to /auth or /api makes no sense (and /auth/login would cause a loop).
  if (/^\/(auth|api)(\/|$)/.test(url.pathname)) return null
  return `${url.pathname}${url.search}${url.hash}`
}
