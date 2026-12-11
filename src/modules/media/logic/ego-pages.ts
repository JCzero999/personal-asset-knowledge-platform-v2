import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** 生成脚本用 `MEDIA_PAGES:` 行登记这次真正用了哪些页面 / 标签页（ADR-123）。 */
export interface EgoPageRecord {
  platform?: string;
  url?: string;
  page?: string;
  reused?: boolean;
}

/** `data/ops/media-pages.json` 的落盘结构；草稿发布额外带文案 id 与模式。 */
export interface EgoPageRegistryPayload {
  updatedAt: string;
  source: string;
  copyId: string | null;
  mode: string | null;
  pages: Array<{
    platform: string | null;
    url: string | null;
    page: string | null;
    reused: boolean;
  }>;
}

/**
 * 解析 ego lite 输出里的 `MEDIA_PAGES:` 行。
 *
 * ego lite 把脚本里的 `console.log` 写到 stderr，stdout 只留进程自身输出；
 * 所以调用方必须同时传 stdout 与 stderr，只读 stdout 会永远得到空数组。
 * 页面登记失败不影响发布主流程：坏行直接跳过。
 */
export function parseEgoPages(...sources: string[]): EgoPageRecord[] {
  const pages: EgoPageRecord[] = [];
  for (const source of sources) {
    for (const line of source.split(/\r?\n/)) {
      if (!line.startsWith("MEDIA_PAGES:")) continue;
      try {
        const parsed = JSON.parse(line.slice("MEDIA_PAGES:".length)) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === "object") pages.push(item as EgoPageRecord);
          }
        }
      } catch {
        // 页面登记失败不影响发布主流程。
      }
    }
  }
  return pages;
}

/** 生成待落盘的登记内容；没有页面记录时返回 null，不覆盖上一次的有效记录。 */
export function buildEgoPageRegistryPayload(
  pages: EgoPageRecord[],
  source: string,
  meta: { copyId?: string | null; mode?: string | null } = {},
  now: Date = new Date(),
): EgoPageRegistryPayload | null {
  if (pages.length === 0) return null;
  return {
    updatedAt: now.toISOString(),
    source,
    copyId: meta.copyId ?? null,
    mode: meta.mode ?? null,
    pages: pages.map((item) => ({
      platform: item.platform ?? null,
      url: typeof item.url === "string" ? item.url.slice(0, 300) : null,
      page: item.page ?? null,
      reused: item.reused === true,
    })),
  };
}

/** 把这次实际用到的页面写进登记表；不记录页面正文或登录态。 */
export function writeEgoPageRegistry(
  file: string,
  pages: EgoPageRecord[],
  source: string,
  meta: { copyId?: string | null; mode?: string | null } = {},
  now: Date = new Date(),
): EgoPageRegistryPayload | null {
  const payload = buildEgoPageRegistryPayload(pages, source, meta, now);
  if (!payload) return null;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(payload, null, 2), "utf8");
  return payload;
}
