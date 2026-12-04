-- 0016 · 重算导入作业的四个计数（修正 0015 只重算 pending_extract 的遗漏）
--
-- 0015 把三条固定停止文案的条目从 done 改成 pending_extract，但作业行上缓存的
-- done 留在旧值，导致同一个条目既算「完成」又算「未提炼」（界面出现
-- 「已收尾 2 / 1 份」这类自相矛盾的读数）。这里按条目重算全部计数：
-- 计数是派生值，永远以 import_items.stage 为准（ADR-040 决策 2）。
-- 只改计数，不动 stage / status / error；新装库会紧接着执行本迁移，结果一致。
UPDATE `import_jobs` SET
  `total` = (SELECT count(*) FROM `import_items` i WHERE i.`job_id` = `import_jobs`.`id`),
  `done` = (SELECT count(*) FROM `import_items` i
    WHERE i.`job_id` = `import_jobs`.`id` AND i.`stage` = 'done'),
  `failed` = (SELECT count(*) FROM `import_items` i
    WHERE i.`job_id` = `import_jobs`.`id` AND i.`stage` = 'failed'),
  `skipped` = (SELECT count(*) FROM `import_items` i
    WHERE i.`job_id` = `import_jobs`.`id` AND i.`stage` = 'skipped'),
  `pending_extract` = (SELECT count(*) FROM `import_items` i
    WHERE i.`job_id` = `import_jobs`.`id` AND i.`stage` = 'pending_extract');
