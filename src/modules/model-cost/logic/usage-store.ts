import { and, asc, desc, eq, gte, lte } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  modelCostDailyUsage,
  modelCostUsageSnapshots,
  type ModelCostUsageSnapshotRow,
} from "@/server/db/schema";

import {
  USAGE_PERIOD_DAYS,
  gmt8DateKey,
  gmt8StartOfDay,
  usagePeriodRange,
  type ParsedUsage,
  type UsageDayTotals,
  type UsageModelTotals,
} from "./usage-api";

/**
 * DeepSeek 用量存储与唯一出口（ADR-117）。
 *
 * 写：逐日逐模型幂等 upsert + 每次采集一条汇总快照（成功/失败都写）。
 * 读：最新一条成功快照给余额 / 累计消费 / 近 30 天汇总；最新一条运行给
 * stale 与失败原因；逐日逐模型从 `model_cost_daily_usage` 读取。
 *
 * 所有页面和接口只从这里取数。累计消费是累计口径，展示取最新值，
 * 绝不对多条快照求和。
 */

export const MODEL_COST_PROVIDER = "deepseek";
export const MODEL_COST_STALE_WINDOW_MS = 30 * 60_000;
export const MODEL_COST_REALTIME_WINDOW_MS = 30_000;

export type ModelCostState = "ok" | "stale" | "never" | "failed";
export type ModelCostFreshness = "realtime" | "normal" | "stale" | "never";
export type ModelCostLogin = "ok" | "missing" | "unknown";
export type UsageRunStatus = "ok" | "failed" | "skipped";

export interface ModelCostStatusView {
  state: ModelCostState;
  stale: boolean;
  freshness: ModelCostFreshness;
  reason: string | null;
  /** 最近一次成功采集时间；从没成功过为 null。 */
  capturedAt: string | null;
  /** 最近一次尝试时间（成功 / 失败 / 跳过都算）。 */
  lastAttemptAt: string | null;
  lastStatus: UsageRunStatus | "never";
  /** 平台登录态：采集失败原因带「登录」时为 missing。 */
  login: ModelCostLogin;
}

export interface ModelCostBalanceView {
  normalFen: number | null;
  bonusFen: number | null;
  totalFen: number | null;
}

export interface ModelCostPeriodView {
  days: number;
  startDate: string;
  endDate: string;
  costFen: number | null;
  requests: number | null;
  tokens: number | null;
}

export interface ModelCostDayView {
  date: string;
  costFen: number | null;
  requests: number | null;
  tokens: number | null;
}

export interface ModelCostCompatibilityChannel {
  code: string;
  name: string;
  provider: string;
  unit: string;
  enabled: boolean;
  pollIntervalMinutes: number;
  currency: string;
  balanceFen: number | null;
  todayConsumptionFen: number | null;
  todayRechargeFen: number;
  sevenDayConsumptionFen: number | null;
  lastCapturedAt: string | null;
  lastAttemptAt: string | null;
  lastStatus: UsageRunStatus | "never";
  lastReason: string | null;
  freshness: ModelCostFreshness;
  staleReason: string | null;
  days: {
    date: string;
    consumptionFen: number | null;
    rechargeFen: number;
    balanceFen: number | null;
    snapshots: number;
  }[];
}

export interface ModelCostSummaryView {
  generatedAt: string;
  provider: typeof MODEL_COST_PROVIDER;
  currency: string;
  timezone: "GMT+8";
  balance: ModelCostBalanceView;
  cumulativeCostFen: number | null;
  period: ModelCostPeriodView;
  today: ModelCostDayView | null;
  /** 近 30 天逐日（与用量页柱状图同口径）。 */
  daily: UsageDayTotals[];
  /** 近 30 天按模型拆分。 */
  models: UsageModelTotals[];
  status: ModelCostStatusView;
  /**
   * 兼容旧花费卫星 / `/api/admin/costs` 的形状。数字全部由本函数派生，
   * 不能在新代码里再算一遍。
   */
  days: string[];
  channels: ModelCostCompatibilityChannel[];
}

function clampReason(reason: string | null | undefined): string | null {
  const text = (reason ?? "").trim();
  return text ? text.slice(0, 300) : null;
}

/** 逐日逐模型 upsert；同一天同一模型重复采集不产生重复行。 */
export function upsertDailyUsage(
  db: AppDatabase,
  ownerSub: string,
  usage: ParsedUsage,
  now: Date = new Date(),
): number {
  const nowIso = now.toISOString();
  let rows = 0;
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    for (const day of usage.days) {
      for (const model of day.models) {
        database
          .insert(modelCostDailyUsage)
          .values({
            id: ulid(),
            ownerSub,
            provider: MODEL_COST_PROVIDER,
            usageDate: day.date,
            model: model.model,
            requests: model.requests,
            tokens: model.tokens,
            amountFen: model.amountFen,
            source: "usage_api",
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: [
              modelCostDailyUsage.ownerSub,
              modelCostDailyUsage.provider,
              modelCostDailyUsage.usageDate,
              modelCostDailyUsage.model,
            ],
            set: {
              requests: model.requests,
              tokens: model.tokens,
              amountFen: model.amountFen,
              source: "usage_api",
              updatedAt: nowIso,
            },
          })
          .run();
        rows += 1;
      }
    }
  });
  return rows;
}

export interface RecordUsageSnapshotInput {
  status: UsageRunStatus;
  reason?: string | null;
  usage?: ParsedUsage | null;
  now?: Date;
}

/** 每次采集写一条汇总快照；失败 / 跳过不写金额，只写原因。 */
export function recordUsageSnapshot(
  db: AppDatabase,
  ownerSub: string,
  input: RecordUsageSnapshotInput,
): void {
  const now = input.now ?? new Date();
  const usage = input.status === "ok" ? input.usage ?? null : null;
  db.insert(modelCostUsageSnapshots)
    .values({
      id: ulid(),
      ownerSub,
      provider: MODEL_COST_PROVIDER,
      capturedAt: now.toISOString(),
      status: input.status,
      reason: clampReason(input.reason),
      currency: usage?.summary.currency ?? "CNY",
      balanceFen: usage?.summary.balanceFen ?? null,
      bonusBalanceFen: usage?.summary.bonusBalanceFen ?? null,
      totalBalanceFen: usage?.summary.totalBalanceFen ?? null,
      cumulativeCostFen: usage?.summary.cumulativeCostFen ?? null,
      periodDays: usage?.period.days ?? USAGE_PERIOD_DAYS,
      periodStartDate: usage?.period.startDate ?? null,
      periodEndDate: usage?.period.endDate ?? null,
      periodCostFen: usage?.period.costFen ?? null,
      periodRequests: usage?.period.requests ?? null,
      periodTokens: usage?.period.tokens ?? null,
      source: "usage_api",
      createdAt: now.toISOString(),
    })
    .run();
}

function latestSnapshot(
  db: AppDatabase,
  ownerSub: string,
  status?: UsageRunStatus,
): ModelCostUsageSnapshotRow | undefined {
  const conditions = [
    eq(modelCostUsageSnapshots.ownerSub, ownerSub),
    eq(modelCostUsageSnapshots.provider, MODEL_COST_PROVIDER),
  ];
  if (status) conditions.push(eq(modelCostUsageSnapshots.status, status));
  return db
    .select()
    .from(modelCostUsageSnapshots)
    .where(and(...conditions))
    .orderBy(desc(modelCostUsageSnapshots.capturedAt), desc(modelCostUsageSnapshots.id))
    .limit(1)
    .get();
}

function dailyRows(
  db: AppDatabase,
  ownerSub: string,
  startDate: string,
  endDate: string,
) {
  return db
    .select()
    .from(modelCostDailyUsage)
    .where(
      and(
        eq(modelCostDailyUsage.ownerSub, ownerSub),
        eq(modelCostDailyUsage.provider, MODEL_COST_PROVIDER),
        gte(modelCostDailyUsage.usageDate, startDate),
        lte(modelCostDailyUsage.usageDate, endDate),
      ),
    )
    .orderBy(asc(modelCostDailyUsage.usageDate))
    .all();
}

function sumDaily(rows: { amountFen: number }[]): number {
  return rows.reduce((total, row) => total + row.amountFen, 0);
}

function resumeReason(
  latest: ModelCostUsageSnapshotRow | undefined,
  latestOk: ModelCostUsageSnapshotRow | undefined,
  now: Date,
): { state: ModelCostState; freshness: ModelCostFreshness; reason: string | null } {
  if (!latestOk) {
    return {
      state: latest?.status === "failed" ? "failed" : "never",
      freshness: "never",
      reason:
        clampReason(latest?.reason) ??
        (latest?.status === "skipped"
          ? "最近一次采集被跳过"
          : "还没有采集到用量"),
    };
  }

  const captured = Date.parse(latestOk.capturedAt);
  const ageMs = Number.isNaN(captured) ? null : Math.max(0, now.getTime() - captured);
  const failedAfterOk = latest && latest.id !== latestOk.id && latest.status !== "ok";
  if (failedAfterOk) {
    return {
      state: "stale",
      freshness: ageMs !== null && ageMs <= MODEL_COST_REALTIME_WINDOW_MS ? "realtime" : "stale",
      reason: clampReason(latest.reason) ?? "最近一次采集没有成功",
    };
  }
  if (ageMs !== null && ageMs > MODEL_COST_STALE_WINDOW_MS) {
    return {
      state: "stale",
      freshness: "stale",
      reason: `超过 ${Math.round(ageMs / 60_000)} 分钟没有新数据`,
    };
  }
  return {
    state: "ok",
    freshness:
      ageMs !== null && ageMs <= MODEL_COST_REALTIME_WINDOW_MS ? "realtime" : "normal",
    reason: null,
  };
}

function loginFromReason(
  state: ModelCostState,
  reason: string | null,
  rawReason: string | null,
): ModelCostLogin {
  const text = `${reason ?? ""} ${rawReason ?? ""}`;
  if (/登录|login|sign in|auth/i.test(text)) return "missing";
  return state === "ok" ? "ok" : "unknown";
}

/**
 * 唯一出口：花费页、`/api/admin/costs*`、运营河系卫星摘要、`data/ops/status.json`
 * 都调这个函数。纯读，不触发采集。
 */
export function modelCostSummary(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): ModelCostSummaryView {
  const latestOk = latestSnapshot(db, ownerSub, "ok");
  const latest = latestSnapshot(db, ownerSub);
  const status = resumeReason(latest, latestOk, now);

  const range = usagePeriodRange(now, USAGE_PERIOD_DAYS);
  const today = gmt8DateKey(gmt8StartOfDay(now)) ?? localDateKey(now);
  const periodStart = latestOk?.periodStartDate ?? range.startDate;
  const periodEnd = latestOk?.periodEndDate ?? range.endDate;
  const rows = latestOk ? dailyRows(db, ownerSub, periodStart, periodEnd) : [];

  const dayMap = new Map<string, UsageDayTotals>();
  for (const row of rows) {
    const day = dayMap.get(row.usageDate) ?? {
      date: row.usageDate,
      requests: 0,
      tokens: 0,
      amountFen: 0,
      models: [],
    };
    day.requests += row.requests;
    day.tokens += row.tokens;
    day.amountFen += row.amountFen;
    day.models.push({
      model: row.model,
      requests: row.requests,
      tokens: row.tokens,
      amountFen: row.amountFen,
    });
    dayMap.set(row.usageDate, day);
  }
  const daily = [...dayMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((day) => ({
      ...day,
      models: [...day.models].sort(
        (a, b) => b.requests - a.requests || a.model.localeCompare(b.model),
      ),
    }));

  const modelMap = new Map<string, UsageModelTotals>();
  for (const row of rows) {
    const model = modelMap.get(row.model) ?? {
      model: row.model,
      requests: 0,
      tokens: 0,
      amountFen: 0,
    };
    model.requests += row.requests;
    model.tokens += row.tokens;
    model.amountFen += row.amountFen;
    modelMap.set(row.model, model);
  }
  const models = [...modelMap.values()].sort(
    (a, b) => b.requests - a.requests || a.model.localeCompare(b.model),
  );

  const todayRow = daily.find((day) => day.date === today) ?? null;
  const todayView: ModelCostDayView | null = todayRow
    ? {
        date: todayRow.date,
        costFen: todayRow.amountFen,
        requests: todayRow.requests,
        tokens: todayRow.tokens,
      }
    : latestOk
      ? { date: today, costFen: 0, requests: 0, tokens: 0 }
      : null;

  const weekRange = usagePeriodRange(now, 7);
  const sevenDay = weekRange.dates.map((date) => {
    const day = daily.find((item) => item.date === date);
    return day
      ? {
          date,
          consumptionFen: day.amountFen,
          rechargeFen: 0,
          balanceFen: date === today ? (latestOk?.balanceFen ?? null) : null,
          snapshots: day.models.length,
        }
      : {
          date,
          consumptionFen: latestOk ? 0 : null,
          rechargeFen: 0,
          balanceFen: date === today ? (latestOk?.balanceFen ?? null) : null,
          snapshots: 0,
        };
  });
  const sevenDayConsumptionFen = weekRange.dates.every((date) =>
    daily.some((day) => day.date === date),
  )
    ? weekRange.dates.reduce((sum, date) => {
        const day = daily.find((item) => item.date === date);
        return sum + (day?.amountFen ?? 0);
      }, 0)
    : null;

  const compatibilityChannel: ModelCostCompatibilityChannel = {
    code: MODEL_COST_PROVIDER,
    name: "DeepSeek",
    provider: MODEL_COST_PROVIDER,
    unit: latestOk?.currency ?? "CNY",
    enabled: true,
    pollIntervalMinutes: 10,
    currency: latestOk?.currency ?? "CNY",
    balanceFen: latestOk?.balanceFen ?? null,
    todayConsumptionFen: todayView?.costFen ?? null,
    todayRechargeFen: 0,
    sevenDayConsumptionFen,
    lastCapturedAt: latestOk?.capturedAt ?? null,
    lastAttemptAt: latest?.capturedAt ?? null,
    lastStatus: (latest?.status as UsageRunStatus | undefined) ?? "never",
    lastReason: status.reason,
    freshness: status.freshness,
    staleReason: status.reason,
    days: sevenDay,
  };

  return {
    generatedAt: now.toISOString(),
    provider: MODEL_COST_PROVIDER,
    currency: latestOk?.currency ?? "CNY",
    timezone: "GMT+8",
    balance: {
      normalFen: latestOk?.balanceFen ?? null,
      bonusFen: latestOk?.bonusBalanceFen ?? null,
      totalFen: latestOk?.totalBalanceFen ?? latestOk?.balanceFen ?? null,
    },
    cumulativeCostFen: latestOk?.cumulativeCostFen ?? null,
    period: {
      days: latestOk?.periodDays ?? USAGE_PERIOD_DAYS,
      startDate: periodStart,
      endDate: periodEnd,
      costFen: latestOk?.periodCostFen ?? null,
      requests: latestOk?.periodRequests ?? null,
      tokens: latestOk?.periodTokens ?? null,
    },
    today: todayView,
    daily,
    models,
    status: {
      state: status.state,
      stale: status.state !== "ok",
      freshness: status.freshness,
      reason: status.reason,
      capturedAt: latestOk?.capturedAt ?? null,
      lastAttemptAt: latest?.capturedAt ?? null,
      lastStatus: (latest?.status as UsageRunStatus | undefined) ?? "never",
      login: loginFromReason(status.state, status.reason, latest?.reason ?? null),
    },
    days: weekRange.dates,
    channels: [compatibilityChannel],
  };
}

/** 一致性自检用：最新成功快照的原始行。 */
export function latestUsageSnapshotRow(
  db: AppDatabase,
  ownerSub: string,
): ModelCostUsageSnapshotRow | null {
  return latestSnapshot(db, ownerSub, "ok") ?? null;
}

/** 一致性自检用：逐日汇总在库里的合计。 */
export function storedDailyTotalFen(
  db: AppDatabase,
  ownerSub: string,
  startDate: string,
  endDate: string,
): number {
  return sumDaily(dailyRows(db, ownerSub, startDate, endDate));
}
