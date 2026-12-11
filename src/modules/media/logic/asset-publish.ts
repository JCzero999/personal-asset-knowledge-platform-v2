import { and, desc, eq } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import type { MediaCopyStatus, MediaDivergence, MediaPlatformId } from "@/lib/media";
import { getObject, listObjects } from "@/shared/contracts/object-service";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { mediaCopies, mediaEpisodes, objects } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  getCopyOwned,
  listCopies,
  prepareCopies,
  readPreparePlatforms,
  type CopyView,
  type PrepareDeps,
} from "./copy-service";
import { readDivergence } from "./divergence";
import { createEpisode, getEpisode } from "./episode-service";
import { isRecord, readOptionalIso } from "./fields";
import { isPublishUnknownNote } from "./publish-agent";
import {
  parseContentManagement,
  type ContentManagementResult,
} from "./content-management";
import { publishEpisode, type MediaBridge, type PublishOutcome } from "./publish-service";

/**
 * 资产直接发布（选资产 → 多平台同时发，可立即或排期）。
 *
 * 这里只做适配层：把「资产」按现有 `createEpisode` 建成一期，后面仍走
 * `prepareCopies` / `publishEpisode` / `publishAt` 的原链路。多选资产 =
 * 多条各出一期、各自发布，不合并；单条失败只影响该资产。没有新的发布器，
 * 也没有新的调度器。
 */

export const ASSET_PUBLISH_MAX_BATCH = 20;
export const ASSET_PUBLISH_LIST_LIMIT = 50;

export type AssetPublishTiming = "now" | "schedule";
export type AssetPublishItemStatus =
  | "published"
  | "partial"
  | "failed"
  | "manual"
  | "scheduled"
  | "skipped";

export interface PublishableAsset {
  id: string;
  title: string;
  description: string | null;
  library: "internal" | "external";
  category: string | null;
  updatedAt: string;
}

export interface AssetPublishInput {
  assetIds: string[];
  platforms: MediaPlatformId[];
  timing: AssetPublishTiming;
  publishAt: string | null;
  /** 内容发散度（ADR-119），默认忠实整理。 */
  divergence: MediaDivergence;
}

export interface AssetPublishItemResult {
  assetId: string;
  assetTitle: string;
  episodeId: string | null;
  status: AssetPublishItemStatus;
  copies: CopyView[];
  published: number;
  manual: number;
  failed: number;
  skipped: number;
  reason: string | null;
}

export interface AssetPublishResult {
  timing: AssetPublishTiming;
  total: number;
  created: number;
  published: number;
  manual: number;
  failed: number;
  items: AssetPublishItemResult[];
}

export interface AssetPublishOptions {
  bridge?: MediaBridge | null;
  now?: Date;
  deps?: PrepareDeps;
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/Bearer\s+\S+/gi, "Bearer ***").slice(0, 300);
}

function readAssetIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ValidationError("至少选择一条资产", { field: "assetIds" });
  }
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !item.trim()) {
      throw new ValidationError("资产 ID 要写成文字", { field: "assetIds" });
    }
    const id = item.trim();
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > ASSET_PUBLISH_MAX_BATCH) {
    throw new ValidationError(
      `一次最多选 ${ASSET_PUBLISH_MAX_BATCH} 条资产，避免一次刷太多`,
      { field: "assetIds", max: ASSET_PUBLISH_MAX_BATCH },
    );
  }
  return ids;
}

function readTiming(raw: unknown): AssetPublishTiming {
  if (raw === undefined || raw === null || raw === "") return "now";
  if (raw === "now" || raw === "schedule") return raw;
  throw new ValidationError("发布时机只能是立即发或排期", { field: "timing" });
}

/**
 * 解析「选资产发布」的请求体。
 *
 * `platforms` 必须显式给，不能像单期 prepare 那样缺省成全部平台：
 * 多资产批量发布时，静默发到没选的平台不可接受。
 */
export function parseAssetPublishInput(
  raw: unknown,
  now: Date = new Date(),
): AssetPublishInput {
  if (!isRecord(raw)) throw new ValidationError("请求体不是对象");

  const assetIds = readAssetIds(raw.assetIds);
  const platforms = readPreparePlatforms(raw.platforms);
  if (!platforms) {
    throw new ValidationError("至少选择一个目标平台", { field: "platforms" });
  }

  const timing = readTiming(raw.timing);
  const publishAt = readOptionalIso(raw.publishAt, "publishAt");
  // 发布页默认「忠实整理」：知识型内容不需要发散（ADR-119）。
  const divergence = readDivergence(raw.divergence) ?? "faithful";

  if (timing === "schedule") {
    if (!publishAt) {
      throw new ValidationError("排期发布要填发布时间", { field: "publishAt" });
    }
    if (Date.parse(publishAt) <= now.getTime()) {
      throw new ValidationError("排期时间要晚于现在", { field: "publishAt" });
    }
    return { assetIds, platforms, timing, publishAt, divergence };
  }

  if (publishAt) {
    throw new ValidationError("立即发不要再填排期时间", { field: "publishAt" });
  }
  return { assetIds, platforms, timing, publishAt: null, divergence };
}

function readLibraryFilter(raw: unknown): "internal" | "external" | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (raw === "internal" || raw === "external") return raw;
  throw new ValidationError("库别只能是内库或外库", { field: "library" });
}

function readSearch(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    throw new ValidationError("搜索词要写成文字", { field: "q" });
  }
  const text = raw.trim();
  if (!text) return undefined;
  if (text.length > 100) {
    throw new ValidationError("搜索词最长 100 个字符", { field: "q" });
  }
  return text;
}

/** 页面用：内外库资产一起列，支持关键字与库别筛选；只读，不改资产。 */
export async function listPublishableAssets(
  db: AppDatabase,
  ownerSub: string,
  options: { search?: unknown; library?: unknown; limit?: number } = {},
): Promise<PublishableAsset[]> {
  const search = readSearch(options.search);
  const library = readLibraryFilter(options.library);
  const limit = Math.max(
    1,
    Math.min(options.limit ?? 30, ASSET_PUBLISH_LIST_LIMIT),
  );

  const rows = await listObjects(db, {
    ownerSub,
    type: "asset",
    library,
    search,
    limit,
  });

  return rows.map((asset) => ({
    id: asset.id,
    title: asset.title,
    description: asset.description,
    library: asset.library,
    category: asset.category,
    updatedAt: asset.updatedAt,
  }));
}

/** 资产的标题 / 题目 / 正文转成一期的输入，长度按现有 episode 校验收敛。 */
function episodeInputFromAsset(asset: {
  title: string;
  description: string | null;
}) {
  const title = (asset.title.trim() || "未命名资产").slice(0, 120);
  const description = asset.description?.trim() ?? "";
  const topicSource = description || title || "资产发布";
  const topicText = (topicSource.length >= 2 ? topicSource : `${topicSource}资产`).slice(
    0,
    200,
  );
  const bodyMarkdown = description
    ? `# ${title}\n\n${description}`.trim()
    : `# ${title}`;
  return { title, topicText, bodyMarkdown };
}

function itemStatusFromOutcome(outcome: PublishOutcome): AssetPublishItemStatus {
  if (outcome.failed > 0) {
    return outcome.published + outcome.manual > 0 ? "partial" : "failed";
  }
  if (outcome.manual > 0) return "manual";
  if (outcome.published > 0) return "published";
  return "skipped";
}

/**
 * 选中的资产逐条变成一期并发布。
 *
 * - 多选资产 = 每条资产一独立期，不合并成一篇；
 * - 立即发：按当前运营规则走 `publishEpisode`（auto 才自动提交；manual 策略
 *   走 draft，把内容填到平台草稿并停在发布按钮前；没桥接只准备，失败降级
 *   manual，不伪造成功）；
 * - 排期：只写现有 `publishAt`，文案转 queued、期转 scheduled，到点仍由
 *   `dispatchDueEpisodes` 走既有调度；
 * - 单条出错写在该条结果里，继续处理后面的资产；整批不会因为一条失败而中断。
 */
export async function publishAssetsFromSelection(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  options: AssetPublishOptions = {},
): Promise<AssetPublishResult> {
  const now = options.now ?? new Date();
  const input = parseAssetPublishInput(body, now);
  const items: AssetPublishItemResult[] = [];

  for (const assetId of input.assetIds) {
    let assetTitle = assetId;
    let episodeId: string | null = null;
    try {
      const asset = await getObject(db, actor.sub, assetId);
      assetTitle = asset.title;

      const episode = await createEpisode(
        db,
        actor,
        {
          sourceKind: "asset",
          sourceId: asset.id,
          ...episodeInputFromAsset(asset),
          publishAt: input.timing === "schedule" ? input.publishAt : undefined,
        },
        now,
      );
      episodeId = episode.id;

      await prepareCopies(db, actor, episode.id, {
        platforms: input.platforms,
        divergence: input.divergence,
        now,
        deps: options.deps,
      });

      if (input.timing === "schedule") {
        const scheduled = getEpisode(db, actor.sub, episode.id);
        items.push({
          assetId,
          assetTitle,
          episodeId: episode.id,
          status: "scheduled",
          copies: listCopies(db, episode.id),
          published: 0,
          manual: 0,
          failed: 0,
          skipped: 0,
          reason: scheduled.publishAt
            ? `已排期 ${scheduled.publishAt}`
            : "已排期，但发布时间没有写回",
        });
        continue;
      }

      const outcome = await publishEpisode(db, actor, episode.id, {
        bridge: options.bridge,
        now,
        visuals: options.deps?.visuals,
      });
      items.push({
        assetId,
        assetTitle,
        episodeId: episode.id,
        status: itemStatusFromOutcome(outcome),
        copies: outcome.copies,
        published: outcome.published,
        manual: outcome.manual,
        failed: outcome.failed,
        skipped: outcome.skipped,
        reason:
          outcome.reason ??
          outcome.copies.find((copy) => copy.error)?.error ??
          null,
      });
    } catch (error) {
      items.push({
        assetId,
        assetTitle,
        episodeId,
        status: "failed",
        copies: episodeId ? listCopies(db, episodeId) : [],
        published: 0,
        manual: 0,
        failed: 0,
        skipped: 0,
        reason: safeError(error),
      });
    }
  }

  return {
    timing: input.timing,
    total: items.length,
    created: items.filter((item) => item.episodeId !== null).length,
    published: items.reduce((sum, item) => sum + item.published, 0),
    manual: items.reduce((sum, item) => sum + item.manual, 0),
    failed: items.reduce((sum, item) => sum + item.failed, 0),
    items,
  };
}

export interface RecentAssetPublish {
  copyId: string;
  assetId: string | null;
  assetTitle: string;
  episodeTitle: string;
  platform: MediaPlatformId;
  status: MediaCopyStatus;
  divergence: MediaDivergence | null;
  externalUrl: string | null;
  error: string | null;
  /** 发布前内容管理：合集、补齐字段与留空项（ADR-135）。 */
  contentManagement: ContentManagementResult | null;
  publishAt: string | null;
  updatedAt: string;
}

/**
 * 最近提交：直接读现有发布记录（`media_copies`），不另建提交表。
 * 资产被删或标题改过时，回退到期标题，状态与链接仍以发布记录为准。
 */
export function listRecentAssetPublishes(
  db: AppDatabase,
  ownerSub: string,
  limit = 20,
): RecentAssetPublish[] {
  const rows = db
    .select({
      copyId: mediaCopies.id,
      assetId: mediaEpisodes.sourceId,
      assetTitle: objects.title,
      episodeTitle: mediaEpisodes.title,
      platform: mediaCopies.platform,
      status: mediaCopies.status,
      divergence: mediaCopies.divergence,
      externalUrl: mediaCopies.externalUrl,
      error: mediaCopies.error,
      contentManagement: mediaCopies.contentManagement,
      publishAt: mediaEpisodes.publishAt,
      updatedAt: mediaCopies.updatedAt,
    })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .leftJoin(objects, eq(objects.id, mediaEpisodes.sourceId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaEpisodes.sourceKind, "asset"),
      ),
    )
    .orderBy(desc(mediaCopies.updatedAt))
    .limit(Math.max(1, Math.min(limit, 100)))
    .all();

  return rows.map((row) => ({
    ...row,
    assetTitle: row.assetTitle ?? row.episodeTitle,
    platform: row.platform as MediaPlatformId,
    status: row.status as MediaCopyStatus,
    divergence: (row.divergence ?? null) as MediaDivergence | null,
    assetId: row.assetId,
    contentManagement: parseContentManagement(row.contentManagement),
  }));
}

export interface AssetRepublishInput {
  copyId?: string;
  channel?: MediaPlatformId;
  allFailed?: boolean;
}

export interface AssetRepublishItem {
  copyId: string;
  episodeId: string;
  assetId: string | null;
  assetTitle: string;
  platform: MediaPlatformId;
  divergence: MediaDivergence | null;
  status: MediaCopyStatus;
  published: number;
  manual: number;
  failed: number;
  reason: string | null;
}

export interface AssetRepublishResult {
  total: number;
  published: number;
  manual: number;
  failed: number;
  items: AssetRepublishItem[];
}

/** 只有「失败 / 已暂停 / 等你点」的记录可以重发；已发布和发布中不再动。 */
const REPUBLISHABLE_STATUSES: readonly MediaCopyStatus[] = [
  "failed",
  "paused",
  "manual",
];

function readRepublishChannel(raw: unknown): MediaPlatformId | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (
    raw === "xiaohongshu" ||
    raw === "wechat_mp" ||
    raw === "douyin" ||
    raw === "wechat_channels"
  ) {
    return raw;
  }
  throw new ValidationError("渠道只能是已接入的平台", { field: "channel" });
}

function parseRepublishInput(raw: unknown): AssetRepublishInput {
  if (!isRecord(raw)) throw new ValidationError("请求体不是对象");
  const allFailed = raw.allFailed === true;
  const channel = readRepublishChannel(raw.channel);
  if (allFailed) return { allFailed: true, channel };
  if (typeof raw.copyId !== "string" || !raw.copyId.trim()) {
    throw new ValidationError("重发要指定发布记录 id", { field: "copyId" });
  }
  return { copyId: raw.copyId.trim(), channel };
}

interface RepublishTarget {
  copyId: string;
  episodeId: string;
  assetId: string | null;
  assetTitle: string;
  platform: MediaPlatformId;
  divergence: MediaDivergence | null;
  status: MediaCopyStatus;
  /** 「结果未知」说明；重发时保留，桥接据此先查平台上是否已发。 */
  error: string | null;
}

function republishTargets(
  db: AppDatabase,
  actor: ActorContext,
  input: AssetRepublishInput,
): RepublishTarget[] {
  if (input.allFailed) {
    const rows = db
      .select({
        copyId: mediaCopies.id,
        episodeId: mediaCopies.episodeId,
        platform: mediaCopies.platform,
        divergence: mediaCopies.divergence,
        status: mediaCopies.status,
        error: mediaCopies.error,
        assetId: mediaEpisodes.sourceId,
        assetTitle: objects.title,
        episodeTitle: mediaEpisodes.title,
      })
      .from(mediaCopies)
      .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
      .leftJoin(objects, eq(objects.id, mediaEpisodes.sourceId))
      .where(
        and(
          eq(mediaEpisodes.ownerSub, actor.sub),
          eq(mediaEpisodes.sourceKind, "asset"),
          eq(mediaCopies.status, "failed"),
        ),
      )
      .orderBy(desc(mediaCopies.updatedAt))
      .limit(ASSET_PUBLISH_MAX_BATCH)
      .all();

    return rows.map((row) => ({
      copyId: row.copyId,
      episodeId: row.episodeId,
      assetId: row.assetId,
      assetTitle: row.assetTitle ?? row.episodeTitle,
      platform: row.platform as MediaPlatformId,
      divergence: (row.divergence ?? null) as MediaDivergence | null,
      status: row.status as MediaCopyStatus,
      error: row.error ?? null,
    }));
  }

  const copy = getCopyOwned(db, actor.sub, input.copyId!);
  if (input.channel && input.channel !== copy.platform) {
    throw new ValidationError("渠道和这条发布记录的平台不一致", {
      field: "channel",
    });
  }
  const episode = getEpisode(db, actor.sub, copy.episodeId);
  return [
    {
      copyId: copy.id,
      episodeId: copy.episodeId,
      assetId: episode.sourceId,
      assetTitle: episode.title,
      platform: copy.platform,
      divergence: copy.divergence,
      status: copy.status,
      error: copy.error,
    },
  ];
}

/**
 * 按渠道重发（ADR-119）。
 *
 * 只改这条发布记录的状态，不新建期、不重新生成文案：同一条 `media_copies`
 * 记录沿用原资产、原文案、原发散度，交给现有 `publishEpisode` 走一遍发布
 * 规则（登录预检、每日上限、配图、桥接降级）。`copyIds` 让它只尝试这一条；
 * 其他渠道的记录不动。
 */
export async function republishAssetCopies(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  options: AssetPublishOptions = {},
): Promise<AssetRepublishResult> {
  const input = parseRepublishInput(body);
  const targets = republishTargets(db, actor, input);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const items: AssetRepublishItem[] = [];

  for (const target of targets) {
    if (!REPUBLISHABLE_STATUSES.includes(target.status)) {
      items.push({
        ...target,
        status: target.status,
        published: 0,
        manual: 0,
        failed: 0,
        reason:
          target.status === "published"
            ? "这条已经发布，不需要重发"
            : "这条正在发布中，等这一轮结束再重发",
      });
      continue;
    }

    // 先落「排队中」并留审计，页面轮询能立刻看到状态变化；
    // 发布结果随后由 publishEpisode 回写同一条记录。
    // 上一次「结果未知」的说明要保留：桥接重发前据此先查平台是否已发，
    // 避免同一内容发两遍。其他失败原因照旧清空。
    const keepUnknown = isPublishUnknownNote(target.error);
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      database
        .update(mediaCopies)
        .set({
          status: "queued",
          error: keepUnknown ? target.error : null,
          updatedAt: nowIso,
        })
        .where(eq(mediaCopies.id, target.copyId))
        .run();
      writeAudit(database, {
        actor,
        action: "media.copy.republish",
        targetType: "media_copy",
        targetId: target.copyId,
        detail: {
          platform: target.platform,
          episodeId: target.episodeId,
          divergence: target.divergence,
          scope: input.allFailed ? "all-failed" : "single",
          precheckExisting: keepUnknown,
        },
        createdAt: nowIso,
      });
    });

    try {
      const outcome = await publishEpisode(db, actor, target.episodeId, {
        bridge: options.bridge,
        now,
        visuals: options.deps?.visuals,
        copyIds: [target.copyId],
      });
      const updated = getCopyOwned(db, actor.sub, target.copyId);
      items.push({
        ...target,
        status: updated.status,
        published: outcome.published,
        manual: outcome.manual,
        failed: outcome.failed,
        reason: outcome.reason ?? updated.error ?? null,
      });
    } catch (error) {
      const reason = safeError(error);
      items.push({
        ...target,
        status: "failed",
        published: 0,
        manual: 0,
        failed: 1,
        reason,
      });
    }
  }

  return {
    total: items.length,
    published: items.reduce((sum, item) => sum + item.published, 0),
    manual: items.reduce((sum, item) => sum + item.manual, 0),
    failed: items.reduce((sum, item) => sum + item.failed, 0),
    items,
  };
}
