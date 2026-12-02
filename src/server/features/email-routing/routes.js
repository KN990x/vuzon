import { createEmailRoutingService } from '@vuzon/core/email-routing/service';
import { createKeyedLock } from '@vuzon/core/email-routing/keyed-lock';
import { getPanelDomain } from '../../config/domain-env.js';
import { asyncHandler } from '../../bootstrap/async-handler.js';
import { createApiRateLimiter } from '../../platform/http/rate-limiters.js';

// Moved to @vuzon/core with the rest of the Email Routing logic; re-exported for the
// server's own callers and tests.
export { buildRuleUpdatePayload } from '@vuzon/core/email-routing/rule-update-payload';

/**
 * /api response contract (verified in tests/integration/server/app.test.js):
 *   - reads     → { result }
 *   - mutations → { ok: true }, plus `result` when Cloudflare returns the resource
 *   - errors    → { error, code, params? } with the matching HTTP status; `error` is an
 *                 English fallback and `code` is what the bilingual SPA renders
 *                 (@vuzon/core error codes)
 * Exceptions (flat envelopes, no `{ result }`):
 *   - `GET /api/me` → `{ rootDomain, username }`
 *   - `/api/login` and `/api/logout` → `{ success: true }`
 *
 * Every rule of what these routes do lives in `createEmailRoutingService` (@vuzon/core):
 * validation, the catch-all and not-editable guards, duplicate detection, the destination
 * usage check. This file is only the Express adapter for the panel's single zone.
 */
export function registerApiRoutes(app, {
  env = process.env,
  requireAuth,
  credentialStore,
  cloudflareClient,
  apiLimiter = createApiRateLimiter(),
} = {}) {
  // requireAuth BEFORE the limiter: requests without a session die at the 401 without
  // burning the shared quota (otherwise an anonymous client could exhaust it and lock
  // out the legitimate user; with TRUST_PROXY off every IP collapses into one).
  const gate = [requireAuth, apiLimiter];

  // One lock for the lifetime of the app: it is what serialises two creates of the same
  // alias, so it must outlive any single request.
  const lock = createKeyedLock();

  // Built per request: the zone and account ids are read from `env` at call time, exactly
  // as before the service existed (auto-configuration fills them in at startup).
  const service = () => createEmailRoutingService({
    cf: cloudflareClient,
    accountId: env.CF_ACCOUNT_ID,
    zoneId: env.CF_ZONE_ID,
    domain: () => getPanelDomain(env),
    lock,
  });

  // Flat envelope (not `{ result }`) — kept for the SPA `Profile` type.
  app.get('/api/me', ...gate, (_req, res) => {
    res.json({
      rootDomain: getPanelDomain(env),
      username: credentialStore.getUsername(),
    });
  });

  app.get('/api/addresses', ...gate, asyncHandler(async (_req, res) => {
    res.json({ result: await service().listAddresses() });
  }));

  app.post('/api/addresses', ...gate, asyncHandler(async (req, res) => {
    const result = await service().createAddress(req.body);
    res.json({ ok: true, result });
  }));

  app.delete('/api/addresses/:id', ...gate, asyncHandler(async (req, res) => {
    await service().deleteAddress(req.params.id);
    res.json({ ok: true });
  }));

  app.get('/api/rules', ...gate, asyncHandler(async (_req, res) => {
    res.json({ result: await service().listRules() });
  }));

  app.get('/api/rules/catch-all', ...gate, asyncHandler(async (_req, res) => {
    res.json({ result: await service().getCatchAll() });
  }));

  app.post('/api/rules', ...gate, asyncHandler(async (req, res) => {
    const result = await service().createRule(req.body);
    res.json({ ok: true, result });
  }));

  // MUST stay registered before `PUT /api/rules/:id`: `cloudflareResourceIdSchema` accepts
  // hyphens, so the parametrised route would happily swallow `catch-all` and ask
  // Cloudflare for a rule that does not exist.
  app.put('/api/rules/catch-all', ...gate, asyncHandler(async (req, res) => {
    const result = await service().updateCatchAll(req.body);
    res.json({ ok: true, result });
  }));

  app.put('/api/rules/:id', ...gate, asyncHandler(async (req, res) => {
    const result = await service().updateRule(req.params.id, req.body);
    res.json({ ok: true, result });
  }));

  app.post('/api/rules/:id/enable', ...gate, asyncHandler(async (req, res) => {
    const result = await service().setRuleEnabled(req.params.id, true);
    res.json({ ok: true, result });
  }));

  app.post('/api/rules/:id/disable', ...gate, asyncHandler(async (req, res) => {
    const result = await service().setRuleEnabled(req.params.id, false);
    res.json({ ok: true, result });
  }));

  app.delete('/api/rules/:id', ...gate, asyncHandler(async (req, res) => {
    await service().deleteRule(req.params.id);
    res.json({ ok: true });
  }));
}
