-- 模型费用自动归集（ADR-093）
--
-- 只解决一件事：把 DeepSeek 的余额与逐日用量自动记下来，给「交付与经营」
-- 页一个模型成本区。收入仍只写 revenue_entries，经营开支仍只写
-- operating_costs，模型成本不混进收入看板，也不自动写成经营开支。
--
--   model_cost_snapshots  每个本地日期一行（owner + provider + date 唯一），
--                         余额与当日 token / 费用都写这里，同日重复采集 upsert；
--   model_cost_sync_runs  每次采集的运行记录，失败 / 跳过也留原因，不写假数；
--   model_cost_settings   开关与每日采集小时，默认开启、06:00 之后跑。
--
-- 金额统一按「分」存整数；DeepSeek 余额接口返回元字符串，在前端展示时再换算。
-- raw_summary 只存脱敏后的接口字段摘要，不存 API Key、Authorization 或完整响应。

CREATE TABLE `model_cost_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`provider` text NOT NULL DEFAULT 'deepseek',
	`snapshot_date` text NOT NULL,
	`currency` text NOT NULL DEFAULT 'CNY',
	`balance_fen` integer,
	`daily_cost_fen` integer,
	`daily_input_tokens` integer,
	`daily_output_tokens` integer,
	`daily_total_tokens` integer,
	`source` text NOT NULL DEFAULT 'page',
	`status` text NOT NULL DEFAULT 'ok',
	`raw_summary` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "model_cost_snapshots_provider_check" CHECK(provider in ('deepseek')),
	CONSTRAINT "model_cost_snapshots_date_check" CHECK(length(snapshot_date) = 10),
	CONSTRAINT "model_cost_snapshots_currency_check" CHECK(length(currency) >= 3 AND length(currency) <= 8),
	CONSTRAINT "model_cost_snapshots_balance_check" CHECK(balance_fen IS NULL OR balance_fen >= 0),
	CONSTRAINT "model_cost_snapshots_cost_check" CHECK(daily_cost_fen IS NULL OR daily_cost_fen >= 0),
	CONSTRAINT "model_cost_snapshots_input_tokens_check" CHECK(daily_input_tokens IS NULL OR daily_input_tokens >= 0),
	CONSTRAINT "model_cost_snapshots_output_tokens_check" CHECK(daily_output_tokens IS NULL OR daily_output_tokens >= 0),
	CONSTRAINT "model_cost_snapshots_total_tokens_check" CHECK(daily_total_tokens IS NULL OR daily_total_tokens >= 0),
	CONSTRAINT "model_cost_snapshots_source_check" CHECK(source in ('api', 'page', 'api+page')),
	CONSTRAINT "model_cost_snapshots_status_check" CHECK(status in ('ok', 'partial', 'skipped', 'failed')),
	CONSTRAINT "model_cost_snapshots_raw_check" CHECK(raw_summary IS NULL OR length(raw_summary) <= 2000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `model_cost_snapshots_day_uq` ON `model_cost_snapshots` (`owner_sub`,`provider`,`snapshot_date`);
--> statement-breakpoint
CREATE INDEX `model_cost_snapshots_owner_date_idx` ON `model_cost_snapshots` (`owner_sub`,`snapshot_date`);
--> statement-breakpoint
CREATE TABLE `model_cost_sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`provider` text NOT NULL DEFAULT 'deepseek',
	`snapshot_date` text NOT NULL,
	`status` text NOT NULL,
	`balance_status` text NOT NULL,
	`usage_status` text NOT NULL,
	`reason` text,
	`balance_fen` integer,
	`daily_cost_fen` integer,
	`daily_total_tokens` integer,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	CONSTRAINT "model_cost_sync_runs_provider_check" CHECK(provider in ('deepseek')),
	CONSTRAINT "model_cost_sync_runs_status_check" CHECK(status in ('ok', 'partial', 'skipped', 'failed')),
	CONSTRAINT "model_cost_sync_runs_balance_status_check" CHECK(balance_status in ('ok', 'skipped', 'failed', 'unavailable')),
	CONSTRAINT "model_cost_sync_runs_usage_status_check" CHECK(usage_status in ('ok', 'skipped', 'failed', 'unavailable')),
	CONSTRAINT "model_cost_sync_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300),
	CONSTRAINT "model_cost_sync_runs_balance_check" CHECK(balance_fen IS NULL OR balance_fen >= 0),
	CONSTRAINT "model_cost_sync_runs_cost_check" CHECK(daily_cost_fen IS NULL OR daily_cost_fen >= 0),
	CONSTRAINT "model_cost_sync_runs_tokens_check" CHECK(daily_total_tokens IS NULL OR daily_total_tokens >= 0)
);
--> statement-breakpoint
CREATE INDEX `model_cost_sync_runs_owner_started_idx` ON `model_cost_sync_runs` (`owner_sub`,`started_at`);
--> statement-breakpoint
CREATE TABLE `model_cost_settings` (
	`owner_sub` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL DEFAULT 1,
	`sync_hour` integer NOT NULL DEFAULT 6,
	`updated_at` text NOT NULL,
	CONSTRAINT "model_cost_settings_enabled_check" CHECK(enabled in (0, 1)),
	CONSTRAINT "model_cost_settings_hour_check" CHECK(sync_hour between 0 and 23)
);
