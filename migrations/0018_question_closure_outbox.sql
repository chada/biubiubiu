CREATE TABLE `question_closures` (
	`message_id` text NOT NULL,
	`device_id` text NOT NULL,
	`device_version` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`reason` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`due_at` integer NOT NULL,
	`lease_token` text,
	`lease_until` integer,
	`finished_at` integer,
	PRIMARY KEY(`message_id`, `device_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_question_closures_due` ON `question_closures` (`due_at`) WHERE state IN ('pending', 'retry', 'leased');--> statement-breakpoint
CREATE INDEX `idx_question_closures_finished` ON `question_closures` (`finished_at`);--> statement-breakpoint
ALTER TABLE `devices` ADD `notification_version` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `devices` ADD `notification_identity` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `closed_exclude_device_id` text;--> statement-breakpoint
ALTER TABLE `push_logs` ADD `device_version` text;
--> statement-breakpoint
ALTER TABLE `push_logs` ADD `device_identity` text;
--> statement-breakpoint
CREATE INDEX `idx_push_logs_receipt` ON `push_logs` (`message_id`, `status`, `device_id`);
--> statement-breakpoint
-- Existing logs deliberately remain unversioned: historical ownership cannot be inferred.
UPDATE devices SET notification_version = lower(hex(randomblob(16))), notification_identity = lower(hex(randomblob(16)));
--> statement-breakpoint
CREATE TRIGGER devices_notification_insert AFTER INSERT ON devices
BEGIN
  UPDATE devices SET notification_version = lower(hex(randomblob(16))),
    notification_identity = lower(hex(randomblob(16))) WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER devices_notification_version
AFTER UPDATE OF owner_id, disabled, secret_hash, endpoint, p256dh, auth ON devices
WHEN OLD.owner_id IS NOT NEW.owner_id OR OLD.disabled IS NOT NEW.disabled
  OR OLD.secret_hash IS NOT NEW.secret_hash OR OLD.endpoint IS NOT NEW.endpoint
  OR OLD.p256dh IS NOT NEW.p256dh OR OLD.auth IS NOT NEW.auth
BEGIN
  UPDATE devices SET notification_version = lower(hex(randomblob(16))),
    notification_identity = CASE WHEN OLD.owner_id IS NOT NEW.owner_id
      OR OLD.disabled IS NOT NEW.disabled OR OLD.secret_hash IS NOT NEW.secret_hash
      THEN lower(hex(randomblob(16))) ELSE OLD.notification_identity END
    WHERE id = NEW.id;
END;
--> statement-breakpoint
-- The closure and every recipient task commit or roll back as one statement.
CREATE TRIGGER messages_enqueue_closure AFTER UPDATE OF closed_at ON messages
WHEN OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL AND NEW.choices IS NOT NULL
BEGIN
  DELETE FROM realerts WHERE message_id = NEW.id;
  INSERT OR IGNORE INTO question_closures
    (message_id, device_id, device_version, created_at, due_at)
    SELECT NEW.id, d.id, d.notification_version, NEW.closed_at, NEW.closed_at
    FROM devices d JOIN push_logs inbox ON inbox.device_id = d.id
    WHERE inbox.message_id = NEW.id AND inbox.status = 'sent' AND inbox.hidden = 0
      AND inbox.device_identity = d.notification_identity AND d.notification_identity != ''
      AND d.notification_version != '' AND d.disabled = 0
      AND d.id != COALESCE(NEW.closed_exclude_device_id, '')
      -- Visibility and current-subscription delivery are separate proofs. A re-alert
      -- can refresh delivery evidence, but cannot restore a hidden/old-identity inbox.
      AND EXISTS (SELECT 1 FROM push_logs delivery WHERE delivery.message_id = NEW.id
        AND delivery.device_id = d.id AND delivery.status IN ('sent', 'realert') AND delivery.hidden = 0
        AND delivery.device_identity = d.notification_identity AND delivery.device_version = d.notification_version);
  INSERT OR IGNORE INTO question_closures
    (message_id, device_id, device_version, state, reason, created_at, due_at, finished_at)
    SELECT NEW.id, '', '', 'canceled', 'no_recipients', NEW.closed_at, NEW.closed_at, NEW.closed_at
    WHERE NOT EXISTS (SELECT 1 FROM question_closures WHERE message_id = NEW.id);
END;
--> statement-breakpoint
-- An initial/re-alert push may finish after closure. Its recorded snapshot must still match.
CREATE TRIGGER push_logs_enqueue_late_closure AFTER INSERT ON push_logs
WHEN NEW.status IN ('sent', 'realert') AND NEW.device_version IS NOT NULL AND NEW.hidden = 0
BEGIN
  INSERT OR IGNORE INTO question_closures
    (message_id, device_id, device_version, created_at, due_at)
    SELECT m.id, d.id, d.notification_version, m.closed_at, m.closed_at
    FROM messages m JOIN devices d ON d.id = NEW.device_id
    WHERE m.id = NEW.message_id AND m.closed_at IS NOT NULL AND m.choices IS NOT NULL
      AND d.disabled = 0 AND NEW.device_version = d.notification_version
      AND NEW.device_identity = d.notification_identity
      AND d.id != COALESCE(m.closed_exclude_device_id, '')
      AND EXISTS (SELECT 1 FROM push_logs inbox WHERE inbox.message_id = m.id AND inbox.device_id = d.id
        AND inbox.status = 'sent' AND inbox.hidden = 0 AND inbox.device_identity = d.notification_identity);
END;
