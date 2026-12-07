-- 选题雷达（ADR-083）
--
-- 只读抓公开列表 / 热点 / 搜索页，给需求主题提供候选。只存标题、公开链接、
-- 列表信号与 ≤120 字摘要；不存正文全文、不下载图片、不存作者或账号。
-- 默认开启，可一键关；每源每轮 1 次列表页、间隔 ≥30 秒、每天 ≤3 轮。
--
-- demand_topics 的 channel 增加选题雷达来源：xiaohongshu / wechat_mp /
-- bilibili / wechat_channels。通过候选生成的仍是 pending，不自动 approved。
-- SQLite 不能直接改 CHECK，按既有做法重建表；迁移期外键已关闭
-- （src/server/db/client.ts），结束后仍会跑 foreign_key_check。

CREATE TABLE `demand_topics_new` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_text` text NOT NULL,
	`channel` text NOT NULL,
	`source_url` text,
	`source_topic_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`collected_at` text NOT NULL,
	`reviewed_at` text,
	`reviewed_by` text,
	`review_note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "demand_topics_channel_check" CHECK(channel in ('manual', 'douyin', 'x', 'lead', 'xiaohongshu', 'wechat_mp', 'bilibili', 'wechat_channels')),
	CONSTRAINT "demand_topics_status_check" CHECK(status in ('pending', 'approved', 'rejected')),
	CONSTRAINT "demand_topics_text_check" CHECK(length(topic_text) >= 2 AND length(topic_text) <= 200),
	CONSTRAINT "demand_topics_source_url_check" CHECK(source_url IS NULL OR (length(source_url) > 0 AND length(source_url) <= 500)),
	CONSTRAINT "demand_topics_source_id_check" CHECK(source_topic_id IS NULL OR (length(source_topic_id) > 0 AND length(source_topic_id) <= 200)),
	CONSTRAINT "demand_topics_note_check" CHECK(review_note IS NULL OR length(review_note) <= 200)
);
--> statement-breakpoint
INSERT INTO `demand_topics_new` (
	`id`, `topic_text`, `channel`, `source_url`, `source_topic_id`, `status`,
	`collected_at`, `reviewed_at`, `reviewed_by`, `review_note`, `created_at`, `updated_at`
)
SELECT
	`id`, `topic_text`, `channel`, `source_url`, `source_topic_id`, `status`,
	`collected_at`, `reviewed_at`, `reviewed_by`, `review_note`, `created_at`, `updated_at`
FROM `demand_topics`;
--> statement-breakpoint
DROP TABLE `demand_topics`;
--> statement-breakpoint
ALTER TABLE `demand_topics_new` RENAME TO `demand_topics`;
--> statement-breakpoint
CREATE UNIQUE INDEX `demand_topics_source_uq` ON `demand_topics` (`channel`,`source_topic_id`) WHERE source_topic_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `demand_topics_status_idx` ON `demand_topics` (`status`,`collected_at`);
--> statement-breakpoint
CREATE TABLE `radar_settings` (
	`owner_sub` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`xiaohongshu_enabled` integer DEFAULT 1 NOT NULL,
	`wechat_mp_enabled` integer DEFAULT 1 NOT NULL,
	`douyin_enabled` integer DEFAULT 1 NOT NULL,
	`bilibili_enabled` integer DEFAULT 1 NOT NULL,
	`wechat_channels_enabled` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "radar_settings_enabled_check" CHECK(enabled in (0, 1)),
	CONSTRAINT "radar_settings_xhs_check" CHECK(xiaohongshu_enabled in (0, 1)),
	CONSTRAINT "radar_settings_wechat_mp_check" CHECK(wechat_mp_enabled in (0, 1)),
	CONSTRAINT "radar_settings_douyin_check" CHECK(douyin_enabled in (0, 1)),
	CONSTRAINT "radar_settings_bilibili_check" CHECK(bilibili_enabled in (0, 1)),
	CONSTRAINT "radar_settings_wechat_channels_check" CHECK(wechat_channels_enabled in (0, 1))
);
--> statement-breakpoint
CREATE TABLE `radar_candidates` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`signals` text DEFAULT '{}' NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`fingerprint` text NOT NULL,
	`first_seen_at` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`promoted_topic_id` text,
	`batch_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`promoted_topic_id`) REFERENCES `demand_topics`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "radar_candidates_platform_check" CHECK(platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'bilibili', 'wechat_channels')),
	CONSTRAINT "radar_candidates_status_check" CHECK(status in ('pending', 'approved', 'dismissed', 'promoted')),
	CONSTRAINT "radar_candidates_title_check" CHECK(length(title) >= 2 AND length(title) <= 200),
	CONSTRAINT "radar_candidates_url_check" CHECK(length(url) > 0 AND length(url) <= 500),
	CONSTRAINT "radar_candidates_summary_check" CHECK(length(summary) <= 120),
	CONSTRAINT "radar_candidates_fingerprint_check" CHECK(length(fingerprint) >= 1 AND length(fingerprint) <= 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `radar_candidates_fingerprint_uq` ON `radar_candidates` (`owner_sub`,`fingerprint`);
--> statement-breakpoint
CREATE INDEX `radar_candidates_status_idx` ON `radar_candidates` (`owner_sub`,`status`,`first_seen_at`);
--> statement-breakpoint
CREATE TABLE `radar_collect_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`batch_id` text NOT NULL,
	`status` text NOT NULL,
	`candidates_found` integer DEFAULT 0 NOT NULL,
	`inserted` integer DEFAULT 0 NOT NULL,
	`duplicates` integer DEFAULT 0 NOT NULL,
	`reason` text,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	CONSTRAINT "radar_collect_runs_platform_check" CHECK(platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'bilibili', 'wechat_channels')),
	CONSTRAINT "radar_collect_runs_status_check" CHECK(status in ('ok', 'skipped', 'failed')),
	CONSTRAINT "radar_collect_runs_counts_check" CHECK(candidates_found >= 0 AND inserted >= 0 AND duplicates >= 0),
	CONSTRAINT "radar_collect_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `radar_collect_runs_owner_started_idx` ON `radar_collect_runs` (`owner_sub`,`started_at`);
--> statement-breakpoint
CREATE INDEX `radar_collect_runs_owner_platform_idx` ON `radar_collect_runs` (`owner_sub`,`platform`,`started_at`);
