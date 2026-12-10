import { eq } from "drizzle-orm";

import { DomainError, NotFoundError } from "@/domain/errors";
import type { BusinessObject } from "@/domain/objects";
import {
  parseGeneratedPackPayload,
  renderGeneratedPackMarkdown,
  type GeneratedPackEvidence,
  type GeneratedPackOrigin,
  type GeneratedPackPayload,
  type GeneratedPackSource,
} from "@/lib/generated-pack";
import { meetsSearchLength, parseSearchInput } from "@/lib/search-query";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { demandTopics } from "@/server/db/schema";
import { createAssetAi, parseModelJson, type AssetAiDeps } from "@/shared/contracts/asset-ai";
import { lexicalSearch } from "@/shared/contracts/lexical-search-service";
import { listObjects } from "@/shared/contracts/object-service";

import { insertGeneratedPack, getGeneratedPack, type GeneratedPackView } from "./pack-service";
import { createDraftFromGeneratedPack } from "./pack-draft";

/**
 * 需求信号 → 新知识包。
 *
 * 只对「已通过审核」的题目生成；产物写 `generated_packs`，不写 `objects`、
 * 不打分、不进内库。模型只拿到标题、描述与正文摘录，不拿作者或评论者信息。
 */

const NOT_CONFIGURED_MESSAGE =
  "尚未绑定大模型，请到「设置 → 大模型」完成配置后再生成。";

const MAX_EVIDENCE = 6;
const MAX_EVIDENCE_SNIPPET = 600;
const GENERATION_MAX_TOKENS = 3_000;

export const GENERATED_PACK_SYSTEM_PROMPT = [
  "你是「个人知识与资产平台」的知识包编辑。",
  "任务：根据一条已经人工通过审核的需求主题，结合给定的内库资产，写一份可以直接拿去用的新知识包。",
  "",
  "规则：",
  "1. 需求主题是「人们在问什么」，不是已经确认的答案；你要给出可执行、能落地的内容。",
  "2. 只使用给出的内库资产作为依据，不要编造资产里没有的事实、数据、出处或链接。",
  "3. 内库资产不足以支撑时，宁可写得保守、明确标注前提，也不要凑字数。",
  "4. 不使用「大家都知道」「显而易见」这类空话；每一条要点都应该是具体动作或判断。",
  "4.1 每一步都要写清三件事：做什么、怎么做、怎么算做完；至少两步要带一个具体例子或模板。",
  "4.2 能用数字就不用形容词：时间、数量、次数、价格区间都尽量给出来。",
  "4.3 面向买家时不要提「内库」「资产」「生成依据」「元数据」这类平台内部概念；这些只出现在证据字段里。",
  "5. 不复制资产原文的长段落，用你自己的话重新组织。",
  "6. 不写任何人的名字、账号、头像或身份信息。",
  "7. 这是系统生成的草稿，读者会看到「生成内容」标记；不要声称经过实践验证。",
  "8. 不写网址链接、微信 / QQ / 二维码等站外联系方式，也不引导读者去站外或私聊。",
  "",
  "只输出一个 JSON 对象，不要输出 Markdown 代码块、解释或前后缀。",
  '输出格式：{"title":"...","summary":"...","audience":"...","keyPoints":["..."],"steps":["..."],"checklist":["..."],"cautions":["..."],"evidenceIds":["资产id"]}',
  "",
  "字段要求：",
  "- title：不超过 30 字，说清这份包解决什么问题，不要用「浅谈」「漫谈」。",
  "- summary：80–140 字，结论先行，第一句就要让人想继续读。",
  "- audience：不超过 80 字，说明适合谁、在什么场景用。",
  "- keyPoints：3–6 条，每条是一个完整判断。",
  "- steps：3–8 步，按顺序可执行；每步包含做什么、怎么做、完成标准。",
  "- checklist：3–6 条，可以勾选自查。",
  "- cautions：0–4 条，写清前提、风险或什么时候不适用。",
  "- evidenceIds：只从给定的内库资产 id 里选，最多 6 个；没有引用就给空数组。",
].join("\n");

export function buildGeneratedPackUserPrompt(
  topicText: string,
  evidence: readonly { id: string; title: string; text: string }[],
): string {
  const lines = [`需求主题：${topicText}`, ""];

  if (evidence.length === 0) {
    lines.push("内库资产：没有找到可以直接引用的资产。请只写通用但可执行的方法，并明确前提。");
    return lines.join("\n");
  }

  lines.push("内库资产（只能引用这些 id）：", "");
  for (const item of evidence) {
    lines.push(`### ${item.id}`, `标题：${item.title}`);
    if (item.text) lines.push(`摘录：${item.text}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

function evidenceText(object: BusinessObject): string {
  const snapshot = object.contentSnapshot?.trim() ?? "";
  const description = object.description?.trim() ?? "";
  return (snapshot || description).replace(/\s+/g, " ").slice(0, MAX_EVIDENCE_SNIPPET);
}

/** 先按题目做词法检索；没有命中就退回最近的内库资产，至少给模型一点真实依据。 */
async function gatherEvidence(
  db: AppDatabase,
  ownerSub: string,
  topicText: string,
): Promise<BusinessObject[]> {
  try {
    const parsed = parseSearchInput(topicText);
    if (meetsSearchLength(parsed)) {
      const result = await lexicalSearch(db, ownerSub, parsed, { limit: MAX_EVIDENCE });
      if (result.hits.length > 0) {
        return result.hits.slice(0, MAX_EVIDENCE).map((hit) => hit.object);
      }
    }
  } catch {
    // 题目里可能有检索语法不接受的字符；退回最近资产，不让生成因此失败。
  }

  const fallback = await listObjects(db, {
    ownerSub,
    type: "asset",
    library: "internal",
    sort: "updated",
    limit: MAX_EVIDENCE,
  });
  return fallback.slice(0, MAX_EVIDENCE);
}

function toEvidence(objects: readonly BusinessObject[]): GeneratedPackEvidence[] {
  return objects.map((object) => ({ id: object.id, title: object.title }));
}

export interface GenerateKnowledgePackOptions extends AssetAiDeps {
  now?: Date;
  /** 默认 manual；运营循环每日装配时写 auto-assembly（ADR-079）。 */
  generatedBy?: GeneratedPackOrigin;
}

/**
 * 生成一份知识包。
 *
 * 模型调用在事务外完成；只追加 `generated_packs` 一行，不改题目、资产或评分。
 * 模型不可用或返回脏数据时整体失败，不写半成品。
 */
export async function generateKnowledgePack(
  db: AppDatabase,
  actor: ActorContext,
  demandTopicId: string,
  options: GenerateKnowledgePackOptions = {},
): Promise<GeneratedPackView> {
  const topic = db
    .select()
    .from(demandTopics)
    .where(eq(demandTopics.id, demandTopicId))
    .get();

  if (!topic) throw new NotFoundError("没有这条需求主题");
  if (topic.status !== "approved") {
    throw new DomainError("INVALID_TRANSITION", "只有已通过审核的需求主题才能生成知识包", {
      status: topic.status,
    });
  }

  const evidenceObjects = await gatherEvidence(db, actor.sub, topic.topicText);
  const evidence = toEvidence(evidenceObjects);
  const evidenceInput = evidenceObjects.map((object) => ({
    id: object.id,
    title: object.title,
    text: evidenceText(object),
  }));

  const ai = createAssetAi(db, options);
  if (!ai.configured) {
    throw new DomainError("INTERNAL", NOT_CONFIGURED_MESSAGE);
  }

  const raw = await ai.complete({
    system: GENERATED_PACK_SYSTEM_PROMPT,
    user: buildGeneratedPackUserPrompt(topic.topicText, evidenceInput),
    maxTokens: GENERATION_MAX_TOKENS,
    temperature: 0.4,
  });

  const payload: GeneratedPackPayload = parseGeneratedPackPayload(
    parseModelJson(raw),
    evidence,
  );

  const now = options.now ?? new Date();
  const source: GeneratedPackSource = {
    demandTopicId: topic.id,
    topicText: topic.topicText,
    sourceUrl: topic.sourceUrl,
  };

  const document = renderGeneratedPackMarkdown({
    source,
    payload,
    model: ai.model,
    generatedAt: now,
    evidence,
    generatedBy: options.generatedBy,
  });

  const usedEvidence = evidence.filter((item) => payload.evidenceIds.includes(item.id));

  const pack = insertGeneratedPack(db, actor, {
    ownerSub: actor.sub,
    demandTopicId: topic.id,
    topicText: topic.topicText,
    sourceUrl: topic.sourceUrl,
    title: payload.title,
    summary: payload.summary,
    bodyMarkdown: document.markdown,
    evidence: usedEvidence,
    model: ai.model,
    generatedBy: options.generatedBy,
    generatedAt: now.toISOString(),
  });

  // 生成成功后自动落一条外库作品草稿：分类 / 标签由同一个分类模型判断，
  // 失败只降级（未分类 + 空标签），不会让已生成的知识包丢掉。
  await createDraftFromGeneratedPack(db, actor, pack, options);

  return getGeneratedPack(db, actor.sub, pack.id);
}
