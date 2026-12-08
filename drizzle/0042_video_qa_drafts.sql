-- 自媒体视频第二期：质检状态、成片路径与草稿箱结果（ADR-100）
--
-- 只改 video_jobs：
--   状态扩展为 draft → qa_passed / qa_failed → reviewed → exported；
--   qa_json 上限从 8000 提到 20000，容纳逐条质检结果；
--   新增 final_video_path 与 draft_* 字段，只记人工导出成片的路径和
--   本机桥接把草稿填到哪一步，不保存视频文件、不自动发布。
-- 旧行原样复制：status 保持 draft / reviewed / exported，draft_status = none。

CREATE TABLE `video_jobs_new` (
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
	`final_video_path` text,
	`draft_status` text DEFAULT 'none' NOT NULL,
	`draft_url` text,
	`draft_uploaded_at` text,
	`draft_note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "video_jobs_source_kind_check" CHECK(source_kind in ('pack', 'demand')),
	CONSTRAINT "video_jobs_platform_check" CHECK(platform in ('douyin', 'wechat_channels', 'xiaohongshu', 'bilibili')),
	CONSTRAINT "video_jobs_status_check" CHECK(status in ('draft', 'qa_passed', 'qa_failed', 'reviewed', 'exported')),
	CONSTRAINT "video_jobs_draft_status_check" CHECK(draft_status in ('none', 'uploading', 'uploaded', 'manual', 'failed', 'skipped')),
	CONSTRAINT "video_jobs_title_check" CHECK(length(title) >= 1 AND length(title) <= 120),
	CONSTRAINT "video_jobs_source_id_check" CHECK(length(source_id) >= 1 AND length(source_id) <= 80),
	CONSTRAINT "video_jobs_script_check" CHECK(length(script_json) <= 60000),
	CONSTRAINT "video_jobs_storyboard_check" CHECK(length(storyboard_json) <= 40000),
	CONSTRAINT "video_jobs_qa_check" CHECK(length(qa_json) <= 20000),
	CONSTRAINT "video_jobs_export_path_check" CHECK(export_path IS NULL OR length(export_path) <= 500),
	CONSTRAINT "video_jobs_final_video_path_check" CHECK(final_video_path IS NULL OR (length(final_video_path) >= 1 AND length(final_video_path) <= 500)),
	CONSTRAINT "video_jobs_draft_url_check" CHECK(draft_url IS NULL OR length(draft_url) <= 500),
	CONSTRAINT "video_jobs_draft_note_check" CHECK(draft_note IS NULL OR length(draft_note) <= 500)
);
--> statement-breakpoint
INSERT INTO `video_jobs_new`
	(`id`, `owner_sub`, `source_kind`, `source_id`, `platform`, `structure_template_ids`,
	 `title`, `status`, `script_json`, `storyboard_json`, `qa_json`, `export_path`,
	 `final_video_path`, `draft_status`, `draft_url`, `draft_uploaded_at`, `draft_note`,
	 `created_at`, `updated_at`)
SELECT
	`id`, `owner_sub`, `source_kind`, `source_id`, `platform`, `structure_template_ids`,
	`title`, `status`, `script_json`, `storyboard_json`, `qa_json`, `export_path`,
	NULL, 'none', NULL, NULL, NULL,
	`created_at`, `updated_at`
FROM `video_jobs`;
--> statement-breakpoint
DROP TABLE `video_jobs`;
--> statement-breakpoint
ALTER TABLE `video_jobs_new` RENAME TO `video_jobs`;
--> statement-breakpoint
CREATE INDEX `video_jobs_owner_status_idx` ON `video_jobs` (`owner_sub`,`status`,`updated_at`);
--> statement-breakpoint
CREATE INDEX `video_jobs_owner_source_idx` ON `video_jobs` (`owner_sub`,`source_kind`,`source_id`);
