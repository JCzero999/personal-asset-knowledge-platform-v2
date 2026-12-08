import { inArray } from "drizzle-orm";

import { testBaseUrl } from "@/lib/llm-settings";
import {
  KEYWORD_CLOUD_CATEGORY_LABEL,
  isKeywordCloudCategory,
  type KeywordCloudCategory,
} from "@/lib/keyword-cloud";
import { resolveLlmConfigWithSource } from "@/server/services/llm-settings-service";
import type { AppDatabase } from "@/server/db/client";
import { keywordCloudCategoryCache } from "@/server/db/schema";

/**
 * 词云分类（ADR-106）。
 *
 * 先走站点分类与本地关键词规则；规则不确定的词才交给模型归一次类，
 * 结果写进 `keyword_cloud_category_cache`，同词以后不再调用。模型没配、
 * 超时或返回不合法时回退到规则给出的候选分类，不阻塞词云生成。
 */

export interface KeywordClassifyInput {
  word: string;
  key: string;
  contexts: string[];
  sourceCategories: string[];
}

export interface KeywordRuleResult {
  category: KeywordCloudCategory;
  confident: boolean;
}

const CAREER = /简历|求职|转行|面试|应届|招聘|校招|社招|跳槽|岗位|薪资|裁员|离职|入职|实习|试用期|毕业生|就业|职业|裸辞|找工作/;
const POLICY = /政策|监管|立法|法案|合规|白皮书|工信部|网信办|商务部|国务院|欧盟|国会|反垄断|版权|隐私|备案|许可证|条例|规定|标准|办法/;
const FRONTIER = /模型|论文|研究|多模态|开源|推理|训练|微调|蒸馏|算法|算力|芯片|数据集|基准|评测|参数|架构|具身智能|自动驾驶/;
const HOT = /融资|收购|诉讼|估值|上市|发布会|事故|争议|营收|市值|投资|合作|竞争|裁员|突破|爆火/;

const TOOL_NAMES = new Set([
  "chatgpt",
  "gpt",
  "gpt-4",
  "gpt-4o",
  "gpt-5",
  "claude",
  "sora",
  "deepseek",
  "gemini",
  "copilot",
  "cursor",
  "midjourney",
  "llama",
  "qwen",
  "kimi",
  "grok",
  "perplexity",
  "豆包",
  "openai",
  "anthropic",
]);

const POLICY_NAMES = new Set([
  "政策",
  "监管",
  "立法",
  "法案",
  "合规",
  "白皮书",
  "工信部",
  "网信办",
  "商务部",
  "国务院",
  "欧盟",
  "国会",
  "反垄断",
  "版权",
  "隐私",
  "备案",
  "许可证",
  "条例",
  "规定",
  "标准",
  "办法",
]);

const CAREER_NAMES = new Set([
  "简历",
  "求职",
  "转行",
  "面试",
  "应届",
  "招聘",
  "校招",
  "社招",
  "跳槽",
  "岗位",
  "薪资",
  "裁员",
  "离职",
  "入职",
  "实习",
  "试用期",
  "毕业生",
  "就业",
]);

const FRONTIER_NAMES = new Set([
  "模型",
  "大模型",
  "多模态",
  "智能体",
  "开源",
  "推理",
  "训练",
  "微调",
  "蒸馏",
  "算法",
  "算力",
  "芯片",
  "数据集",
  "基准",
  "评测",
  "参数",
  "架构",
  "具身智能",
  "自动驾驶",
  "世界模型",
  "语言模型",
  "推理模型",
]);

const AIHOT_CATEGORY_TO_CLOUD: Record<string, KeywordCloudCategory> = {
  "ai-products": "tool",
  tip: "tool",
  paper: "frontier",
  "ai-models": "frontier",
  industry: "hot",
  opinion: "hot",
  other: "hot",
};

/** 纯规则分类；不读库、不调模型。 */
export function classifyKeywordByRules(input: KeywordClassifyInput): KeywordRuleResult {
  const word = input.word;
  const key = input.key;

  if (CAREER.test(word) || CAREER_NAMES.has(word)) {
    return { category: "career", confident: true };
  }
  if (POLICY.test(word) || POLICY_NAMES.has(word)) {
    return { category: "policy", confident: true };
  }
  if (TOOL_NAMES.has(key)) {
    return { category: "tool", confident: true };
  }
  if (FRONTIER.test(word) || FRONTIER_NAMES.has(word)) {
    return { category: "frontier", confident: true };
  }
  if (HOT.test(word)) {
    return { category: "hot", confident: true };
  }

  const mapped: KeywordCloudCategory[] = [];
  for (const category of input.sourceCategories) {
    const cloud = AIHOT_CATEGORY_TO_CLOUD[category];
    if (cloud) mapped.push(cloud);
  }
  if (mapped.length > 0) {
    const distinct = new Set(mapped);
    if (distinct.size === 1) {
      return { category: mapped[0]!, confident: true };
    }
    // 有分类线索但互相不一致：把多数派作为候选，交给模型确认。
    const counts = new Map<KeywordCloudCategory, number>();
    for (const category of mapped) counts.set(category, (counts.get(category) ?? 0) + 1);
    let best: KeywordCloudCategory = "hot";
    let bestCount = 0;
    for (const [category, count] of counts) {
      if (count > bestCount) {
        best = category;
        bestCount = count;
      }
    }
    return { category: best, confident: false };
  }

  // 有上下文标题但站点分类都没命中：先给热点作为回退，交给模型判断。
  return { category: "hot", confident: input.contexts.length === 0 ? true : false };
}

/** 读已缓存的分类；只返回合法的五类。 */
export function readCachedKeywordCategories(
  db: AppDatabase,
  keys: readonly string[],
): Map<string, KeywordCloudCategory> {
  const out = new Map<string, KeywordCloudCategory>();
  if (keys.length === 0) return out;
  const rows = db
    .select()
    .from(keywordCloudCategoryCache)
    .where(inArray(keywordCloudCategoryCache.normalized, [...keys]))
    .all();
  for (const row of rows) {
    if (isKeywordCloudCategory(row.category)) out.set(row.normalized, row.category);
  }
  return out;
}

export function writeCachedKeywordCategories(
  db: AppDatabase,
  entries: Array<{ key: string; word: string; category: KeywordCloudCategory }>,
  nowIso: string,
): void {
  for (const entry of entries) {
    db.insert(keywordCloudCategoryCache)
      .values({
        normalized: entry.key,
        word: entry.word,
        category: entry.category,
        source: "ai",
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: keywordCloudCategoryCache.normalized,
        set: {
          word: entry.word,
          category: entry.category,
          source: "ai",
          updatedAt: nowIso,
        },
      })
      .run();
  }
}

const CATEGORY_TEXT: Record<string, KeywordCloudCategory> = {
  热点: "hot",
  工具: "tool",
  政策: "policy",
  前沿: "frontier",
  求职转行: "career",
  求职: "career",
  转行: "career",
};

function parseCategory(value: unknown): KeywordCloudCategory | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (isKeywordCloudCategory(text)) return text;
  return CATEGORY_TEXT[text] ?? null;
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim().replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * 一次批量模型归类，返回 key → 分类。失败 / 没配模型返回空 Map，
 * 调用方沿用规则结果，不报错、不编造。
 */
export async function aiClassifyKeywords(
  db: AppDatabase,
  items: readonly KeywordClassifyInput[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ categories: Map<string, KeywordCloudCategory>; reason: string | null }> {
  if (items.length === 0) return { categories: new Map(), reason: null };

  let config;
  try {
    const resolved = resolveLlmConfigWithSource(db);
    if (resolved.source === "default") {
      return { categories: new Map(), reason: "没有配置模型，按规则分类" };
    }
    config = resolved.config;
  } catch {
    return { categories: new Map(), reason: "读取模型配置失败，按规则分类" };
  }

  const url = `${testBaseUrl(config.provider, config.baseUrl)}/chat/completions`;
  const userPayload = items.map((item) => ({
    word: item.word,
    contexts: item.contexts.slice(0, 2),
  }));

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          {
            role: "system",
            content:
              "你是关键词分类器。把每个词分到五类之一：热点、工具、政策、前沿、求职转行。" +
              "只输出一个 JSON 对象，键是原词，值是分类中文名；不要解释、不要 Markdown。",
          },
          {
            role: "user",
            content: `请分类以下词：\n${JSON.stringify(userPayload)}`,
          },
        ],
        temperature: 0,
        max_tokens: 800,
        stream: false,
      }),
      signal: AbortSignal.timeout(Math.min(config.timeoutMs, 20_000)),
    });
    if (!response.ok) {
      await response.text().catch(() => "");
      return { categories: new Map(), reason: `模型返回 HTTP ${response.status}` };
    }
    const payload = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: unknown } }> }
      | null;
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      return { categories: new Map(), reason: "模型没有返回内容" };
    }
    const parsed = parseJsonObject(content);
    if (!parsed) return { categories: new Map(), reason: "模型返回的不是 JSON 对象" };

    const byWord = new Map<string, KeywordCloudCategory>();
    const wanted = new Map(items.map((item) => [item.word, item.key]));
    const wantedLower = new Map(items.map((item) => [item.word.toLowerCase(), item.key]));
    for (const [word, value] of Object.entries(parsed)) {
      const trimmed = word.trim();
      const key =
        wanted.get(word) ??
        wanted.get(trimmed) ??
        wantedLower.get(word.toLowerCase()) ??
        wantedLower.get(trimmed.toLowerCase());
      const category = parseCategory(value);
      if (key && category) byWord.set(key, category);
    }
    return {
      categories: byWord,
      reason: byWord.size === items.length ? null : "部分词没有分到类，按规则兜底",
    };
  } catch (error) {
    return {
      categories: new Map(),
      reason: error instanceof Error ? error.message : "模型归类失败，按规则分类",
    };
  }
}

/** 给测试与页面复用：分类代码转中文。 */
export function keywordCategoryLabel(category: KeywordCloudCategory): string {
  return KEYWORD_CLOUD_CATEGORY_LABEL[category];
}
