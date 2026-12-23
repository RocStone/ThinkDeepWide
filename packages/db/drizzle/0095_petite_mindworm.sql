ALTER TABLE `pending_interactions` ADD `computer_use_run_id` text;--> statement-breakpoint
ALTER TABLE `pending_interactions` ADD `computer_use_action_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `pending_interactions_computer_use_action_idx` ON `pending_interactions` (`computer_use_action_id`);