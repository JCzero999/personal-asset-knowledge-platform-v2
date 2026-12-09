-- 运营登录状态快照（ADR-109，条目 50）
--
-- 只新建一张只增不删的快照表，不改 media_* / objects / 任何已有表：
--   login_status_snapshots  每次检测（运营循环每日一次、页面「立即刷新」、
--                           发布前预检）一个平台写一行，保留历史。
--
-- 只存状态、原因与来源，不存 Cookie、密码、token、二维码或页面内容。

CREATE TABLE `login_status_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`platform` text NOT NULL,
	`checked_at` text NOT NULL,
	`status` text NOT NULL,
	`detail` text,
	`source` text NOT NULL,
	CONSTRAINT "login_status_snapshots_platform_check" CHECK(platform in ('douyin', 'xiaohongshu', 'wechat_channels', 'wechat_mp', 'xianyu', 'ragflow', 'lightrag')),
	CONSTRAINT "login_status_snapshots_status_check" CHECK(status in ('ok', 'missing', 'unknown')),
	CONSTRAINT "login_status_snapshots_source_check" CHECK(source in ('ops-loop', 'manual', 'pre-publish')),
	CONSTRAINT "login_status_snapshots_detail_check" CHECK(detail IS NULL OR length(detail) <= 300)
);
--> statement-breakpoint
CREATE INDEX `login_status_snapshots_owner_platform_time_idx` ON `login_status_snapshots` (`owner_sub`,`platform`,`checked_at`);
--> statement-breakpoint
CREATE INDEX `login_status_snapshots_owner_time_idx` ON `login_status_snapshots` (`owner_sub`,`checked_at`);
