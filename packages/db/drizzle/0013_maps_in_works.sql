CREATE TABLE `work_maps` (
	`work_id` text NOT NULL,
	`position` integer NOT NULL,
	`map_id` text NOT NULL,
	PRIMARY KEY(`work_id`, `position`),
	FOREIGN KEY (`work_id`) REFERENCES `works`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`map_id`) REFERENCES `maps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `work_saves` (
	`user_id` text NOT NULL,
	`work_id` text NOT NULL,
	`place` integer NOT NULL,
	`x` integer NOT NULL,
	`y` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `work_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`work_id`) REFERENCES `works`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `maps` ADD `owner_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `maps` ADD `exit_x` integer;--> statement-breakpoint
ALTER TABLE `maps` ADD `exit_y` integer;--> statement-breakpoint
ALTER TABLE `maps` ADD `created_at` integer;--> statement-breakpoint
ALTER TABLE `maps` ADD `put_away_at` integer;--> statement-breakpoint
ALTER TABLE `owned_monsters` ADD `work_id` text REFERENCES works(id);--> statement-breakpoint
CREATE UNIQUE INDEX `owned_monsters_one_per_work` ON `owned_monsters` (`user_id`,`work_id`);