-- Re-alerts: a critical message sent with `retry` is pushed again by the every-minute cron
-- until it is opened or marked read, or until `expire_at`. Deleting the message ends them.
CREATE TABLE `realerts` (
	`message_id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`retry_seconds` integer NOT NULL,
	`next_alert_at` integer NOT NULL,
	`expire_at` integer NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_realerts_next` ON `realerts` (`next_alert_at`);