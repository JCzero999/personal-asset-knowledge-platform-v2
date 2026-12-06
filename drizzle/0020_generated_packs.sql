-- 生成的知识包（ADR-055）
--
-- 与 objects 完全隔离。只存模型根据已通过需求主题写出的草稿，
-- 不参与现有评分，不写进内库；generated 恒为 1，作为「生成内容」标记。

CREATE TABLE `generated_packs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`demand_topic_id` text NOT NULL,
	`topic_text` text NOT NULL,
	`source_url` text,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`body_markdown` text NOT NULL,
	`evidence` text NOT NULL,
	`model` text NOT NULL,
	`generated` integer DEFAULT 1 NOT NULL,
	`generated_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`demand_topic_id`) REFERENCES `demand_topics`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "generated_packs_generated_check" CHECK(generated = 1),
	CONSTRAINT "generated_packs_topic_text_check" CHECK(length(topic_text) >= 2 AND length(topic_text) <= 200),
	CONSTRAINT "generated_packs_title_check" CHECK(length(title) >= 1 AND length(title) <= 60),
	CONSTRAINT "generated_packs_summary_check" CHECK(length(summary) >= 1 AND length(summary) <= 300),
	CONSTRAINT "generated_packs_body_check" CHECK(length(body_markdown) > 0),
	CONSTRAINT "generated_packs_model_check" CHECK(length(model) > 0)
);
--> statement-breakpoint
CREATE INDEX `generated_packs_owner_time_idx` ON `generated_packs` (`owner_sub`,`generated_at`);
--> statement-breakpoint
CREATE INDEX `generated_packs_topic_idx` ON `generated_packs` (`demand_topic_id`,`generated_at`);
