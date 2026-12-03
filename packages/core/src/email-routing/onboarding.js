import { cloudflareResourceIdSchema } from '../cloudflare/schemas.js';
import { ERROR_CODES } from '../http/error-codes.js';
import { PanelRequestError } from '../http/panel-request-error.js';

/** Cloudflare's own Email Routing MX hosts (`route1.mx.cloudflare.net` …). */
const CLOUDFLARE_MX_HOST = /^route\d+\.mx\.cloudflare\.net\.?$/i;

/**
 * Is this MX target one of Cloudflare's Email Routing hosts?
 * @param {unknown} content The record's `content` (the mail server host name).
 * @returns {boolean}
 */
export function isCloudflareMxHost(content) {
  return typeof content === 'string' && CLOUDFLARE_MX_HOST.test(content.trim());
}

/**
 * MX records that point somewhere other than Cloudflare Email Routing: another mail
 * provider is receiving this domain's mail. Enabling Email Routing replaces those records,
 * so the user must decide first — silently taking over a working mailbox is the one
 * onboarding mistake that loses mail.
 *
 * @param {unknown} records DNS records as Cloudflare lists them (`{ type, name, content }`).
 * @returns {Array<{ name: string, content: string, priority?: number }>}
 */
export function findForeignMxRecords(records) {
  if (!Array.isArray(records)) {
    return [];
  }
  return records
    .filter((record) => record
      && typeof record === 'object'
      && String(record.type).toUpperCase() === 'MX'
      && typeof record.content === 'string'
      && !isCloudflareMxHost(record.content))
    .map((record) => ({
      name: String(record.name ?? ''),
      content: record.content,
      ...(Number.isFinite(record.priority) ? { priority: record.priority } : {}),
    }));
}

/**
 * Cloudflare's Email Routing settings for a zone, reduced to what onboarding needs.
 *
 * @param {unknown} settings `GET /zones/{zone}/email/routing` result.
 * @returns {{ enabled: boolean, status: string, name: string | null }}
 */
export function normalizeRoutingSettings(settings) {
  const raw = /** @type {{ enabled?: unknown, status?: unknown, name?: unknown }} */ (
    settings && typeof settings === 'object' ? settings : {}
  );
  return {
    enabled: raw.enabled === true,
    // `ready`, `unconfigured`, `misconfigured`, `misconfigured/locked`, `unlocked`… kept as
    // Cloudflare sends it; the panel only branches on `enabled`.
    status: typeof raw.status === 'string' ? raw.status : 'unknown',
    name: typeof raw.name === 'string' ? raw.name : null,
  };
}

/**
 * @param {Array<{ content: string }>} records
 * @returns {PanelRequestError}
 */
export function foreignMxError(records) {
  const hosts = [...new Set(records.map((record) => record.content))].join(', ');
  return new PanelRequestError(
    `This domain already receives mail through ${hosts}. `
      + 'Enabling Email Routing would replace those MX records.',
    { status: 409, code: ERROR_CODES.ROUTING_FOREIGN_MX, params: { hosts } },
  );
}

/**
 * Turning Email Routing on for a zone: where it stands, and enabling it safely.
 *
 * Uses the same client interface as the service (`fetchCloudflare`, `fetchAllCloudflare`).
 *
 * @param {{
 *   cf: {
 *     fetchCloudflare: (requestPath: string, method?: string, body?: unknown) => Promise<any>,
 *     fetchAllCloudflare: (requestPath: string) => Promise<any[]>,
 *   },
 *   zoneId: string,
 * }} options
 */
export function createEmailRoutingOnboarding({ cf, zoneId }) {
  // Goes into every request path (see createEmailRoutingService).
  cloudflareResourceIdSchema.parse(zoneId);
  const routingPath = `/zones/${zoneId}/email/routing`;

  async function listForeignMx() {
    return findForeignMxRecords(await cf.fetchAllCloudflare(`/zones/${zoneId}/dns_records?type=MX`));
  }

  return {
    /** `GET /zones/{zone}/email/routing`, normalised. */
    async status() {
      return normalizeRoutingSettings(await cf.fetchCloudflare(routingPath));
    },

    /** MX records of another provider (empty when the zone is free to enable). */
    listForeignMx,

    /**
     * Everything the onboarding screen shows in one call: the routing state and whether
     * another provider holds the domain's mail.
     */
    async inspect() {
      const [settings, foreignMx] = await Promise.all([
        cf.fetchCloudflare(routingPath),
        listForeignMx(),
      ]);
      const routing = normalizeRoutingSettings(settings);
      return { ...routing, foreignMx, canEnable: !routing.enabled && foreignMx.length === 0 };
    },

    /**
     * Enables Email Routing: `POST /zones/{zone}/email/routing/dns`, which adds Cloudflare's
     * MX and SPF records and switches routing on.
     *
     * Refuses while another provider's MX records exist, unless `replaceForeignMx` is true
     * (the user has seen the hosts and chose to move the mail).
     *
     * @param {{ replaceForeignMx?: boolean }} [options]
     */
    async enable({ replaceForeignMx = false } = {}) {
      if (!replaceForeignMx) {
        const foreignMx = await listForeignMx();
        if (foreignMx.length > 0) {
          throw foreignMxError(foreignMx);
        }
      }
      await cf.fetchCloudflare(`${routingPath}/dns`, 'POST', {});
      return normalizeRoutingSettings(await cf.fetchCloudflare(routingPath));
    },
  };
}
