-- 抖音作品数据采集（ADR-094）
--
-- 作品数据自动采集从只看小红书公开页，扩到也能用 ego lite 只读抖音创作中心
-- 「内容管理」列表。运行记录表原来只允许 platform = 'xiaohongshu'，这里重建
-- media_metric_collect_runs，把 CHECK 扩成 ('xiaohongshu', 'douyin')。
--
-- 只重建运行记录表，不动 media_metrics：抖音数据仍写同一张表、同一个
-- (copy_id, collected_at) 唯一键；人工登记优先级不变。旧记录原样保留。

CREATE TABLE `media_metric_collect_runs_new` (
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
	CONSTRAINT "media_metric_collect_runs_platform_check" CHECK(platform in ('xiaohongshu', 'douyin')),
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
INSERT INTO `media_metric_collect_runs_new`
	(`id`, `owner_sub`, `copy_id`, `platform`, `status`, `views`, `likes`, `comments`,
	 `collects`, `shares`, `reason`, `started_at`, `finished_at`)
SELECT
	`id`, `owner_sub`, `copy_id`, `platform`, `status`, `views`, `likes`, `comments`,
	`collects`, `shares`, `reason`, `started_at`, `finished_at`
FROM `media_metric_collect_runs`;
--> statement-breakpoint
DROP TABLE `media_metric_collect_runs`;
--> statement-breakpoint
ALTER TABLE `media_metric_collect_runs_new` RENAME TO `media_metric_collect_runs`;
--> statement-breakpoint
CREATE INDEX `media_metric_collect_runs_owner_started_idx` ON `media_metric_collect_runs` (`owner_sub`,`started_at`);
--> statement-breakpoint
CREATE INDEX `media_metric_collect_runs_owner_copy_idx` ON `media_metric_collect_runs` (`owner_sub`,`copy_id`,`started_at`);
