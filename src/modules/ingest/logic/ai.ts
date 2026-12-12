import { DomainError } from "@/domain/errors";
import { createAssetAi, parseModelJson, type AssetAiDeps } from "@/shared/contracts/asset-ai";

import { INGEST_CONTENT_KINDS, type IngestContentKind } from "@/lib/ingest";

import {
  capIngestChars,
  cleanIngestText,
  normalizeIngestSummary,
} from "./normalize";
import type { IngestItemInput } from "./types";

/**
 * AI 初判：值不值得成为资产（ADR-136）。
 *
 * 五个维度各 0–100，服务端按固定权重算总分，不采用模型自报的总分，
 * 保证历史分数可比。模型只给判断、一句话理由与 3–5 条要点；通过阈值
 * 与转草稿规则在流水线里，不交给模型。
 */

export const INGEST_DIMENSIONS = [
  { key: "relevance", label: "相关度", weight: 0.3, hint: "与职场 / 简历 / AI Native 工作方法的关系" },
  { key: "density", label: "信息密度", weight: 0.25, hint: "是否有具体事实、方法或数据，而不是空泛表态" },
  { key: "timeliness", label: "时效性", weight: 0.15, hint: "现在读是否有用，是否会很快过时" },
  { key: "reusability", label: "可复用性", weight: 0.2, hint: "能否迁移到其它场景、变成可查的资产" },
  { key: "originality", label: "原创度", weight: 0.1, hint: "是否有个人视角或一手信息，而不是通稿复述" },
] as const;

export type IngestDimensionKey = (typeof INGEST_DIMENSIONS)[number]["key"];

export interface IngestDimensions {
  relevance: number;
  density: number;
  timeliness: number;
  reusability: number;
  originality: number;
}

export interface IngestAssessment {
  score: number;
  /** news=时效新闻/动态，只进新闻池；evergreen=方法论/工作系统/科普，才可能转资产。 */
  contentKind: IngestContentKind;
  /** 为什么算 news 或 evergreen；evergreen 必须点出可复用的方法/步骤。 */
  kindReason: string;
  reason: string;
  keyPoints: string[];
  summary: string;
  dimensions: IngestDimensions;
  model: string;
  assessedAt: string;
}

const ASSESS_MAX_TOKENS = 900;
const KEY_POINT_MIN = 3;
const KEY_POINT_MAX = 5;
const KEY_POINT_LENGTH = 80;
const SUMMARY_MIN = 20;
const SUMMARY_MAX = 300;

export const INGEST_ASSESS_SYSTEM_PROMPT = [
  "你是「个人知识与资产平台」的内容筛选员。",
  "任务：判断一条公开内容是否值得进入个人知识资产库，并提炼可复用的要点。",
  "",
  "按五个维度各打 0–100 分（整数，不要小数）：",
  ...INGEST_DIMENSIONS.map(
    (dimension) =>
      `- ${dimension.key}（${dimension.label}）：${dimension.hint}`,
  ),
  "",
  "规则：",
  "1. 只依据给定标题、摘要与正文，不得编造原文没有的事实、数据或出处。",
  "2. reason：一句不超过 40 字的中文理由，说清「为什么值得 / 不值得」。",
  "3. keyPoints：3–5 条可独立理解的要点，每条不超过 60 字；原文不足 3 条时按实际给。",
  "4. summary：60–120 字，结论先行，说清这篇内容讲什么、对使用者有什么用。",
  "5. 打分要严格：只有常识复述、没有具体方法的内容，density 与 reusability 不应超过 50。",
  "6. 不要自己算总分，也不要给等级。",
  "",
  "还要先判断内容类型 contentKind（这决定去向，比分数更关键）：",
  "- news：以「发生了什么」为主，例如某个模型/产品发布、版本更新、融资、榜单、人事变动、单条行业动态。离开当天，价值快速衰减。",
  "- evergreen：以「怎么做」为主，例如方法论、工作系统、可复用的流程/模板/判断标准，以及面向小白的 AI / Agent 工具使用科普。",
  "- 即使由一条新闻触发，只要正文给出了可复用的方法、步骤或判断标准，就判 evergreen；只有事件播报、没有方法沉淀的判 news。",
  "- kindReason：一句不超过 50 字的中文，说明判断依据。evergreen 必须点出文中可复用的方法/步骤；news 必须点出事件主体与时效点。",
  "- news 也照常打分（分数只用于新闻池排序），但永远不会转成资产草稿。",
  "",
  "只输出一个 JSON 对象，不要输出 Markdown 代码块、解释或前后缀。",
  '输出格式：{"contentKind":"evergreen","kindReason":"...","dimensions":{"relevance":80,"density":70,"timeliness":60,"reusability":75,"originality":50},"reason":"...","keyPoints":["..."],"summary":"..."}',
].join("\n");

export function buildAssessUserPrompt(item: IngestItemInput): string {
  return [
    `来源：${item.source}`,
    `标题：${item.title}`,
    item.summary ? `摘要：${item.summary}` : "",
    item.bodyText && item.bodyText !== item.summary
      ? `公开正文 / 摘要：\n${capIngestChars(item.bodyText, 6000)}`
      : "",
    "",
    "请按系统提示输出 JSON。",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** 固定权重算总分；模型自报的总分直接忽略。 */
export function computeIngestScore(dimensions: IngestDimensions): number {
  let total = 0;
  for (const dimension of INGEST_DIMENSIONS) {
    total += dimensions[dimension.key] * dimension.weight;
  }
  return clampScore(total);
}

/** 解析模型输出；字段缺失、越界或格式不对都抛错，不猜。 */
export function parseIngestAssessment(
  text: string,
  model: string,
  assessedAt: string,
): IngestAssessment {
  const payload = parseModelJson(text);
  if (!isRecord(payload)) {
    throw new DomainError("INTERNAL", "模型返回的初判结果不是 JSON 对象");
  }

  const rawDimensions = payload.dimensions;
  if (!isRecord(rawDimensions)) {
    throw new DomainError("INTERNAL", "模型返回的初判结果缺少 dimensions");
  }

  const dimensions = {} as IngestDimensions;
  for (const dimension of INGEST_DIMENSIONS) {
    const value = rawDimensions[dimension.key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new DomainError("INTERNAL", `模型初判缺少维度：${dimension.key}`);
    }
    const score = Math.round(value);
    if (score < 0 || score > 100) {
      throw new DomainError("INTERNAL", `模型初判分数超出 0–100：${dimension.key}=${value}`);
    }
    dimensions[dimension.key] = score;
  }

  const rawKind = typeof payload.contentKind === "string" ? payload.contentKind.trim() : "";
  if (!(INGEST_CONTENT_KINDS as readonly string[]).includes(rawKind)) {
    throw new DomainError("INTERNAL", "模型初判缺少 contentKind（news / evergreen）");
  }
  const contentKind = rawKind as IngestContentKind;

  const kindReason =
    typeof payload.kindReason === "string"
      ? capIngestChars(cleanIngestText(payload.kindReason), 120)
      : "";
  if (!kindReason) {
    throw new DomainError("INTERNAL", "模型初判缺少 contentKind 的判断依据");
  }

  const reason =
    typeof payload.reason === "string"
      ? capIngestChars(cleanIngestText(payload.reason), 120)
      : "";
  if (!reason) {
    throw new DomainError("INTERNAL", "模型初判缺少一句话理由");
  }

  const keyPoints = (Array.isArray(payload.keyPoints) ? payload.keyPoints : [])
    .filter((point): point is string => typeof point === "string")
    .map((point) => capIngestChars(cleanIngestText(point), KEY_POINT_LENGTH))
    .filter(Boolean)
    .slice(0, KEY_POINT_MAX);

  if (keyPoints.length < KEY_POINT_MIN) {
    throw new DomainError("INTERNAL", `模型初判要点不足 ${KEY_POINT_MIN} 条`);
  }

  const rawSummary =
    typeof payload.summary === "string" ? normalizeIngestSummary(payload.summary) : "";
  const summary = capIngestChars(rawSummary, SUMMARY_MAX);

  return {
    score: computeIngestScore(dimensions),
    contentKind,
    kindReason,
    reason,
    keyPoints,
    summary: summary.length >= SUMMARY_MIN ? summary : "",
    dimensions,
    model,
    assessedAt,
  };
}

/** 调一次模型做初判；模型未配置时直接抛可行动错误，由流水线记失败。 */
export async function assessIngestItem(
  db: Parameters<typeof createAssetAi>[0],
  item: IngestItemInput,
  deps: AssetAiDeps = {},
  now: string = new Date().toISOString(),
): Promise<IngestAssessment> {
  const ai = createAssetAi(db, deps);
  if (!ai.configured) {
    throw new DomainError("INTERNAL", "尚未绑定大模型，初判先跳过；配置后再运行一次");
  }

  const text = await ai.complete({
    system: INGEST_ASSESS_SYSTEM_PROMPT,
    user: buildAssessUserPrompt(item),
    maxTokens: ASSESS_MAX_TOKENS,
    temperature: 0.2,
  });

  return parseIngestAssessment(text, ai.model, now);
}
