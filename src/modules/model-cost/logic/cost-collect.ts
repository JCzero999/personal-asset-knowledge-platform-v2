import { and, desc, eq } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  costChannels,
  costSnapshots,
  costSyncRuns,
  type CostChannelRow,
} from "@/server/db/schema";

import {
  COST_CHANNEL_DEFINITIONS,
  type CostChannelAttempt,
  type CostChannelAttemptStatus,
} from "./cost-channels";

/**
 * 花费高频采集（ADR-105）。
 *
 * 只挂在运营循环的每个 tick（10 分钟）：按渠道配置的轮询间隔，到点就调一次
 * 余额接口。成功写一条带时间戳的快照（同一天保留多条）；失败 / 跳过只写
 * 运行记录，不写假数、不自动重试、失败不影响发布等既有动作。
 *
 * 不打开浏览器、不读用量页：这里只做余额。逐日用量仍由 ADR-093 的每日
 * 采集负责，两者互不覆盖。
 */

/** 轮询容差：运营循环 10 分钟一轮，避免因几秒误差漏掉一整轮。 */
const DUE_TOLERANCE_MS = 90_000;

export interface CostCollectOptions {
  now?: Date;
  /** 测试 / 手动覆盖；不传时从大模型设置解析。 */
  apiKey?: string;
  fetchImpl?: typeof fetch;
  balanceTimeoutMs?: number;
  /** 忽略轮询间隔，立即采集一次（手动 / 验收用）。 */
  force?: boolean;
}

export interface CostCollectResult {
  code: string;
  name: string;
  status: CostChannelAttemptStatus;
  reason: string | null;
  balanceFen: number | null;
  consumptionFen: number | null;
  rechargeFen: number | null;
  capturedAt: string | null;
}

export interface CostCollectSkipped {
  code: string;
  reason: string;
}

export interface CostCollectTickOutcome {
  startedAt: string;
  finishedAt: string;
  results: CostCollectResult[];
  skipped: CostCollectSkipped[];
}

function safeReason(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  return message.replace(/Bearer\s+\S+/gi, "Bearer ***").slice(0, 300);
}

/** 确保每个登记过的渠道在库里有一行配置；已有配置不覆盖。 */
export function ensureCostChannels(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): CostChannelRow[] {
  const existing = db
    .select()
    .from(costChannels)
    .where(eq(costChannels.ownerSub, ownerSub))
    .all();
  const known = new Set(existing.map((row) => row.code));
  const nowIso = now.toISOString();

  for (const definition of COST_CHANNEL_DEFINITIONS) {
    if (known.has(definition.code)) continue;
    db.insert(costChannels)
      .values({
        id: ulid(),
        ownerSub,
        code: definition.code,
        name: definition.name,
        provider: definition.provider,
        unit: definition.unit,
        enabled: definition.enabledByDefault,
        pollIntervalMinutes: definition.pollIntervalMinutes,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
  }

  return db
    .select()
    .from(costChannels)
    .where(eq(costChannels.ownerSub, ownerSub))
    .all();
}

function isDue(
  lastStartedAt: string | null,
  now: Date,
  intervalMinutes: number,
): boolean {
  if (!lastStartedAt) return true;
  const intervalMs = Math.max(1, intervalMinutes) * 60_000;
  const tolerance = Math.min(DUE_TOLERANCE_MS, Math.floor(intervalMs / 4));
  return now.getTime() - new Date(lastStartedAt).getTime() >= intervalMs - tolerance;
}

function latestRunStartedAt(
  db: AppDatabase,
  ownerSub: string,
  channelCode: string,
): string | null {
  const row = db
    .select({ startedAt: costSyncRuns.startedAt })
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
  return row?.startedAt ?? null;
}

/**
 * 写一条成功快照。消耗 / 充值按当天累计：
 * 与当天上一条余额比较，余额下降累加消耗，余额上升累加充值；
 * 当天第一条从 0 开始，跨天自动重置。
 */
function recordSnapshot(
  db: AppDatabase,
  ownerSub: string,
  channelCode: string,
  attempt: CostChannelAttempt,
  now: Date,
): { consumptionFen: number; rechargeFen: number } {
  const capturedAt = now.toISOString();
  const localDate = localDateKey(now);
  const balanceFen = attempt.balanceFen ?? null;
  const currency = attempt.currency ?? "CNY";

  const previous = db
    .select()
    .from(costSnapshots)
    .where(
      and(
        eq(costSnapshots.ownerSub, ownerSub),
        eq(costSnapshots.channelCode, channelCode),
        eq(costSnapshots.localDate, localDate),
      ),
    )
    .orderBy(desc(costSnapshots.capturedAt), desc(costSnapshots.id))
    .limit(1)
    .get();

  let consumptionFen = previous?.consumptionFen ?? 0;
  let rechargeFen = previous?.rechargeFen ?? 0;

  if (
    previous?.balanceFen !== null &&
    previous?.balanceFen !== undefined &&
    balanceFen !== null &&
    previous.currency === currency
  ) {
    const delta = previous.balanceFen - balanceFen;
    if (delta > 0) {
      consumptionFen += delta;
    } else if (delta < 0) {
      rechargeFen += -delta;
    }
  }

  db.insert(costSnapshots)
    .values({
      id: ulid(),
      ownerSub,
      channelCode,
      capturedAt,
      localDate,
      currency,
      balanceFen,
      consumptionFen,
      rechargeFen,
      source: "api",
      status: "ok",
      rawSummary: attempt.rawSummary ?? null,
      createdAt: capturedAt,
    })
    .run();

  return { consumptionFen, rechargeFen };
}

function recordRun(
  db: AppDatabase,
  ownerSub: string,
  channelCode: string,
  attempt: CostChannelAttempt,
  startedAt: string,
  finishedAt: string,
): void {
  db.insert(costSyncRuns)
    .values({
      id: ulid(),
      ownerSub,
      channelCode,
      status: attempt.status,
      reason: safeReason(attempt.reason),
      balanceFen: attempt.status === "ok" ? attempt.balanceFen ?? null : null,
      startedAt,
      finishedAt,
    })
    .run();
}

/**
 * 跑一轮：每个启用的渠道到点采一次。单渠道失败只写该渠道的运行记录，
 * 不影响其它渠道；整轮不抛环境类错误。
 */
export async function collectCostChannelsTick(
  db: AppDatabase,
  actor: ActorContext,
  options: CostCollectOptions = {},
): Promise<CostCollectTickOutcome> {
  const now = options.now ?? new Date();
  const startedAt = now.toISOString();
  const channels = ensureCostChannels(db, actor.sub, now);
  const results: CostCollectResult[] = [];
  const skipped: CostCollectSkipped[] = [];

  for (const channel of channels) {
    const definition = COST_CHANNEL_DEFINITIONS.find(
      (item) => item.code === channel.code,
    );
    if (!definition) {
      skipped.push({ code: channel.code, reason: "没有对应的取数实现" });
      continue;
    }
    if (!channel.enabled) {
      skipped.push({ code: channel.code, reason: "渠道已停用" });
      continue;
    }
    if (
      !options.force &&
      !isDue(latestRunStartedAt(db, actor.sub, channel.code), now, channel.pollIntervalMinutes)
    ) {
      skipped.push({
        code: channel.code,
        reason: `未到 ${channel.pollIntervalMinutes} 分钟轮询间隔`,
      });
      continue;
    }

    const channelStartedAt = now;
    let attempt: CostChannelAttempt;
    try {
      attempt = await definition.collect(db, { ...options, now });
    } catch (error) {
      attempt = {
        status: "failed",
        reason: safeReason(error instanceof Error ? error.message : String(error)) ??
          "取数时发生未知错误",
      };
    }
    // 快照时间取本轮 tick 的开始时间：生产里就是取数时刻，测试可注入。
    const channelFinishedAt = now;

    let consumptionFen: number | null = null;
    let rechargeFen: number | null = null;
    if (attempt.status === "ok" && attempt.balanceFen !== undefined) {
      const snapshot = recordSnapshot(db, actor.sub, channel.code, attempt, channelFinishedAt);
      consumptionFen = snapshot.consumptionFen;
      rechargeFen = snapshot.rechargeFen;
    }

    recordRun(
      db,
      actor.sub,
      channel.code,
      attempt,
      channelStartedAt.toISOString(),
      channelFinishedAt.toISOString(),
    );

    results.push({
      code: channel.code,
      name: channel.name,
      status: attempt.status,
      reason: safeReason(attempt.reason),
      balanceFen: attempt.status === "ok" ? attempt.balanceFen ?? null : null,
      consumptionFen,
      rechargeFen,
      capturedAt: attempt.status === "ok" ? channelFinishedAt.toISOString() : null,
    });
  }

  return {
    startedAt,
    finishedAt: now.toISOString(),
    results,
    skipped,
  };
}
