-- 发布前的内容管理结果（ADR-132）
--
-- 只给 media_copies 增加一列，不改已有列、不重建表：
--   content_management = JSON 文本，记录这次发布选了哪个合集、
--   用素材补齐了哪些字段、哪些留空、页面读回的状态。
--
-- 旧记录保持 NULL；页面把 NULL 显示为「—」，不猜当时的合集与字段。

ALTER TABLE `media_copies` ADD COLUMN `content_management` text;
