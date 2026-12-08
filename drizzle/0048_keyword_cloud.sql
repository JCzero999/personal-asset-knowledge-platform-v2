-- 需求主题 · 领域关键词词云（ADR-106，条目 47）
--
-- 只加新表，不动 radar_settings / ai_news_items / demand_topics：
--   keyword_cloud_snapshots      每日词云快照，一个词一行；同一天重算只覆盖
--                                 这份 owner 当天的行，旧日期历史保留。
--   keyword_cloud_category_cache 规则不确定的词由模型归一次类后缓存，
--                                 同一个归一化键不再重复调用模型。
--
-- 数据来自 AIHOT 精选 / 热榜、选题雷达候选、需求主题与手动关键词；
-- 不新增外部采集链路，不存标题正文、作者账号或原文。

CREATE TABLE `keyword_cloud_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`local_date` text NOT NULL,
	`generated_at` text NOT NULL,
	`trigger` text NOT NULL DEFAULT 'schedule',
	`word` text NOT NULL,
	`normalized` text NOT NULL,
	`category` text NOT NULL,
	`weight` real NOT NULL,
	`rank` integer NOT NULL,
	`source_count` integer NOT NULL DEFAULT 0,
	`source_stats` text NOT NULL DEFAULT '{}',
	`last_seen_at` text,
	CONSTRAINT "keyword_cloud_snapshots_date_check" CHECK(length(local_date) = 10),
	CONSTRAINT "keyword_cloud_snapshots_trigger_check" CHECK(trigger in ('schedule', 'manual')),
	CONSTRAINT "keyword_cloud_snapshots_category_check" CHECK(category in ('hot', 'tool', 'policy', 'frontier', 'career')),
	CONSTRAINT "keyword_cloud_snapshots_word_check" CHECK(length(word) >= 1 AND length(word) <= 40),
	CONSTRAINT "keyword_cloud_snapshots_weight_check" CHECK(weight >= 0 AND weight <= 1),
	CONSTRAINT "keyword_cloud_snapshots_rank_check" CHECK(rank >= 1),
	CONSTRAINT "keyword_cloud_snapshots_source_count_check" CHECK(source_count >= 0),
	CONSTRAINT "keyword_cloud_snapshots_source_stats_check" CHECK(length(source_stats) <= 500)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `keyword_cloud_snapshots_owner_date_word_uq` ON `keyword_cloud_snapshots` (`owner_sub`,`local_date`,`normalized`);
--> statement-breakpoint
CREATE INDEX `keyword_cloud_snapshots_owner_date_rank_idx` ON `keyword_cloud_snapshots` (`owner_sub`,`local_date`,`rank`);
--> statement-breakpoint
CREATE TABLE `keyword_cloud_category_cache` (
	`normalized` text PRIMARY KEY NOT NULL,
	`word` text NOT NULL,
	`category` text NOT NULL,
	`source` text NOT NULL DEFAULT 'ai',
	`updated_at` text NOT NULL,
	CONSTRAINT "keyword_cloud_category_cache_category_check" CHECK(category in ('hot', 'tool', 'policy', 'frontier', 'career')),
	CONSTRAINT "keyword_cloud_category_cache_source_check" CHECK(source in ('ai', 'manual')),
	CONSTRAINT "keyword_cloud_category_cache_word_check" CHECK(length(word) >= 1 AND length(word) <= 40)
);
