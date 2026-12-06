-- 闲鱼上架记录（ADR-056）
--
-- 只记录通过闲管家开放平台官方接口创建/发布的商品，以及交付链接的随机凭据。
-- 未配置完整时不发起请求，state = skipped。

CREATE TABLE `commerce_listings` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`pack_id` text NOT NULL,
	`pack_title` text NOT NULL,
	`price_fen` integer NOT NULL,
	`provider` text DEFAULT 'xianyu_butler' NOT NULL,
	`state` text NOT NULL,
	`external_product_id` text,
	`shop_name` text,
	`delivery_token` text NOT NULL,
	`last_error` text,
	`listed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`pack_id`) REFERENCES `generated_packs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "commerce_listings_state_check" CHECK(state in ('skipped', 'creating', 'listed', 'failed', 'delisted')),
	CONSTRAINT "commerce_listings_provider_check" CHECK(provider in ('xianyu_butler')),
	CONSTRAINT "commerce_listings_price_check" CHECK(price_fen >= 0),
	CONSTRAINT "commerce_listings_title_check" CHECK(length(pack_title) >= 1 AND length(pack_title) <= 60),
	CONSTRAINT "commerce_listings_token_check" CHECK(length(delivery_token) >= 20)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_listings_token_uq` ON `commerce_listings` (`delivery_token`);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_listings_active_uq` ON `commerce_listings` (`pack_id`) WHERE state in ('creating', 'listed');
--> statement-breakpoint
CREATE INDEX `commerce_listings_owner_state_idx` ON `commerce_listings` (`owner_sub`,`state`);
--> statement-breakpoint
CREATE INDEX `commerce_listings_pack_idx` ON `commerce_listings` (`pack_id`,`created_at`);
