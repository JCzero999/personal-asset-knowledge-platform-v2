import { and, asc, desc, eq, gte, isNotNull, lte, sql } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  modelCostSnapshots,
  modelCostSyncRuns,
  type ModelCostSnapshotRow,
  type ModelCostSyncRunRow,
} from "@/server/db/schema";

import { readModelCostSettings, type ModelCostSettingsView } from "./settings";

/**
 * 模型费用存储（ADR-093）。
 *
 * 每个本地日期一行；同日重复采集用 upsert 合并：
 * - 新值为 null 时保留旧值（余额不会被只含用量的第二轮擦掉）；
 * - 两个来源合并成 `api+page`；
 * - 有余额或用量的行标记 ok / partial，都没有才 skipped。
 *
 * 这里只读写 `model_cost_*` 三张表，不碰收入与经营开支表。
 */

export type ModelCostSource = "api" | "page" | "api+page";
export type ModelCostStatus = "ok" | "partial" | "skipped" | "failed";
export type ModelCostRunStatus = "ok" | "partial" | "skipped" | "failed";
export type ModelCostSourceStatus = "ok" | "skipped" | "failed" | "unavailable";

export interface UpsertSnapshotInput {
  snapshotDate: string;
  currency?: string;
  balanceFen?: number | null;
  dailyCostFen?: number | null;
  dailyInputTokens?: number | null;
  dailyOutputTokens?: number | null;
  dailyTotalTokens?: number | null;
  source: ModelCostSource;
  rawSummary?: string | null;
}

export interface ModelCostSnapshotView {
  id: string;
  snapshotDate: string;
  currency: string;
  balanceFen: number | null;
  dailyCostFen: number | null;
  dailyInputTokens: number | null;
  dailyOutputTokens: number | null;
  dailyTotalTokens: number | null;
  source: ModelCostSource;
  status: ModelCostStatus;
  updatedAt: string;
}

export interface ModelCostRunView {
  id: string;
  snapshotDate: string;
  status: ModelCostRunStatus;
  balanceStatus: ModelCostSourceStatus;
  usageStatus: ModelCostSourceStatus;
  reason: string | null;
  balanceFen: number | null;
  dailyCostFen: number | null;
  dailyTotalTokens: number | null;
  startedAt: string;
  finishedAt: string;
}

export interface ModelCostOverview {
  settings: ModelCostSettingsView;
  latestBalance: ModelCostSnapshotView | null;
  recentDays: ModelCostSnapshotView[];
  monthCostFen: number;
  monthDays: number;
  latestRun: ModelCostRunView | null;
  lastSnapshot: ModelCostSnapshotView | null;
}

function toSnapshotView(row: ModelCostSnapshotRow): ModelCostSnapshotView {
  return {
    id: row.id,
    snapshotDate: row.snapshotDate,
    currency: row.currency,
    balanceFen: row.balanceFen,
    dailyCostFen: row.dailyCostFen,
    dailyInputTokens: row.dailyInputTokens,
    dailyOutputTokens: row.dailyOutputTokens,
    dailyTotalTokens: row.dailyTotalTokens,
    source: row.source as ModelCostSource,
    status: row.status as ModelCostStatus,
    updatedAt: row.updatedAt,
  };
}

function toRunView(row: ModelCostSyncRunRow): ModelCostRunView {
  return {
    id: row.id,
    snapshotDate: row.snapshotDate,
    status: row.status as ModelCostRunStatus,
    balanceStatus: row.balanceStatus as ModelCostSourceStatus,
    usageStatus: row.usageStatus as ModelCostSourceStatus,
    reason: row.reason,
    balanceFen: row.balanceFen,
    dailyCostFen: row.dailyCostFen,
    dailyTotalTokens: row.dailyTotalTokens,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function statusFor(input: {
  balanceFen?: number | null;
  dailyCostFen?: number | null;
}): ModelCostStatus {
  const hasBalance = input.balanceFen !== null && input.balanceFen !== undefined;
  const hasUsage = input.dailyCostFen !== null && input.dailyCostFen !== undefined;
  // 有逐日费用就说明这一天的用量是完整的；余额只是当天可选的附加信息。
  if (hasUsage) return "ok";
  if (hasBalance) return "partial";
  return "skipped";
}

/** 同日 upsert：一行一天，重复跑不会产生重复快照。 */
export function upsertModelCostSnapshot(
  db: AppDatabase,
  ownerSub: string,
  input: UpsertSnapshotInput,
  now: Date = new Date(),
): void {
  const nowIso = now.toISOString();
  const status = statusFor(input);

  db.insert(modelCostSnapshots)
    .values({
      id: ulid(),
      ownerSub,
      provider: "deepseek",
      snapshotDate: input.snapshotDate,
      currency: input.currency ?? "CNY",
      balanceFen: input.balanceFen ?? null,
      dailyCostFen: input.dailyCostFen ?? null,
      dailyInputTokens: input.dailyInputTokens ?? null,
      dailyOutputTokens: input.dailyOutputTokens ?? null,
      dailyTotalTokens: input.dailyTotalTokens ?? null,
      source: input.source,
      status,
      rawSummary: input.rawSummary ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: [
        modelCostSnapshots.ownerSub,
        modelCostSnapshots.provider,
        modelCostSnapshots.snapshotDate,
      ],
      set: {
        currency: sql`excluded.currency`,
        balanceFen: sql`coalesce(excluded.balance_fen, model_cost_snapshots.balance_fen)`,
        dailyCostFen: sql`coalesce(excluded.daily_cost_fen, model_cost_snapshots.daily_cost_fen)`,
        dailyInputTokens: sql`coalesce(excluded.daily_input_tokens, model_cost_snapshots.daily_input_tokens)`,
        dailyOutputTokens: sql`coalesce(excluded.daily_output_tokens, model_cost_snapshots.daily_output_tokens)`,
        dailyTotalTokens: sql`coalesce(excluded.daily_total_tokens, model_cost_snapshots.daily_total_tokens)`,
        source: sql`case when model_cost_snapshots.source = excluded.source then excluded.source else 'api+page' end`,
        status: sql`case
          when coalesce(excluded.daily_cost_fen, model_cost_snapshots.daily_cost_fen) is not null then 'ok'
          when coalesce(excluded.balance_fen, model_cost_snapshots.balance_fen) is not null then 'partial'
          else 'skipped'
        end`,
        rawSummary: sql`coalesce(excluded.raw_summary, model_cost_snapshots.raw_summary)`,
        updatedAt: sql`excluded.updated_at`,
      },
    })
    .run();
}

export interface RecordRunInput {
  snapshotDate: string;
  status: ModelCostRunStatus;
  balanceStatus: ModelCostSourceStatus;
  usageStatus: ModelCostSourceStatus;
  reason: string | null;
  balanceFen: number | null;
  dailyCostFen: number | null;
  dailyTotalTokens: number | null;
  startedAt: string;
  finishedAt: string;
}

export function recordModelCostRun(
  db: AppDatabase,
  ownerSub: string,
  input: RecordRunInput,
): void {
  db.insert(modelCostSyncRuns)
    .values({
      id: ulid(),
      ownerSub,
      provider: "deepseek",
      snapshotDate: input.snapshotDate,
      status: input.status,
      balanceStatus: input.balanceStatus,
      usageStatus: input.usageStatus,
      reason: input.reason,
      balanceFen: input.balanceFen,
      dailyCostFen: input.dailyCostFen,
      dailyTotalTokens: input.dailyTotalTokens,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();
}

function startOfMonth(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

function endOfMonth(now: Date): string {
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

function daysAgoKey(now: Date, days: number): string {
  const copy = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  copy.setDate(copy.getDate() - days);
  return localDateKey(copy);
}

export function modelCostOverview(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): ModelCostOverview {
  const settings = readModelCostSettings(db, ownerSub);

  const latestBalanceRow = db
    .select()
    .from(modelCostSnapshots)
    .where(
      and(
        eq(modelCostSnapshots.ownerSub, ownerSub),
        eq(modelCostSnapshots.provider, "deepseek"),
        isNotNull(modelCostSnapshots.balanceFen),
      ),
    )
    .orderBy(desc(modelCostSnapshots.updatedAt))
    .limit(1)
    .get();

  const lastSnapshotRow = db
    .select()
    .from(modelCostSnapshots)
    .where(
      and(
        eq(modelCostSnapshots.ownerSub, ownerSub),
        eq(modelCostSnapshots.provider, "deepseek"),
      ),
    )
    .orderBy(desc(modelCostSnapshots.updatedAt))
    .limit(1)
    .get();

  const recentRows = db
    .select()
    .from(modelCostSnapshots)
    .where(
      and(
        eq(modelCostSnapshots.ownerSub, ownerSub),
        eq(modelCostSnapshots.provider, "deepseek"),
        gte(modelCostSnapshots.snapshotDate, daysAgoKey(now, 6)),
        lte(modelCostSnapshots.snapshotDate, localDateKey(now)),
      ),
    )
    .orderBy(asc(modelCostSnapshots.snapshotDate))
    .all();

  const monthRows = db
    .select()
    .from(modelCostSnapshots)
    .where(
      and(
        eq(modelCostSnapshots.ownerSub, ownerSub),
        eq(modelCostSnapshots.provider, "deepseek"),
        gte(modelCostSnapshots.snapshotDate, startOfMonth(now)),
        lte(modelCostSnapshots.snapshotDate, endOfMonth(now)),
      ),
    )
    .all();

  const monthCostFen = monthRows.reduce(
    (sum, row) => sum + (row.dailyCostFen ?? 0),
    0,
  );
  const monthDays = monthRows.filter((row) => row.dailyCostFen !== null).length;

  const latestRunRow = db
    .select()
    .from(modelCostSyncRuns)
    .where(eq(modelCostSyncRuns.ownerSub, ownerSub))
    .orderBy(desc(modelCostSyncRuns.startedAt), desc(modelCostSyncRuns.id))
    .limit(1)
    .get();

  return {
    settings,
    latestBalance: latestBalanceRow ? toSnapshotView(latestBalanceRow) : null,
    recentDays: recentRows.map(toSnapshotView),
    monthCostFen,
    monthDays,
    latestRun: latestRunRow ? toRunView(latestRunRow) : null,
    lastSnapshot: lastSnapshotRow ? toSnapshotView(lastSnapshotRow) : null,
  };
}
