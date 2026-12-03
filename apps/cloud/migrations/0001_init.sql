-- vuzon: initial schema.
--
-- Data minimisation: neither the user's email nor their aliases are stored (they are read live from
-- Cloudflare). Dates are milliseconds since epoch (INTEGER). Tokens are encrypted with
-- AES-256-GCM (src/worker/crypto/token-crypto.ts); sessions and OAuth `state` values are stored only
-- as SHA-256. Two-step migrations (expand/contract): anything destructive goes in a separate migration.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  -- `sub` from /oauth2/userinfo: the only identifier of the person.
  cf_user_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

-- One OAuth connection per user. `generation` increases on every refresh: the UPDATE with
-- `WHERE generation = ?` stops two concurrent refreshes from overwriting each other (ConnectionBroker).
CREATE TABLE cf_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  granted_scopes TEXT NOT NULL DEFAULT '',
  has_registrar INTEGER NOT NULL DEFAULT 0 CHECK (has_registrar IN (0, 1)),
  access_token_enc TEXT,
  refresh_token_enc TEXT,
  access_expires_at INTEGER,
  refresh_expires_at INTEGER,
  key_id TEXT NOT NULL,
  generation INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reauth_required', 'revoked')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Zones the user chose to manage. Removing one here does not touch Cloudflare.
CREATE TABLE user_zones (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  zone_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  zone_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'lost_access')),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, zone_id)
);

-- `id` is the SHA-256 (hex) of the cookie token: the token itself is never stored.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  absolute_expires_at INTEGER NOT NULL,
  user_agent_hash TEXT
);
CREATE INDEX sessions_user_id ON sessions (user_id);
CREATE INDEX sessions_idle_expires_at ON sessions (idle_expires_at);

-- Single-use OAuth `state` (10 min). `id` is the SHA-256 of the state; the PKCE verifier is
-- encrypted. `user_id` only for `upgrade` (requesting the Registrar scope for a signed-in user).
CREATE TABLE oauth_states (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('login', 'upgrade')),
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  verifier_enc TEXT NOT NULL,
  return_to TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX oauth_states_expires_at ON oauth_states (expires_at);

-- Audit log without emails or Cloudflare content: which action, on which id and with what outcome.
-- Purged after 90 days (daily cron).
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  target TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'denied', 'error')),
  created_at INTEGER NOT NULL
);
CREATE INDEX audit_log_user_id ON audit_log (user_id);
CREATE INDEX audit_log_created_at ON audit_log (created_at);

-- Daily counters (users, logins, Cloudflare requests…) to keep an eye on the free-tier quotas.
CREATE TABLE daily_metrics (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);
