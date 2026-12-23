CREATE TABLE `plugin_helper_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`plugin_id` text NOT NULL,
	`node_id` text NOT NULL,
	`accepted_send_id` text NOT NULL,
	`helper_kind` text NOT NULL,
	`thread_id` text NOT NULL,
	`provider_turn_id` text NOT NULL,
	`prompt_hash` text NOT NULL,
	`state` text NOT NULL,
	`model` text,
	`result_json` text,
	`usage_json` text,
	`failure_code` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plugin_helper_jobs_operation_unique` ON `plugin_helper_jobs` (`plugin_id`,`node_id`,`accepted_send_id`,`helper_kind`);--> statement-breakpoint
CREATE INDEX `plugin_helper_jobs_thread_idx` ON `plugin_helper_jobs` (`thread_id`,`state`);