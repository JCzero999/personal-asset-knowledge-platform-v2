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

/* ---------------- 花费实时看板（ADR-105） ---------------- */

export {
  computeConsumption,
  todayConsumption,
} from "./logic/cost-consumption";
export type {
  BalancePoint,
  ConsumptionSummary,
} from "./logic/cost-consumption";
export {
  COST_CHANNEL_DEFINITIONS,
  DEEPSEEK_COST_CHANNEL,
  findCostChannelDefinition,
} from "./logic/cost-channels";
export type {
  CostChannelAttempt,
  CostChannelAttemptStatus,
  CostChannelCollectOptions,
  CostChannelDefinition,
} from "./logic/cost-channels";
export {
  collectCostChannelsTick,
  ensureCostChannels,
} from "./logic/cost-collect";
export type {
  CostCollectOptions,
  CostCollectResult,
  CostCollectSkipped,
  CostCollectTickOutcome,
} from "./logic/cost-collect";
export {
  COST_DASHBOARD_DAYS,
  COST_REALTIME_WINDOW_MS,
  COST_STALE_WINDOW_MS,
  costDashboard,
  freshnessOf,
} from "./logic/cost-dashboard";
export type {
  CostChannelView,
  CostDashboardView,
  CostDayView,
  CostFreshness,
  CostRunStatus,
} from "./logic/cost-dashboard";

/* ---------------- 用量页单一事实源（ADR-117） ---------------- */

export {
  USAGE_BUCKET_SECONDS,
  USAGE_PERIOD_DAYS,
  USAGE_TIMEZONE_OFFSET_SECONDS,
  amountStringToFen,
  gmt8DateKey,
  gmt8StartOfDay,
  parseUsageCollection,
  parseUsageSummary,
  usagePeriodRange,
} from "./logic/usage-api";
export type {
  ParsedUsage,
  UsageDayTotals,
  UsageModelTotals,
  UsageCollectionParseResult,
  UsageSummaryFields,
} from "./logic/usage-api";
export {
  MODEL_COST_PROVIDER,
  MODEL_COST_REALTIME_WINDOW_MS,
  MODEL_COST_STALE_WINDOW_MS,
  latestUsageSnapshotRow,
  modelCostSummary,
  recordUsageSnapshot,
  storedDailyTotalFen,
  upsertDailyUsage,
} from "./logic/usage-store";
export type {
  ModelCostBalanceView,
  ModelCostCompatibilityChannel,
  ModelCostDayView,
  ModelCostFreshness,
  ModelCostLogin,
  ModelCostPeriodView,
  ModelCostState,
  ModelCostStatusView,
  ModelCostSummaryView,
  RecordUsageSnapshotInput,
  UsageRunStatus,
} from "./logic/usage-store";
export {
  HttpUsagePageBridge,
  UsageApiBridgeUnavailableError,
  runModelCostUsageTick,
  syncModelCostUsage,
  usagePageBridgeFromEnv,
} from "./logic/usage-sync";
export type {
  UsageApiBridge,
  UsageApiBridgeResponse,
  ModelCostUsageOutcome,
  ModelCostUsageSyncOptions,
  ModelCostUsageTickOptions,
} from "./logic/usage-sync";
