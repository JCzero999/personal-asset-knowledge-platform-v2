import { and, eq, inArray } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import { sanitizePublicUrl } from "@/lib/identity";
import type {
  MediaCopyStatus,
  MediaDivergence,
  MediaEpisodeStatus,
  MediaPlatformId,
} from "@/lib/media";
import {
  sanitizeOutboundList,
  sanitizeOutboundText,
  type OutboundRemovalCategory,
} from "@/lib/outbound-sanitizer";
import { isStructurePlatformId } from "@/lib/structures";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { mediaCollections, mediaCopies, mediaEpisodes } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import { getStructurePromptContext } from "@/shared/contracts/structure-templates";

import {
  getCollectionOwned,
  resolveCollectionForPlatform,
} from "./collection-service";
import {
  parseContentManagement,
  type ContentManagementResult,
} from "./content-management";
import { getEpisode } from "./episode-service";
import { generateDouyinCopy, type DouyinCopyInput } from "./douyin-copy";
import { isRecord, readBodyMarkdown, readTitle } from "./fields";
import { activePlatforms, type MediaPlatform } from "./platforms";
import { ensureWechatImageDirectives } from "./wechat-html";
import {
  generateWechatArticle,
  type WechatArticleInput,
} from "./wechat-article";
import {
  generateXiaohongshuCopy,
  type XiaohongshuCopyInput,
  type XiaohongshuCopyResult,
} from "./xiaohongshu-copy";
import {
  runEpisodeVisuals,
  type EpisodeVisualGenerator,
} from "./visuals";

/**
 * 一期内容 → 各平台文案。
 *
 * 第一版用确定性规则改写，不调用模型：
 * 标题按平台字数截断，正文去 Markdown 记号，标签从题目里抽。
 * 人可以在页面上改；改过的草稿再次「生成文案」时才覆盖。
 */

export interface CopyView {
  id: string;
  episodeId: string;
  platform: MediaPlatformId;
  title: string;
  body: string;
  tags: string[];
  /** 轮播图，按发布顺序。空数组时退回 coverPath 单图。 */
  images: string[];
  /** 生成时实际注入的结构模板 id；未注入时为空数组（ADR-096）。 */
  structureTemplateIds: string[];
  /** 实际使用的发散度；旧记录或非资产发布路径可以是 null（ADR-119）。 */
  divergence: MediaDivergence | null;
  collectionId: string | null;
  /** 发布前内容管理结果（ADR-135）；没执行过为 null。 */
  contentManagement: ContentManagementResult | null;
  coverPath: string | null;
  mediaPath: string | null;
  status: MediaCopyStatus;
  externalUrl: string | null;
  error: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const TAG_STOPWORDS = new Set([
  "怎么",
  "什么",
  "如何",
  "为什么",
  "可以",
  "一个",
  "这个",
  "那个",
  "我们",
  "你们",
  "他们",
  "自己",
  "已经",
  "还是",
  "就是",
  "不是",
  "没有",
  "知识",
  "内容",
]);

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function parseImages(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function toView(row: typeof mediaCopies.$inferSelect): CopyView {
  return {
    id: row.id,
    episodeId: row.episodeId,
    platform: row.platform as MediaPlatformId,
    title: row.title,
    body: row.body,
    tags: parseTags(row.tags),
    images: parseImages(row.images),
    structureTemplateIds: parseTags(row.structureTemplateIds),
    divergence: (row.divergence ?? null) as MediaDivergence | null,
    collectionId: row.collectionId,
    contentManagement: parseContentManagement(row.contentManagement),
    coverPath: row.coverPath,
    mediaPath: row.mediaPath,
    status: row.status as MediaCopyStatus,
    externalUrl: row.externalUrl,
    error: row.error,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function markdownToPlain(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-zA-Z]*\n?/g, ""))
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "· ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function truncateTitle(title: string, max: number): string {
  const clean = title.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, Math.max(1, max - 1))}…`;
}

function extractTags(topicText: string, title: string, platform: MediaPlatform): string[] {
  const source = `${topicText} ${title}`;
  const candidates = source
    .split(/[\s，。！？、；：,.!?;:（）()【】\[\]“”"'’‘/\\|—\-]+/)
    .map((item) => item.trim().replace(/^#+/, ""))
    .filter((item) => item.length >= 2 && item.length <= 12 && !TAG_STOPWORDS.has(item));

  const unique: string[] = [];
  for (const item of candidates) {
    if (!unique.includes(item)) unique.push(item);
    if (unique.length >= platform.tagMax) break;
  }
  return unique;
}

interface CopySanitizeReport {
  field: "title" | "body" | "tags";
  removedChars: number;
  categories: OutboundRemovalCategory[];
}

interface BuiltCopy {
  row: typeof mediaCopies.$inferInsert;
  sanitize: CopySanitizeReport[];
}

function buildCopy(
  episode: { title: string; topicText: string; bodyMarkdown: string },
  platform: MediaPlatform,
  nowIso: string,
  body: string,
  collectionId: string | null,
  tagsOverride?: string[],
  structureTemplateIds: string[] = [],
  divergence: MediaDivergence | undefined = undefined,
): BuiltCopy {
  // 先按统一出站口径过滤，再截断标题：避免 URL 被截成半截后认不出来。
  const titleSanitized = sanitizeOutboundText(episode.title);
  const title = truncateTitle(titleSanitized.text, platform.titleMax) || "未命名内容";
  const bodySanitized = sanitizeOutboundText(body);
  const generatedTagResult = tagsOverride
    ? sanitizeOutboundList(
        tagsOverride
          .map((tag) => tag.trim().replace(/^#+/, ""))
          .filter((tag) => tag.length > 0 && tag.length <= 20)
          .filter((tag, index, list) => list.indexOf(tag) === index)
          .slice(0, platform.tagMax),
      )
    : { items: [] as string[], removedChars: 0, categories: [] as OutboundRemovalCategory[] };
  const generatedTags = generatedTagResult.items;
  // 抖音要求 3–5 个话题。模型少给时用同一套确定性抽取补齐，
  // 仍然凑不够就按实际数量发，不为凑数造无关标签。
  const deterministicTagResult = sanitizeOutboundList(
    extractTags(episode.topicText, episode.title, platform),
  );
  const deterministicTags = deterministicTagResult.items;
  const baseTags = generatedTags.length > 0 ? generatedTags : deterministicTags;
  const mergedTags =
    platform.id === "douyin" && baseTags.length < 3
      ? [...baseTags, ...deterministicTags.filter((tag) => !baseTags.includes(tag))].slice(
          0,
          platform.tagMax,
        )
      : baseTags.slice(0, platform.tagMax);
  const finalTagResult = sanitizeOutboundList(mergedTags);
  const tags = [...new Set(finalTagResult.items)];
  const tagRemovedChars =
    generatedTagResult.removedChars +
    deterministicTagResult.removedChars +
    finalTagResult.removedChars;
  const tagCategories = [
    ...new Set([
      ...generatedTagResult.categories,
      ...deterministicTagResult.categories,
      ...finalTagResult.categories,
    ]),
  ];

  const sanitize: CopySanitizeReport[] = [];
  if (titleSanitized.removedChars > 0) {
    sanitize.push({
      field: "title",
      removedChars: titleSanitized.removedChars,
      categories: titleSanitized.categories,
    });
  }
  if (bodySanitized.removedChars > 0) {
    sanitize.push({
      field: "body",
      removedChars: bodySanitized.removedChars,
      categories: bodySanitized.categories,
    });
  }
  if (tagRemovedChars > 0) {
    sanitize.push({
      field: "tags",
      removedChars: tagRemovedChars,
      categories: tagCategories,
    });
  }

  return {
    row: {
      id: ulid(),
      episodeId: "",
      platform: platform.id,
      title,
      body: bodySanitized.text,
      tags: JSON.stringify(tags),
      images: "[]",
      structureTemplateIds: JSON.stringify(structureTemplateIds),
      divergence: divergence ?? null,
      collectionId,
      coverPath: null,
      mediaPath: null,
      status: "draft",
      externalUrl: null,
      error: null,
      publishedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    sanitize,
  };
}

export interface PrepareResult {
  episodeId: string;
  copies: CopyView[];
  created: number;
  refreshed: number;
  /** 本次生成文案的目标平台。页面用它说明「发到哪几个平台」。 */
  platforms: MediaPlatformId[];
  /**
   * 配图结果摘要。`needs-source` / `needs-review` 时页面要提示补素材或等复核，
   * 不把没有通过复核的图放进发布流程。
   */
  visual: {
    status: string;
    reason: string | null;
    pointCount: number;
    cardCount: number;
    review: { status: string; score: number; reviewer: string; reason: string } | null;
  } | null;
}

/**
 * 目标平台：只收已接入的图文平台。
 *
 * 不传表示「沿用这一期已有的平台；一条文案都没有时用全部已接入图文平台」。
 * 显式传空数组不合法——一期至少要有 1 个目标平台，避免静默什么都不做。
 */
export function readPreparePlatforms(raw: unknown): MediaPlatformId[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new ValidationError("目标平台要写成数组", { field: "platforms" });
  }

  const active = activePlatforms("image-text");
  const platforms: MediaPlatformId[] = [];
  for (const item of raw) {
    const platform = active.find((candidate) => candidate.id === item);
    if (!platform) {
      throw new ValidationError("目标平台只能是已接入的图文平台（小红书、公众号、抖音）", {
        field: "platforms",
      });
    }
    if (!platforms.includes(platform.id)) platforms.push(platform.id);
  }
  if (platforms.length === 0) {
    throw new ValidationError("至少选择一个目标平台", { field: "platforms" });
  }
  return platforms;
}

function resolveTargets(
  db: AppDatabase,
  episodeId: string,
  requested: MediaPlatformId[] | undefined,
): MediaPlatform[] {
  const active = activePlatforms("image-text");
  if (requested) {
    return requested
      .map((id) => active.find((platform) => platform.id === id))
      .filter((platform): platform is MediaPlatform => Boolean(platform));
  }

  const existing = new Set(
    db
      .select({ platform: mediaCopies.platform })
      .from(mediaCopies)
      .where(eq(mediaCopies.episodeId, episodeId))
      .all()
      .map((row) => row.platform),
  );
  const inherited = active.filter((platform) => existing.has(platform.id));
  return inherited.length > 0 ? inherited : active;
}

export interface PrepareDeps {
  /**
   * 替身公众号正文生成器。测试用它避免真实模型请求；
   * 不传时调用 `generateWechatArticle`，没配模型或失败会退回原稿。
   */
  wechatArticle?: (input: WechatArticleInput) => Promise<string>;
  /**
   * 替身抖音图文生成器。测试用它避免真实模型请求；
   * 不传时调用 `generateDouyinCopy`，没配模型或失败会退回纯文本。
   */
  douyinCopy?: (input: DouyinCopyInput) => Promise<{
    body: string;
    tags: string[];
    source: "llm" | "fallback";
    note: string | null;
  }>;
  /**
   * 替身小红书结构化生成器（ADR-091）。只在有 active 模板时才会被调用；
   * 测试用它避免真实模型请求，不传时走 `generateXiaohongshuCopy`。
   */
  xiaohongshuCopy?: (input: XiaohongshuCopyInput) => Promise<XiaohongshuCopyResult>;
  /**
   * 自动配图。不传时按生产路径生成（测试运行器内自动 skipped）；
   * 传 false 关闭；单测可注入假生成器。
   */
  visuals?: EpisodeVisualGenerator | false;
}

export interface PrepareOptions {
  /** 目标平台；不传时沿用已有文案的平台，没有文案时用全部已接入图文平台。 */
  platforms?: MediaPlatformId[];
  /**
   * 内容发散度（ADR-119）。不传表示沿用旧路径（有模板 / 公众号才走模型改写），
   * 传 `faithful` 时完全不调用模型，只做排版。
   */
  divergence?: MediaDivergence;
  now?: Date;
  deps?: PrepareDeps;
}

/** 去掉正文第一行的 H1 标题，避免公众号正文重复标题；与生成器同一口径。 */
function stripLeadingTitle(markdown: string, title: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const firstIndex = lines.findIndex((line) => line.trim() !== "");
  if (firstIndex === -1) return markdown;
  const first = lines[firstIndex].trim();
  if (/^#\s+/.test(first) && first.replace(/^#\s+/, "").trim() === title.trim()) {
    lines.splice(firstIndex, 1);
    return lines.join("\n").trim();
  }
  return markdown.trim();
}

/**
 * 忠实整理：不调用模型，不增删原文观点与段落。
 *
 * 公众号保留 Markdown 原文，只去掉重复标题并补齐配图占位（排版）；
 * 小红书 / 抖音去掉 Markdown 记号，正文不按平台字数截断——截断留给
 * 发布时的 `fitCopyBody`，避免在生成阶段就悄悄删掉原文后半段。
 */
function faithfulBody(
  episode: { title: string; bodyMarkdown: string },
  platform: MediaPlatform,
  plain: string,
): string {
  if (platform.id === "wechat_mp") {
    const source = stripLeadingTitle(episode.bodyMarkdown, episode.title);
    return ensureWechatImageDirectives(source) || episode.bodyMarkdown;
  }
  return plain;
}

async function contentForPlatform(
  db: AppDatabase,
  episode: { title: string; topicText: string; bodyMarkdown: string },
  platform: MediaPlatform,
  structurePrompt: string,
  divergence: MediaDivergence | undefined,
  deps: PrepareDeps | undefined,
): Promise<{ body: string; tags?: string[]; usedStructure: boolean }> {
  const plainFull = markdownToPlain(episode.bodyMarkdown);

  // 忠实整理：不调用模型，不做任何改写。
  if (divergence === "faithful") {
    return {
      body: faithfulBody(episode, platform, plainFull),
      usedStructure: false,
    };
  }

  const plain = plainFull.slice(0, platform.bodyMax);

  if (platform.id === "douyin") {
    const input: DouyinCopyInput = {
      title: episode.title,
      topicText: episode.topicText,
      bodyMarkdown: episode.bodyMarkdown,
      fallbackBody: plain,
      structurePrompt,
      divergence,
    };
    const generated = deps?.douyinCopy
      ? await deps.douyinCopy(input)
      : await generateDouyinCopy(db, input);
    return {
      body: (generated.body.trim() || plain).slice(0, platform.bodyMax),
      tags: generated.tags,
      usedStructure: structurePrompt.trim() !== "" && generated.source === "llm",
    };
  }

  if (
    platform.id === "xiaohongshu" &&
    (structurePrompt.trim() || divergence === "polish")
  ) {
    const input: XiaohongshuCopyInput = {
      title: episode.title,
      topicText: episode.topicText,
      bodyMarkdown: episode.bodyMarkdown,
      fallbackBody: plain,
      structurePrompt,
      divergence,
    };
    const generated = deps?.xiaohongshuCopy
      ? await deps.xiaohongshuCopy(input)
      : await generateXiaohongshuCopy(db, input);
    return {
      body: (generated.body.trim() || plain).slice(0, platform.bodyMax),
      usedStructure: generated.source === "llm",
    };
  }

  if (platform.id !== "wechat_mp") {
    return { body: plain, usedStructure: false };
  }

  const input: WechatArticleInput = {
    title: episode.title,
    topicText: episode.topicText,
    bodyMarkdown: episode.bodyMarkdown,
    structurePrompt,
    divergence,
  };
  if (deps?.wechatArticle) {
    const generated = await deps.wechatArticle(input);
    return {
      body: generated.trim() || episode.bodyMarkdown,
      usedStructure: structurePrompt.trim() !== "",
    };
  }
  const generated = await generateWechatArticle(db, input);
  return {
    body: generated.body.trim() || episode.bodyMarkdown,
    usedStructure: structurePrompt.trim() !== "" && generated.source === "llm",
  };
}

/**
 * 按平台生成或刷新文案。
 *
 * 公众号正文会先等一次模型改写（`wechat-article.ts`），其余平台仍是确定性规则。
 * 只有需要新建或本来就是 `draft` 的平台才会等模型；已改过、已排期、已发布的
 * 文案不重新生成，也不会因为模型慢而拖住这些平台。
 */
export async function prepareCopies(
  db: AppDatabase,
  actor: ActorContext,
  episodeId: string,
  options: PrepareOptions = {},
): Promise<PrepareResult> {
  const episode = getEpisode(db, actor.sub, episodeId);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const requested = readPreparePlatforms(options.platforms);
  const platforms = resolveTargets(db, episodeId, requested);
  if (platforms.length === 0) {
    throw new DomainError("CONSTRAINT_VIOLATION", "没有可用的图文平台，先检查平台登记表");
  }

  /** 已排期的期，新文案直接进「排队中」；没有排期就先备着。 */
  const queuedStatus: MediaCopyStatus = episode.publishAt ? "queued" : "draft";

  const existingRows = db
    .select()
    .from(mediaCopies)
    .where(eq(mediaCopies.episodeId, episodeId))
    .all();
  const existingByPlatform = new Map(existingRows.map((row) => [row.platform, row]));

  // 公众号默认加入「对应合集」：先看这一期其它平台文案已经挂的合集名，
  // 在同一平台找同名合集；没有同名且该平台只有一个合集时用它。
  // 小红书仍由人在页面上选择，不自动猜。
  const siblingCollectionIds = [
    ...new Set(
      existingRows
        .map((row) => row.collectionId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const siblingCollectionNames =
    siblingCollectionIds.length > 0
      ? db
          .select({ name: mediaCollections.name })
          .from(mediaCollections)
          .where(
            and(
              eq(mediaCollections.ownerSub, actor.sub),
              inArray(mediaCollections.id, siblingCollectionIds),
            ),
          )
          .all()
          .map((row) => row.name)
      : [];
  const wechatDefaultCollection = platforms.some((item) => item.id === "wechat_mp")
    ? resolveCollectionForPlatform(
        db,
        actor.sub,
        "wechat_mp",
        siblingCollectionNames,
      )
    : null;

  // 先算好要生成的正文，再进事务；模型调用可能几十秒，不能占着写锁。
  const freshByPlatform = new Map<string, typeof mediaCopies.$inferInsert>();
  const sanitizeReports: {
    copyId: string;
    platform: MediaPlatformId;
    fields: CopySanitizeReport[];
    removedChars: number;
    categories: OutboundRemovalCategory[];
  }[] = [];
  for (const platform of platforms) {
    const existing = existingByPlatform.get(platform.id);
    if (existing && existing.status !== "draft") continue;
    // 每个平台只读一次 active 模板；没有 active 模板时 prompt 为空，
    // 生成路径与原来完全一致（ADR-091）。实际注入的模板 id 写进文案，
    // 供后续数据反馈按模板归因（ADR-096）。
    const structure = isStructurePlatformId(platform.id)
      ? getStructurePromptContext(db, actor.sub, platform.id)
      : null;
    const content = await contentForPlatform(
      db,
      episode,
      platform,
      structure?.prompt ?? "",
      options.divergence,
      options.deps,
    );
    // 只有最终正文确实由模型按模板生成时才记归属；模型失败退回原文时不记。
    const structureTemplateIds = content.usedStructure
      ? structure?.templates.map((template) => template.id) ?? []
      : [];
    const built = buildCopy(
      episode,
      platform,
      nowIso,
      content.body,
      platform.id === "wechat_mp" ? wechatDefaultCollection?.id ?? null : null,
      content.tags,
      structureTemplateIds,
      options.divergence,
    );
    freshByPlatform.set(platform.id, built.row);
    if (built.sanitize.length > 0) {
      sanitizeReports.push({
        copyId: existing?.id ?? built.row.id,
        platform: platform.id,
        fields: built.sanitize,
        removedChars: built.sanitize.reduce((sum, item) => sum + item.removedChars, 0),
        categories: [...new Set(built.sanitize.flatMap((item) => item.categories))],
      });
    }
  }

  let created = 0;
  let refreshed = 0;

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    for (const platform of platforms) {
      const fresh = freshByPlatform.get(platform.id);
      if (!fresh) continue;
      const existing = database
        .select()
        .from(mediaCopies)
        .where(
          and(
            eq(mediaCopies.episodeId, episodeId),
            eq(mediaCopies.platform, platform.id),
          ),
        )
        .get();

      if (!existing) {
        database
          .insert(mediaCopies)
          .values({ ...fresh, episodeId, status: queuedStatus })
          .run();
        created += 1;
        continue;
      }

      // 只刷新还没被改过、也没发过的草稿；人改过的文案保留。
      if (existing.status === "draft") {
        const collectionId =
          existing.collectionId === null && fresh.collectionId
            ? fresh.collectionId
            : undefined;
        database
          .update(mediaCopies)
          .set({
            title: fresh.title,
            body: fresh.body,
            tags: fresh.tags,
            structureTemplateIds: fresh.structureTemplateIds,
            // 没显式传新档位时保留这条记录原来的档位，不要刷新一次就清空。
            divergence: options.divergence ?? existing.divergence,
            status: queuedStatus,
            updatedAt: nowIso,
            ...(collectionId ? { collectionId } : {}),
          })
          .where(eq(mediaCopies.id, existing.id))
          .run();
        refreshed += 1;
      }
    }

    // 出站过滤有命中时记审计：谁、哪条文案、移除了多少字符、命中哪些类别。
    // 过滤本身不阻断生成；正文被删空的拦截放在发布前（publish-service）。
    if (sanitizeReports.length > 0) {
      writeAudit(database, {
        actor,
        action: "media.copies.sanitized",
        targetType: "media_episode",
        targetId: episodeId,
        detail: { copies: sanitizeReports },
        createdAt: nowIso,
      });
    }

    // 有排期就是「已排期」，没排期回到「待发布」；发布中 / 已发布不动。
    let nextEpisodeStatus: MediaEpisodeStatus | null = null;
    if (episode.publishAt) {
      if (episode.status === "draft" || episode.status === "ready") {
        nextEpisodeStatus = "scheduled";
      }
    } else if (episode.status === "draft" || episode.status === "scheduled") {
      nextEpisodeStatus = "ready";
    }
    if (nextEpisodeStatus) {
      database
        .update(mediaEpisodes)
        .set({ status: nextEpisodeStatus, updatedAt: nowIso })
        .where(eq(mediaEpisodes.id, episodeId))
        .run();
    }

    writeAudit(database, {
      actor,
      action: "media.copies.prepare",
      targetType: "media_episode",
      targetId: episodeId,
      detail: { created, refreshed, platforms: platforms.map((item) => item.id) },
      createdAt: nowIso,
    });
  });

  // 文案落库后再生成配图：Chrome 截图可能要几秒，不占用写事务。
  // 找不到 Chrome 只记 manual，不影响文案本身；页面刷新后仍能看到文案。
  // 正文要点不足或图卡复核没过时，把状态和原因带回页面，供下一步补素材。
  const visual = await runEpisodeVisuals(options.deps?.visuals, db, actor, episodeId, { now });

  return {
    episodeId,
    copies: listCopies(db, episodeId),
    created,
    refreshed,
    platforms: platforms.map((item) => item.id),
    visual: visual
      ? {
          status: visual.status,
          reason: visual.reason,
          pointCount: visual.pointCount,
          cardCount: visual.cards.length,
          review: visual.review
            ? {
                status: visual.review.status,
                score: visual.review.score,
                reviewer: visual.review.reviewer,
                reason: visual.review.reason,
              }
            : null,
        }
      : null,
  };
}

export function listCopies(db: AppDatabase, episodeId: string): CopyView[] {
  return db
    .select()
    .from(mediaCopies)
    .where(eq(mediaCopies.episodeId, episodeId))
    .all()
    .map(toView);
}

export function getCopyOwned(
  db: AppDatabase,
  ownerSub: string,
  copyId: string,
): CopyView {
  const row = db
    .select({ copy: mediaCopies, ownerSub: mediaEpisodes.ownerSub })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(and(eq(mediaCopies.id, copyId), eq(mediaEpisodes.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这条平台文案");
  return toView(row.copy);
}

export function readTagsInput(raw: unknown, max: number): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new ValidationError("标签要是数组", { field: "tags" });
  }
  const tags: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new ValidationError("标签只能是文字", { field: "tags" });
    }
    const tag = item.trim().replace(/^#+/, "");
    if (!tag) continue;
    if (tag.length > 30) {
      throw new ValidationError("单个标签最长 30 字", { field: "tags" });
    }
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > max) {
    throw new ValidationError(`这个平台最多 ${max} 个标签`, { field: "tags" });
  }
  return tags;
}

function readImagesInput(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) {
    throw new ValidationError("图片要写成数组", { field: "images" });
  }
  const images: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new ValidationError("图片路径只能是文字", { field: "images" });
    }
    const path = item.trim();
    if (!path) continue;
    if (path.length > 500) {
      throw new ValidationError("单张图片路径太长", { field: "images" });
    }
    if (!images.includes(path)) images.push(path);
  }
  if (images.length > max) {
    throw new ValidationError(`这个平台最多 ${max} 张图`, { field: "images" });
  }
  return images;
}

export function updateCopy(
  db: AppDatabase,
  actor: ActorContext,
  copyId: string,
  body: unknown,
  now: Date = new Date(),
): CopyView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = getCopyOwned(db, actor.sub, copyId);
  const platform = activePlatforms().find((item) => item.id === current.platform);
  if (!platform) {
    throw new ValidationError("这个平台还没接入，不能改文案", { field: "platform" });
  }
  if (current.status === "published") {
    throw new DomainError("INVALID_TRANSITION", "已发布的文案不能再改，可以另起一期", {
      copyId,
    });
  }

  const patch: Partial<typeof mediaCopies.$inferInsert> = {
    updatedAt: now.toISOString(),
  };
  if (body.title !== undefined) {
    const title = readTitle(body.title);
    if (title.length > platform.titleMax) {
      throw new ValidationError(`这个平台标题最多 ${platform.titleMax} 字`, { field: "title" });
    }
    patch.title = title;
  }
  if (body.body !== undefined) {
    const text = readBodyMarkdown(body.body);
    if (platform.id !== "wechat_mp" && text.length > platform.bodyMax) {
      throw new ValidationError(`这个平台正文最多 ${platform.bodyMax} 字`, { field: "body" });
    }
    patch.body = platform.id === "wechat_mp" ? text : text.slice(0, platform.bodyMax);
  }
  if (body.tags !== undefined) {
    patch.tags = JSON.stringify(readTagsInput(body.tags, platform.tagMax));
  }
  if (body.images !== undefined) {
    patch.images = JSON.stringify(readImagesInput(body.images, platform.imageMax));
  }
  if (body.collectionId !== undefined) {
    if (body.collectionId === null || body.collectionId === "") {
      patch.collectionId = null;
    } else if (typeof body.collectionId !== "string") {
      throw new ValidationError("合集 ID 要写文字", { field: "collectionId" });
    } else {
      const collection = getCollectionOwned(db, actor.sub, body.collectionId);
      if (collection.platform !== platform.id) {
        throw new ValidationError("这个合集不属于当前平台", { field: "collectionId" });
      }
      patch.collectionId = collection.id;
    }
  }
  if (body.coverPath !== undefined) {
    patch.coverPath = typeof body.coverPath === "string" && body.coverPath.trim()
      ? body.coverPath.trim()
      : null;
  }
  if (body.mediaPath !== undefined) {
    patch.mediaPath = typeof body.mediaPath === "string" && body.mediaPath.trim()
      ? body.mediaPath.trim()
      : null;
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database.update(mediaCopies).set(patch).where(eq(mediaCopies.id, copyId)).run();
    writeAudit(database, {
      actor,
      action: "media.copy.update",
      targetType: "media_copy",
      targetId: copyId,
      detail: { platform: current.platform },
      createdAt: now.toISOString(),
    });
  });

  return getCopyOwned(db, actor.sub, copyId);
}

export interface MarkPublishedInput {
  externalUrl: string | null;
}

/** 人工发布后回来登记链接。只对「等你点发布」或已备好的文案生效。 */
export function markCopyPublished(
  db: AppDatabase,
  actor: ActorContext,
  copyId: string,
  body: unknown,
  now: Date = new Date(),
): CopyView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = getCopyOwned(db, actor.sub, copyId);
  if (current.status !== "manual" && current.status !== "draft" && current.status !== "failed") {
    throw new DomainError("INVALID_TRANSITION", "这条文案不在可登记发布的状态", {
      status: current.status,
    });
  }

  let externalUrl: string | null = null;
  if (body.externalUrl !== undefined && body.externalUrl !== null && body.externalUrl !== "") {
    if (typeof body.externalUrl !== "string") {
      throw new ValidationError("链接格式不对", { field: "externalUrl" });
    }
    const parsed = sanitizePublicUrl(body.externalUrl);
    if (!parsed.ok) throw new ValidationError(parsed.reason, { field: "externalUrl" });
    externalUrl = parsed.url;
  }

  const nowIso = now.toISOString();
  // 发布登记时把合集一起记进审计；合集被删了也不影响登记。
  let collectionName: string | null = null;
  if (current.collectionId) {
    try {
      collectionName = getCollectionOwned(db, actor.sub, current.collectionId).name;
    } catch {
      collectionName = null;
    }
  }
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(mediaCopies)
      .set({
        status: "published",
        externalUrl,
        error: null,
        publishedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(mediaCopies.id, copyId))
      .run();

    const episode = database
      .select({ episodeId: mediaCopies.episodeId })
      .from(mediaCopies)
      .where(eq(mediaCopies.id, copyId))
      .get();
    if (episode) refreshEpisodeStatus(database, episode.episodeId, nowIso);

    writeAudit(database, {
      actor,
      action: "media.copy.mark_published",
      targetType: "media_copy",
      targetId: copyId,
      detail: {
        platform: current.platform,
        externalUrl,
        collectionId: current.collectionId,
        collectionName,
      },
      createdAt: nowIso,
    });
  });

  return getCopyOwned(db, actor.sub, copyId);
}

/** 按各平台文案状态回推一期状态。 */
export function refreshEpisodeStatus(
  db: AppDatabase,
  episodeId: string,
  nowIso: string,
): void {
  const copies = db
    .select({ status: mediaCopies.status })
    .from(mediaCopies)
    .where(eq(mediaCopies.episodeId, episodeId))
    .all();
  if (copies.length === 0) return;

  const published = copies.filter((item) => item.status === "published").length;
  const failed = copies.filter((item) => item.status === "failed").length;
  const status =
    published === copies.length
      ? "published"
      : published > 0
        ? "partial"
        : failed === copies.length
          ? "failed"
          : "ready";

  db.update(mediaEpisodes)
    .set({ status, updatedAt: nowIso })
    .where(eq(mediaEpisodes.id, episodeId))
    .run();
}
