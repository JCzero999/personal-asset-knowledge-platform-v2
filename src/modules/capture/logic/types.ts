import type { CapturePlatform, CaptureSourceType } from "@/lib/content-capture";

/**
 * 采集器的统一中间形状（ADR-107）。
 *
 * 适配器只产出这个结构；落库、去重与运行记录由 store / fetch 负责。
 * `raw` 只放白名单元数据，不放整段 HTML 或接口响应。
 */
export interface NormalizedContentDraft {
  platform: CapturePlatform;
  url: string;
  urlKey: string;
  title: string;
  author: string | null;
  publishedAt: string | null;
  summary: string;
  bodyText: string;
  category: string | null;
  tags: string[];
  raw: Record<string, unknown>;
}

export type AdapterResult =
  | {
      status: "ok" | "partial";
      items: NormalizedContentDraft[];
      reason: string | null;
    }
  | {
      status: "skipped" | "failed";
      items: NormalizedContentDraft[];
      reason: string;
    };

export interface CaptureFetchContext {
  keyword?: string;
  url?: string;
  sourceType: CaptureSourceType;
}

/** 按字符（不是 UTF-16 码元）截断，避免把 emoji 劈成半个。 */
export function capChars(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

export function snippet(value: string, max: number): string {
  return capChars(value.replace(/\s+/g, " ").trim(), max);
}
