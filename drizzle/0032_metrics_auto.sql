-- 作品数据自动采集（ADR-084）
--
-- 只读自己已发布的小红书作品公开页，读点赞 / 收藏 / 评论数，写进同一张
-- media_metrics；人工补录保留。默认开启，可在运营规则里关掉。
-- 每个作品每天最多读一次，失败 / 跳过也留一条运行记录，不写假数据。
--
-- 现有指标模型没有「收藏」，新增 collects 列；source 区分人工与自动，
-- 同日同作品仍按 (copy_id, collected_at) 唯一，不产生重复行。

ALTER TABLE `media_metrics` ADD COLUMN `collects` INTEGER NOT NULL DEFAULT 0
  CHECK (collects >= 0);
--> statement-breakpoint
ALTER TABLE `media_metrics` ADD COLUMN `source` TEXT NOT NULL DEFAULT 'manual'
  CHECK (source IN ('manual', 'auto'));
--> statement-breakpoint
ALTER TABLE `media_settings` ADD COLUMN `metrics_auto_enabled` INTEGER NOT NULL DEFAULT 1
  CHECK (metrics_auto_enabled IN (0, 1));
--> statement-breakpoint
CREATE TABLE `media_metric_collect_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`copy_id` text NOT NULL REFERENCES media_copies(id),
	`platform` text NOT NULL,
	`status` text NOT NULL,
	`views` integer,
	`likes` integer,
	`comments` integer,
	`collects` integer,
	`shares` integer,
	`reason` text,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	CONSTRAINT "media_metric_collect_runs_platform_check" CHECK(platform in ('xiaohongshu')),
	CONSTRAINT "media_metric_collect_runs_status_check" CHECK(status in ('ok', 'skipped', 'failed')),
	CONSTRAINT "media_metric_collect_runs_values_check" CHECK(
		(views IS NULL OR views >= 0)
		AND (likes IS NULL OR likes >= 0)
		AND (comments IS NULL OR comments >= 0)
		AND (collects IS NULL OR collects >= 0)
		AND (shares IS NULL OR shares >= 0)
	),
	CONSTRAINT "media_metric_collect_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `media_metric_collect_runs_owner_started_idx` ON `media_metric_collect_runs` (`owner_sub`,`started_at`);
--> statement-breakpoint
CREATE INDEX `media_metric_collect_runs_owner_copy_idx` ON `media_metric_collect_runs` (`owner_sub`,`copy_id`,`started_at`);
