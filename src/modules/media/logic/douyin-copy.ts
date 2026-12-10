/**
 * 抖音图文文案的口语化改写（ADR-082）。
 *
 * 抖音图文不是小红书那种短句清单，也不是公众号长文：标题要短，正文要像
 * 真人对着镜头说话，最后带 3–5 个话题。这里复用公众号文案已经验证过的
 * 「去 AI 味」规则（ADR-072 / ADR-073），只换长度和输出格式：
 * - 事实不能动：步骤、数字、注意事项原样保留，不编造案例与经历；
 * - 不用对仗句、破折号、总结升华、Markdown 记号与方框符号；
 * - 正文 200–500 字，最后一行 `话题：a b c` 给 3–5 个不带 # 的词。
 *
 * 模型没配置、超时或输出不合格时退回调用方给的纯文本正文，不阻塞发布。
 * 标签由调用方再补一次确定性抽取，避免模型漏给时一条都没有。
 */

import { testBaseUrl } from "@/lib/llm-settings";
import type { MediaDivergence } from "@/lib/media";
import type { AppDatabase } from "@/server/db/client";
import {
  resolveLlmConfigWithSource,
  type LlmConfig,
} from "@/server/services/llm-settings-service";

import { inspectPolishOutput, POLISH_RULES } from "./divergence";

export interface DouyinCopyInput {
  title: string;
  topicText: string;
  bodyMarkdown: string;
  /** 模型不可用或输出不合格时原样使用的纯文本正文。 */
  fallbackBody: string;
  /** 平台结构模板的组织要求（ADR-091）；空串或不传表示没有 active 模板。 */
  structurePrompt?: string;
  /** 内容发散度（ADR-119）：faithful 不调用本生成器；polish 走轻润色。 */
  divergence?: MediaDivergence;
}

export interface DouyinCopyResult {
  body: string;
  tags: string[];
  source: "llm" | "fallback";
  /** 失败原因，只给日志和页面排查用，不含密钥。 */
  note: string | null;
}

export type DouyinCopyGenerator = (input: DouyinCopyInput) => Promise<DouyinCopyResult>;

export interface DouyinCopyDeps {
  fetchImpl?: typeof fetch;
  /** 测试或上层可注入配置；不传时读库内 / 环境变量配置。 */
  config?: LlmConfig;
}

const MAX_OUTPUT_TOKENS = 1200;
const MIN_BODY_CHARS = 80;
const MAX_BODY_CHARS = 800;
const GENERATION_TIMEOUT_MS = 90_000;
const MAX_TAGS = 5;
const MIN_TAGS = 3;
const TAG_LINE = /^(?:话题|标签|话题标签)\s*[:：]\s*(.+)$/;

const SYSTEM_PROMPT = [
  "你是给抖音图文写文案的中文作者。把下面的结构化草稿改写成一条可以直接发布的图文文案。",
  "事实不能动：草稿里的每一步、每一条自查项、每一条注意事项都要保留，数字原样保留。",
  "不要编造数字、案例、经历、引用或平台规则。草稿没写的，不要补。",
  "",
  "写法：",
  "1. 像真人说话：短句、口语、具体动作，读起来像在跟人讲自己的经验。",
  "2. 开头直接进入读者面对的场景，不要自我介绍，不要“今天聊聊”，不要“先说结论”。",
  "3. 不要用“不是……而是……”“与其说……不如说……”这类对仗。",
  "4. 不要每段结尾来一句总结或升华，不要“总而言之”“希望这条对你有用”。",
  "5. 不要破折号，不要“让我们”“你会发现”“值得注意的是”。",
  "6. 不要 Markdown：不要 #、**、- 列表、> 引用、代码块、方框符号。",
  "7. 结尾停在最后一个具体做法或提醒上，不喊口号。",
  "8. 如果给了「组织要求」，按它的段落顺序、开头与结尾类型来组织；它只描述结构，不是要抄的内容。",
  "9. 不写站外联系方式（微信、QQ、二维码等）和网址链接，也不要引导读者去站外或私聊；延伸信息只写平台内的话题或栏目。",
  "",
  "长度：正文 200–500 字。",
  `格式：正文之后另起一行，写“话题：”加 3–${MAX_TAGS} 个话题词，词之间用空格分隔，不带 #。`,
  "只输出正文和最后一行话题，不解释你做了什么。",
].join("\n");

/** 轻度润色（ADR-119）：保留原稿全部句子与顺序，只修错别字和标点。 */
const POLISH_SYSTEM_PROMPT = [
  "你是给抖音图文做轻度润色的中文编辑。",
  POLISH_RULES,
  "",
  "格式：保留原稿的段落结构；不要 Markdown；正文之后另起一行写“话题：”加 3–5 个不带 # 的词。",
  "只输出正文和最后一行话题，不解释你做了什么。",
].join("\n");

function buildUserMessage(input: DouyinCopyInput, source: string, issues: string[] = []): string {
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

/** 去掉模型偶尔带上的围栏、Markdown 记号和方框符号。 */
export function sanitizeDouyinBody(raw: string, title: string): string {
  let text = raw.trim();
  text = text.replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  text = text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\s*——\s*/g, "，")
    .replace(/—/g, "，")
    .replace(/[□■▪☐☑]/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return stripLeadingTitle(text, title);
}

/** 从“话题：a b c”这一行解析标签；去 #、去重、限长。 */
export function parseDouyinTags(raw: string): { body: string; tags: string[] } {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const tags: string[] = [];
  let tagLineIndex = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = TAG_LINE.exec(lines[index].trim());
    if (!match) continue;
    tagLineIndex = index;
    for (const piece of match[1].split(/[\s,，、;；#]+/)) {
      const tag = piece.replace(/^#+/, "").replace(/[。！？!?]+$/, "").trim();
      if (tag.length < 1 || tag.length > 20) continue;
      if (!tags.includes(tag)) tags.push(tag);
      if (tags.length >= MAX_TAGS) break;
    }
    break;
  }
  if (tagLineIndex >= 0) lines.splice(tagLineIndex, 1);
  return { body: lines.join("\n").trim(), tags };
}

/** 输出是否像一条抖音图文；返回问题列表，空数组表示通过。 */
export function inspectDouyinBody(body: string): string[] {
  const issues: string[] = [];
  if (body.length < MIN_BODY_CHARS) {
    issues.push(`正文只有 ${body.length} 字，太短，需要 200–500 字`);
  }
  if (body.length > MAX_BODY_CHARS) {
    issues.push(`正文 ${body.length} 字，超过 ${MAX_BODY_CHARS} 字`);
  }
  if (/```/.test(body)) issues.push("正文里还有代码块围栏");
  if (/^#{1,6}\s+/m.test(body)) issues.push("正文里还有 Markdown 标题");
  if (/\*\*/.test(body)) issues.push("正文里还有 Markdown 加粗");
  if (/不是[^。！？\n]{0,24}而是/.test(body)) issues.push("出现了“不是…而是…”对仗");
  if (/与其说[^。！？\n]{0,24}不如说/.test(body)) issues.push("出现了“与其说…不如说…”对仗");
  if (/先说结论|总而言之|总的来说|综上所述|值得注意的是|让我们|希望对你有帮助|希望这条/.test(body)) {
    issues.push("出现了套话或节目式过渡");
  }
  if (/——|—/.test(body)) issues.push("出现了破折号");
  if (/[□■▪☐☑]/.test(body)) issues.push("还保留了方框或方块符号");
  return issues;
}

function fallback(input: DouyinCopyInput, note: string): DouyinCopyResult {
  return {
    body: input.fallbackBody,
    tags: [],
    source: "fallback",
    note,
  };
}

async function callModel(
  config: LlmConfig,
  input: DouyinCopyInput,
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
      temperature: options.temperature ?? 0.8,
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
 * 生成抖音图文文案。失败一律退回调用方给的纯文本正文。
 * 第一版不合格时带问题清单重写一次；仍不合格就退回，避免把套话发出去。
 */
export async function generateDouyinCopy(
  db: AppDatabase,
  input: DouyinCopyInput,
  deps: DouyinCopyDeps = {},
): Promise<DouyinCopyResult> {
  const source = stripLeadingTitle(input.bodyMarkdown, input.title);
  if (!source) return fallback(input, "这一期没有正文");

  let config = deps.config;
  if (!config) {
    try {
      const resolved = resolveLlmConfigWithSource(db);
      if (resolved.source === "default") {
        return fallback(input, "还没有配置可用的模型，先按原稿发布");
      }
      config = resolved.config;
    } catch {
      return fallback(input, "读取模型配置失败，先按原稿发布");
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
      const parsed = parseDouyinTags(first);
      const clean = sanitizeDouyinBody(parsed.body, input.title);
      const issues = inspectPolishOutput(clean, source, limits);
      if (issues.length === 0) {
        return { body: clean, tags: parsed.tags, source: "llm", note: null };
      }
      const repaired = await callModel(config, input, source, fetchImpl, issues, {
        systemPrompt: POLISH_SYSTEM_PROMPT,
        temperature: 0.3,
      });
      const parsedAgain = parseDouyinTags(repaired);
      const cleanAgain = sanitizeDouyinBody(parsedAgain.body, input.title);
      const stillWrong = inspectPolishOutput(cleanAgain, source, limits);
      if (stillWrong.length === 0) {
        return { body: cleanAgain, tags: parsedAgain.tags, source: "llm", note: null };
      }
      return fallback(input, `轻度润色没通过检查：${stillWrong.join("；")}`);
    }

    const first = await callModel(config, input, source, fetchImpl);
    const parsed = parseDouyinTags(first);
    const clean = sanitizeDouyinBody(parsed.body, input.title);
    const issues = inspectDouyinBody(clean);
    if (issues.length === 0) {
      return { body: clean, tags: parsed.tags, source: "llm", note: null };
    }

    const repaired = await callModel(config, input, source, fetchImpl, issues);
    const parsedAgain = parseDouyinTags(repaired);
    const cleanAgain = sanitizeDouyinBody(parsedAgain.body, input.title);
    const stillWrong = inspectDouyinBody(cleanAgain);
    if (stillWrong.length === 0) {
      return { body: cleanAgain, tags: parsedAgain.tags, source: "llm", note: null };
    }

    return fallback(input, `模型改写没通过检查：${stillWrong.join("；")}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "未知错误";
    return fallback(input, `模型改写失败：${reason}`);
  }
}

export const DOUYIN_COPY_MIN_TAGS = MIN_TAGS;
export const DOUYIN_COPY_MAX_TAGS = MAX_TAGS;
