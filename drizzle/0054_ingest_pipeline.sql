-- 内容获取 → 资产工作台流水线（ADR-136）
--
-- 新增两张表，只增不删：
--   ingest_items：三个固定 AI 源（AI Hot / GitHub Trending / HF Papers）
--                 抓到的公开条目。URL 规范化后按 owner 唯一；同来源同标题
--                 7 天内在服务层去重。只存公开字段，不存 HTML、Cookie、
--                 登录态或账号编号。
--   ingest_runs：每次运行一行，记录每源抓取 / 去重 / 跳过明细与
--                通过 / 拒绝 / 转草稿计数。
--
-- 不新增常驻进程，调度复用现有 ops-loop。

CREATE TABLE `ingest_items` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_sub` text NOT NULL,
  `source` text NOT NULL,
  `url` text NOT NULL,
  `url_key` text NOT NULL,
  `title` text NOT NULL,
  `title_hash` text NOT NULL,
  `summary` text DEFAULT '' NOT NULL,
  `body_text` text DEFAULT '' NOT NULL,
  `author` text,
  `published_at` text,
  `signals_json` text DEFAULT '{}' NOT NULL,
  `raw_json` text DEFAULT '{}' NOT NULL,
  `fetched_at` text NOT NULL,
  `status` text DEFAULT 'candidate' NOT NULL,
  `destination` text,
  `ai_status` text DEFAULT 'pending' NOT NULL,
  `ai_kind` text,
  `ai_kind_reason` text,
  `ai_score` integer,
  `ai_reason` text,
  `ai_key_points` text DEFAULT '[]' NOT NULL,
  `ai_model` text,
  `assessed_at` text,
  `category_code` text REFERENCES `categories`(`code`),
  `tags` text DEFAULT '[]' NOT NULL,
  `draft_object_id` text REFERENCES `objects`(`id`),
  `converted_at` text,
  `fail_reason` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  CONSTRAINT `ingest_items_source_check` CHECK(`source` in ('aihot', 'github_trending', 'hf_papers')),
  CONSTRAINT `ingest_items_status_check` CHECK(`status` in ('candidate', 'news', 'archived', 'draft', 'failed')),
  CONSTRAINT `ingest_items_destination_check` CHECK(`destination` IS NULL OR `destination` in ('asset', 'news', 'archive')),
  CONSTRAINT `ingest_items_ai_status_check` CHECK(`ai_status` in ('pending', 'passed', 'rejected', 'news', 'failed')),
  CONSTRAINT `ingest_items_ai_kind_check` CHECK(`ai_kind` IS NULL OR `ai_kind` in ('news', 'evergreen')),
  CONSTRAINT `ingest_items_url_check` CHECK(length(`url`) > 0 AND length(`url`) <= 1000),
  CONSTRAINT `ingest_items_url_key_check` CHECK(length(`url_key`) > 0 AND length(`url_key`) <= 1000),
  CONSTRAINT `ingest_items_title_check` CHECK(length(`title`) >= 1 AND length(`title`) <= 300),
  CONSTRAINT `ingest_items_title_hash_check` CHECK(length(`title_hash`) = 64),
  CONSTRAINT `ingest_items_summary_check` CHECK(length(`summary`) <= 4000),
  CONSTRAINT `ingest_items_body_check` CHECK(length(`body_text`) <= 200000),
  CONSTRAINT `ingest_items_author_check` CHECK(`author` IS NULL OR length(`author`) <= 200),
  CONSTRAINT `ingest_items_signals_check` CHECK(length(`signals_json`) <= 4000),
  CONSTRAINT `ingest_items_raw_check` CHECK(length(`raw_json`) <= 20000),
  CONSTRAINT `ingest_items_ai_score_check` CHECK(`ai_score` IS NULL OR (`ai_score` >= 0 AND `ai_score` <= 100)),
  CONSTRAINT `ingest_items_ai_reason_check` CHECK(`ai_reason` IS NULL OR length(`ai_reason`) <= 300),
  CONSTRAINT `ingest_items_ai_kind_reason_check` CHECK(`ai_kind_reason` IS NULL OR length(`ai_kind_reason`) <= 300),
  CONSTRAINT `ingest_items_ai_key_points_check` CHECK(length(`ai_key_points`) <= 2000),
  CONSTRAINT `ingest_items_tags_check` CHECK(length(`tags`) <= 1000),
  CONSTRAINT `ingest_items_fail_reason_check` CHECK(`fail_reason` IS NULL OR length(`fail_reason`) <= 300)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ingest_items_owner_url_uq` ON `ingest_items` (`owner_sub`,`url_key`);
--> statement-breakpoint
CREATE INDEX `ingest_items_owner_source_time_idx` ON `ingest_items` (`owner_sub`,`source`,`fetched_at`);
--> statement-breakpoint
CREATE INDEX `ingest_items_owner_status_time_idx` ON `ingest_items` (`owner_sub`,`status`,`fetched_at`);
--> statement-breakpoint
CREATE INDEX `ingest_items_owner_ai_status_idx` ON `ingest_items` (`owner_sub`,`ai_status`);
--> statement-breakpoint
CREATE INDEX `ingest_items_owner_destination_idx` ON `ingest_items` (`owner_sub`,`destination`);
--> statement-breakpoint
CREATE INDEX `ingest_items_owner_title_hash_idx` ON `ingest_items` (`owner_sub`,`source`,`title_hash`);
--> statement-breakpoint
CREATE TABLE `ingest_runs` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_sub` text NOT NULL,
  `trigger` text NOT NULL,
  `status` text NOT NULL,
  `sources_json` text DEFAULT '[]' NOT NULL,
  `fetched` integer DEFAULT 0 NOT NULL,
  `inserted` integer DEFAULT 0 NOT NULL,
  `duplicates` integer DEFAULT 0 NOT NULL,
  `passed` integer DEFAULT 0 NOT NULL,
  `rejected` integer DEFAULT 0 NOT NULL,
  `news` integer DEFAULT 0 NOT NULL,
  `drafted` integer DEFAULT 0 NOT NULL,
  `failed` integer DEFAULT 0 NOT NULL,
  `reason` text,
  `started_at` text NOT NULL,
  `finished_at` text NOT NULL,
  `duration_ms` integer DEFAULT 0 NOT NULL,
  CONSTRAINT `ingest_runs_trigger_check` CHECK(`trigger` in ('schedule', 'manual')),
  CONSTRAINT `ingest_runs_status_check` CHECK(`status` in ('ok', 'partial', 'skipped', 'failed')),
  CONSTRAINT `ingest_runs_sources_check` CHECK(length(`sources_json`) <= 20000),
  CONSTRAINT `ingest_runs_counts_check` CHECK(`fetched` >= 0 AND `inserted` >= 0 AND `duplicates` >= 0 AND `passed` >= 0 AND `rejected` >= 0 AND `news` >= 0 AND `drafted` >= 0 AND `failed` >= 0),
  CONSTRAINT `ingest_runs_reason_check` CHECK(`reason` IS NULL OR length(`reason`) <= 300)
);
--> statement-breakpoint
CREATE INDEX `ingest_runs_owner_started_idx` ON `ingest_runs` (`owner_sub`,`started_at`);
