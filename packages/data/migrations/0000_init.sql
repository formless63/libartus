CREATE TABLE `annotations` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`type` text NOT NULL,
	`cfi_range` text,
	`locator` text,
	`color` text,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE INDEX `annotations_book_idx` ON `annotations` (`book_id`);--> statement-breakpoint
CREATE TABLE `books` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text,
	`external_id` text,
	`title` text NOT NULL,
	`authors` text DEFAULT '[]' NOT NULL,
	`series` text,
	`series_index` real,
	`mime` text NOT NULL,
	`cover_path` text,
	`added_at` integer NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `books_source_idx` ON `books` (`source_id`);--> statement-breakpoint
CREATE INDEX `books_series_idx` ON `books` (`series`);--> statement-breakpoint
CREATE INDEX `books_title_idx` ON `books` (`title`);--> statement-breakpoint
CREATE INDEX `books_added_idx` ON `books` (`added_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `books_source_external_idx` ON `books` (`source_id`,`external_id`);--> statement-breakpoint
CREATE TABLE `download_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`acquisition_url` text NOT NULL,
	`state` text DEFAULT 'queued' NOT NULL,
	`bytes_done` integer DEFAULT 0 NOT NULL,
	`bytes_total` integer,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `download_queue_book_idx` ON `download_queue` (`book_id`);--> statement-breakpoint
CREATE INDEX `download_queue_state_idx` ON `download_queue` (`state`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`path` text NOT NULL,
	`bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`partial_md5` text,
	`downloaded_at` integer,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `files_book_idx` ON `files` (`book_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `files_sha256_idx` ON `files` (`sha256`);--> statement-breakpoint
CREATE TABLE `panel_cache` (
	`image_hash` text NOT NULL,
	`algo_version` integer NOT NULL,
	`rects` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`image_hash`, `algo_version`)
);
--> statement-breakpoint
CREATE TABLE `positions` (
	`book_id` text NOT NULL,
	`device` text NOT NULL,
	`locator` text NOT NULL,
	`fraction` real NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`book_id`, `device`)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`base_url` text NOT NULL,
	`name` text NOT NULL,
	`auth_ref` text,
	`allow_http` integer DEFAULT false NOT NULL,
	`allow_remote_images` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL
);
