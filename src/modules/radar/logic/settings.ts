import { eq } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import {
  RADAR_PLATFORMS,
  type RadarPlatform,
  type RadarSettingsView,
} from "@/lib/radar";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { radarSettings } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  DEFAULT_RADAR_KEYWORDS,
  normalizeRadarKeywords,
  parseStoredRadarKeywords,
} from "./keywords";

/**
 * 选题雷达开关与领域关键词（ADR-083 / ADR-086）。
 *
 * 总开关默认开启（主人 2026-12-07 已批），每个来源再单独开关。
 * 关闭后运营循环不抓，「立即采集」也只返回 skipped，不读公开页面。
 * 关键词留空时退回 v1 的公开首页 feed，不报错。
 */

const DEFAULT_SOURCES: Record<RadarPlatform, boolean> = {
  xiaohongshu: true,
  wechat_mp: true,
  douyin: true,
  bilibili: true,
  wechat_channels: true,
};

export function defaultRadarSettings(ownerSub: string): RadarSettingsView {
  return {
    ownerSub,
    enabled: true,
    sources: { ...DEFAULT_SOURCES },
    keywords: [...DEFAULT_RADAR_KEYWORDS],
    updatedAt: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readRadarSettings(db: AppDatabase, ownerSub: string): RadarSettingsView {
  const row = db
    .select()
    .from(radarSettings)
    .where(eq(radarSettings.ownerSub, ownerSub))
    .get();
  if (!row) return defaultRadarSettings(ownerSub);

  return {
    ownerSub: row.ownerSub,
    enabled: row.enabled,
    sources: {
      xiaohongshu: row.xiaohongshuEnabled,
      wechat_mp: row.wechatMpEnabled,
      douyin: row.douyinEnabled,
      bilibili: row.bilibiliEnabled,
      wechat_channels: row.wechatChannelsEnabled,
    },
    keywords: parseStoredRadarKeywords(row.keywords),
    updatedAt: row.updatedAt,
  };
}

export function isRadarSourceEnabled(
  settings: RadarSettingsView,
  platform: RadarPlatform,
): boolean {
  return settings.enabled && settings.sources[platform];
}

/**
 * 保存开关。只认 `enabled`、`sources` 与 `keywords`；`sources` 里只更新显式
 * 给出的平台，未给出的沿用当前值，避免页面只传一个字段时把其它平台误关。
 * `keywords` 可以传数组或逗号 / 空白分隔的字符串；空数组保存为「退回 feed」。
 */
export function saveRadarSettings(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): RadarSettingsView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = readRadarSettings(db, actor.sub);

  const enabled = body.enabled === undefined ? current.enabled : Boolean(body.enabled);
  const sources = { ...current.sources };
  if (body.sources !== undefined) {
    if (!isRecord(body.sources)) {
      throw new ValidationError("来源开关要是对象", { field: "sources" });
    }
    for (const platform of RADAR_PLATFORMS) {
      const value = body.sources[platform];
      if (value === undefined) continue;
      sources[platform] = Boolean(value);
    }
  }
  const keywords = body.keywords === undefined
    ? current.keywords
    : normalizeRadarKeywords(body.keywords);

  const nowIso = now.toISOString();
  const keywordsJson = JSON.stringify(keywords);
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(radarSettings)
      .values({
        ownerSub: actor.sub,
        enabled,
        keywords: keywordsJson,
        xiaohongshuEnabled: sources.xiaohongshu,
        wechatMpEnabled: sources.wechat_mp,
        douyinEnabled: sources.douyin,
        bilibiliEnabled: sources.bilibili,
        wechatChannelsEnabled: sources.wechat_channels,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: radarSettings.ownerSub,
        set: {
          enabled,
          keywords: keywordsJson,
          xiaohongshuEnabled: sources.xiaohongshu,
          wechatMpEnabled: sources.wechat_mp,
          douyinEnabled: sources.douyin,
          bilibiliEnabled: sources.bilibili,
          wechatChannelsEnabled: sources.wechat_channels,
          updatedAt: nowIso,
        },
      })
      .run();

    writeAudit(database, {
      actor,
      action: "radar.settings.update",
      targetType: "radar_settings",
      targetId: actor.sub,
      detail: { enabled, sources, keywords },
      createdAt: nowIso,
    });
  });

  return readRadarSettings(db, actor.sub);
}
