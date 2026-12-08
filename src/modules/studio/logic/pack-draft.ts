import { eq } from "drizzle-orm";

import { ConflictError } from "@/domain/errors";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { generatedPacks } from "@/server/db/schema";
import { SqliteObjectRepository } from "@/server/repositories/sqlite-object-repository";
import type { AssetAiDeps } from "@/server/services/asset-ai";
import { writeAudit } from "@/server/services/audit-service";
import {
  TAGGING_MIN_CONFIDENCE,
  classifyAndTag,
} from "@/server/services/tagging-service";
import { listCategories } from "@/server/services/vocabulary-service";

import type { GeneratedPackView } from "./pack-service";

/**
 * 生成知识包 → 外库作品草稿（自动）。
 *
 * 只写一条 `type=work / library=external / status=draft` 的对象，让生成物
 * 能走既有的 draft → finished → published → practiced 流水线：
 * - `source='ai_extracted'`（ADR-008：谁写的）；
 * - `origin='self'`（在自己的系统里生成，不是从外部导入）；
 * - `source_type` 恒为 NULL——该字段只属于资产，作品由数据库 CHECK 钉死；
 * - 分类 / 标签来自现有词表，不新建、不伪造。
 *
 * 分类模型不可用或置信度低时照常创建草稿：分类落到「未分类」、标签留空，
 * 并写日志说明。不能因为一次分类失败丢掉已经生成好的知识包。
 */

/** 与批量导入的正文预览同一口径：只把前 4000 字给分类模型。 */
const CLASSIFY_PREVIEW_CHARS = 4_000;
const SOURCE_NOTE_MAX = 200;

/**
 * 生成知识包不写进草稿的流程 / 系统标签。
 *
 * 「批量导入」是导入流程自己的标记，不是内容主题；出现在知识包草稿上会
 * 污染星系的小类节点。清单集中在这里，后续要加别的流程词只改这一处。
 * 只过滤写进对象的结果，不删除词表标签，也不影响批量导入路径。
 */
const EXCLUDED_PROCESS_TAG_LABELS = ["批量导入"] as const;

const PACK_TAG_EXTRA_RULES = [
  "不要用导入方式、系统、流程类词作标签。",
  "tags 必须是内容主题词，例如「简历筛选」「转行路径」；不要用「批量导入」「系统」「流程」这类过程词。",
];

export interface PackDraftResult {
  objectId: string;
  categoryCode: string;
  categoryLabel: string;
  tags: string[];
  /** true = 分类没有可用判断，已落「未分类」+ 空标签。 */
  degraded: boolean;
  degradedReason: string | null;
}

/** 草稿兜底分类：未分类可用就用它，否则取第一个启用分类。 */
function fallbackCategory(db: AppDatabase): { code: string; label: string } {
  const active = listCategories(db).filter((row) => row.state === "active");
  const hit = active.find((row) => row.code === "uncategorized") ?? active[0];

  if (!hit) {
    throw new ConflictError("还没有任何启用的分类，请先到词表里建一个分类再生成知识包");
  }

  return { code: hit.code, label: hit.label };
}

function preview(value: string): string {
  const chars = Array.from(value);
  return chars.length <= CLASSIFY_PREVIEW_CHARS
    ? value
    : chars.slice(0, CLASSIFY_PREVIEW_CHARS).join("");
}

/**
 * 为一份刚生成的知识包建外库作品草稿，并把 object_id 回写 `generated_packs`。
 *
 * 模型调用在事务外；草稿与关联在同一笔写入后各自提交。分类失败只降级，
 * 不让已生成的知识包丢失。
 */
export async function createDraftFromGeneratedPack(
  db: AppDatabase,
  actor: ActorContext,
  pack: GeneratedPackView,
  deps: AssetAiDeps = {},
): Promise<PackDraftResult> {
  const tagging = await classifyAndTag(
    db,
    actor,
    {
      filename: pack.title,
      text: preview(pack.bodyMarkdown),
      categoryScope: null,
      topicTags: false,
      extraRules: PACK_TAG_EXTRA_RULES,
    },
    {
      // 只复用现有词表：不新建分类、不新建标签（ADR-023 / 本轮需求）。
      allowNewCategories: false,
      allowNewTags: false,
      rejectBelowConfidence: TAGGING_MIN_CONFIDENCE,
      degradeOnError: true,
      excludedTagLabels: EXCLUDED_PROCESS_TAG_LABELS,
    },
    deps,
  );

  let categoryCode = tagging.categoryCode;
  let categoryLabel = tagging.categoryLabel;

  if (!categoryCode) {
    const fallback = fallbackCategory(db);
    categoryCode = fallback.code;
    categoryLabel = fallback.label;
  }

  const object = await new SqliteObjectRepository(db).create({
    type: "work",
    title: pack.title,
    description: pack.summary,
    library: "external",
    source: "ai_extracted",
    origin: "self",
    category: categoryCode,
    tags: tagging.tagLabels,
    priority: "medium",
    ownerSub: actor.sub,
    // 追溯用：从草稿能找回是哪一份生成知识包。
    sourceNote: `生成知识包 ${pack.id}`.slice(0, SOURCE_NOTE_MAX),
  });

  const now = new Date().toISOString();

  db.update(generatedPacks)
    .set({ objectId: object.id, updatedAt: now })
    .where(eq(generatedPacks.id, pack.id))
    .run();

  writeAudit(db, {
    actor,
    action: "studio.pack.draft_object",
    targetType: "object",
    targetId: object.id,
    detail: {
      packId: pack.id,
      categoryCode,
      tags: tagging.tagLabels,
      degraded: tagging.degraded,
      degradedReason: tagging.degradedReason,
    },
    createdAt: now,
  });

  logTagging(pack.id, tagging.degraded, tagging.degradedReason, tagging.notes);

  return {
    objectId: object.id,
    categoryCode,
    categoryLabel: categoryLabel ?? categoryCode,
    tags: tagging.tagLabels,
    degraded: tagging.degraded,
    degradedReason: tagging.degradedReason,
  };
}

function logTagging(
  packId: string,
  degraded: boolean,
  degradedReason: string | null,
  notes: readonly string[],
): void {
  if (degraded) {
    console.warn(
      `[studio] 生成知识包 ${packId} 的分类降级：${degradedReason ?? "未知原因"}；草稿分类留「未分类」、标签留空`,
    );
    return;
  }

  if (notes.length > 0) {
    console.info(`[studio] 生成知识包 ${packId} 分类说明：${notes.join("；")}`);
  }
}
