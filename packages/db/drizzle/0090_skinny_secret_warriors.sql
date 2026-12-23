CREATE TABLE `github_actions_monitors` (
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
CREATE INDEX `github_actions_monitors_host_due_idx` ON `github_actions_monitors` (`host_id`,`state`,`next_attempt_at`,`lease_expires_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `github_actions_run_attempts` (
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
CREATE INDEX `github_actions_run_attempts_lookup_idx` ON `github_actions_run_attempts` (`repository`,`branch`,`commit_sha`,`status`);