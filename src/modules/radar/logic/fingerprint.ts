import { stripIdentityText } from "@/lib/identity";

/**
 * 选题雷达的文本规则（ADR-083）。
 *
 * 指纹与现有需求指纹同口径：NFKC、小写、去掉空白与标点；
 * 摘要最多 120 字，只来自列表页标题 / 简介，不是正文。
 */

export const RADAR_SUMMARY_MAX = 120;
export const RADAR_TITLE_MAX = 200;

export function radarFingerprint(text: string): string {
  const normalized = text.normalize("NFKC").toLowerCase();
  const stripped = normalized.replace(/[\s\p{P}\p{S}]+/gu, "");
  const value = stripped || normalized.replace(/\s+/g, " ").trim();
  return (value || "radar").slice(0, RADAR_TITLE_MAX);
}

/** 列表标题：去身份、收敛空白，2–200 字；不合格返回 null。 */
export function normalizeRadarTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = stripIdentityText(raw.replace(/\s+/g, " ")).trim();
  if (text.length < 2 || text.length > RADAR_TITLE_MAX) return null;
  return text;
}

/** 摘要：优先列表简介，没有就用标题；统一去身份并截到 120 字。 */
export function normalizeRadarSummary(title: string, raw: unknown): string {
  const source = typeof raw === "string" && raw.trim() ? raw : title;
  const text = stripIdentityText(source.replace(/\s+/g, " ")).trim();
  return text.slice(0, RADAR_SUMMARY_MAX);
}

/** 只保留字符串 / 数字信号；键与值都截断，避免把页面原文整段塞进库。 */
export function normalizeRadarSignals(raw: unknown): Record<string, string | number> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const label = stripIdentityText(key).replace(/\s+/g, " ").trim().slice(0, 20);
    if (!label) continue;
    if (typeof value === "number" && Number.isFinite(value)) {
      out[label] = value;
      continue;
    }
    if (typeof value !== "string") continue;
    const text = stripIdentityText(value.replace(/\s+/g, " ")).trim().slice(0, 40);
    if (!text) continue;
    out[label] = /^\d+$/.test(text) ? Number(text) : text;
  }
  return out;
}
