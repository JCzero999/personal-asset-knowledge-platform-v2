import { ValidationError } from "@/domain/errors";

/**
 * 「生成的知识包」的对外形状与 Markdown 渲染。
 *
 * 纯函数，不读库、不写库。生成物与个人资产是两条线：
 * - 它不是 `objects` 里的资产，不参与现有六维 / 五维打分；
 * - 每个包都带 `generated: true` 标记，页面、导出和后续上架都先看到这个标记；
 * - 草稿只能作为待人工确认的内容，不能当成用户自己实践过的知识。
 */

export const GENERATED_PACK_KIND = "generated-knowledge-pack";
export const GENERATED_PACK_VERSION = 1;
export const GENERATED_PACK_MARKER = "generated-content";

/** 谁触发了这次生成：人工点生成，或运营循环的每日装配（ADR-079）。 */
export type GeneratedPackOrigin = "manual" | "auto-assembly";

const TITLE_MAX = 60;
const SUMMARY_MAX = 300;
const SECTION_ITEM_MAX = 200;
const MAX_KEY_POINTS = 8;
const MAX_STEPS = 10;
const MAX_CHECKLIST = 8;
const MAX_CAUTIONS = 6;

export interface GeneratedPackEvidence {
  id: string;
  title: string;
}

export interface GeneratedPackPayload {
  title: string;
  summary: string;
  audience: string;
  keyPoints: string[];
  steps: string[];
  checklist: string[];
  cautions: string[];
  /** 生成时实际引用的内库资产 id；只能是传给模型的候选里的子集。 */
  evidenceIds: string[];
}

export interface GeneratedPackSource {
  demandTopicId: string;
  topicText: string;
  sourceUrl: string | null;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function readString(
  record: Record<string, unknown>,
  key: string,
  field: string,
  max: number,
  required: boolean,
): string {
  const raw = record[key];
  if (raw === undefined || raw === null) {
    if (!required) return "";
    throw new ValidationError(`生成结果缺少「${field}」`, { field });
  }
  if (typeof raw !== "string") {
    throw new ValidationError(`生成结果的「${field}」不是文字`, { field });
  }
  const text = oneLine(raw);
  if (required && text.length < 4) {
    throw new ValidationError(`生成结果的「${field}」太短，无法使用`, { field });
  }
  if (text.length > max) {
    throw new ValidationError(`生成结果的「${field}」太长`, { field });
  }
  return text;
}

function readList(
  record: Record<string, unknown>,
  key: string,
  field: string,
  min: number,
  max: number,
): string[] {
  const raw = record[key];
  if (!Array.isArray(raw)) {
    throw new ValidationError(`生成结果缺少「${field}」列表`, { field });
  }

  const items = raw
    .filter((item): item is string => typeof item === "string")
    .map(oneLine)
    .filter((item) => item.length > 0);

  if (items.length < min) {
    throw new ValidationError(`生成结果的「${field}」至少需要 ${min} 条`, { field });
  }
  if (items.length > max) {
    throw new ValidationError(`生成结果的「${field}」最多 ${max} 条`, { field });
  }

  for (const item of items) {
    if (item.length > SECTION_ITEM_MAX) {
      throw new ValidationError(`生成结果的「${field}」有单条太长`, { field });
    }
  }

  return items;
}

/**
 * 模型返回的 JSON → 可展示内容。
 *
 * 只接受结构化字段，不接受整段 Markdown；渲染由这里统一做，
 * 保证「生成内容」标记永远在最前面，模型无法把它漏掉。
 */
export function parseGeneratedPackPayload(
  raw: unknown,
  allowedEvidence: readonly GeneratedPackEvidence[],
): GeneratedPackPayload {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ValidationError("生成结果不是 JSON 对象");
  }
  const record = raw as Record<string, unknown>;
  const allowedIds = new Set(allowedEvidence.map((item) => item.id));

  const evidenceRaw = record.evidenceIds;
  const evidenceIds = Array.isArray(evidenceRaw)
    ? [...new Set(evidenceRaw.filter((item): item is string => typeof item === "string"))].filter(
        (id) => allowedIds.has(id),
      )
    : [];

  return {
    title: readString(record, "title", "title", TITLE_MAX, true),
    summary: readString(record, "summary", "summary", SUMMARY_MAX, true),
    audience: readString(record, "audience", "audience", SUMMARY_MAX, false),
    keyPoints: readList(record, "keyPoints", "keyPoints", 2, MAX_KEY_POINTS),
    steps: readList(record, "steps", "steps", 2, MAX_STEPS),
    checklist: readList(record, "checklist", "checklist", 2, MAX_CHECKLIST),
    cautions: readList(record, "cautions", "cautions", 0, MAX_CAUTIONS),
    evidenceIds,
  };
}

function shanghaiStamp(at: Date): string {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
  return formatted.replaceAll("-", "");
}

function safeFileStem(title: string): string {
  const stem = oneLine(title)
    .replace(/[\\/:*?"<>|\r\n]/g, "")
    .slice(0, 40)
    .trim();
  return stem || "知识包";
}

export function generatedPackFileName(title: string, generatedAt: Date): string {
  return `生成知识包-${shanghaiStamp(generatedAt)}-${safeFileStem(title)}.md`;
}

export interface GeneratedPackRenderInput {
  source: GeneratedPackSource;
  payload: GeneratedPackPayload;
  model: string;
  generatedAt: Date;
  evidence: readonly GeneratedPackEvidence[];
  /** 默认 manual；运营循环自动装配时写 auto-assembly。 */
  generatedBy?: GeneratedPackOrigin;
}

export interface GeneratedPackDocument {
  filename: string;
  markdown: string;
  metadata: {
    kind: typeof GENERATED_PACK_KIND;
    version: typeof GENERATED_PACK_VERSION;
    generated: true;
    marker: typeof GENERATED_PACK_MARKER;
    demandTopicId: string;
    topicText: string;
    model: string;
    generatedBy: GeneratedPackOrigin;
    generatedAt: string;
    evidence: GeneratedPackEvidence[];
  };
}

export function renderGeneratedPackMarkdown(
  input: GeneratedPackRenderInput,
): GeneratedPackDocument {
  const { payload, source, model, generatedAt, evidence, generatedBy = "manual" } = input;
  const used = evidence.filter((item) => payload.evidenceIds.includes(item.id));

  const metadata: GeneratedPackDocument["metadata"] = {
    kind: GENERATED_PACK_KIND,
    version: GENERATED_PACK_VERSION,
    generated: true,
    marker: GENERATED_PACK_MARKER,
    demandTopicId: source.demandTopicId,
    topicText: source.topicText,
    model,
    generatedBy,
    generatedAt: generatedAt.toISOString(),
    evidence: used,
  };

  const lines: string[] = [
    `# ${payload.title}`,
    "",
    "> **生成内容**：本知识包由系统根据一条已通过审核的需求主题自动生成，",
    "> 未经使用者实践验证，也不是使用者的原始知识。",
    "> 不能作为个人资产打分的依据，也不能自动写进内库。",
    "",
    `- 生成内容标记：\`${GENERATED_PACK_MARKER}\``,
    `- 来源需求：${oneLine(source.topicText)}`,
    `- 生成时间：${generatedAt.toISOString()}`,
    `- 使用模型：${oneLine(model)}`,
  ];

  // sourceUrl 只留在内部元数据（`generated_packs.source_url`）与生成依据里，
  // 不写进正文。正文会随「知识包 → 一期 → media_copies.body」发到平台，
  // 带站外链接会被判站外引流（ADR-126）。
  lines.push("", "## 一句话结论", "", payload.summary);

  if (payload.audience) {
    lines.push("", "## 适合谁 / 解决什么问题", "", payload.audience);
  }

  lines.push("", "## 核心要点", "");
  payload.keyPoints.forEach((item, index) => {
    lines.push(`${index + 1}. ${item}`);
  });

  lines.push("", "## 怎么做", "");
  payload.steps.forEach((item, index) => {
    lines.push(`${index + 1}. ${item}`);
  });

  lines.push("", "## 自查清单", "");
  for (const item of payload.checklist) {
    lines.push(`- [ ] ${item}`);
  }

  if (payload.cautions.length > 0) {
    lines.push("", "## 注意事项", "");
    for (const item of payload.cautions) {
      lines.push(`- ${item}`);
    }
  }

  lines.push("", "## 生成依据（内库资产）", "");
  if (used.length === 0) {
    lines.push("（本次生成没有引用具体内库资产。）");
  } else {
    for (const item of used) {
      lines.push(`- ${oneLine(item.title)}（\`${item.id}\`）`);
    }
  }

  lines.push("", "## 元数据", "", "```json", JSON.stringify(metadata, null, 2), "```", "");

  return {
    filename: generatedPackFileName(payload.title, generatedAt),
    markdown: lines.join("\n").trimEnd() + "\n",
    metadata,
  };
}
