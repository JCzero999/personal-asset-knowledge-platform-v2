-- 内容抓取 v1（ADR-107，条目 42）
--
-- 只新建两张表，不改 objects / demand_topics / generated_packs / ai_news_items：
--   content_items       抓到的公开内容（公众号文章、B站视频 / 专栏）只作内部
--                       素材与二次创作参考；url 按规范化后的链接唯一。
--   content_fetch_runs  每次按关键词或链接抓取的来源、条数与失败原因。
--
-- 不存 Cookie、密钥、登录态或整段 HTML；raw_json 只留白名单元数据。
-- 公众号只允许用户主动粘贴的单篇读取，不自动搜索；B站搜索只读公开结果页。

CREATE TABLE `content_items` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`url` text NOT NULL,
	`url_key` text NOT NULL,
	`title` text NOT NULL,
	`title_hash` text NOT NULL,
	`author` text,
	`published_at` text,
	`summary` text NOT NULL DEFAULT '',
	`body_text` text NOT NULL DEFAULT '',
	`category` text,
	`tags` text NOT NULL DEFAULT '[]',
	`source_type` text NOT NULL,
	`status` text NOT NULL DEFAULT 'candidate',
	`raw_json` text NOT NULL DEFAULT '{}',
	`fetched_at` text NOT NULL,
	`fail_reason` text,
	`demand_topic_id` text REFERENCES `demand_topics`(`id`),
	`generated_pack_id` text REFERENCES `generated_packs`(`id`),
	`draft_object_id` text REFERENCES `objects`(`id`),
	`converted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "content_items_platform_check" CHECK(platform in ('wechat_mp', 'bilibili', 'xiaohongshu', 'douyin', 'wechat_channels')),
	CONSTRAINT "content_items_source_type_check" CHECK(source_type in ('search', 'url', 'radar')),
	CONSTRAINT "content_items_status_check" CHECK(status in ('candidate', 'draft', 'used', 'archived')),
	CONSTRAINT "content_items_url_check" CHECK(length(url) > 0 AND length(url) <= 1000),
	CONSTRAINT "content_items_url_key_check" CHECK(length(url_key) > 0 AND length(url_key) <= 1000),
	CONSTRAINT "content_items_title_check" CHECK(length(title) >= 1 AND length(title) <= 300),
	CONSTRAINT "content_items_title_hash_check" CHECK(length(title_hash) = 64),
	CONSTRAINT "content_items_author_check" CHECK(author IS NULL OR length(author) <= 100),
	CONSTRAINT "content_items_summary_check" CHECK(length(summary) <= 1000),
	CONSTRAINT "content_items_body_check" CHECK(length(body_text) <= 200000),
	CONSTRAINT "content_items_category_check" CHECK(category IS NULL OR length(category) <= 60),
	CONSTRAINT "content_items_tags_check" CHECK(length(tags) <= 1000),
	CONSTRAINT "content_items_raw_check" CHECK(length(raw_json) <= 20000),
	CONSTRAINT "content_items_fail_reason_check" CHECK(fail_reason IS NULL OR length(fail_reason) <= 300)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_items_owner_url_uq` ON `content_items` (`owner_sub`,`url_key`);
--> statement-breakpoint
CREATE INDEX `content_items_owner_platform_time_idx` ON `content_items` (`owner_sub`,`platform`,`fetched_at`);
--> statement-breakpoint
CREATE INDEX `content_items_owner_status_time_idx` ON `content_items` (`owner_sub`,`status`,`fetched_at`);
--> statement-breakpoint
CREATE INDEX `content_items_owner_title_hash_idx` ON `content_items` (`owner_sub`,`title_hash`);
--> statement-breakpoint
CREATE TABLE `content_fetch_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`mode` text NOT NULL,
	`source_type` text NOT NULL,
	`keyword` text,
	`url` text,
	`status` text NOT NULL,
	`fetched` integer NOT NULL DEFAULT 0,
	`inserted` integer NOT NULL DEFAULT 0,
	`duplicates` integer NOT NULL DEFAULT 0,
	`failed` integer NOT NULL DEFAULT 0,
	`reason` text,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	CONSTRAINT "content_fetch_runs_platform_check" CHECK(platform in ('wechat_mp', 'bilibili', 'xiaohongshu', 'douyin', 'wechat_channels')),
	CONSTRAINT "content_fetch_runs_mode_check" CHECK(mode in ('keyword', 'url')),
	CONSTRAINT "content_fetch_runs_source_check" CHECK(source_type in ('search', 'url', 'radar')),
	CONSTRAINT "content_fetch_runs_status_check" CHECK(status in ('ok', 'partial', 'skipped', 'failed')),
	CONSTRAINT "content_fetch_runs_keyword_check" CHECK(keyword IS NULL OR length(keyword) <= 60),
	CONSTRAINT "content_fetch_runs_url_check" CHECK(url IS NULL OR length(url) <= 1000),
	CONSTRAINT "content_fetch_runs_counts_check" CHECK(fetched >= 0 AND inserted >= 0 AND duplicates >= 0 AND failed >= 0),
	CONSTRAINT "content_fetch_runs_reason_check" CHECK(reason IS NULL OR length(reason) <= 300)
);
--> statement-breakpoint
CREATE INDEX `content_fetch_runs_owner_started_idx` ON `content_fetch_runs` (`owner_sub`,`started_at`);
