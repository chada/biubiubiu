ALTER TABLE `devices` ADD `push_session_id` text;--> statement-breakpoint
ALTER TABLE `push_logs` ADD `recipient_owner` text;
--> statement-breakpoint
-- Older deliveries can only be attributed if the original immutable identity still matches.
UPDATE push_logs SET recipient_owner = (SELECT owner_id FROM devices
  WHERE devices.id = push_logs.device_id AND devices.notification_identity = push_logs.device_identity)
WHERE device_identity IS NOT NULL;
--> statement-breakpoint
-- First claim is allowed. Account deletion removes registrations, except administrative
-- blocks, whose owner FK may be nulled only after the parent has disappeared.
CREATE TRIGGER immutable_registration_owner BEFORE UPDATE OF owner_id ON devices
WHEN OLD.owner_id IS NOT NULL AND OLD.owner_id IS NOT NEW.owner_id AND
  (NEW.owner_id IS NOT NULL OR OLD.disabled != 2 OR EXISTS (SELECT 1 FROM users WHERE id = OLD.owner_id))
BEGIN
  SELECT RAISE(ABORT, 'registration_owner_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER retire_registrations BEFORE DELETE ON users
BEGIN
  DELETE FROM devices WHERE owner_id = OLD.id AND disabled != 2;
  DELETE FROM device_groups WHERE device_id IN (SELECT id FROM devices WHERE owner_id = OLD.id);
  UPDATE devices SET secret_hash = NULL, install_hash = NULL, push_session_id = NULL,
    user_id = NULL, name = '', muted_groups = '[]', p256dh = '', auth = ''
    WHERE owner_id = OLD.id;
END;
