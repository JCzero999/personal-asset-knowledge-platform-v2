/**
 * 公众号文案的「真人语气」改写（ADR-072）。
 *
 * 小红书文案是短句清单，公众号读者会完整读下来，所以公众号正文单独走一步：
 * 把这一期的 Markdown 草稿交给已配置的模型改写，保留全部步骤、清单和数字，
 * 只换说法和段落节奏。模型没配置、超时或输出不合格时退回原草稿，不阻塞发布。
 *
 * 这里只负责“写什么”，排版由 `wechat-html.ts` 统一渲染。
 */

import { testBaseUrl } from "@/lib/llm-settings";
import type { AppDatabase } from "@/server/db/client";
import {
  resolveLlmConfigWithSource,
  type LlmConfig,
} from "@/server/services/llm-settings-service";

export interface WechatArticleInput {
  title: string;
  topicText: string;
  bodyMarkdown: string;
}

export interface WechatArticleDeps {
  fetchImpl?: typeof fetch;
  /** 测试或上层可注入配置；不传时读库内 / 环境变量配置。 */
  config?: LlmConfig;
}

export interface WechatArticleResult {
  body: string;
  source: "llm" | "fallback";
  /** 失败原因，只给日志和页面排查用，不含密钥。 */
  note: string | null;
}

const MAX_OUTPUT_TOKENS = 4096;
const MIN_BODY_CHARS = 500;
const MAX_BODY_CHARS = 6000;
const GENERATION_TIMEOUT_MS = 180_000;

const SYSTEM_PROMPT = [
  "你是一个给公众号写稿的中文作者。把下面的结构化草稿改写成一篇可以直接发布的文章。",
  "事实不能动：草稿里的每一步、每一条自查项、每一条注意事项都要保留，数字（6 步、8 条、1 页、8-15 个关键词等）原样保留。",
  "不要编造数字、案例、经历、引用或平台规则。草稿没写的，不要补。",
  "不要新增原稿没有的细节：投了多少份、面试官会问几个问题、对话和个人经历都不要编；需要举例时只用草稿里出现过的词。",
  "",
  "写法：",
  "1. 像真人写作。句子长短交错，允许短句、口语和具体动作，不要写成产品说明书。",
  "2. 开头直接进入读者面对的场景，不要自我介绍，不要“今天聊聊”，不要“先说结论”。",
  "3. 不要用“不是……而是……”“与其说……不如说……”这类对仗。",
  "4. 不要每段结尾来一句总结或升华，不要“总而言之”“总的来说”“希望这篇文章”。",
  "5. 不要强行三连排比，不要破折号（——），不要“让我们”“你会发现”“值得注意的是”。",
  "6. 加粗全文不超过 6 处，只加在真正影响结果的数字或动作上。",
  "7. 结尾停在最后一个具体做法或提醒上，不喊口号，不祝福。",
  "",
  "排版（只输出 Markdown，不要 HTML，不要代码块围栏）：",
  "- 用 ## 分 4-6 个大段，标题短、具体、不用问句；不要用 # 一级标题。",
  "- 每个操作步骤用 ### 开头，格式必须是「### 第 N 步｜动作」，动作沿用草稿里的原词。",
  "- 关键提醒最多用 2 次 > 引用块。",
  "- 并列内容用 - 列表；自查项保留 - [ ] 复选框，一条都不能少。",
  "- 需要换气时单独一行写 ---。",
  "- 全文 900-1600 字。",
  "",
  "只输出文章正文，不解释你做了什么。",
].join("\n");

function buildUserMessage(
  input: WechatArticleInput,
  source: string,
  issues: string[] = [],
): string {
  const parts = [
    `标题：${input.title}`,
    input.topicText ? `主题：${input.topicText}` : "",
    "草稿：",
    source,
  ].filter(Boolean);
  if (issues.length > 0) {
    parts.push(
      "上一版没有通过检查，请重写全文，不要只改局部。问题：",
      issues.map((item) => `- ${item}`).join("\n"),
    );
  }
  return parts.join("\n\n");
}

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

/** 去掉模型偶尔带上的代码围栏、重复标题和破折号。 */
export function sanitizeWechatArticle(raw: string, title: string): string {
  let text = raw.trim();
  text = text.replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const firstIndex = lines.findIndex((line) => line.trim() !== "");
  if (firstIndex !== -1 && /^#\s+/.test(lines[firstIndex].trim())) {
    lines.splice(firstIndex, 1);
  }
  text = lines.join("\n");

  text = text
    .replace(/\s*——\s*/g, "，")
    .replace(/\s+--\s+/g, "，")
    .replace(/—/g, "，")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return stripLeadingTitle(text, title);
}

function countMatch(markdown: string, pattern: RegExp): number {
  return (markdown.match(pattern) ?? []).length;
}

/** 输出是否保留了原稿的骨架；返回问题列表，空数组表示通过。 */
export function inspectWechatArticle(output: string, source: string): string[] {
  const issues: string[] = [];
  const body = output.trim();

  if (body.length < MIN_BODY_CHARS) {
    issues.push(`正文只有 ${body.length} 字，太短，需要 900-1600 字`);
  }
  if (body.length > MAX_BODY_CHARS) {
    issues.push(`正文 ${body.length} 字，超过 6000 字`);
  }
  if (/```/.test(body)) {
    issues.push("正文里还有代码块围栏");
  }
  if (/不是[^。！？\n]{0,24}而是/.test(body)) {
    issues.push("出现了“不是…而是…”对仗");
  }
  if (/与其说[^。！？\n]{0,24}不如说/.test(body)) {
    issues.push("出现了“与其说…不如说…”对仗");
  }
  if (/先说结论|总而言之|总的来说|综上所述|值得注意的是|让我们|希望对你有帮助|希望这篇文章/.test(body)) {
    issues.push("出现了套话或节目式过渡");
  }
  if (/——|—/.test(body)) {
    issues.push("出现了破折号");
  }

  const sourceSteps = countMatch(source, /^###\s*第\s*\d+\s*步/gm);
  const outputSteps = countMatch(body, /^###\s*第\s*\d+\s*步/gm);
  if (sourceSteps > 0 && outputSteps < sourceSteps) {
    issues.push(`原稿有 ${sourceSteps} 个步骤，改写后只剩 ${outputSteps} 个`);
  }

  const sourceChecks = countMatch(source, /^\s*[-*+]\s*\[[ xX]\]/gm);
  const outputChecks = countMatch(body, /^\s*[-*+]\s*\[[ xX]\]/gm);
  if (sourceChecks > 0 && outputChecks < sourceChecks) {
    issues.push(`原稿有 ${sourceChecks} 条自查项，改写后只剩 ${outputChecks} 条`);
  }

  return issues;
}

function fallback(source: string, note: string): WechatArticleResult {
  return { body: source, source: "fallback", note };
}

async function callModel(
  config: LlmConfig,
  input: WechatArticleInput,
  source: string,
  fetchImpl: typeof fetch,
  issues: string[] = [],
): Promise<string> {
  const url = `${testBaseUrl(config.provider, config.baseUrl)}/chat/completions`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: buildUserMessage(input, source, issues) },
      ],
      temperature: 0.75,
      max_tokens: MAX_OUTPUT_TOKENS,
      stream: false,
    }),
    signal: AbortSignal.timeout(Math.min(config.timeoutMs, GENERATION_TIMEOUT_MS)),
  });

  if (!response.ok) {
    // 上游错误体可能回显请求头，读完丢弃，不把内容写进日志。
    await response.text().catch(() => "");
    throw new Error(`模型服务返回 HTTP ${response.status}`);
  }

  const payload = (await response.json().catch(() => null)) as
    | { choices?: Array<{ message?: { content?: unknown } }> }
    | null;
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("模型没有返回正文");
  }
  return content;
}

/**
 * 生成公众号正文。失败一律退回原稿，不把模型错误抛给发布链路。
 *
 * 第一版不合格时会带着问题清单重写一次；仍不合格就退回原稿，避免把
 * 缺步骤或缺清单的文章发出去。
 */
export async function generateWechatArticle(
  db: AppDatabase,
  input: WechatArticleInput,
  deps: WechatArticleDeps = {},
): Promise<WechatArticleResult> {
  const source = stripLeadingTitle(input.bodyMarkdown, input.title);
  if (!source) return { body: "", source: "fallback", note: "这一期没有正文" };

  let config = deps.config;
  if (!config) {
    try {
      const resolved = resolveLlmConfigWithSource(db);
      if (resolved.source === "default") {
        return fallback(source, "还没有配置可用的模型，先按原稿发布");
      }
      config = resolved.config;
    } catch {
      return fallback(source, "读取模型配置失败，先按原稿发布");
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const first = await callModel(config, input, source, fetchImpl);
    const clean = sanitizeWechatArticle(first, input.title);
    const issues = inspectWechatArticle(clean, source);
    if (issues.length === 0) return { body: clean, source: "llm", note: null };

    const repaired = await callModel(config, input, source, fetchImpl, issues);
    const cleanAgain = sanitizeWechatArticle(repaired, input.title);
    const stillWrong = inspectWechatArticle(cleanAgain, source);
    if (stillWrong.length === 0) return { body: cleanAgain, source: "llm", note: null };

    return fallback(source, `模型改写没通过检查：${stillWrong.join("；")}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "未知错误";
    return fallback(source, `模型改写失败：${reason}`);
  }
}
