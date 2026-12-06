-- 生成知识包入库去向（ADR-067）
--
-- 一份生成物最多入库一次；删掉资产不回收记录。

CREATE TABLE `pack_asset_links` (
	`pack_id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`object_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`pack_id`) REFERENCES `generated_packs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`object_id`) REFERENCES `objects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pack_asset_links_object_uq` ON `pack_asset_links` (`object_id`);
--> statement-breakpoint
CREATE INDEX `pack_asset_links_owner_idx` ON `pack_asset_links` (`owner_sub`);
