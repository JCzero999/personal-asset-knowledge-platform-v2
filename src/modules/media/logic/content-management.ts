import { MEDIA_PLATFORM_LABEL, type MediaPlatformId } from "../../../lib/media";

/**
 * 发布前的「内容管理」（ADR-135）。
 *
 * 每次发布都要先把内容归到账号里的某个合集，再补齐页面允许用素材填的字段。
 * 这里只做确定性判断：
 * - 只按文案标题 / 主题 / 话题与已登记合集的名称、简介做词面匹配；
 * - 没有匹配就明确记「合集缺失」，不拿唯一合集硬顶，也不自动造合集；
 * - 能从素材得到的字段才填，地点、原创声明等需要本人确认或素材没有的项留空并记录。
 */

export interface ContentCollection {
  id: string;
  name: string;
  description: string | null;
}

export interface ContentManagementInput {
  title: string;
  /** 一期主题；没有时只按标题与话题匹配。 */
  topicText?: string | null;
  tags: string[];
}

export type CollectionMatchReason =
  | "existing"
  | "matched"
  | "no-collections"
  | "no-match"
  | "ambiguous";

export interface ContentManagementResult {
  collectionName: string | null;
  collectionId: string | null;
  /** 页面上是否真的选中了这个合集。 */
  collectionSelected: boolean;
  /** 本次用素材补齐的字段（页面文案）。 */
  filledFields: string[];
  /** 素材没有、需要人补或平台自己生成的项。 */
  missingFields: string[];
  notes: string[];
  /** 页面上读回的话题数；桥接没返回时由计划里的 tags 数补。 */
  topicCount?: number;
  topics?: string[];
  /** 页面上读回的合集 / 话题状态摘要，用来证明草稿里真的选上了。 */
  pageConfirmation?: string;
}

export interface ContentManagementPlan {
  collection: ContentCollection | null;
  score: number;
  reason: CollectionMatchReason;
  result: ContentManagementResult;
}

/** 名称 / 简介和标题的主题词至少要有这个程度的交集才算匹配。 */
export const CONTENT_MANAGEMENT_MATCH_MIN = 0.32;

const PUNCTUATION = /[\s ：:，,。.、；;！!？?"'“”‘’（）()【】[\]《》<>「」『』·\-—_/\\|]/g;

export function normalizeContentText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(PUNCTUATION, "");
}

function charOverlap(text: string, haystack: string): number {
  const chars = [...new Set(text)];
  if (chars.length === 0) return 0;
  let hits = 0;
  for (const char of chars) if (haystack.includes(char)) hits += 1;
  return hits / chars.length;
}

function bigramOverlap(text: string, haystack: string): number {
  if (text.length < 2) return haystack.includes(text) ? 1 : 0;
  const grams = new Set<string>();
  for (let index = 0; index <= text.length - 2; index += 1) {
    grams.add(text.slice(index, index + 2));
  }
  let hits = 0;
  for (const gram of grams) if (haystack.includes(gram)) hits += 1;
  return hits / grams.size;
}

/**
 * 合集与这期内容的匹配分：名称权重最高，简介作为补充。
 * 名称完整出现在标题 / 主题 / 话题里时直接算满分；否则按字与二元组重合度算。
 */
export function scoreCollectionMatch(
  collection: Pick<ContentCollection, "name" | "description">,
  input: ContentManagementInput,
): number {
  const haystack = normalizeContentText(
    [input.title, input.topicText ?? "", input.tags.join(" ")].join(" "),
  );
  if (!haystack) return 0;
  const name = normalizeContentText(collection.name);
  if (!name) return 0;
  if (haystack.includes(name)) return 1;
  const nameScore = 0.6 * charOverlap(name, haystack) + 0.4 * bigramOverlap(name, haystack);
  const description = normalizeContentText(collection.description ?? "");
  const descriptionScore = description
    ? (0.6 * charOverlap(description, haystack) +
        0.4 * bigramOverlap(description, haystack)) *
      0.75
    : 0;
  return Math.min(1, Math.max(nameScore, descriptionScore));
}

/**
 * 在平台已登记的合集里挑一个。分数不够或有两个同分候选时返回 null，
 * 把「选哪个」交回给人，不靠唯一合集或排序硬猜。
 */
export function matchCollectionForCopy(
  collections: ContentCollection[],
  input: ContentManagementInput,
): { collection: ContentCollection | null; score: number; reason: CollectionMatchReason } {
  if (collections.length === 0) {
    return { collection: null, score: 0, reason: "no-collections" };
  }
  const scored = collections
    .map((collection) => ({ collection, score: scoreCollectionMatch(collection, input) }))
    .sort((left, right) => right.score - left.score);
  const best = scored[0];
  if (!best || best.score < CONTENT_MANAGEMENT_MATCH_MIN) {
    return { collection: null, score: best?.score ?? 0, reason: "no-match" };
  }
  const second = scored[1];
  if (
    second &&
    second.score >= CONTENT_MANAGEMENT_MATCH_MIN &&
    Math.abs(second.score - best.score) < 0.001
  ) {
    return { collection: null, score: best.score, reason: "ambiguous" };
  }
  return { collection: best.collection, score: best.score, reason: "matched" };
}

interface PlatformFieldMap {
  title: string;
  body: string;
  media: string;
  topics: string;
  /** 素材里通常拿不到、需要本人确认或留空的项。 */
  manual: string[];
}

const PLATFORM_FIELDS: Record<MediaPlatformId, PlatformFieldMap> = {
  xiaohongshu: {
    title: "标题",
    body: "正文",
    media: "图片",
    topics: "话题",
    manual: ["地点", "原创声明"],
  },
  douyin: {
    title: "作品标题",
    body: "作品描述",
    media: "图片",
    topics: "话题",
    manual: ["地点"],
  },
  wechat_mp: {
    title: "标题",
    body: "正文",
    media: "封面",
    topics: "",
    manual: ["原创声明", "作者"],
  },
  wechat_channels: {
    title: "标题",
    body: "简介",
    media: "视频",
    topics: "",
    manual: ["地点"],
  },
};

const MANUAL_NOTES: Record<string, string> = {
  地点: "地点：素材里没有真实地点，留空不编造",
  原创声明: "原创声明：需要你本人确认，未自动勾选",
  作者: "作者：素材里没有作者信息，留空",
};

export interface BuildContentManagementInput {
  platform: MediaPlatformId;
  title: string;
  body: string;
  tags: string[];
  hasMedia: boolean;
  collectionName: string | null;
  collectionSelected: boolean;
}

/** 按平台字段表生成「已补 / 留空」记录；只写实际发生的事。 */
export function buildContentManagementResult(
  input: BuildContentManagementInput,
  extra: { notes?: string[]; filledByBridge?: string[]; plannedCollection?: boolean } = {},
): ContentManagementResult {
  const fields = PLATFORM_FIELDS[input.platform];
  const filled: string[] = [];
  const missing: string[] = [];
  const notes: string[] = [...(extra.notes ?? [])];
  const filledByBridge = new Set(extra.filledByBridge ?? []);

  if (input.title.trim()) filled.push(fields.title);
  if (input.body.trim()) filled.push(fields.body);
  if (input.hasMedia) filled.push(fields.media);
  if (input.tags.length > 0 && fields.topics) filled.push(fields.topics);
  if (input.collectionSelected && input.collectionName) {
    filled.push("合集");
    notes.push(`合集已选：${input.collectionName}`);
  } else if (input.collectionName) {
    if (extra.plannedCollection) {
      notes.push(`合集待选：${input.collectionName}`);
    } else {
      missing.push("合集");
      notes.push(`合集未选中：${input.collectionName}（页面没有找到可选项）`);
    }
  } else {
    missing.push("合集");
  }

  for (const field of fields.manual) {
    if (filledByBridge.has(field)) {
      filled.push(field);
      continue;
    }
    missing.push(field);
    if (MANUAL_NOTES[field]) notes.push(MANUAL_NOTES[field]);
  }
  for (const field of filledByBridge) {
    if (field === "合集" || fields.manual.includes(field)) continue;
    if (!filled.includes(field)) filled.push(field);
  }

  return {
    collectionName: input.collectionName,
    collectionId: null,
    collectionSelected: input.collectionSelected,
    filledFields: [...new Set(filled)],
    missingFields: [...new Set(missing)],
    notes: [...new Set(notes)],
    topicCount: fields.topics ? input.tags.length : 0,
    topics: fields.topics ? [...input.tags] : [],
  };
}

/** 合集缺失时给主人一段能直接照做的说明。 */
export function collectionMissingNote(
  platform: MediaPlatformId,
  options: { candidates?: string[]; score?: number; reason?: CollectionMatchReason; title?: string } = {},
): string {
  const label = MEDIA_PLATFORM_LABEL[platform] ?? platform;
  if (options.reason === "no-collections") {
    return (
      `合集缺失：${label}账号里还没有已登记合集。请先在${label}创作中心创建对应合集` +
      `（如「简历与求职」），再在本系统登记：POST /api/admin/media/collections，` +
      `body 为 {"platform":"${platform}","name":"合集名","description":"可选简介"}。`
    );
  }
  if (options.reason === "ambiguous") {
    return (
      `合集未自动选择：现有合集中有多个与「${options.title ?? "本期内容"}」同分的候选，` +
      "不替你猜；请在发布记录里手动选一个合集，或把合集简介写得更具体。"
    );
  }
  const names = options.candidates?.length ? options.candidates.join("、") : "无";
  return (
    `合集缺失：现有合集（${names}）没有和「${options.title ?? "本期内容"}」匹配的主题，` +
    `不自动乱选。请先在${label}创作中心创建对应合集，再在本系统登记：` +
    `POST /api/admin/media/collections，body 为 {"platform":"${platform}","name":"合集名"}。`
  );
}

/** 桥接返回的页面侧内容管理结果；字段都可缺省。 */
export interface BridgeContentManagementResult {
  collectionName?: string | null;
  collectionSelected?: boolean;
  filledFields?: string[];
  missingFields?: string[];
  notes?: string[];
  topicCount?: number;
  topics?: string[];
  pageConfirmation?: string;
}

/**
 * 合并服务端计划与桥接实际结果。页面结果优先；页面没选上时保留「未选中」说明，
 * 不因为服务端有合集名就冒充已选。
 */
export function mergeContentManagement(
  planned: ContentManagementResult,
  bridge: BridgeContentManagementResult | null | undefined,
): ContentManagementResult {
  if (!bridge) return planned;
  const collectionName = bridge.collectionName ?? planned.collectionName;
  const collectionSelected =
    bridge.collectionSelected === undefined
      ? planned.collectionSelected
      : bridge.collectionSelected === true;
  const filledFields = [...new Set([...planned.filledFields, ...(bridge.filledFields ?? [])])];
  const missingFields = [...new Set([...planned.missingFields, ...(bridge.missingFields ?? [])])].filter(
    (field) => !filledFields.includes(field),
  );
  const notes = [...new Set([...planned.notes, ...(bridge.notes ?? [])])];
  if (!collectionSelected && collectionName && !notes.some((note) => note.includes("未选中"))) {
    notes.push(`合集未选中：${collectionName}（页面没有找到可选项）`);
  }
  if (!collectionSelected && collectionName && !missingFields.includes("合集")) {
    missingFields.push("合集");
  }
  if (collectionSelected && collectionName) {
    const kept = notes.filter(
      (note) =>
        !note.startsWith(`合集未选中：${collectionName}`) &&
        !note.startsWith(`合集待选：${collectionName}`),
    );
    kept.push(`合集已选：${collectionName}`);
    return {
      collectionName,
      collectionId: planned.collectionId,
      collectionSelected: true,
      filledFields,
      missingFields: missingFields.filter((field) => field !== "合集"),
      notes: [...new Set(kept)],
      topicCount: bridge.topicCount ?? planned.topicCount,
      topics: bridge.topics ?? planned.topics,
      pageConfirmation: bridge.pageConfirmation ?? planned.pageConfirmation,
    };
  }
  return {
    collectionName,
    collectionId: planned.collectionId,
    collectionSelected,
    filledFields,
    missingFields,
    notes: [...new Set(notes.filter((note) => !note.startsWith(`合集待选：${collectionName}`)))],
    topicCount: bridge.topicCount ?? planned.topicCount,
    topics: bridge.topics ?? planned.topics,
    pageConfirmation: bridge.pageConfirmation ?? planned.pageConfirmation,
  };
}

/** 给草稿提示 / 发布记录用的一句话：「合集已选：X；已补：Y；留空：Z」。 */
export function formatContentManagementHint(result: ContentManagementResult): string {
  const parts: string[] = [];
  if (result.collectionSelected && result.collectionName) {
    parts.push(`合集已选：${result.collectionName}`);
  } else if (result.collectionName) {
    parts.push(`合集未选中：${result.collectionName}`);
  } else {
    parts.push("合集缺失");
  }
  if (result.filledFields.length > 0) parts.push(`已补：${result.filledFields.join("、")}`);
  if (result.missingFields.length > 0) parts.push(`留空：${result.missingFields.join("、")}`);
  return parts.join("；");
}

export function isContentManagementResult(value: unknown): value is ContentManagementResult {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    Array.isArray(record.filledFields) &&
    Array.isArray(record.missingFields) &&
    Array.isArray(record.notes)
  );
}

export function parseContentManagement(raw: unknown): ContentManagementResult | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isContentManagementResult(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
