import type { AppDatabase } from "@/server/db/client";

import { fetchDeepSeekBalance } from "./balance";
import { resolveDeepSeekKey } from "./sync";

/**
 * 花费渠道登记（ADR-105）。
 *
 * 加一个渠道 = 在这里加一条定义（名称 / 单位 / 轮询间隔 / 一个取数函数），
 * 采集循环、存储与页面都不需要改。渠道只返回余额，不返回密钥、不写收入。
 */

export type CostChannelAttemptStatus = "ok" | "failed" | "skipped";

export interface CostChannelAttempt {
  status: CostChannelAttemptStatus;
  currency?: string;
  balanceFen?: number;
  reason?: string | null;
  /** 脱敏后的接口字段摘要，不含密钥。 */
  rawSummary?: string | null;
}

export interface CostChannelCollectOptions {
  now: Date;
  /** 测试 / 手动覆盖；不传时从大模型设置解析。 */
  apiKey?: string;
  fetchImpl?: typeof fetch;
  balanceTimeoutMs?: number;
}

export interface CostChannelDefinition {
  code: string;
  name: string;
  provider: string;
  /** 余额单位 / 币种。 */
  unit: string;
  pollIntervalMinutes: number;
  enabledByDefault: boolean;
  collect: (
    db: AppDatabase,
    options: CostChannelCollectOptions,
  ) => Promise<CostChannelAttempt>;
}

function safeReason(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  return message.replace(/Bearer\s+\S+/gi, "Bearer ***").slice(0, 300);
}

/** DeepSeek：复用 ADR-093 的余额接口与密钥解析，不打开浏览器。 */
export const DEEPSEEK_COST_CHANNEL: CostChannelDefinition = {
  code: "deepseek",
  name: "DeepSeek",
  provider: "deepseek",
  unit: "CNY",
  pollIntervalMinutes: 10,
  enabledByDefault: true,
  async collect(db, options) {
    const resolution = resolveDeepSeekKey(db, options.apiKey);
    if (resolution.status !== "ok" || !resolution.key) {
      return {
        status: "skipped",
        reason: safeReason(resolution.reason) ?? "没有配置 DeepSeek API Key",
      };
    }

    const result = await fetchDeepSeekBalance(resolution.key, {
      fetchImpl: options.fetchImpl,
      timeoutMs: options.balanceTimeoutMs,
    });

    if (result.status !== "ok" || !result.balance) {
      return {
        status:
          result.status === "failed" || result.status === "unavailable"
            ? "failed"
            : "skipped",
        reason: safeReason(result.reason) ?? "余额接口没有返回可读结果",
      };
    }

    return {
      status: "ok",
      currency: result.balance.currency,
      balanceFen: result.balance.totalFen,
      rawSummary: result.balance.summary,
    };
  },
};

export const COST_CHANNEL_DEFINITIONS: readonly CostChannelDefinition[] = [
  DEEPSEEK_COST_CHANNEL,
];

export function findCostChannelDefinition(
  code: string,
): CostChannelDefinition | null {
  return COST_CHANNEL_DEFINITIONS.find((channel) => channel.code === code) ?? null;
}
