-- 选题雷达：只收条目页 URL（ADR-086 修订）
--
-- 搜索页会混进「大家都在搜」、首页、登录跳转等 UI 噪声；落库前按平台
-- 校验 URL，只保留条目页。被过滤的条数记在运行记录里，便于核对
-- 「读到 / 过滤 / 新增 / 重复」。只加一列，不重建表。

ALTER TABLE `radar_collect_runs` ADD COLUMN `filtered` INTEGER NOT NULL DEFAULT 0
  CHECK (filtered >= 0);
