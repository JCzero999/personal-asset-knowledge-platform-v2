-- AIHOT 热点与精选源（ADR-102，条目 45）
--
-- 只增不删：
--   demand_topics 的 channel 增加 `aihot`，让通过 AI 热点生成的仍是
--     pending 需求主题；SQLite 不能直接改 CHECK，按既有做法重建表，
--     旧行原样复制（迁移期外键已关闭，结束后仍会跑 foreign_key_check）。
--   ai_news_items 存 AIHOT 精选与热榜的公开字段：标题、AI 摘要、原文 /
--     站内链接、来源站点、分类、发布时间、AIHOT 评分、热榜名次 / 信号数、
--     原始单条条目。不存正文全文、图片、作者账号或 Cookie。
--   ai_news_runs 每次抓取一条：条数、分类统计、HTTP 状态与失败原因。
--
-- 去重：`url` 唯一；`title_hash` 是 NFKC + 小写 + 去空白标点后的
-- SHA-256，采集时同时按 external_id / url / title_hash 查找已有行。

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
	CONSTRAINT "demand_topics_channel_check" CHECK(channel in ('manual', 'douyin', 'x', 'lead', 'xiaohongshu', 'wechat_mp', 'bilibili', 'wechat_channels', 'aihot')),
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

CREATE TABLE `ai_news_items` (
	`id` text PRIMARY KEY NOT NULL,
	`external_id` text,
	`url` text NOT NULL,
	`aihot_url` text NOT NULL,
	`story_url` text,
	`title` text NOT NULL,
	`title_hash` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`source_name` text,
	`category` text DEFAULT 'other' NOT NULL,
	`category_inferred` integer DEFAULT 0 NOT NULL,
	`score` integer,
	`hot_rank` integer,
	`hot_signal_count` integer,
	`hot_source_count` integer,
	`is_selected` integer DEFAULT 0 NOT NULL,
	`is_hot` integer DEFAULT 0 NOT NULL,
	`published_at` text,
	`discovered_at` text,
	`first_seen_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`fetched_at` text NOT NULL,
	`promoted_topic_id` text,
	`raw_json` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`promoted_topic_id`) REFERENCES `demand_topics`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ai_news_items_selected_check" CHECK(is_selected in (0, 1)),
	CONSTRAINT "ai_news_items_hot_check" CHECK(is_hot in (0, 1)),
	CONSTRAINT "ai_news_items_inferred_check" CHECK(category_inferred in (0, 1)),
	CONSTRAINT "ai_news_items_title_check" CHECK(length(title) >= 1 AND length(title) <= 300),
	CONSTRAINT "ai_news_items_url_check" CHECK(length(url) > 0 AND length(url) <= 500),
	CONSTRAINT "ai_news_items_aihot_url_check" CHECK(length(aihot_url) > 0 AND length(aihot_url) <= 500),
	CONSTRAINT "ai_news_items_story_url_check" CHECK(story_url IS NULL OR length(story_url) <= 500),
	CONSTRAINT "ai_news_items_hash_check" CHECK(length(title_hash) = 64),
	CONSTRAINT "ai_news_items_summary_check" CHECK(length(summary) <= 1000),
	CONSTRAINT "ai_news_items_source_check" CHECK(source_name IS NULL OR length(source_name) <= 200),
	CONSTRAINT "ai_news_items_category_check" CHECK(length(category) >= 1 AND length(category) <= 40),
	CONSTRAINT "ai_news_items_score_check" CHECK(score IS NULL OR (score >= 0 AND score <= 100)),
	CONSTRAINT "ai_news_items_counts_check" CHECK(
		(hot_rank IS NULL OR hot_rank >= 1)
		AND (hot_signal_count IS NULL OR hot_signal_count >= 0)
		AND (hot_source_count IS NULL OR hot_source_count >= 0)
	),
	CONSTRAINT "ai_news_items_raw_check" CHECK(length(raw_json) <= 200000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_news_items_url_uq` ON `ai_news_items` (`url`);
--> statement-breakpoint
CREATE INDEX `ai_news_items_title_hash_idx` ON `ai_news_items` (`title_hash`);
--> statement-breakpoint
CREATE INDEX `ai_news_items_last_seen_idx` ON `ai_news_items` (`last_seen_at`);
--> statement-breakpoint
CREATE INDEX `ai_news_items_category_idx` ON `ai_news_items` (`category`,`last_seen_at`);
--> statement-breakpoint
CREATE INDEX `ai_news_items_published_idx` ON `ai_news_items` (`published_at`);
--> statement-breakpoint

CREATE TABLE `ai_news_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`items_fetched` integer DEFAULT 0 NOT NULL,
	`hot_fetched` integer DEFAULT 0 NOT NULL,
	`inserted` integer DEFAULT 0 NOT NULL,
	`updated` integer DEFAULT 0 NOT NULL,
	`category_counts` text DEFAULT '{}' NOT NULL,
	`reason` text,
	`http_status_items` integer,
	`http_status_hot` integer,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_news_runs_trigger_check" CHECK(trigger in ('schedule', 'manual')),
	CONSTRAINT "ai_news_runs_status_check" CHECK(status in ('ok', 'partial', 'skipped', 'failed')),
	CONSTRAINT "ai_news_runs_counts_check" CHECK(
		items_fetched >= 0 AND hot_fetched >= 0 AND inserted >= 0 AND updated >= 0 AND duration_ms >= 0
	),
	CONSTRAINT "ai_news_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `ai_news_runs_started_idx` ON `ai_news_runs` (`started_at`);
