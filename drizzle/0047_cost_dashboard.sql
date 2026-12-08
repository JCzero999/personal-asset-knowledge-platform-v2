-- 花费实时看板（ADR-105）
--
-- 只加新表，不动旧的 model_cost_*：
--   cost_channels   渠道配置（DeepSeek 为第一行，以后加渠道只加配置）；
--   cost_snapshots  每次成功取数一行，同一天保留多条；金额存「分」；
--   cost_sync_runs  每次尝试的运行记录，失败 / 跳过也留原因。
--
-- 不写收入表、不写经营开支；不存 API Key / Authorization / 完整响应。

CREATE TABLE `cost_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`provider` text NOT NULL,
	`unit` text NOT NULL DEFAULT 'CNY',
	`enabled` integer NOT NULL DEFAULT 1,
	`poll_interval_minutes` integer NOT NULL DEFAULT 10,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "cost_channels_code_check" CHECK(length(code) between 1 and 40),
	CONSTRAINT "cost_channels_name_check" CHECK(length(name) between 1 and 80),
	CONSTRAINT "cost_channels_unit_check" CHECK(length(unit) between 1 and 16),
	CONSTRAINT "cost_channels_enabled_check" CHECK(enabled in (0, 1)),
	CONSTRAINT "cost_channels_interval_check" CHECK(poll_interval_minutes between 1 and 1440)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cost_channels_owner_code_uq` ON `cost_channels` (`owner_sub`,`code`);
--> statement-breakpoint
CREATE INDEX `cost_channels_owner_idx` ON `cost_channels` (`owner_sub`);
--> statement-breakpoint
CREATE TABLE `cost_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`channel_code` text NOT NULL,
	`captured_at` text NOT NULL,
	`local_date` text NOT NULL,
	`currency` text NOT NULL DEFAULT 'CNY',
	`balance_fen` integer,
	`consumption_fen` integer,
	`recharge_fen` integer NOT NULL DEFAULT 0,
	`source` text NOT NULL DEFAULT 'api',
	`status` text NOT NULL DEFAULT 'ok',
	`raw_summary` text,
	`created_at` text NOT NULL,
	CONSTRAINT "cost_snapshots_date_check" CHECK(length(local_date) = 10),
	CONSTRAINT "cost_snapshots_balance_check" CHECK(balance_fen IS NULL OR balance_fen >= 0),
	CONSTRAINT "cost_snapshots_consumption_check" CHECK(consumption_fen IS NULL OR consumption_fen >= 0),
	CONSTRAINT "cost_snapshots_recharge_check" CHECK(recharge_fen >= 0),
	CONSTRAINT "cost_snapshots_status_check" CHECK(status in ('ok', 'partial')),
	CONSTRAINT "cost_snapshots_raw_check" CHECK(raw_summary IS NULL OR length(raw_summary) <= 2000)
);
--> statement-breakpoint
CREATE INDEX `cost_snapshots_owner_channel_time_idx` ON `cost_snapshots` (`owner_sub`,`channel_code`,`captured_at`);
--> statement-breakpoint
CREATE INDEX `cost_snapshots_owner_channel_date_idx` ON `cost_snapshots` (`owner_sub`,`channel_code`,`local_date`);
--> statement-breakpoint
CREATE TABLE `cost_sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`channel_code` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`balance_fen` integer,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	CONSTRAINT "cost_sync_runs_status_check" CHECK(status in ('ok', 'failed', 'skipped')),
	CONSTRAINT "cost_sync_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300),
	CONSTRAINT "cost_sync_runs_balance_check" CHECK(balance_fen IS NULL OR balance_fen >= 0)
);
--> statement-breakpoint
CREATE INDEX `cost_sync_runs_owner_channel_started_idx` ON `cost_sync_runs` (`owner_sub`,`channel_code`,`started_at`);
