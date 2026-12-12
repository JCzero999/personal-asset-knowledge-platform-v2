import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { ConflictError } from "@/domain/errors";
import {
  INGEST_MAX_NEW_CATEGORIES,
  INGEST_MAX_NEW_TAGS,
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
} from "@/server/services/tagging-service";
import { listCategories } from "@/server/services/vocabulary-service";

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
  "不要用「内容抓取」「自动入库」「AI 初判」这类流程词作标签。",
  "tags 必须是内容主题词，例如「简历筛选」「开源模型」；不要用系统 / 流程类词。",
];

function preview(value: string): string {
  const chars = Array.from(value);
  return chars.length <= CLASSIFY_PREVIEW_CHARS
    ? value
    : chars.slice(0, CLASSIFY_PREVIEW_CHARS).join("");
}

function fallbackCategory(db: AppDatabase): { code: string; label: string } {
  const active = listCategories(db).filter((row) => row.state === "active");
  const hit = active.find((row) => row.code === "uncategorized") ?? active[0];
  if (!hit) {
    throw new ConflictError("还没有任何启用的分类，先到词表里建一个分类再转草稿");
  }
  return { code: hit.code, label: hit.label };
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

export async function convertIngestItemToDraft(
  db: AppDatabase,
  actor: ActorContext,
  item: PassedIngestItem,
  deps: AssetAiDeps = {},
  now: Date = new Date(),
  options: ConvertIngestOptions = {},
): Promise<ConvertIngestResult> {
  const nowIso = now.toISOString();
  const pointsText = item.aiKeyPoints.map((point) => `- ${point}`).join("\n");
  const tagging = await classifyAndTag(
    db,
    actor,
    {
      filename: item.title,
      text: preview(
        [item.title, item.summary, pointsText].filter(Boolean).join("\n"),
      ),
      categoryScope: null,
      topicTags: true,
      extraRules: INGEST_TAG_EXTRA_RULES,
    },
    {
      allowNewCategories: true,
      allowNewTags: true,
      maxNewTags: INGEST_MAX_NEW_TAGS,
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

  const category = tagging.categoryCode
    ? {
        code: tagging.categoryCode,
        label: tagging.categoryLabel ?? tagging.categoryCode,
      }
    : fallbackCategory(db);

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
    tags: tagging.tagLabels,
    priority: "medium",
    ownerSub: actor.sub,
    aiStatus: "unscored",
    contentSnapshot: preview(description),
    contentSnapshotAt: nowIso,
  });

  markIngestItemDraft(
    db,
    item.id,
    { draftObjectId: object.id, categoryCode: category.code, tags: tagging.tagLabels },
    nowIso,
  );

  // 新建分类时，把共享 ≥2 个标签、仍无分类的历史入库草稿同步到新分类。
  // 只动本流水线创建的外库草稿，不碰手写资产；每条都留旧分类，可查可改回。
  let syncedObjects: ConvertIngestResult["syncedObjects"] = [];
  if (tagging.createdCategories.length > 0 && tagging.tagLabels.length > 0) {
    syncedObjects = syncIngestDraftCategory(
      db,
      actor,
      {
        categoryCode: category.code,
        categoryLabel: category.label,
        tagLabels: tagging.tagLabels,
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
      categorySource: "ingest",
      tags: tagging.tagLabels,
      createdCategories: tagging.createdCategories,
      createdTags: tagging.createdTags,
      similarityMerges: tagging.similarityMerges,
      syncedObjects,
      tagSource: "ingest",
      vocabularyNotes: tagging.notes,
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
        categoryCreated: tagging.createdCategories,
        tagsCreated: tagging.createdTags,
        similarityMerges: tagging.similarityMerges,
        syncedObjects,
        notes: tagging.notes,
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
    tags: tagging.tagLabels,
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
