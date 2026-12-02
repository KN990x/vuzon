const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// `same-site` is intentionally excluded: the cookie travels across subdomains and
// ports of the same registrable site, so allowing it would skip the Origin check
// and open a CSRF path from a neighbour service on the same host/domain.
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'none']);

/**
 * Defense-in-depth CSRF check for API mutations, independent of any HTTP framework.
 *
 * Complements the other pillars (sameSite lax cookie, JSON-only body, no CORS) without
 * requiring a CSRF token. Safe methods always pass. `same-origin` and user-initiated `none`
 * short-circuit; anything else (including `same-site`) must pass an exact Origin↔Host
 * match. Scriptable clients (curl) that send neither `Sec-Fetch-Site` nor `Origin` pass.
 *
 * @param {{
 *   method: string,
 *   fetchSite?: string | null,
 *   origin?: string | null,
 *   host?: string | null,
 * }} request Header values as received (absent headers as `undefined` or `null`).
 * @returns {boolean}
 */
export function isSameOriginAllowed({ method, fetchSite, origin, host }) {
  if (!MUTATING_METHODS.has(String(method).toUpperCase())) {
    return true;
  }

  if (typeof fetchSite === 'string' && ALLOWED_FETCH_SITES.has(fetchSite.toLowerCase())) {
    return true;
  }

  if (!fetchSite && !origin) {
    return true;
  }

  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (originHost && host && originHost.toLowerCase() === host.toLowerCase()) {
        return true;
      }
    } catch {
      // Invalid Origin → rejected below.
    }
  }

  return false;
}
