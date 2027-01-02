import { CloudflareApiError } from '../cloudflare/client.js';
import { cloudflareResourceIdSchema } from '../cloudflare/schemas.js';
import { ERROR_CODES } from '../http/error-codes.js';
import {
  failedRegistrationCode,
  mapRegistrarError,
  registrarError,
  unregistrableReasonCode,
} from './errors.js';
import { normalizePricing, samePrice } from './pricing.js';
import {
  cloudflareDomainListSchema,
  cloudflareRegistrationSchema,
  domainCheckInputSchema,
  domainNameSchema,
  domainSearchInputSchema,
  registrationInputSchema,
} from './schemas.js';
import { normalizePurchaseState, PURCHASE_STATES } from './states.js';

/**
 * A checked domain as the panel shows it.
 * @param {import('zod').infer<typeof import('./schemas.js').cloudflareDomainCheckItemSchema>} item
 */
function toDomainOffer(item) {
  const pricing = normalizePricing(item.pricing);
  // Registrable but without a price the panel can state exactly: not offered.
  const reasonCode = unregistrableReasonCode(item)
    ?? (pricing ? null : ERROR_CODES.REGISTRAR_UNAVAILABLE);
  return {
    name: item.name.toLowerCase(),
    available: reasonCode === null,
    reasonCode,
    tier: item.tier ?? null,
    pricing,
  };
}

/**
 * Offers of a `domain-check` or `domain-search` answer, or 502 when it does not have the expected
 * shape: that is Cloudflare's doing, not something wrong with what the user typed.
 * @param {unknown} result
 */
function parseDomainOffers(result) {
  const parsed = cloudflareDomainListSchema.safeParse(result);
  if (!parsed.success) {
    throw new CloudflareApiError('Cloudflare returned a domain list with an unexpected shape', {
      status: 502,
      code: 'invalid_registrar_shape',
      retryable: false,
    });
  }
  return parsed.data.map(toDomainOffer);
}

/**
 * State of a registration as Cloudflare reports it and, when it failed, why.
 * @param {unknown} result
 * @returns {{ state: ReturnType<typeof normalizePurchaseState>, errorCode: string | null }}
 */
function parseRegistration(result) {
  const parsed = cloudflareRegistrationSchema.safeParse(result ?? {});
  const state = parsed.success
    ? normalizePurchaseState(parsed.data.state ?? parsed.data.status)
    : PURCHASE_STATES.UNKNOWN;
  return {
    state,
    errorCode: state === PURCHASE_STATES.FAILED ? failedRegistrationCode(parsed.data?.error) : null,
  };
}

/**
 * Await a Cloudflare call; a Registrar failure becomes its `registrar.*` code.
 * @template T
 * @param {Promise<T>} promise
 * @returns {Promise<T>}
 */
async function registrarCall(promise) {
  try {
    return await promise;
  } catch (err) {
    throw mapRegistrarError(err);
  }
}

/**
 * Domain search and purchase through Cloudflare Registrar, for ONE account.
 *
 * Purchases are never retried by the client (only GETs are) and always ask for an
 * asynchronous answer (`Prefer: respond-async`): a registration that outlived the client's
 * own timeout must not look failed and be bought twice. The result says whether it already
 * finished (`httpStatus` 201) or is running (202, poll `registrationStatus`).
 *
 * @param {{
 *   cf: {
 *     fetchCloudflare: (requestPath: string, method?: string, body?: unknown) => Promise<any>,
 *     fetchCloudflareResponse: (
 *       requestPath: string, method?: string, body?: unknown,
 *       options?: { headers?: Record<string, string> },
 *     ) => Promise<{ status: number, result: any }>,
 *   },
 *   accountId: string,
 * }} options
 */
export function createRegistrarService({ cf, accountId }) {
  // Goes into every request path (see createEmailRoutingService).
  cloudflareResourceIdSchema.parse(accountId);
  const base = `/accounts/${accountId}/registrar`;

  async function check(input) {
    const { domains } = domainCheckInputSchema.parse(input);
    const result = await registrarCall(cf.fetchCloudflare(`${base}/domain-check`, 'POST', { domains }));
    return parseDomainOffers(result);
  }

  return {
    /** `GET …/domain-search`: suggestions for a name, with availability and price. */
    async search(input) {
      const { q, limit } = domainSearchInputSchema.parse(input);
      const query = new URLSearchParams({ q, ...(limit ? { limit: String(limit) } : {}) });
      const result = await registrarCall(cf.fetchCloudflare(`${base}/domain-search?${query}`));
      return parseDomainOffers(result);
    },

    /** `POST …/domain-check`: up to 20 exact names. */
    check,

    /**
     * Buys a domain at the price the user confirmed. Re-checks availability and price
     * first, so a stale screen cannot charge a different amount.
     *
     * @param {unknown} input `{ domain, expectedPrice: { currency, amount } }`
     * @returns {Promise<{ domain: string, state: string, httpStatus: 201 | 202 }>}
     */
    async register(input) {
      const { domain, expectedPrice } = registrationInputSchema.parse(input);

      const [offer] = await check({ domains: [domain] });
      if (!offer || offer.name !== domain) {
        throw registrarError(ERROR_CODES.REGISTRAR_STATUS_UNKNOWN, { domain });
      }
      if (offer.reasonCode) {
        throw registrarError(offer.reasonCode, { domain });
      }
      if (!samePrice(offer.pricing?.registration, expectedPrice)) {
        throw registrarError(ERROR_CODES.REGISTRAR_PRICE_CHANGED, {
          domain,
          currency: offer.pricing?.registration.currency,
          amount: offer.pricing?.registration.amount,
        });
      }

      const { status, result } = await registrarCall(cf.fetchCloudflareResponse(
        `${base}/registrations`,
        'POST',
        { domain_name: domain },
        { headers: { Prefer: 'respond-async' } },
      ));
      const { state: reported, errorCode } = parseRegistration(result);
      // 201 is Cloudflare saying it finished; 202 (or anything else 2xx) that it is running.
      const httpStatus = status === 201 ? 201 : 202;
      const state = reported !== PURCHASE_STATES.UNKNOWN
        ? reported
        : httpStatus === 201 ? PURCHASE_STATES.SUCCEEDED : PURCHASE_STATES.IN_PROGRESS;
      if (errorCode) {
        throw registrarError(errorCode, { domain });
      }
      return { domain, state, httpStatus };
    },

    /**
     * `GET …/registrations/{domain}/registration-status`, normalised. A failed purchase
     * is a state here, not an error: polling it is a successful read. `errorCode` says why.
     *
     * @param {unknown} rawDomain
     * @returns {Promise<{ domain: string, state: string, errorCode: string | null }>}
     */
    async registrationStatus(rawDomain) {
      const domain = domainNameSchema.parse(rawDomain);
      const result = await registrarCall(
        cf.fetchCloudflare(`${base}/registrations/${encodeURIComponent(domain)}/registration-status`),
      );
      return { domain, ...parseRegistration(result) };
    },
  };
}
