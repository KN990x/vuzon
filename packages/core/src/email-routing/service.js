import { CloudflareApiError } from '../cloudflare/client.js';
import { ERROR_CODES } from '../http/error-codes.js';
import { PanelRequestError } from '../http/panel-request-error.js';
import {
  CATCH_ALL_MUTATION_CODE,
  CATCH_ALL_MUTATION_ERROR,
  isCatchAllRule,
  isCatchAllRuleId,
} from './catch-all-guard.js';
import {
  destinationInUseError,
  findRulesUsingDestination,
  isUsableCatchAllForUsageScan,
  ruleAliasLabel,
} from './destination-usage.js';
import { createKeyedLock } from './keyed-lock.js';
import {
  isPanelEditableRule,
  NOT_EDITABLE_RULE_CODE,
  NOT_EDITABLE_RULE_ERROR,
} from './rule-actions.js';
import {
  countRulesForAlias,
  duplicateAliasError,
  duplicateDestinationError,
  hasRuleForAlias,
  inspectDestination,
  resolvePanelAction,
  unknownDestinationError,
  unverifiedDestinationError,
} from './rule-diagnostics.js';
import { buildRuleUpdatePayload, parseCloudflareRule } from './rule-update-payload.js';
import {
  addressSchema,
  catchAllUpdateSchema,
  cloudflareResourceIdSchema,
  ruleSchema,
  ruleUpdateSchema,
} from './validation.js';

function catchAllMutationError() {
  return new PanelRequestError(CATCH_ALL_MUTATION_ERROR, {
    status: 400,
    code: CATCH_ALL_MUTATION_CODE,
  });
}

function notEditableRuleError() {
  return new PanelRequestError(NOT_EDITABLE_RULE_ERROR, {
    status: 400,
    code: NOT_EDITABLE_RULE_CODE,
  });
}

/**
 * A 4xx from Cloudflare that says something about the request itself.
 *
 * 401/403 mean the token is wrong, not the request. 408/429 mean Cloudflare is throttling
 * or timing out: nothing about the payload is diagnosable, and the diagnostic fetches are
 * GETs that the client retries twice more on 429 — six extra calls and roughly a second of
 * backoff while already rate-limited, only to fall through to the generic message anyway.
 * Everything else in the 4xx range is worth inspecting.
 * @param {unknown} err
 */
function isDiagnosableClientError(err) {
  const status = Number(/** @type {{ status?: unknown } | null | undefined} */ (err)?.status);
  return err instanceof CloudflareApiError
    && Number.isFinite(status)
    && status >= 400
    && status < 500
    && ![401, 403, 408, 429].includes(status);
}

/**
 * Everything the panel does with Email Routing, for ONE zone, independent of HTTP.
 *
 * Every method takes the raw, untrusted input (route params, request bodies), validates it
 * with the zod schemas, and either returns the value the API answers with or throws:
 * a `ZodError`, a `PanelRequestError` (panel-written, safe to show) or a
 * `CloudflareApiError` (never shown verbatim). `resolveApiRouteError` turns any of them
 * into the response. The HTTP layer is therefore only an adapter, and every host of the
 * panel API behaves the same way — the self-hosted Express server and any other.
 *
 * @param {{
 *   cf: {
 *     fetchCloudflare: (requestPath: string, method?: string, body?: unknown) => Promise<any>,
 *     fetchAllCloudflare: (requestPath: string) => Promise<any[]>,
 *   },
 *   accountId: string,
 *   zoneId: string,
 *   domain: string | (() => string),
 *   otherZones?: () => Promise<Array<{ id: string, name: string }>>,
 *   lock?: <T>(key: string, run: () => Promise<T>) => Promise<T>,
 * }} options
 *   `domain` may be a function so a host reads it only where an alias is built.
 *   `otherZones`: the other zones of the same account the host knows about. Destinations belong
 *   to the account, so deleting one also has to look at the rules of these.
 *   `lock` serialises creates of the same alias; defaults to an in-process keyed lock.
 */
export function createEmailRoutingService({
  cf,
  accountId,
  zoneId,
  domain,
  otherZones = async () => [],
  lock = createKeyedLock(),
}) {
  // Both go into request paths: an id from a bad caller (`../`, `?`) would change which
  // Cloudflare endpoint is called, so they are held to the same shape as every other id.
  cloudflareResourceIdSchema.parse(accountId);
  cloudflareResourceIdSchema.parse(zoneId);
  const { fetchCloudflare, fetchAllCloudflare } = cf;
  const resolveDomain = () => (typeof domain === 'function' ? domain() : domain);

  const addressesPath = () => `/accounts/${accountId}/email/routing/addresses`;
  const rulesPath = () => `/zones/${zoneId}/email/routing/rules`;
  const rulePath = (ruleId) => `${rulesPath()}/${ruleId}`;
  const catchAllPath = () => `${rulesPath()}/catch_all`;

  const listRawAddresses = () => fetchAllCloudflare(addressesPath());
  const listRules = () => fetchAllCloudflare(rulesPath());

  /** Never delete a destination blindly when its usage cannot be verified. */
  const usageCheckFailed = (cause = undefined) => new PanelRequestError(
    'Could not verify whether this destination is still in use. Try again later.',
    { status: 502, code: ERROR_CODES.DEST_USAGE_CHECK_FAILED, cause },
  );

  /** Every rule of a zone that may forward somewhere, the catch-all included. */
  const listRulesForUsageScan = async (id) => {
    const path = `/zones/${cloudflareResourceIdSchema.parse(id)}/email/routing/rules`;
    const rules = await fetchAllCloudflare(path);
    // A list that did not come back as a list means the check could not run at all —
    // fail closed rather than treating it as "unused".
    if (!Array.isArray(rules)) {
      throw usageCheckFailed();
    }
    if (rules.some(isCatchAllRule)) {
      return rules;
    }
    const catchAll = await fetchCloudflare(`${path}/catch_all`);
    if (!isUsableCatchAllForUsageScan(catchAll)) {
      throw usageCheckFailed();
    }
    return [...rules, catchAll];
  };

  /**
   * Validated panel action → Cloudflare action. The address list is only fetched for a
   * `forward`: dropping mail needs no destination, so it costs no round trip.
   */
  const resolveAction = async (action) => (
    action.type === 'drop'
      ? resolvePanelAction(action, [])
      : resolvePanelAction(action, await listRawAddresses())
  );

  /**
   * Translates a Cloudflare failure while creating an alias into an actionable message.
   * It only runs on the error branch, so the two extra calls do not make the happy path
   * more expensive. When no cause is identified, the original error is rethrown and the
   * client gets the usual generic message.
   * @returns {Promise<never>}
   */
  const diagnoseRuleCreationFailure = async ({ err, aliasEmail, action }) => {
    if (!isDiagnosableClientError(err)) {
      throw err;
    }

    let addresses;
    let rules;
    try {
      [addresses, rules] = await Promise.all([listRawAddresses(), listRules()]);
    } catch {
      // Diagnostic fetches must not mask the original creation failure.
      throw err;
    }

    if (hasRuleForAlias(rules, aliasEmail)) {
      throw duplicateAliasError(aliasEmail);
    }

    // A `drop` rule has no destination to blame, so the address checks are skipped and
    // the original Cloudflare failure stands.
    if (action.type === 'forward') {
      for (const destEmail of action.value) {
        const destination = inspectDestination(addresses, destEmail);
        if (!destination.exists) {
          throw unknownDestinationError(destEmail);
        }
        if (!destination.verified) {
          throw unverifiedDestinationError(destEmail);
        }
      }
    }

    throw err;
  };

  /** Rule id for a mutation through the generic rule API; the catch-all has its own door. */
  const parseMutableRuleId = (rawId) => {
    const ruleId = cloudflareResourceIdSchema.parse(rawId);
    if (isCatchAllRuleId(ruleId)) {
      throw catchAllMutationError();
    }
    return ruleId;
  };

  /** The same guard on the rule itself: its matcher may be `all` under any id. */
  const fetchGuardedRule = async (ruleId) => {
    const rule = await fetchCloudflare(rulePath(ruleId));
    if (isCatchAllRule(rule)) {
      throw catchAllMutationError();
    }
    return rule;
  };

  return {
    /** Destinations, reduced to what the panel shows. */
    async listAddresses() {
      const result = await listRawAddresses();
      return result.map((address) => ({
        email: address.email,
        id: address.id,
        verified: address.verified,
      }));
    },

    /**
     * Adds a destination (Cloudflare then mails it a verification link).
     *
     * Diagnostic parity with rule creation: Cloudflare rejects a duplicate destination with
     * a generic 4xx, which reached the user as `cloudflare.generic` for something whose
     * actual answer is "it is already in your list". Checked on the ERROR branch only, so
     * the happy path still costs exactly one round trip.
     * @param {unknown} input
     */
    async createAddress(input) {
      const body = addressSchema.parse(input);
      try {
        return await fetchCloudflare(addressesPath(), 'POST', { email: body.email });
      } catch (err) {
        if (isDiagnosableClientError(err)) {
          // A failure here must not mask the original error.
          const addresses = await listRawAddresses().catch(() => null);
          if (addresses && inspectDestination(addresses, body.email).exists) {
            throw duplicateDestinationError(body.email);
          }
        }
        throw err;
      }
    },

    /**
     * Refuses to delete a destination still referenced by any rule (including the
     * catch-all) of this zone or of `otherZones`: Cloudflare deletes it from the whole
     * account and disables every rule that used it, so mail silently stops delivering.
     * @param {unknown} rawId
     */
    async deleteAddress(rawId) {
      const addressId = cloudflareResourceIdSchema.parse(rawId);
      const zones = [{ id: zoneId, name: '' }, ...(await otherZones())];

      // Every Cloudflare failure here means the same: usage could not be verified. Anything else
      // (the host saying the account must be reconnected) is not ours to rewrite.
      const [addresses, rulesByZone] = await Promise.all([
        listRawAddresses(),
        Promise.all(zones.map((zone) => listRulesForUsageScan(zone.id))),
      ]).catch((err) => {
        throw err instanceof CloudflareApiError ? usageCheckFailed(err) : err;
      });

      if (!Array.isArray(addresses)) {
        throw usageCheckFailed();
      }

      const address = addresses.find(
        (entry) => entry && typeof entry === 'object' && entry.id === addressId,
      );
      // The listing succeeded and the id is not in it: the destination is already gone.
      // 404, not 502 — retrying can never fix it.
      if (!address) {
        throw new PanelRequestError(
          'That destination no longer exists. Refresh the panel.',
          { status: 404, code: ERROR_CODES.DEST_NOT_FOUND },
        );
      }

      // Fail closed: never DELETE when the destination email cannot be resolved.
      if (typeof address.email !== 'string' || address.email.trim() === '') {
        throw usageCheckFailed();
      }

      const aliases = new Set();
      zones.forEach((zone, index) => {
        for (const rule of findRulesUsingDestination(rulesByZone[index], address.email)) {
          const label = ruleAliasLabel(rule);
          // An alias carries its domain; the catch-all of another zone needs it spelled out.
          aliases.add(zone.name && isCatchAllRule(rule) ? `${label} (${zone.name})` : label);
        }
      });
      if (aliases.size > 0) {
        throw destinationInUseError(address.email, [...aliases]);
      }

      await fetchCloudflare(`${addressesPath()}/${addressId}`, 'DELETE');
    },

    listRules,

    getCatchAll() {
      return fetchCloudflare(catchAllPath());
    },

    /**
     * Creates an alias. Serialised per alias (see `lock`), checked for duplicates BEFORE
     * calling Cloudflare — Cloudflare ACCEPTS a duplicate matcher and answers 200, yet only
     * the first rule processes the mail — and recounted afterwards, rolling back its own
     * rule if a twin appeared in the meantime.
     * @param {unknown} input
     */
    async createRule(input) {
      // Parsed BEFORE the lock: the alias is the lock key, and a malformed body should fail
      // validation immediately rather than queueing behind someone else's create.
      const { localPart, action } = ruleSchema.parse(input);
      const aliasEmail = `${localPart}@${resolveDomain()}`;

      return lock(aliasEmail, async () => {
        // Pre-flight check: the SPA already offers verified destinations only, but the
        // server cannot trust the client, and this way the error arrives clear right away.
        // Both lists in parallel: the happy path costs one round trip, not two.
        const [addresses, rules] = await Promise.all([
          action.type === 'forward' ? listRawAddresses() : [],
          listRules(),
        ]);

        if (hasRuleForAlias(rules, aliasEmail)) {
          throw duplicateAliasError(aliasEmail);
        }

        const payload = {
          name: aliasEmail,
          enabled: true,
          matchers: [{ type: 'literal', field: 'to', value: aliasEmail }],
          actions: [resolvePanelAction(action, addresses)],
        };

        let apiRes;
        try {
          apiRes = await fetchCloudflare(rulesPath(), 'POST', payload);
        } catch (err) {
          await diagnoseRuleCreationFailure({ err, aliasEmail, action });
        }

        // Post-create recount: if another rule for the same matcher appeared (race across
        // processes, or Cloudflare already had a twin), roll back ours and surface the same
        // duplicate error the pre-check would have — never leave a silent blackhole.
        // The rule exists by now: if the recount itself fails, report the creation as done
        // rather than an error the user would retry into a "duplicate".
        let rulesAfter;
        try {
          rulesAfter = await listRules();
        } catch {
          return apiRes;
        }
        if (countRulesForAlias(rulesAfter, aliasEmail) > 1) {
          const createdId = typeof apiRes?.id === 'string' ? apiRes.id : null;
          if (createdId) {
            try {
              await fetchCloudflare(rulePath(createdId), 'DELETE');
            } catch {
              // Best-effort rollback; the duplicate error below still tells the user.
            }
          }
          throw duplicateAliasError(aliasEmail);
        }

        return apiRes;
      });
    },

    /**
     * The ONLY way the catch-all reaches Cloudflare (see catch-all-guard.js).
     *
     * `matchers` is forced here and never read from the request — `all` is the only shape
     * Cloudflare accepts in this slot, and a catch-all that stopped catching everything
     * would silently blackhole mail. Omitting `action` preserves whatever is configured,
     * which is what makes a pure enable/disable safe on a Worker-backed catch-all.
     * @param {unknown} input
     */
    async updateCatchAll(input) {
      const { action, enabled } = catchAllUpdateSchema.parse(input);

      const catchAll = await fetchCloudflare(catchAllPath());
      const parsedRule = parseCloudflareRule(catchAll);

      const overrides = {};
      if (action !== undefined) {
        overrides.actions = [await resolveAction(action)];
      }

      const payload = buildRuleUpdatePayload(parsedRule, enabled ?? parsedRule.enabled ?? true, overrides);
      payload.matchers = [{ type: 'all' }];

      return fetchCloudflare(catchAllPath(), 'PUT', payload);
    },

    /**
     * Edits an alias: its action, its name, or whether it is enabled. This PUT replaces
     * `actions` wholesale, so a rule whose current action the panel cannot even describe
     * is never rewritten — that is how configuration made outside vuzon survives.
     * @param {unknown} rawId
     * @param {unknown} input
     */
    async updateRule(rawId, input) {
      const ruleId = parseMutableRuleId(rawId);
      const { action, name, enabled } = ruleUpdateSchema.parse(input);

      const rule = await fetchGuardedRule(ruleId);
      if (!isPanelEditableRule(rule)) {
        throw notEditableRuleError();
      }

      const overrides = {};
      if (action !== undefined) {
        overrides.actions = [await resolveAction(action)];
      }
      if (name !== undefined) {
        overrides.name = name;
      }

      const parsedRule = parseCloudflareRule(rule);
      const payload = buildRuleUpdatePayload(parsedRule, enabled ?? parsedRule.enabled ?? true, overrides);

      return fetchCloudflare(rulePath(ruleId), 'PUT', payload);
    },

    /**
     * Enables or disables an alias. Same guard as `updateRule`: an undescribable action
     * must not be rewritten, even for a pure enable/disable — buildRuleUpdatePayload still
     * sends the full object back.
     * @param {unknown} rawId
     * @param {boolean} enabled
     */
    async setRuleEnabled(rawId, enabled) {
      const ruleId = parseMutableRuleId(rawId);
      const rule = await fetchGuardedRule(ruleId);
      if (!isPanelEditableRule(rule)) {
        throw notEditableRuleError();
      }

      const payload = buildRuleUpdatePayload(parseCloudflareRule(rule), enabled);
      return fetchCloudflare(rulePath(ruleId), 'PUT', payload);
    },

    /**
     * Deletes an alias.
     *
     * NO `isPanelEditableRule` guard here, unlike PUT and enable/disable: that guard exists
     * because `buildRuleUpdatePayload` replaces `actions` wholesale, and deleting
     * reconstructs nothing. Applying it here made a rule with no actions (or two) impossible
     * to remove from the panel at all.
     * @param {unknown} rawId
     */
    async deleteRule(rawId) {
      const ruleId = parseMutableRuleId(rawId);
      await fetchGuardedRule(ruleId);
      await fetchCloudflare(rulePath(ruleId), 'DELETE');
    },
  };
}
