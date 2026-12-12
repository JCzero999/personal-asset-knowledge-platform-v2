import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { ConflictError } from "@/domain/errors";
import {
  INGEST_EXCLUDED_CATEGORY_CODES,
  INGEST_MAX_NEW_CATEGORIES,
  INGEST_MAX_NEW_TAGS,
  INGEST_MAX_NEW_TAGS_PER_RUN,
  INGEST_SOURCE_LABEL,
} from "@/lib/ingest";
import { sanitizeOutboundText } from "@/lib/outbound-sanitizer";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ingestItems, objectTags, objects, tags } from "@/server/db/schema";
import { SqliteObjectRepository } from "@/server/repositories/sqlite-object-repository";
import { writeAudit } from "@/server/services/audit-service";
import type { AssetAiDeps } from "@/shared/contracts/asset-ai";
import {
  TAGGING_MIN_CONFIDENCE,
  classifyAndTag,
  findSimilarLabel,
  type TaggingResult,
} from "@/server/services/tagging-service";
import { listCategories, listVocabulary } from "@/server/services/vocabulary-service";

import type { PassedIngestItem } from "./store";
import { markIngestItemDraft } from "./store";

/**
 * 通过初判的条目 → 工作台资产草稿（ADR-136）。
 *
 * 生成的是一条 `type=asset / library=external / ai_status=unscored` 草稿，
 * 不进内库、不直接打分；写完交给既有生命周期队列自然推进。
 *
 * 大类与标签都可以新增，但先与现有词表做相似度合并（复用相近词条），
 * 新增有运行级上限，所有词表动作都写审计并标注来源。分类模型不可用时
 * 草稿照常创建，分类落到「未分类」，不因一次分类失败丢掉内容。
 */

const CLASSIFY_PREVIEW_CHARS = 4000;
const EXCLUDED_PROCESS_TAG_LABELS = ["内容抓取", "自动入库", "AI 初判"] as const;

const INGEST_TAG_EXTRA_RULES = [
  "category 只能从「现有分类」里选，原样输出名称；不要输出 article / github 这类旧的内容形态代码。",
  "不要用「内容抓取」「自动入库」「AI 初判」这类流程词作标签。",
  "tags 先复用「现有标签」里的词；确实没有相近的才新建。",
  "tags 必须是内容主题词，例如「简历筛选」「开源模型」；不要用系统 / 流程类词。",
];

const EXCLUDED_CATEGORY_CODES = new Set<string>(INGEST_EXCLUDED_CATEGORY_CODES);

export interface ResolvedCategory {
  code: string;
  label: string;
  /** 模型/旧逻辑给出了旧形态分类，这里改到了真实大类或兜底分类。 */
  remappedFrom: { code: string; label: string } | null;
}

function preview(value: string): string {
  const chars = Array.from(value);
  return chars.length <= CLASSIFY_PREVIEW_CHARS
    ? value
    : chars.slice(0, CLASSIFY_PREVIEW_CHARS).join("");
}

function activeCategories(db: AppDatabase) {
  return listCategories(db).filter((row) => row.state === "active");
}

/** 入库可选的真实大类：排除旧的内容形态 / 系统分类。 */
function eligibleCategories(db: AppDatabase) {
  return activeCategories(db).filter((row) => !EXCLUDED_CATEGORY_CODES.has(row.code));
}

function fallbackCategory(db: AppDatabase): ResolvedCategory {
  const active = activeCategories(db);
  const hit =
    active.find((row) => row.code === "uncategorized") ??
    eligibleCategories(db)[0] ??
    active[0];
  if (!hit) {
    throw new ConflictError("还没有任何启用的分类，先到词表里建一个分类再转草稿");
  }
  return { code: hit.code, label: hit.label, remappedFrom: null };
}

/**
 * 把分类结果落到真实大类。
 *
 * 模型偶尔仍会输出 article / github 这类旧形态分类（也可能来自旧词表）。
 * 这类 code 不写进草稿：先在真实大类里找最相近的复用，找不到再用「未分类」
 * 兜底。旧词条本身不改、不删。
 */
function resolveCategory(
  db: AppDatabase,
  categoryCode: string | null,
  categoryLabel: string | null,
): ResolvedCategory {
  const eligible = eligibleCategories(db);
  if (categoryCode && !EXCLUDED_CATEGORY_CODES.has(categoryCode)) {
    const hit = activeCategories(db).find((row) => row.code === categoryCode);
    return {
      code: categoryCode,
      label: hit?.label ?? categoryLabel ?? categoryCode,
      remappedFrom: null,
    };
  }

  const preferred = (categoryLabel ?? "").trim();
  if (preferred) {
    const similar = findSimilarLabel(preferred, eligible, 0.6);
    if (similar) {
      return {
        code: similar.code,
        label: similar.label,
        remappedFrom: categoryCode
          ? { code: categoryCode, label: categoryLabel ?? categoryCode }
          : null,
      };
    }
  }

  const fallback = fallbackCategory(db);
  return {
    ...fallback,
    remappedFrom: categoryCode
      ? { code: categoryCode, label: categoryLabel ?? categoryCode }
      : null,
  };
}

function asciiWordPattern(label: string): RegExp {
  return new RegExp(
    `(^|[^a-z0-9])${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`,
  );
}

/**
 * 模型没给出可用标签时的确定性兜底：从现有标签里找正文中真实出现的词。
 * 只复用已有标签，不新建；最多 3 个。
 */
function fallbackTagLabels(
  db: AppDatabase,
  item: PassedIngestItem,
  excludedTagLabels: readonly string[],
): string[] {
  const text = [item.title, item.summary, ...item.aiKeyPoints].join("\n").toLowerCase();
  if (!text.trim()) return [];
  const excluded = new Set(excludedTagLabels.map((label) => label.trim().toLowerCase()));
  const matches = listVocabulary(db).tags
    .filter((tag) => !excluded.has(tag.label.trim().toLowerCase()))
    .filter((tag) => {
      const label = tag.label.trim().toLowerCase();
      if (Array.from(label).length < 2) return false;
      return /^[\x00-\x7F]+$/.test(label)
        ? asciiWordPattern(label).test(text)
        : text.includes(label);
    })
    .sort((left, right) => Array.from(right.label).length - Array.from(left.label).length);

  const picked: string[] = [];
  for (const tag of matches) {
    if (!picked.includes(tag.label)) picked.push(tag.label);
    if (picked.length >= INGEST_MAX_NEW_TAGS) break;
  }
  return picked;
}

/** 草稿正文：结论摘要 + 3–5 条要点 + 来源名；过出站过滤，不带 URL。 */
export function buildIngestDraftDescription(item: PassedIngestItem): string {
  const summary = (item.summary || item.aiReason || item.title).trim();
  const points = item.aiKeyPoints.slice(0, 5);
  const raw = [
    summary,
    points.length > 0 ? `\n要点：\n${points.map((point) => `- ${point}`).join("\n")}` : "",
    `\n来源：${INGEST_SOURCE_LABEL[item.source] ?? item.source}`,
  ]
    .join("")
    .trim();

  return sanitizeOutboundText(raw).text.trim();
}

export interface ConvertIngestOptions {
  /** 本次运行已用掉的词表预算；用于把「一次运行最多几个」真正落到全局。 */
  usedNewTags?: number;
  usedNewCategories?: number;
}

export interface ConvertIngestResult {
  objectId: string;
  categoryCode: string;
  categoryLabel: string;
  tags: string[];
  createdTags: string[];
  createdCategories: Array<{ code: string; label: string }>;
  /** 与现有词条相近而直接复用的记录；不删除旧词条。 */
  similarityMerges: Array<{ kind: "category" | "tag"; from: string; to: string }>;
  /** 新建分类后，按共同标签回溯改类的历史入库草稿。 */
  syncedObjects: Array<{ objectId: string; previousCategoryCode: string | null }>;
}

export interface IngestDraftClassification {
  tagging: TaggingResult;
  category: ResolvedCategory;
  tagLabels: string[];
  /** 模型没给标签时，从正文命中的现有标签兜底结果。 */
  fallbackTags: string[];
  notes: string[];
}

/**
 * 分类 + 标签决策，转草稿与历史修复共用。
 *
 * 只把真实大类交给模型；标签优先复用现有词条；模型不可用时仍返回结果，
 * 由调用方决定是否接受兜底分类。
 */
export async function classifyIngestItemForDraft(
  db: AppDatabase,
  actor: ActorContext,
  item: PassedIngestItem,
  deps: AssetAiDeps = {},
  options: ConvertIngestOptions = {},
): Promise<IngestDraftClassification> {
  const pointsText = item.aiKeyPoints.map((point) => `- ${point}`).join("\n");
  const eligible = eligibleCategories(db);
  // 没有真实大类时给一个不可能命中的占位，让模型按内容新建；
  // 不能传空数组（会被 classifyAndTag 当成「全部分类」而放回旧形态）。
  const categoryScope =
    eligible.length > 0 ? eligible.map((row) => row.label) : ["（暂无可复用大类）"];

  const tagging = await classifyAndTag(
    db,
    actor,
    {
      filename: item.title,
      text: preview([item.title, item.summary, pointsText].filter(Boolean).join("\n")),
      // 只把真实大类交给模型；旧内容形态不再参与选择。
      categoryScope,
      topicTags: false,
      extraRules: INGEST_TAG_EXTRA_RULES,
    },
    {
      allowNewCategories: true,
      allowNewTags: true,
      // 每次运行最多 12 个新标签（安全阀），每个草稿最多 3 个。
      maxNewTags: INGEST_MAX_NEW_TAGS_PER_RUN,
      maxNewTagsPerItem: INGEST_MAX_NEW_TAGS,
      maxNewCategories: INGEST_MAX_NEW_CATEGORIES,
      usedNewTags: options.usedNewTags ?? 0,
      usedNewCategories: options.usedNewCategories ?? 0,
      rejectBelowConfidence: TAGGING_MIN_CONFIDENCE,
      degradeOnError: true,
      mergeSimilarVocabulary: true,
      excludedTagLabels: EXCLUDED_PROCESS_TAG_LABELS,
    },
    deps,
  );

  const category = resolveCategory(db, tagging.categoryCode, tagging.categoryLabel);
  const fallbackTags =
    tagging.tagLabels.length === 0
      ? fallbackTagLabels(db, item, EXCLUDED_PROCESS_TAG_LABELS)
      : [];
  const tagLabels = tagging.tagLabels.length > 0 ? tagging.tagLabels : fallbackTags;
  const notes = [...tagging.notes];
  if (fallbackTags.length > 0) {
    notes.push(`模型未给可用标签，按正文复用现有标签：${fallbackTags.join("、")}`);
  }

  return { tagging, category, tagLabels, fallbackTags, notes };
}

export async function convertIngestItemToDraft(
  db: AppDatabase,
  actor: ActorContext,
  item: PassedIngestItem,
  deps: AssetAiDeps = {},
  now: Date = new Date(),
  options: ConvertIngestOptions = {},
): Promise<ConvertIngestResult> {
  const nowIso = now.toISOString();
  const { tagging, category, tagLabels, fallbackTags, notes: vocabularyNotes } =
    await classifyIngestItemForDraft(db, actor, item, deps, options);

  const description = buildIngestDraftDescription(item);
  const object = await new SqliteObjectRepository(db).create({
    type: "asset",
    title: item.title,
    description,
    library: "external",
    source: "imported",
    origin: "imported",
    sourceType: "external_direct",
    category: category.code,
    tags: tagLabels,
    priority: "medium",
    ownerSub: actor.sub,
    aiStatus: "unscored",
    contentSnapshot: preview(description),
    contentSnapshotAt: nowIso,
  });

  markIngestItemDraft(
    db,
    item.id,
    { draftObjectId: object.id, categoryCode: category.code, tags: tagLabels },
    nowIso,
  );

  // 新建分类时，把共享 ≥2 个标签、仍无分类的历史入库草稿同步到新分类。
  // 只动本流水线创建的外库草稿，不碰手写资产；每条都留旧分类，可查可改回。
  let syncedObjects: ConvertIngestResult["syncedObjects"] = [];
  if (tagging.createdCategories.length > 0 && tagLabels.length > 0) {
    syncedObjects = syncIngestDraftCategory(
      db,
      actor,
      {
        categoryCode: category.code,
        categoryLabel: category.label,
        tagLabels,
        excludeObjectId: object.id,
        nowIso,
      },
    );
  }

  const vocabularyChanged =
    tagging.createdCategories.length > 0 ||
    tagging.createdTags.length > 0 ||
    tagging.similarityMerges.length > 0;

  writeAudit(db, {
    actor,
    action: "ingest.item.draft",
    targetType: "object",
    targetId: object.id,
    detail: {
      ingestItemId: item.id,
      source: item.source,
      url: item.url,
      aiScore: item.aiScore,
      categoryCode: category.code,
      categorySource: category.remappedFrom ? "ingest.remap" : "ingest",
      categoryRemap: category.remappedFrom,
      tags: tagLabels,
      fallbackTags,
      createdCategories: tagging.createdCategories,
      createdTags: tagging.createdTags,
      similarityMerges: tagging.similarityMerges,
      syncedObjects,
      tagSource: "ingest",
      vocabularyNotes,
      degraded: tagging.degraded,
      degradedReason: tagging.degradedReason,
    },
    createdAt: nowIso,
  });

  if (vocabularyChanged) {
    writeAudit(db, {
      actor,
      action: "ingest.vocabulary",
      targetType: "vocabulary",
      targetId: item.id,
      detail: {
        source: "ingest",
        ingestItemId: item.id,
        categoryCode: category.code,
        categoryRemap: category.remappedFrom,
        categoryCreated: tagging.createdCategories,
        tagsCreated: tagging.createdTags,
        similarityMerges: tagging.similarityMerges,
        syncedObjects,
        notes: vocabularyNotes,
        /** 可查：词表动作都在审计里；撤销走现有词表管理页的改名/合并/停用。 */
        undo: "vocabulary.admin",
      },
      createdAt: nowIso,
    });
  }

  return {
    objectId: object.id,
    categoryCode: category.code,
    categoryLabel: category.label,
    tags: tagLabels,
    createdTags: tagging.createdTags,
    createdCategories: tagging.createdCategories,
    similarityMerges: tagging.similarityMerges,
    syncedObjects,
  };
}

interface CategorySyncInput {
  categoryCode: string;
  categoryLabel: string;
  tagLabels: readonly string[];
  excludeObjectId: string;
  nowIso: string;
}

/** 只同步 `ingest_items.draft_object_id` 指向的本流水线草稿；返回旧分类，审计里可据此改回。 */
function syncIngestDraftCategory(
  db: AppDatabase,
  actor: ActorContext,
  input: CategorySyncInput,
): Array<{ objectId: string; previousCategoryCode: string | null }> {
  const labels = [...new Set(input.tagLabels.map((label) => label.trim()).filter(Boolean))];
  if (labels.length === 0) return [];

  const rows = db
    .select({
      id: objects.id,
      categoryCode: objects.categoryCode,
      shared: sql<number>`count(distinct ${tags.id})`,
    })
    .from(objects)
    .innerJoin(ingestItems, eq(ingestItems.draftObjectId, objects.id))
    .innerJoin(objectTags, eq(objectTags.objectId, objects.id))
    .innerJoin(tags, eq(tags.id, objectTags.tagId))
    .where(
      and(
        eq(objects.ownerSub, actor.sub),
        eq(ingestItems.ownerSub, actor.sub),
        eq(objects.type, "asset"),
        eq(objects.library, "external"),
        eq(objects.source, "imported"),
        eq(objects.origin, "imported"),
        isNull(objects.deletedAt),
        ne(objects.id, input.excludeObjectId),
        inArray(tags.label, labels),
        sql`(${objects.categoryCode} IS NULL OR ${objects.categoryCode} = 'uncategorized')`,
      ),
    )
    .groupBy(objects.id)
    .having(sql`count(distinct ${tags.id}) >= 2`)
    .all();

  const synced: Array<{ objectId: string; previousCategoryCode: string | null }> = [];
  for (const row of rows) {
    db.update(objects)
      .set({
        categoryCode: input.categoryCode,
        revision: sql`${objects.revision} + 1`,
        updatedAt: input.nowIso,
      })
      .where(eq(objects.id, row.id))
      .run();
    writeAudit(db, {
      actor,
      action: "ingest.category.sync",
      targetType: "object",
      targetId: row.id,
      detail: {
        categoryCode: input.categoryCode,
        categoryLabel: input.categoryLabel,
        previousCategoryCode: row.categoryCode,
        sharedTags: input.tagLabels,
        source: "ingest",
        undo: {
          action: "objects.category.update",
          objectId: row.id,
          categoryCode: row.categoryCode,
        },
      },
      createdAt: input.nowIso,
    });
    synced.push({ objectId: row.id, previousCategoryCode: row.categoryCode });
  }
  return synced;
}
