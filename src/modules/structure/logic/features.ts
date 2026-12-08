import {
  STRUCTURE_TEXT_TYPES,
  type StructureTextType,
} from "@/lib/structures";

/**
 * 结构拆解（ADR-091）。
 *
 * 只从页面算「结构统计」：标题层级、段落数与长度、短段比例、图片数量与
 * 位置、清单数、开头 / 结尾类型。正文只用于当场判断类型，**不返回、不落库**。
 *
 * 这里的纯函数会被注入到 ego lite 生成脚本（`structureExtractSource()`），
 * 所以函数体不能引用模块级常量或 import；单测用 fixture snapshot 直接调用。
 *
 * 不碰 DOM：DOM 读取在桥接脚本里，先把页面收敛成 `StructureSnapshot`。
 */

export interface StructureHeadingCounts {
  h1: number;
  h2: number;
  h3: number;
}

export interface StructureImageRegions {
  top: number;
  middle: number;
  bottom: number;
}

/** 页面侧收敛出来的结构快照；`paragraphTexts` 只用于分类，不落库。 */
export interface StructureSnapshot {
  headingCounts: StructureHeadingCounts;
  paragraphTexts: string[];
  imageCount: number;
  imageRegions?: StructureImageRegions;
  listCount: number;
  listItemCount: number;
}

export interface StructureFeatures {
  version: 1;
  charCount: number;
  paragraphCount: number;
  avgParagraphChars: number;
  shortParagraphRatio: number;
  headingCounts: StructureHeadingCounts;
  sectionCount: number;
  imageCount: number;
  imagePositions: string[];
  listCount: number;
  listItemCount: number;
  openingType: StructureTextType;
  endingType: StructureTextType;
  pacing: "short" | "medium" | "long";
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** 开头类型：问句 > 号召 > 清单 > 数字 > 故事 > 陈述。 */
export function classifyOpening(raw: string): StructureTextType {
  const text = cleanText(raw);
  if (!text) return "statement";
  const head = text.slice(0, 120);
  if (/[?？]\s*$/.test(head) || /^(为什么|怎么|如何|是不是|有没有|要不要|能不能|你是不是)/.test(head)) {
    return "question";
  }
  if (/(关注|点赞|收藏|评论|留言|告诉我|私信|转发|扫码|试试|一起)/.test(head.slice(0, 40))) {
    return "call";
  }
  if (
    /^(\d+|[一二三四五六七八九十]+)\s*[.、)）]/.test(head) ||
    /^(清单|几点|件事|几招|几种|几个方法)/.test(head) ||
    /^[^，。！？]{0,8}(\d+|[一二三四五六七八九十]+)\s*(个|件|招|步|条|点|种)/.test(head)
  ) {
    return "list";
  }
  if (/(\d[\d,.]*)\s*(%|％|个|步|条|天|年|月|元|万|w|W|倍|次|页)/.test(head.slice(0, 60))) {
    return "number";
  }
  if (
    /^(我|昨天|上周|前几天|去年|那天|前阵子|最近|有个|一位|朋友)/.test(head) ||
    /(有一次|当时|那会儿|后来|结果)/.test(head.slice(0, 60))
  ) {
    return "story";
  }
  return "statement";
}

/** 结尾类型：问句 > 号召 > 清单 > 数字 > 故事 > 陈述。 */
export function classifyEnding(raw: string): StructureTextType {
  const text = cleanText(raw);
  if (!text) return "statement";
  const tail = text.slice(-120);
  if (/[?？]\s*$/.test(tail) || /(你觉得|你呢|你属于|你会|你有没有|是不是也)/.test(tail)) {
    return "question";
  }
  if (/(评论|点赞|收藏|关注|留言|告诉我|私信|转发|扫码|试试|行动|记得)/.test(tail)) {
    return "call";
  }
  if (/^(\d+|[一二三四五六七八九十]+)\s*[.、)）]/.test(tail) || /(清单|以上|最后|这几条)/.test(tail)) {
    return "list";
  }
  if (/(\d[\d,.]*)\s*(%|％|个|步|条|天|年|月|元|万|w|W|倍|次|页)/.test(tail)) {
    return "number";
  }
  if (/(我|那天|当时|后来|结果)/.test(tail)) {
    return "story";
  }
  return "statement";
}

function toCount(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(100000, Math.floor(number));
}

/** 把页面快照收敛成结构统计；任何缺失字段按 0 处理，不抛错。 */
export function analyzeStructure(snapshot: StructureSnapshot): StructureFeatures {
  const paragraphs = (Array.isArray(snapshot.paragraphTexts) ? snapshot.paragraphTexts : [])
    .map((item) => cleanText(item))
    .filter((item) => item.length > 0);

  const charCount = paragraphs.reduce((sum, item) => sum + item.length, 0);
  const paragraphCount = paragraphs.length;
  const avgParagraphChars =
    paragraphCount === 0 ? 0 : Math.round(charCount / paragraphCount);
  const shortParagraphs = paragraphs.filter((item) => item.length <= 25).length;
  const shortParagraphRatio =
    paragraphCount === 0 ? 0 : Math.round((shortParagraphs / paragraphCount) * 100) / 100;

  const headingCounts: StructureHeadingCounts = {
    h1: toCount(snapshot.headingCounts?.h1),
    h2: toCount(snapshot.headingCounts?.h2),
    h3: toCount(snapshot.headingCounts?.h3),
  };
  const headingTotal = headingCounts.h1 + headingCounts.h2 + headingCounts.h3;

  const imageRegions = snapshot.imageRegions ?? { top: 0, middle: 0, bottom: 0 };
  const imagePositions: string[] = [];
  if (toCount(imageRegions.top) > 0) imagePositions.push("top");
  if (toCount(imageRegions.middle) > 0) imagePositions.push("middle");
  if (toCount(imageRegions.bottom) > 0) imagePositions.push("bottom");

  const pacing: StructureFeatures["pacing"] =
    avgParagraphChars <= 40 ? "short" : avgParagraphChars <= 120 ? "medium" : "long";

  return {
    version: 1,
    charCount,
    paragraphCount,
    avgParagraphChars,
    shortParagraphRatio,
    headingCounts,
    sectionCount: headingTotal > 0 ? headingTotal + 1 : Math.min(paragraphCount, 6),
    imageCount: toCount(snapshot.imageCount),
    imagePositions,
    listCount: toCount(snapshot.listCount),
    listItemCount: toCount(snapshot.listItemCount),
    openingType: classifyOpening(paragraphs[0] ?? ""),
    endingType: classifyEnding(paragraphs[paragraphCount - 1] ?? ""),
    pacing,
  };
}

function isTextType(value: unknown): value is StructureTextType {
  return (
    typeof value === "string" &&
    (STRUCTURE_TEXT_TYPES as readonly string[]).includes(value)
  );
}

function bounded(prefix: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${prefix} 不是有效数字`);
  }
  if (value > 100000) throw new Error(`${prefix} 超出范围`);
  return Math.floor(value);
}

/**
 * 校验桥接返回的结构统计。字段缺失或类型不对时抛错，由调用方记 failed，
 * 不把半截数据写进样本。
 */
export function normalizeStructureFeatures(raw: unknown): StructureFeatures {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("结构统计不是对象");
  }
  const value = raw as Record<string, unknown>;
  const headings = (value.headingCounts ?? {}) as Record<string, unknown>;
  const positions = Array.isArray(value.imagePositions)
    ? value.imagePositions.filter(
        (item): item is string =>
          typeof item === "string" && ["top", "middle", "bottom"].includes(item),
      )
    : [];
  const pacing = value.pacing;
  if (pacing !== "short" && pacing !== "medium" && pacing !== "long") {
    throw new Error("段落节奏取值不对");
  }
  if (!isTextType(value.openingType) || !isTextType(value.endingType)) {
    throw new Error("开头或结尾类型取值不对");
  }
  return {
    version: 1,
    charCount: bounded("字数", value.charCount),
    paragraphCount: bounded("段落数", value.paragraphCount),
    avgParagraphChars: bounded("平均段落长度", value.avgParagraphChars),
    shortParagraphRatio:
      typeof value.shortParagraphRatio === "number" &&
      value.shortParagraphRatio >= 0 &&
      value.shortParagraphRatio <= 1
        ? value.shortParagraphRatio
        : 0,
    headingCounts: {
      h1: bounded("h1", headings.h1 ?? 0),
      h2: bounded("h2", headings.h2 ?? 0),
      h3: bounded("h3", headings.h3 ?? 0),
    },
    sectionCount: bounded("分段数", value.sectionCount),
    imageCount: bounded("图片数", value.imageCount),
    imagePositions: [...new Set(positions)],
    listCount: bounded("清单数", value.listCount),
    listItemCount: bounded("清单条目数", value.listItemCount),
    openingType: value.openingType,
    endingType: value.endingType,
    pacing,
  };
}

/**
 * 注入 ego lite 生成脚本的同一份函数源码。
 * 顺序：分类函数依赖 `cleanText`，聚合函数依赖全部分类与 `toCount`。
 */
export function structureExtractSource(): string {
  return [
    cleanText.toString(),
    classifyOpening.toString(),
    classifyEnding.toString(),
    toCount.toString(),
    analyzeStructure.toString(),
  ].join("\n");
}

/** 从原始快照直接得到可落库的特征；桥接返回值走 `normalizeStructureFeatures`。 */
export function featuresFromSnapshot(snapshot: StructureSnapshot): StructureFeatures {
  return analyzeStructure(snapshot);
}
