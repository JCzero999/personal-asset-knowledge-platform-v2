ALTER TABLE media_copies ADD COLUMN images TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE media_copies ADD COLUMN collection_id TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS media_collections (
  id TEXT PRIMARY KEY NOT NULL,
  owner_sub TEXT NOT NULL,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  platform_collection_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CONSTRAINT media_collections_platform_check
    CHECK (platform IN ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels')),
  CONSTRAINT media_collections_name_check
    CHECK (length(name) >= 1 AND length(name) <= 20)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS media_collections_owner_platform_name_idx
  ON media_collections (owner_sub, platform, name);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS media_copies_collection_idx
  ON media_copies (collection_id);
