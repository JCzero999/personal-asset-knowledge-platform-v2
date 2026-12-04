-- 导入「未提炼」终态、分批提炼与可配预算（ADR-040）
--
-- 两处重建（SQLite 改不了 CHECK，照 0012 的建表-拷贝-删表-改名写法）：
--   1. `import_jobs`：status 增加 `partial`；新增 `pending_extract` / `extract_calls` /
--      `extract_budget_base` / `extract_started_at`，counts CHECK 同步扩项；
--   2. `import_items`：stage 增加终态 `pending_extract`（`resume_stage` 不加，
--      它只表示「失败前可续跑的阶段」）。
-- 外键与索引逐字沿用 0012 / 0014 的定义；重建期 `foreign_keys = OFF` 由
-- openDatabase() 在迁移事务外层处理，迁移后仍走既有的 foreign_key_check 闸门。
-- 存量数据只认三条固定停止文案，拿不准的行留在 `done`。

-- ---------------------------------------------------------------------------
-- 第 1 步 · 重建 import_jobs（status 增 partial，新增四列）
-- ---------------------------------------------------------------------------
CREATE TABLE `__new_import_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`auto_extract` integer DEFAULT true NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`done` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT 0 NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`model_calls` integer DEFAULT 0 NOT NULL,
	`summary_json` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`category_code` text,
	`pending_extract` integer DEFAULT 0 NOT NULL,
	`extract_calls` integer DEFAULT 0 NOT NULL,
	`extract_budget_base` integer DEFAULT 0 NOT NULL,
	`extract_started_at` text,
	FOREIGN KEY (`category_code`) REFERENCES `categories`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "import_jobs_status_check" CHECK(status in ('queued', 'running', 'paused', 'done', 'partial', 'failed', 'cancelled')),
	CONSTRAINT "import_jobs_counts_check" CHECK(total >= 0 AND done >= 0 AND failed >= 0 AND skipped >= 0 AND pending_extract >= 0 AND model_calls >= 0 AND extract_calls >= 0 AND extract_budget_base >= 0)
);
--> statement-breakpoint

INSERT INTO `__new_import_jobs` (
	`id`,`owner_sub`,`name`,`status`,`auto_extract`,`total`,`done`,`failed`,`skipped`,
	`model_calls`,`summary_json`,`error`,`created_at`,`updated_at`,`category_code`,
	`pending_extract`,`extract_calls`,`extract_budget_base`,`extract_started_at`
)
SELECT
	`id`,`owner_sub`,`name`,`status`,`auto_extract`,`total`,`done`,`failed`,`skipped`,
	`model_calls`,`summary_json`,`error`,`created_at`,`updated_at`,`category_code`,
	0,0,0,NULL
FROM `import_jobs`;
--> statement-breakpoint

DROP TABLE `import_jobs`;--> statement-breakpoint
ALTER TABLE `__new_import_jobs` RENAME TO `import_jobs`;--> statement-breakpoint

CREATE INDEX `import_jobs_owner_idx` ON `import_jobs` (`owner_sub`,`created_at`);--> statement-breakpoint
CREATE INDEX `import_jobs_status_idx` ON `import_jobs` (`status`);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 第 2 步 · 重建 import_items（stage 增 pending_extract）
-- ---------------------------------------------------------------------------
CREATE TABLE `__new_import_items` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`filename` text NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`mime` text,
	`content_hash` text,
	`object_id` text,
	`stage` text DEFAULT 'uploaded' NOT NULL,
	`resume_stage` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`ai_category` text,
	`ai_tags_json` text,
	`ai_confidence` real,
	`assets_created` integer DEFAULT 0 NOT NULL,
	`retry_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`claimed_at` text,
	`claimed_by` text,
	FOREIGN KEY (`job_id`) REFERENCES `import_jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`object_id`) REFERENCES `objects`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "import_items_stage_check" CHECK(stage in ('uploaded', 'parsing', 'converting', 'classifying', 'ready', 'extracting', 'done', 'pending_extract', 'failed', 'skipped')),
	CONSTRAINT "import_items_resume_stage_check" CHECK(resume_stage IS NULL OR resume_stage in ('uploaded', 'parsing', 'converting', 'classifying', 'ready', 'extracting')),
	CONSTRAINT "import_items_attempts_check" CHECK(attempts >= 0),
	CONSTRAINT "import_items_assets_check" CHECK(assets_created >= 0),
	CONSTRAINT "import_items_confidence_check" CHECK(ai_confidence IS NULL OR (ai_confidence >= 0 AND ai_confidence <= 1))
);
--> statement-breakpoint

INSERT INTO `__new_import_items` (
	`id`,`job_id`,`filename`,`size_bytes`,`mime`,`content_hash`,`object_id`,`stage`,
	`resume_stage`,`attempts`,`error`,`ai_category`,`ai_tags_json`,`ai_confidence`,
	`assets_created`,`retry_at`,`created_at`,`updated_at`,`claimed_at`,`claimed_by`
)
SELECT
	`id`,`job_id`,`filename`,`size_bytes`,`mime`,`content_hash`,`object_id`,`stage`,
	`resume_stage`,`attempts`,`error`,`ai_category`,`ai_tags_json`,`ai_confidence`,
	`assets_created`,`retry_at`,`created_at`,`updated_at`,`claimed_at`,`claimed_by`
FROM `import_items`;
--> statement-breakpoint

DROP TABLE `import_items`;--> statement-breakpoint
ALTER TABLE `__new_import_items` RENAME TO `import_items`;--> statement-breakpoint

CREATE UNIQUE INDEX `import_items_job_hash_uq` ON `import_items` (`job_id`,`content_hash`) WHERE `content_hash` IS NOT NULL AND `stage` <> 'skipped';--> statement-breakpoint
CREATE INDEX `import_items_hash_idx` ON `import_items` (`content_hash`);--> statement-breakpoint
CREATE INDEX `import_items_stage_idx` ON `import_items` (`stage`);--> statement-breakpoint
CREATE INDEX `import_items_job_idx` ON `import_items` (`job_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `import_items_claim_idx` ON `import_items` (`claimed_at`);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 第 3 步 · 回填：三条固定停止原因 → pending_extract
--   extract() 成功写 error=NULL、命中重复写「该草稿已提炼过，跳过」，
--   都不会命中；其余拿不准的行留在 done。
-- ---------------------------------------------------------------------------
UPDATE `import_items` SET `stage` = 'pending_extract'
 WHERE `stage` = 'done' AND `assets_created` = 0
   AND (`error` = '已按设置停在待提炼（未开启自动提炼）'
     OR `error` = '待人工确认：尚未绑定大模型，未自动提炼'
     OR `error` LIKE '达到模型调用上限 %，已停止自动提炼；草稿保留在待提炼');
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 第 4 步 · 作业侧重算与状态收敛
--   extract_calls / extract_budget_base 一律 0：历史行没有提炼专用计数，
--   基线在每次「提炼这批」时取当时值，误差自洽。
-- ---------------------------------------------------------------------------
UPDATE `import_jobs` SET `pending_extract` = (SELECT count(*) FROM `import_items` i
  WHERE i.`job_id` = `import_jobs`.`id` AND i.`stage` = 'pending_extract');
--> statement-breakpoint
UPDATE `import_jobs` SET `status` = 'partial' WHERE `status` = 'done' AND `pending_extract` > 0;
