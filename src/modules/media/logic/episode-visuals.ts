import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { and, desc, eq } from "drizzle-orm";

import type { AppDatabase } from "@/server/db/client";
import { mediaEpisodes } from "@/server/db/schema";

/**
 * 知识包在自媒体运营里生成过的视觉图（ADR-077 产物）。
 *
 * 视频合成只读这些 PNG：cover / viewpoint / evidence / application / summary
 *（旧清单里的 flow / data 也兼容）。文件缺失、清单损坏或路径越界
 * 时返回空数组，由合成链路改用渐变占位，不影响其它内容。
 *
 * 这是 media 模块对外的只读能力，经 `src/shared/contracts/media-visuals.ts`
 * 暴露；video 模块不直接碰 media 的表。
 */

export interface EpisodeVisualAsset {
  episodeId: string;
  kind: string;
  /** 仓库相对路径，正斜杠分隔。 */
  path: string;
  width: number | null;
  height: number | null;
}

const VISUAL_ROOT = path.posix.join("data", "ops", "media-assets", "episodes");
const KIND_PRIORITY: Record<string, number> = {
  cover: 0,
  viewpoint: 1,
  evidence: 2,
  application: 3,
  summary: 4,
  // 旧版清单的图型仍可读，保证历史知识包的视频合成不因升级断掉。
  flow: 5,
  data: 6,
  quote: 7,
};

interface ManifestAsset {
  kind?: unknown;
  path?: unknown;
  width?: unknown;
  height?: unknown;
}

function readManifest(episodeId: string, rootDir: string): EpisodeVisualAsset[] {
  const manifestPath = path.join(rootDir, VISUAL_ROOT.split("/").join(path.sep), episodeId, "manifest.json");
  if (!existsSync(manifestPath)) return [];
  let parsed: { assets?: unknown };
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { assets?: unknown };
  } catch {
    return [];
  }
  if (!Array.isArray(parsed.assets)) return [];

  const assets: EpisodeVisualAsset[] = [];
  for (const raw of parsed.assets as ManifestAsset[]) {
    const kind = typeof raw.kind === "string" ? raw.kind : "";
    // cover-wechat 是 2.35:1 横幅，不适合竖屏视频；只取三张竖 / 方图。
    if (!(kind in KIND_PRIORITY)) continue;
    const relative = typeof raw.path === "string" ? raw.path.replace(/\\/g, "/") : "";
    if (!relative) continue;
    const normalized = path.posix.normalize(relative);
    if (!normalized.startsWith(`${VISUAL_ROOT}/`)) continue;
    const absolute = path.join(rootDir, normalized.split("/").join(path.sep));
    if (!existsSync(absolute)) continue;
    try {
      if (!statSync(absolute).isFile()) continue;
    } catch {
      continue;
    }
    assets.push({
      episodeId,
      kind,
      path: normalized,
      width: typeof raw.width === "number" ? raw.width : null,
      height: typeof raw.height === "number" ? raw.height : null,
    });
  }
  return assets;
}

/**
 * 找一个生成知识包在运营侧用过的全部视觉图。
 * 同一份包可能有多期；按创建时间从新到旧取，每个路径只保留一次。
 */
export function listPackEpisodeVisuals(
  db: AppDatabase,
  ownerSub: string,
  packId: string,
  rootDir = process.cwd(),
): EpisodeVisualAsset[] {
  if (!packId) return [];
  const episodes = db
    .select({ id: mediaEpisodes.id })
    .from(mediaEpisodes)
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaEpisodes.sourceKind, "pack"),
        eq(mediaEpisodes.sourceId, packId),
      ),
    )
    .orderBy(desc(mediaEpisodes.createdAt), desc(mediaEpisodes.id))
    .limit(10)
    .all();

  const seen = new Set<string>();
  const assets: EpisodeVisualAsset[] = [];
  for (const episode of episodes) {
    for (const asset of readManifest(episode.id, rootDir)) {
      if (seen.has(asset.path)) continue;
      seen.add(asset.path);
      assets.push(asset);
    }
  }
  return assets.sort(
    (a, b) => (KIND_PRIORITY[a.kind] ?? 9) - (KIND_PRIORITY[b.kind] ?? 9),
  );
}
