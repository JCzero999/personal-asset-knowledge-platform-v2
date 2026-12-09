/**
 * DeepSeek 用量页背后的真实接口解析（ADR-117）。
 *
 * 页面加载时实际发出三个只读请求：
 *   GET /api/v0/users/get_user_summary
 *   GET /api/v0/usage/by_api_key/amount?start=…&end=…&tz=28800
 *   GET /api/v0/usage/by_api_key/cost?start=…&end=…&tz=28800
 *
 * 这里只做纯函数解析：把三个 JSON 归一成「余额 / 累计消费 / 近 30 天
 * 消费、请求、tokens / 逐日逐模型」。金额字符串可能带 16 位小数，先按
 * 原始小数求和再四舍五入到「分」，避免逐项四舍五入把总额算偏。
 *
 * 不读、不存 API Key、Cookie、Authorization 或完整响应；调用方只拿聚合结果。
 */

import { yuanStringToFen } from "./balance";

/** GMT+8 固定时区；DeepSeek 用量页注明明细日期按 GMT+8。 */
export const USAGE_TIMEZONE_OFFSET_SECONDS = 8 * 3600;
export const USAGE_PERIOD_DAYS = 30;
export const USAGE_BUCKET_SECONDS = 86_400;

export interface UsageSummaryFields {
  currency: string;
  /** 充值余额（normal_wallets）。 */
  balanceFen: number;
  /** 赠送余额（bonus_wallets）。 */
  bonusBalanceFen: number;
  /** 充值 + 赠送。 */
  totalBalanceFen: number;
  /** 官方累计消费金额。累计口径，展示取最新值，不能把多条快照相加。 */
  cumulativeCostFen: number;
}

export interface UsageModelTotals {
  model: string;
  requests: number;
  tokens: number;
  amountFen: number;
}

export interface UsageDayTotals {
  date: string;
  requests: number;
  tokens: number;
  amountFen: number;
  models: UsageModelTotals[];
}

export interface ParsedUsage {
  summary: UsageSummaryFields;
  period: {
    days: number;
    startDate: string;
    endDate: string;
    costFen: number;
    requests: number;
    tokens: number;
  };
  days: UsageDayTotals[];
  models: UsageModelTotals[];
}

export type UsageCollectionParseResult =
  | { ok: true; usage: ParsedUsage }
  | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * 金额字符串 → 分。接受 `52.1668137200000000`、`1,234.56`、`¥8.00`。
 * 超过两位小数时四舍五入（第三位 ≥ 5 进 1），不做浮点乘除。
 */
export function amountStringToFen(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return Math.round(raw * 100);
  }
  if (typeof raw !== "string") return null;

  const cleaned = raw.replace(/[,\s]/g, "").replace(/^[¥￥]/, "");
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;

  const negative = match[1] === "-";
  const yuan = Number(match[2]);
  const fraction = (match[3] ?? "").padEnd(3, "0");
  let fen = yuan * 100 + Number(fraction.slice(0, 2));
  if (Number(fraction[2] ?? "0") >= 5) fen += 1;
  if (!Number.isSafeInteger(fen)) return null;
  return negative ? -fen : fen;
}

/** epoch 秒 → GMT+8 日期 `YYYY-MM-DD`；非法输入返回 null。 */
export function gmt8DateKey(epochSeconds: number): string | null {
  if (!Number.isFinite(epochSeconds)) return null;
  const shifted = new Date((epochSeconds + USAGE_TIMEZONE_OFFSET_SECONDS) * 1000);
  if (Number.isNaN(shifted.getTime())) return null;
  return shifted.toISOString().slice(0, 10);
}

/** GMT+8 某天 00:00 的 epoch 秒。 */
export function gmt8StartOfDay(now: Date): number {
  const seconds = Math.floor(now.getTime() / 1000);
  return (
    Math.floor((seconds + USAGE_TIMEZONE_OFFSET_SECONDS) / USAGE_BUCKET_SECONDS) *
      USAGE_BUCKET_SECONDS -
    USAGE_TIMEZONE_OFFSET_SECONDS
  );
}

/**
 * 与用量页一致的近 30 天窗口：`[今天 00:00 GMT+8 − 29 天, 明天 00:00 GMT+8)`。
 * 用量页最后一个柱子是今天（含今天尚未结束的部分）。
 */
export function usagePeriodRange(
  now: Date,
  days: number = USAGE_PERIOD_DAYS,
): { start: number; end: number; startDate: string; endDate: string; dates: string[] } {
  const todayStart = gmt8StartOfDay(now);
  const end = todayStart + USAGE_BUCKET_SECONDS;
  const start = end - days * USAGE_BUCKET_SECONDS;
  const dates: string[] = [];
  for (let index = 0; index < days; index += 1) {
    const date = gmt8DateKey(start + index * USAGE_BUCKET_SECONDS);
    if (date) dates.push(date);
  }
  return {
    start,
    end,
    startDate: dates[0] ?? "",
    endDate: dates[dates.length - 1] ?? "",
    dates,
  };
}

function pickCurrency(
  rows: unknown[],
  preferred = "CNY",
): Record<string, unknown> | null {
  const records = rows.filter(isRecord);
  if (records.length === 0) return null;
  const normalize = (value: unknown) =>
    typeof value === "string" ? value.trim().toUpperCase() : "";
  return (
    records.find((item) => normalize(item.currency) === preferred) ?? records[0]
  );
}

function readCurrency(value: unknown): string {
  return typeof value === "string" && value.trim()
    ? value.trim().toUpperCase().slice(0, 8)
    : "CNY";
}

/** 解析 `get_user_summary`。结构不对就返回原因，不猜 0。 */
export function parseUsageSummary(
  payload: unknown,
): { ok: true; summary: UsageSummaryFields } | { ok: false; reason: string } {
  if (!isRecord(payload)) return { ok: false, reason: "官方汇总接口返回的不是对象" };

  const normal = pickCurrency(asArray(payload.normal_wallets));
  if (!normal) return { ok: false, reason: "官方汇总接口没有 normal_wallets" };
  const currency = readCurrency(normal.currency);
  const balanceFen = amountStringToFen(normal.balance);
  if (balanceFen === null || balanceFen < 0) {
    return { ok: false, reason: "官方汇总接口的充值余额不可读" };
  }

  const bonus = pickCurrency(asArray(payload.bonus_wallets), currency);
  const bonusBalanceFen =
    bonus === null ? 0 : (amountStringToFen(bonus.balance) ?? 0);
  if (bonusBalanceFen < 0) {
    return { ok: false, reason: "官方汇总接口的赠送余额不可读" };
  }

  const totalCost = pickCurrency(asArray(payload.total_costs), currency);
  if (!totalCost) {
    return { ok: false, reason: "官方汇总接口没有 total_costs" };
  }
  const cumulativeCostFen = amountStringToFen(totalCost.amount);
  if (cumulativeCostFen === null || cumulativeCostFen < 0) {
    return { ok: false, reason: "官方汇总接口的累计消费金额不可读" };
  }

  return {
    ok: true,
    summary: {
      currency,
      balanceFen,
      bonusBalanceFen,
      totalBalanceFen: balanceFen + bonusBalanceFen,
      cumulativeCostFen,
    },
  };
}

interface DayModelAccumulator {
  date: string;
  model: string;
  requests: number;
  tokens: number;
  costRaw: number;
}

function toCount(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.trunc(number);
}

function toCost(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  if (typeof value !== "string") return 0;
  const number = Number(value.replace(/[,\s]/g, "").replace(/^[¥￥]/, ""));
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function addTo(
  map: Map<string, DayModelAccumulator>,
  date: string,
  model: string,
  patch: { requests?: number; tokens?: number; costRaw?: number },
): void {
  const key = `${date}\u0000${model}`;
  const current = map.get(key) ?? {
    date,
    model,
    requests: 0,
    tokens: 0,
    costRaw: 0,
  };
  current.requests += patch.requests ?? 0;
  current.tokens += patch.tokens ?? 0;
  current.costRaw += patch.costRaw ?? 0;
  map.set(key, current);
}

function eachBucket(
  series: unknown,
  callback: (date: string, model: string, bucket: Record<string, unknown>) => void,
): void {
  if (!isRecord(series)) return;
  const model = typeof series.model === "string" ? series.model.trim() : "";
  if (!model) return;
  for (const bucket of asArray(series.buckets)) {
    if (!isRecord(bucket)) continue;
    const date = gmt8DateKey(Number(bucket.time));
    if (!date) continue;
    callback(date, model.slice(0, 80), bucket);
  }
}

/**
 * 把 amount + cost 两个接口合并成逐日逐模型。
 *
 * - amount：模型系列有 REQUEST / RESPONSE_TOKEN / 缓存命中与未命中；
 *   服务工具系列有 FUNCTION_CALL。
 * - cost：模型系列与 function_series 都按 `cost` 字符串给钱。
 *
 * 金额先按原始小数累加，最后统一四舍五入到分。
 */
export function parseUsageCollection(input: {
  summary: unknown;
  amount: unknown;
  cost: unknown;
  now?: Date;
}): UsageCollectionParseResult {
  const summaryResult = parseUsageSummary(input.summary);
  if (!summaryResult.ok) return summaryResult;

  if (!isRecord(input.amount)) {
    return { ok: false, reason: "用量接口 amount 返回的不是对象" };
  }
  if (!isRecord(input.cost)) {
    return { ok: false, reason: "用量接口 cost 返回的不是对象" };
  }

  const amount = input.amount;
  const cost = input.cost;
  if (asArray(amount.series).length === 0 && asArray(amount.function_series).length === 0) {
    return { ok: false, reason: "用量接口没有返回逐日 series" };
  }

  const range = usagePeriodRange(input.now ?? new Date());
  const payloadStart = Number(amount.start);
  const payloadEnd = Number(amount.end);
  const bucket = Number(amount.bucket) > 0 ? Number(amount.bucket) : USAGE_BUCKET_SECONDS;
  const startDate =
    Number.isFinite(payloadStart) && gmt8DateKey(payloadStart)
      ? (gmt8DateKey(payloadStart) as string)
      : range.startDate;
  const endDate =
    Number.isFinite(payloadEnd) && gmt8DateKey(payloadEnd - bucket)
      ? (gmt8DateKey(payloadEnd - bucket) as string)
      : range.endDate;

  const byDayModel = new Map<string, DayModelAccumulator>();

  for (const series of asArray(amount.series)) {
    eachBucket(series, (date, model, bucketItem) => {
      const usage = isRecord(bucketItem.usage) ? bucketItem.usage : {};
      const tokens =
        toCount(usage.RESPONSE_TOKEN) +
        toCount(usage.PROMPT_CACHE_HIT_TOKEN) +
        toCount(usage.PROMPT_CACHE_MISS_TOKEN);
      addTo(byDayModel, date, model, {
        requests: toCount(usage.REQUEST),
        tokens,
      });
    });
  }

  for (const series of asArray(amount.function_series)) {
    eachBucket(series, (date, model, bucketItem) => {
      const usage = isRecord(bucketItem.usage) ? bucketItem.usage : {};
      addTo(byDayModel, date, model, { requests: toCount(usage.FUNCTION_CALL) });
    });
  }

  const costData = asArray(cost.data).filter(isRecord);
  const costCurrency =
    pickCurrency(costData) ?? (costData.length > 0 ? costData[0] : null);
  if (!costCurrency) {
    return { ok: false, reason: "用量接口 cost 没有返回币种数据" };
  }
  const currency = readCurrency(costCurrency.currency);
  if (currency !== summaryResult.summary.currency) {
    return {
      ok: false,
      reason: `余额与用量币种不一致（${summaryResult.summary.currency} / ${currency}）`,
    };
  }

  for (const series of asArray(costCurrency.series)) {
    eachBucket(series, (date, model, bucketItem) => {
      addTo(byDayModel, date, model, { costRaw: toCost(bucketItem.cost) });
    });
  }
  for (const series of asArray(costCurrency.function_series)) {
    eachBucket(series, (date, model, bucketItem) => {
      addTo(byDayModel, date, model, { costRaw: toCost(bucketItem.cost) });
    });
  }

  if (byDayModel.size === 0) {
    return { ok: false, reason: "用量接口没有可读的逐日数据" };
  }

  const dayMap = new Map<string, UsageDayTotals & { rawCost: number }>();
  const modelMap = new Map<string, UsageModelTotals & { rawCost: number }>();
  let periodRequests = 0;
  let periodTokens = 0;
  let periodRawCost = 0;

  for (const item of byDayModel.values()) {
    if (item.date < startDate || item.date > endDate) continue;
    const amountFen = Math.round(item.costRaw * 100);
    const day = dayMap.get(item.date) ?? {
      date: item.date,
      requests: 0,
      tokens: 0,
      amountFen: 0,
      models: [],
      rawCost: 0,
    };
    day.requests += item.requests;
    day.tokens += item.tokens;
    day.amountFen += amountFen;
    day.rawCost += item.costRaw;
    day.models.push({
      model: item.model,
      requests: item.requests,
      tokens: item.tokens,
      amountFen,
    });
    dayMap.set(item.date, day);

    const model = modelMap.get(item.model) ?? {
      model: item.model,
      requests: 0,
      tokens: 0,
      amountFen: 0,
      rawCost: 0,
    };
    model.requests += item.requests;
    model.tokens += item.tokens;
    model.amountFen += amountFen;
    model.rawCost += item.costRaw;
    modelMap.set(item.model, model);

    periodRequests += item.requests;
    periodTokens += item.tokens;
    periodRawCost += item.costRaw;
  }

  if (dayMap.size === 0) {
    return { ok: false, reason: "用量接口的日期都不在近 30 天窗口内" };
  }

  const days = [...dayMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((day) => ({
      date: day.date,
      requests: day.requests,
      tokens: day.tokens,
      amountFen: day.amountFen,
      models: [...day.models].sort(
        (a, b) => b.requests - a.requests || a.model.localeCompare(b.model),
      ),
    }));
  const models = [...modelMap.values()]
    .sort((a, b) => b.requests - a.requests || a.model.localeCompare(b.model))
    .map((model) => ({
      model: model.model,
      requests: model.requests,
      tokens: model.tokens,
      amountFen: model.amountFen,
    }));

  return {
    ok: true,
    usage: {
      summary: summaryResult.summary,
      period: {
        days: days.length,
        startDate,
        endDate,
        // 周期总额按原始小数求和后四舍五入，与用量页「消费金额」一致；
        // 逐日金额各自四舍五入，所以两者可能相差几分，小于一元。
        costFen: Math.round(periodRawCost * 100),
        requests: periodRequests,
        tokens: periodTokens,
      },
      days,
      models,
    },
  };
}

/** 兼容旧的余额解析：把 `yuanStringToFen` 暴露给测试/调用方复用。 */
export const legacyYuanStringToFen = yuanStringToFen;
