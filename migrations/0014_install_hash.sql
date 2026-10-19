-- Install id: a long-lived HttpOnly cookie Safari copies into each Home Screen install, so a
-- reinstalled web app rebinds to its old device row instead of adding a duplicate.
ALTER TABLE `devices` ADD `install_hash` text;--> statement-breakpoint
CREATE INDEX `idx_devices_install` ON `devices` (`install_hash`);