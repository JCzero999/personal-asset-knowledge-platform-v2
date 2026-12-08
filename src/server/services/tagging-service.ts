import {
  IMPORT_MAX_NEW_TAGS,
  IMPORT_VOCABULARY_MIN_CONFIDENCE,
} from "../../domain/import";
import { normalizeTag } from "../../domain/vocabulary";
import type { ActorContext } from "../authz";
import type { AppDatabase } from "../db/client";
import type { AssetAiDeps } from "./asset-ai";
import {
  classifyImportContent,
  planImportVocabulary,
  type CategoryOption,
  type ImportClassification,
  type TagOption,
} from "./import-ai";
import { createCategory, createTag, listCategories, listVocabulary } from "./vocabulary-service";

/**
 * 「分类 + 打标」的可复用服务。
 *
 * 从批量导入（ADR-032 / ADR-036）抽出来：词表读取、一次分类模型调用、
 * `planImportVocabulary` 的门槛判断放在一处。批量导入与生成知识包走同一条
 * 决策链，差别只在「允不允许新建词条」与「低置信度是否整体降级」。
 *
 * 边界：
 * - 模型只给判断；分类 / 标签必须落在现有词表里，除非调用方显式允许新建；
 * - 未知标签与未命中分类一律不静默新建（ADR-023），需要新建的路径由
 *   `allowNewTags` / `allowNewCategories` 明确打开；
 * - 模型不可用不等于整件事失败，调用方决定降级还是重试。
 */

export interface TaggingInput {
  /** 分类模型看到的标题（文件名或知识包标题）。 */
  filename: string;
  /** 正文开头；调用方负责截断。 */
  text: string;
  /**
   * 指定大类时只把这些分类名给模型（ADR-036）。
   * 为空 / 不传 = 从全部启用分类中选。
   */
  categoryScope?: readonly string[] | null;
  /** true = 指定大类，标签按本篇主题起名（ADR-036）。 */
  topicTags?: boolean;
  /** 追加到分类系统提示词的额外规则；只有传它的路径生效。 */
  extraRules?: readonly string[];
}

export interface TaggingOptions {
  /** 是否允许新建分类；默认 false（只复用现有词表）。 */
  allowNewCategories?: boolean;
  /** 是否允许新建标签；默认 false。 */
  allowNewTags?: boolean;
  /** 覆盖单次允许新建的标签上限；缺省 IMPORT_MAX_NEW_TAGS。 */
  maxNewTags?: number;
  /** 词表预算里已经用掉的标签 / 分类数（批量导入的作业级累计）。 */
  usedNewTags?: number;
  usedNewCategories?: number;
  /**
   * 低于此置信度整体降级：分类给空、标签给空，由调用方落兜底。
   * 不传 = 不整体降级（批量导入的既有行为：低置信度只在 plan 里不新建）。
   */
  rejectBelowConfidence?: number;
  /** 分类模型的异常要不要吞掉并降级；默认 false（批量导入靠失败重试）。 */
  degradeOnError?: boolean;
  /**
   * 最终标签里要排除的词（按归一化比较）。只影响写进对象的结果，
   * 不做词表删除；生成知识包用它挡掉「批量导入」这类流程 / 系统标签。
   */
  excludedTagLabels?: readonly string[];
}

export interface TaggingResult {
  classification: ImportClassification | null;
  /** 最终可用的分类 code；null = 没命中，调用方用兜底分类。 */
  categoryCode: string | null;
  categoryLabel: string | null;
  /** 最终要写进对象的标签（库内既有 label）。 */
  tagLabels: string[];
  /** 模型建议的标题；低置信度时为 null。生成知识包不使用它。 */
  title: string | null;
  /** 模型给的一句话说明；没有就是 null。 */
  summary: string | null;
  confidence: number | null;
  /** 给使用者看的说明：为什么某些词条没建 / 为什么降级。 */
  notes: string[];
  /** true = 这次没有可用的分类判断（模型不可用 / 脏数据 / 低置信度）。 */
  degraded: boolean;
  degradedReason: string | null;
  /** 模型置信度不足、词条没有按建议落地，需要人工再看一眼。 */
  needsManualConfirm: boolean;
  createdCategories: Array<{ code: string; label: string }>;
  createdTags: string[];
}

function degradedResult(reason: string, classification: ImportClassification | null = null): TaggingResult {
  return {
    classification,
    categoryCode: null,
    categoryLabel: null,
    tagLabels: [],
    title: null,
    summary: classification?.summary || null,
    confidence: classification?.confidence ?? null,
    notes: [reason],
    degraded: true,
    degradedReason: reason,
    needsManualConfirm: false,
    createdCategories: [],
    createdTags: [],
  };
}

/**
 * 读正文 → 分类模型 → 词表决策。批量导入与生成知识包共用。
 *
 * 异常语义由 `degradeOnError` 决定：批量导入让它抛（阶段失败自动重试），
 * 生成知识包让它降级（草稿照常创建，分类留空）。
 */
export async function classifyAndTag(
  db: AppDatabase,
  actor: ActorContext,
  input: TaggingInput,
  options: TaggingOptions = {},
  deps: AssetAiDeps = {},
): Promise<TaggingResult> {
  const categories = listCategories(db);
  const tagList = listVocabulary(db).tags;
  const activeCategories = categories.filter((row) => row.state === "active");

  const scopeLabels = input.categoryScope?.length
    ? activeCategories
        .filter((row) => input.categoryScope!.includes(row.label))
        .map((row) => row.label)
    : activeCategories.map((row) => row.label);

  let classification: ImportClassification | null = null;
  let unavailableReason: string | null = null;

  try {
    const result = await classifyImportContent(
      db,
      {
        filename: input.filename,
        text: input.text,
        categories: scopeLabels,
        tags: tagList.map((row) => row.label),
        topicTags: input.topicTags === true,
        ...(input.extraRules && input.extraRules.length > 0
          ? { extraRules: input.extraRules }
          : {}),
      },
      deps,
    );
    classification = result.classification;
    unavailableReason = result.reason;
  } catch (error) {
    if (!options.degradeOnError) throw error;
    unavailableReason = `分类模型不可用：${error instanceof Error ? error.message : String(error)}`;
  }

  if (!classification) {
    return degradedResult(unavailableReason ?? "待人工确认：没有拿到分类结果");
  }

  const threshold = options.rejectBelowConfidence;
  if (threshold !== undefined && classification.confidence < threshold) {
    return degradedResult(
      `模型置信度 ${Math.round(classification.confidence * 100)}% 低于 ${Math.round(
        threshold * 100,
      )}%，分类与标签留空`,
      classification,
    );
  }

  const categoryOptions: CategoryOption[] = categories.map((row) => ({
    code: row.code,
    label: row.label,
    normalized: row.normalized,
    state: row.state,
  }));
  const tagOptions: TagOption[] = tagList.map((row) => ({
    id: row.id,
    label: row.label,
    normalized: row.normalized,
  }));

  const plan = planImportVocabulary(
    classification,
    { categories: categoryOptions, tags: tagOptions },
    {
      newTags: options.usedNewTags ?? 0,
      newCategories: options.usedNewCategories ?? 0,
      ...(options.maxNewTags !== undefined ? { maxNewTags: options.maxNewTags } : {}),
    },
  );

  const notes = [...plan.notes];

  // 分类：允许新建才建；不允许时把模型建议的新分类降级为「没命中」。
  let categoryCode = plan.categoryCode;
  let categoryLabel =
    categories.find((row) => row.code === categoryCode)?.label ?? null;
  const createdCategories: Array<{ code: string; label: string }> = [];

  if (plan.newCategoryLabel) {
    if (options.allowNewCategories === true) {
      try {
        const created = createCategory(db, actor, {
          label: plan.newCategoryLabel,
          reuseExisting: true,
          source: "inline",
        });
        categoryCode = created.category.code;
        categoryLabel = created.category.label;
        if (created.created) {
          createdCategories.push({ code: created.category.code, label: created.category.label });
        }
      } catch (error) {
        notes.push(
          `分类「${plan.newCategoryLabel}」未新建：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    } else {
      notes.push(`分类「${plan.newCategoryLabel}」不在现有词表里，未新建，分类留待兜底`);
    }
  }

  // 标签：允许新建才建；不允许时丢弃模型新造的词，只保留库内既有标签。
  const tagLabels = [...plan.existingTagLabels];
  const createdTags: string[] = [];
  const droppedNewTags: string[] = [];

  if (options.allowNewTags === true && plan.newTagLabels.length > 0) {
    for (const label of plan.newTagLabels) {
      try {
        const tag = createTag(db, actor, { label });
        if (!tagLabels.includes(tag.label)) tagLabels.push(tag.label);
        createdTags.push(tag.label);
      } catch (error) {
        notes.push(
          `标签「${label}」未新建：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  } else if (plan.newTagLabels.length > 0) {
    droppedNewTags.push(...plan.newTagLabels);
    notes.push(
      `标签「${droppedNewTags.join("、")}」不在现有词表里，未新建，已忽略`,
    );
  }

  // 排除清单只作用于最终写进对象的标签；不改词表、不影响批量导入（默认不传）。
  const excludedNormalized = new Set(
    (options.excludedTagLabels ?? []).map((label) => normalizeTag(label)).filter(Boolean),
  );
  const keptTagLabels: string[] = [];
  const excludedHits: string[] = [];

  for (const label of dedupeByNormalized(tagLabels)) {
    if (excludedNormalized.has(normalizeTag(label))) {
      excludedHits.push(label);
      continue;
    }
    keptTagLabels.push(label);
  }

  if (excludedHits.length > 0) {
    notes.push(`已排除流程 / 系统标签：${excludedHits.join("、")}`);
  }

  return {
    classification,
    categoryCode: categoryCode ?? null,
    categoryLabel,
    tagLabels: keptTagLabels,
    title: plan.title,
    summary: classification.summary || null,
    confidence: classification.confidence,
    notes,
    degraded: false,
    degradedReason: null,
    needsManualConfirm: plan.needsManualConfirm,
    createdCategories,
    createdTags,
  };
}

function dedupeByNormalized(labels: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const label of labels) {
    const normalized = normalizeTag(label);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(label);
  }

  return result;
}

/** 标签上限的默认值，方便调用方拼预算。 */
export const TAGGING_DEFAULT_MAX_NEW_TAGS = IMPORT_MAX_NEW_TAGS;
/** 低置信度整体降级的推荐阈值（与 ADR-032 的词表门槛一致）。 */
export const TAGGING_MIN_CONFIDENCE = IMPORT_VOCABULARY_MIN_CONFIDENCE;
