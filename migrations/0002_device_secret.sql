-- Device secret: lets a device rebind itself to a new push endpoint (pushsubscriptionchange)
-- without trusting the send-only device key. Only the sha256 hex digest is stored.
ALTER TABLE devices ADD COLUMN secret_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_devices_secret ON devices(secret_hash);

-- Existing devices are matched by exact endpoint on re-subscribe.
CREATE INDEX IF NOT EXISTS idx_devices_endpoint ON devices(endpoint);
