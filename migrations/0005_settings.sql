-- Server-side settings. Holds the VAPID key pair generated on first use when the
-- VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY secrets are not set.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
