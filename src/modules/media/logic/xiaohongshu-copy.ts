/**
 * 小红书文案的结构化改写（ADR-091）。
 *
 * 小红书默认走确定性纯文本（标题截断 + 去 Markdown + 确定性标签），不调用
 * 模型。只有平台存在 active 结构模板时，才把模板的「组织要求」注入一次
 * 模型改写，让开头钩子、分段顺序和结尾贴合样本骨架；没有模板、没配模型
 * 或输出不合格时，原样退回调用方给的纯文本，行为和以前一致。
 *
 * 事实不能动：步骤、数字、注意事项保留；不编造案例与经历；不用套话。
 */

import { testBaseUrl } from "@/lib/llm-settings";
import type { MediaDivergence } from "@/lib/media";
import type { AppDatabase } from "@/server/db/client";
import {
  resolveLlmConfigWithSource,
  type LlmConfig,
} from "@/server/services/llm-settings-service";

import { inspectPolishOutput, POLISH_RULES } from "./divergence";

export interface XiaohongshuCopyInput {
  title: string;
  topicText: string;
  bodyMarkdown: string;
  /** 模板不生效 / 模型失败时原样使用的纯文本正文。 */
  fallbackBody: string;
  structurePrompt: string;
  /** 内容发散度（ADR-119）：faithful 不调用本生成器；polish 走轻润色。 */
  divergence?: MediaDivergence;
}

export interface XiaohongshuCopyResult {
  body: string;
  source: "llm" | "fallback";
  note: string | null;
}

export interface XiaohongshuCopyDeps {
  fetchImpl?: typeof fetch;
  config?: LlmConfig;
}

const MAX_OUTPUT_TOKENS = 1400;
const MIN_BODY_CHARS = 80;
const MAX_BODY_CHARS = 950;
const GENERATION_TIMEOUT_MS = 90_000;

const SYSTEM_PROMPT = [
  "你是给小红书写图文笔记的中文作者。把下面的结构化草稿改写成一条可以直接发布的笔记正文。",
  "事实不能动：草稿里的每一步、每一条自查项、每一条注意事项都要保留，数字原样保留。",
  "不要编造数字、案例、经历、引用或平台规则。草稿没写的，不要补。",
  "",
  "写法：",
  "1. 像真人在分享自己的经验：短句、口语、具体动作。",
  "2. 开头直接进入读者面对的场景，不要自我介绍，不要“今天聊聊”，不要“先说结论”。",
  "3. 不要“不是……而是……”“与其说……不如说……”这类对仗。",
  "4. 不要每段结尾来一句总结或升华，不要“总而言之”“希望对你有用”。",
  "5. 不要破折号，不要“让我们”“你会发现”“值得注意的是”。",
  "6. 不要 Markdown：不要 #、**、- 列表、> 引用、代码块、方框符号。",
  "7. 结尾停在最后一个具体做法或提醒上，不喊口号。",
  "8. 如果给了「组织要求」，按它的段落顺序、开头与结尾类型来组织；它只描述结构，不是要抄的内容。",
  "9. 不写站外联系方式（微信、QQ、二维码等）和网址链接，也不要引导读者去站外或私聊；延伸信息只写平台内的话题或栏目。",
  "",
  "长度：正文 200–800 字。",
  "只输出正文，不解释你做了什么。",
].join("\n");

/** 轻度润色（ADR-119）：保留原稿全部句子与顺序，只修错别字和标点。 */
const POLISH_SYSTEM_PROMPT = [
  "你是给小红书笔记做轻度润色的中文编辑。",
  POLISH_RULES,
  "",
  "格式：保留原稿的段落结构；不要 Markdown；正文不超过 900 字。",
  "只输出正文，不解释你做了什么。",
].join("\n");

function buildUserMessage(input: XiaohongshuCopyInput, source: string, issues: string[] = []): string {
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

export function sanitizeXiaohongshuBody(raw: string, title: string): string {
  let value = raw.trim();
  value = value.replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  value = value
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\s*——\s*/g, "，")
    .replace(/—/g, "，")
    .replace(/[□■▪☐☑]/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return stripLeadingTitle(value, title);
}

export function inspectXiaohongshuBody(body: string): string[] {
  const issues: string[] = [];
  if (body.length < MIN_BODY_CHARS) {
    issues.push(`正文只有 ${body.length} 字，太短`);
  }
  if (body.length > MAX_BODY_CHARS) {
    issues.push(`正文 ${body.length} 字，超过 ${MAX_BODY_CHARS} 字`);
  }
  if (/```/.test(body)) issues.push("正文里还有代码块围栏");
  if (/^#{1,6}\s+/m.test(body)) issues.push("正文里还有 Markdown 标题");
  if (/\*\*/.test(body)) issues.push("正文里还有 Markdown 加粗");
  if (/不是[^。！？\n]{0,24}而是/.test(body)) issues.push("出现了“不是…而是…”对仗");
  if (/与其说[^。！？\n]{0,24}不如说/.test(body)) issues.push("出现了“与其说…不如说…”对仗");
  if (/先说结论|总而言之|总的来说|综上所述|值得注意的是|让我们|希望对你有帮助|希望这篇/.test(body)) {
    issues.push("出现了套话或节目式过渡");
  }
  if (/——|—/.test(body)) issues.push("出现了破折号");
  if (/[□■▪☐☑]/.test(body)) issues.push("还保留了方框或方块符号");
  return issues;
}

function fallback(input: XiaohongshuCopyInput, note: string): XiaohongshuCopyResult {
  return { body: input.fallbackBody, source: "fallback", note };
}

async function callModel(
  config: LlmConfig,
  input: XiaohongshuCopyInput,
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

/** 有组织要求时才调用；失败退回原纯文本，不阻塞发布。 */
export async function generateXiaohongshuCopy(
  db: AppDatabase,
  input: XiaohongshuCopyInput,
  deps: XiaohongshuCopyDeps = {},
): Promise<XiaohongshuCopyResult> {
  const source = stripLeadingTitle(input.bodyMarkdown, input.title);
  if (!source) return fallback(input, "这一期没有正文");
  if (!input.structurePrompt.trim() && input.divergence !== "polish") {
    return fallback(input, "没有 active 结构模板");
  }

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
      const clean = sanitizeXiaohongshuBody(first, input.title);
      const issues = inspectPolishOutput(clean, source, limits);
      if (issues.length === 0) return { body: clean, source: "llm", note: null };

      const repaired = await callModel(config, input, source, fetchImpl, issues, {
        systemPrompt: POLISH_SYSTEM_PROMPT,
        temperature: 0.3,
      });
      const cleanAgain = sanitizeXiaohongshuBody(repaired, input.title);
      const stillWrong = inspectPolishOutput(cleanAgain, source, limits);
      if (stillWrong.length === 0) return { body: cleanAgain, source: "llm", note: null };

      return fallback(input, `轻度润色没通过检查：${stillWrong.join("；")}`);
    }

    const first = await callModel(config, input, source, fetchImpl);
    const clean = sanitizeXiaohongshuBody(first, input.title);
    const issues = inspectXiaohongshuBody(clean);
    if (issues.length === 0) return { body: clean, source: "llm", note: null };

    const repaired = await callModel(config, input, source, fetchImpl, issues);
    const cleanAgain = sanitizeXiaohongshuBody(repaired, input.title);
    const stillWrong = inspectXiaohongshuBody(cleanAgain);
    if (stillWrong.length === 0) return { body: cleanAgain, source: "llm", note: null };

    return fallback(input, `模型改写没通过检查：${stillWrong.join("；")}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "未知错误";
    return fallback(input, `模型改写失败：${reason}`);
  }
}
