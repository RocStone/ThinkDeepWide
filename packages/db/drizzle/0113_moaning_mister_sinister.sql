CREATE TABLE IF NOT EXISTS `computer_use_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`thread_id` text NOT NULL,
	`host_id` text NOT NULL,
	`provider_turn_id` text NOT NULL,
	`provider_tool_call_id` text NOT NULL,
	`kind` text NOT NULL,
	`risk` text NOT NULL,
	`status` text NOT NULL,
	`proposal_json` text NOT NULL,
	`approval_interaction_id` text,
	`verification_summary` text,
	`failure_code` text,
	`failure_message` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `computer_use_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `computer_use_actions_run_created_idx` ON `computer_use_actions` (`run_id`,`created_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `computer_use_actions_thread_created_idx` ON `computer_use_actions` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `computer_use_actions_tool_call_unique_idx` ON `computer_use_actions` (`thread_id`,`provider_tool_call_id`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `computer_use_actions_one_active_host_idx` ON `computer_use_actions` (`host_id`) WHERE "computer_use_actions"."status" in ('executing', 'verifying');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `computer_use_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`host_id` text NOT NULL,
	`app_id` text NOT NULL,
	`app_display_name` text NOT NULL,
	`status` text NOT NULL,
	`current_action_id` text,
	`failure_code` text,
	`failure_message` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `computer_use_runs_thread_updated_idx` ON `computer_use_runs` (`thread_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `computer_use_runs_host_status_idx` ON `computer_use_runs` (`host_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `computer_use_runs_one_open_thread_idx` ON `computer_use_runs` (`thread_id`) WHERE "computer_use_runs"."status" in ('planning', 'awaiting-action-confirmation', 'executing', 'verifying', 'paused');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `github_actions_attention_deliveries` (
	`thread_id` text NOT NULL,
	`repository` text NOT NULL,
	`commit_sha` text NOT NULL,
	`run_id` text NOT NULL,
	`attempt` integer NOT NULL,
	`branch` text NOT NULL,
	`conclusion` text NOT NULL,
	`run_url` text NOT NULL,
	`event_sequence` integer NOT NULL,
	`delivered_at` integer NOT NULL,
	PRIMARY KEY(`thread_id`, `repository`, `commit_sha`, `run_id`, `attempt`),
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `github_actions_attention_deliveries_thread_idx` ON `github_actions_attention_deliveries` (`thread_id`,`delivered_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `github_actions_monitors` (
	`thread_id` text NOT NULL,
	`repository` text NOT NULL,
	`branch` text NOT NULL,
	`commit_sha` text NOT NULL,
	`host_id` text NOT NULL,
	`state` text NOT NULL,
	`claimed_at` integer,
	`claim_token` text,
	`lease_expires_at` integer,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`thread_id`, `repository`, `branch`, `commit_sha`),
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `github_actions_monitors_host_due_idx` ON `github_actions_monitors` (`host_id`,`state`,`next_attempt_at`,`lease_expires_at`,`created_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `github_actions_run_attempts` (
	`repository` text NOT NULL,
	`commit_sha` text NOT NULL,
	`run_id` text NOT NULL,
	`attempt` integer NOT NULL,
	`branch` text NOT NULL,
	`status` text NOT NULL,
	`conclusion` text,
	`run_url` text NOT NULL,
	`observed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`repository`, `commit_sha`, `run_id`, `attempt`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `github_actions_run_attempts_lookup_idx` ON `github_actions_run_attempts` (`repository`,`branch`,`commit_sha`,`status`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `plugin_helper_jobs` (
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
CREATE UNIQUE INDEX IF NOT EXISTS `plugin_helper_jobs_operation_unique` ON `plugin_helper_jobs` (`plugin_id`,`node_id`,`accepted_send_id`,`helper_kind`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `plugin_helper_jobs_thread_idx` ON `plugin_helper_jobs` (`thread_id`,`state`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `thread_deletion_cleanups` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`host_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`provider_thread_id` text,
	`provider_session_id` text,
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
CREATE INDEX IF NOT EXISTS `thread_deletion_cleanups_host_due_idx` ON `thread_deletion_cleanups` (`host_id`,`next_attempt_at`,`lease_expires_at`,`created_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `thread_deletion_cleanups_project_idx` ON `thread_deletion_cleanups` (`project_id`);