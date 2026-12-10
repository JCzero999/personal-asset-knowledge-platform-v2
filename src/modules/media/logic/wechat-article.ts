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
import type { MediaDivergence } from "@/lib/media";
import type { AppDatabase } from "@/server/db/client";
import {
  resolveLlmConfigWithSource,
  type LlmConfig,
} from "@/server/services/llm-settings-service";
import { inspectPolishOutput, POLISH_RULES } from "./divergence";
import { ensureWechatImageDirectives } from "./wechat-html";

export interface WechatArticleInput {
  title: string;
  topicText: string;
  bodyMarkdown: string;
  /** 平台结构模板的组织要求（ADR-091）；空串或不传表示没有 active 模板。 */
  structurePrompt?: string;
  /** 内容发散度（ADR-119）：faithful 不调用本生成器；polish 走轻润色。 */
  divergence?: MediaDivergence;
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
  "8. 如果给了「组织要求」，按它的段落顺序、开头与结尾类型来组织；它只描述结构，不是要抄的内容。",
  "9. 不写站外联系方式（微信、QQ、二维码等）和网址链接，也不要引导读者去站外或私聊；延伸信息只写平台内的话题或栏目。",
  "",
  "排版（只输出 Markdown，不要 HTML，不要代码块围栏）：",
  "- 全篇最多 2 个 ## 小标题，能不用就不用。不要用 # 一级标题，也不要用 ###。",
  "- 不要为了分节而分节：默认用自然段承接，让句子自己往下走；只有真正需要点一下的地方才给一个 ##。",
  "- 步骤不要单独起标题，也不要写成清单。用「第 1 步，……」直接放在段落开头，后面接具体做法。",
  "- 不要用 - 列表、- [ ] 复选框、> 引用块、--- 分隔线，也不要用 □ ■ ▪ 这类符号。",
  "- 自查项写成一段话，用「；」分隔，例如「投之前核对：……；……；……」。",
  "- 每篇至少 2 张图：1 张 6 步流程图放在开头步骤介绍之后，1 张关键数据或提醒卡放在自查之前。图片单独一行写 ![图里讲什么]({{flow}}) 和 ![图里讲什么]({{data}})，不要编造别的图片地址。",
  "- 全文 900-1600 字。",
  "",
  "只输出文章正文，不解释你做了什么。",
].join("\n");

/** 轻度润色（ADR-119）：保留原稿全部句子、段落与 Markdown 结构，只修错别字。 */
const POLISH_SYSTEM_PROMPT = [
  "你是中文编辑，负责给公众号文章做轻度润色，不是重写。",
  POLISH_RULES,
  "",
  "排版：保留原稿的 Markdown 结构（标题层级、自然段、清单、自查项都保留）；不要加代码块围栏。",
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
    input.structurePrompt ? `组织要求：\n${input.structurePrompt}` : "",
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
    .replace(/[□■▪☐☑]/g, "")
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

  const headingLines = countMatch(body, /^#{2,6}\s+/gm);
  if (headingLines > 2) {
    issues.push(`小标题 ${headingLines} 个，超过 2 个`);
  }
  if (/^###\s+/m.test(body)) {
    issues.push("还用了 ### 三级小标题");
  }
  if (/\[[ xX]\]/.test(body)) {
    issues.push("还保留了复选框记号");
  }
  if (/[□■▪☐☑]/.test(body)) {
    issues.push("还保留了方框或方块符号");
  }

  const sourceSteps = countMatch(source, /^###\s*第\s*\d+\s*步/gm);
  const outputSteps = countMatch(body, /第\s*[0-9一二三四五六七八九十]+\s*步/g);
  if (sourceSteps > 0 && outputSteps < sourceSteps) {
    issues.push(`原稿有 ${sourceSteps} 个步骤，改写后只提到 ${outputSteps} 个`);
  }

  const sourceChecks = countMatch(source, /^\s*[-*+]\s*\[[ xX]\]/gm);
  if (sourceChecks > 0 && !/自查|核对|检查|打勾|过一遍|逐项/.test(body)) {
    issues.push(`原稿有 ${sourceChecks} 条自查项，改写后没有自查段落`);
  }

  // 只核对步骤与自查行里的数字。引言里的概述数字有时和步骤正文不一致，
  // 改写按步骤正文走即可，不用它把一篇本来合格的稿子判死。
  const factLines = source
    .split("\n")
    .filter((line) => /^\s*(###|[-*+]\s)/.test(line))
    .join("\n");
  const sourceNumbers = [
    ...new Set((factLines.match(/\d+/g) ?? []).filter((item) => item.length >= 2)),
  ];
  const missingNumbers = sourceNumbers.filter((item) => !body.includes(item));
  if (missingNumbers.length > 0) {
    issues.push(`改写后缺了原稿的数字：${missingNumbers.slice(0, 6).join("、")}`);
  }

  return issues;
}

function fallback(source: string, note: string): WechatArticleResult {
  return { body: ensureWechatImageDirectives(source), source: "fallback", note };
}

async function callModel(
  config: LlmConfig,
  input: WechatArticleInput,
  source: string,
  fetchImpl: typeof fetch,
  issues: string[] = [],
  options: { systemPrompt?: string; temperature?: number } = {},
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
        { role: "system", content: options.systemPrompt ?? SYSTEM_PROMPT },
        { role: "user", content: buildUserMessage(input, source, issues) },
      ],
      temperature: options.temperature ?? 0.75,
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
    if (input.divergence === "polish") {
      const limits = {
        minChars: Math.max(MIN_BODY_CHARS, Math.floor(source.length * 0.5)),
        maxChars: MAX_BODY_CHARS,
      };
      const first = await callModel(config, input, source, fetchImpl, [], {
        systemPrompt: POLISH_SYSTEM_PROMPT,
        temperature: 0.3,
      });
      const clean = sanitizeWechatArticle(first, input.title);
      const issues = inspectPolishOutput(clean, source, limits);
      if (issues.length === 0) {
        return { body: ensureWechatImageDirectives(clean), source: "llm", note: null };
      }

      const repaired = await callModel(config, input, source, fetchImpl, issues, {
        systemPrompt: POLISH_SYSTEM_PROMPT,
        temperature: 0.3,
      });
      const cleanAgain = sanitizeWechatArticle(repaired, input.title);
      const stillWrong = inspectPolishOutput(cleanAgain, source, limits);
      if (stillWrong.length === 0) {
        return { body: ensureWechatImageDirectives(cleanAgain), source: "llm", note: null };
      }

      return fallback(source, `轻度润色没通过检查：${stillWrong.join("；")}`);
    }

    const first = await callModel(config, input, source, fetchImpl);
    const clean = sanitizeWechatArticle(first, input.title);
    const issues = inspectWechatArticle(clean, source);
    if (issues.length === 0) {
      return { body: ensureWechatImageDirectives(clean), source: "llm", note: null };
    }

    const repaired = await callModel(config, input, source, fetchImpl, issues);
    const cleanAgain = sanitizeWechatArticle(repaired, input.title);
    const stillWrong = inspectWechatArticle(cleanAgain, source);
    if (stillWrong.length === 0) {
      return { body: ensureWechatImageDirectives(cleanAgain), source: "llm", note: null };
    }

    return fallback(source, `模型改写没通过检查：${stillWrong.join("；")}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "未知错误";
    return fallback(source, `模型改写失败：${reason}`);
  }
}
