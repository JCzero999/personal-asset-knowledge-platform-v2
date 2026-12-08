/**
 * 抖音创作中心作品数据的解析与标题匹配（ADR-094）。
 *
 * 桥接只把内容管理列表卡片里的原始文本带回来：卡片标题按钮的文本
 * （通常是「标题 + 正文首行 + 话题」）、卡片全文、发布日期文本。
 * 这里负责把文本里的播放 / 点赞 / 评论 / 分享 / 收藏解析成数字，
 * 并按标题把行对回 `media_copies`。
 *
 * 不猜：
 * - 数字只认「标签后紧跟数字」的结构，读不到返回 null；
 * - 标题精确匹配，或列表文本以标题开头且边界是标点 / 空白 / 话题符号；
 * - 0 条命中、多条同名、同一条列表行对上多个作品都跳过并写原因。
 */

export const DOUYIN_MANAGE_URL =
  "https://creator.douyin.com/creator-micro/content/manage";

/** 桥接在页面里读到的原始卡片。 */
export interface DouyinManageRawRow {
  /** 标题按钮的文本：标题 + 正文首行 + 话题。 */
  titleText: string;
  /** 卡片全文，用来按标签取值。 */
  text: string;
  /** 页面上的发布日期文本，读不到为 null。 */
  dateText?: string | null;
}

export interface DouyinManageRow {
  displayTitle: string;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  /** 完播率 0–1；列表通常只显示「划走率」，读不到为 null，不估算。 */
  completionRate: number | null;
}

export interface DouyinMetricWork {
  id: string;
  title: string;
}

export type DouyinMetricStatus = "ok" | "skipped" | "failed";

export interface DouyinMetricMatch {
  id: string;
  status: DouyinMetricStatus;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  /** 完播率 0–1；列表没有时为 null。 */
  completionRate: number | null;
  publishedAt: string | null;
  reason: string | null;
}

const COUNT_UNITS: Record<string, number> = {
  万: 10_000,
  亿: 100_000_000,
  w: 10_000,
  W: 10_000,
};

/**
 * 解析列表里的计数文本，例如 `7`、`1,234`、`10.5万`、`1.2亿`。
 * 不是纯数字 + 可选单位时返回 null，不把百分比 / 日期当成计数。
 */
export function parseDouyinCount(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/,/g, "").replace(/\s+/g, "").trim();
  if (!text) return null;
  const match = text.match(/^(\d+(?:\.\d+)?)(万|亿|w|W)?$/);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = match[2] ? COUNT_UNITS[match[2]] ?? 1 : 1;
  return Math.max(0, Math.round(value * unit));
}

/** `2026年12月08日 09:12` → `2026-12-08`；其他格式保留原文，读不到 null。 */
export function parseDouyinDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const full = text.match(/(20\d{2})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/);
  if (full) {
    const [, year, month, day] = full;
    return `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
  }
  return text.slice(0, 40);
}

/** 归一化标题：NFKC、首尾去空白、内部连续空白压成一个空格。 */
export function normalizeDouyinTitle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function extractMetric(text: string, labels: string[]): number | null {
  const pattern = new RegExp(
    `(?:${labels.join("|")})\\s*[:：]?\\s*(\\d[\\d,]*(?:\\.\\d+)?\\s*(?:万|亿|w|W)?)`,
  );
  const match = text.match(pattern);
  if (!match) return null;
  return parseDouyinCount(match[1] ?? null);
}

/**
 * 只读「完播率 xx%」并转成 0–1。列表里的「划走率」「文案展开率」不是完播率，
 * 不能被当成同一个数；读不到返回 null，不用 100% - 划走率去估算。
 */
export function parseDouyinCompletionRate(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const match = raw.match(/(?:完播率|完播)\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)\s*%/);
  if (!match) return null;
  const percent = Number(match[1]);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  return Math.round((percent / 100) * 10_000) / 10_000;
}

/** 从整张卡片文本里找完播率标签。 */
function extractCompletionRate(text: string): number | null {
  return parseDouyinCompletionRate(text);
}

/** 把桥接读到的原始卡片变成结构化行；标题或全文为空的卡片丢弃。 */
export function parseDouyinManageRows(
  rawRows: DouyinManageRawRow[],
): DouyinManageRow[] {
  const rows: DouyinManageRow[] = [];
  for (const raw of rawRows) {
    const displayTitle = normalizeDouyinTitle(raw?.titleText);
    const text = typeof raw?.text === "string" ? raw.text : "";
    if (!displayTitle || !text) continue;
    rows.push({
      displayTitle,
      publishedAt: parseDouyinDate(raw.dateText ?? text),
      views: extractMetric(text, ["播放量", "播放"]),
      likes: extractMetric(text, ["点赞"]),
      comments: extractMetric(text, ["评论"]),
      shares: extractMetric(text, ["分享"]),
      collects: extractMetric(text, ["收藏"]),
      completionRate: extractCompletionRate(text),
    });
  }
  return rows;
}

/**
 * 列表标题和作品标题是否算同一条。
 *
 * 抖音列表把标题、正文首行和话题拼在标题按钮里，所以允许「以标题开头」，
 * 但标题后面必须紧接结尾、空白或标点 / 话题符号；紧接着字母、数字或汉字
 * 说明是另一个更长的标题，不算匹配（例如「简历」不能匹配「简历修改」）。
 */
export function douyinTitleMatches(displayTitle: string, title: string): boolean {
  const display = normalizeDouyinTitle(displayTitle);
  const wanted = normalizeDouyinTitle(title);
  if (!display || !wanted) return false;
  if (display === wanted) return true;
  if (!display.startsWith(wanted)) return false;
  const next = display.slice(wanted.length, wanted.length + 1);
  if (!next) return true;
  return /[\s。．.,，、:：;；!！?？|·\-—_/#（(【\[]/.test(next);
}

function hasAnyMetric(row: DouyinManageRow): boolean {
  return (
    row.views !== null ||
    row.likes !== null ||
    row.comments !== null ||
    row.shares !== null ||
    row.collects !== null ||
    row.completionRate !== null
  );
}

/**
 * 按标题把作品对回列表行。
 *
 * 每个作品最多命中一条行；0 条、多条、或同一行被多个作品命中都记 skipped。
 * 命中但五个计数全空按 skipped（页面可能改版），不写全 0 的假数据。
 */
export function matchDouyinWorks(
  works: DouyinMetricWork[],
  rows: DouyinManageRow[],
): DouyinMetricMatch[] {
  const matches = works.map((work) => {
    const candidates = rows
      .map((row, index) => ({ row, index }))
      .filter((item) => douyinTitleMatches(item.row.displayTitle, work.title));
    return { work, candidates };
  });

  const rowOwners = new Map<number, number[]>();
  for (const [workIndex, match] of matches.entries()) {
    if (match.candidates.length !== 1) continue;
    const rowIndex = match.candidates[0]!.index;
    const owners = rowOwners.get(rowIndex) ?? [];
    owners.push(workIndex);
    rowOwners.set(rowIndex, owners);
  }

  return matches.map(({ work, candidates }) => {
    const base = {
      id: work.id,
      views: null,
      likes: null,
      comments: null,
      shares: null,
      collects: null,
      completionRate: null,
      publishedAt: null,
    };

    if (candidates.length === 0) {
      return {
        ...base,
        status: "skipped" as const,
        reason: `创作中心列表里没有同名作品「${work.title}」`,
      };
    }
    if (candidates.length > 1) {
      return {
        ...base,
        status: "skipped" as const,
        reason: `创作中心列表里有 ${candidates.length} 条同名作品「${work.title}」，无法确定是哪一条`,
      };
    }

    const rowIndex = candidates[0]!.index;
    if ((rowOwners.get(rowIndex) ?? []).length > 1) {
      return {
        ...base,
        status: "skipped" as const,
        reason: "同一条列表行匹配到多个作品，标题可能重复，无法确定",
      };
    }

    const row = candidates[0]!.row;
    if (!hasAnyMetric(row)) {
      return {
        ...base,
        status: "skipped" as const,
        reason: "读到同名作品，但列表没有播放 / 点赞 / 评论 / 分享 / 收藏数（可能改版）",
        publishedAt: row.publishedAt,
      };
    }

    return {
      id: work.id,
      status: "ok" as const,
      views: row.views,
      likes: row.likes,
      comments: row.comments,
      shares: row.shares,
      collects: row.collects,
      completionRate: row.completionRate,
      publishedAt: row.publishedAt,
      reason: null,
    };
  });
}
