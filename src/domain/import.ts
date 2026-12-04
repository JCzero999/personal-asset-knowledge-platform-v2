/**
 * 批量导入流水线的纯领域定义（ADR-032）。无 IO、不依赖数据库或框架。
 *
 * 阶段顺序就是 worker 的推进顺序，`stage` 是唯一的进度真相：
 *   uploaded → parsing → converting → classifying → ready → extracting → done
 * 任一阶段可退到 `failed`；内容重复直接进 `skipped`；
 * 提炼被停下的条目进终态 `pending_extract`（ADR-040），只能被「提炼这批」放回 `ready`。
 */

export const importJobStatuses = [
  "queued",
  "running",
  "paused",
  "done",
  "partial",
  "failed",
  "cancelled",
] as const;
export type ImportJobStatus = (typeof importJobStatuses)[number];

export const importItemStages = [
  "uploaded",
  "parsing",
  "converting",
  "classifying",
  "ready",
  "extracting",
  "done",
  "pending_extract",
  "failed",
  "skipped",
] as const;
export type ImportItemStage = (typeof importItemStages)[number];

/** worker 每轮只推进这些阶段里的条目；其余是终点，不再动。 */
export const activeImportItemStages = [
  "uploaded",
  "parsing",
  "converting",
  "classifying",
  "ready",
  "extracting",
] as const;
export type ActiveImportItemStage = (typeof activeImportItemStages)[number];

export const terminalImportItemStages = [
  "done",
  "pending_extract",
  "failed",
  "skipped",
] as const;

/** 作业处于这些状态时 worker 才会认领条目。 */
export const runnableImportJobStatuses = ["queued", "running"] as const;

export const IMPORT_MAX_NEW_TAGS = 5;
/**
 * 指定大类的作业里，标签就是「小类」，按主题新建的密度更高（ADR-036）：
 * 一个 100 份的作业如果只准建 5 个标签，后面 90 多份就只能硬套现成的。
 */
export const IMPORT_TOPIC_MAX_NEW_TAGS = 10;
export const IMPORT_MAX_NEW_CATEGORIES = 2;
/** 标题只有达到这个置信度才被模型改写，避免把文件名改得面目全非。 */
export const IMPORT_TITLE_MIN_CONFIDENCE = 0.7;
/** 新建分类比新建标签更重，门槛更高。 */
export const IMPORT_CATEGORY_MIN_CONFIDENCE = 0.8;
/** 分类与标签都复用同一个置信度闸门：低于它就只复用既有词条。 */
export const IMPORT_VOCABULARY_MIN_CONFIDENCE = 0.7;
/** 单条失败后重试次数（不含首次），用尽才落 failed。 */
export const IMPORT_MAX_ATTEMPTS = 2;
/** 同一作业连续这么多条失败就整单 failed，不再继续烧模型额度。 */
export const IMPORT_MAX_CONSECUTIVE_FAILURES = 5;
/** 分类提示词里送的正文前 N 字。 */
export const IMPORT_PREVIEW_CHARS = 4_000;
/** 每个导入草稿自动挂上的标签。 */
export const IMPORT_DEFAULT_TAG = "批量导入";

export const importStageLabels: Record<ImportItemStage, string> = {
  uploaded: "已上传",
  parsing: "解析中",
  converting: "转 Markdown",
  classifying: "AI 分类",
  ready: "待提炼",
  extracting: "AI 提炼",
  done: "完成",
  pending_extract: "未提炼",
  failed: "失败",
  skipped: "跳过",
};

export const importJobStatusLabels: Record<ImportJobStatus, string> = {
  queued: "排队中",
  running: "进行中",
  paused: "已暂停",
  done: "已完成",
  partial: "部分完成",
  failed: "已失败",
  cancelled: "已取消",
};

/** 本次新建的分类：带 code，前端才能链到词表页。 */
export interface ImportCategoryAddition {
  code: string;
  label: string;
}

/**
 * 提炼停下来的结构化原因（ADR-047）。
 *
 * `stopReason` 是给人看的整句，`stopCode` 给界面用来决定「下一步按钮」：
 * 关闭了自动提炼 → 点一下就打开；超预算 / 未绑模型 → 各有各的去处。
 */
export const importStopCodes = ["auto_off", "per_batch", "daily", "no_model"] as const;
export type ImportStopCode = (typeof importStopCodes)[number];

/** 作业总结（对外完整形状）：词表新增、模型调用数、产出资产数与停止原因。 */
export interface ImportJobSummary {
  newTags: string[];
  newCategories: ImportCategoryAddition[];
  modelCalls: number;
  assetsCreated: number;
  /** 非空表示自动提炼没有跑完（模型未配置 / 达到上限 / 已关闭）。 */
  stopReason: string | null;
  /** 与 `stopReason` 同一次写入的结构化原因；旧数据没有这一项。 */
  stopCode: ImportStopCode | null;
}

/**
 * 落库的那一半：计数由 `import_jobs.model_calls` 与条目汇总现算，
 * 不写进 JSON，避免同一个数字有两份真相。
 */
export interface StoredImportSummary {
  newTags: string[];
  newCategories: ImportCategoryAddition[];
  stopReason: string | null;
  stopCode: ImportStopCode | null;
}

export const EMPTY_IMPORT_SUMMARY: StoredImportSummary = {
  newTags: [],
  newCategories: [],
  stopReason: null,
  stopCode: null,
};

export function isImportItemStage(value: unknown): value is ImportItemStage {
  return (
    typeof value === "string" && (importItemStages as readonly string[]).includes(value)
  );
}

export function isActiveImportStage(value: string): value is ActiveImportItemStage {
  return (activeImportItemStages as readonly string[]).includes(value);
}

export function isRunnableImportJobStatus(value: string): boolean {
  return (runnableImportJobStatuses as readonly string[]).includes(value);
}

/** 去掉扩展名，用作草稿的默认标题；空名回落到「未命名文件」。 */
export function importTitleFromFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const stem = base.replace(/\.[A-Za-z0-9]{1,10}$/, "").trim();
  return stem || "未命名文件";
}
