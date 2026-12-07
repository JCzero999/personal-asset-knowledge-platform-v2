import { and, desc, eq, gte, isNotNull, lt } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import { stripIdentityText } from "@/lib/identity";
import type { MediaPlatformId } from "@/lib/media";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  mediaCommentSyncs,
  mediaCopies,
  mediaEpisodes,
} from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { importLeadText } from "./lead-service";
import { maybeAutoConvertLeadToDemand } from "./lead-auto-demand";
import { readMediaSettings } from "./settings-service";

/**
 * 只读评论采集（P0-4 / ADR-074）。
 *
 * 平台只把「自己已发布的小红书作品链接」交给本机桥接；桥接用使用者自己的
 * 登录态在 ego lite 里打开页面读可见评论。边界：
 * - 只读：不回复、不点赞、不关注、不发私信；
 * - 只读本账号自己作品，链接来自我们自己的 media_copies；
 * - 分批（每次最多 5 条作品、50 条评论）、桥接内逐条限速、失败退避 30 分钟；
 * - 不落 Cookie / 凭据；只把评论文字写进 media_leads，不存评论者身份；
 * - 开关关闭、桥接没起、登录态失效或读不到时记 skipped / failed，不抛 500。
 */

export const COMMENT_MAX_WORKS = 5;
export const COMMENT_MAX_COMMENTS = 50;
export const COMMENT_BACKOFF_MS = 30 * 60 * 1000;

export type CommentSyncStatus = "ok" | "skipped" | "failed";

export interface CommentCollectRequest {
  platform: "xiaohongshu";
  /** 只放当前账号已发布的作品；id 用 media_copies.id，方便把评论归到来源链接。 */
  works: { id: string; url: string }[];
  maxComments: number;
  minGapMs: number;
}

export interface CommentCollectResult {
  ok: boolean;
  /** true 表示环境不可用（没登录 / 空间被占用），不是代码失败。 */
  skipped?: boolean;
  comments?: { text: string; work?: string | null }[];
  worksScanned?: number;
  message?: string;
}

export interface MediaCommentBridge {
  collect(request: CommentCollectRequest): Promise<CommentCollectResult>;
}

/** 连不上本机桥接：属于环境不可用，记 skipped，不当成桥接代码失败。 */
export class CommentBridgeUnavailableError extends Error {}

export class HttpMediaCommentBridge implements MediaCommentBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 300_000,
  ) {}

  async collect(request: CommentCollectRequest): Promise<CommentCollectResult> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/comments/collect`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new CommentBridgeUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const payload = (await response.json().catch(() => null)) as
      | (CommentCollectResult & { error?: string })
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    return payload;
  }
}

export function commentBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): MediaCommentBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpMediaCommentBridge(base, token);
}

export interface CommentSyncView {
  id: string;
  platform: MediaPlatformId;
  status: CommentSyncStatus;
  worksScanned: number;
  commentsFound: number;
  leadsCreated: number;
  duplicates: number;
  message: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface CommentCollectOutcome {
  status: CommentSyncStatus;
  worksScanned: number;
  commentsFound: number;
  leadsCreated: number;
  duplicates: number;
  message: string | null;
  /** 这一轮没有落库、只在内存里跳过时，给页面一句可读原因。 */
  reason: string | null;
  syncId: string | null;
}

function safeMessage(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  const scrubbed = stripIdentityText(message.replace(/Bearer\s+\S+/gi, "Bearer ***"));
  return (scrubbed || "桥接没有返回可读原因").slice(0, 300);
}

function toView(row: typeof mediaCommentSyncs.$inferSelect): CommentSyncView {
  return {
    id: row.id,
    platform: row.platform as MediaPlatformId,
    status: row.status as CommentSyncStatus,
    worksScanned: row.worksScanned,
    commentsFound: row.commentsFound,
    leadsCreated: row.leadsCreated,
    duplicates: row.duplicates,
    message: row.message,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

export function listCommentSyncs(
  db: AppDatabase,
  ownerSub: string,
  limit = 10,
): CommentSyncView[] {
  return db
    .select()
    .from(mediaCommentSyncs)
    .where(eq(mediaCommentSyncs.ownerSub, ownerSub))
    .orderBy(desc(mediaCommentSyncs.startedAt), desc(mediaCommentSyncs.id))
    .limit(limit)
    .all()
    .map(toView);
}

export function latestCommentSync(
  db: AppDatabase,
  ownerSub: string,
): CommentSyncView | null {
  return listCommentSyncs(db, ownerSub, 1)[0] ?? null;
}

function recordSync(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    platform: MediaPlatformId;
    status: CommentSyncStatus;
    worksScanned: number;
    commentsFound: number;
    leadsCreated: number;
    duplicates: number;
    message: string | null;
    startedAt: string;
    finishedAt: string;
  },
): CommentSyncView {
  const id = ulid();
  db.insert(mediaCommentSyncs)
    .values({
      id,
      ownerSub: actor.sub,
      platform: input.platform,
      status: input.status,
      worksScanned: input.worksScanned,
      commentsFound: input.commentsFound,
      leadsCreated: input.leadsCreated,
      duplicates: input.duplicates,
      message: input.message,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();

  writeAudit(db, {
    actor,
    action: "media.comments.collect",
    targetType: "media_comment_sync",
    targetId: id,
    detail: {
      platform: input.platform,
      status: input.status,
      worksScanned: input.worksScanned,
      commentsFound: input.commentsFound,
      leadsCreated: input.leadsCreated,
      duplicates: input.duplicates,
    },
    createdAt: input.finishedAt,
  });

  return toView(
    db.select().from(mediaCommentSyncs).where(eq(mediaCommentSyncs.id, id)).get()!,
  );
}

/** 今天是否已经成功读过一轮；跳过不占整天，30 分钟后可重试。 */
function ranToday(db: AppDatabase, ownerSub: string, today: string): boolean {
  const { start, end } = localDayRange(today);
  const row = db
    .select({ id: mediaCommentSyncs.id })
    .from(mediaCommentSyncs)
    .where(
      and(
        eq(mediaCommentSyncs.ownerSub, ownerSub),
        gte(mediaCommentSyncs.startedAt, start),
        lt(mediaCommentSyncs.startedAt, end),
        eq(mediaCommentSyncs.status, "ok"),
      ),
    )
    .orderBy(desc(mediaCommentSyncs.startedAt))
    .limit(1)
    .get();
  return Boolean(row);
}

/** 最近一轮失败或环境跳过时退避 30 分钟；成功不受影响。 */
function inBackoff(db: AppDatabase, ownerSub: string, now: Date): boolean {
  const latest = db
    .select()
    .from(mediaCommentSyncs)
    .where(eq(mediaCommentSyncs.ownerSub, ownerSub))
    .orderBy(desc(mediaCommentSyncs.startedAt), desc(mediaCommentSyncs.id))
    .limit(1)
    .get();
  if (!latest || (latest.status !== "failed" && latest.status !== "skipped")) {
    return false;
  }
  const finished = new Date(latest.finishedAt).getTime();
  if (Number.isNaN(finished)) return false;
  return now.getTime() - finished < COMMENT_BACKOFF_MS;
}

/** 只取当前账号已发布、有公开链接的小红书作品。 */
function ownPublishedWorks(
  db: AppDatabase,
  ownerSub: string,
): { id: string; url: string }[] {
  return db
    .select({
      id: mediaCopies.id,
      url: mediaCopies.externalUrl,
      publishedAt: mediaCopies.publishedAt,
    })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaCopies.platform, "xiaohongshu"),
        eq(mediaCopies.status, "published"),
        isNotNull(mediaCopies.externalUrl),
      ),
    )
    .orderBy(desc(mediaCopies.publishedAt))
    .limit(COMMENT_MAX_WORKS)
    .all()
    .map((row) => ({ id: row.id, url: (row.url ?? "").trim() }))
    .filter((row) => row.url.length > 0);
}

function skippedOutcome(reason: string): CommentCollectOutcome {
  return {
    status: "skipped",
    worksScanned: 0,
    commentsFound: 0,
    leadsCreated: 0,
    duplicates: 0,
    message: null,
    reason,
    syncId: null,
  };
}

/**
 * 跑一轮只读评论采集。
 *
 * `force: true` 用于页面上的「立即读一次」，跳过「今天已跑过」和退避；
 * 开关没开时仍然只返回 skipped，不悄悄读账号。
 */
export async function collectOwnComments(
  db: AppDatabase,
  actor: ActorContext,
  options: { bridge?: MediaCommentBridge | null; now?: Date; force?: boolean } = {},
): Promise<CommentCollectOutcome> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = localDateKey(now);
  const settings = readMediaSettings(db, actor.sub);

  if (!settings.commentsEnabled) {
    return skippedOutcome("读取评论没有开启；需要先在运营规则里打开");
  }
  if (!options.force) {
    if (ranToday(db, actor.sub, today)) {
      return skippedOutcome("今天已经读过一轮，明天再读");
    }
    if (inBackoff(db, actor.sub, now)) {
      return skippedOutcome("上一轮失败或跳过，等 30 分钟后再试");
    }
  }

  const works = ownPublishedWorks(db, actor.sub);
  if (works.length === 0) {
    const view = recordSync(db, actor, {
      platform: "xiaohongshu",
      status: "skipped",
      worksScanned: 0,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: "没有已发布且有公开链接的小红书作品",
      startedAt: nowIso,
      finishedAt: nowIso,
    });
    return {
      status: "skipped",
      worksScanned: 0,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: view.message,
      reason: view.message,
      syncId: view.id,
    };
  }

  const bridge = options.bridge === undefined ? commentBridgeFromEnv() : options.bridge;
  if (!bridge) {
    const view = recordSync(db, actor, {
      platform: "xiaohongshu",
      status: "skipped",
      worksScanned: works.length,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: "没有配置本机桥接，先粘贴导入或启动 npm run media:bridge",
      startedAt: nowIso,
      finishedAt: nowIso,
    });
    return {
      status: "skipped",
      worksScanned: works.length,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: view.message,
      reason: view.message,
      syncId: view.id,
    };
  }

  let result: CommentCollectResult;
  try {
    result = await bridge.collect({
      platform: "xiaohongshu",
      works,
      maxComments: COMMENT_MAX_COMMENTS,
      minGapMs: 2500,
    });
  } catch (error) {
    const unavailable = error instanceof CommentBridgeUnavailableError;
    const message = unavailable
      ? "连不上本机桥接，先启动 npm run media:bridge 或手动粘贴"
      : safeMessage(error instanceof Error ? error.message : String(error));
    const view = recordSync(db, actor, {
      platform: "xiaohongshu",
      status: unavailable ? "skipped" : "failed",
      worksScanned: works.length,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message,
      startedAt: nowIso,
      finishedAt: nowIso,
    });
    return {
      status: unavailable ? "skipped" : "failed",
      worksScanned: works.length,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: view.message,
      reason: view.message,
      syncId: view.id,
    };
  }

  const finishedAt = nowIso;
  if (result.skipped) {
    const view = recordSync(db, actor, {
      platform: "xiaohongshu",
      status: "skipped",
      worksScanned: result.worksScanned ?? works.length,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: safeMessage(result.message) ?? "桥接或登录态不可用",
      startedAt: nowIso,
      finishedAt,
    });
    return {
      status: "skipped",
      worksScanned: view.worksScanned,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: view.message,
      reason: view.message,
      syncId: view.id,
    };
  }
  if (!result.ok) {
    const view = recordSync(db, actor, {
      platform: "xiaohongshu",
      status: "failed",
      worksScanned: result.worksScanned ?? works.length,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: safeMessage(result.message) ?? "桥接返回失败",
      startedAt: nowIso,
      finishedAt,
    });
    return {
      status: "failed",
      worksScanned: view.worksScanned,
      commentsFound: 0,
      leadsCreated: 0,
      duplicates: 0,
      message: view.message,
      reason: view.message,
      syncId: view.id,
    };
  }

  const urlByWork = new Map(works.map((work) => [work.id, work.url]));
  const comments = Array.isArray(result.comments) ? result.comments : [];
  let leadsCreated = 0;
  let duplicates = 0;

  for (const comment of comments.slice(0, COMMENT_MAX_COMMENTS)) {
    const workId = typeof comment.work === "string" ? comment.work : null;
    const sourceUrl = workId ? urlByWork.get(workId) ?? null : null;
    try {
      const attempt = importLeadText(
        db,
        actor,
        {
          channel: "xiaohongshu",
          questionText: comment.text,
          sourceUrl,
          collectedAt: today,
        },
        now,
      );
      if (attempt.duplicate) duplicates += 1;
      else if (attempt.lead) {
        leadsCreated += 1;
        // 与粘贴导入同一规则：开关打开时，合格线索同步转成 pending 需求。
        maybeAutoConvertLeadToDemand(db, actor, attempt.lead, now);
      }
    } catch {
      // 单条评论太长或只有账号，跳过；不打断整轮，也不把原文写进日志。
    }
  }

  const view = recordSync(db, actor, {
    platform: "xiaohongshu",
    status: "ok",
    worksScanned: result.worksScanned ?? works.length,
    commentsFound: comments.length,
    leadsCreated,
    duplicates,
    message: safeMessage(result.message),
    startedAt: nowIso,
    finishedAt,
  });

  return {
    status: "ok",
    worksScanned: view.worksScanned,
    commentsFound: view.commentsFound,
    leadsCreated: view.leadsCreated,
    duplicates: view.duplicates,
    message: view.message,
    reason: null,
    syncId: view.id,
  };
}
