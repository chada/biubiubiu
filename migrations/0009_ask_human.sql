ALTER TABLE `messages` ADD `choices` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `answer` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `answered_at` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `answered_by` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `deadline_at` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `closed_at` integer;--> statement-breakpoint
CREATE INDEX `idx_messages_open_questions` ON `messages` (`closed_at`,`deadline_at`);