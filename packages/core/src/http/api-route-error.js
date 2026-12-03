import { z } from 'zod';
import { CloudflareApiError } from '../cloudflare/client.js';
import { ERROR_CODES } from './error-codes.js';
import { collectZodIssues, formatZodError } from './format-zod-error.js';
import { PanelRequestError } from './panel-request-error.js';

const GENERIC_CLOUDFLARE_CLIENT_MSG = 'Could not complete the operation with Cloudflare. Check the configuration or try again later.';

/**
 * Body-parser (`express.json`) failure → the `{ error, code }` envelope.
 *
 * These errors are thrown by the middleware, before any route runs, and they carry their
 * own 4xx `status` plus an `expose: true` marker. Without this branch they fell through to
 * the generic case: a truncated request answered `500 server.internal` and wrote a
 * `console.error` stack, which reads like a panel bug when it is a malformed client call.
 *
 * @param {unknown} err
 * @returns {{ status: number, message: string, code: string } | null}
 */
function resolveBodyParserError(err) {
  const candidate = /** @type {{ type?: unknown, status?: unknown, statusCode?: unknown } | null | undefined} */ (err);
  const type = typeof candidate?.type === 'string' ? candidate.type : '';
  if (!type.startsWith('entity.') && !type.startsWith('encoding.')) {
    return null;
  }

  const status = Number(candidate.status ?? candidate.statusCode);
  if (!Number.isFinite(status) || status < 400 || status >= 500) {
    return null;
  }

  if (type === 'entity.too.large') {
    return {
      status,
      message: 'Request body too large',
      code: ERROR_CODES.REQUEST_TOO_LARGE,
    };
  }

  return {
    status,
    message: 'Malformed request body',
    code: ERROR_CODES.REQUEST_MALFORMED,
  };
}

/**
 * Any error thrown while serving an API route → the `{ status, error, code, params? }` the
 * client may see. Cloudflare's own text never makes it through: a `CloudflareApiError` is
 * logged (through `log`) and answered with the generic code.
 *
 * Runtime-neutral on purpose (no Express, no Node APIs): the self-hosted server and any
 * other host of the panel API share this exact mapping.
 *
 * @param {unknown} err
 * @param {{ log?: (...args: unknown[]) => void }} [options] Where upstream details go.
 *   Defaults to `console.error`.
 * @returns {{ status: number, message: string, code: string, params?: Record<string, unknown> }}
 */
export function resolveApiRouteError(err, { log = console.error } = {}) {
  if (err instanceof z.ZodError) {
    return {
      status: 400,
      message: formatZodError(err),
      code: ERROR_CODES.VALIDATION_INVALID,
      params: { issues: collectZodIssues(err) },
    };
  }

  // Panel-written message: travels intact (there is nothing from Cloudflare to leak).
  if (err instanceof PanelRequestError) {
    return {
      status: err.status,
      message: err.message,
      code: err.code || ERROR_CODES.SERVER_INTERNAL,
      params: err.params,
    };
  }

  const bodyParserError = resolveBodyParserError(err);
  if (bodyParserError) {
    return bodyParserError;
  }

  if (err instanceof CloudflareApiError) {
    log('Cloudflare API error:', err.message, { code: err.code, details: err.details });
    const status = normalizeCloudflareHttpStatus(err.status);
    return {
      status,
      message: GENERIC_CLOUDFLARE_CLIENT_MSG,
      code: ERROR_CODES.CLOUDFLARE_GENERIC,
    };
  }

  log('API route error:', err);
  return {
    status: 500,
    message: 'Internal server error',
    code: ERROR_CODES.SERVER_INTERNAL,
  };
}

/**
 * Keeps Cloudflare 401/403 away from the client: the front-end reads 401 as an expired panel session.
 * @param {number} status
 * @returns {number}
 */
export function normalizeCloudflareHttpStatus(status) {
  const n = Number(status);
  if (!Number.isFinite(n) || n < 400) {
    return 502;
  }
  if (n === 401 || n === 403) {
    return 502;
  }
  return n;
}
