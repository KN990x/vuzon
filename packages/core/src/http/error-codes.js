/**
 * Stable machine-readable codes for every user-facing API error.
 *
 * The panel is bilingual and the language lives in the browser (see
 * `packages/panel/src/i18n/`), so the server no longer decides which language the user reads.
 * Every error response carries `{ error, code, params? }`:
 *
 *   - `code`   is this table. The SPA renders the message from it.
 *   - `error`  is an ENGLISH fallback, for clients with no catalogue (curl, logs, a
 *              future CLI) and for codes the SPA does not know yet.
 *   - `params` carries the values interpolated into the message (an email, an alias),
 *              never anything coming from Cloudflare.
 *
 * The invariant still holds: no Cloudflare text reaches the client.
 * `CLOUDFLARE_GENERIC` is precisely the code for "something upstream failed and we are
 * not saying what".
 *
 * Adding a code here without adding `error.<code>` to BOTH catalogues
 * (`packages/panel/src/i18n/en.ts` and `es.ts`) is a CI failure — see
 * tests/architecture/error-codes-guard.test.js. `api-errors.ts` only renders them.
 */
export const ERROR_CODES = Object.freeze({
  AUTH_SETUP_REQUIRED: 'auth.setup_required',
  AUTH_INVALID_CREDENTIALS: 'auth.invalid_credentials',
  AUTH_CURRENT_PASSWORD_INVALID: 'auth.current_password_invalid',
  AUTH_UNAUTHORIZED: 'auth.unauthorized',
  // Hosts that hold a Cloudflare token on the user's behalf (OAuth) rather than one from the
  // environment: the token was revoked or can no longer be refreshed, so the user has to
  // connect their Cloudflare account again. The self-hosted server never sends it.
  AUTH_RECONNECT_REQUIRED: 'auth.reconnect_required',
  SETUP_ALREADY_DONE: 'setup.already_done',
  // Self-hosted only: the setup wizard was opened through a host name that is not a local
  // or allow-listed one (DNS rebinding guard, apps/selfhost-server/platform/http/setup-host-guard.js).
  SETUP_HOST_NOT_ALLOWED: 'setup.host_not_allowed',
  RATE_LIMIT_LOGIN: 'rate_limit.login',
  // Setup and the two /api/account/* routes. They are not login, and rendering the login
  // copy ("too many sign-in attempts") for a throttled password change misdescribed what
  // the user had just done.
  RATE_LIMIT_CREDENTIAL: 'rate_limit.credential',
  RATE_LIMIT_API: 'rate_limit.api',
  VALIDATION_INVALID: 'validation.invalid',
  REQUEST_MALFORMED: 'request.malformed',
  REQUEST_TOO_LARGE: 'request.too_large',
  RULES_CATCH_ALL_READONLY: 'rules.catch_all_readonly',
  RULES_NOT_EDITABLE: 'rules.not_editable',
  RULES_DUPLICATE_ALIAS: 'rules.duplicate_alias',
  DEST_UNKNOWN: 'dest.unknown',
  DEST_UNVERIFIED: 'dest.unverified',
  DEST_IN_USE: 'dest.in_use',
  DEST_NOT_FOUND: 'dest.not_found',
  DEST_DUPLICATE: 'dest.duplicate',
  DEST_USAGE_CHECK_FAILED: 'dest.usage_check_failed',
  ROUTING_FOREIGN_MX: 'routing.foreign_mx',
  // Multi-zone hosts (the self-hosted server manages one zone from DOMAIN and never sends
  // these). NOT_FOUND is a 404 that does not say whether the zone does not exist or belongs
  // to someone else; LOST_ACCESS is a zone the user had, whose Cloudflare account no longer
  // reaches it.
  ZONE_NOT_FOUND: 'zone.not_found',
  ZONE_LOST_ACCESS: 'zone.lost_access',
  // Domain purchase (Cloudflare Registrar). See registrar/errors.js for what maps here.
  REGISTRAR_UNAVAILABLE: 'registrar.unavailable',
  REGISTRAR_TLD_UNSUPPORTED: 'registrar.tld_unsupported',
  REGISTRAR_PREMIUM_UNSUPPORTED: 'registrar.premium_unsupported',
  REGISTRAR_PRICE_CHANGED: 'registrar.price_changed',
  REGISTRAR_PAYMENT_METHOD_MISSING: 'registrar.payment_method_missing',
  REGISTRAR_PAYMENT_FAILED: 'registrar.payment_failed',
  REGISTRAR_CONTACT_MISSING: 'registrar.contact_missing',
  REGISTRAR_AGREEMENT_REQUIRED: 'registrar.agreement_required',
  REGISTRAR_IN_PROGRESS: 'registrar.in_progress',
  REGISTRAR_FAILED: 'registrar.failed',
  REGISTRAR_STATUS_UNKNOWN: 'registrar.status_unknown',
  REGISTRAR_SCOPE_MISSING: 'registrar.scope_missing',
  CSRF_BLOCKED: 'csrf.blocked',
  CLOUDFLARE_GENERIC: 'cloudflare.generic',
  SERVER_INTERNAL: 'server.internal',
  SERVER_NOT_FOUND: 'server.not_found',
});
