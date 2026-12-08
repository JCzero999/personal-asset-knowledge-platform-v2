-- 自媒体视频 V2：发布登记、视频指标与视频分桶（ADR-101）
--
-- 只增不删：
--   video_jobs 增加 published_at / published_title / external_url，
--     用来把「人工在平台发布后」这件事登记回本系统；状态机不变。
--   video_metrics 每个视频每天一条累计快照，字段全部可空：
--     读不到就存 NULL，不写 0、不估算完播率。
--   video_metric_collect_runs 每次采集尝试一条，成功 / 跳过 / 失败都留原因。
--   feedback_analysis_runs 增加视频样本数与达标平台数，图文列保持原义。
--   feedback_insights 增加 kind（article / video）并扩展平台约束；
--     旧建议原样复制为 article。

ALTER TABLE `video_jobs` ADD `published_at` text;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `published_title` text;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `external_url` text;
--> statement-breakpoint

CREATE TABLE `video_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`job_id` text NOT NULL REFERENCES video_jobs(id),
	`collected_at` text NOT NULL,
	`views` integer,
	`likes` integer,
	`comments` integer,
	`shares` integer,
	`collects` integer,
	`completion_rate` real,
	`followers_delta` integer,
	`note` text,
	`source` text DEFAULT 'auto' NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "video_metrics_date_check" CHECK(length(collected_at) = 10),
	CONSTRAINT "video_metrics_values_check" CHECK(
		(views IS NULL OR views >= 0)
		AND (likes IS NULL OR likes >= 0)
		AND (comments IS NULL OR comments >= 0)
		AND (shares IS NULL OR shares >= 0)
		AND (collects IS NULL OR collects >= 0)
	),
	CONSTRAINT "video_metrics_completion_check" CHECK(
		completion_rate IS NULL OR (completion_rate >= 0 AND completion_rate <= 1)
	),
	CONSTRAINT "video_metrics_note_check" CHECK(note IS NULL OR length(note) <= 200),
	CONSTRAINT "video_metrics_source_check" CHECK(source in ('manual', 'auto'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `video_metrics_job_date_uq` ON `video_metrics` (`job_id`,`collected_at`);
--> statement-breakpoint
CREATE INDEX `video_metrics_owner_collected_idx` ON `video_metrics` (`owner_sub`,`collected_at`);
--> statement-breakpoint
CREATE INDEX `video_metrics_owner_job_idx` ON `video_metrics` (`owner_sub`,`job_id`,`collected_at`);
--> statement-breakpoint

CREATE TABLE `video_metric_collect_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`job_id` text NOT NULL REFERENCES video_jobs(id),
	`platform` text NOT NULL,
	`status` text NOT NULL,
	`views` integer,
	`likes` integer,
	`comments` integer,
	`shares` integer,
	`collects` integer,
	`completion_rate` real,
	`reason` text,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	CONSTRAINT "video_metric_collect_runs_platform_check" CHECK(platform in ('douyin', 'wechat_channels', 'xiaohongshu', 'bilibili')),
	CONSTRAINT "video_metric_collect_runs_status_check" CHECK(status in ('ok', 'skipped', 'failed')),
	CONSTRAINT "video_metric_collect_runs_values_check" CHECK(
		(views IS NULL OR views >= 0)
		AND (likes IS NULL OR likes >= 0)
		AND (comments IS NULL OR comments >= 0)
		AND (shares IS NULL OR shares >= 0)
		AND (collects IS NULL OR collects >= 0)
	),
	CONSTRAINT "video_metric_collect_runs_completion_check" CHECK(
		completion_rate IS NULL OR (completion_rate >= 0 AND completion_rate <= 1)
	),
	CONSTRAINT "video_metric_collect_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `video_metric_collect_runs_owner_started_idx` ON `video_metric_collect_runs` (`owner_sub`,`started_at`);
--> statement-breakpoint
CREATE INDEX `video_metric_collect_runs_owner_job_idx` ON `video_metric_collect_runs` (`owner_sub`,`job_id`,`started_at`);
--> statement-breakpoint

ALTER TABLE `feedback_analysis_runs` ADD `video_sample_count` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `feedback_analysis_runs` ADD `video_sufficient_platforms` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint

CREATE TABLE `feedback_insights_new` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL REFERENCES feedback_analysis_runs(id),
	`owner_sub` text NOT NULL,
	`kind` text DEFAULT 'article' NOT NULL,
	`platform` text NOT NULL,
	`rank` integer NOT NULL,
	`text` text NOT NULL,
	`confidence` text NOT NULL,
	`sample_count` integer NOT NULL,
	`basis` text NOT NULL DEFAULT '[]',
	`created_at` text NOT NULL,
	CONSTRAINT "feedback_insights_kind_check" CHECK(kind in ('article', 'video')),
	CONSTRAINT "feedback_insights_platform_check" CHECK(platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'wechat_channels', 'bilibili')),
	CONSTRAINT "feedback_insights_rank_check" CHECK(rank between 1 and 5),
	CONSTRAINT "feedback_insights_text_check" CHECK(length(text) >= 4 AND length(text) <= 300),
	CONSTRAINT "feedback_insights_confidence_check" CHECK(confidence in ('low', 'medium', 'high')),
	CONSTRAINT "feedback_insights_sample_check" CHECK(sample_count >= 0),
	CONSTRAINT "feedback_insights_basis_check" CHECK(length(basis) <= 4000)
);
--> statement-breakpoint
INSERT INTO `feedback_insights_new`
	(`id`, `run_id`, `owner_sub`, `kind`, `platform`, `rank`, `text`, `confidence`, `sample_count`, `basis`, `created_at`)
SELECT
	`id`, `run_id`, `owner_sub`, 'article', `platform`, `rank`, `text`, `confidence`, `sample_count`, `basis`, `created_at`
FROM `feedback_insights`;
--> statement-breakpoint
DROP TABLE `feedback_insights`;
--> statement-breakpoint
ALTER TABLE `feedback_insights_new` RENAME TO `feedback_insights`;
--> statement-breakpoint
CREATE INDEX `feedback_insights_run_idx` ON `feedback_insights` (`run_id`,`rank`);
--> statement-breakpoint
CREATE INDEX `feedback_insights_owner_platform_idx` ON `feedback_insights` (`owner_sub`,`platform`,`created_at`);
