import { CloudflareApiError } from '../cloudflare/client.js';
import { ERROR_CODES } from '../http/error-codes.js';
import { PanelRequestError } from '../http/panel-request-error.js';

/** English fallbacks; the panel renders the code in the user's language. */
const MESSAGES = {
  [ERROR_CODES.REGISTRAR_UNAVAILABLE]: 'That domain is not available.',
  [ERROR_CODES.REGISTRAR_TLD_UNSUPPORTED]: 'Cloudflare does not register that extension through its API.',
  [ERROR_CODES.REGISTRAR_PREMIUM_UNSUPPORTED]: 'Premium domains cannot be bought from the panel.',
  [ERROR_CODES.REGISTRAR_PRICE_CHANGED]: 'The price changed. Check the new price before buying.',
  [ERROR_CODES.REGISTRAR_PAYMENT_METHOD_MISSING]: 'The Cloudflare account has no default payment method.',
  [ERROR_CODES.REGISTRAR_PAYMENT_FAILED]: 'The payment was declined.',
  [ERROR_CODES.REGISTRAR_CONTACT_MISSING]: 'The Cloudflare account has no default registrant contact.',
  [ERROR_CODES.REGISTRAR_AGREEMENT_REQUIRED]: 'The registrar agreement has not been accepted in Cloudflare.',
  [ERROR_CODES.REGISTRAR_IN_PROGRESS]: 'A registration for that domain is already in progress.',
  [ERROR_CODES.REGISTRAR_FAILED]: 'The registration failed.',
  [ERROR_CODES.REGISTRAR_STATUS_UNKNOWN]: 'The registration status could not be determined yet.',
  [ERROR_CODES.REGISTRAR_SCOPE_MISSING]: 'The Cloudflare authorisation does not include domain registration.',
};

const STATUS = {
  [ERROR_CODES.REGISTRAR_UNAVAILABLE]: 409,
  [ERROR_CODES.REGISTRAR_TLD_UNSUPPORTED]: 422,
  [ERROR_CODES.REGISTRAR_PREMIUM_UNSUPPORTED]: 422,
  [ERROR_CODES.REGISTRAR_PRICE_CHANGED]: 409,
  [ERROR_CODES.REGISTRAR_PAYMENT_METHOD_MISSING]: 402,
  [ERROR_CODES.REGISTRAR_PAYMENT_FAILED]: 402,
  [ERROR_CODES.REGISTRAR_CONTACT_MISSING]: 422,
  [ERROR_CODES.REGISTRAR_AGREEMENT_REQUIRED]: 422,
  [ERROR_CODES.REGISTRAR_IN_PROGRESS]: 409,
  [ERROR_CODES.REGISTRAR_FAILED]: 502,
  [ERROR_CODES.REGISTRAR_STATUS_UNKNOWN]: 502,
  [ERROR_CODES.REGISTRAR_SCOPE_MISSING]: 403,
};

/**
 * @param {string} code One of the `registrar.*` codes.
 * @param {Record<string, unknown>} [params]
 * @returns {PanelRequestError}
 */
export function registrarError(code, params) {
  return new PanelRequestError(MESSAGES[code] ?? 'Domain registration error.', {
    status: STATUS[code] ?? 400,
    code,
    params,
  });
}

/** Cloudflare's `reason` for a domain it will not register → panel code. */
const REASON_CODES = new Map([
  ['domain_unavailable', ERROR_CODES.REGISTRAR_UNAVAILABLE],
  ['extension_not_supported_via_api', ERROR_CODES.REGISTRAR_TLD_UNSUPPORTED],
  ['extension_not_supported', ERROR_CODES.REGISTRAR_TLD_UNSUPPORTED],
  ['extension_disallows_registration', ERROR_CODES.REGISTRAR_TLD_UNSUPPORTED],
]);

/**
 * Why a checked domain cannot be bought from the panel, as a `registrar.*` code, or `null`
 * when it can. Premium domains are refused even when Cloudflare would sell them: their price
 * is not the standard one and the panel does not take that risk on the user's card.
 *
 * @param {{ registrable?: boolean, tier?: string | null, reason?: string | null }} item
 * @returns {string | null}
 */
export function unregistrableReasonCode(item) {
  if (item?.registrable === true) {
    return typeof item.tier === 'string' && item.tier.toLowerCase() === 'premium'
      ? ERROR_CODES.REGISTRAR_PREMIUM_UNSUPPORTED
      : null;
  }
  return REASON_CODES.get(String(item?.reason ?? '')) ?? ERROR_CODES.REGISTRAR_UNAVAILABLE;
}

/**
 * What Cloudflare's error text means, by keyword. The text itself never reaches the
 * client (it is matched, then dropped); the match only picks the code.
 */
/** @type {ReadonlyArray<[RegExp, string]>} */
const ERROR_PATTERNS = [
  [/payment method|no default payment|billing (profile|information)/i, ERROR_CODES.REGISTRAR_PAYMENT_METHOD_MISSING],
  [/payment|charge|card|declined|insufficient funds/i, ERROR_CODES.REGISTRAR_PAYMENT_FAILED],
  // Not "contact support", "contact us"…
  [/registrant|contact(?! (?:support|us|cloudflare|your)\b)/i, ERROR_CODES.REGISTRAR_CONTACT_MISSING],
  [/agreement|terms of service|accept the terms/i, ERROR_CODES.REGISTRAR_AGREEMENT_REQUIRED],
  [/premium/i, ERROR_CODES.REGISTRAR_PREMIUM_UNSUPPORTED],
  [/price/i, ERROR_CODES.REGISTRAR_PRICE_CHANGED],
  // "Already registered" is a domain someone owns, not a registration under way.
  [/in progress|already being registered|pending registration/i, ERROR_CODES.REGISTRAR_IN_PROGRESS],
  [/not available|unavailable|already registered|taken/i, ERROR_CODES.REGISTRAR_UNAVAILABLE],
  [/extension|tld/i, ERROR_CODES.REGISTRAR_TLD_UNSUPPORTED],
];

/**
 * The `registrar.*` code of Cloudflare's error texts, or `null` when none is recognisable.
 * @param {unknown[]} texts
 * @returns {string | null}
 */
function codeFromTexts(texts) {
  const known = texts.filter((text) => typeof text === 'string');
  return ERROR_PATTERNS.find(([pattern]) => known.some((text) => pattern.test(text)))?.[1] ?? null;
}

/**
 * Why a registration Cloudflare reports as `failed` did not go through, as a `registrar.*` code.
 * It is over, so a text that reads as "in progress" does not count.
 *
 * @param {{ code?: string | number | null, message?: string | null } | null | undefined} error
 * @returns {string}
 */
export function failedRegistrationCode(error) {
  // Their codes are words (`payment_failed`): readable by the same patterns once spaced.
  const code = codeFromTexts([error?.message, String(error?.code ?? '').replaceAll('_', ' ')]);
  return code === null || code === ERROR_CODES.REGISTRAR_IN_PROGRESS ? ERROR_CODES.REGISTRAR_FAILED : code;
}

/**
 * A Cloudflare failure on a Registrar call → `PanelRequestError` with a `registrar.*` code,
 * or the original error when nothing in it is recognisable (it then becomes the generic
 * `cloudflare.generic`, as any other upstream failure).
 *
 * 401/403 mean the authorisation lacks Registrar write access (the user granted Email
 * Routing only, or refused the optional scope): `registrar.scope_missing`, so the panel can
 * ask for it instead of failing vaguely.
 *
 * @param {unknown} err
 * @returns {unknown}
 */
export function mapRegistrarError(err) {
  if (!(err instanceof CloudflareApiError)) {
    return err;
  }
  if (err.status === 401 || err.status === 403) {
    return registrarError(ERROR_CODES.REGISTRAR_SCOPE_MISSING);
  }
  if (err.status < 400 || err.status >= 500) {
    return err;
  }
  const code = codeFromTexts([err.message, ...(err.details?.errors ?? []).map((entry) => entry?.message)]);
  return code ? registrarError(code) : err;
}
