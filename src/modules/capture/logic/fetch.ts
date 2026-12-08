import type {
  CapturePlatform,
  CaptureRunStatus,
  CaptureSourceType,
  ContentFetchReport,
} from "@/lib/content-capture";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";

import { fetchFromPlatform } from "./adapters";
import { weChatEgoFromEnv, type WeChatEgoClient } from "./ego-wechat";
import { FetchCaptureHttpClient, type CaptureHttpClient } from "./http";
import { captureReason, normalizeContentUrl } from "./normalize";
import {
  CAPTURE_LAST_ATTEMPT_KEY,
  insertContentItems,
  readCaptureLastAttempt,
  recordContentFetchRun,
  writeCaptureSetting,
} from "./store";

/**
 * 跑一次内容抓取（ADR-107）。
 *
 * 所有平台错误都收敛成报告：跳过 / 失败写原因，不向页面抛网络异常。
 * 手动抓取有 5 分钟最短间隔；每日调度不走这个冷却。
 */

export const CAPTURE_MIN_GAP_MS = 5 * 60 * 1000;
const MAX_KEYWORD_CHARS = 60;
const MAX_URL_CHARS = 1000;

export interface FetchContentInput {
  platform: CapturePlatform;
  mode: "keyword" | "url";
  keyword?: string;
  url?: string;
  sourceType: CaptureSourceType;
}

export interface FetchContentOptions {
  now?: Date;
  client?: CaptureHttpClient;
  /** 公众号 ego 浏览器客户端；不传则从环境读桥接配置，null 表示显式关闭。 */
  egoClient?: WeChatEgoClient | null;
  trigger?: "manual" | "schedule";
}

export async function fetchContent(
  db: AppDatabase,
  actor: ActorContext,
  input: FetchContentInput,
  options: FetchContentOptions = {},
): Promise<ContentFetchReport> {
  const now = options.now ?? new Date();
  const startedAt = now.toISOString();
  const trigger = options.trigger ?? "manual";
  const client = options.client ?? new FetchCaptureHttpClient();
  const egoClient =
    options.egoClient === undefined ? weChatEgoFromEnv() : options.egoClient;

  const keyword = input.mode === "keyword" ? (input.keyword ?? "").trim() : null;
  const rawUrl = input.mode === "url" ? (input.url ?? "").trim() : null;

  const skippedReport = (
    status: CaptureRunStatus,
    reason: string,
    fetched = 0,
    failed = 0,
  ): ContentFetchReport => {
    const finishedAt = now.toISOString();
    const runId = recordContentFetchRun(db, {
      ownerSub: actor.sub,
      platform: input.platform,
      mode: input.mode,
      sourceType: input.sourceType,
      keyword,
      url: rawUrl,
      status,
      fetched,
      inserted: 0,
      duplicates: 0,
      failed,
      reason,
      startedAt,
      finishedAt,
    });
    return {
      at: finishedAt,
      platform: input.platform,
      mode: input.mode,
      status,
      fetched,
      inserted: 0,
      duplicates: 0,
      failed,
      reason,
      runId,
    };
  };

  if (input.mode === "keyword" && (!keyword || keyword.length > MAX_KEYWORD_CHARS)) {
    return skippedReport(
      "failed",
      keyword ? `关键词请控制在 ${MAX_KEYWORD_CHARS} 字以内` : "关键词是空的",
    );
  }
  if (input.mode === "url" && (!rawUrl || rawUrl.length > MAX_URL_CHARS)) {
    return skippedReport(
      "failed",
      rawUrl ? `链接请控制在 ${MAX_URL_CHARS} 字以内` : "链接是空的",
    );
  }

  if (trigger === "manual") {
    const lastAttempt = readCaptureLastAttempt(db);
    if (lastAttempt) {
      const last = Date.parse(lastAttempt);
      if (!Number.isNaN(last) && now.getTime() - last < CAPTURE_MIN_GAP_MS) {
        return skippedReport("skipped", "距上次抓取不到 5 分钟，先不打扰站点");
      }
    }
  }

  let adapterResult;
  try {
    adapterResult = await fetchFromPlatform(client, {
      platform: input.platform,
      mode: input.mode,
      keyword: keyword ?? undefined,
      url: rawUrl ?? undefined,
      sourceType: input.sourceType,
      ego: egoClient,
    });
  } catch (error) {
    return skippedReport("failed", captureReason(error));
  }

  const canonicalUrl =
    rawUrl !== null ? (normalizeContentUrl(rawUrl)?.url ?? rawUrl) : null;

  // 手动抓取无论成败都记一次尝试时间，避免连续点按钮。
  if (trigger === "manual") {
    writeCaptureSetting(db, actor, CAPTURE_LAST_ATTEMPT_KEY, now.toISOString(), now.toISOString());
  }

  if (adapterResult.items.length === 0) {
    return skippedReport(
      adapterResult.status,
      captureReason(adapterResult.reason ?? "没有抓到条目"),
    );
  }

  const fetchedAt = now.toISOString();
  const inserted = insertContentItems(
    db,
    actor.sub,
    adapterResult.items,
    input.sourceType,
    fetchedAt,
  );

  const reasons: string[] = [];
  if (adapterResult.reason) reasons.push(adapterResult.reason);
  if (inserted.aiNewsDuplicates > 0) {
    reasons.push(`AI 热点已有 ${inserted.aiNewsDuplicates} 条，不重复导入`);
  }

  const status: CaptureRunStatus = adapterResult.status === "partial" ? "partial" : "ok";
  const reason = reasons.length > 0 ? reasons.join("；").slice(0, 300) : null;

  const runId = recordContentFetchRun(db, {
    ownerSub: actor.sub,
    platform: input.platform,
    mode: input.mode,
    sourceType: input.sourceType,
    keyword,
    url: canonicalUrl ?? rawUrl,
    status,
    fetched: adapterResult.items.length,
    inserted: inserted.inserted,
    duplicates: inserted.duplicates + inserted.aiNewsDuplicates,
    failed: 0,
    reason,
    startedAt,
    finishedAt: fetchedAt,
  });

  return {
    at: fetchedAt,
    platform: input.platform,
    mode: input.mode,
    status,
    fetched: adapterResult.items.length,
    inserted: inserted.inserted,
    duplicates: inserted.duplicates + inserted.aiNewsDuplicates,
    failed: 0,
    reason,
    runId,
  };
}
