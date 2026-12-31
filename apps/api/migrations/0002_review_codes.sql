ALTER TABLE `installation_properties` ADD `acknowledged_at` integer;--> statement-breakpoint
ALTER TABLE `installation_properties` ADD `acknowledged_by_admin_id` text;--> statement-breakpoint
ALTER TABLE `staff_codes` ADD `revoked_at` integer;--> statement-breakpoint
ALTER TABLE `staff_codes` ADD `revoked_by_admin_id` text;--> statement-breakpoint
ALTER TABLE `staff_codes` ADD `bound_installation_id` text;--> statement-breakpoint
ALTER TABLE `staff_codes` ADD `set_pin_hash` text;