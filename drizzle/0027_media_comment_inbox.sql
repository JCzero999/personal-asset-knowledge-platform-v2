-- 评论收件箱 v1（ADR-073）
--
-- 只读评论采集默认关闭；打开后由本机桥接用使用者自己的登录态读取
-- 「自己已发布作品」下的可见评论，只取文字，不存评论者身份或 Cookie。
-- 桥接 / 登录不可用时记 skipped，失败记 failed，不抛 500。

ALTER TABLE media_settings ADD COLUMN comments_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (comments_enabled IN (0, 1));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS media_comment_syncs (
  id TEXT PRIMARY KEY NOT NULL,
  owner_sub TEXT NOT NULL,
  platform TEXT NOT NULL,
  status TEXT NOT NULL,
  works_scanned INTEGER NOT NULL DEFAULT 0,
  comments_found INTEGER NOT NULL DEFAULT 0,
  leads_created INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  CONSTRAINT media_comment_syncs_platform_check
    CHECK (platform IN ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels')),
  CONSTRAINT media_comment_syncs_status_check
    CHECK (status IN ('ok', 'skipped', 'failed')),
  CONSTRAINT media_comment_syncs_counts_check
    CHECK (works_scanned >= 0 AND comments_found >= 0 AND leads_created >= 0 AND duplicates >= 0),
  CONSTRAINT media_comment_syncs_message_check
    CHECK (message IS NULL OR length(message) <= 300)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS media_comment_syncs_owner_started_idx
  ON media_comment_syncs (owner_sub, started_at);
