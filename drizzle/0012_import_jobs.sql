-- 批量导入、自动分类与批量提炼流水线（ADR-032）
--
-- 两件事：
--   1. `objects.source` 的 CHECK 增加 `imported`：批量导入落下的草稿要能和
--      「手写 / AI 提炼」区分开。SQLite 不能改 CHECK，按 0010 的建表-拷贝-改名
--      方式重建 objects（外键开关由 openDatabase() 在迁移事务外层处理）。
--   2. 新增 `import_jobs` / `import_items`：一次导入一个作业，一个文件一个条目，
--      条目同时是「外库作品草稿」的指针。
--
-- 与 ADR-032 数据模型的差异（追加字段，不改既有语义）：
--   * `import_items.retry_at`：指数退避的「下次可推进时间」；
--   * `import_items.resume_stage`：失败时记住失败前的阶段，重试从该阶段继续，
--     满足「重试不清空已完成阶段」。两者都是运行态列，接口不直接暴露为可写字段。
--
-- 整份迁移由 drizzle 包在单事务里，失败即整体回滚。

-- ---------------------------------------------------------------------------
-- 第 1 步 · 重建 objects（source 增加 imported）
-- ---------------------------------------------------------------------------
CREATE TABLE `__new_objects` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`title_norm` text,
	`description_norm` text,
	`library` text NOT NULL,
	`source` text NOT NULL,
	`origin` text NOT NULL,
	`category_code` text,
	`priority` text NOT NULL,
	`archived_at` text,
	`library_changed_at` text,
	`owner_sub` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`status` text,
	`source_note` text,
	`published_at` text,
	`practiced_at` text,
	`practice_metrics` text,
	`settled_asset_id` text,
	`source_type` text,
	`ai_status` text,
	`ai_score` integer,
	`ai_score_detail` text,
	`value_level` text,
	`value_scores` text,
	`value_assessed_at` text,
	`use_count` integer DEFAULT 0 NOT NULL,
	`last_used_at` text,
	`value_level_locked` integer DEFAULT 0 NOT NULL,
	`content_hash` text,
	`content_snapshot` text,
	`content_snapshot_at` text,
	`last_level_adjust_at` text,
	`origin_work_id` text,
	FOREIGN KEY (`category_code`) REFERENCES `categories`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`settled_asset_id`) REFERENCES `objects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`origin_work_id`) REFERENCES `objects`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "objects_type_check" CHECK(type in ('asset', 'work')),
	CONSTRAINT "objects_library_check" CHECK(library in ('internal', 'external')),
	CONSTRAINT "objects_priority_check" CHECK(priority in ('low', 'medium', 'high')),
	CONSTRAINT "objects_source_check" CHECK(source in ('handwritten', 'ai_extracted', 'imported')),
	CONSTRAINT "objects_origin_check" CHECK(origin in ('self', 'imported')),
	CONSTRAINT "objects_status_only_for_work" CHECK(type = 'work' OR status IS NULL),
	CONSTRAINT "objects_work_must_be_external" CHECK(type = 'asset' OR library = 'external'),
	CONSTRAINT "objects_practiced_requires_external" CHECK(status IS NULL OR status <> 'practiced' OR library = 'external'),
	CONSTRAINT "objects_status_check" CHECK(status IS NULL OR status IN ('draft', 'finished', 'published', 'practiced')),
	CONSTRAINT "objects_asset_has_no_source_note" CHECK(type = 'work' OR source_note IS NULL),
	CONSTRAINT "objects_work_requires_category" CHECK(type = 'asset' OR category_code IS NOT NULL),
	CONSTRAINT "objects_work_only_fields" CHECK(type = 'work' OR (published_at IS NULL AND practiced_at IS NULL AND practice_metrics IS NULL AND settled_asset_id IS NULL)),
	CONSTRAINT "objects_asset_only_fields" CHECK(type = 'asset' OR (source_type IS NULL AND ai_status IS NULL AND ai_score IS NULL AND ai_score_detail IS NULL AND value_level IS NULL AND value_scores IS NULL AND value_assessed_at IS NULL AND use_count = 0 AND last_used_at IS NULL AND origin_work_id IS NULL)),
	CONSTRAINT "objects_source_type_check" CHECK(source_type IS NULL OR source_type IN ('ai_extract', 'external_direct', 'practiced_work')),
	CONSTRAINT "objects_ai_status_check" CHECK(ai_status IS NULL OR ai_status IN ('unscored', 'auto_pass', 'needs_review', 'low_value', 'approved', 'rejected')),
	CONSTRAINT "objects_ai_score_check" CHECK(ai_score IS NULL OR (ai_score >= 0 AND ai_score <= 100)),
	CONSTRAINT "objects_value_level_check" CHECK(value_level IS NULL OR value_level IN ('S','A','B','C')),
	CONSTRAINT "objects_internal_asset_requires_value" CHECK(type <> 'asset' OR library <> 'internal' OR (value_level IS NOT NULL AND value_scores IS NOT NULL AND value_assessed_at IS NOT NULL)),
	CONSTRAINT "objects_use_count_check" CHECK(use_count >= 0)
);
--> statement-breakpoint

INSERT INTO `__new_objects` (
	`id`,`type`,`title`,`description`,`title_norm`,`description_norm`,`library`,`source`,`origin`,
	`category_code`,`priority`,`archived_at`,`library_changed_at`,`owner_sub`,`revision`,
	`created_at`,`updated_at`,`deleted_at`,`status`,`source_note`,
	`published_at`,`practiced_at`,`practice_metrics`,`settled_asset_id`,
	`source_type`,`ai_status`,`ai_score`,`ai_score_detail`,`value_level`,`value_scores`,
	`value_assessed_at`,`use_count`,`last_used_at`,`value_level_locked`,`content_hash`,
	`content_snapshot`,`content_snapshot_at`,`last_level_adjust_at`,`origin_work_id`
)
SELECT
	`id`,`type`,`title`,`description`,`title_norm`,`description_norm`,`library`,`source`,`origin`,
	`category_code`,`priority`,`archived_at`,`library_changed_at`,`owner_sub`,`revision`,
	`created_at`,`updated_at`,`deleted_at`,`status`,`source_note`,
	`published_at`,`practiced_at`,`practice_metrics`,`settled_asset_id`,
	`source_type`,`ai_status`,`ai_score`,`ai_score_detail`,`value_level`,`value_scores`,
	`value_assessed_at`,`use_count`,`last_used_at`,`value_level_locked`,`content_hash`,
	`content_snapshot`,`content_snapshot_at`,`last_level_adjust_at`,`origin_work_id`
FROM `objects`;
--> statement-breakpoint

DROP TABLE `objects`;--> statement-breakpoint
ALTER TABLE `__new_objects` RENAME TO `objects`;--> statement-breakpoint

CREATE INDEX `objects_category_code_idx` ON `objects` (`category_code`);--> statement-breakpoint
CREATE INDEX `objects_owner_scope_idx` ON `objects` (`owner_sub`,`deleted_at`,`archived_at`);--> statement-breakpoint
CREATE INDEX `objects_type_status_idx` ON `objects` (`type`,`status`);--> statement-breakpoint
CREATE INDEX `objects_library_idx` ON `objects` (`library`);--> statement-breakpoint
CREATE INDEX `objects_updated_at_idx` ON `objects` (`updated_at`);--> statement-breakpoint
CREATE INDEX `objects_ai_status_idx` ON `objects` (`type`,`ai_status`);--> statement-breakpoint
CREATE INDEX `objects_value_level_idx` ON `objects` (`type`,`value_level`);--> statement-breakpoint
CREATE UNIQUE INDEX `objects_origin_work_uq` ON `objects` (`origin_work_id`) WHERE `origin_work_id` IS NOT NULL AND `source_type` = 'practiced_work';--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 第 2 步 · import_jobs：一次导入 = 一个作业
-- ---------------------------------------------------------------------------
CREATE TABLE `import_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`auto_extract` integer DEFAULT 1 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`done` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT 0 NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`model_calls` integer DEFAULT 0 NOT NULL,
	`summary_json` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "import_jobs_status_check" CHECK(status in ('queued', 'running', 'paused', 'done', 'failed', 'cancelled')),
	CONSTRAINT "import_jobs_counts_check" CHECK(total >= 0 AND done >= 0 AND failed >= 0 AND skipped >= 0 AND model_calls >= 0)
);
--> statement-breakpoint

CREATE INDEX `import_jobs_owner_idx` ON `import_jobs` (`owner_sub`,`created_at`);--> statement-breakpoint
CREATE INDEX `import_jobs_status_idx` ON `import_jobs` (`status`);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 第 3 步 · import_items：一个文件 = 一个条目 = 一个外库作品草稿
-- ---------------------------------------------------------------------------
CREATE TABLE `import_items` (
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
	FOREIGN KEY (`job_id`) REFERENCES `import_jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`object_id`) REFERENCES `objects`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "import_items_stage_check" CHECK(stage in ('uploaded', 'parsing', 'converting', 'classifying', 'ready', 'extracting', 'done', 'failed', 'skipped')),
	CONSTRAINT "import_items_resume_stage_check" CHECK(resume_stage IS NULL OR resume_stage in ('uploaded', 'parsing', 'converting', 'classifying', 'ready', 'extracting')),
	CONSTRAINT "import_items_attempts_check" CHECK(attempts >= 0),
	CONSTRAINT "import_items_assets_check" CHECK(assets_created >= 0),
	CONSTRAINT "import_items_confidence_check" CHECK(ai_confidence IS NULL OR (ai_confidence >= 0 AND ai_confidence <= 1))
);
--> statement-breakpoint

-- 同一作业内同一内容最多一条「真正处理」的条目；跨作业去重由服务层查 content_refs 完成。
-- 跳过的重复条目要留痕（一条 failed/skipped 记录），因此排除 stage='skipped' 的行。
CREATE UNIQUE INDEX `import_items_job_hash_uq` ON `import_items` (`job_id`,`content_hash`) WHERE `content_hash` IS NOT NULL AND `stage` <> 'skipped';--> statement-breakpoint
CREATE INDEX `import_items_hash_idx` ON `import_items` (`content_hash`);--> statement-breakpoint
CREATE INDEX `import_items_stage_idx` ON `import_items` (`stage`);--> statement-breakpoint
CREATE INDEX `import_items_job_idx` ON `import_items` (`job_id`,`created_at`);
