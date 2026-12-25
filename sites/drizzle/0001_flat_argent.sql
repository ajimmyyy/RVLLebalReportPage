CREATE TABLE `write_intents` (
	`hash` text PRIMARY KEY NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `intent_expiry` ON `write_intents` (`expires`);--> statement-breakpoint
CREATE TABLE `request_limits` (
	`scope` text PRIMARY KEY NOT NULL,
	`minute` integer NOT NULL,
	`hits` integer NOT NULL
);
