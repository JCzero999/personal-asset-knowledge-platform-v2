-- 生命周期 outbox（ADR-049）
--
-- 只为「未打分外库资产 → 现有六维打分」增加可靠入队。
-- 不修改 objects 的评分列、等级阈值或实践结算。
-- 不扩展 sync_jobs 的 action：内容同步契约保持 upsert / delete。
-- 对象删除时任务级联删除，避免留下指向已删资产的队列。

CREATE TABLE `lifecycle_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`object_id` text NOT NULL,
	`action` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`available_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`object_id`) REFERENCES `objects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "lifecycle_jobs_action_check" CHECK(action in ('score')),
	CONSTRAINT "lifecycle_jobs_state_check" CHECK(state in ('pending', 'running', 'done', 'failed')),
	CONSTRAINT "lifecycle_jobs_attempts_check" CHECK(attempts >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lifecycle_jobs_active_uq` ON `lifecycle_jobs` (`object_id`,`action`) WHERE state in ('pending', 'running');
--> statement-breakpoint
CREATE INDEX `lifecycle_jobs_due_idx` ON `lifecycle_jobs` (`state`,`available_at`);
--> statement-breakpoint
CREATE INDEX `lifecycle_jobs_owner_idx` ON `lifecycle_jobs` (`owner_sub`,`state`);
