-- 内容结构模板库（ADR-091）
--
-- 三张表：
--   structure_samples   只存公开样本的标题、链接、信号与「结构统计」，不存正文；
--   structure_templates AI 从样本归纳出的平台模板，草稿 → 启用 / 归档；
--   structure_runs      采集批次：各源结果、条数与限速计数。
--
-- 边界：不搬正文、不下图、不存作者 / 账号 / Cookie；公众号只走公开文章链接
-- 与公开搜索引擎结果，不读微信后台。所有状态异常一律 skipped 并记原因。

CREATE TABLE `structure_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`name` text NOT NULL,
	`skeleton` text DEFAULT '{}' NOT NULL,
	`tricks` text DEFAULT '[]' NOT NULL,
	`source_summary` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`origin` text DEFAULT 'ai_extracted' NOT NULL,
	`sample_batch_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "structure_templates_platform_check" CHECK(platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'bilibili')),
	CONSTRAINT "structure_templates_status_check" CHECK(status in ('draft', 'active', 'archived')),
	CONSTRAINT "structure_templates_origin_check" CHECK(origin in ('ai_extracted', 'manual')),
	CONSTRAINT "structure_templates_name_check" CHECK(length(name) >= 2 AND length(name) <= 60),
	CONSTRAINT "structure_templates_skeleton_check" CHECK(length(skeleton) <= 8000),
	CONSTRAINT "structure_templates_tricks_check" CHECK(length(tricks) <= 2000),
	CONSTRAINT "structure_templates_source_check" CHECK(length(source_summary) <= 1000)
);
--> statement-breakpoint
CREATE INDEX `structure_templates_owner_platform_idx` ON `structure_templates` (`owner_sub`,`platform`,`status`);
--> statement-breakpoint
CREATE TABLE `structure_samples` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`structure` text DEFAULT '{}' NOT NULL,
	`signals` text DEFAULT '{}' NOT NULL,
	`fingerprint` text NOT NULL,
	`source` text DEFAULT 'search' NOT NULL,
	`batch_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`collected_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "structure_samples_platform_check" CHECK(platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'bilibili')),
	CONSTRAINT "structure_samples_status_check" CHECK(status in ('pending', 'used', 'dismissed')),
	CONSTRAINT "structure_samples_source_check" CHECK(source in ('search', 'paste', 'manual')),
	CONSTRAINT "structure_samples_title_check" CHECK(length(title) >= 2 AND length(title) <= 200),
	CONSTRAINT "structure_samples_url_check" CHECK(length(url) > 0 AND length(url) <= 500),
	CONSTRAINT "structure_samples_structure_check" CHECK(length(structure) <= 8000),
	CONSTRAINT "structure_samples_signals_check" CHECK(length(signals) <= 1000),
	CONSTRAINT "structure_samples_fingerprint_check" CHECK(length(fingerprint) >= 1 AND length(fingerprint) <= 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `structure_samples_fingerprint_uq` ON `structure_samples` (`owner_sub`,`fingerprint`);
--> statement-breakpoint
CREATE INDEX `structure_samples_owner_status_idx` ON `structure_samples` (`owner_sub`,`status`,`collected_at`);
--> statement-breakpoint
CREATE TABLE `structure_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`batch_id` text NOT NULL,
	`status` text NOT NULL,
	`results` text DEFAULT '[]' NOT NULL,
	`rate_limited` integer DEFAULT 0 NOT NULL,
	`reason` text,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	CONSTRAINT "structure_runs_status_check" CHECK(status in ('ok', 'partial', 'skipped', 'failed')),
	CONSTRAINT "structure_runs_rate_limited_check" CHECK(rate_limited >= 0),
	CONSTRAINT "structure_runs_results_check" CHECK(length(results) <= 20000),
	CONSTRAINT "structure_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `structure_runs_owner_started_idx` ON `structure_runs` (`owner_sub`,`started_at`);
