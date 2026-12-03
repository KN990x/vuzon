-- vuzon: quotas that survive "Delete my account" (from a security review). Expand only.
--
-- The daily quotas (new destinations and requested purchases) used to be counted in the user's rows
-- (`audit_log`, `domain_purchases`), which cascade on account deletion: deleting and signing back
-- in reset them. Here they are counted per Cloudflare person, using the SHA-256 of their `sub`
-- (never the plain `sub` or an email) and with no foreign key to `users`, so they are not deleted
-- with the account. They only matter for the quota window (24 h): the daily cron deletes older rows.
--
-- The reservation is a single INSERT … SELECT … WHERE (count) < limit: atomic in D1, so two
-- concurrent requests cannot both get past the limit.
CREATE TABLE quota_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX quota_usage_subject ON quota_usage (subject, action, created_at);
CREATE INDEX quota_usage_created_at ON quota_usage (created_at);
