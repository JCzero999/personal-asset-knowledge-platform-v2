import { and, eq, sql } from "drizzle-orm";

import type { AppDatabase } from "../db/client";
import { settings } from "../db/schema";
import { USAGE_REVIEW_LAST_RUN_KEY } from "./usage-review-schedule";

/**
 * 每日复核的「上次运行日期」存取（v2.1 §2）。
 *
 * 复用 `settings` 表：这一行不是密钥，值就是本地日期 `YYYY-MM-DD`，
 * 因此**故意不加密**——它要能被任何进程直接读来判定去重，
 * 也不能因为 `SETTINGS_ENC_KEY` 轮换就丢掉「今天跑过了」这件事。
 * 键名带 `usage_review:` 前缀，与 `llm` 这类配置项互不干扰。
 */

/** 读取上次运行日期；没有记录返回 null，让调度按「从未跑过」处理。 */
export function readUsageReviewLastRun(db: AppDatabase): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, USAGE_REVIEW_LAST_RUN_KEY))
    .get();

  return row?.value ?? null;
}

export interface ClaimUsageReviewInput {
  /** 本地日期 `YYYY-MM-DD`。 */
  today: string;
  nowIso: string;
  actorSub: string;
}

/**
 * 原子抢占「今天这一次」。
 *
 * 单条 UPSERT：只有旧值不等于 `today` 时才写入，`changes` 就是抢到的凭据。
 * 多进程同时判定为「该跑」时，只有一个进程拿到 `true`，其余进程的写入
 * 被 WHERE 挡掉（`changes = 0`），不会重复复核。
 */
export function claimUsageReviewRun(db: AppDatabase, input: ClaimUsageReviewInput): boolean {
  const values = {
    key: USAGE_REVIEW_LAST_RUN_KEY,
    valueEncrypted: input.today,
    updatedAt: input.nowIso,
    updatedBy: input.actorSub,
  };

  const result = db
    .insert(settings)
    .values(values)
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: values.valueEncrypted,
        updatedAt: values.updatedAt,
        updatedBy: values.updatedBy,
      },
      where: sql`${settings.valueEncrypted} <> ${input.today}`,
    })
    .run();

  return result.changes > 0;
}

/**
 * 复核失败时把标记复原到运行前的值，让下一轮轮询还能重试。
 *
 * 只在自己写进去的 `today` 还在时才复原：别的进程若已经改写过，
 * 说明它接手了，这里不再插手。
 */
export function releaseUsageReviewClaim(
  db: AppDatabase,
  input: ClaimUsageReviewInput & { previous: string | null },
): boolean {
  const guard = and(
    eq(settings.key, USAGE_REVIEW_LAST_RUN_KEY),
    eq(settings.valueEncrypted, input.today),
  );

  if (input.previous !== null) {
    const result = db
      .update(settings)
      .set({
        valueEncrypted: input.previous,
        updatedAt: input.nowIso,
        updatedBy: input.actorSub,
      })
      .where(guard)
      .run();

    return result.changes > 0;
  }

  const result = db.delete(settings).where(guard).run();

  return result.changes > 0;
}
