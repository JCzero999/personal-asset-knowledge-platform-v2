-- 线索按规则自动转待审核需求（ADR-080）
--
-- 默认关闭；打开后新线索满足长度与内容规则时，同步生成一条
-- pending 需求主题。只做 pending，不自动审核通过；7 天内同指纹
-- 去重、每天最多 3 条，超出与重复写 media_lead_demand_runs。
--
-- demand_topics 的 channel 增加 'lead'，用于标记来源并回指 lead id。
-- SQLite 不能直接改 CHECK，按既有做法重建表；迁移期外键已关闭
-- （src/server/db/client.ts），结束后仍会跑 foreign_key_check。

ALTER TABLE `media_settings` ADD COLUMN `lead_auto_demand` INTEGER NOT NULL DEFAULT 0
  CHECK (lead_auto_demand IN (0, 1));
--> statement-breakpoint
CREATE TABLE `media_lead_demand_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`lead_id` text NOT NULL,
	`demand_topic_id` text,
	`fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`run_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`lead_id`) REFERENCES `media_leads`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`demand_topic_id`) REFERENCES `demand_topics`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "media_lead_demand_runs_status_check" CHECK(status in ('created', 'skipped')),
	CONSTRAINT "media_lead_demand_runs_fingerprint_check" CHECK(length(fingerprint) >= 1 AND length(fingerprint) <= 200),
	CONSTRAINT "media_lead_demand_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `media_lead_demand_runs_owner_run_idx` ON `media_lead_demand_runs` (`owner_sub`,`run_at`);
--> statement-breakpoint
CREATE INDEX `media_lead_demand_runs_owner_fingerprint_idx` ON `media_lead_demand_runs` (`owner_sub`,`fingerprint`,`run_at`);
--> statement-breakpoint
CREATE TABLE `demand_topics_new` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_text` text NOT NULL,
	`channel` text NOT NULL,
	`source_url` text,
	`source_topic_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`collected_at` text NOT NULL,
	`reviewed_at` text,
	`reviewed_by` text,
	`review_note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "demand_topics_channel_check" CHECK(channel in ('manual', 'douyin', 'x', 'lead')),
	CONSTRAINT "demand_topics_status_check" CHECK(status in ('pending', 'approved', 'rejected')),
	CONSTRAINT "demand_topics_text_check" CHECK(length(topic_text) >= 2 AND length(topic_text) <= 200),
	CONSTRAINT "demand_topics_source_url_check" CHECK(source_url IS NULL OR (length(source_url) > 0 AND length(source_url) <= 500)),
	CONSTRAINT "demand_topics_source_id_check" CHECK(source_topic_id IS NULL OR (length(source_topic_id) > 0 AND length(source_topic_id) <= 200)),
	CONSTRAINT "demand_topics_note_check" CHECK(review_note IS NULL OR length(review_note) <= 200)
);
--> statement-breakpoint
INSERT INTO `demand_topics_new` (
	`id`, `topic_text`, `channel`, `source_url`, `source_topic_id`, `status`,
	`collected_at`, `reviewed_at`, `reviewed_by`, `review_note`, `created_at`, `updated_at`
)
SELECT
	`id`, `topic_text`, `channel`, `source_url`, `source_topic_id`, `status`,
	`collected_at`, `reviewed_at`, `reviewed_by`, `review_note`, `created_at`, `updated_at`
FROM `demand_topics`;
--> statement-breakpoint
DROP TABLE `demand_topics`;
--> statement-breakpoint
ALTER TABLE `demand_topics_new` RENAME TO `demand_topics`;
--> statement-breakpoint
CREATE UNIQUE INDEX `demand_topics_source_uq` ON `demand_topics` (`channel`,`source_topic_id`) WHERE source_topic_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `demand_topics_status_idx` ON `demand_topics` (`status`,`collected_at`);
