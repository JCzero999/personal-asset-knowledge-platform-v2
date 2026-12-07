-- 内容自动排期（ADR-081）
--
-- 默认开启；打开后运营循环把「还没有 publishAt 且状态为 draft / ready」的期
-- 排到下一个可用本地发布日的 HH:mm（默认 20:00）。每天最多排 1 期，
-- 已有 publishAt 不覆盖。关闭时行为与以前一致。

ALTER TABLE `media_settings` ADD COLUMN `auto_schedule_enabled` INTEGER NOT NULL DEFAULT 1
  CHECK (auto_schedule_enabled IN (0, 1));
--> statement-breakpoint
ALTER TABLE `media_settings` ADD COLUMN `auto_schedule_time` TEXT NOT NULL DEFAULT '20:00'
  CHECK (
    length(auto_schedule_time) = 5
    AND substr(auto_schedule_time, 3, 1) = ':'
    AND cast(substr(auto_schedule_time, 1, 2) as integer) between 0 and 23
    AND cast(substr(auto_schedule_time, 4, 2) as integer) between 0 and 59
  );
