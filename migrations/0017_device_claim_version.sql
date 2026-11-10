ALTER TABLE `devices` ADD `claim_version` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint

-- Includes admin, bulk, account deletion and install-secret rotation paths. Metadata
-- and heartbeat writes do not invalidate a user's ownership confirmation.
CREATE TRIGGER devices_claim_version
AFTER UPDATE OF owner_id, disabled, secret_hash ON devices
WHEN OLD.owner_id IS NOT NEW.owner_id
  OR OLD.disabled IS NOT NEW.disabled
  OR OLD.secret_hash IS NOT NEW.secret_hash
BEGIN
  UPDATE devices SET claim_version = OLD.claim_version + 1 WHERE id = NEW.id;
END;
