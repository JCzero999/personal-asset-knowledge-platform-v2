-- 数据反馈与内容迭代 v1（ADR-096）
--
-- 先建管道，不急着下结论：
--   media_copies.structure_template_ids  生成文案时实际注入的结构模板 id（JSON 数组）；
--   media_settings.feedback_*            每周自动分析的开关、星期与时间；
--   feedback_analysis_runs               每次分析一行，统计表与门槛结论放 summary；
--   feedback_insights                    AI 建议，按分析批次保存，供人看。
--
-- 只读归因：不改评分、不改收入口径、不改发布流程，也不自动启用 / 停用模板。

ALTER TABLE `media_copies` ADD `structure_template_ids` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE `media_settings` ADD `feedback_auto_enabled` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `media_settings` ADD `feedback_weekday` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `media_settings` ADD `feedback_time` text DEFAULT '06:30' NOT NULL;
--> statement-breakpoint
CREATE TABLE `feedback_analysis_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`run_date` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`llm_status` text NOT NULL,
	`window_days` integer NOT NULL DEFAULT 90,
	`sample_count` integer NOT NULL DEFAULT 0,
	`sufficient_platforms` integer NOT NULL DEFAULT 0,
	`summary` text NOT NULL DEFAULT '{}',
	`reason` text,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "feedback_analysis_runs_date_check" CHECK(length(run_date) = 10),
	CONSTRAINT "feedback_analysis_runs_trigger_check" CHECK(trigger in ('manual', 'weekly')),
	CONSTRAINT "feedback_analysis_runs_status_check" CHECK(status in ('ok', 'partial', 'insufficient', 'failed')),
	CONSTRAINT "feedback_analysis_runs_llm_status_check" CHECK(llm_status in ('ok', 'skipped', 'failed')),
	CONSTRAINT "feedback_analysis_runs_window_check" CHECK(window_days between 1 and 365),
	CONSTRAINT "feedback_analysis_runs_sample_check" CHECK(sample_count >= 0),
	CONSTRAINT "feedback_analysis_runs_sufficient_check" CHECK(sufficient_platforms >= 0),
	CONSTRAINT "feedback_analysis_runs_summary_check" CHECK(length(summary) <= 100000),
	CONSTRAINT "feedback_analysis_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_analysis_runs_owner_date_uq` ON `feedback_analysis_runs` (`owner_sub`,`run_date`);
--> statement-breakpoint
CREATE INDEX `feedback_analysis_runs_owner_finished_idx` ON `feedback_analysis_runs` (`owner_sub`,`finished_at`);
--> statement-breakpoint
CREATE TABLE `feedback_insights` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL REFERENCES feedback_analysis_runs(id),
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`rank` integer NOT NULL,
	`text` text NOT NULL,
	`confidence` text NOT NULL,
	`sample_count` integer NOT NULL,
	`basis` text NOT NULL DEFAULT '[]',
	`created_at` text NOT NULL,
	CONSTRAINT "feedback_insights_platform_check" CHECK(platform in ('xiaohongshu', 'douyin', 'wechat_mp')),
	CONSTRAINT "feedback_insights_rank_check" CHECK(rank between 1 and 5),
	CONSTRAINT "feedback_insights_text_check" CHECK(length(text) >= 4 AND length(text) <= 300),
	CONSTRAINT "feedback_insights_confidence_check" CHECK(confidence in ('low', 'medium', 'high')),
	CONSTRAINT "feedback_insights_sample_check" CHECK(sample_count >= 0),
	CONSTRAINT "feedback_insights_basis_check" CHECK(length(basis) <= 4000)
);
--> statement-breakpoint
CREATE INDEX `feedback_insights_run_idx` ON `feedback_insights` (`run_id`,`rank`);
--> statement-breakpoint
CREATE INDEX `feedback_insights_owner_platform_idx` ON `feedback_insights` (`owner_sub`,`platform`,`created_at`);
