import { desc, eq, gte, lt, and } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import { stripIdentityText } from "@/lib/identity";
import {
  STRUCTURE_PLATFORM_LABEL,
  type StructurePlatformId,
} from "@/lib/structures";
import { readRadarSettings } from "@/modules/radar";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { structureRuns, structureSamples } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  insertStructureSamples,
  toSampleView,
  type StructureBridgeSample,
  type StructureSampleView,
  type StructureVideoBridgeSample,
} from "./samples";
import {
  advanceStructureKeywordIndex,
  pickStructureKeyword,
  readStructureKeywordIndex,
  readStructureSettings,
} from "./settings";
import { parseWechatArticleUrl } from "./url-policy";

/**
 * 结构样本采集（ADR-091）。
 *
 * 小红书 / 抖音 / B站：复用选题雷达的公开搜索页适配器，按领域关键词找
 * 「数据好的」一批，每源每轮最多 3 条；再由桥接打开条目页算结构统计。
 * 公众号：公开搜索引擎 `site:mp.weixin.qq.com <词>` 与主人粘贴的公开文章
 * 链接两条路；不读微信后台、不登录、不抓私域。
 *
 * 限速：同一平台两轮间隔 ≥60 秒，每天每个平台 ≤3 轮；被限速拦下的轮次
 * 不消耗额度。登录失效 / 验证码 / 页面改版一律 skipped 并记原因。
 */

export const STRUCTURE_MIN_GAP_MS = 60_000;
export const STRUCTURE_DAILY_ROUNDS = 3;
export const STRUCTURE_MAX_SAMPLES_PER_SOURCE = 3;
export const STRUCTURE_SEARCH_PLATFORMS = [
  "xiaohongshu",
  "douyin",
  "wechat_mp",
  "bilibili",
] as const satisfies readonly StructurePlatformId[];

export interface StructureCollectRequest {
  platform: StructurePlatformId;
  keyword?: string;
  maxSamples: number;
  minLikes: number;
  minPlays: number;
}

export interface StructureVideoCollectRequest extends StructureCollectRequest {
  /** 视频采集只按公开页面可见元数据，不打开他人主页。 */
  mode: "video";
}

export interface StructureCollectBridgeResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  items?: StructureBridgeSample[];
}

export interface StructureVideoCollectBridgeResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  items?: StructureVideoBridgeSample[];
}

export interface StructureArticleRequest {
  url: string;
}

export interface StructureBridge {
  collect(request: StructureCollectRequest): Promise<StructureCollectBridgeResult>;
  videoCollect(
    request: StructureVideoCollectRequest,
  ): Promise<StructureVideoCollectBridgeResult>;
  article(request: StructureArticleRequest): Promise<StructureCollectBridgeResult>;
}

/** 连不上本机桥接：环境不可用，记 skipped，不当成代码失败。 */
export class StructureBridgeUnavailableError extends Error {}

export class HttpStructureBridge implements StructureBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 300_000,
  ) {}

  private async post(path: string, body: unknown): Promise<StructureCollectBridgeResult> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new StructureBridgeUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const payload = (await response.json().catch(() => null)) as
      | (StructureCollectBridgeResult & { error?: string })
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    return payload;
  }

  collect(request: StructureCollectRequest): Promise<StructureCollectBridgeResult> {
    return this.post("/structures/collect", request);
  }

  videoCollect(
    request: StructureVideoCollectRequest,
  ): Promise<StructureVideoCollectBridgeResult> {
    return this.post(
      "/structures/video-collect",
      request,
    ) as unknown as Promise<StructureVideoCollectBridgeResult>;
  }

  article(request: StructureArticleRequest): Promise<StructureCollectBridgeResult> {
    return this.post("/structures/article", request);
  }
}

export function structureBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): StructureBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpStructureBridge(base, token);
}

/** 列表信号里的 `1.2万` / `3.4w` / `1,234` 统一成数字；读不出返回 null。 */
export function parseSignalNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const text = raw.replace(/,/g, "").trim().toLowerCase();
  const match = /(\d+(?:\.\d+)?)\s*(万|w|k|千)?/.exec(text);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  const unit = match[2];
  if (unit === "万" || unit === "w") return Math.round(base * 10_000);
  if (unit === "千" || unit === "k") return Math.round(base * 1_000);
  return Math.round(base);
}

/** 一条样本的最高信号值；用于「取数据好的那批」和阈值过滤。 */
export function sampleSignalScore(signals: Record<string, unknown> | undefined): number | null {
  if (!signals) return null;
  let best: number | null = null;
  for (const [key, value] of Object.entries(signals)) {
    if (!/(赞|点赞|播放|热度|观看|浏览|like|view|play)/i.test(key)) continue;
    const parsed = parseSignalNumber(value);
    if (parsed === null) continue;
    if (best === null || parsed > best) best = parsed;
  }
  return best;
}

function thresholdFor(
  platform: StructurePlatformId,
  minLikes: number,
  minPlays: number,
): number {
  return platform === "bilibili" ? Math.max(minLikes, minPlays) : minLikes;
}

/** 按阈值过滤，并按信号从高到低取前 N 条；没有信号值的保留。 */
export function selectStructureItems(
  platform: StructurePlatformId,
  items: StructureBridgeSample[],
  minLikes: number,
  minPlays: number,
  maxSamples = STRUCTURE_MAX_SAMPLES_PER_SOURCE,
): StructureBridgeSample[] {
  const threshold = thresholdFor(platform, minLikes, minPlays);
  const scored = items.map((item, index) => {
    const signals =
      typeof item.signals === "object" && item.signals !== null && !Array.isArray(item.signals)
        ? (item.signals as Record<string, unknown>)
        : undefined;
    return { item, index, score: sampleSignalScore(signals) };
  });
  const kept = scored.filter((entry) => entry.score === null || entry.score >= threshold);
  kept.sort((a, b) => {
    if (a.score === null && b.score === null) return a.index - b.index;
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return b.score - a.score;
  });
  return kept.slice(0, Math.max(1, maxSamples)).map((entry) => entry.item);
}

export interface StructureRunPlatformResult {
  platform: StructurePlatformId;
  source: "search" | "paste";
  status: "ok" | "skipped" | "failed";
  keyword: string | null;
  found: number;
  inserted: number;
  duplicates: number;
  filtered: number;
  rateLimited: boolean;
  reason: string | null;
}

export interface StructureCollectReport {
  at: string;
  trigger: "manual";
  batchId: string;
  inserted: number;
  duplicates: number;
  filtered: number;
  rateLimited: number;
  status: "ok" | "partial" | "skipped" | "failed";
  platforms: StructureRunPlatformResult[];
}

export interface StructureRunView {
  id: string;
  batchId: string;
  status: StructureCollectReport["status"];
  results: StructureRunPlatformResult[];
  rateLimited: number;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

export function listStructureRuns(
  db: AppDatabase,
  ownerSub: string,
  limit = 12,
): StructureRunView[] {
  return db
    .select()
    .from(structureRuns)
    .where(eq(structureRuns.ownerSub, ownerSub))
    .orderBy(desc(structureRuns.startedAt), desc(structureRuns.id))
    .limit(Math.max(1, Math.min(limit, 50)))
    .all()
    .map((row) => ({
      id: row.id,
      batchId: row.batchId,
      status: row.status as StructureCollectReport["status"],
      results: parseRunResults(row.results),
      rateLimited: row.rateLimited,
      reason: row.reason,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
    }));
}

export interface CollectStructureOptions {
  bridge?: StructureBridge | null;
  now?: Date;
}

/** 只把真正尝试过的轮次算进每日上限；跳过的轮次不消耗额度。 */
function parseRunResults(raw: string): StructureRunPlatformResult[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StructureRunPlatformResult =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as StructureRunPlatformResult).platform === "string" &&
        typeof (item as StructureRunPlatformResult).status === "string",
    );
  } catch {
    return [];
  }
}

export function platformRoundsToday(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
  today: string,
): number {
  const { start, end } = localDayRange(today);
  const rows = db
    .select()
    .from(structureRuns)
    .where(
      and(
        eq(structureRuns.ownerSub, ownerSub),
        gte(structureRuns.startedAt, start),
        lt(structureRuns.startedAt, end),
      ),
    )
    .all();
  let rounds = 0;
  for (const row of rows) {
    for (const result of parseRunResults(row.results)) {
      if (result.platform !== platform || result.source !== "search") continue;
      if (result.status === "ok" || result.status === "failed") rounds += 1;
    }
  }
  return rounds;
}

export function platformLastAttemptAt(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
): number | null {
  const rows = db
    .select()
    .from(structureRuns)
    .where(eq(structureRuns.ownerSub, ownerSub))
    .orderBy(desc(structureRuns.startedAt), desc(structureRuns.id))
    .limit(30)
    .all();
  for (const row of rows) {
    for (const result of parseRunResults(row.results)) {
      if (result.platform !== platform || result.source !== "search") continue;
      // 「距上次不到 60 秒」这条跳过没有打开页面，不该反过来延长冷却。
      if (result.status === "skipped" && !result.rateLimited) continue;
      const time = new Date(row.startedAt).getTime();
      return Number.isNaN(time) ? null : time;
    }
  }
  return null;
}

export function recordRun(
  db: AppDatabase,
  ownerSub: string,
  input: {
    batchId: string;
    status: StructureCollectReport["status"];
    results: StructureRunPlatformResult[];
    rateLimited: number;
    reason: string | null;
    startedAt: string;
    finishedAt: string;
  },
): void {
  db.insert(structureRuns)
    .values({
      id: ulid(),
      ownerSub,
      batchId: input.batchId,
      status: input.status,
      results: JSON.stringify(input.results).slice(0, 20000),
      rateLimited: input.rateLimited,
      reason: input.reason,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();
}

export function safeReason(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  const scrubbed = stripIdentityText(message.replace(/Bearer\s+\S+/gi, "Bearer ***"));
  return (scrubbed || "桥接没有返回可读原因").slice(0, 300);
}

export function aggregateStatus(
  results: StructureRunPlatformResult[],
): StructureCollectReport["status"] {
  if (results.length === 0) return "skipped";
  if (results.every((item) => item.status === "skipped")) return "skipped";
  if (results.every((item) => item.status === "failed")) return "failed";
  if (results.every((item) => item.status === "ok")) return "ok";
  return "partial";
}

export function emptyResult(
  platform: StructurePlatformId,
  keyword: string | null,
  status: StructureRunPlatformResult["status"],
  reason: string | null,
  rateLimited = false,
): StructureRunPlatformResult {
  return {
    platform,
    source: "search",
    status,
    keyword,
    found: 0,
    inserted: 0,
    duplicates: 0,
    filtered: 0,
    rateLimited,
    reason,
  };
}

/**
 * 跑一轮公开采集。关闭结构模板总开关不影响采集（先攒样本、后启用模板）。
 * 桥接未配置时每个来源记 skipped，不抛 500。
 */
export async function collectStructureSamples(
  db: AppDatabase,
  actor: ActorContext,
  options: CollectStructureOptions = {},
): Promise<StructureCollectReport> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = localDateKey(now);
  const batchId = ulid();
  const settings = readStructureSettings(db);
  const radarSettings = readRadarSettings(db, actor.sub);
  const bridge = options.bridge === undefined ? structureBridgeFromEnv() : options.bridge;
  const results: StructureRunPlatformResult[] = [];
  let insertedTotal = 0;
  let duplicatesTotal = 0;
  let filteredTotal = 0;
  let rateLimitedTotal = 0;

  for (const platform of STRUCTURE_SEARCH_PLATFORMS) {
    const keyword =
      radarSettings.keywords.length > 0
        ? pickStructureKeyword(
            radarSettings.keywords,
            readStructureKeywordIndex(db, platform),
          )
        : null;

    if (platformRoundsToday(db, actor.sub, platform, today) >= STRUCTURE_DAILY_ROUNDS) {
      const reason = `今天 ${STRUCTURE_PLATFORM_LABEL[platform]} 已经抓过 ${STRUCTURE_DAILY_ROUNDS} 轮，明天再抓`;
      results.push(emptyResult(platform, keyword, "skipped", reason, true));
      rateLimitedTotal += 1;
      continue;
    }

    const last = platformLastAttemptAt(db, actor.sub, platform);
    if (last !== null && now.getTime() - last < STRUCTURE_MIN_GAP_MS) {
      const reason = "距上次抓取不到 60 秒，等一会儿再试";
      results.push(emptyResult(platform, keyword, "skipped", reason, true));
      rateLimitedTotal += 1;
      continue;
    }

    if (!bridge) {
      const reason = "没有配置本机桥接，先启动 npm run media:bridge";
      results.push(emptyResult(platform, keyword, "skipped", reason));
      continue;
    }

    let response: StructureCollectBridgeResult;
    try {
      response = await bridge.collect({
        platform,
        ...(keyword ? { keyword } : {}),
        maxSamples: STRUCTURE_MAX_SAMPLES_PER_SOURCE,
        minLikes: settings.minLikes,
        minPlays: settings.minPlays,
      });
    } catch (error) {
      const unavailable = error instanceof StructureBridgeUnavailableError;
      const reason = unavailable
        ? "连不上本机桥接，先启动 npm run media:bridge"
        : safeReason(error instanceof Error ? error.message : String(error)) ?? "桥接返回失败";
      results.push(
        emptyResult(platform, keyword, unavailable ? "skipped" : "failed", reason),
      );
      continue;
    }

    const items = Array.isArray(response.items) ? response.items : [];
    if (!response.ok || response.skipped) {
      const reason =
        safeReason(response.reason) ??
        (response.skipped ? "桥接或登录态不可用" : "桥接返回失败");
      results.push(
        emptyResult(platform, keyword, response.skipped ? "skipped" : "failed", reason),
      );
      continue;
    }

    const selected = selectStructureItems(
      platform,
      items,
      settings.minLikes,
      settings.minPlays,
    );
    const tallied = insertStructureSamples(
      db,
      actor.sub,
      platform,
      batchId,
      selected,
      nowIso,
      { source: "search", keyword },
    );
    // 只有真正读到一页才轮换关键词；跳过 / 失败留在同一个词上重试。
    if (keyword) advanceStructureKeywordIndex(db, platform, actor.sub, now);
    insertedTotal += tallied.inserted;
    duplicatesTotal += tallied.duplicates;
    filteredTotal += tallied.filtered;
    const reason =
      items.length === 0
        ? `页面没有读到公开条目${keyword ? `（关键词：${keyword}）` : ""}（可能改版或需要登录）`
        : selected.length === 0
          ? `读到 ${items.length} 条，但都低于信号阈值`
          : null;
    results.push({
      platform,
      source: "search",
      status: "ok",
      keyword,
      found: items.length,
      inserted: tallied.inserted,
      duplicates: tallied.duplicates,
      filtered: tallied.filtered,
      rateLimited: false,
      reason,
    });
  }

  const status = aggregateStatus(results);
  const report: StructureCollectReport = {
    at: nowIso,
    trigger: "manual",
    batchId,
    inserted: insertedTotal,
    duplicates: duplicatesTotal,
    filtered: filteredTotal,
    rateLimited: rateLimitedTotal,
    status,
    platforms: results,
  };

  recordRun(db, actor.sub, {
    batchId,
    status,
    results,
    rateLimited: rateLimitedTotal,
    reason:
      results.every((item) => item.status === "skipped")
        ? "所有来源都跳过，看每个来源的原因"
        : null,
    startedAt: nowIso,
    finishedAt: nowIso,
  });

  writeAudit(db, {
    actor,
    action: "structure.collect",
    targetType: "structure_run",
    targetId: batchId,
    detail: {
      inserted: report.inserted,
      duplicates: report.duplicates,
      filtered: report.filtered,
      rateLimited: report.rateLimited,
      platforms: report.platforms.map((item) => ({
        platform: item.platform,
        status: item.status,
        keyword: item.keyword,
        inserted: item.inserted,
        reason: item.reason,
      })),
    },
    createdAt: nowIso,
  });

  return report;
}

export interface CollectStructureArticleResult {
  ok: boolean;
  skipped: boolean;
  reason: string | null;
  sample: StructureSampleView | null;
}

/**
 * 主人粘贴一篇公开公众号文章链接 → 一个样本。
 * 只接受 `mp.weixin.qq.com/s...`；不登录、不读后台、不抓私域。
 */
export async function collectStructureArticle(
  db: AppDatabase,
  actor: ActorContext,
  rawUrl: unknown,
  options: { bridge?: StructureBridge | null; now?: Date } = {},
): Promise<CollectStructureArticleResult> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const url = parseWechatArticleUrl(rawUrl);
  if (!url) {
    return {
      ok: false,
      skipped: true,
      reason: "只接受公开的公众号文章链接（mp.weixin.qq.com/s...）",
      sample: null,
    };
  }

  const bridge = options.bridge === undefined ? structureBridgeFromEnv() : options.bridge;
  if (!bridge) {
    return {
      ok: false,
      skipped: true,
      reason: "没有配置本机桥接，先启动 npm run media:bridge",
      sample: null,
    };
  }

  const batchId = ulid();
  const startedAt = nowIso;
  let response: StructureCollectBridgeResult;
  try {
    response = await bridge.article({ url });
  } catch (error) {
    const unavailable = error instanceof StructureBridgeUnavailableError;
    const reason = unavailable
      ? "连不上本机桥接，先启动 npm run media:bridge"
      : safeReason(error instanceof Error ? error.message : String(error)) ?? "桥接返回失败";
    recordRun(db, actor.sub, {
      batchId,
      status: "skipped",
      results: [
        {
          platform: "wechat_mp",
          source: "paste",
          status: "skipped",
          keyword: null,
          found: 0,
          inserted: 0,
          duplicates: 0,
          filtered: 0,
          rateLimited: false,
          reason,
        },
      ],
      rateLimited: 0,
      reason,
      startedAt,
      finishedAt: nowIso,
    });
    return { ok: false, skipped: true, reason, sample: null };
  }

  const items = Array.isArray(response.items) ? response.items : [];
  if (!response.ok || response.skipped) {
    const reason =
      safeReason(response.reason) ?? (response.skipped ? "页面不可用" : "桥接返回失败");
    recordRun(db, actor.sub, {
      batchId,
      status: "skipped",
      results: [
        {
          platform: "wechat_mp",
          source: "paste",
          status: "skipped",
          keyword: null,
          found: items.length,
          inserted: 0,
          duplicates: 0,
          filtered: 0,
          rateLimited: false,
          reason,
        },
      ],
      rateLimited: 0,
      reason,
      startedAt,
      finishedAt: nowIso,
    });
    return { ok: false, skipped: true, reason, sample: null };
  }

  const tallied = insertStructureSamples(
    db,
    actor.sub,
    "wechat_mp",
    batchId,
    items.slice(0, 1),
    nowIso,
    { source: "paste" },
  );
  const row = db
    .select()
    .from(structureSamples)
    .where(eq(structureSamples.batchId, batchId))
    .get();
  recordRun(db, actor.sub, {
    batchId,
    status: "ok",
    results: [
      {
        platform: "wechat_mp",
        source: "paste",
        status: "ok",
        keyword: null,
        found: items.length,
        inserted: tallied.inserted,
        duplicates: tallied.duplicates,
        filtered: tallied.filtered,
        rateLimited: false,
        reason: tallied.inserted === 0 ? "这条链接已经采集过或结构读取失败" : null,
      },
    ],
    rateLimited: 0,
    reason: null,
    startedAt,
    finishedAt: nowIso,
  });
  writeAudit(db, {
    actor,
    action: "structure.collect.article",
    targetType: "structure_run",
    targetId: batchId,
    detail: { url, inserted: tallied.inserted },
    createdAt: nowIso,
  });

  return {
    ok: tallied.inserted > 0,
    skipped: tallied.inserted === 0,
    reason: tallied.inserted === 0 ? "这条链接已经采集过或结构读取失败" : null,
    sample: row ? toSampleView(row) : null,
  };
}
