CREATE TABLE `work_stages` (
	`work_id` text NOT NULL,
	`position` integer NOT NULL,
	`stage_id` text NOT NULL,
	PRIMARY KEY(`work_id`, `position`),
	FOREIGN KEY (`work_id`) REFERENCES `works`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stage_id`) REFERENCES `stages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `works` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`me_skin_id` text,
	`me_name` text,
	`enemy_skin_id` text,
	`friend_skin_id` text,
	`friend_name` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`me_skin_id`) REFERENCES `skins`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`enemy_skin_id`) REFERENCES `skins`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`friend_skin_id`) REFERENCES `skins`(`id`) ON UPDATE no action ON DELETE no action
);
