import { and, desc, eq, gte, lte } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { AppDatabase } from "@/server/db/client";
import {
  costChannels,
  costSnapshots,
  costSyncRuns,
  type CostChannelRow,
  type CostSnapshotRow,
  type CostSyncRunRow,
} from "@/server/db/schema";

import { COST_CHANNEL_DEFINITIONS } from "./cost-channels";
import {
  computeConsumption,
  type BalancePoint,
  type ConsumptionSummary,
} from "./cost-consumption";

/**
 * 花费看板读取（ADR-105）。
 *
 * 只读新表：最新余额、今日消耗、近 7 天每日消耗、最后更新时间与渠道配置。
 * 余额没变时今日消耗是 0，不是「无数据」；充值单独计数，不冲减消耗。
 * 最后成功快照超过 30 分钟标「数据滞后」，原因取最近一次运行记录。
 */

export const COST_DASHBOARD_DAYS = 7;
/** 半分钟内算实时。 */
export const COST_REALTIME_WINDOW_MS = 30_000;
/** 超过 30 分钟没有新快照算数据滞后。 */
export const COST_STALE_WINDOW_MS = 30 * 60_000;

export type CostFreshness = "realtime" | "normal" | "stale" | "never";
export type CostRunStatus = "ok" | "failed" | "skipped" | "never";

export interface CostDayView {
  date: string;
  consumptionFen: number | null;
  rechargeFen: number;
  balanceFen: number | null;
  snapshots: number;
}

export interface CostChannelView {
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
  lastStatus: CostRunStatus;
  lastReason: string | null;
  freshness: CostFreshness;
  staleReason: string | null;
  days: CostDayView[];
}

export interface CostDashboardView {
  generatedAt: string;
  days: string[];
  channels: CostChannelView[];
}

interface ResolvedChannelConfig {
  code: string;
  name: string;
  provider: string;
  unit: string;
  enabled: boolean;
  pollIntervalMinutes: number;
  sort: number;
}

function dateKeysBack(now: Date, count: number): string[] {
  const keys: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    keys.push(localDateKey(date));
  }
  return keys;
}

/** 数据库里的渠道配置覆盖登记默认值；库里多出来的渠道也照实展示。 */
function resolveChannelConfigs(rows: CostChannelRow[]): ResolvedChannelConfig[] {
  const byCode = new Map(rows.map((row) => [row.code, row]));
  const configs: ResolvedChannelConfig[] = [];
  const seen = new Set<string>();

  COST_CHANNEL_DEFINITIONS.forEach((definition, index) => {
    const row = byCode.get(definition.code);
    seen.add(definition.code);
    configs.push({
      code: definition.code,
      name: row?.name ?? definition.name,
      provider: row?.provider ?? definition.provider,
      unit: row?.unit ?? definition.unit,
      enabled: row?.enabled ?? definition.enabledByDefault,
      pollIntervalMinutes:
        row?.pollIntervalMinutes ?? definition.pollIntervalMinutes,
      sort: index,
    });
  });

  for (const row of rows) {
    if (seen.has(row.code)) continue;
    configs.push({
      code: row.code,
      name: row.name,
      provider: row.provider,
      unit: row.unit,
      enabled: row.enabled,
      pollIntervalMinutes: row.pollIntervalMinutes,
      sort: 1000,
    });
  }

  return configs.sort((a, b) => a.sort - b.sort);
}

function latestSnapshot(
  db: AppDatabase,
  ownerSub: string,
  channelCode: string,
): CostSnapshotRow | undefined {
  return db
    .select()
    .from(costSnapshots)
    .where(
      and(
        eq(costSnapshots.ownerSub, ownerSub),
        eq(costSnapshots.channelCode, channelCode),
      ),
    )
    .orderBy(desc(costSnapshots.capturedAt), desc(costSnapshots.id))
    .limit(1)
    .get();
}

function latestRun(
  db: AppDatabase,
  ownerSub: string,
  channelCode: string,
): CostSyncRunRow | undefined {
  return db
    .select()
    .from(costSyncRuns)
    .where(
      and(
        eq(costSyncRuns.ownerSub, ownerSub),
        eq(costSyncRuns.channelCode, channelCode),
      ),
    )
    .orderBy(desc(costSyncRuns.startedAt), desc(costSyncRuns.id))
    .limit(1)
    .get();
}

function pointsOf(rows: CostSnapshotRow[]): BalancePoint[] {
  const points: BalancePoint[] = [];
  for (const row of rows) {
    if (row.balanceFen === null) continue;
    points.push({
      capturedAt: row.capturedAt,
      balanceFen: row.balanceFen,
      currency: row.currency,
    });
  }
  return points;
}

function buildDays(rows: CostSnapshotRow[], dates: string[]): CostDayView[] {
  return dates.map((date) => {
    const dayRows = rows.filter((row) => row.localDate === date);
    const points = pointsOf(dayRows);
    const summary: ConsumptionSummary = computeConsumption(points);
    const sorted = [...dayRows].sort((a, b) =>
      a.capturedAt.localeCompare(b.capturedAt),
    );
    const last = sorted[sorted.length - 1];

    return {
      date,
      consumptionFen: points.length === 0 ? null : summary.consumptionFen,
      rechargeFen: summary.rechargeFen,
      balanceFen: last?.balanceFen ?? null,
      snapshots: points.length,
    };
  });
}

export function freshnessOf(
  lastCapturedAt: string | null,
  run: Pick<CostSyncRunRow, "status" | "reason"> | null | undefined,
  now: Date,
): { state: CostFreshness; reason: string | null; ageMs: number | null } {
  if (!lastCapturedAt) {
    return {
      state: "never",
      reason: run?.reason ?? "还没有采集到余额",
      ageMs: null,
    };
  }

  const captured = new Date(lastCapturedAt).getTime();
  if (Number.isNaN(captured)) {
    return { state: "never", reason: "最后更新时间不可读", ageMs: null };
  }

  const ageMs = Math.max(0, now.getTime() - captured);
  if (ageMs <= COST_REALTIME_WINDOW_MS) {
    return { state: "realtime", reason: null, ageMs };
  }
  if (ageMs > COST_STALE_WINDOW_MS) {
    const failed = run && run.status !== "ok" && run.reason ? run.reason : null;
    return {
      state: "stale",
      reason: failed ?? `超过 ${Math.round(ageMs / 60_000)} 分钟没有新快照`,
      ageMs,
    };
  }
  return { state: "normal", reason: null, ageMs };
}

function channelView(
  db: AppDatabase,
  ownerSub: string,
  config: ResolvedChannelConfig,
  dates: string[],
  today: string,
  now: Date,
): CostChannelView {
  const from = dates[0];
  const rows = db
    .select()
    .from(costSnapshots)
    .where(
      and(
        eq(costSnapshots.ownerSub, ownerSub),
        eq(costSnapshots.channelCode, config.code),
        gte(costSnapshots.localDate, from),
        lte(costSnapshots.localDate, today),
      ),
    )
    .all();

  const latest = latestSnapshot(db, ownerSub, config.code);
  const run = latestRun(db, ownerSub, config.code);
  const days = buildDays(rows, dates);
  const todayView = days[days.length - 1];
  const sevenDay = days.reduce<number | null>(
    (sum, day) =>
      day.consumptionFen === null ? sum : (sum ?? 0) + day.consumptionFen,
    null,
  );
  const freshness = freshnessOf(latest?.capturedAt ?? null, run, now);

  return {
    code: config.code,
    name: config.name,
    provider: config.provider,
    unit: config.unit,
    enabled: config.enabled,
    pollIntervalMinutes: config.pollIntervalMinutes,
    currency: latest?.currency ?? config.unit,
    balanceFen: latest?.balanceFen ?? null,
    todayConsumptionFen: todayView?.consumptionFen ?? null,
    todayRechargeFen: todayView?.rechargeFen ?? 0,
    sevenDayConsumptionFen: sevenDay,
    lastCapturedAt: latest?.capturedAt ?? null,
    lastAttemptAt: run?.startedAt ?? null,
    lastStatus: (run?.status as CostRunStatus | undefined) ?? "never",
    lastReason: run?.reason ?? null,
    freshness: freshness.state,
    staleReason: freshness.reason,
    days,
  };
}

/** 只读：不写渠道配置、不触发采集。 */
export function costDashboard(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): CostDashboardView {
  const dates = dateKeysBack(now, COST_DASHBOARD_DAYS);
  const today = dates[dates.length - 1];
  const configs = resolveChannelConfigs(
    db.select().from(costChannels).where(eq(costChannels.ownerSub, ownerSub)).all(),
  );

  return {
    generatedAt: now.toISOString(),
    days: dates,
    channels: configs.map((config) =>
      channelView(db, ownerSub, config, dates, today, now),
    ),
  };
}
