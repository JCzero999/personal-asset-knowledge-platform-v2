-- 发布记录的内容发散度（ADR-119，条目 60）
--
-- 只给 media_copies 增加一列，不改已有列、不重建表：
--   divergence = 'faithful' | 'polish' | 'creative'
--
-- 旧记录与没有显式选择发散度的生成路径保持 NULL，不猜成任何一档；
-- 「选资产发布」会显式写入实际使用的档位，重发时沿用同一条记录的档位。

ALTER TABLE `media_copies` ADD COLUMN `divergence` text
  CHECK (`divergence` IS NULL OR `divergence` in ('faithful', 'polish', 'creative'));
