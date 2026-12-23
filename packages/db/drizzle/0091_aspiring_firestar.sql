CREATE TABLE `github_actions_attention_deliveries` (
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
CREATE INDEX `github_actions_attention_deliveries_thread_idx` ON `github_actions_attention_deliveries` (`thread_id`,`delivered_at`);