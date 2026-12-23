CREATE TABLE `thread_deletion_cleanups` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`host_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`provider_thread_id` text,
	`archive_required` integer DEFAULT false NOT NULL,
	`claimed_at` integer,
	`claim_token` text,
	`lease_expires_at` integer,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `thread_deletion_cleanups_host_due_idx` ON `thread_deletion_cleanups` (`host_id`,`next_attempt_at`,`lease_expires_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `thread_deletion_cleanups_project_idx` ON `thread_deletion_cleanups` (`project_id`);