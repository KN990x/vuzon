import { ERROR_CODES } from '@vuzon/core/http/error-codes';
import { isSameOriginAllowed } from '@vuzon/core/http/same-origin';

/**
 * Defense-in-depth CSRF guard for `/api/*` mutations.
 *
 * Complements the existing three pillars (sameSite lax cookie, JSON-only body, no CORS)
 * without requiring a CSRF token. The decision itself is `isSameOriginAllowed` in
 * @vuzon/core: `same-origin` and user-initiated `none` short-circuit; anything else
 * (including `same-site`) must pass an exact Origin↔Host match. Scriptable clients (curl)
 * that send neither `Sec-Fetch-Site` nor `Origin` continue to work.
 *
 * @returns {import('express').RequestHandler}
 */
export function createSameOriginGuard() {
  return function sameOriginGuard(req, res, next) {
    const pathStr = req.path || '';
    const isApi = pathStr === '/api' || pathStr.startsWith('/api/');
    if (!isApi) {
      return next();
    }

    const allowed = isSameOriginAllowed({
      method: req.method,
      fetchSite: req.get('sec-fetch-site'),
      origin: req.get('origin'),
      host: req.get('host'),
    });
    if (allowed) {
      return next();
    }

    return res.status(403).json({
      error: 'Cross-origin request blocked.',
      code: ERROR_CODES.CSRF_BLOCKED,
    });
  };
}
