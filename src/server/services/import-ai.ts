import {
  IMPORT_CATEGORY_MIN_CONFIDENCE,
  IMPORT_MAX_NEW_CATEGORIES,
  IMPORT_MAX_NEW_TAGS,
  IMPORT_TITLE_MIN_CONFIDENCE,
  IMPORT_VOCABULARY_MIN_CONFIDENCE,
  type StoredImportSummary,
} from "../../domain/import";
import {
  MAX_TAG_LENGTH,
  categoryLabelProblem,
  normalizeCategory,
  normalizeTag,
  tagLabelProblem,
} from "../../domain/vocabulary";
import type { AppDatabase } from "../db/client";
import { DomainError } from "../../domain/errors";
import { parseModelJson, createAssetAi, type AssetAiDeps } from "./asset-ai";

/**
 * 批量导入的「一次调用一个文件」分类（ADR-032 第 5、6 条）。
 *
 * 边界与 `asset-ai` 一致：模型只给判断，阈值与词表写入规则都在本地；
 * 模型不可用不抛给整批——调用方收到 `null` 后把草稿标「待人工确认」继续。
 */

const CLASSIFY_MAX_TOKENS = 800;
const MAX_TITLE = 200;
const MAX_SUMMARY = 500;
const MAX_PARSED_TAGS = 8;

export interface ImportClassification {
  /** 模型建议的标题；为空表示沿用文件名。 */
  title: string | null;
  /** 模型建议的分类标签（原样，可能不在词表里）。 */
  category: string | null;
  tags: string[];
  /** 0–1；解析不到时取 0（保守：不新建任何词条、不改标题）。 */
  confidence: number;
  summary: string;
}

export const CLASSIFY_SYSTEM_PROMPT = [
  "你是「个人知识与资产平台」的导入分类助手。",
  "任务：读一份刚导入的资料（文件名 + 正文开头），判断它是什么类型的内容，并给出分类与标签。",
  "",
  "规则：",
  "1. 只依据给定内容，不得编造正文里没有的信息。",
  "2. category：从「现有分类」里挑最贴切的一个，原样输出它的名称；都不合适时才给一个新分类名（2–8 个字的通用类别，不要出现具体人名、公司名或版本号）。",
  "3. tags：1–3 个，优先复用「现有标签」里的词；没有合适的再给新的短词（不超过 12 个字）。",
  "4. title：只有文件名明显是乱码、编号或无意义字符时才改写；否则输出空字符串。不超过 30 字，不带扩展名、不带序号。",
  "5. summary：40–80 字，说清这份资料讲什么、对使用者有什么用。",
  "6. confidence：0–1 的小数，表示你对 category 与 title 判断的整体把握。含糊、多主题、内容残缺时给 0.5 以下。",
  "",
  "只输出一个 JSON 对象，不要输出 Markdown 代码块、解释或前后缀。",
  '输出格式：{"title":"","category":"...","tags":["..."],"confidence":0.8,"summary":"..."}',
].join("\n");

export interface ClassifyPromptInput {
  filename: string;
  text: string;
  categories: readonly string[];
  tags: readonly string[];
  /** 指定大类（ADR-036）：标签改成「本篇主题的小类」，允许按主题新建。 */
  topicTags?: boolean;
  /** 追加到系统提示词的额外规则；不传时行为不变（批量导入仍用默认规则）。 */
  extraRules?: readonly string[];
}

const TOPIC_TAG_RULE =
  "3. tags：这份资料的小类。给 2–3 个能概括本篇主题的短词（2–8 个字），可以新起；只有主题确实相同时才复用「现有标签」里的词，不要硬套现成词条。";

const DEFAULT_TAG_RULE =
  "3. tags：1–3 个，优先复用「现有标签」里的词；没有合适的再给新的短词（不超过 12 个字）。";

/**
 * 指定大类时换掉「优先复用标签」那一条，其余规则不变。
 * `extraRules` 追加在输出格式前；调用方按路径传自己的额外约束。
 */
export function classifySystemPrompt(
  topicTags: boolean,
  extraRules: readonly string[] = [],
): string {
  const prompt = topicTags
    ? CLASSIFY_SYSTEM_PROMPT.replace(DEFAULT_TAG_RULE, TOPIC_TAG_RULE)
    : CLASSIFY_SYSTEM_PROMPT;

  if (extraRules.length === 0) return prompt;

  const extraBlock = ["", "额外规则：", ...extraRules.map((rule) => `- ${rule}`)].join("\n");
  const marker = "\n\n只输出一个 JSON 对象";

  const at = prompt.indexOf(marker);
  if (at === -1) return `${prompt}${extraBlock}`;
  return `${prompt.slice(0, at)}${extraBlock}${prompt.slice(at)}`;
}

export function buildClassifyUserPrompt(input: ClassifyPromptInput): string {
  const text = input.text.trim();

  return [
    `文件名：${input.filename}`,
    input.categories.length > 0
      ? `现有分类（优先从这里选，原样输出名称）：${input.categories.join("、")}`
      : "现有分类：（暂无）",
    input.tags.length > 0
      ? `现有标签（能复用就复用）：${input.tags.join("、")}`
      : "现有标签：（暂无）",
    "",
    "<正文开头>",
    text || "（正文为空或尚未解析出内容）",
    "</正文开头>",
  ].join("\n");
}

function takeChars(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

/**
 * 严格解析分类结果：JSON 不合法直接抛（由调用方按「本条分类失败」处理），
 * 字段类型不对则收敛成安全默认值，绝不猜。
 */
export function parseImportClassification(text: string): ImportClassification {
  const payload = parseModelJson(text);

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new DomainError("INTERNAL", "模型返回的分类结果不是 JSON 对象，请稍后重试。");
  }

  const record = payload as Record<string, unknown>;

  const rawTitle = typeof record.title === "string" ? record.title.trim() : "";
  const title = rawTitle ? takeChars(rawTitle, MAX_TITLE) : null;

  const rawCategory = typeof record.category === "string" ? record.category.trim() : "";
  const category = rawCategory ? takeChars(rawCategory, 40) : null;

  const seen = new Set<string>();
  const tags = (Array.isArray(record.tags) ? record.tags : [])
    .filter((tag): tag is string => typeof tag === "string")
    .map((tag) => takeChars(tag.trim(), MAX_TAG_LENGTH))
    .filter((tag) => {
      if (!tag) return false;
      const normalized = normalizeTag(tag);
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .slice(0, MAX_PARSED_TAGS);

  const rawConfidence = record.confidence;
  const confidence =
    typeof rawConfidence === "number" && Number.isFinite(rawConfidence)
      ? Math.min(1, Math.max(0, rawConfidence))
      : 0;

  const summary =
    typeof record.summary === "string" ? takeChars(record.summary.trim(), MAX_SUMMARY) : "";

  return { title, category, tags, confidence, summary };
}

export interface ClassifyResult {
  classification: ImportClassification | null;
  /** classification 为 null 时说明原因（给使用者看的文案）。 */
  reason: string | null;
}

/** 一次模型调用；未绑定模型时返回 null 而不是抛错（ADR-032 第 6 条）。 */
export async function classifyImportContent(
  db: AppDatabase,
  input: ClassifyPromptInput,
  deps: AssetAiDeps = {},
): Promise<ClassifyResult> {
  const ai = createAssetAi(db, deps);

  if (!ai.configured) {
    return { classification: null, reason: "待人工确认：尚未绑定大模型" };
  }

  const text = await ai.complete({
    system: classifySystemPrompt(input.topicTags === true, input.extraRules ?? []),
    user: buildClassifyUserPrompt(input),
    maxTokens: CLASSIFY_MAX_TOKENS,
    temperature: 0.2,
  });

  return { classification: parseImportClassification(text), reason: null };
}

/* -------------------------------------------------------------------------- */
/* 词表决策（纯函数）                                                          */
/* -------------------------------------------------------------------------- */

export interface CategoryOption {
  code: string;
  label: string;
  normalized: string;
  state: string;
}

export interface TagOption {
  id: string;
  label: string;
  normalized: string;
}

export interface VocabularyBudget {
  newTags: number;
  newCategories: number;
  /** 覆盖默认标签上限（指定大类的作业放宽，见 ADR-036）。 */
  maxNewTags?: number;
  /** 单个文件最多新建几个标签；不传 = 只受 maxNewTags 约束。 */
  maxNewTagsPerItem?: number;
  /** 覆盖默认分类上限；入库流水线一次运行只允许新建 1 个。 */
  maxNewCategories?: number;
}

export interface ImportVocabularyPlan {
  /** 命中现有分类时的 code。 */
  categoryCode: string | null;
  /** 需要新建的分类名（已通过置信度与上限检查）。 */
  newCategoryLabel: string | null;
  /** 命中现有标签的「库内 label」。 */
  existingTagLabels: string[];
  /** 需要新建的标签名。 */
  newTagLabels: string[];
  /** 最终采用的标题；null 表示沿用文件名。 */
  title: string | null;
  /** 给使用者看的原因：为什么某些词条没建 / 为什么需要人工确认。 */
  notes: string[];
  needsManualConfirm: boolean;
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/**
 * 把模型的分类结果换算成「用哪个分类 / 哪些标签 / 改不改标题」。
 *
 * 门槛（ADR-032 第 6 条）：
 * - 低于 0.7：不新建任何词条，只复用既有；
 * - 分类额外要求 ≥0.8，且每作业最多新建 2 个；
 * - 标签每作业最多新建 5 个；
 * - 标题只有 ≥0.7 才采用。
 */
export function planImportVocabulary(
  classification: ImportClassification,
  existing: { categories: readonly CategoryOption[]; tags: readonly TagOption[] },
  budget: VocabularyBudget,
): ImportVocabularyPlan {
  const notes: string[] = [];
  let needsManualConfirm = classification.confidence < IMPORT_VOCABULARY_MIN_CONFIDENCE;

  let categoryCode: string | null = null;
  let newCategoryLabel: string | null = null;
  const rawCategory = classification.category;

  if (rawCategory) {
    const normalized = normalizeCategory(rawCategory);
    const active = existing.categories.filter((item) => item.state === "active");
    const hit = active.find(
      (item) => item.normalized === normalized || item.code === rawCategory,
    );

    if (hit) {
      categoryCode = hit.code;
    } else if (existing.categories.some((item) => item.normalized === normalized)) {
      // 同名分类存在但已停用：不能复用，也不该再建一个同名，交给人决定。
      notes.push(`分类「${rawCategory}」已存在但已停用，待人工确认`);
      needsManualConfirm = true;
    } else if (classification.confidence < IMPORT_VOCABULARY_MIN_CONFIDENCE) {
      notes.push(`分类「${rawCategory}」置信度不足，未新建，待人工确认`);
    } else if (classification.confidence < IMPORT_CATEGORY_MIN_CONFIDENCE) {
      notes.push(
        `分类「${rawCategory}」需要 ${percent(IMPORT_CATEGORY_MIN_CONFIDENCE)} 以上置信度才能新建（当前 ${percent(classification.confidence)}）`,
      );
      needsManualConfirm = true;
    } else if (budget.newCategories >= (budget.maxNewCategories ?? IMPORT_MAX_NEW_CATEGORIES)) {
      const maxNewCategories = budget.maxNewCategories ?? IMPORT_MAX_NEW_CATEGORIES;
      notes.push(
        `本次已新建 ${maxNewCategories} 个分类，不再新建「${rawCategory}」`,
      );
    } else {
      const problem = categoryLabelProblem(rawCategory);
      if (problem) {
        notes.push(`分类「${rawCategory}」不合规：${problem}`);
        needsManualConfirm = true;
      } else {
        newCategoryLabel = rawCategory;
      }
    }
  }

  const existingTagLabels: string[] = [];
  const newTagLabels: string[] = [];
  const maxNewTags = budget.maxNewTags ?? IMPORT_MAX_NEW_TAGS;
  const maxNewTagsPerItem = budget.maxNewTagsPerItem ?? Number.POSITIVE_INFINITY;
  const tagByNormalized = new Map(existing.tags.map((tag) => [tag.normalized, tag]));

  for (const rawTag of classification.tags) {
    const normalized = normalizeTag(rawTag);
    if (!normalized) continue;

    const hit = tagByNormalized.get(normalized);
    if (hit) {
      if (!existingTagLabels.includes(hit.label)) existingTagLabels.push(hit.label);
      continue;
    }

    if (classification.confidence < IMPORT_VOCABULARY_MIN_CONFIDENCE) {
      notes.push(`标签「${rawTag}」置信度不足，未新建`);
      continue;
    }

    if (newTagLabels.length >= maxNewTagsPerItem) {
      notes.push(`本篇已新建 ${maxNewTagsPerItem} 个标签，不再新建「${rawTag}」`);
      continue;
    }

    if (budget.newTags + newTagLabels.length >= maxNewTags) {
      notes.push(`本次已新建 ${maxNewTags} 个标签，不再新建「${rawTag}」`);
      continue;
    }

    const problem = tagLabelProblem(rawTag);
    if (problem) {
      notes.push(`标签「${rawTag}」不合规：${problem}`);
      continue;
    }

    if (!newTagLabels.includes(rawTag)) newTagLabels.push(rawTag);
  }

  const title =
    classification.title && classification.confidence >= IMPORT_TITLE_MIN_CONFIDENCE
      ? classification.title
      : null;

  if (classification.title && !title) {
    needsManualConfirm = true;
  }

  return {
    categoryCode,
    newCategoryLabel,
    existingTagLabels,
    newTagLabels,
    title,
    notes,
    needsManualConfirm,
  };
}

/** 作业总结里「本次新建」的累计计数，供下一轮预算判断。 */
export function vocabularyBudgetFrom(summary: StoredImportSummary): VocabularyBudget {
  return {
    newTags: summary.newTags.length,
    newCategories: summary.newCategories.length,
  };
}
