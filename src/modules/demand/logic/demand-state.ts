import { and, eq, sql } from "drizzle-orm";

import type { DemandCollectReport } from "@/lib/demand-topic";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";

import {
  DEMAND_COLLECT_LAST_REPORT_KEY,
  DEMAND_COLLECT_LAST_RUN_KEY,
} from "./demand-schedule";

/**
 * 上次采集日期与最近一次结果。
 *
 * 跟使用度复核一样，故意明文存在 settings 里：这不是密钥，
 * 轮换 SETTINGS_ENC_KEY 不能把「今天跑过了」弄丢。
 * 结果里只有渠道状态和条数，没有题目原文，也没有令牌。
 */

export function readDemandCollectLastRun(db: AppDatabase): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, DEMAND_COLLECT_LAST_RUN_KEY))
    .get();

  return row?.value ?? null;
}

export function readDemandCollectReport(db: AppDatabase): DemandCollectReport | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, DEMAND_COLLECT_LAST_REPORT_KEY))
    .get();

  if (!row?.value) return null;

  try {
    const parsed = JSON.parse(row.value) as DemandCollectReport;
    if (!parsed || !Array.isArray(parsed.channels)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface ClaimDemandInput {
  today: string;
  nowIso: string;
  actorSub: string;
}

export function claimDemandCollectRun(db: AppDatabase, input: ClaimDemandInput): boolean {
  const values = {
    key: DEMAND_COLLECT_LAST_RUN_KEY,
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

export function releaseDemandCollectClaim(
  db: AppDatabase,
  input: ClaimDemandInput & { previous: string | null },
): boolean {
  const guard = and(
    eq(settings.key, DEMAND_COLLECT_LAST_RUN_KEY),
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

  return db.delete(settings).where(guard).run().changes > 0;
}

export function writeDemandCollectReport(
  db: AppDatabase,
  report: DemandCollectReport,
  actorSub: string,
): void {
  const values = {
    key: DEMAND_COLLECT_LAST_REPORT_KEY,
    valueEncrypted: JSON.stringify(report),
    updatedAt: report.at,
    updatedBy: actorSub,
  };

  db.insert(settings)
    .values(values)
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: values.valueEncrypted,
        updatedAt: values.updatedAt,
        updatedBy: values.updatedBy,
      },
    })
    .run();
}
