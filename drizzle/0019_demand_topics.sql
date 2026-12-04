-- 需求主题（ADR-054）
--
-- 只存题目和来源说明。不存评论者身份，不关联 objects，不改评分。

CREATE TABLE `demand_topics` (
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
	CONSTRAINT "demand_topics_channel_check" CHECK(channel in ('manual', 'douyin', 'x')),
	CONSTRAINT "demand_topics_status_check" CHECK(status in ('pending', 'approved', 'rejected')),
	CONSTRAINT "demand_topics_text_check" CHECK(length(topic_text) >= 2 AND length(topic_text) <= 200),
	CONSTRAINT "demand_topics_source_url_check" CHECK(source_url IS NULL OR (length(source_url) > 0 AND length(source_url) <= 500)),
	CONSTRAINT "demand_topics_source_id_check" CHECK(source_topic_id IS NULL OR (length(source_topic_id) > 0 AND length(source_topic_id) <= 200)),
	CONSTRAINT "demand_topics_note_check" CHECK(review_note IS NULL OR length(review_note) <= 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `demand_topics_source_uq` ON `demand_topics` (`channel`,`source_topic_id`) WHERE source_topic_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `demand_topics_status_idx` ON `demand_topics` (`status`,`collected_at`);
