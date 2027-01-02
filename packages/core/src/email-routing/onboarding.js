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

const hostName = (value) => String(value ?? '').trim().toLowerCase().replace(/\.$/, '');

/**
 * MX records of the domain itself that point somewhere other than Cloudflare Email Routing:
 * another mail provider is receiving its mail, and Cloudflare refuses to enable Email Routing
 * (error 2008) until the user deletes them. Those of a subdomain (a sending service on
 * `send.example.com`) do not get in the way.
 *
 * @param {unknown} records DNS records as Cloudflare lists them (`{ type, name, content }`).
 * @param {string} domain The zone's name.
 * @returns {Array<{ name: string, content: string, priority?: number }>}
 */
export function findForeignMxRecords(records, domain) {
  if (!Array.isArray(records)) {
    return [];
  }
  return records
    .filter((record) => record
      && typeof record === 'object'
      && String(record.type).toUpperCase() === 'MX'
      && hostName(record.name) === hostName(domain)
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
      + 'Delete those MX records in Cloudflare before enabling Email Routing.',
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
 *   domain: string,
 * }} options
 */
export function createEmailRoutingOnboarding({ cf, zoneId, domain }) {
  // Goes into every request path (see createEmailRoutingService).
  cloudflareResourceIdSchema.parse(zoneId);
  const routingPath = `/zones/${zoneId}/email/routing`;

  async function listForeignMx() {
    return findForeignMxRecords(await cf.fetchAllCloudflare(`/zones/${zoneId}/dns_records?type=MX`), domain);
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
     * Refuses while another provider's MX records exist, as Cloudflare does, but naming the
     * hosts: only the user can decide to move that mail, and deletes them in Cloudflare.
     */
    async enable() {
      const foreignMx = await listForeignMx();
      if (foreignMx.length > 0) {
        throw foreignMxError(foreignMx);
      }
      await cf.fetchCloudflare(`${routingPath}/dns`, 'POST', {});
      return normalizeRoutingSettings(await cf.fetchCloudflare(routingPath));
    },
  };
}
