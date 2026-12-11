import { and, eq, inArray, lte, or, isNull } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import { localDateKey } from "@/lib/commerce";
import type { MediaPlatformId, MediaPublishMode } from "@/lib/media";
import {
  sanitizeOutboundList,
  sanitizeOutboundText,
  type OutboundRemovalCategory,
} from "@/lib/outbound-sanitizer";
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
import {
  checkPlatformLogins,
  notifyLoginBlocked,
  type LoginBlockedPlatform,
  type LoginStatusResult,
} from "./login-status";
import type { OpsNotifier } from "./ops-health";
import { platformById } from "./platforms";
import {
  isPublishUnknownNote,
  PUBLISH_UNKNOWN_PREFIX,
} from "./publish-agent";
import { publishedToday, readMediaSettings } from "./settings-service";
import {
  runEpisodeVisuals,
  visualFileExists,
  visualPreviewProblems,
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
  /** auto = 允许桥接点最终发布；draft = 只填到草稿、停在发布按钮前（ADR-131）。 */
  mode?: "auto" | "draft";
  /** true = 上一次结果未知；桥接发布前先查平台上是否已有同标题内容。 */
  precheckExisting?: boolean;
}

export interface PublishResult {
  ok: boolean;
  externalUrl?: string | null;
  /** true 表示桥接已填好，但停在发布按钮前等人。 */
  manual?: boolean;
  message?: string;
  /** published = 有成功信号；unknown = 已提交但没信号，发布记录记「结果未知」。 */
  publishState?: "published" | "unknown";
  /** true = 草稿模式：只填写、停在发布按钮前，未提交（ADR-131）。 */
  draft?: boolean;
  /** 草稿模式是否已把最终发布按钮滚到可见处。 */
  scrollToPublish?: boolean;
  /** 找元素失败时的页面快照路径，写进错误记录。 */
  snapshotPath?: string | null;
}

export interface MediaBridge {
  publish(job: PublishJob): Promise<PublishResult>;
  health?(): Promise<{ ok: boolean; detail?: string }>;
}

export class HttpMediaBridge implements MediaBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    // 桥接内部所有 ego 调用已串行化（ADR-131），一次请求可能要排在另一个
    // 浏览器任务后面；HTTP 超时必须覆盖「排队 + 单渠道预算」，默认 11 分钟。
    private readonly timeoutMs = 660_000,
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
  const timeoutMs = Number(env.MEDIA_BRIDGE_TIMEOUT_MS || 0);
  return new HttpMediaBridge(
    base,
    token,
    Number.isFinite(timeoutMs) && timeoutMs >= 30_000 ? timeoutMs : undefined,
  );
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/Bearer\s+\S+/gi, "Bearer ***").slice(0, 300);
}

/**
 * 一次发布的执行模式（ADR-131）。
 *
 * - `auto`：照旧允许桥接点最终发布；
 * - `draft`：桥接把图片 / 标题 / 正文 / 标签 / 封面填好，停在最终发布按钮前；
 * - `manual`：旧行为，只把文案标成 manual，不启动浏览器（保留给内部调用与兼容）。
 *
 * 设置里的 `manual` / `auto` 是策略；实际执行时 `manual` 策略默认映射到 `draft`：
 * 内容先推到平台草稿，由主人审核后自己点发布。
 */
export type PublishExecutionMode = "auto" | "draft" | "manual";

export interface PublishOutcome {
  episodeId: string;
  mode: PublishExecutionMode;
  published: number;
  manual: number;
  failed: number;
  skipped: number;
  /** 停在 publishing 且已超过超时阈值、本轮重新尝试的文案条数。 */
  staleRetried: number;
  reason: string | null;
  copies: CopyView[];
  /** 发布前预检发现未登录、被跳过的平台（ADR-109）。 */
  blocked?: LoginBlockedPlatform[];
}

/**
 * 发布前登录预检（ADR-109）。只读检测目标平台；未登录返回 `missing`。
 * 同一个执行周期内每个平台只检测一次，避免一期内多份文案重复开浏览器。
 */
export type PlatformLoginGuard = (
  platform: MediaPlatformId,
) => Promise<LoginStatusResult>;

export function createPlatformLoginGuard(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): PlatformLoginGuard {
  const cache = new Map<MediaPlatformId, Promise<LoginStatusResult>>();
  return (platform) => {
    const cached = cache.get(platform);
    if (cached) return cached;
    const task = checkPlatformLogins(db, ownerSub, {
      source: "pre-publish",
      platforms: [platform],
      now,
    }).then((results) => results[0]);
    cache.set(platform, task);
    return task;
  };
}

/** 预检本身失败时的降级：不拦截，记为 unknown，让发布照旧走并可重试。 */
function unknownLogin(platform: MediaPlatformId, now: Date): LoginStatusResult {
  return {
    platform,
    status: "unknown",
    detail: "发布前登录预检失败，按未知处理，不拦截",
    checkedAt: now.toISOString(),
  };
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
    mode?: PublishExecutionMode;
    now?: Date;
    /** 自动配图；不传走生产路径，false 关闭，单测可注入假生成器。 */
    visuals?: EpisodeVisualGenerator | false;
    /** 发布前登录预检；`false` 关闭，单测可注入固定结果。 */
    loginGuard?: PlatformLoginGuard | false;
    /** 未登录拦截通知渠道；不传按现有 OpsNotifier 链。 */
    notifiers?: OpsNotifier[];
    /**
     * 只尝试这几条文案（ADR-119 按渠道重发）。不传 = 整期全部文案。
     * 其他业务规则（登录预检、每日上限、配图、桥接）完全复用。
     */
    copyIds?: string[];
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
  // manual 策略 = 推送到草稿后停手；auto 策略才允许桥接提交（ADR-131）。
  const effectiveMode: PublishExecutionMode =
    options.mode ?? (settings.publishMode === "manual" ? "draft" : "auto");
  const bridge = options.bridge === undefined ? bridgeFromEnv() : options.bridge;

  // 发布前补齐封面和正文图。命中缓存时只读 manifest，不重复截图。
  // Chrome 缺失 / 失败会返回 manual 或 failed，下面把它降级成「等你点发布」。
  const visual = await runEpisodeVisuals(options.visuals, db, actor, episodeId, { now });
  copies = listCopies(db, episodeId);
  const copyFilter = options.copyIds ? new Set(options.copyIds) : null;
  const targets = copyFilter
    ? copies.filter((copy) => copyFilter.has(copy.id))
    : copies;
  const visualReason =
    visual &&
    (visual.status === "manual" ||
      visual.status === "failed" ||
      visual.status === "needs-source" ||
      visual.status === "needs-review")
      ? visual.reason
      : null;

  if (effectiveMode === "manual" || !bridge) {
    const reason = effectiveMode === "manual" ? null : "没有配置本机桥接，已退回等你点发布";
    const displayReason = visualReason ?? reason;
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      for (const copy of targets) {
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
      published: targets.filter((item) => item.status === "published").length,
      manual: targets.filter((item) => item.status !== "published").length,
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
  const blocked: LoginBlockedPlatform[] = [];
  const loginGuard =
    options.loginGuard === undefined
      ? createPlatformLoginGuard(db, actor.sub, now)
      : options.loginGuard;

  for (const copy of targets) {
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
    // 每日上限只约束真正的自动发布；草稿模式不提交内容，不该被发布额度挡住。
    if (
      effectiveMode === "auto" &&
      publishedToday(db, actor.sub, copy.platform, today) >= settings.dailyLimit
    ) {
      skipped += 1;
      reason = reason ?? `${platform.name}今天已到每日上限 ${settings.dailyLimit} 条`;
      continue;
    }

    // 发布前只读检测目标平台登录态（ADR-109）：未登录就跳过该平台，
    // 标记 paused + 原因，并通过现有通知链提醒去登录；绝不自动扫码或绕过。
    // 检测失败 / unknown 不拦截，避免把「探不到」当成「没登录」。
    if (loginGuard) {
      let login: LoginStatusResult;
      try {
        login = await loginGuard(copy.platform);
      } catch {
        login = unknownLogin(copy.platform, now);
      }
      if (login.status === "missing") {
        const detail = login.detail ?? "未登录";
        setCopyStatus(db, copy.id, {
          status: "paused",
          error: `未登录，已跳过：${detail}`.slice(0, 300),
          updatedAt: nowIso,
        });
        skipped += 1;
        blocked.push({
          platform: copy.platform,
          label: platform.name,
          detail: login.detail,
        });
        reason = reason ?? `${platform.name} 未登录，已跳过本次发布`;
        continue;
      }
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
      const previewProblems =
        visual.status === "built" || visual.status === "unchanged"
          ? visualPreviewProblems(visual)
          : [];
      const missingVisual =
        visual.status === "manual" ||
        visual.status === "failed" ||
        visual.status === "needs-source" ||
        visual.status === "needs-review"
          ? visual.reason ?? "自动配图没有通过复核"
          : previewProblems.length > 0
            ? `配图预览自检没通过：${previewProblems[0]}`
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

    // 最后一次出站过滤：旧库里已经存下的文案、人工编辑过的文案也走同一套
    // 规则，避免只在生成时过滤、发布时漏掉。命中写审计，不静默删内容。
    const outboundTitle = sanitizeOutboundText(copy.title);
    const outboundBody = sanitizeOutboundText(copy.body);
    const outboundTags = sanitizeOutboundList(copy.tags);
    const outboundRemoved =
      outboundTitle.removedChars + outboundBody.removedChars + outboundTags.removedChars;
    if (outboundRemoved > 0) {
      const categories = [
        ...new Set<OutboundRemovalCategory>([
          ...outboundTitle.categories,
          ...outboundBody.categories,
          ...outboundTags.categories,
        ]),
      ];
      writeAudit(db, {
        actor,
        action: "media.publish.sanitized",
        targetType: "media_copy",
        targetId: copy.id,
        detail: {
          platform: copy.platform,
          removedChars: outboundRemoved,
          categories,
          fields: {
            title: outboundTitle.removedChars,
            body: outboundBody.removedChars,
            tags: outboundTags.removedChars,
          },
        },
        createdAt: nowIso,
      });
    }
    const publishBody = fitCopyBody(
      outboundBody.text,
      outboundTags.items,
      platform.bodyMax,
    );
    if (!publishBody.trim()) {
      // 正文只剩站外链接或联系方式时，过滤后会变空；宁可不发，也不把
      // 空正文交给桥接，停在「等你点发布」由人补正文。
      setCopyStatus(db, copy.id, {
        status: "manual",
        error: "移除站外引流内容后正文为空，未发布，请人工补充正文",
        updatedAt: nowIso,
      });
      manual += 1;
      reason = reason ?? "移除站外引流内容后正文为空，停在等你点发布";
      continue;
    }
    const publishTitle = outboundTitle.text.trim() || "未命名内容";

    // 上一次停在「结果未知」的记录，重发前先让桥接查平台上是否已有同标题内容。
    // 草稿模式不会提交，不需要这一步。
    const precheckExisting =
      effectiveMode === "auto" && isPublishUnknownNote(copy.error);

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
        title: publishTitle,
        body: publishBody,
        tags: outboundTags.items,
        images,
        coverPath: copy.coverPath ?? images[0] ?? null,
        mediaPath: copy.mediaPath,
        collectionId: collection?.id ?? null,
        collectionName: collection?.name ?? null,
        collectionDescription: collection?.description ?? null,
        autoClick: effectiveMode === "auto",
        mode: effectiveMode === "auto" ? "auto" : "draft",
        precheckExisting,
      });

      if (result.publishState === "unknown") {
        // 已提交但平台没给可判定信号：记「结果未知」，不冒充成功或失败。
        const unknownMessage = result.message ?? "已提交发布，但没有看到平台确认信号";
        setCopyStatus(db, copy.id, {
          status: "manual",
          externalUrl: result.externalUrl ?? copy.externalUrl,
          error: isPublishUnknownNote(unknownMessage)
            ? unknownMessage
            : `${PUBLISH_UNKNOWN_PREFIX}：${unknownMessage}`,
          updatedAt: nowIso,
        });
        manual += 1;
        writeAudit(db, {
          actor,
          action: "media.publish.unknown",
          targetType: "media_copy",
          targetId: copy.id,
          detail: {
            platform: copy.platform,
            message: unknownMessage.slice(0, 300),
            snapshotPath: result.snapshotPath ?? null,
          },
          createdAt: nowIso,
        });
      } else if (result.manual || effectiveMode === "draft") {
        // 草稿模式下即使桥接回了别的形态，也只记「等你点发布」，绝不写
        // published / publishedAt，避免把「填好」误记成「已发」。
        const message = result.manual
          ? result.message ?? null
          : "已推送到草稿，但桥接没有返回明确状态，请到页面确认后再点发布";
        setCopyStatus(db, copy.id, {
          status: "manual",
          externalUrl: result.externalUrl ?? copy.externalUrl,
          error: message,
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
      const message = safeError(error);
      setCopyStatus(db, copy.id, {
        status: "failed",
        error: message,
        updatedAt: nowIso,
      });
      failed += 1;
      // 单渠道异常留审计；循环继续处理其他渠道，不让一个平台拖住整期。
      writeAudit(db, {
        actor,
        action: "media.publish.channel_error",
        targetType: "media_copy",
        targetId: copy.id,
        detail: { platform: copy.platform, error: message },
        createdAt: nowIso,
      });
    }
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    refreshEpisodeStatus(database, episodeId, nowIso);
    writeAudit(database, {
      actor,
      action: effectiveMode === "auto" ? "media.publish.auto" : "media.publish.draft",
      targetType: "media_episode",
      targetId: episodeId,
      detail: {
        mode: effectiveMode,
        published,
        manual,
        failed,
        skipped,
        staleRetried,
        blockedPlatforms: blocked.map((item) => item.platform),
      },
      createdAt: nowIso,
    });
  });

  if (blocked.length > 0) {
    // 通知渠道失败不影响发布结果；页面快照与文案原因已经留下。
    await notifyLoginBlocked(blocked, {
      notifiers: options.notifiers,
      now,
    }).catch(() => {});
  }

  return {
    episodeId,
    mode: effectiveMode,
    published,
    manual,
    failed,
    skipped,
    staleRetried,
    reason,
    copies: listCopies(db, episodeId),
    blocked,
  };
}

/** 运营循环：到期且自动模式的一期逐个发。只发 ready / scheduled。 */
export async function dispatchDueEpisodes(
  db: AppDatabase,
  actor: ActorContext,
  options: {
    bridge?: MediaBridge | null;
    now?: Date;
    loginGuard?: PlatformLoginGuard | false;
    notifiers?: OpsNotifier[];
  } = {},
): Promise<{ dispatched: number; outcomes: PublishOutcome[] }> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const settings = readMediaSettings(db, actor.sub);
  if (settings.publishMode !== "auto") return { dispatched: 0, outcomes: [] };
  const loginGuard =
    options.loginGuard === undefined
      ? createPlatformLoginGuard(db, actor.sub, now)
      : options.loginGuard;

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
    // 已经停在「等你点发布」或「未登录已跳过」的期不要每轮再开一次浏览器：
    // manual 是人工确认位，paused 是登录拦截位，都要人来处理后才重试。
    if (
      unfinished.length > 0 &&
      unfinished.every(
        (copy) => copy.status === "manual" || copy.status === "paused",
      )
    ) {
      continue;
    }
    try {
      outcomes.push(
        await publishEpisode(db, actor, row.id, {
          bridge: options.bridge,
          mode: "auto",
          now,
          loginGuard,
          notifiers: options.notifiers,
        }),
      );
    } catch (error) {
      // 单期异常记审计后继续处理队列里的下一期，不让一个平台挂死整轮。
      writeAudit(db, {
        actor,
        action: "media.publish.dispatch_error",
        targetType: "media_episode",
        targetId: row.id,
        detail: { error: safeError(error) },
        createdAt: nowIso,
      });
    }
  }
  return { dispatched: outcomes.length, outcomes };
}

export function parsePublishMode(raw: unknown): MediaPublishMode {
  if (raw === "manual" || raw === "auto") return raw;
  throw new ValidationError("发布模式只能是 manual 或 auto", { field: "publishMode" });
}

/** 发布执行模式：auto / draft / manual；设置里的 manual 策略映射到 draft。 */
export function parsePublishExecutionMode(raw: unknown): PublishExecutionMode {
  if (raw === "auto" || raw === "draft" || raw === "manual") return raw;
  throw new ValidationError("发布模式只能是 auto、draft 或 manual", {
    field: "publishMode",
  });
}
