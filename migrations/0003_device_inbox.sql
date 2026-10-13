-- Per-device inbox: each device reads and hides its own copy of a message.
-- The inbox is derived from push_logs (one row per message x device).
ALTER TABLE push_logs ADD COLUMN read_at INTEGER;
ALTER TABLE push_logs ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_push_logs_device ON push_logs(device_id, created_at DESC);
