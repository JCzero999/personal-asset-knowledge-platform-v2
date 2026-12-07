import { and, desc, eq, gte, lt, inArray, sql } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import { stripIdentityText } from "@/lib/identity";
import {
  RADAR_PLATFORM_LABEL,
  type RadarCollectPlatformReport,
  type RadarCollectReport,
  type RadarPlatform,
  type RadarRunView,
} from "@/lib/radar";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { radarCollectRuns } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { RADAR_SOURCES, getRadarSource } from "./adapters";
import {
  insertRadarCandidates,
  type RadarBridgeItem,
} from "./candidates";
import {
  advanceRadarKeywordIndex,
  pickRadarKeyword,
  readRadarKeywordIndex,
} from "./keywords";
import { isRadarSourceEnabled, readRadarSettings } from "./settings";

/**
 * 选题雷达一轮采集（ADR-083）。
 *
 * 每个来源每轮只开 1 次公开列表页；同一来源两轮间隔 ≥30 秒，每天 ≤3 轮。
 * 登录缺失、页面异常、限速命中都记 skipped；桥接抛错记 failed；两种都不报 500。
 * 关闭总开关或来源开关时不调用桥接、不写候选。
 */

export const RADAR_MIN_GAP_MS = 30_000;
export const RADAR_DAILY_ROUNDS = 3;

export type RadarCollectTrigger = "schedule" | "manual";

export interface RadarBridgeRequest {
  platform: RadarPlatform;
  /** 这一轮要搜索的领域关键词；不传表示打开 v1 的首页 feed。 */
  keyword?: string;
}

export interface RadarBridgeResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  items?: RadarBridgeItem[];
}

export interface RadarBridge {
  collect(request: RadarBridgeRequest): Promise<RadarBridgeResult>;
}

/** 连不上本机桥接：属于环境不可用，记 skipped，不当成代码失败。 */
export class RadarBridgeUnavailableError extends Error {}

export class HttpRadarBridge implements RadarBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 300_000,
  ) {}

  async collect(request: RadarBridgeRequest): Promise<RadarBridgeResult> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/radar/collect`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new RadarBridgeUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const payload = (await response.json().catch(() => null)) as
      | (RadarBridgeResult & { error?: string })
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    return payload;
  }
}

export function radarBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): RadarBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpRadarBridge(base, token);
}

function safeReason(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  const scrubbed = stripIdentityText(message.replace(/Bearer\s+\S+/gi, "Bearer ***"));
  return (scrubbed || "桥接没有返回可读原因").slice(0, 300);
}

function toRunView(row: typeof radarCollectRuns.$inferSelect): RadarRunView {
  return {
    id: row.id,
    platform: row.platform as RadarPlatform,
    status: row.status as RadarRunView["status"],
    candidatesFound: row.candidatesFound,
    filtered: row.filtered,
    inserted: row.inserted,
    duplicates: row.duplicates,
    reason: row.reason,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

export function listRadarRuns(
  db: AppDatabase,
  ownerSub: string,
  limit = 12,
): RadarRunView[] {
  return db
    .select()
    .from(radarCollectRuns)
    .where(eq(radarCollectRuns.ownerSub, ownerSub))
    .orderBy(desc(radarCollectRuns.startedAt), desc(radarCollectRuns.id))
    .limit(Math.max(1, Math.min(limit, 50)))
    .all()
    .map(toRunView);
}

/** 只把真正尝试过的轮次算进每日上限；跳过的轮次不消耗额度。 */
function roundsToday(
  db: AppDatabase,
  ownerSub: string,
  platform: RadarPlatform,
  today: string,
): number {
  const { start, end } = localDayRange(today);
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(radarCollectRuns)
    .where(
      and(
        eq(radarCollectRuns.ownerSub, ownerSub),
        eq(radarCollectRuns.platform, platform),
        gte(radarCollectRuns.startedAt, start),
        lt(radarCollectRuns.startedAt, end),
        inArray(radarCollectRuns.status, ["ok", "failed"]),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
}

/**
 * 最近一次真正尝试的时间：成功 / 失败 / 桥接侧跳过都算，只有「不到 30 秒」
 * 这条限速跳过不算（它没有打开页面，不该反过来延长冷却）。用来强制同源
 * 两次尝试至少隔 30 秒。
 */
function lastAttemptAt(
  db: AppDatabase,
  ownerSub: string,
  platform: RadarPlatform,
): number | null {
  const row = db
    .select({ startedAt: radarCollectRuns.startedAt })
    .from(radarCollectRuns)
    .where(
      and(
        eq(radarCollectRuns.ownerSub, ownerSub),
        eq(radarCollectRuns.platform, platform),
        sql`(
          ${radarCollectRuns.status} in ('ok', 'failed')
          or (
            ${radarCollectRuns.status} = 'skipped'
            and (${radarCollectRuns.reason} is null
              or ${radarCollectRuns.reason} not like '距上次抓取不到 30 秒%')
          )
        )`,
      ),
    )
    .orderBy(desc(radarCollectRuns.startedAt), desc(radarCollectRuns.id))
    .limit(1)
    .get();
  if (!row) return null;
  const time = new Date(row.startedAt).getTime();
  return Number.isNaN(time) ? null : time;
}

function recordRun(
  db: AppDatabase,
  ownerSub: string,
  input: {
    platform: RadarPlatform;
    batchId: string;
    status: RadarRunView["status"];
    candidatesFound: number;
    filtered: number;
    inserted: number;
    duplicates: number;
    reason: string | null;
    startedAt: string;
    finishedAt: string;
  },
): void {
  db.insert(radarCollectRuns)
    .values({
      id: ulid(),
      ownerSub,
      platform: input.platform,
      batchId: input.batchId,
      status: input.status,
      candidatesFound: input.candidatesFound,
      filtered: input.filtered,
      inserted: input.inserted,
      duplicates: input.duplicates,
      reason: input.reason,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();
}

export interface CollectRadarOptions {
  bridge?: RadarBridge | null;
  now?: Date;
  trigger: RadarCollectTrigger;
}

function reportPlatform(
  platform: RadarPlatform,
  status: RadarCollectPlatformReport["status"],
  reason: string | null,
  keyword: string | null = null,
): RadarCollectPlatformReport {
  return {
    platform,
    status,
    keyword,
    candidatesFound: 0,
    filtered: 0,
    inserted: 0,
    duplicates: 0,
    reason,
  };
}

/**
 * 跑一轮。返回每个来源的结果；关闭开关时不碰桥接、不写候选。
 * `bridge` 未显式传入时从环境变量取；没有配置时每个来源记 skipped。
 */
export async function collectRadar(
  db: AppDatabase,
  actor: ActorContext,
  options: CollectRadarOptions,
): Promise<RadarCollectReport> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = localDateKey(now);
  const batchId = ulid();
  const settings = readRadarSettings(db, actor.sub);

  if (!settings.enabled) {
    return {
      at: nowIso,
      trigger: options.trigger,
      batchId,
      inserted: 0,
      duplicates: 0,
      filtered: 0,
      platforms: RADAR_SOURCES.map((source) =>
        reportPlatform(source.platform, "skipped", "选题雷达总开关关闭"),
      ),
    };
  }

  const bridge = options.bridge === undefined ? radarBridgeFromEnv() : options.bridge;
  const outcomes: RadarCollectPlatformReport[] = [];
  let insertedTotal = 0;
  let duplicatesTotal = 0;
  let filteredTotal = 0;

  for (const source of RADAR_SOURCES) {
    const platform = source.platform;
    if (!isRadarSourceEnabled(settings, platform)) {
      outcomes.push(reportPlatform(platform, "skipped", "这个来源的开关关闭"));
      continue;
    }

    const startedAt = nowIso;
    const rounds = roundsToday(db, actor.sub, platform, today);
    if (rounds >= RADAR_DAILY_ROUNDS) {
      const reason = `今天这个来源已经抓过 ${RADAR_DAILY_ROUNDS} 轮，明天再抓`;
      recordRun(db, actor.sub, {
        platform,
        batchId,
        status: "skipped",
        candidatesFound: 0,
        filtered: 0,
        inserted: 0,
        duplicates: 0,
        reason,
        startedAt,
        finishedAt: startedAt,
      });
      outcomes.push(reportPlatform(platform, "skipped", reason));
      continue;
    }

    const last = lastAttemptAt(db, actor.sub, platform);
    if (last !== null && now.getTime() - last < RADAR_MIN_GAP_MS) {
      const reason = "距上次抓取不到 30 秒，等一会儿再试";
      recordRun(db, actor.sub, {
        platform,
        batchId,
        status: "skipped",
        candidatesFound: 0,
        filtered: 0,
        inserted: 0,
        duplicates: 0,
        reason,
        startedAt,
        finishedAt: startedAt,
      });
      outcomes.push(reportPlatform(platform, "skipped", reason));
      continue;
    }

    if (!source.publiclyAccessible) {
      const reason = source.unavailableReason ?? "这个来源没有公开入口";
      recordRun(db, actor.sub, {
        platform,
        batchId,
        status: "skipped",
        candidatesFound: 0,
        filtered: 0,
        inserted: 0,
        duplicates: 0,
        reason,
        startedAt,
        finishedAt: startedAt,
      });
      outcomes.push(reportPlatform(platform, "skipped", reason));
      continue;
    }

    // 有配置关键词时，每个来源每轮只取一个词；没有配置就退回 feed。
    const keyword = settings.keywords.length > 0
      ? pickRadarKeyword(settings.keywords, readRadarKeywordIndex(db, platform))
      : null;

    if (!bridge) {
      const reason = "没有配置本机桥接，先启动 npm run media:bridge";
      recordRun(db, actor.sub, {
        platform,
        batchId,
        status: "skipped",
        candidatesFound: 0,
        filtered: 0,
        inserted: 0,
        duplicates: 0,
        reason,
        startedAt,
        finishedAt: startedAt,
      });
      outcomes.push(reportPlatform(platform, "skipped", reason, keyword));
      continue;
    }

    let result: RadarBridgeResult;
    try {
      result = await bridge.collect({
        platform,
        ...(keyword ? { keyword } : {}),
      });
    } catch (error) {
      const unavailable = error instanceof RadarBridgeUnavailableError;
      const reason = unavailable
        ? "连不上本机桥接，先启动 npm run media:bridge"
        : safeReason(error instanceof Error ? error.message : String(error)) ??
          "桥接返回失败";
      const finishedAt = nowIso;
      recordRun(db, actor.sub, {
        platform,
        batchId,
        status: unavailable ? "skipped" : "failed",
        candidatesFound: 0,
        filtered: 0,
        inserted: 0,
        duplicates: 0,
        reason,
        startedAt,
        finishedAt,
      });
      outcomes.push(
        reportPlatform(platform, unavailable ? "skipped" : "failed", reason, keyword),
      );
      continue;
    }

    const finishedAt = nowIso;
    const items = Array.isArray(result.items) ? result.items : [];
    if (!result.ok || result.skipped) {
      const reason =
        safeReason(result.reason) ??
        (result.skipped ? "桥接或登录态不可用" : "桥接返回失败");
      recordRun(db, actor.sub, {
        platform,
        batchId,
        status: result.skipped ? "skipped" : "failed",
        candidatesFound: items.length,
        filtered: 0,
        inserted: 0,
        duplicates: 0,
        reason,
        startedAt,
        finishedAt,
      });
      outcomes.push(
        reportPlatform(
          platform,
          result.skipped ? "skipped" : "failed",
          reason,
          keyword,
        ),
      );
      continue;
    }

    const tallied = insertRadarCandidates(
      db,
      actor.sub,
      platform,
      batchId,
      items,
      nowIso,
      { keyword },
    );
    // 只有真正读到一页才轮换到下一个关键词；跳过 / 失败留在同一个词上重试。
    if (keyword) {
      advanceRadarKeywordIndex(db, platform, actor.sub, now);
    }
    insertedTotal += tallied.inserted;
    duplicatesTotal += tallied.duplicates;
    filteredTotal += tallied.filtered;
    recordRun(db, actor.sub, {
      platform,
      batchId,
      status: "ok",
      candidatesFound: items.length,
      filtered: tallied.filtered,
      inserted: tallied.inserted,
      duplicates: tallied.duplicates,
      reason:
        items.length === 0
          ? `页面没有读到公开条目${keyword ? `（关键词：${keyword}）` : ""}（可能改版或需要登录）`
          : null,
      startedAt,
      finishedAt,
    });
    outcomes.push({
      platform,
      status: "ok",
      keyword,
      candidatesFound: items.length,
      filtered: tallied.filtered,
      inserted: tallied.inserted,
      duplicates: tallied.duplicates,
      reason:
        items.length === 0
          ? `页面没有读到公开条目${keyword ? `（关键词：${keyword}）` : ""}（可能改版或需要登录）`
          : null,
    });
  }

  const report: RadarCollectReport = {
    at: nowIso,
    trigger: options.trigger,
    batchId,
    inserted: insertedTotal,
    duplicates: duplicatesTotal,
    filtered: filteredTotal,
    platforms: outcomes,
  };

  writeAudit(db, {
    actor,
    action: "radar.collect",
    targetType: "radar_collect_run",
    targetId: batchId,
    detail: {
      trigger: report.trigger,
      inserted: report.inserted,
      duplicates: report.duplicates,
      filtered: report.filtered,
      platforms: report.platforms.map((item) => ({
        platform: item.platform,
        label: RADAR_PLATFORM_LABEL[item.platform],
        status: item.status,
        keyword: item.keyword ?? null,
        filtered: item.filtered,
        inserted: item.inserted,
        duplicates: item.duplicates,
        reason: item.reason,
      })),
    },
    createdAt: nowIso,
  });

  return report;
}

/** 便于日志与页面复用：查看某个平台在配置里的公开状态。 */
export function radarSourceIsPublic(platform: RadarPlatform): boolean {
  return getRadarSource(platform)?.publiclyAccessible ?? false;
}
