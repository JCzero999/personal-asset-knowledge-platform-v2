import { and, eq, sql } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";
import {
  resolveLlmConfig,
  type LlmConfig,
} from "@/server/services/llm-settings-service";
import { shouldRunDaily } from "@/server/services/usage-review-schedule";

import {
  fetchDeepSeekBalance,
  type BalanceFetchResult,
  type ParsedDeepSeekBalance,
} from "./balance";
import {
  parseModelCostSyncHour,
  readModelCostSettings,
} from "./settings";
import {
  recordModelCostRun,
  upsertModelCostSnapshot,
  type ModelCostRunStatus,
  type ModelCostSourceStatus,
} from "./store";
import {
  parseDeepSeekUsagePage,
  type UsageDay,
  type UsagePagePayload,
} from "./usage-page";

/**
 * 模型费用采集编排（ADR-093）。
 *
 * 一次采集 = 余额接口 + 用量页只读；任一成功就写快照，两个都失败就只写
 * 运行记录。默认每天 06:00 之后跑一轮，整轮 skipped 会放开当天额度，
 * 失败保留额度（与作品数据自动采集一致）。
 */

export const MODEL_COST_LAST_RUN_KEY = "model_cost:last_run";
export const MODEL_COST_DAILY_MINUTE = 0;

export interface ModelCostUsageBridgeResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  message?: string;
  rows?: unknown;
  lines?: unknown;
}

export interface ModelCostUsageBridge {
  fetchUsage(): Promise<ModelCostUsageBridgeResult>;
}

export class ModelCostBridgeUnavailableError extends Error {}

export class HttpModelCostUsageBridge implements ModelCostUsageBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 180_000,
  ) {}

  async fetchUsage(): Promise<ModelCostUsageBridgeResult> {
    let response: Response;
    try {
      response = await fetch(
        `${this.baseUrl.replace(/\/$/, "")}/model-cost/usage`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ provider: "deepseek" }),
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch (error) {
      throw new ModelCostBridgeUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const payload = (await response.json().catch(() => null)) as
      | ModelCostUsageBridgeResult
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    return payload;
  }
}

export function modelCostUsageBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): ModelCostUsageBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpModelCostUsageBridge(base, token);
}

function safeReason(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  return message.replace(/Bearer\s+\S+/gi, "Bearer ***").slice(0, 300);
}

function statusForOutcome(input: {
  balanceStatus: ModelCostSourceStatus;
  usageStatus: ModelCostSourceStatus;
}): ModelCostRunStatus {
  const balanceOk = input.balanceStatus === "ok";
  const usageOk = input.usageStatus === "ok";
  if (balanceOk && usageOk) return "ok";
  if (balanceOk || usageOk) return "partial";

  const anyFailure =
    input.balanceStatus === "failed" ||
    input.balanceStatus === "unavailable" ||
    input.usageStatus === "failed" ||
    input.usageStatus === "unavailable";
  return anyFailure ? "failed" : "skipped";
}

interface BalanceResolution {
  status: "ok" | "skipped";
  key?: string;
  reason?: string;
}

/** 只接受 DeepSeek 配置；不是 DeepSeek 就不拿别的供应商 Key 去调余额接口。 */
export function resolveDeepSeekKey(
  db: AppDatabase,
  explicitKey: string | undefined,
): BalanceResolution {
  if (explicitKey !== undefined) {
    return explicitKey.trim()
      ? { status: "ok", key: explicitKey.trim() }
      : { status: "skipped", reason: "没有配置 DeepSeek API Key" };
  }

  let config: LlmConfig;
  try {
    config = resolveLlmConfig(db);
  } catch (error) {
    return {
      status: "skipped",
      reason: `读取大模型配置失败：${
        error instanceof Error ? error.message.slice(0, 160) : "未知错误"
      }`,
    };
  }

  if (!config.apiKey) {
    return { status: "skipped", reason: "大模型设置里没有 DeepSeek API Key" };
  }
  if (config.provider !== "deepseek" && !/api\.deepseek\.com/i.test(config.baseUrl)) {
    return {
      status: "skipped",
      reason: "当前大模型不是 DeepSeek，未调用余额接口",
    };
  }
  return { status: "ok", key: config.apiKey };
}

export interface ModelCostSyncOptions {
  now?: Date;
  /** 测试 / 手动覆盖；不传时从大模型设置解析。 */
  apiKey?: string;
  bridge?: ModelCostUsageBridge | null;
  fetchImpl?: typeof fetch;
  balanceTimeoutMs?: number;
}

export interface ModelCostSyncOutcome {
  status: ModelCostRunStatus;
  snapshotDate: string;
  balanceStatus: ModelCostSourceStatus;
  usageStatus: ModelCostSourceStatus;
  reason: string | null;
  balanceFen: number | null;
  dailyCostFen: number | null;
  dailyTotalTokens: number | null;
  snapshotCount: number;
}

function applyUsageDays(
  db: AppDatabase,
  ownerSub: string,
  days: UsageDay[],
  today: string,
  balance: ParsedDeepSeekBalance | null,
  now: Date,
): { todayDay: UsageDay | null; snapshotCount: number } {
  const safeDays = days.filter((day) => day.date <= today);
  const todayDay = safeDays.find((day) => day.date === today) ?? null;
  let snapshotCount = 0;

  for (const day of safeDays) {
    const combined = day.date === today && balance !== null;
    upsertModelCostSnapshot(
      db,
      ownerSub,
      {
        snapshotDate: day.date,
        currency: balance?.currency ?? "CNY",
        // 余额只在今天这一行展示；历史日只写用量。
        balanceFen: combined ? balance?.totalFen ?? null : null,
        dailyCostFen: day.costFen,
        dailyInputTokens: day.inputTokens,
        dailyOutputTokens: day.outputTokens,
        dailyTotalTokens: day.totalTokens,
        source: combined ? "api+page" : "page",
        rawSummary: combined ? balance?.summary ?? null : null,
      },
      now,
    );
    snapshotCount += 1;
  }

  if (balance && !todayDay) {
    upsertModelCostSnapshot(
      db,
      ownerSub,
      {
        snapshotDate: today,
        currency: balance.currency,
        balanceFen: balance.totalFen,
        source: "api",
        rawSummary: balance.summary,
      },
      now,
    );
    snapshotCount += 1;
  }

  return { todayDay, snapshotCount };
}

/**
 * 跑一次采集。不抛环境类错误（没 key、桥接没起、需要登录都进 outcome），
 * 只有数据库等未预期错误才抛给调用方。
 */
export async function syncModelCost(
  db: AppDatabase,
  actor: ActorContext,
  options: ModelCostSyncOptions = {},
): Promise<ModelCostSyncOutcome> {
  const now = options.now ?? new Date();
  const today = localDateKey(now);
  const startedAt = now.toISOString();

  const keyResolution = resolveDeepSeekKey(db, options.apiKey);
  let balanceResult: BalanceFetchResult | null = null;
  if (keyResolution.status === "ok" && keyResolution.key) {
    balanceResult = await fetchDeepSeekBalance(keyResolution.key, {
      fetchImpl: options.fetchImpl,
      timeoutMs: options.balanceTimeoutMs,
    });
  }

  const balanceStatus: ModelCostSourceStatus =
    keyResolution.status === "skipped"
      ? "skipped"
      : (balanceResult?.status ?? "failed");
  const balance = balanceResult?.status === "ok" ? balanceResult.balance ?? null : null;

  let usageStatus: ModelCostSourceStatus = "skipped";
  let usageReason: string | null = null;
  let usageDays: UsageDay[] = [];

  const bridge =
    options.bridge === undefined ? modelCostUsageBridgeFromEnv() : options.bridge;
  if (!bridge) {
    usageReason = "没有配置本机桥接，先启动 npm run media:bridge；余额仍会采集";
  } else {
    try {
      const result = await bridge.fetchUsage();
      if (result.skipped) {
        usageStatus = "skipped";
        usageReason = safeReason(result.reason ?? result.message) ?? "桥接或登录态不可用";
      } else if (!result.ok) {
        usageStatus = "failed";
        usageReason = safeReason(result.reason ?? result.message) ?? "桥接返回失败";
      } else {
        const parsed = parseDeepSeekUsagePage(result as UsagePagePayload);
        if (parsed.days.length === 0) {
          usageStatus = "skipped";
          usageReason = parsed.reason;
        } else {
          usageStatus = "ok";
          usageDays = parsed.days;
        }
      }
    } catch (error) {
      const unavailable = error instanceof ModelCostBridgeUnavailableError;
      usageStatus = unavailable ? "skipped" : "failed";
      usageReason = unavailable
        ? "连不上本机桥接，先启动 npm run media:bridge"
        : safeReason(error instanceof Error ? error.message : String(error)) ??
          "桥接返回失败";
    }
  }

  const { todayDay, snapshotCount } = applyUsageDays(
    db,
    actor.sub,
    usageDays,
    today,
    balance,
    now,
  );

  const status = statusForOutcome({ balanceStatus, usageStatus });
  const reason =
    safeReason(balanceResult?.reason) ?? usageReason ?? keyResolution.reason ?? null;

  recordModelCostRun(db, actor.sub, {
    snapshotDate: today,
    status,
    balanceStatus,
    usageStatus,
    reason,
    balanceFen: balance?.totalFen ?? null,
    dailyCostFen: todayDay?.costFen ?? null,
    dailyTotalTokens: todayDay?.totalTokens ?? null,
    startedAt,
    finishedAt: now.toISOString(),
  });

  return {
    status,
    snapshotDate: today,
    balanceStatus,
    usageStatus,
    reason,
    balanceFen: balance?.totalFen ?? null,
    dailyCostFen: todayDay?.costFen ?? null,
    dailyTotalTokens: todayDay?.totalTokens ?? null,
    snapshotCount,
  };
}

/* ---------------- 每日固定窗口 ---------------- */

export function readModelCostLastRun(db: AppDatabase): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, MODEL_COST_LAST_RUN_KEY))
    .get();
  return row?.value ?? null;
}

function claimModelCostRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string },
): boolean {
  const values = {
    key: MODEL_COST_LAST_RUN_KEY,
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

function releaseModelCostRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string; previous: string | null },
): void {
  const guard = and(
    eq(settings.key, MODEL_COST_LAST_RUN_KEY),
    eq(settings.valueEncrypted, input.today),
  );
  if (input.previous !== null) {
    db.update(settings)
      .set({
        valueEncrypted: input.previous,
        updatedAt: input.nowIso,
        updatedBy: input.actorSub,
      })
      .where(guard)
      .run();
    return;
  }
  db.delete(settings).where(guard).run();
}

export interface ModelCostSyncTickOptions extends ModelCostSyncOptions {
  hour?: number;
}

/**
 * 到点才跑：默认本地 06:00 后、每天最多一次成功 / 失败轮次。开关关闭时
 * 返回 skipped、不认领当天额度；整轮 skipped 放开额度，稍后循环还能重试。
 */
export async function runModelCostSyncTick(
  db: AppDatabase,
  actor: ActorContext,
  options: ModelCostSyncTickOptions = {},
): Promise<ModelCostSyncOutcome | null> {
  const now = options.now ?? new Date();
  const settingsView = readModelCostSettings(db, actor.sub);
  if (!settingsView.enabled) {
    return {
      status: "skipped",
      snapshotDate: localDateKey(now),
      balanceStatus: "skipped",
      usageStatus: "skipped",
      reason: "模型费用自动采集没有开启",
      balanceFen: null,
      dailyCostFen: null,
      dailyTotalTokens: null,
      snapshotCount: 0,
    };
  }

  const envHour = process.env.MODEL_COST_SYNC_HOUR?.trim();
  const hour =
    options.hour ??
    (envHour ? parseModelCostSyncHour(envHour) : settingsView.syncHour);

  const lastRun = readModelCostLastRun(db);
  if (!shouldRunDaily(lastRun, now, hour, MODEL_COST_DAILY_MINUTE)) return null;

  const claim = {
    today: localDateKey(now),
    nowIso: now.toISOString(),
    actorSub: actor.sub,
  };
  if (!claimModelCostRun(db, claim)) return null;

  try {
    const outcome = await syncModelCost(db, actor, { ...options, now });
    if (outcome.status === "skipped") {
      releaseModelCostRun(db, { ...claim, previous: lastRun });
    }
    return outcome;
  } catch (error) {
    releaseModelCostRun(db, { ...claim, previous: lastRun });
    throw error;
  }
}
