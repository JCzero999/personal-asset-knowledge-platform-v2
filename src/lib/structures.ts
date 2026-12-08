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

/** 样本来源类型（ADR-104）。 */
export const STRUCTURE_SOURCE_TYPES = ["public", "manual", "local_recording"] as const;
export type StructureSourceType = (typeof STRUCTURE_SOURCE_TYPES)[number];

export const STRUCTURE_SOURCE_TYPE_LABEL: Record<StructureSourceType, string> = {
  public: "公开采集",
  manual: "手工录入",
  local_recording: "本地录屏",
};

/** 低粉高赞判定门槛：粉丝可见且 ≤1 万、点赞 ≥1000，且赞粉比 ≥1。 */
export const LOW_FOLLOWER_MAX = 10_000;
export const HIGH_LIKE_MIN = 1_000;

export function isLowFollowerHighLike(
  followers: number | null,
  likes: number | null,
): boolean {
  if (followers === null || likes === null) return false;
  if (followers < 0 || likes < 0) return false;
  if (followers > LOW_FOLLOWER_MAX || likes < HIGH_LIKE_MIN) return false;
  return likes / Math.max(followers, 1) >= 1;
}

/** 结构模板迭代建议（ADR-104）：保留 / 修改 / 淘汰 / 样本不足。 */
export const STRUCTURE_TEMPLATE_ADVICE = [
  "keep",
  "modify",
  "drop",
  "insufficient",
] as const;
export type StructureTemplateAdvice = (typeof STRUCTURE_TEMPLATE_ADVICE)[number];

export const STRUCTURE_TEMPLATE_ADVICE_LABEL: Record<StructureTemplateAdvice, string> = {
  keep: "保留",
  modify: "修改",
  drop: "淘汰",
  insufficient: "样本不足",
};

export const TEMPLATE_MIN_WORKS = 3;
export const TEMPLATE_MIN_OBSERVATION_DAYS = 7;

export interface TemplateMetricStatLike {
  taskCount: number;
  metricWorks: number;
  observationDays: number;
  avgViews: number | null;
  avgLikes: number | null;
  avgCompletionRate: number | null;
}

export interface TemplateAdvice {
  action: StructureTemplateAdvice;
  label: string;
  basis: string;
}

/**
 * 按视频任务与指标给结构模板建议（ADR-104）。
 *
 * 门槛沿用数据反馈：至少 3 条有指标作品、观测至少 7 天。达标后与全部
 * 视频的均值比较：明显更好保留、明显更差淘汰、其余修改；不足如实写明。
 */
export function buildTemplateAdvice(
  stat: TemplateMetricStatLike,
  baseline: TemplateMetricStatLike,
): TemplateAdvice {
  const missing: string[] = [];
  if (stat.metricWorks < TEMPLATE_MIN_WORKS) {
    missing.push(`有指标作品 ${stat.metricWorks} 条（至少 ${TEMPLATE_MIN_WORKS} 条）`);
  }
  if (stat.observationDays < TEMPLATE_MIN_OBSERVATION_DAYS) {
    missing.push(`观测 ${stat.observationDays} 天（至少 ${TEMPLATE_MIN_OBSERVATION_DAYS} 天）`);
  }
  if (missing.length > 0) {
    return {
      action: "insufficient",
      label: STRUCTURE_TEMPLATE_ADVICE_LABEL.insufficient,
      basis: `样本不足：${missing.join("；")}，先不下结论`,
    };
  }

  const format = (value: number | null) => (value === null ? "—" : String(value));
  const likeRatio =
    stat.avgLikes !== null && baseline.avgLikes !== null && baseline.avgLikes > 0
      ? stat.avgLikes / baseline.avgLikes
      : null;
  const completionDelta =
    stat.avgCompletionRate !== null && baseline.avgCompletionRate !== null
      ? stat.avgCompletionRate - baseline.avgCompletionRate
      : null;
  const basisParts = [
    `${stat.metricWorks} 条作品 / 观测 ${stat.observationDays} 天`,
    `均播放 ${format(stat.avgViews)}（全站 ${format(baseline.avgViews)}）`,
    `均赞 ${format(stat.avgLikes)}（全站 ${format(baseline.avgLikes)}）`,
  ];
  if (stat.avgCompletionRate !== null) {
    basisParts.push(
      `均完播 ${Math.round(stat.avgCompletionRate * 1000) / 10}%（全站 ${
        baseline.avgCompletionRate === null
          ? "—"
          : `${Math.round(baseline.avgCompletionRate * 1000) / 10}%`
      }）`,
    );
  }

  if (
    (likeRatio !== null && likeRatio >= 1.2) ||
    (completionDelta !== null && completionDelta >= 0.05)
  ) {
    return {
      action: "keep",
      label: STRUCTURE_TEMPLATE_ADVICE_LABEL.keep,
      basis: `${basisParts.join("；")}；明显高于全站均值，保留并继续用`,
    };
  }
  if (
    (likeRatio !== null && likeRatio <= 0.7) ||
    (completionDelta !== null && completionDelta <= -0.08)
  ) {
    return {
      action: "drop",
      label: STRUCTURE_TEMPLATE_ADVICE_LABEL.drop,
      basis: `${basisParts.join("；")}；明显低于全站均值，建议停用或淘汰`,
    };
  }
  return {
    action: "modify",
    label: STRUCTURE_TEMPLATE_ADVICE_LABEL.modify,
    basis: `${basisParts.join("；")}；与全站均值接近，改钩子 / 分镜后再试一版`,
  };
}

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
