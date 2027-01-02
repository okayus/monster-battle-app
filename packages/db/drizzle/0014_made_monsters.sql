ALTER TABLE `moves` ADD `owner_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `moves` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `moves` ADD `put_away_at` integer;--> statement-breakpoint
ALTER TABLE `species` ADD `owner_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `species` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `species` ADD `put_away_at` integer;--> statement-breakpoint
ALTER TABLE `works` ADD `partner_species_id` text REFERENCES species(id);