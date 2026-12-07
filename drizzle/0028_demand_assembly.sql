-- 已通过需求自动装配（ADR-079）
--
-- 默认关闭；打开后运营循环每天最多把 1 条 approved 需求装配成
-- 知识包 + 一期。生成物带 generated_by 来源标记，7 天内同主题去重；
-- 失败写 failed 与原因，当天不重试。不写 objects、不排评分任务、
-- 不自动发布、不自动入库。

ALTER TABLE `media_settings` ADD COLUMN `demand_daily_assembly` INTEGER NOT NULL DEFAULT 0
  CHECK (demand_daily_assembly IN (0, 1));
--> statement-breakpoint
ALTER TABLE `generated_packs` ADD COLUMN `generated_by` TEXT NOT NULL DEFAULT 'manual'
  CHECK (generated_by IN ('manual', 'auto-assembly'));
--> statement-breakpoint
CREATE TABLE `demand_assembly_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`demand_topic_id` text NOT NULL,
	`topic_fingerprint` text NOT NULL,
	`pack_id` text,
	`episode_id` text,
	`status` text NOT NULL,
	`reason` text,
	`run_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`demand_topic_id`) REFERENCES `demand_topics`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "demand_assembly_runs_status_check" CHECK(status in ('done', 'failed')),
	CONSTRAINT "demand_assembly_runs_fingerprint_check" CHECK(length(topic_fingerprint) >= 1 AND length(topic_fingerprint) <= 200),
	CONSTRAINT "demand_assembly_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `demand_assembly_runs_owner_run_idx` ON `demand_assembly_runs` (`owner_sub`,`run_at`);
--> statement-breakpoint
CREATE INDEX `demand_assembly_runs_owner_fingerprint_idx` ON `demand_assembly_runs` (`owner_sub`,`topic_fingerprint`,`run_at`);
