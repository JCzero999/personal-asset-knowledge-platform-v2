-- 闲鱼收入（ADR-057）
--
-- 这一期只记闲鱼收入；不记 AI 成本或其他开支。
-- listing_id 选填，填了才能把收入归因到某份知识包。

CREATE TABLE `revenue_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`source` text DEFAULT 'xianyu' NOT NULL,
	`entry_date` text NOT NULL,
	`amount_fen` integer NOT NULL,
	`listing_id` text,
	`external_order_id` text,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`listing_id`) REFERENCES `commerce_listings`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "revenue_entries_source_check" CHECK(source in ('xianyu')),
	CONSTRAINT "revenue_entries_date_check" CHECK(length(entry_date) = 10),
	CONSTRAINT "revenue_entries_amount_check" CHECK(amount_fen >= 1),
	CONSTRAINT "revenue_entries_note_check" CHECK(note IS NULL OR length(note) <= 200),
	CONSTRAINT "revenue_entries_order_check" CHECK(external_order_id IS NULL OR (length(external_order_id) > 0 AND length(external_order_id) <= 64))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revenue_entries_order_uq` ON `revenue_entries` (`owner_sub`,`source`,`external_order_id`) WHERE external_order_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `revenue_entries_owner_date_idx` ON `revenue_entries` (`owner_sub`,`entry_date`);
--> statement-breakpoint
CREATE INDEX `revenue_entries_listing_idx` ON `revenue_entries` (`listing_id`,`entry_date`);
