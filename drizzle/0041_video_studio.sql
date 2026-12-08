-- 自媒体视频 V1：视频结构样本 / 模板与视频工单（ADR-099）
--
-- 结构模块复用同一套表，不另起平行体系：
--   structure_templates / structure_samples 增加 kind（article / video，旧行默认 article）
--   与视频字段（时长、钩子类型、分镜数、字幕风格、CTA）。
--   platform 的 CHECK 扩展到视频号 wechat_channels；视频样本允许没有公开链接，
--   因此重建 structure_samples 把 url 改为可空。旧行原样复制，不写死数据。
--   video_jobs 只存脚本 / 分镜 / QA 结果和导出路径；状态 draft → reviewed → exported。
-- 只增不删：不改图文发布、评分、收入与首页入口，不自动发布任何视频。

CREATE TABLE `structure_templates_new` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`kind` text DEFAULT 'article' NOT NULL,
	`name` text NOT NULL,
	`skeleton` text DEFAULT '{}' NOT NULL,
	`tricks` text DEFAULT '[]' NOT NULL,
	`source_summary` text DEFAULT '{}' NOT NULL,
	`video_duration_sec` integer,
	`video_hook_type` text,
	`video_shot_count` integer,
	`video_subtitle_style` text,
	`video_cta` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`origin` text DEFAULT 'ai_extracted' NOT NULL,
	`sample_batch_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "structure_templates_platform_check" CHECK(platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'bilibili', 'wechat_channels')),
	CONSTRAINT "structure_templates_kind_check" CHECK(kind in ('article', 'video')),
	CONSTRAINT "structure_templates_status_check" CHECK(status in ('draft', 'active', 'archived')),
	CONSTRAINT "structure_templates_origin_check" CHECK(origin in ('ai_extracted', 'manual')),
	CONSTRAINT "structure_templates_name_check" CHECK(length(name) >= 2 AND length(name) <= 60),
	CONSTRAINT "structure_templates_skeleton_check" CHECK(length(skeleton) <= 8000),
	CONSTRAINT "structure_templates_tricks_check" CHECK(length(tricks) <= 2000),
	CONSTRAINT "structure_templates_source_check" CHECK(length(source_summary) <= 1000),
	CONSTRAINT "structure_templates_video_duration_check" CHECK(video_duration_sec IS NULL OR video_duration_sec between 1 and 3600),
	CONSTRAINT "structure_templates_video_shot_check" CHECK(video_shot_count IS NULL OR video_shot_count between 1 and 200),
	CONSTRAINT "structure_templates_video_hook_check" CHECK(video_hook_type IS NULL OR (length(video_hook_type) >= 1 AND length(video_hook_type) <= 20)),
	CONSTRAINT "structure_templates_video_subtitle_check" CHECK(video_subtitle_style IS NULL OR (length(video_subtitle_style) >= 1 AND length(video_subtitle_style) <= 40)),
	CONSTRAINT "structure_templates_video_cta_check" CHECK(video_cta IS NULL OR (length(video_cta) >= 1 AND length(video_cta) <= 80))
);
--> statement-breakpoint
INSERT INTO `structure_templates_new`
	(`id`, `owner_sub`, `platform`, `kind`, `name`, `skeleton`, `tricks`, `source_summary`,
	 `video_duration_sec`, `video_hook_type`, `video_shot_count`, `video_subtitle_style`,
	 `video_cta`, `status`, `origin`, `sample_batch_id`, `created_at`, `updated_at`)
SELECT
	`id`, `owner_sub`, `platform`, 'article', `name`, `skeleton`, `tricks`, `source_summary`,
	NULL, NULL, NULL, NULL, NULL, `status`, `origin`, `sample_batch_id`, `created_at`, `updated_at`
FROM `structure_templates`;
--> statement-breakpoint
DROP TABLE `structure_templates`;
--> statement-breakpoint
ALTER TABLE `structure_templates_new` RENAME TO `structure_templates`;
--> statement-breakpoint
CREATE INDEX `structure_templates_owner_platform_idx` ON `structure_templates` (`owner_sub`,`platform`,`status`);
--> statement-breakpoint
CREATE INDEX `structure_templates_owner_kind_idx` ON `structure_templates` (`owner_sub`,`kind`,`status`);
--> statement-breakpoint

CREATE TABLE `structure_samples_new` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`kind` text DEFAULT 'article' NOT NULL,
	`title` text NOT NULL,
	`url` text,
	`structure` text DEFAULT '{}' NOT NULL,
	`signals` text DEFAULT '{}' NOT NULL,
	`video_duration_sec` integer,
	`video_hook_type` text,
	`video_shot_count` integer,
	`video_subtitle_style` text,
	`video_cta` text,
	`fingerprint` text NOT NULL,
	`source` text DEFAULT 'search' NOT NULL,
	`batch_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`collected_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "structure_samples_platform_check" CHECK(platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'bilibili', 'wechat_channels')),
	CONSTRAINT "structure_samples_kind_check" CHECK(kind in ('article', 'video')),
	CONSTRAINT "structure_samples_status_check" CHECK(status in ('pending', 'used', 'dismissed')),
	CONSTRAINT "structure_samples_source_check" CHECK(source in ('search', 'paste', 'manual')),
	CONSTRAINT "structure_samples_title_check" CHECK(length(title) >= 2 AND length(title) <= 200),
	CONSTRAINT "structure_samples_url_check" CHECK(url IS NULL OR (length(url) > 0 AND length(url) <= 500)),
	CONSTRAINT "structure_samples_structure_check" CHECK(length(structure) <= 8000),
	CONSTRAINT "structure_samples_signals_check" CHECK(length(signals) <= 1000),
	CONSTRAINT "structure_samples_video_duration_check" CHECK(video_duration_sec IS NULL OR video_duration_sec between 1 and 3600),
	CONSTRAINT "structure_samples_video_shot_check" CHECK(video_shot_count IS NULL OR video_shot_count between 1 and 200),
	CONSTRAINT "structure_samples_video_hook_check" CHECK(video_hook_type IS NULL OR (length(video_hook_type) >= 1 AND length(video_hook_type) <= 20)),
	CONSTRAINT "structure_samples_video_subtitle_check" CHECK(video_subtitle_style IS NULL OR (length(video_subtitle_style) >= 1 AND length(video_subtitle_style) <= 40)),
	CONSTRAINT "structure_samples_video_cta_check" CHECK(video_cta IS NULL OR (length(video_cta) >= 1 AND length(video_cta) <= 80)),
	CONSTRAINT "structure_samples_fingerprint_check" CHECK(length(fingerprint) >= 1 AND length(fingerprint) <= 200)
);
--> statement-breakpoint
INSERT INTO `structure_samples_new`
	(`id`, `owner_sub`, `platform`, `kind`, `title`, `url`, `structure`, `signals`,
	 `video_duration_sec`, `video_hook_type`, `video_shot_count`, `video_subtitle_style`,
	 `video_cta`, `fingerprint`, `source`, `batch_id`, `status`, `collected_at`,
	 `created_at`, `updated_at`)
SELECT
	`id`, `owner_sub`, `platform`, 'article', `title`, `url`, `structure`, `signals`,
	NULL, NULL, NULL, NULL, NULL, `fingerprint`, `source`, `batch_id`, `status`,
	`collected_at`, `created_at`, `updated_at`
FROM `structure_samples`;
--> statement-breakpoint
DROP TABLE `structure_samples`;
--> statement-breakpoint
ALTER TABLE `structure_samples_new` RENAME TO `structure_samples`;
--> statement-breakpoint
CREATE UNIQUE INDEX `structure_samples_fingerprint_uq` ON `structure_samples` (`owner_sub`,`fingerprint`);
--> statement-breakpoint
CREATE INDEX `structure_samples_owner_status_idx` ON `structure_samples` (`owner_sub`,`status`,`collected_at`);
--> statement-breakpoint
CREATE INDEX `structure_samples_owner_kind_idx` ON `structure_samples` (`owner_sub`,`kind`,`status`);
--> statement-breakpoint

CREATE TABLE `video_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`platform` text NOT NULL,
	`structure_template_ids` text DEFAULT '[]' NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`script_json` text DEFAULT '{}' NOT NULL,
	`storyboard_json` text DEFAULT '{}' NOT NULL,
	`qa_json` text DEFAULT '{}' NOT NULL,
	`export_path` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "video_jobs_source_kind_check" CHECK(source_kind in ('pack', 'demand')),
	CONSTRAINT "video_jobs_platform_check" CHECK(platform in ('douyin', 'wechat_channels', 'xiaohongshu', 'bilibili')),
	CONSTRAINT "video_jobs_status_check" CHECK(status in ('draft', 'reviewed', 'exported')),
	CONSTRAINT "video_jobs_title_check" CHECK(length(title) >= 1 AND length(title) <= 120),
	CONSTRAINT "video_jobs_source_id_check" CHECK(length(source_id) >= 1 AND length(source_id) <= 80),
	CONSTRAINT "video_jobs_script_check" CHECK(length(script_json) <= 60000),
	CONSTRAINT "video_jobs_storyboard_check" CHECK(length(storyboard_json) <= 40000),
	CONSTRAINT "video_jobs_qa_check" CHECK(length(qa_json) <= 8000),
	CONSTRAINT "video_jobs_export_path_check" CHECK(export_path IS NULL OR length(export_path) <= 500)
);
--> statement-breakpoint
CREATE INDEX `video_jobs_owner_status_idx` ON `video_jobs` (`owner_sub`,`status`,`updated_at`);
--> statement-breakpoint
CREATE INDEX `video_jobs_owner_source_idx` ON `video_jobs` (`owner_sub`,`source_kind`,`source_id`);
