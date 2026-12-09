-- DeepSeek 用量页单一事实源（ADR-117）
--
-- 加新表，不改旧的 model_cost_* / cost_*；另重建登录状态快照表，把
-- DeepSeek 平台加进 platform 白名单（登录状态页新增一项，接入既有提醒）：
--   model_cost_daily_usage       按 GMT+8 日期 + 模型（含 server-tool-*）存
--                                请求数、tokens、金额（分）；同日同模型 upsert。
--   model_cost_usage_snapshots   每次采集一条：成功行带余额 / 累计消费 /
--                                近 30 天消费、请求与 tokens；失败 / 跳过行
--                                只带 status 与原因，读取时保留上次成功数据
--                                并标记 stale。
--
-- 金额统一按「分」存整数。累计消费是累计口径，展示取最新值，不能把多条
-- 快照相加。不存 API Key / Cookie / Authorization / 完整响应；不写收入表，
-- 也不自动写成经营开支。

CREATE TABLE `model_cost_daily_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`provider` text NOT NULL DEFAULT 'deepseek',
	`usage_date` text NOT NULL,
	`model` text NOT NULL,
	`requests` integer NOT NULL DEFAULT 0,
	`tokens` integer NOT NULL DEFAULT 0,
	`amount_fen` integer NOT NULL DEFAULT 0,
	`source` text NOT NULL DEFAULT 'usage_api',
	`updated_at` text NOT NULL,
	CONSTRAINT "model_cost_daily_usage_provider_check" CHECK(provider in ('deepseek')),
	CONSTRAINT "model_cost_daily_usage_date_check" CHECK(length(usage_date) = 10),
	CONSTRAINT "model_cost_daily_usage_model_check" CHECK(length(model) between 1 and 80),
	CONSTRAINT "model_cost_daily_usage_requests_check" CHECK(requests >= 0),
	CONSTRAINT "model_cost_daily_usage_tokens_check" CHECK(tokens >= 0),
	CONSTRAINT "model_cost_daily_usage_amount_check" CHECK(amount_fen >= 0),
	CONSTRAINT "model_cost_daily_usage_source_check" CHECK(source in ('usage_api'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `model_cost_daily_usage_day_uq` ON `model_cost_daily_usage` (`owner_sub`,`provider`,`usage_date`,`model`);
--> statement-breakpoint
CREATE INDEX `model_cost_daily_usage_owner_date_idx` ON `model_cost_daily_usage` (`owner_sub`,`usage_date`);
--> statement-breakpoint
CREATE TABLE `model_cost_usage_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`provider` text NOT NULL DEFAULT 'deepseek',
	`captured_at` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`currency` text NOT NULL DEFAULT 'CNY',
	`balance_fen` integer,
	`bonus_balance_fen` integer,
	`total_balance_fen` integer,
	`cumulative_cost_fen` integer,
	`period_days` integer NOT NULL DEFAULT 30,
	`period_start_date` text,
	`period_end_date` text,
	`period_cost_fen` integer,
	`period_requests` integer,
	`period_tokens` integer,
	`source` text NOT NULL DEFAULT 'usage_api',
	`created_at` text NOT NULL,
	CONSTRAINT "model_cost_usage_snapshots_provider_check" CHECK(provider in ('deepseek')),
	CONSTRAINT "model_cost_usage_snapshots_status_check" CHECK(status in ('ok', 'failed', 'skipped')),
	CONSTRAINT "model_cost_usage_snapshots_reason_check" CHECK(reason IS NULL OR length(reason) <= 300),
	CONSTRAINT "model_cost_usage_snapshots_currency_check" CHECK(length(currency) >= 3 AND length(currency) <= 8),
	CONSTRAINT "model_cost_usage_snapshots_balance_check" CHECK(balance_fen IS NULL OR balance_fen >= 0),
	CONSTRAINT "model_cost_usage_snapshots_bonus_check" CHECK(bonus_balance_fen IS NULL OR bonus_balance_fen >= 0),
	CONSTRAINT "model_cost_usage_snapshots_total_check" CHECK(total_balance_fen IS NULL OR total_balance_fen >= 0),
	CONSTRAINT "model_cost_usage_snapshots_cumulative_check" CHECK(cumulative_cost_fen IS NULL OR cumulative_cost_fen >= 0),
	CONSTRAINT "model_cost_usage_snapshots_period_days_check" CHECK(period_days between 1 and 366),
	CONSTRAINT "model_cost_usage_snapshots_period_cost_check" CHECK(period_cost_fen IS NULL OR period_cost_fen >= 0),
	CONSTRAINT "model_cost_usage_snapshots_period_requests_check" CHECK(period_requests IS NULL OR period_requests >= 0),
	CONSTRAINT "model_cost_usage_snapshots_period_tokens_check" CHECK(period_tokens IS NULL OR period_tokens >= 0),
	CONSTRAINT "model_cost_usage_snapshots_source_check" CHECK(source in ('usage_api'))
);
--> statement-breakpoint
CREATE INDEX `model_cost_usage_snapshots_owner_time_idx` ON `model_cost_usage_snapshots` (`owner_sub`,`provider`,`captured_at`);
--> statement-breakpoint
CREATE INDEX `model_cost_usage_snapshots_owner_status_idx` ON `model_cost_usage_snapshots` (`owner_sub`,`provider`,`status`);
--> statement-breakpoint
-- 登录状态页新增 DeepSeek 平台：SQLite 不能直接改 CHECK，按官方做法重建表并保数据。
CREATE TABLE `login_status_snapshots_new` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`checked_at` text NOT NULL,
	`status` text NOT NULL,
	`detail` text,
	`source` text NOT NULL,
	CONSTRAINT "login_status_snapshots_platform_check" CHECK(platform in ('douyin', 'xiaohongshu', 'wechat_channels', 'wechat_mp', 'xianyu', 'deepseek', 'ragflow', 'lightrag')),
	CONSTRAINT "login_status_snapshots_status_check" CHECK(status in ('ok', 'missing', 'unknown')),
	CONSTRAINT "login_status_snapshots_source_check" CHECK(source in ('ops-loop', 'manual', 'pre-publish')),
	CONSTRAINT "login_status_snapshots_detail_check" CHECK(detail IS NULL OR length(detail) <= 300)
);
--> statement-breakpoint
INSERT INTO `login_status_snapshots_new` (`id`, `owner_sub`, `platform`, `checked_at`, `status`, `detail`, `source`)
SELECT `id`, `owner_sub`, `platform`, `checked_at`, `status`, `detail`, `source` FROM `login_status_snapshots`;
--> statement-breakpoint
DROP TABLE `login_status_snapshots`;
--> statement-breakpoint
ALTER TABLE `login_status_snapshots_new` RENAME TO `login_status_snapshots`;
--> statement-breakpoint
CREATE INDEX `login_status_snapshots_owner_platform_time_idx` ON `login_status_snapshots` (`owner_sub`,`platform`,`checked_at`);
--> statement-breakpoint
CREATE INDEX `login_status_snapshots_owner_time_idx` ON `login_status_snapshots` (`owner_sub`,`checked_at`);
