-- 选题雷达 v1.1：按领域关键词搜索（ADR-086）
--
-- 关键词以 JSON 数组存进 radar_settings；空数组表示退回 v1 的公开首页
-- feed。这里只加一列，不重建表；已有行默认拿到五个领域词。
-- 轮换索引不建表，存在通用 settings 表的 radar:keyword_index:<platform>。

ALTER TABLE `radar_settings` ADD COLUMN `keywords` TEXT NOT NULL
  DEFAULT '["简历","求职","转行","面试","应届"]'
  CHECK (length(keywords) <= 2000);
