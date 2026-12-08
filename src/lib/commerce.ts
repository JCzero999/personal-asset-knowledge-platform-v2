/**
 * 闲鱼上架与收入的对外形状。页面与接口共用，不带数据库依赖。
 */

export const LISTING_STATES = ["skipped", "creating", "listed", "failed", "delisted"] as const;
export type ListingState = (typeof LISTING_STATES)[number];

export const LISTING_STATE_LABEL: Record<ListingState, string> = {
  skipped: "未配置，未上架",
  creating: "上架中",
  listed: "已上架",
  failed: "上架失败",
  delisted: "已下架",
};

export interface CommerceListingView {
  id: string;
  packId: string;
  packTitle: string;
  priceFen: number;
  provider: "xianyu_butler";
  state: ListingState;
  externalProductId: string | null;
  deliveryToken: string;
  deliveryUrl: string;
  lastError: string | null;
  listedAt: string | null;
  createdAt: string;
}

/** 分 → 「8.00 元」。展示与输入校验共用同一套口径。 */
export function formatFen(fen: number): string {
  const sign = fen < 0 ? "-" : "";
  const abs = Math.abs(Math.round(fen));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")} 元`;
}

/** 「8」「8.5」「8.50」→ 800 / 850，最多两位小数。 */
export function yuanToFen(raw: string): number | null {
  const value = raw.trim();
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(value)) return null;
  const [yuan, cents = ""] = value.split(".");
  return Number(yuan) * 100 + Number(cents.padEnd(2, "0"));
}

/* -------------------------------------------------------------------------- */
/* 收入看板                                                                    */
/* -------------------------------------------------------------------------- */

export interface RevenueEntryView {
  id: string;
  entryDate: string;
  amountFen: number;
  listingId: string | null;
  externalOrderId: string | null;
  /** 本机工具订单里的平台商品 ID；历史记录为 null。 */
  xianyuItemId: string | null;
  note: string | null;
  createdAt: string;
}

export interface RevenueDayTotal {
  date: string;
  amountFen: number;
}

export interface RevenueSummary {
  todayFen: number;
  last7Fen: number;
  last30Fen: number;
  totalFen: number;
  entryCount: number;
  days: RevenueDayTotal[];
}

/** `YYYY-MM-DD` 加减天数；按本地日历计算，不跨时区换算。 */
export function shiftDateKey(key: string, deltaDays: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, month - 1, day + deltaDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 本地日历日期，`YYYY-MM-DD`。 */
export function localDateKey(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * 本地日期 key 对应的当天 UTC 区间 `[start, end)`。
 *
 * 数据库里的时间统一存 UTC ISO；每日上限、每天只跑一次这类判断
 * 必须先按本机本地日历切天，再拿 UTC 时间戳比较，不能直接取
 * `toISOString().slice(0, 10)`（那是 UTC 日期，在 UTC+8 会晚 8 小时换日）。
 */
export function localDayRange(dateKey: string): { start: string; end: string } {
  const [year, month, day] = dateKey.split("-").map(Number);
  return {
    start: new Date(year, month - 1, day).toISOString(),
    end: new Date(year, month - 1, day + 1).toISOString(),
  };
}

/** 只接受真实存在的 `YYYY-MM-DD`。 */
export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const probe = new Date(year, month - 1, day);
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day;
}
