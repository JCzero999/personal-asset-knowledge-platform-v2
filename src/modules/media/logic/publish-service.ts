import { and, eq, inArray, lte, or, isNull } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import { localDateKey } from "@/lib/commerce";
import type { MediaPlatformId, MediaPublishMode } from "@/lib/media";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { mediaCopies, mediaEpisodes } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  listCopies,
  prepareCopies,
  refreshEpisodeStatus,
  type CopyView,
} from "./copy-service";
import { getCollectionOwned, listCollections } from "./collection-service";
import { getEpisode } from "./episode-service";
import { platformById } from "./platforms";
import { publishedToday, readMediaSettings } from "./settings-service";
import {
  runEpisodeVisuals,
  visualFileExists,
  type EpisodeVisualGenerator,
} from "./visuals";

/**
 * 发布执行（ADR-068）。
 *
 * 平台只发「发布工单」给本机桥接；浏览器/官方接口的脏活都在桥接里。
 * 桥接不可用时退回「等你点发布」，不伪造成功、不重试到死。
 * 自动模式仍受每日上限约束；失败只记 failed，下一轮可以重试。
 */

/**
 * 正文加上标签不能超过平台上限。小红书 1000 字是连标签一起算的，
 * 不处理就会出现「正文能存、发出去被截断」。
 */
function fitCopyBody(body: string, tags: string[], max: number): string {
  const suffix = tags.length > 0 ? `

${tags.map((tag) => "#" + tag).join(" ")}` : "";
  if (body.length + suffix.length <= max) return body;
  const room = Math.max(0, max - suffix.length - 1);
  let trimmed = body.slice(0, room);
  const cut = trimmed.lastIndexOf("\n");
  if (cut > room * 0.6) trimmed = trimmed.slice(0, cut);
  return trimmed.trimEnd() + "…";
}

export interface PublishJob {
  jobId: string;
  platform: MediaPlatformId;
  title: string;
  body: string;
  tags: string[];
  /** 轮播图，按顺序；空数组时桥接退回 coverPath 单图。 */
  images: string[];
  coverPath: string | null;
  mediaPath: string | null;
  /** 合集 / 系列；公众号页面填写时加入对应合集。 */
  collectionId: string | null;
  collectionName: string | null;
  collectionDescription: string | null;
  /** true = 由桥接点最后一下；false = 只填写，等人点。 */
  autoClick: boolean;
}

export interface PublishResult {
  ok: boolean;
  externalUrl?: string | null;
  /** true 表示桥接已填好，但停在发布按钮前等人。 */
  manual?: boolean;
  message?: string;
}

export interface MediaBridge {
  publish(job: PublishJob): Promise<PublishResult>;
  health?(): Promise<{ ok: boolean; detail?: string }>;
}

export class HttpMediaBridge implements MediaBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 180_000,
  ) {}

  async publish(job: PublishJob): Promise<PublishResult> {
    const response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/publish`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(job),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const payload = (await response.json().catch(() => null)) as
      | (PublishResult & { error?: string })
      | null;
    if (payload?.manual === true) {
      return payload;
    }
    if (!response.ok || !payload || payload.ok !== true) {
      throw new Error(payload?.message || payload?.error || `本机桥接返回 ${response.status}`);
    }
    return payload;
  }

  async health(): Promise<{ ok: boolean; detail?: string }> {
    try {
      const response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/health`, {
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(5000),
      });
      return { ok: response.ok, detail: response.ok ? undefined : `HTTP ${response.status}` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }
}

export function bridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): MediaBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpMediaBridge(base, token);
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/Bearer\s+\S+/gi, "Bearer ***").slice(0, 300);
}

export interface PublishOutcome {
  episodeId: string;
  mode: MediaPublishMode | "manual";
  published: number;
  manual: number;
  failed: number;
  skipped: number;
  /** 停在 publishing 且已超过超时阈值、本轮重新尝试的文案条数。 */
  staleRetried: number;
  reason: string | null;
  copies: CopyView[];
}

/**
 * 文案停在 `publishing` 超过这个时长，视为上一轮中途中断（进程被杀、
 * 桥接超时等），可以安全重试。低于阈值的 `publishing` 一律跳过，
 * 避免两次 tick 重叠时同一期被同时交给桥接。
 */
export const PUBLISHING_STALE_MS = 30 * 60 * 1000;

function setCopyStatus(
  db: AppDatabase,
  copyId: string,
  patch: Partial<typeof mediaCopies.$inferInsert>,
): void {
  db.update(mediaCopies).set(patch).where(eq(mediaCopies.id, copyId)).run();
}

/**
 * 发布时确定合集：文案已有链接就用它；公众号还没链接时，
 * 若该平台只有一个合集就默认用它，保证「每篇公众号默认归入对应合集」。
 * 有多个合集又没有链接时不猜，留给人在页面上选。
 */
function resolvePublishCollection(
  db: AppDatabase,
  ownerSub: string,
  copy: CopyView,
): { id: string; name: string; description: string | null } | null {
  if (copy.collectionId) {
    const found = getCollectionOwned(db, ownerSub, copy.collectionId);
    return { id: found.id, name: found.name, description: found.description };
  }
  if (copy.platform !== "wechat_mp") return null;
  const all = listCollections(db, ownerSub, copy.platform);
  return all.length === 1
    ? { id: all[0].id, name: all[0].name, description: all[0].description }
    : null;
}

export async function publishEpisode(
  db: AppDatabase,
  actor: ActorContext,
  episodeId: string,
  options: {
    bridge?: MediaBridge | null;
    mode?: MediaPublishMode;
    now?: Date;
    /** 自动配图；不传走生产路径，false 关闭，单测可注入假生成器。 */
    visuals?: EpisodeVisualGenerator | false;
  } = {},
): Promise<PublishOutcome> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  // 先校验这一期归当前使用者；没有文案时 prepareCopies 还会再取一次。
  getEpisode(db, actor.sub, episodeId);
  let copies = listCopies(db, episodeId);
  if (copies.length === 0) {
    await prepareCopies(db, actor, episodeId, { now });
    copies = listCopies(db, episodeId);
  }

  const settings = readMediaSettings(db, actor.sub);
  const effectiveMode = options.mode ?? settings.publishMode;
  const bridge = options.bridge === undefined ? bridgeFromEnv() : options.bridge;

  // 发布前补齐封面和正文图。命中缓存时只读 manifest，不重复截图。
  // Chrome 缺失 / 失败会返回 manual 或 failed，下面把它降级成「等你点发布」。
  const visual = await runEpisodeVisuals(options.visuals, db, actor, episodeId, { now });
  copies = listCopies(db, episodeId);
  const visualReason =
    visual && (visual.status === "manual" || visual.status === "failed")
      ? visual.reason
      : null;

  if (effectiveMode === "manual" || !bridge) {
    const reason = effectiveMode === "manual" ? null : "没有配置本机桥接，已退回等你点发布";
    const displayReason = visualReason ?? reason;
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      for (const copy of copies) {
        if (copy.status === "published" || copy.status === "publishing") continue;
        setCopyStatus(database, copy.id, {
          status: "manual",
          error: displayReason,
          updatedAt: nowIso,
        });
      }
      refreshEpisodeStatus(database, episodeId, nowIso);
      writeAudit(database, {
        actor,
        action: "media.publish.manual",
        targetType: "media_episode",
        targetId: episodeId,
        detail: { reason: displayReason },
        createdAt: nowIso,
      });
    });

    return {
      episodeId,
      mode: "manual",
      published: copies.filter((item) => item.status === "published").length,
      manual: copies.filter((item) => item.status !== "published").length,
      failed: 0,
      skipped: 0,
      staleRetried: 0,
      reason: displayReason,
      copies: listCopies(db, episodeId),
    };
  }

  const today = localDateKey(now);
  let published = 0;
  let manual = 0;
  let failed = 0;
  let skipped = 0;
  let staleRetried = 0;
  let reason: string | null = null;

  for (const copy of copies) {
    if (copy.status === "published") {
      skipped += 1;
      continue;
    }
    if (copy.status === "publishing") {
      const startedAt = Date.parse(copy.updatedAt);
      const ageMs = Number.isNaN(startedAt)
        ? Number.POSITIVE_INFINITY
        : now.getTime() - startedAt;
      if (ageMs < PUBLISHING_STALE_MS) {
        skipped += 1;
        reason = reason ?? "上一轮还在发布中，跳过等下一轮";
        continue;
      }
      // 超时说明上一轮已经中断；继续走下面的发布流程重试，并由审计与 reason 留痕。
      staleRetried += 1;
      reason = `${copy.platform} 上一轮停在 publishing 超过 30 分钟，已按超时重试`;
    }
    const platform = platformById(copy.platform);
    if (!platform || platform.state !== "active") {
      skipped += 1;
      reason = reason ?? `${copy.platform} 还没接入，先跳过`;
      continue;
    }
    if (publishedToday(db, actor.sub, copy.platform, today) >= settings.dailyLimit) {
      skipped += 1;
      reason = reason ?? `${platform.name}今天已到每日上限 ${settings.dailyLimit} 条`;
      continue;
    }

    // 自动发布必须有封面：图没生成出来就停在「等你点发布」，不把没图的内容交给桥接。
    // `skipped` 只在测试运行器 / 显式关闭时出现，保持旧行为不拦。
    if (
      visual !== null &&
      visual.status !== "skipped" &&
      (copy.platform === "xiaohongshu" ||
        copy.platform === "wechat_mp" ||
        copy.platform === "douyin")
    ) {
      const missingVisual =
        visual.status === "manual" || visual.status === "failed"
          ? visual.reason ?? "自动配图没有产出封面"
          : !copy.coverPath || !visualFileExists(copy.coverPath)
            ? `缺封面图：${platform.name}没有可用的 coverPath`
            : copy.images.length < platform.imageMin
              ? `缺正文图：${platform.name}至少需要 ${platform.imageMin} 张图`
              : copy.platform === "wechat_mp" &&
                  /\{\{(?:visual:)?(flow|data|quote)\}\}/.test(copy.body)
                ? "正文还有未解析的图片占位"
                : null;
      if (missingVisual) {
        setCopyStatus(db, copy.id, {
          status: "manual",
          error: missingVisual.slice(0, 300),
          updatedAt: nowIso,
        });
        manual += 1;
        reason = reason ?? missingVisual;
        continue;
      }
    }

    setCopyStatus(db, copy.id, {
      status: "publishing",
      error: null,
      updatedAt: nowIso,
    });

    // 公众号默认归入对应合集；缺链接时补上，发布登记里才有合集名可查。
    const collection = resolvePublishCollection(db, actor.sub, copy);
    if (collection && copy.collectionId !== collection.id) {
      setCopyStatus(db, copy.id, { collectionId: collection.id });
    }

    try {
      const images = copy.images.length > 0
        ? copy.images
        : copy.coverPath
          ? [copy.coverPath]
          : [];
      const result = await bridge.publish({
        jobId: copy.id,
        platform: copy.platform,
        title: copy.title,
        body: fitCopyBody(copy.body, copy.tags, platform.bodyMax),
        tags: copy.tags,
        images,
        coverPath: copy.coverPath ?? images[0] ?? null,
        mediaPath: copy.mediaPath,
        collectionId: collection?.id ?? null,
        collectionName: collection?.name ?? null,
        collectionDescription: collection?.description ?? null,
        autoClick: true,
      });

      if (result.manual) {
        setCopyStatus(db, copy.id, {
          status: "manual",
          externalUrl: result.externalUrl ?? copy.externalUrl,
          error: result.message ?? null,
          updatedAt: nowIso,
        });
        manual += 1;
      } else {
        setCopyStatus(db, copy.id, {
          status: "published",
          externalUrl: result.externalUrl ?? null,
          error: null,
          publishedAt: nowIso,
          updatedAt: nowIso,
        });
        published += 1;
      }
    } catch (error) {
      setCopyStatus(db, copy.id, {
        status: "failed",
        error: safeError(error),
        updatedAt: nowIso,
      });
      failed += 1;
    }
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    refreshEpisodeStatus(database, episodeId, nowIso);
    writeAudit(database, {
      actor,
      action: "media.publish.auto",
      targetType: "media_episode",
      targetId: episodeId,
      detail: { published, manual, failed, skipped, staleRetried },
      createdAt: nowIso,
    });
  });

  return {
    episodeId,
    mode: "auto",
    published,
    manual,
    failed,
    skipped,
    staleRetried,
    reason,
    copies: listCopies(db, episodeId),
  };
}

/** 运营循环：到期且自动模式的一期逐个发。只发 ready / scheduled。 */
export async function dispatchDueEpisodes(
  db: AppDatabase,
  actor: ActorContext,
  options: { bridge?: MediaBridge | null; now?: Date } = {},
): Promise<{ dispatched: number; outcomes: PublishOutcome[] }> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const settings = readMediaSettings(db, actor.sub);
  if (settings.publishMode !== "auto") return { dispatched: 0, outcomes: [] };

  const due = db
    .select({ id: mediaEpisodes.id })
    .from(mediaEpisodes)
    .where(
      and(
        eq(mediaEpisodes.ownerSub, actor.sub),
        inArray(mediaEpisodes.status, ["ready", "scheduled"]),
        or(isNull(mediaEpisodes.publishAt), lte(mediaEpisodes.publishAt, nowIso)),
      ),
    )
    .all();

  const outcomes: PublishOutcome[] = [];
  for (const row of due) {
    const copies = listCopies(db, row.id);
    const unfinished = copies.filter((copy) => copy.status !== "published");
    // 已经停在「等你点发布」的期不要每轮再开一次浏览器：manual 是人工确认位，
    // 不是可自动重试的失败。修好登录 / 桥接后在页面点发布或重新排期即可。
    if (
      unfinished.length > 0 &&
      unfinished.every((copy) => copy.status === "manual")
    ) {
      continue;
    }
    outcomes.push(
      await publishEpisode(db, actor, row.id, {
        bridge: options.bridge,
        mode: "auto",
        now,
      }),
    );
  }
  return { dispatched: outcomes.length, outcomes };
}

export function parsePublishMode(raw: unknown): MediaPublishMode {
  if (raw === "manual" || raw === "auto") return raw;
  throw new ValidationError("发布模式只能是 manual 或 auto", { field: "publishMode" });
}
