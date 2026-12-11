/**
 * 图卡的第三者复核（2026-12-11）。
 *
 * 主人要求：图片进发布流程前，必须换一个「不认识作者、也没看过原素材」的
 * 视角，只看图卡文字回答——读完能得到什么、缺什么。生成器自己的结构自检
 * 通过不算数。
 *
 * 这里有两个复核器：
 * - `reviewVisualDeckBlind`：确定性盲评。只接收 `VisualCard[]`，不接收正文，
 *   按主题清晰度、信息完整度、独立可读性、可行动性四项打分；
 * - `createVisualDeckReviewer`：有可用模型时，把同一份「只看图卡」的文字发给
 *   模型做盲评；没配模型 / 调用失败时退回确定性盲评，不阻塞系统。
 *
 * 两个复核器的输入都是图片最终会画出来的文字，而不是原稿。
 */

import { testBaseUrl } from "@/lib/llm-settings";
import type { AppDatabase } from "@/server/db/client";
import { resolveLlmConfigWithSource } from "@/server/services/llm-settings-service";

import {
  CONTENT_VISUAL_KINDS,
  type ContentVisualKind,
  type VisualCard,
} from "./visual-templates";

export type VisualReviewVerdict = "passed" | "failed";

export interface VisualReviewDimension {
  key: "topic" | "completeness" | "independence" | "actionability";
  label: string;
  /** 0–25。 */
  score: number;
  note: string;
}

export interface VisualDeckReview {
  status: VisualReviewVerdict;
  /** 0–100。 */
  score: number;
  dimensions: VisualReviewDimension[];
  /** 一个陌生人看完能得到什么。 */
  gains: string[];
  /** 缺什么，不通过时就是原因清单。 */
  missing: string[];
  reviewer: "rule" | "llm";
  reason: string;
}

export type VisualDeckReviewer = (
  cards: VisualCard[],
) => VisualDeckReview | Promise<VisualDeckReview>;

/** 复核通过线：总分 ≥72，且没有缺角色、缺收束这类硬伤。 */
export const VISUAL_REVIEW_PASS_SCORE = 72;

const ROLE_LABEL: Record<ContentVisualKind, string> = {
  viewpoint: "观点卡",
  evidence: "论据卡",
  application: "应用卡",
  summary: "总结卡",
};

const ACTION_WORDS =
  /(先|再|然后|把|用|拆|写|跑|做|定|找|交给|留|存|建|验证|检查|开始|今天|明天|下一步|别|不要|需要|控制|压到|补|投|核对|抄|做成|落到|收口|退回|记下|存成)/;
const REASON_WORDS =
  /(因为|所以|才能|只有|如果|就是|不是|而是|说明|意味着|靠|在于|决定|本质|核心|结果|为什么|关键|卡在|问题不在)/;
const PLACEHOLDER_LINES = new Set([
  "先补正文要点",
  "再生成配图",
  "这一期",
  "图卡",
  "从这一期开始",
]);
const GENERIC_TITLES = new Set([
  "这一期",
  "一期一图",
  "图卡",
  "本期观点",
  "这一期讲什么",
  "这一期的判断",
]);

function normalize(text: string): string {
  return text
    .replace(/[\s，。；：、,.!?！？;:""''（）()【】\[\]《》<>—\-·/\\|]+/g, "")
    .toLowerCase();
}

function contentCards(cards: VisualCard[]): VisualCard[] {
  return cards.filter((card) =>
    CONTENT_VISUAL_KINDS.includes(card.kind as ContentVisualKind),
  );
}

function cardOf(cards: VisualCard[], kind: VisualCard["kind"]): VisualCard | undefined {
  return cards.find((card) => card.kind === kind);
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(25, Math.round(value)));
}

/**
 * 确定性盲评：只看图卡文字，不看正文。
 *
 * 评测点都是「一个陌生人只看这套图」能直接判断的：
 * - 封面和观点卡有没有说清主题，而不是只有「这一期」；
 * - 观点 / 论据 / 应用 / 总结四张是否齐全，每张是否有 2 行以上；
 * - 有没有占位句、重复句、只靠标题撑着的卡；
 * - 应用卡有没有真的给出动作，总结有没有收束。
 */
export function reviewVisualDeckBlind(cards: VisualCard[]): VisualDeckReview {
  const problems: string[] = [];
  const contents = contentCards(cards);
  const cover = cardOf(cards, "cover");
  const viewpoint = cardOf(cards, "viewpoint");
  const evidence = cardOf(cards, "evidence");
  const application = cardOf(cards, "application");
  const summary = cardOf(cards, "summary");

  if (!cover) problems.push("没有封面卡，读者不知道这组图在讲什么");
  if (!viewpoint) problems.push("缺少观点卡，读完说不出核心判断");
  if (!evidence) problems.push("缺少论据卡，读者不知道为什么成立");
  if (!application) problems.push("缺少应用卡，读者不知道怎么用");
  if (!summary) problems.push("缺少总结卡，读完没有收束");

  for (const kind of CONTENT_VISUAL_KINDS) {
    const card = cardOf(cards, kind);
    if (!card) continue;
    if (card.lines.length < 2) {
      problems.push(`${ROLE_LABEL[kind]}只有 ${card.lines.length} 行要点，信息不够`);
    }
    if (!card.closing.trim()) problems.push(`${ROLE_LABEL[kind]}没有底部收束`);
    if (card.lines.some((line) => PLACEHOLDER_LINES.has(normalize(line)))) {
      problems.push(`${ROLE_LABEL[kind]}有占位句，像没写完的草稿`);
    }
  }

  if (cover && GENERIC_TITLES.has(normalize(cover.title))) {
    problems.push("封面主标题太泛，陌生人看不出主题");
  }
  if (viewpoint && GENERIC_TITLES.has(normalize(viewpoint.title))) {
    problems.push("观点卡主标题太泛，没有给出具体判断");
  }

  const allLines = contents.flatMap((card) =>
    card.lines.map((line) => normalize(line)).filter(Boolean),
  );
  const distinct = new Set(allLines);
  if (distinct.size < 8) {
    problems.push(`四张内容卡只有 ${distinct.size} 句不同的要点，信息量偏薄`);
  }
  const repeated = allLines.filter((line) => allLines.indexOf(line) !== allLines.lastIndexOf(line));
  if (allLines.length > 0 && repeated.length / allLines.length > 0.45) {
    problems.push("多张卡重复同一句，读者会觉得原地打转");
  }

  const actionLines = application?.lines ?? [];
  const actionCount = actionLines.filter((line) => ACTION_WORDS.test(line)).length;
  if (application && actionCount < 2) {
    problems.push("应用卡没有给出至少 2 个可执行动作");
  }
  const reasonLines = evidence?.lines ?? [];
  const reasonCount = reasonLines.filter((line) => REASON_WORDS.test(line)).length;
  const evidenceSubstantive = reasonLines.filter((line) => line.length >= 8).length;
  if (evidence && reasonCount < 1 && evidenceSubstantive < 2) {
    problems.push("论据卡没有说清为什么成立");
  }

  const gains: string[] = [];
  if (cover) gains.push(`封面告诉你这期讲「${cover.title}」`);
  if (viewpoint) gains.push(`观点卡给出核心判断：${viewpoint.title}`);
  if (evidence) gains.push(`论据卡给了 ${evidence.lines.length} 条成立理由`);
  if (application) gains.push(`应用卡给了 ${application.lines.length} 个动作`);
  if (summary) gains.push(`总结卡收束在：${summary.closing}`);

  const missingRoles = CONTENT_VISUAL_KINDS.filter((kind) => !cardOf(cards, kind)).length;
  const topicScore = clampScore(
    25 -
      (cover && GENERIC_TITLES.has(normalize(cover.title)) ? 12 : 0) -
      (viewpoint && GENERIC_TITLES.has(normalize(viewpoint.title)) ? 10 : 0) -
      (cover && cover.lines.length < 2 ? 5 : 0),
  );
  const completenessScore = clampScore(
    25 -
      missingRoles * 7 -
      contents.filter((card) => card.lines.length < 2).length * 4 -
      (distinct.size < 8 ? 5 : 0),
  );
  const independenceScore = clampScore(
    25 -
      contents.filter((card) =>
        card.lines.some((line) => PLACEHOLDER_LINES.has(normalize(line))),
      ).length *
        6 -
      (allLines.length > 0 && repeated.length / allLines.length > 0.45 ? 8 : 0) -
      contents.filter((card) => !card.closing.trim()).length * 4,
  );
  const actionabilityScore = clampScore(
    25 -
      (application && actionCount < 2 ? 10 : 0) -
      (evidence && reasonCount < 1 && evidenceSubstantive < 2 ? 8 : 0) -
      (summary && summary.closing.trim().length < 6 ? 5 : 0),
  );

  const score = topicScore + completenessScore + independenceScore + actionabilityScore;
  const hardFailure = problems.length > 0;
  const passed = !hardFailure && score >= VISUAL_REVIEW_PASS_SCORE;

  return {
    status: passed ? "passed" : "failed",
    score,
    dimensions: [
      {
        key: "topic",
        label: "主题清晰度",
        score: topicScore,
        note: topicScore >= 20 ? "封面和观点卡能说清主题" : "主题不够具体",
      },
      {
        key: "completeness",
        label: "信息完整度",
        score: completenessScore,
        note: completenessScore >= 20 ? "观点到总结齐全" : "卡片或要点有缺口",
      },
      {
        key: "independence",
        label: "独立可读性",
        score: independenceScore,
        note: independenceScore >= 20 ? "单独看图能读懂" : "有占位、重复或空卡",
      },
      {
        key: "actionability",
        label: "可行动性",
        score: actionabilityScore,
        note: actionabilityScore >= 20 ? "读者知道下一步做什么" : "动作或理由不足",
      },
    ],
    gains,
    missing: problems,
    reviewer: "rule",
    reason: passed
      ? `通过（${score}/100）：陌生人只看这套图，能得到主题、核心判断、成立理由和下一步动作。`
      : `未通过（${score}/100）：${problems.join("；")}`,
  };
}

interface ReviewModelPayload {
  score?: unknown;
  dimensions?: Record<string, unknown>;
  gains?: unknown;
  missing?: unknown;
  verdict?: unknown;
  reason?: unknown;
}

function stringList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, max);
}

function parseModelReview(raw: string): VisualDeckReview | null {
  const text = raw.trim().replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  let parsed: ReviewModelPayload;
  try {
    parsed = JSON.parse(text.slice(start, end + 1)) as ReviewModelPayload;
  } catch {
    return null;
  }
  const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score))));
  if (!Number.isFinite(score)) return null;
  const dimensionsRaw = parsed.dimensions ?? {};
  const dimension = (key: string): number =>
    clampScore(Number(dimensionsRaw[key]) || Math.round(score / 4));
  const missing = stringList(parsed.missing, 8);
  const gains = stringList(parsed.gains, 6);
  const verdict =
    parsed.verdict === "passed" || parsed.verdict === "failed"
      ? parsed.verdict
      : score >= VISUAL_REVIEW_PASS_SCORE
        ? "passed"
        : "failed";
  const status: VisualReviewVerdict =
    verdict === "passed" && score >= VISUAL_REVIEW_PASS_SCORE && missing.length === 0
      ? "passed"
      : "failed";
  return {
    status,
    score,
    dimensions: [
      { key: "topic", label: "主题清晰度", score: dimension("topic"), note: "" },
      { key: "completeness", label: "信息完整度", score: dimension("completeness"), note: "" },
      { key: "independence", label: "独立可读性", score: dimension("independence"), note: "" },
      { key: "actionability", label: "可行动性", score: dimension("actionability"), note: "" },
    ],
    gains,
    missing: status === "passed" ? [] : missing.length > 0 ? missing : ["模型认为这套图还不够独立可读"],
    reviewer: "llm",
    reason:
      status === "passed"
        ? `通过（${score}/100）：模型盲评认为只看图卡也能得到主题、判断与下一步。`
        : `未通过（${score}/100）：${missing.length > 0 ? missing.join("；") : "模型盲评认为信息不足"}`,
  };
}

const REVIEW_TIMEOUT_MS = 45_000;
const REVIEW_SYSTEM_PROMPT = [
  "你是不认识作者、也没看过原稿的第一读者。你只能看到一组图卡的文字。",
  "请只根据这些文字回答：",
  "1. 这套图在讲什么？读者能说出核心观点吗？",
  "2. 读完能得到什么？",
  "3. 缺什么会让读者看不懂，或者觉得只有标题、没有内容？",
  "评分四个维度，各 0–25：主题清晰度、信息完整度、独立可读性、可行动性。",
  "硬性不通过：缺少观点 / 论据 / 应用 / 总结任一角色；任一张卡少于 2 行要点；出现「先补正文要点」「这一期」这类占位；总分低于 72。",
  "不要参考原稿，不要猜测作者经历，不要编造图里没有的文字。",
  "只输出 JSON，不要 Markdown 代码块，不要解释：",
  '{"score":0-100,"dimensions":{"topic":0-25,"completeness":0-25,"independence":0-25,"actionability":0-25},"gains":["读完能得到什么"],"missing":["缺什么"],"verdict":"passed|failed"}',
].join("\n");

function reviewPayload(cards: VisualCard[]): string {
  return JSON.stringify(
    cards.map((card) => ({
      kind: card.kind,
      title: card.title,
      lines: card.lines,
      closing: card.closing,
    })),
    null,
    2,
  );
}

async function callReviewModel(
  config: ReturnType<typeof resolveLlmConfigWithSource>["config"],
  cards: VisualCard[],
  fetchImpl: typeof fetch,
): Promise<VisualDeckReview | null> {
  const response = await fetchImpl(`${testBaseUrl(config.provider, config.baseUrl)}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: REVIEW_SYSTEM_PROMPT },
        { role: "user", content: `图卡文字：\n${reviewPayload(cards)}` },
      ],
      temperature: 0.2,
      max_tokens: 900,
      stream: false,
    }),
    signal: AbortSignal.timeout(Math.min(config.timeoutMs, REVIEW_TIMEOUT_MS)),
  });
  if (!response.ok) {
    await response.text().catch(() => "");
    return null;
  }
  const payload = (await response.json().catch(() => null)) as
    | { choices?: Array<{ message?: { content?: unknown } }> }
    | null;
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === "string" ? parseModelReview(content) : null;
}

/**
 * 生产环境的复核器：模型可用时走模型盲评，否则退回确定性盲评。
 * 复核输入始终只有图卡文字，没有原正文。
 */
export function createVisualDeckReviewer(
  db: AppDatabase,
  deps: { fetchImpl?: typeof fetch } = {},
): VisualDeckReviewer {
  return async (cards) => {
    const blind = reviewVisualDeckBlind(cards);
    let resolved: ReturnType<typeof resolveLlmConfigWithSource>;
    try {
      resolved = resolveLlmConfigWithSource(db);
    } catch {
      return blind;
    }
    if (resolved.source === "default") return blind;
    try {
      const reviewed = await callReviewModel(
        resolved.config,
        cards,
        deps.fetchImpl ?? fetch,
      );
      return reviewed ?? blind;
    } catch {
      return blind;
    }
  };
}
