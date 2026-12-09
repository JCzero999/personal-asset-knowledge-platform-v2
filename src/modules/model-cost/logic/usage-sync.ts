import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";

import { readModelCostSettings } from "./settings";
import { parseUsageCollection } from "./usage-api";
import {
  recordUsageSnapshot,
  upsertDailyUsage,
  type UsageRunStatus,
} from "./usage-store";

/**
 * DeepSeek 用量采集编排（ADR-117）。
 *
 * 每 10 分钟由运营循环调一次：本机桥接在已登录的 platform.deepseek.com
 * 页面上下文里读三个官方只读接口，交回 JSON；这里解析成逐日逐模型与
 * 汇总快照。采集失败只写一条 status=failed/skipped 的快照，保留上次成功
 * 数据，由读取层标 stale 并给出原因；不写 0 假数。
 *
 * 桥接不可用（没启动）不算数据错误，记 skipped；页面仍显示上次数据。
 */

export class UsageApiBridgeUnavailableError extends Error {}

export interface UsageApiBridgeResponse {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  message?: string;
  collectedAt?: string;
  summary?: unknown;
  amount?: unknown;
  cost?: unknown;
  /** 兼容旧版桥接：表格行 / 文本行回退。 */
  rows?: unknown;
  lines?: unknown;
}

export interface UsageApiBridge {
  fetchUsage(): Promise<UsageApiBridgeResponse>;
}

export class HttpUsagePageBridge implements UsageApiBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 180_000,
  ) {}

  async fetchUsage(): Promise<UsageApiBridgeResponse> {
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
      throw new UsageApiBridgeUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const payload = (await response.json().catch(() => null)) as
      | UsageApiBridgeResponse
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    return payload;
  }
}

export function usagePageBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): UsageApiBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpUsagePageBridge(base, token);
}

function safeReason(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  return message.replace(/Bearer\s+\S+/gi, "Bearer ***").slice(0, 300);
}

export interface ModelCostUsageSyncOptions {
  now?: Date;
  bridge?: UsageApiBridge | null;
}

export interface ModelCostUsageOutcome {
  status: UsageRunStatus;
  reason: string | null;
  capturedAt: string;
  balanceFen: number | null;
  cumulativeCostFen: number | null;
  periodCostFen: number | null;
  periodRequests: number | null;
  periodTokens: number | null;
  snapshotCount: number;
}

function recordAndReturn(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    status: UsageRunStatus;
    reason: string | null;
    now: Date;
  },
): ModelCostUsageOutcome {
  recordUsageSnapshot(db, actor.sub, {
    status: input.status,
    reason: input.reason,
    now: input.now,
  });
  return {
    status: input.status,
    reason: input.reason,
    capturedAt: input.now.toISOString(),
    balanceFen: null,
    cumulativeCostFen: null,
    periodCostFen: null,
    periodRequests: null,
    periodTokens: null,
    snapshotCount: 0,
  };
}

/**
 * 跑一次采集。不抛环境类错误；数据库等未预期错误才会抛给调用方。
 */
export async function syncModelCostUsage(
  db: AppDatabase,
  actor: ActorContext,
  options: ModelCostUsageSyncOptions = {},
): Promise<ModelCostUsageOutcome> {
  const now = options.now ?? new Date();
  const bridge =
    options.bridge === undefined ? usagePageBridgeFromEnv() : options.bridge;

  if (!bridge) {
    return recordAndReturn(db, actor, {
      status: "skipped",
      reason: "没有配置本机桥接，先启动 npm run media:bridge；花费页保留上次数据",
      now,
    });
  }

  let result: UsageApiBridgeResponse;
  try {
    result = await bridge.fetchUsage();
  } catch (error) {
    const unavailable = error instanceof UsageApiBridgeUnavailableError;
    return recordAndReturn(db, actor, {
      status: unavailable ? "skipped" : "failed",
      reason: unavailable
        ? "连不上本机桥接，先启动 npm run media:bridge"
        : safeReason(error instanceof Error ? error.message : String(error)) ??
          "读取用量失败",
      now,
    });
  }

  if (result.skipped) {
    return recordAndReturn(db, actor, {
      status: "skipped",
      reason:
        safeReason(result.reason ?? result.message) ??
        "本机桥接或 DeepSeek 登录态不可用",
      now,
    });
  }
  if (!result.ok) {
    return recordAndReturn(db, actor, {
      status: "failed",
      reason: safeReason(result.reason ?? result.message) ?? "本机桥接返回失败",
      now,
    });
  }

  const parsed = parseUsageCollection({
    summary: result.summary,
    amount: result.amount,
    cost: result.cost,
    now,
  });
  if (!parsed.ok) {
    return recordAndReturn(db, actor, {
      status: "failed",
      reason: parsed.reason,
      now,
    });
  }

  upsertDailyUsage(db, actor.sub, parsed.usage, now);
  recordUsageSnapshot(db, actor.sub, {
    status: "ok",
    usage: parsed.usage,
    now,
  });

  return {
    status: "ok",
    reason: null,
    capturedAt: now.toISOString(),
    balanceFen: parsed.usage.summary.balanceFen,
    cumulativeCostFen: parsed.usage.summary.cumulativeCostFen,
    periodCostFen: parsed.usage.period.costFen,
    periodRequests: parsed.usage.period.requests,
    periodTokens: parsed.usage.period.tokens,
    snapshotCount: parsed.usage.days.length,
  };
}

export interface ModelCostUsageTickOptions extends ModelCostUsageSyncOptions {
  /** 测试注入；不传时读 `model_cost_settings`。 */
  enabled?: boolean;
}

/**
 * 运营循环每 10 分钟调用。关闭自动采集时返回 skipped 且不写快照，
 * 避免每 10 分钟刷一条跳过记录；页面仍显示上次数据。
 */
export async function runModelCostUsageTick(
  db: AppDatabase,
  actor: ActorContext,
  options: ModelCostUsageTickOptions = {},
): Promise<ModelCostUsageOutcome> {
  const now = options.now ?? new Date();
  const enabled =
    options.enabled ?? readModelCostSettings(db, actor.sub).enabled;
  if (!enabled) {
    return {
      status: "skipped",
      reason: "模型费用自动采集没有开启",
      capturedAt: now.toISOString(),
      balanceFen: null,
      cumulativeCostFen: null,
      periodCostFen: null,
      periodRequests: null,
      periodTokens: null,
      snapshotCount: 0,
    };
  }
  return syncModelCostUsage(db, actor, { ...options, now });
}
