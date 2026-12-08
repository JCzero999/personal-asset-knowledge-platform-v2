-- 闲鱼商品 ↔ 资产关联（ADR-097）
--
-- 商品不是独立主数据：只记录「这个闲鱼 item_id 对应哪个资产」。
-- 订单同步先把出现过的商品写成 asset_object_id 为空的记录；页面再关联资产。
-- 解除关联只清空 asset_object_id，不删除商品记录。
-- 迁移只增不删，不写死任何数据，不改收入口径与金额。

CREATE TABLE `listing_asset_links` (
	`xianyu_item_id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`xianyu_item_title` text NOT NULL,
	`asset_object_id` text REFERENCES objects(id),
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "listing_asset_links_item_check" CHECK(length(xianyu_item_id) >= 1 AND length(xianyu_item_id) <= 80),
	CONSTRAINT "listing_asset_links_title_check" CHECK(length(xianyu_item_title) >= 1 AND length(xianyu_item_title) <= 200),
	CONSTRAINT "listing_asset_links_note_check" CHECK(note IS NULL OR length(note) <= 200)
);
--> statement-breakpoint
CREATE INDEX `listing_asset_links_owner_asset_idx` ON `listing_asset_links` (`owner_sub`,`asset_object_id`);
--> statement-breakpoint
CREATE INDEX `listing_asset_links_asset_idx` ON `listing_asset_links` (`asset_object_id`);
--> statement-breakpoint
ALTER TABLE `revenue_entries` ADD `xianyu_item_id` text;
--> statement-breakpoint
CREATE INDEX `revenue_entries_item_idx` ON `revenue_entries` (`xianyu_item_id`);
