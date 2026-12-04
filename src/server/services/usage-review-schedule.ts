/**
 * 每日使用度复核的调度判定（纯函数：不读时钟、不碰数据库）。
 *
 * 规则只有一条：本地时间过了触发时刻，且「今天还没跑过」，就该跑。
 * 是否跑过只看 `settings` 表里的本地日期（`USAGE_REVIEW_LAST_RUN_KEY`），
 * 多进程部署时各进程读到同一份记录，最多只有一个能抢到当天那次执行。
 *
 * 分钟偏移默认 10 分：worker 每 10 分钟轮询一次，03:00 那次检查会落在
 * 03:0x，避开整点上的其他定时任务（同步、解析）。
 */

export const USAGE_REVIEW_LAST_RUN_KEY = "usage_review:last_run";

/** 默认凌晨 3 点之后触发，用 `USAGE_REVIEW_HOUR` 覆盖。 */
export const DEFAULT_USAGE_REVIEW_HOUR = 3;

/** 触发分钟偏移：整点之后 10 分钟。 */
export const USAGE_REVIEW_TRIGGER_MINUTE = 10;

/** 小时必须是 0–23 的整数；缺省或非法一律回落到默认值。 */
export function normalizeReviewHour(hour: number | null | undefined): number {
  if (typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23) {
    return DEFAULT_USAGE_REVIEW_HOUR;
  }

  return hour;
}

/** 解析环境变量 `USAGE_REVIEW_HOUR`；空串、非数字、小数、越界都按默认 3 处理。 */
export function parseUsageReviewHour(raw: string | null | undefined): number {
  const text = (raw ?? "").trim();

  if (!text) return DEFAULT_USAGE_REVIEW_HOUR;

  return normalizeReviewHour(Number(text));
}

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 本地日期键 `YYYY-MM-DD`；不能用 `toISOString()`，那是 UTC 日期。 */
export function localDateKey(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

/** 只接受 `YYYY-MM-DD` 且是真实存在的日期（拒绝 2026-13-40 这类脏值）。 */
export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_PATTERN.test(value)) return false;

  const [year, month, day] = value.split("-").map(Number);
  const probe = new Date(year, month - 1, day);

  return (
    probe.getFullYear() === year &&
    probe.getMonth() === month - 1 &&
    probe.getDate() === day
  );
}

/**
 * 今天该不该跑这一轮。
 *
 * - `lastRun` 为空或不是合法日期（读到脏值 / 记录损坏）：当作从未跑过；
 * - 今天已经跑过：不跑；
 * - 没到触发时刻：不跑（到点后由下一次轮询补上）；
 * - `lastRun` 晚于今天（时钟回拨或换时区）：不补跑，等日期追上，
 *   免得每次轮询都重跑一遍。
 */
export function shouldRunDaily(
  lastRun: string | null | undefined,
  now: Date,
  hour: number,
  minute: number = USAGE_REVIEW_TRIGGER_MINUTE,
): boolean {
  const effectiveHour = normalizeReviewHour(hour);
  const effectiveMinute =
    typeof minute === "number" && Number.isInteger(minute) && minute >= 0 && minute <= 59
      ? minute
      : USAGE_REVIEW_TRIGGER_MINUTE;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (nowMinutes < effectiveHour * 60 + effectiveMinute) return false;

  const today = localDateKey(now);

  if (!isDateKey(lastRun)) return true;

  return lastRun < today;
}

/** 触发时刻的展示文案（系统页说明用），例如 `03:10`。 */
export function reviewTriggerLabel(hour: number, minute: number = USAGE_REVIEW_TRIGGER_MINUTE): string {
  const effectiveHour = normalizeReviewHour(hour);
  const effectiveMinute =
    typeof minute === "number" && Number.isInteger(minute) && minute >= 0 && minute <= 59
      ? minute
      : USAGE_REVIEW_TRIGGER_MINUTE;

  return `${String(effectiveHour).padStart(2, "0")}:${String(effectiveMinute).padStart(2, "0")}`;
}
