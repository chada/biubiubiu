CREATE TABLE `event_silences` (
	`id` text PRIMARY KEY NOT NULL,
	`field` text NOT NULL,
	`value` text NOT NULL,
	`source` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_event_silences_field_value` ON `event_silences` (`field`,`value`);--> statement-breakpoint
ALTER TABLE `messages` ADD `source` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `severity` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `fingerprint` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `data` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `event_owner` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `silenced` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_messages_event_group` ON `messages` (`event_owner`,`source`,`fingerprint`,"created_at" DESC);