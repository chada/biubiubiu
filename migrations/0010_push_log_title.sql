ALTER TABLE `push_logs` ADD `title` text;--> statement-breakpoint
-- Backfill from messages that still exist; logs of already-deleted messages stay untitled.
UPDATE `push_logs` SET `title` = (
	SELECT `title` FROM `messages` m WHERE m.`id` = `push_logs`.`message_id` AND m.`encrypted` = 0 AND m.`title` != ''
) WHERE `message_id` IS NOT NULL;
