import { resolveApiRouteError } from '@vuzon/core/http';

// The mapping itself (zod, panel-written errors, body-parser failures, Cloudflare errors)
// lives in @vuzon/core so every host of the panel API answers identically. What stays here
// is the Express wiring.
export { resolveApiRouteError };

export function sendApiRouteError(res, err) {
  const { status, message, code, params } = resolveApiRouteError(err);
  const body = { error: message, code };
  if (params && Object.keys(params).length > 0) {
    body.params = params;
  }
  return res.status(status).json(body);
}

export function createApiErrorHandler() {
  return function apiErrorHandler(err, req, res, next) {
    if (res.headersSent) {
      next(err);
      return;
    }
    const pathStr = req.path || '';
    if (pathStr !== '/api' && !pathStr.startsWith('/api/')) {
      next(err);
      return;
    }
    sendApiRouteError(res, err);
  };
}

/**
 * Terminal handler for everything the API handler passes on (the SPA and static routes).
 *
 * Those errors used to reach Express's own `finalhandler`, which renders the stack trace
 * into the HTML response unless `NODE_ENV=production`. Only the Docker image sets that —
 * a local `pnpm start` did not — so an unreadable `index.html` (EACCES, EISDIR: anything
 * `sendIndexHtml` forwards that is not ENOENT) answered the browser with panel internals.
 *
 * Registered last, after `createApiErrorHandler`, and deliberately mute: there is no
 * envelope to honour outside `/api`, and the detail belongs in the server log.
 */
export function createFallbackErrorHandler() {
  // The unused `_next` is load-bearing: Express identifies error handlers by arity (4).
  return function fallbackErrorHandler(err, req, res, _next) {
    console.error('Unhandled error:', err);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(500).type('text/plain').send('Internal server error');
  };
}
