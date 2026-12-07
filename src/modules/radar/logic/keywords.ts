import { eq } from "drizzle-orm";

import type { RadarPlatform } from "@/lib/radar";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";

import { RADAR_KEYWORD_MAX, normalizeRadarKeyword } from "./adapters";

/**
 * 选题雷达的领域关键词（ADR-086）。
 *
 * 关键词按数组存在 `radar_settings.keywords`；数组为空表示「不搜索」，
 * 退回 v1 的公开首页 / 热点 feed。轮换索引单独存在通用 `settings` 表：
 * 每个来源一条 `radar:keyword_index:<platform>`，成功读到一页后 +1。
 * 跳过的轮次不前进，登录态恢复后仍从同一个词继续。
 */

export const DEFAULT_RADAR_KEYWORDS = [
  "简历",
  "求职",
  "转行",
  "面试",
  "应届",
] as const;

/** 设置上限，避免把一整段文案当成关键词列表。 */
export const RADAR_KEYWORDS_MAX = 20;

export function normalizeRadarKeywords(raw: unknown): string[] {
  const values = typeof raw === "string"
    ? raw.split(/[\s,，、;；]+/u)
    : Array.isArray(raw)
      ? raw
      : [];

  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const text = normalizeRadarKeyword(value).slice(0, RADAR_KEYWORD_MAX);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= RADAR_KEYWORDS_MAX) break;
  }
  return out;
}

/** 从数据库里的 JSON 文本解析；列不存在 / 解析失败时落到默认关键词。 */
export function parseStoredRadarKeywords(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [...DEFAULT_RADAR_KEYWORDS];
  try {
    return normalizeRadarKeywords(JSON.parse(raw) as unknown);
  } catch {
    return [...DEFAULT_RADAR_KEYWORDS];
  }
}

/** 轮换：第 index 轮取第 index 个词，走完一轮回到开头。 */
export function pickRadarKeyword(
  keywords: readonly string[],
  index: number,
): string | null {
  if (keywords.length === 0) return null;
  const safe = Number.isFinite(index) ? Math.trunc(index) : 0;
  const offset = ((safe % keywords.length) + keywords.length) % keywords.length;
  return keywords[offset] ?? null;
}

export function radarKeywordIndexKey(platform: RadarPlatform): string {
  return `radar:keyword_index:${platform}`;
}

export function readRadarKeywordIndex(
  db: AppDatabase,
  platform: RadarPlatform,
): number {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, radarKeywordIndexKey(platform)))
    .get();
  const parsed = Number.parseInt((row?.value ?? "").trim(), 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/** 成功读到一页后前进一位；跳过 / 失败不调用。 */
export function advanceRadarKeywordIndex(
  db: AppDatabase,
  platform: RadarPlatform,
  actorSub: string,
  now: Date = new Date(),
): number {
  const next = readRadarKeywordIndex(db, platform) + 1;
  const values = {
    key: radarKeywordIndexKey(platform),
    valueEncrypted: String(next),
    updatedAt: now.toISOString(),
    updatedBy: actorSub,
  };
  db.insert(settings)
    .values(values)
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: values.valueEncrypted,
        updatedAt: values.updatedAt,
        updatedBy: values.updatedBy,
      },
    })
    .run();
  return next;
}
