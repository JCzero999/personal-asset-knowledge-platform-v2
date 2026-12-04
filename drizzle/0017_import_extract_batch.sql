-- 导入批次进度：给条目盖「本批入队」时间戳（一键提炼进度条）
--
-- `import_jobs.extract_started_at` 只说明「本作业最近一次入队是什么时候」，
-- 没法回答「这一批具体是哪几条」：
--   * `updated_at` 会被重试、归位、租约等路径改写，按时间窗推导会把
--     上一批的条目或后来重试的条目算进本批；
--   * 只有入队时真正被放回队列的条目才算本批，额度停下后归位的条目
--     要如实留在 remaining 里。
-- 所以在条目上记入队时刻（与 `extract_started_at` 同一时刻），批次归属
-- 由它唯一确定：`stage` 决定完成 / 失败，剩余 = 本批总数 − 完成 − 失败。
--
-- 数据回填只照顾迁移瞬间正在跑批的作业（status = running）：把窗口内
-- 更新过的条目标进当前批次，近似恢复在途进度；其余历史批次没有可信基线，
-- 保持 NULL（接口返回 null），不臆造数字。

ALTER TABLE `import_items` ADD COLUMN `extract_batch_at` text;--> statement-breakpoint

CREATE INDEX `import_items_batch_idx` ON `import_items` (`job_id`,`extract_batch_at`);--> statement-breakpoint

UPDATE `import_items`
   SET `extract_batch_at` = (
     SELECT j.`extract_started_at` FROM `import_jobs` j WHERE j.`id` = `import_items`.`job_id`
   )
 WHERE EXISTS (
   SELECT 1 FROM `import_jobs` j
    WHERE j.`id` = `import_items`.`job_id`
      AND j.`status` = 'running'
      AND j.`extract_started_at` IS NOT NULL
      AND `import_items`.`updated_at` >= j.`extract_started_at`
 );
