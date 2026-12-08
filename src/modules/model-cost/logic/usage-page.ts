import { isDateKey } from "@/lib/commerce";

/**
 * DeepSeek 用量页只读采集（ADR-093）。
 *
 * 页面结构集中在这个文件里：桥接打开页面后按 `rowSelectors` 读表格行 / 文本行，
 * 把原始单元格交回服务端，由同一个解析函数归一成逐日 token 与费用。改版时
 * 解析不到就返回 skipped，不猜数字。
 *
 * 只读：不点按钮、不改设置、不充值；需要登录时由桥接返回 skipped，
 * 提示使用者自己登录 platform.deepseek.com。
 */

export const DEEPSEEK_USAGE_URL = "https://platform.deepseek.com/usage";

export interface DeepSeekUsagePageConfig {
  url: string;
  /** 就近匹配的表格行选择器；第一个能读到行的生效。 */
  rowSelectors: string[];
  /** 一次最多读多少行，防止页面无限滚动。 */
  maxRows: number;
  /** 页面文本里出现这些词时，按「需要登录 / 验证」处理。 */
  loginHints: string[];
}

export const DEEPSEEK_USAGE_PAGE: DeepSeekUsagePageConfig = {
  url: DEEPSEEK_USAGE_URL,
  rowSelectors: [
    "table tbody tr",
    ".ds-table tbody tr",
    "[class*='table'] tbody tr",
    "[role='table'] [role='row']",
  ],
  maxRows: 120,
  // 只在「一行都没读到」时才据此判断需要登录；不要用裸「登录」，
  // 已登录页面的导航里也常有「退出登录」。
  loginHints: ["扫码登录", "请登录", "请先登录", "登录后", "安全验证", "Sign in to", "Log in to"],
};

export interface UsageDay {
  date: string;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costFen: number | null;
}

export interface UsageParseResult {
  days: UsageDay[];
  /** 有数据但一行都解析不出时的可读原因；days 非空时为 null。 */
  reason: string | null;
}

export interface UsagePagePayload {
  /** 表格行：每行是单元格文本数组。 */
  rows?: unknown;
  /** 没有表格时的文本行回退。 */
  lines?: unknown;
}

type ColumnKind = "date" | "input" | "output" | "total" | "cost";

function asText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** `2026-12-08` / `2026/12/8` / `2026.12.08` → `2026-12-08`；不是真实日期返回 null。 */
export function normalizeUsageDate(raw: unknown): string | null {
  const text = asText(raw);
  const match = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text);
  if (!match) return null;

  const key = `${match[1]}-${pad(Number(match[2]))}-${pad(Number(match[3]))}`;
  return isDateKey(key) ? key : null;
}

function classifyHeader(raw: string): ColumnKind | null {
  const text = raw.toLowerCase();
  if (/日期|时间|date/.test(text)) return "date";
  if (/费用|金额|成本|花费|消费|cost|charge|amount|price|spend/.test(text)) {
    return "cost";
  }
  if (/输入|input|prompt/.test(text)) return "input";
  if (/输出|output|completion/.test(text)) return "output";
  if (/token|总|合计|用量|usage/.test(text)) return "total";
  return null;
}

function parseIntegerCell(raw: string): number | null {
  const text = raw.replace(/[\s,]/g, "");
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

function parseCostCell(raw: string): number | null {
  const raw2 = raw.trim();
  if (!raw2) return null;
  const hasMoneyHint = /[¥￥元]/.test(raw2);
  const cleaned = raw2.replace(/[¥￥元\s,]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  // 没有货币符号 / 元字的纯整数只可能是 token，不当成费用。
  if (!hasMoneyHint && !cleaned.includes(".")) return null;
  const [yuan, cents = ""] = cleaned.split(".");
  const value = Number(yuan) * 100 + Number(cents.padEnd(2, "0"));
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function addNullable(current: number | null, next: number | null): number | null {
  if (next === null) return current;
  return current === null ? next : current + next;
}

function pushDay(map: Map<string, UsageDay>, day: UsageDay): void {
  const existing = map.get(day.date);
  if (!existing) {
    map.set(day.date, day);
    return;
  }

  const inputTokens = addNullable(existing.inputTokens, day.inputTokens);
  const outputTokens = addNullable(existing.outputTokens, day.outputTokens);
  const totalTokens = addNullable(existing.totalTokens, day.totalTokens);
  map.set(day.date, {
    date: day.date,
    inputTokens,
    outputTokens,
    totalTokens:
      totalTokens ??
      (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null),
    costFen: addNullable(existing.costFen, day.costFen),
  });
}

function headerMap(row: string[]): Map<ColumnKind, number> | null {
  if (row.some((cell) => normalizeUsageDate(cell))) return null;
  const map = new Map<ColumnKind, number>();
  row.forEach((cell, index) => {
    const kind = classifyHeader(cell);
    if (kind && !map.has(kind)) map.set(kind, index);
  });
  if (map.size < 2) return null;
  return map;
}

function parseRow(row: string[], columns: Map<ColumnKind, number> | null): UsageDay | null {
  const dateIndex = columns?.get("date");
  let date: string | null = null;
  if (dateIndex !== undefined) {
    date = normalizeUsageDate(row[dateIndex]);
  }
  if (!date) {
    for (const cell of row) {
      date = normalizeUsageDate(cell);
      if (date) break;
    }
  }
  if (!date) return null;

  const pick = (kind: ColumnKind, parse: (text: string) => number | null): number | null => {
    const index = columns?.get(kind);
    if (index === undefined) return null;
    return parse(asText(row[index]));
  };

  let inputTokens = pick("input", parseIntegerCell);
  let outputTokens = pick("output", parseIntegerCell);
  let totalTokens = pick("total", parseIntegerCell);
  let costFen = pick("cost", parseCostCell);

  if (!columns) {
    // 没有表头时只做保守解析：带 ¥ / 元 / 小数点的算费用；
    // 只有一个纯整数的算总 token。输入 / 输出无法分辨，宁可留空。
    const integers: number[] = [];
    for (let index = 0; index < row.length; index += 1) {
      const cell = asText(row[index]);
      if (!cell || cell === date || normalizeUsageDate(cell)) continue;
      if (costFen === null) {
        const cost = parseCostCell(cell);
        if (cost !== null) {
          costFen = cost;
          continue;
        }
      }
      const integer = parseIntegerCell(cell);
      if (integer !== null) integers.push(integer);
    }
    if (integers.length === 1) totalTokens = integers[0];
    inputTokens = null;
    outputTokens = null;
  }

  if (
    costFen === null &&
    totalTokens === null &&
    inputTokens === null &&
    outputTokens === null
  ) {
    return null;
  }

  return {
    date,
    inputTokens,
    outputTokens,
    totalTokens:
      totalTokens ??
      (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null),
    costFen,
  };
}

function parseTextLine(line: string): UsageDay | null {
  const date = normalizeUsageDate(line);
  if (!date) return null;

  const costMatches = [
    ...line.matchAll(/([¥￥]\s*\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s*元)/g),
  ];
  const costFen =
    costMatches.length > 0
      ? parseCostCell(costMatches[costMatches.length - 1][1])
      : null;

  const integers = [
    ...line.matchAll(/(?<![\d.])\d{1,3}(?:,\d{3})+(?![\d.])/g),
  ].map((match) => parseIntegerCell(match[0]));

  if (costFen === null && integers.length === 0) return null;

  return {
    date,
    inputTokens: null,
    outputTokens: null,
    totalTokens: integers.length > 0 ? integers[integers.length - 1] : null,
    costFen,
  };
}

/**
 * 把桥接读回的表格行 / 文本行解析成逐日用量。
 *
 * 同一天多行（例如按模型拆开的明细）会相加成当天合计；没有任何可读数字的
 * 行丢弃。`days` 为空时给出可读原因，交给同步逻辑记 skipped。
 */
export function parseDeepSeekUsagePage(payload: UsagePagePayload): UsageParseResult {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const normalizedRows: string[][] = rows
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => row.map(asText))
    .filter((row) => row.some((cell) => cell.length > 0));

  const days = new Map<string, UsageDay>();
  let sawHeader = false;

  for (let index = 0; index < normalizedRows.length; index += 1) {
    const row = normalizedRows[index];
    const header = index < 5 ? headerMap(row) : null;
    if (header) {
      sawHeader = true;
      for (const dataRow of normalizedRows.slice(index + 1)) {
        // 后续再遇到表头就停（同页多张表时只读第一张）。
        if (headerMap(dataRow)) break;
        const day = parseRow(dataRow, header);
        if (day) pushDay(days, day);
      }
      break;
    }
  }

  if (!sawHeader) {
    for (const row of normalizedRows) {
      const day = parseRow(row, null);
      if (day) pushDay(days, day);
    }
  }

  if (days.size === 0 && Array.isArray(payload.lines)) {
    for (const line of payload.lines) {
      const text = asText(line);
      if (!text) continue;
      const day = parseTextLine(text);
      if (day) pushDay(days, day);
    }
  }

  const sorted = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  return {
    days: sorted,
    reason:
      sorted.length > 0
        ? null
        : "页面没有读到逐日用量（可能改版或需要登录 platform.deepseek.com）",
  };
}
