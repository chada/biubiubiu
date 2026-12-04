CREATE VIRTUAL TABLE `messages_fts` USING fts5(
  title, subtitle, body, source, fingerprint, data,
  content='messages',
  content_rowid='rowid',
  tokenize='trigram'
);
--> statement-breakpoint
INSERT INTO `messages_fts`(rowid, title, subtitle, body, source, fingerprint, data)
SELECT rowid, title, subtitle, body, source, fingerprint, data FROM `messages`;
--> statement-breakpoint
CREATE TRIGGER `messages_fts_ai` AFTER INSERT ON `messages`
BEGIN
  INSERT INTO `messages_fts`(rowid, title, subtitle, body, source, fingerprint, data)
  VALUES (new.rowid, new.title, new.subtitle, new.body, new.source, new.fingerprint, new.data);
END;
--> statement-breakpoint
CREATE TRIGGER `messages_fts_ad` AFTER DELETE ON `messages`
BEGIN
  INSERT INTO `messages_fts`(messages_fts, rowid, title, subtitle, body, source, fingerprint, data)
  VALUES ('delete', old.rowid, old.title, old.subtitle, old.body, old.source, old.fingerprint, old.data);
END;
--> statement-breakpoint
CREATE TRIGGER `messages_fts_au` AFTER UPDATE OF title, subtitle, body, source, fingerprint, data ON `messages`
BEGIN
  INSERT INTO `messages_fts`(messages_fts, rowid, title, subtitle, body, source, fingerprint, data)
  VALUES ('delete', old.rowid, old.title, old.subtitle, old.body, old.source, old.fingerprint, old.data);
  INSERT INTO `messages_fts`(rowid, title, subtitle, body, source, fingerprint, data)
  VALUES (new.rowid, new.title, new.subtitle, new.body, new.source, new.fingerprint, new.data);
END;
--> statement-breakpoint
CREATE INDEX `idx_push_logs_inbox` ON `push_logs` (`device_id`, `status`, `read_at`, `message_id`)
WHERE `hidden` = 0 AND `status` IN ('sent', 'skipped');
