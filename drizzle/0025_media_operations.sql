-- 自媒体运营与需求自动审核（ADR-068 / ADR-069）
--
-- 平台做中控：期、各平台文案、数据快照、匿名线索、规则；
-- 浏览器/接口的脏活放在本机桥接里。账号密码与 Cookie 不入库。

CREATE TABLE `demand_auto_review_settings` (
	`owner_sub` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`channels` text DEFAULT '["manual","douyin","x"]' NOT NULL,
	`keywords` text DEFAULT '[]' NOT NULL,
	`daily_limit` integer DEFAULT 10 NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "demand_auto_review_limit_check" CHECK(daily_limit between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE `media_settings` (
	`owner_sub` text PRIMARY KEY NOT NULL,
	`publish_mode` text DEFAULT 'manual' NOT NULL,
	`daily_limit` integer DEFAULT 3 NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "media_settings_mode_check" CHECK(publish_mode in ('manual', 'auto')),
	CONSTRAINT "media_settings_limit_check" CHECK(daily_limit between 1 and 20)
);
--> statement-breakpoint
CREATE TABLE `media_episodes` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text,
	`title` text NOT NULL,
	`topic_text` text NOT NULL,
	`body_markdown` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`publish_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "media_episodes_source_kind_check" CHECK(source_kind in ('asset', 'pack', 'free')),
	CONSTRAINT "media_episodes_source_id_check" CHECK((source_kind = 'free' AND source_id IS NULL) OR (source_kind IN ('asset', 'pack') AND source_id IS NOT NULL)),
	CONSTRAINT "media_episodes_status_check" CHECK(status in ('draft', 'ready', 'scheduled', 'publishing', 'published', 'partial', 'failed', 'paused')),
	CONSTRAINT "media_episodes_title_check" CHECK(length(title) >= 1 AND length(title) <= 120),
	CONSTRAINT "media_episodes_topic_check" CHECK(length(topic_text) >= 2 AND length(topic_text) <= 200),
	CONSTRAINT "media_episodes_body_check" CHECK(length(body_markdown) > 0)
);
--> statement-breakpoint
CREATE INDEX `media_episodes_owner_status_idx` ON `media_episodes` (`owner_sub`,`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `media_copies` (
	`id` text PRIMARY KEY NOT NULL,
	`episode_id` text NOT NULL,
	`platform` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`cover_path` text,
	`media_path` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`external_url` text,
	`error` text,
	`published_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`episode_id`) REFERENCES `media_episodes`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "media_copies_platform_check" CHECK(platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels')),
	CONSTRAINT "media_copies_status_check" CHECK(status in ('draft', 'queued', 'publishing', 'published', 'manual', 'failed', 'paused')),
	CONSTRAINT "media_copies_title_check" CHECK(length(title) >= 1 AND length(title) <= 120),
	CONSTRAINT "media_copies_body_check" CHECK(length(body) > 0),
	CONSTRAINT "media_copies_url_check" CHECK(external_url IS NULL OR (length(external_url) > 0 AND length(external_url) <= 800)),
	CONSTRAINT "media_copies_error_check" CHECK(error IS NULL OR length(error) <= 300)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_copies_episode_platform_uq` ON `media_copies` (`episode_id`,`platform`);
--> statement-breakpoint
CREATE TABLE `media_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`copy_id` text NOT NULL,
	`collected_at` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	`likes` integer DEFAULT 0 NOT NULL,
	`comments` integer DEFAULT 0 NOT NULL,
	`shares` integer DEFAULT 0 NOT NULL,
	`followers_delta` integer DEFAULT 0 NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`copy_id`) REFERENCES `media_copies`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "media_metrics_date_check" CHECK(length(collected_at) = 10),
	CONSTRAINT "media_metrics_values_check" CHECK(views >= 0 AND likes >= 0 AND comments >= 0 AND shares >= 0),
	CONSTRAINT "media_metrics_note_check" CHECK(note IS NULL OR length(note) <= 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_metrics_copy_date_uq` ON `media_metrics` (`copy_id`,`collected_at`);
--> statement-breakpoint
CREATE TABLE `media_leads` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`channel` text NOT NULL,
	`question_text` text NOT NULL,
	`fingerprint` text NOT NULL,
	`source_url` text,
	`collected_at` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`demand_topic_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`demand_topic_id`) REFERENCES `demand_topics`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "media_leads_channel_check" CHECK(channel in ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels', 'other')),
	CONSTRAINT "media_leads_status_check" CHECK(status in ('pending', 'converted', 'ignored')),
	CONSTRAINT "media_leads_question_check" CHECK(length(question_text) >= 2 AND length(question_text) <= 200),
	CONSTRAINT "media_leads_url_check" CHECK(source_url IS NULL OR (length(source_url) > 0 AND length(source_url) <= 500))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_leads_owner_fingerprint_uq` ON `media_leads` (`owner_sub`,`fingerprint`);
--> statement-breakpoint
CREATE INDEX `media_leads_owner_status_idx` ON `media_leads` (`owner_sub`,`status`,`collected_at`);
