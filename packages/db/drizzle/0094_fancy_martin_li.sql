CREATE TABLE `computer_use_actions` (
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
CREATE INDEX `computer_use_actions_run_created_idx` ON `computer_use_actions` (`run_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `computer_use_actions_thread_created_idx` ON `computer_use_actions` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `computer_use_actions_tool_call_unique_idx` ON `computer_use_actions` (`thread_id`,`provider_tool_call_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `computer_use_actions_one_active_host_idx` ON `computer_use_actions` (`host_id`) WHERE "computer_use_actions"."status" in ('executing', 'verifying');--> statement-breakpoint
CREATE TABLE `computer_use_runs` (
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
CREATE INDEX `computer_use_runs_thread_updated_idx` ON `computer_use_runs` (`thread_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `computer_use_runs_host_status_idx` ON `computer_use_runs` (`host_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `computer_use_runs_one_open_thread_idx` ON `computer_use_runs` (`thread_id`) WHERE "computer_use_runs"."status" in ('planning', 'awaiting-action-confirmation', 'executing', 'verifying', 'paused');