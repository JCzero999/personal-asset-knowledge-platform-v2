/**
 * 内容结构模板库的展示层取值（ADR-091）。
 *
 * 这里只放页面、接口和模块共用的字面量与中文标签，不碰数据库。
 * 结构骨架与统计的类型在 `src/modules/structure/logic/features.ts`。
 */

export const STRUCTURE_PLATFORM_IDS = [
  "xiaohongshu",
  "douyin",
  "wechat_mp",
  "bilibili",
  "wechat_channels",
] as const;

export type StructurePlatformId = (typeof STRUCTURE_PLATFORM_IDS)[number];

export const STRUCTURE_PLATFORM_LABEL: Record<StructurePlatformId, string> = {
  xiaohongshu: "小红书",
  douyin: "抖音",
  wechat_mp: "公众号",
  bilibili: "B站",
  wechat_channels: "视频号",
};

/** 结构属于图文还是视频（ADR-099）。旧数据默认 article。 */
export const STRUCTURE_KINDS = ["article", "video"] as const;
export type StructureKind = (typeof STRUCTURE_KINDS)[number];

export const STRUCTURE_KIND_LABEL: Record<StructureKind, string> = {
  article: "图文",
  video: "视频",
};

export function isStructureKind(value: unknown): value is StructureKind {
  return (
    typeof value === "string" &&
    (STRUCTURE_KINDS as readonly string[]).includes(value)
  );
}

export const STRUCTURE_SAMPLE_STATUSES = ["pending", "used", "dismissed"] as const;
export type StructureSampleStatus = (typeof STRUCTURE_SAMPLE_STATUSES)[number];

export const STRUCTURE_SAMPLE_STATUS_LABEL: Record<StructureSampleStatus, string> = {
  pending: "待归纳",
  used: "已归纳",
  dismissed: "已忽略",
};

export const STRUCTURE_TEMPLATE_STATUSES = ["draft", "active", "archived"] as const;
export type StructureTemplateStatus = (typeof STRUCTURE_TEMPLATE_STATUSES)[number];

export const STRUCTURE_TEMPLATE_STATUS_LABEL: Record<StructureTemplateStatus, string> = {
  draft: "草稿",
  active: "已启用",
  archived: "已停用",
};

export const STRUCTURE_TEMPLATE_ORIGINS = ["ai_extracted", "manual"] as const;
export type StructureTemplateOrigin = (typeof STRUCTURE_TEMPLATE_ORIGINS)[number];

export const STRUCTURE_TEMPLATE_ORIGIN_LABEL: Record<StructureTemplateOrigin, string> = {
  ai_extracted: "AI 归纳",
  manual: "手工整理",
};

/** 开头 / 结尾类型，与拆解规则一致。 */
export const STRUCTURE_TEXT_TYPES = [
  "question",
  "story",
  "number",
  "list",
  "call",
  "statement",
] as const;
export type StructureTextType = (typeof STRUCTURE_TEXT_TYPES)[number];

export const STRUCTURE_TEXT_TYPE_LABEL: Record<StructureTextType, string> = {
  question: "问句",
  story: "故事",
  number: "数字",
  list: "清单",
  call: "号召",
  statement: "陈述",
};

/** 分段角色，AI 归纳模板时从这里选，不自由发挥。 */
export const STRUCTURE_SECTION_ROLES = [
  "hook",
  "context",
  "steps",
  "evidence",
  "checklist",
  "summary",
  "cta",
] as const;
export type StructureSectionRole = (typeof STRUCTURE_SECTION_ROLES)[number];

export const STRUCTURE_SECTION_ROLE_LABEL: Record<StructureSectionRole, string> = {
  hook: "开头钩子",
  context: "背景 / 场景",
  steps: "步骤",
  evidence: "例子 / 数据",
  checklist: "自查",
  summary: "收束",
  cta: "行动号召",
};

export function isStructurePlatformId(value: unknown): value is StructurePlatformId {
  return (
    typeof value === "string" &&
    (STRUCTURE_PLATFORM_IDS as readonly string[]).includes(value)
  );
}

export function isStructureTemplateStatus(
  value: unknown,
): value is StructureTemplateStatus {
  return (
    typeof value === "string" &&
    (STRUCTURE_TEMPLATE_STATUSES as readonly string[]).includes(value)
  );
}
