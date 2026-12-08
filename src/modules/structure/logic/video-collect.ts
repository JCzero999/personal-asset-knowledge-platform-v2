import { ValidationError } from "@/domain/errors";
import { localDateKey } from "@/lib/commerce";
import {
  STRUCTURE_PLATFORM_LABEL,
  type StructurePlatformId,
} from "@/lib/structures";
import { readRadarSettings } from "@/modules/radar";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { writeAudit } from "@/server/services/audit-service";

import {
  aggregateStatus,
  emptyResult,
  platformLastAttemptAt,
  platformRoundsToday,
  recordRun,
  safeReason,
  structureBridgeFromEnv,
  STRUCTURE_DAILY_ROUNDS,
  STRUCTURE_MIN_GAP_MS,
  StructureBridgeUnavailableError,
  type StructureBridge,
  type StructureCollectReport,
  type StructureRunPlatformResult,
} from "./collect";
import {
  advanceStructureKeywordIndex,
  pickStructureKeyword,
  readStructureKeywordIndex,
  readStructureSettings,
} from "./settings";
import { insertVideoStructureSamples } from "./samples";

/**
 * 爆款视频结构对标采集（ADR-104）。
 *
 * 按雷达关键词在抖音 / 小红书 / 视频号 / B站的公开搜索页找「低粉高赞」
 * 样本，只读列表里公开可见的标题、作者粉丝量、点赞、时长、链接与发布
 * 时间。不下载视频、不搬运、不登录他人账号、不高频请求；平台拦截就记
 * skipped 并降级为手工录入，不硬闯风控。
 *
 * 自动能得到的结构特征（时长、赞粉比、话题）直接填；钩子类型、分镜数、
 * 字幕风格留空，等人工补全并确认后才能参与模板归纳。
 */

export const STRUCTURE_VIDEO_SEARCH_PLATFORMS = [
  "douyin",
  "xiaohongshu",
  "wechat_channels",
  "bilibili",
] as const satisfies readonly StructurePlatformId[];

export const STRUCTURE_VIDEO_MAX_SAMPLES = 5;

export interface CollectVideoStructureOptions {
  bridge?: StructureBridge | null;
  now?: Date;
  platform: StructurePlatformId;
  keyword?: string;
}

function assertVideoPlatform(platform: unknown): StructurePlatformId {
  if (
    platform === "douyin" ||
    platform === "xiaohongshu" ||
    platform === "wechat_channels" ||
    platform === "bilibili"
  ) {
    return platform;
  }
  throw new ValidationError("视频样本平台只能是抖音、视频号、小红书或 B站", {
    field: "platform",
  });
}

function buildReport(
  nowIso: string,
  batchId: string,
  results: StructureRunPlatformResult[],
  tallied: { inserted: number; duplicates: number; filtered: number },
  rateLimited: number,
): StructureCollectReport {
  return {
    at: nowIso,
    trigger: "manual",
    batchId,
    inserted: tallied.inserted,
    duplicates: tallied.duplicates,
    filtered: tallied.filtered,
    rateLimited,
    status: aggregateStatus(results),
    platforms: results,
  };
}

export async function collectVideoStructureSamples(
  db: AppDatabase,
  actor: ActorContext,
  options: CollectVideoStructureOptions,
): Promise<StructureCollectReport> {
  const platform = assertVideoPlatform(options.platform);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = localDateKey(now);
  const batchId = `video-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const settings = readStructureSettings(db);
  const radarSettings = readRadarSettings(db, actor.sub);
  const keyword =
    (typeof options.keyword === "string" && options.keyword.trim().slice(0, 40)) ||
    (radarSettings.keywords.length > 0
      ? pickStructureKeyword(
          radarSettings.keywords,
          readStructureKeywordIndex(db, platform),
        )
      : null);
  const bridge =
    options.bridge === undefined ? structureBridgeFromEnv() : options.bridge;
  const results: StructureRunPlatformResult[] = [];
  const tallied = { inserted: 0, duplicates: 0, filtered: 0 };
  let rateLimited = 0;

  if (platformRoundsToday(db, actor.sub, platform, today) >= STRUCTURE_DAILY_ROUNDS) {
    const reason = `今天 ${STRUCTURE_PLATFORM_LABEL[platform]} 已经抓过 ${STRUCTURE_DAILY_ROUNDS} 轮，明天再抓`;
    results.push(emptyResult(platform, keyword, "skipped", reason, true));
    rateLimited += 1;
    return finish();
  }
  const last = platformLastAttemptAt(db, actor.sub, platform);
  if (last !== null && now.getTime() - last < STRUCTURE_MIN_GAP_MS) {
    const reason = "距上次抓取不到 60 秒，等一会儿再试";
    results.push(emptyResult(platform, keyword, "skipped", reason, true));
    rateLimited += 1;
    return finish();
  }
  if (!bridge) {
    results.push(
      emptyResult(platform, keyword, "skipped", "没有配置本机桥接，先启动 npm run media:bridge"),
    );
    return finish();
  }

  let response;
  try {
    response = await bridge.videoCollect({
      platform,
      mode: "video",
      ...(keyword ? { keyword } : {}),
      maxSamples: STRUCTURE_VIDEO_MAX_SAMPLES,
      minLikes: settings.minLikes,
      minPlays: settings.minPlays,
    });
  } catch (error) {
    const unavailable = error instanceof StructureBridgeUnavailableError;
    const reason = unavailable
      ? "连不上本机桥接，先启动 npm run media:bridge"
      : safeReason(error instanceof Error ? error.message : String(error)) ?? "桥接返回失败";
    results.push(emptyResult(platform, keyword, unavailable ? "skipped" : "failed", reason));
    return finish();
  }

  const items = Array.isArray(response.items) ? response.items : [];
  if (!response.ok || response.skipped) {
    const reason =
      safeReason(response.reason) ??
      (response.skipped ? "页面要求登录 / 验证或没有读到公开样本" : "桥接返回失败");
    results.push(
      emptyResult(platform, keyword, response.skipped ? "skipped" : "failed", reason),
    );
    return finish();
  }

  const inserted = insertVideoStructureSamples(
    db,
    actor.sub,
    platform,
    batchId,
    items.slice(0, STRUCTURE_VIDEO_MAX_SAMPLES),
    nowIso,
    { keyword },
  );
  if (keyword) advanceStructureKeywordIndex(db, platform, actor.sub, now);
  tallied.inserted = inserted.inserted;
  tallied.duplicates = inserted.duplicates;
  tallied.filtered = inserted.filtered;
  const reason =
    items.length === 0
      ? `页面没有读到公开视频样本${keyword ? `（关键词：${keyword}）` : ""}（可能改版、需要登录或触发验证）`
      : null;
  results.push({
    platform,
    source: "search",
    status: "ok",
    keyword,
    found: items.length,
    inserted: inserted.inserted,
    duplicates: inserted.duplicates,
    filtered: inserted.filtered,
    rateLimited: false,
    reason,
  });
  return finish();

  function finish(): StructureCollectReport {
    const report = buildReport(nowIso, batchId, results, tallied, rateLimited);
    recordRun(db, actor.sub, {
      batchId,
      status: report.status,
      results,
      rateLimited,
      reason:
        results.every((item) => item.status === "skipped")
          ? "所有来源都跳过，看每个来源的原因；可改用手工录入样本"
          : null,
      startedAt: nowIso,
      finishedAt: nowIso,
    });
    writeAudit(db, {
      actor,
      action: "structure.collect.video",
      targetType: "structure_run",
      targetId: batchId,
      detail: {
        platform,
        keyword,
        inserted: report.inserted,
        duplicates: report.duplicates,
        filtered: report.filtered,
        status: report.status,
      },
      createdAt: nowIso,
    });
    return report;
  }
}
