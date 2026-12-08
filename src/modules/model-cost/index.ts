import type { AppDatabase } from "@/server/db/client";

import { modelCostOverview, type ModelCostOverview } from "./logic/store";

/**
 * 模型费用自动归集（ADR-093）。
 *
 * 只读 DeepSeek 官方余额接口与 platform.deepseek.com 用量页，把余额与逐日
 * 费用 / token 写进独立表；不写收入表、不自动写经营开支、不进收入看板。
 * 没配密钥、桥接没起、需要登录或页面改版都记 skipped / failed 与原因。
 */

export function modelCostPanel(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): ModelCostOverview {
  return modelCostOverview(db, ownerSub, now);
}

export {
  DEEPSEEK_BALANCE_URL,
  fetchDeepSeekBalance,
  parseDeepSeekBalance,
  yuanStringToFen,
} from "./logic/balance";
export type {
  BalanceFetchResult,
  BalanceFetchStatus,
  ParsedDeepSeekBalance,
} from "./logic/balance";
export {
  DEFAULT_MODEL_COST_SYNC_HOUR,
  parseModelCostSyncHour,
  readModelCostSettings,
  saveModelCostSettings,
} from "./logic/settings";
export type { ModelCostSettingsView } from "./logic/settings";
export {
  modelCostOverview,
  recordModelCostRun,
  upsertModelCostSnapshot,
} from "./logic/store";
export type {
  ModelCostOverview,
  ModelCostRunStatus,
  ModelCostRunView,
  ModelCostSnapshotView,
  ModelCostSource,
  ModelCostSourceStatus,
  ModelCostStatus,
} from "./logic/store";
export {
  MODEL_COST_LAST_RUN_KEY,
  HttpModelCostUsageBridge,
  ModelCostBridgeUnavailableError,
  modelCostUsageBridgeFromEnv,
  readModelCostLastRun,
  runModelCostSyncTick,
  syncModelCost,
} from "./logic/sync";
export type {
  ModelCostSyncOptions,
  ModelCostSyncOutcome,
  ModelCostUsageBridge,
  ModelCostUsageBridgeResult,
} from "./logic/sync";
export {
  DEEPSEEK_USAGE_PAGE,
  DEEPSEEK_USAGE_URL,
  normalizeUsageDate,
  parseDeepSeekUsagePage,
} from "./logic/usage-page";
export type {
  DeepSeekUsagePageConfig,
  UsageDay,
  UsagePagePayload,
  UsageParseResult,
} from "./logic/usage-page";
