CREATE TABLE `access_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`installation_id` text NOT NULL,
	`wants_phone` integer NOT NULL,
	`wants_user` integer NOT NULL,
	`name` text,
	`role` text,
	`code_hash` text,
	`code_expires_at` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`reviewed_property_id` text,
	`reviewed_by` text,
	`phone_decision` text,
	`user_decision` text,
	`connect_secret_hash` text NOT NULL,
	`created_staff_id` text,
	`created_at` integer NOT NULL,
	`closed_at` integer,
	FOREIGN KEY (`installation_id`) REFERENCES `installations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `access_requests_code_idx` ON `access_requests` (`code_hash`);--> statement-breakpoint
CREATE INDEX `access_requests_installation_idx` ON `access_requests` (`installation_id`);--> statement-breakpoint
CREATE TABLE `admin_properties` (
	`admin_id` text NOT NULL,
	`property_id` text NOT NULL,
	PRIMARY KEY(`admin_id`, `property_id`),
	FOREIGN KEY (`admin_id`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `admins` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admins_username_unique` ON `admins` (`username`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`property_id` text NOT NULL,
	`revision` integer NOT NULL,
	`actor_id` text NOT NULL,
	`type` text NOT NULL,
	`job_id` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`message` text DEFAULT '' NOT NULL,
	`request_id` text,
	`response_json` text,
	`undone_by_event_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `events_property_revision_idx` ON `events` (`property_id`,`revision`);--> statement-breakpoint
CREATE INDEX `events_job_idx` ON `events` (`job_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `events_request_idx` ON `events` (`property_id`,`request_id`) WHERE "events"."request_id" is not null;--> statement-breakpoint
CREATE TABLE `floor_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`floor_id` text NOT NULL,
	`width` real NOT NULL,
	`height` real NOT NULL,
	`decor_json` text NOT NULL,
	FOREIGN KEY (`floor_id`) REFERENCES `floors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `floor_plans_floor_id_unique` ON `floor_plans` (`floor_id`);--> statement-breakpoint
CREATE TABLE `floors` (
	`id` text PRIMARY KEY NOT NULL,
	`property_id` text NOT NULL,
	`number` integer NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `floors_property_number_idx` ON `floors` (`property_id`,`number`);--> statement-breakpoint
CREATE TABLE `installation_properties` (
	`installation_id` text NOT NULL,
	`property_id` text NOT NULL,
	`bound_by_admin_id` text,
	`bound_at` integer NOT NULL,
	`revoked_at` integer,
	PRIMARY KEY(`installation_id`, `property_id`),
	FOREIGN KEY (`installation_id`) REFERENCES `installations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `installations` (
	`id` text PRIMARY KEY NOT NULL,
	`secret_hash` text NOT NULL,
	`label` text,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`property_id` text NOT NULL,
	`room_id` text NOT NULL,
	`kind` text NOT NULL,
	`service_date` text NOT NULL,
	`state` text DEFAULT 'not_started' NOT NULL,
	`assignee_id` text,
	`priority` text DEFAULT 'standard' NOT NULL,
	`planned_minutes` integer NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`clean_type` text,
	`category` text,
	`title` text,
	`description` text,
	`source` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `jobs_property_date_idx` ON `jobs` (`property_id`,`service_date`);--> statement-breakpoint
CREATE INDEX `jobs_assignee_idx` ON `jobs` (`assignee_id`);--> statement-breakpoint
CREATE INDEX `jobs_room_idx` ON `jobs` (`room_id`);--> statement-breakpoint
CREATE TABLE `notes` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`author_id` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notes_job_idx` ON `notes` (`job_id`);--> statement-breakpoint
CREATE TABLE `plan_spaces` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`room_id` text,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`polygon_json` text NOT NULL,
	`label_x` real NOT NULL,
	`label_y` real NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `floor_plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `plan_spaces_plan_idx` ON `plan_spaces` (`plan_id`);--> statement-breakpoint
CREATE TABLE `properties` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`timezone` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`demo_now` integer NOT NULL,
	`max_rooms` integer NOT NULL,
	`max_checkouts` integer NOT NULL,
	`max_floors` integer NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`property_id` text NOT NULL,
	`floor_id` text NOT NULL,
	`number` text NOT NULL,
	`room_type` text NOT NULL,
	`occupancy` text NOT NULL,
	`condition` text NOT NULL,
	`out_of_order` integer DEFAULT false NOT NULL,
	`checkout_date` text,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`floor_id`) REFERENCES `floors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rooms_property_number_idx` ON `rooms` (`property_id`,`number`);--> statement-breakpoint
CREATE INDEX `rooms_floor_idx` ON `rooms` (`floor_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`installation_id` text NOT NULL,
	`property_id` text,
	`staff_id` text,
	`admin_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`installation_id`) REFERENCES `installations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_installation_idx` ON `sessions` (`installation_id`);--> statement-breakpoint
CREATE INDEX `sessions_staff_idx` ON `sessions` (`staff_id`);--> statement-breakpoint
CREATE TABLE `shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`staff_id` text NOT NULL,
	`date` text NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shifts_staff_date_idx` ON `shifts` (`staff_id`,`date`);--> statement-breakpoint
CREATE TABLE `staff` (
	`id` text PRIMARY KEY NOT NULL,
	`property_id` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`avatar_color` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`pin_hash` text,
	`failed_pin_count` integer DEFAULT 0 NOT NULL,
	`locked_at` integer,
	`max_rooms` integer,
	`max_checkouts` integer,
	`max_floors` integer,
	`seeded` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `staff_property_idx` ON `staff` (`property_id`);--> statement-breakpoint
CREATE TABLE `staff_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`staff_id` text NOT NULL,
	`purpose` text NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_codes_code_idx` ON `staff_codes` (`code_hash`);--> statement-breakpoint
CREATE INDEX `staff_codes_staff_idx` ON `staff_codes` (`staff_id`);