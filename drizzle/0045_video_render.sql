-- 自媒体视频第三期：本地成片合成状态（ADR-103）
--
-- 只给 video_jobs 增列，不重建、不删旧数据：
--   render_status       none / rendering / ready / failed（应用层校验）
--   render_started_at   本次合成开始时间
--   render_finished_at  本次合成结束时间（成功或失败）
--   render_duration_sec 实测成片时长
--   render_width/height 成片分辨率
--   render_note         进度或最后完成的一步；失败时保留失败前进度
--   render_error        失败原因；成功时清空
--   render_report_json  TTS 引擎、时间码对齐、分镜取图与成片参数
--
-- 成片文件路径仍写 existing final_video_path，草稿箱上传继续复用。

ALTER TABLE `video_jobs` ADD `render_status` text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_started_at` text;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_finished_at` text;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_duration_sec` real;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_width` integer;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_height` integer;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_note` text;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_error` text;
--> statement-breakpoint
ALTER TABLE `video_jobs` ADD `render_report_json` text DEFAULT '{}' NOT NULL;
