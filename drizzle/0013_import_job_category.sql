-- 批量导入的「指定大类」（ADR-036）
--
-- 一个作业可以固定大类：草稿一律落在该分类，AI 只判断小类（标签）。
-- NULL 表示沿用 ADR-032 的自动分类。列可空，历史作业不受影响。

ALTER TABLE `import_jobs` ADD COLUMN `category_code` text REFERENCES `categories`(`code`);
