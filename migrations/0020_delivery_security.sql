CREATE TABLE `approval_audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`message_id` text NOT NULL,
	`event` text NOT NULL,
	`actor` text,
	`device_id` text,
	`verified` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_approval_audit_time` ON `approval_audit` (`created_at`);--> statement-breakpoint
CREATE TABLE `delivery_budgets` (
	`bucket` text PRIMARY KEY NOT NULL,
	`minute` integer NOT NULL,
	`used` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `api_tokens` ADD `expires_at` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `replacement_scope` text;
--> statement-breakpoint
-- A device key is a send capability. A previous owner must not retain it.
CREATE TRIGGER rotate_device_on_transfer AFTER UPDATE OF owner_id ON devices
WHEN OLD.owner_id IS NOT NEW.owner_id
BEGIN
  UPDATE devices SET device_key = lower(hex(randomblob(16))) WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER audit_question_created AFTER INSERT ON messages WHEN NEW.choices IS NOT NULL
BEGIN
  INSERT INTO approval_audit(message_id,event,actor,verified,created_at)
  VALUES(NEW.id,'asked',NEW.asked_by,0,NEW.created_at);
END;
--> statement-breakpoint
CREATE TRIGGER audit_question_closed AFTER UPDATE OF closed_at ON messages
WHEN NEW.choices IS NOT NULL AND NEW.closed_at IS NOT NULL AND OLD.closed_at IS NULL
BEGIN
  INSERT INTO approval_audit(message_id,event,actor,device_id,verified,created_at)
  VALUES(NEW.id,CASE WHEN NEW.answer IS NULL THEN 'expired' ELSE 'answered' END,
    (SELECT owner_id FROM devices WHERE id = NEW.closed_exclude_device_id),
    NEW.closed_exclude_device_id,NEW.answer_verified,NEW.closed_at);
END;
--> statement-breakpoint
-- Serialize the open-question cap with insertion, including concurrent personal tokens.
CREATE TRIGGER cap_open_questions BEFORE INSERT ON messages
WHEN NEW.choices IS NOT NULL AND NEW.event_owner != '' AND EXISTS (
  SELECT 1 FROM messages WHERE event_owner = NEW.event_owner AND choices IS NOT NULL
    AND closed_at IS NULL AND deadline_at > NEW.created_at
    AND (expires_at IS NULL OR expires_at > NEW.created_at) LIMIT 1 OFFSET 19
)
BEGIN
  SELECT RAISE(ABORT, 'open_question_limit');
END;
