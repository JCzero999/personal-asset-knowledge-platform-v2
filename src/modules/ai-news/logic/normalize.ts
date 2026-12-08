import { createHash } from "node:crypto";

import { isAiNewsCategory, type AiNewsCategory } from "@/lib/ai-news";
import { sanitizePublicUrl, stripIdentityText } from "@/lib/identity";

/**
 * AIHOT 条目的收敛规则（ADR-102）。
 *
 * 接口是公开只读 JSON，字段仍当作外部输入：标题、摘要、来源、分类与链接
 * 都可能缺失或格式不对。这里只保留能落到页面上的字段，不合法就丢弃，
 * 不猜测正文、不补假数据。分类优先用站点自带 slug；没有才按关键词粗分，
 * 并标记 inferred。
 */

export const AI_NEWS_TITLE_MAX = 300;
export const AI_NEWS_SUMMARY_MAX = 600;
export const AI_NEWS_SOURCE_MAX = 200;
export const AI_NEWS_RAW_MAX = 190_000;

export interface NormalizedAiNewsItem {
  externalId: string | null;
  url: string;
  aihotUrl: string;
  storyUrl: string | null;
  title: string;
  titleHash: string;
  summary: string;
  sourceName: string | null;
  category: AiNewsCategory;
  categoryInferred: boolean;
  score: number | null;
  hotRank: number | null;
  hotSignalCount: number | null;
  hotSourceCount: number | null;
  isSelected: boolean;
  isHot: boolean;
  publishedAt: string | null;
  discoveredAt: string | null;
  rawJson: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** 标题：去身份、收敛空白，1–300 字。 */
export function normalizeAiNewsTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = stripIdentityText(raw.replace(/\s+/g, " ")).trim();
  if (text.length < 1 || text.length > AI_NEWS_TITLE_MAX) return null;
  return text;
}

/** 摘要：AIHOT 的中文摘要，不是原文全文；去身份并截到 600 字。 */
export function normalizeAiNewsSummary(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return stripIdentityText(raw.replace(/\s+/g, " ")).trim().slice(0, AI_NEWS_SUMMARY_MAX);
}

/** 来源站点 / 栏目名：去 @ 账号、邮箱和链接，最多 200 字。 */
export function normalizeAiNewsSource(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = stripIdentityText(raw.replace(/\s+/g, " "))
    .replace(/\(\s*\)|（\s*）/g, "")
    .trim();
  return text ? text.slice(0, AI_NEWS_SOURCE_MAX) : null;
}

/** 时间：只接受能被 Date 解析的值，统一存 UTC ISO。 */
export function normalizeAiNewsTime(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** NFKC + 小写 + 去空白与标点后的 SHA-256，用于同题去重。 */
export function aiNewsTitleHash(title: string): string {
  const normalized = title.normalize("NFKC").toLowerCase();
  const stripped = normalized.replace(/[\s\p{P}\p{S}]+/gu, "");
  const value = stripped || normalized.replace(/\s+/g, " ").trim() || title;
  return createHash("sha256").update(value).digest("hex");
}

const CATEGORY_KEYWORDS: Array<{ category: AiNewsCategory; pattern: RegExp }> = [
  {
    category: "paper",
    pattern: /论文|研究|arXiv|arxiv|基准|benchmark|评测|数据集|训练方法|技术报告/,
  },
  {
    category: "tip",
    pattern: /教程|指南|实践|如何|提示词|工作流|入门|技巧|方法论|上手/,
  },
  {
    category: "ai-models",
    pattern: /模型|权重|参数|开源|推理|上下文|大模型|MoE|多模态|基座/,
  },
  {
    category: "industry",
    pattern: /融资|收购|合并|合作|起诉|诉讼|监管|政策|立法|裁员|估值|营收|市场|投资|芯片|算力|白皮书|国会/,
  },
  {
    category: "ai-products",
    pattern: /上线|推出|新功能|产品|应用|App|工具|插件|订阅|改版|发布|更新/,
  },
  {
    category: "opinion",
    pattern: /观点|认为|评论|访谈|警告|呼吁|预测|争议|反思|批评|看好|看衰/,
  },
];

/** 站点分类缺省时的本地粗分；只用于展示标注，不改变原文。 */
export function inferAiNewsCategory(text: string): AiNewsCategory {
  for (const entry of CATEGORY_KEYWORDS) {
    if (entry.pattern.test(text)) return entry.category;
  }
  return "other";
}

export function normalizeAiNewsCategory(
  raw: unknown,
  fallbackText: string,
): { category: AiNewsCategory; inferred: boolean } {
  if (isAiNewsCategory(raw)) return { category: raw, inferred: false };
  return { category: inferAiNewsCategory(fallbackText), inferred: true };
}

function normalizeInteger(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function linksOf(raw: Record<string, unknown>): Record<string, unknown> {
  return isRecord(raw.links) ? raw.links : {};
}

function sourceOf(raw: Record<string, unknown>): Record<string, unknown> {
  return isRecord(raw.source) ? raw.source : {};
}

function publicUrlOrNull(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const parsed = sanitizePublicUrl(raw);
  return parsed.ok ? parsed.url : null;
}

function externalIdOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  return text && text.length <= 100 ? text : null;
}

function rawJsonOf(raw: unknown): string {
  try {
    const text = JSON.stringify(raw);
    return text.length <= AI_NEWS_RAW_MAX ? text : "{}";
  } catch {
    return "{}";
  }
}

/** 精选条目（/api/v1/items）。原文链接不可用时退回 AIHOT 站内阅读页。 */
export function normalizeSelectedItem(raw: unknown): NormalizedAiNewsItem | null {
  if (!isRecord(raw)) return null;
  const title = normalizeAiNewsTitle(raw.title);
  if (!title) return null;

  const links = linksOf(raw);
  const aihotUrl = publicUrlOrNull(links.aihot);
  const originalUrl = publicUrlOrNull(links.original);
  const url = originalUrl ?? aihotUrl;
  if (!url || !aihotUrl) return null;

  const category = normalizeAiNewsCategory(raw.category, `${title} ${textOf(raw.summary)}`);
  return {
    externalId: externalIdOf(raw.id),
    url,
    aihotUrl,
    storyUrl: publicUrlOrNull(links.story),
    title,
    titleHash: aiNewsTitleHash(title),
    summary: normalizeAiNewsSummary(raw.summary),
    sourceName: normalizeAiNewsSource(sourceOf(raw).name),
    category: category.category,
    categoryInferred: category.inferred,
    score: normalizeInteger(raw.score, 0, 100),
    hotRank: null,
    hotSignalCount: null,
    hotSourceCount: null,
    isSelected: true,
    isHot: false,
    publishedAt: normalizeAiNewsTime(raw.publishedAt),
    discoveredAt: normalizeAiNewsTime(raw.discoveredAt),
    rawJson: rawJsonOf(raw),
  };
}

/** 热榜条目（/api/v1/hot-topics）。接口不返回热度值，只返回名次与信号数。 */
export function normalizeHotItem(raw: unknown): NormalizedAiNewsItem | null {
  if (!isRecord(raw)) return null;
  const title = normalizeAiNewsTitle(raw.title);
  if (!title) return null;

  const links = linksOf(raw);
  const aihotUrl = publicUrlOrNull(links.aihot);
  const originalUrl = publicUrlOrNull(links.original);
  const url = originalUrl ?? aihotUrl;
  if (!url || !aihotUrl) return null;

  const category = normalizeAiNewsCategory(null, title);
  return {
    externalId: externalIdOf(raw.id),
    url,
    aihotUrl,
    storyUrl: publicUrlOrNull(links.story),
    title,
    titleHash: aiNewsTitleHash(title),
    summary: "",
    sourceName: normalizeAiNewsSource(sourceOf(raw).name),
    category: category.category,
    categoryInferred: true,
    score: null,
    hotRank: normalizeInteger(raw.rank, 1, 1000),
    hotSignalCount: normalizeInteger(raw.signalCount, 0, 1_000_000),
    hotSourceCount: normalizeInteger(raw.sourceCount, 0, 1_000_000),
    isSelected: false,
    isHot: true,
    publishedAt: normalizeAiNewsTime(raw.latestAt),
    discoveredAt: null,
    rawJson: rawJsonOf(raw),
  };
}
