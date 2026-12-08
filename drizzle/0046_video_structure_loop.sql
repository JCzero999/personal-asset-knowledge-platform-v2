-- 0046_video_structure_loop.sql · 视频结构对标与本地录屏导入（ADR-104）
--
-- 只增不删：
--   structure_samples  增加来源类型、可见信号 / 发布时间、低粉高赞标记、
--                      人工确认时间与本地录屏文件路径；旧样本默认 public。
--   structure_templates 增加版本号与家族 id；修改生成新版本，旧任务仍指向旧版。
--   video_jobs          增加选中的本地录屏素材 id 列表（JSON 字符串数组）。
--
-- 旧行全部保留原值：source_type 默认 'public'（历史采集），version 默认 1，
-- confirmed_at 为空；视频样本仍需人工确认后才参与模板归纳。

ALTER TABLE `structure_samples` ADD COLUMN `source_type` text NOT NULL DEFAULT 'public' CHECK (`source_type` in ('public', 'manual', 'local_recording'));
--> statement-breakpoint
ALTER TABLE `structure_samples` ADD COLUMN `author_followers` integer CHECK (`author_followers` IS NULL OR `author_followers` >= 0);
--> statement-breakpoint
ALTER TABLE `structure_samples` ADD COLUMN `like_count` integer CHECK (`like_count` IS NULL OR `like_count` >= 0);
--> statement-breakpoint
ALTER TABLE `structure_samples` ADD COLUMN `published_at` text;
--> statement-breakpoint
ALTER TABLE `structure_samples` ADD COLUMN `low_follower_high_like` integer NOT NULL DEFAULT 0 CHECK (`low_follower_high_like` in (0, 1));
--> statement-breakpoint
ALTER TABLE `structure_samples` ADD COLUMN `confirmed_at` text;
--> statement-breakpoint
ALTER TABLE `structure_samples` ADD COLUMN `source_file_path` text CHECK (`source_file_path` IS NULL OR (length(`source_file_path`) >= 1 AND length(`source_file_path`) <= 500));
--> statement-breakpoint
ALTER TABLE `structure_templates` ADD COLUMN `version` integer NOT NULL DEFAULT 1 CHECK (`version` >= 1);
--> statement-breakpoint
ALTER TABLE `structure_templates` ADD COLUMN `root_template_id` text;
--> statement-breakpoint
ALTER TABLE `structure_templates` ADD COLUMN `parent_template_id` text;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD COLUMN `render_recording_ids` text NOT NULL DEFAULT '[]' CHECK (length(`render_recording_ids`) <= 4000);
--> statement-breakpoint
CREATE INDEX `structure_samples_owner_kind_source_idx` ON `structure_samples` (`owner_sub`, `kind`, `source_type`, `status`);
--> statement-breakpoint
CREATE INDEX `structure_templates_owner_root_idx` ON `structure_templates` (`owner_sub`, `root_template_id`);
