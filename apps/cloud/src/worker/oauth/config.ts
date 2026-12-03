// Cloudflare OAuth configuration: EVERYTHING that depends on how the real server behaves
// lives here, in one place.
//
// Validated against real Cloudflare in the phase 0 spike (2026-12-02).
// The ids come from `GET /client/v4/oauth/scopes`.
//
// - `openid` CANNOT be requested (invalid_scope on a custom client): the `sub` still comes from
//   `/oauth2/userinfo` with any token.
// - `offline_access` gives the refresh token, but only if the client has the `refresh_token` grant.
// - Reading the Email Routing status (`GET /zones/{z}/email/routing` and `/dns`) needs Zone Settings
//   Read; enabling it, Zone Settings Write. The Email Routing scopes are not enough (403, code 10000).
// - The account comes from `zone.account.id`: `account-settings.read` is not needed.

/**
 * Scopes requested at login: the minimum the panel works with (tested on 2026-12-02 with
 * exactly these). The Email Routing write scopes include read.
 */
export const LOGIN_SCOPES = [
  'offline_access',
  'zone.read',
  'dns.read',
  'zone-settings.read',
  'email-routing-rule.write',
  'email-routing-address.write',
  'zone-settings.write',
] as const

/** The app does not work without these: if they are missing from the grant, login is cancelled. */
export const REQUIRED_SCOPES = [
  'offline_access',
  'zone.read',
  'dns.read',
  'zone-settings.read',
  'email-routing-rule.write',
  'email-routing-address.write',
] as const

/**
 * Enabling Email Routing from the app (`POST /zones/{z}/email/routing/dns`). It is broad (all the
 * zone's settings), so it is not mandatory: it is requested at login, but Cloudflare's consent
 * screen lets the user untick it, and then onboarding offers to authorize again or to enable it in
 * Cloudflare.
 */
export const ROUTING_ENABLE_SCOPE = 'zone-settings.write'

/**
 * Domain purchase (phase 5). Not requested at login: only via "Buy a domain", through
 * `/auth/upgrade?scope=registrar`. Validated in the spike: search, price and status work with it.
 */
export const REGISTRAR_SCOPE = 'registrar-domains.admin'

/**
 * Listing accounts (`GET /accounts`) to buy a domain when the user has no zone yet (the account
 * usually comes from `zone.account.id`). Requested together with Registrar in the upgrade. Not
 * checked against real Cloudflare which exact scope `GET /accounts` needs with an OAuth token: if it
 * fails, the purchase is only offered in the accounts of the user's zones.
 */
export const ACCOUNTS_SCOPE = 'account-settings.read'

/** What the Registrar upgrade requests (on top of what was already granted). */
export const REGISTRAR_UPGRADE_SCOPES = [REGISTRAR_SCOPE, ACCOUNTS_SCOPE] as const

/**
 * Optional permissions kept when signing in again with an open session (Reconnect): if they
 * were already granted, `/auth/login` requests them again together with `LOGIN_SCOPES`. Only
 * these: nothing vuzon does not know about is requested from the grant.
 */
export const RECONNECT_KEEPS_SCOPES = [...REGISTRAR_UPGRADE_SCOPES] as const

/** OAuth server paths, relative to `CF_OAUTH_BASE` (https://dash.cloudflare.com). */
export const OAUTH_PATHS = {
  authorize: '/oauth2/auth',
  token: '/oauth2/token',
  revoke: '/oauth2/revoke',
  userinfo: '/oauth2/userinfo',
} as const

/**
 * Client authentication at the token endpoint: `client_secret_basic` (Authorization Basic
 * header). Cloudflare also advertises `client_secret_post`.
 */
export const TOKEN_AUTH_METHOD = 'client_secret_basic' as const

// Refresh tokens: Cloudflare ROTATES them on every refresh (spike, 2026-12-02). Reusing the previous
// one worked once right afterwards (there is some leeway), but we don't rely on it: the new one is
// always stored. The access token lasts 3600 s and is opaque (93 characters).

/** Lifetime of the OAuth `state` (and of its cookie). */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000

/** If Cloudflare gives no `expires_in`, assumed lifetime of the access token. */
export const DEFAULT_ACCESS_TTL_S = 3600

/** Callback path in the app; the redirect URI is the request origin + this path. */
export const CALLBACK_PATH = '/auth/callback'
