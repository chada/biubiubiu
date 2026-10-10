-- Devices: one row per push subscription (device). Stable across endpoint rotation via device_key.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  device_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  group_name TEXT NOT NULL DEFAULT 'default',
  tags TEXT NOT NULL DEFAULT '[]',
  muted_groups TEXT NOT NULL DEFAULT '[]',
  user_id TEXT,
  platform TEXT NOT NULL DEFAULT '',
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);
CREATE INDEX IF NOT EXISTS idx_devices_group ON devices(group_name);

-- Messages: server-side archive of everything pushed.
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  notif_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  body_type TEXT NOT NULL DEFAULT 'text',
  url TEXT,
  group_name TEXT NOT NULL DEFAULT 'default',
  icon TEXT,
  image TEXT,
  level TEXT NOT NULL DEFAULT 'active',
  badge INTEGER,
  copy_text TEXT,
  action TEXT,
  is_archive INTEGER NOT NULL DEFAULT 1,
  encrypted INTEGER NOT NULL DEFAULT 0,
  ciphertext TEXT,
  iv TEXT,
  ttl_seconds INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  read INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_name);
CREATE INDEX IF NOT EXISTS idx_messages_notif ON messages(notif_id);
CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at);

-- Push logs: per message x device delivery result.
CREATE TABLE IF NOT EXISTS push_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT,
  device_id TEXT,
  device_name TEXT,
  status TEXT NOT NULL,
  http_status INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_logs_created ON push_logs(created_at DESC);

-- Scheduled pushes: delivered by the every-minute cron.
CREATE TABLE IF NOT EXISTS scheduled (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_scheduled_pending ON scheduled(status, scheduled_at);

-- Rate limiting windows (per credential hash, per minute).
CREATE TABLE IF NOT EXISTS rate_limits (
  credential TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (credential, window_start)
);
