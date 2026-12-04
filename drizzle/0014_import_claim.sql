-- 批量导入的推进租约（ADR-036）
--
-- 多实例 / 多进程推进同一条链路时，靠 `claimed_at` 的一次性 CAS 认领条目：
-- 认领者拿到租约（默认 10 分钟）后才跑该阶段，租约到期自动放回可推进队列。
-- 历史条目两列为 NULL，行为与 ADR-032 完全一致。

ALTER TABLE `import_items` ADD COLUMN `claimed_at` text;
--> statement-breakpoint
ALTER TABLE `import_items` ADD COLUMN `claimed_by` text;
--> statement-breakpoint
CREATE INDEX `import_items_claim_idx` ON `import_items` (`claimed_at`);
