CREATE TABLE `stages` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`tiles` text NOT NULL,
	`start_x` integer NOT NULL,
	`start_y` integer NOT NULL,
	`goal_x` integer NOT NULL,
	`goal_y` integer NOT NULL,
	`enemies` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
