-- 经营开支（ADR-066）
--
-- 只记这一期实际花出去的钱：模型调用、网盘、工具订阅。
-- 收入仍只写 revenue_entries，收入看板口径不变。

CREATE TABLE `operating_costs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_sub` text NOT NULL,
	`spent_at` text NOT NULL,
	`category` text NOT NULL,
	`label` text NOT NULL,
	`amount_fen` integer NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "operating_costs_date_check" CHECK(length(spent_at) = 10),
	CONSTRAINT "operating_costs_amount_check" CHECK(amount_fen >= 1),
	CONSTRAINT "operating_costs_category_check" CHECK(category in ('ai', 'storage', 'tool', 'other')),
	CONSTRAINT "operating_costs_label_check" CHECK(length(label) >= 1 AND length(label) <= 40),
	CONSTRAINT "operating_costs_note_check" CHECK(note IS NULL OR length(note) <= 200)
);
--> statement-breakpoint
CREATE INDEX `operating_costs_owner_date_idx` ON `operating_costs` (`owner_sub`,`spent_at`);
