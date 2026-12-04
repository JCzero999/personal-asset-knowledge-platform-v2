import { callJson, type ApiCallResult } from "@/lib/api-fetch";

/**
 * 批量导入（ADR-032）的唯一接口适配层。
 *
 * 页面与组件只认这里的类型；后端字段名若有出入，也只在 `normalize*` 里收口，
 * 不把按钮、进度条绑到某一版响应结构上。
 */

export const importJobStatuses = [
  "queued",
  "running",
  "paused",
  "done",
  /** 已收尾但没有全部提炼：条目里还有 pending_extract（ADR-040）。 */
  "partial",
  "failed",
  "cancelled",
] as const;
export type ImportJobStatus = (typeof importJobStatuses)[number];

export const importJobStatusLabels: Record<ImportJobStatus, string> = {
  queued: "排队中",
  running: "进行中",
  paused: "已暂停",
  done: "已完成",
  partial: "部分完成",
  failed: "已失败",
  cancelled: "已取消",
};

export const importItemStages = [
  "pending",
  "uploaded",
  "parsing",
  "converting",
  "classifying",
  "ready",
  "extracting",
  "done",
  /** 停在未提炼（ADR-040）：与 `done` 不是同一个值，`done` 只表示真的处理完。 */
  "pending_extract",
  "failed",
  "skipped",
] as const;
export type ImportItemStage = (typeof importItemStages)[number];

/**
 * 逐条阶段的中文标签（与 ADR-032 的推进顺序一一对应）。
 *
 * `ready`「待提炼」是流水线自己会走到的一步；`pending_extract`「未提炼」是
 * 停下来等人点「提炼这批」的终态，两者不能混用说法（ADR-040）。
 */
export const importStageLabels: Record<ImportItemStage, string> = {
  pending: "排队中",
  uploaded: "已上传",
  parsing: "解析中",
  converting: "转换 Markdown",
  classifying: "AI 分类",
  ready: "待提炼",
  extracting: "提炼中",
  done: "完成",
  pending_extract: "未提炼",
  failed: "失败",
  skipped: "重复跳过",
};

export interface ImportSummary {
  newCategories: Array<{ code: string; label: string }>;
  newTags: string[];
  modelCalls: number;
  assetsCreated: number;
  /** 非空表示这一批提炼停下来过：未开自动提炼、超预算、未绑模型（ADR-040 的停法文案）。 */
  stopReason: string | null;
  /** 结构化停因（ADR-047）；旧数据只有整句 `stopReason`，这里为 null。 */
  stopCode: ImportStopCode | null;
}

/** 提炼停下来的原因：决定界面给哪个下一步（ADR-047）。 */
export type ImportStopCode = "auto_off" | "per_batch" | "daily" | "no_model";

/**
 * 最近一次「提炼这批 / 一键提炼」的进度（后端 `ImportJobView.extractBatch`）。
 *
 * 口径由服务端定义：`total` 是这次入队真正放回队列的条数（不是作业总条数），
 * `done` / `failed` 按条目当前终态，`remaining = total − done − failed`。
 * 额度用完停下时没跑完的条目停在未提炼，仍算在 `remaining` 里，不会归零——
 * 所以界面上的百分比是真的停下位置，不会出现「入队即 100%」。
 */
export interface ImportExtractBatch {
  total: number;
  done: number;
  failed: number;
  remaining: number;
  /** 这一批的入队时刻；同一作业再入队会换成新的时间。 */
  startedAt: string;
}

export interface ImportJob {
  id: string;
  name: string;
  status: ImportJobStatus;
  /** 导入时的「自动 AI 提炼」开关；显式提炼会把它打开（ADR-047）。 */
  autoExtract: boolean;
  /** 指定大类（ADR-036）：非空时本作业的草稿固定落在该分类。 */
  categoryCode: string | null;
  total: number;
  done: number;
  failed: number;
  skipped: number;
  /** 停在未提炼的条目数（ADR-040，由后端按条目重算）。 */
  pendingExtract: number;
  modelCalls: number;
  /** 本批已消耗的提炼调用 = extract_calls − extract_budget_base（ADR-040）。 */
  extractCallsUsed: number;
  /**
   * 本批提炼上限（ADR-040 起语义从「整条流水线的调用上限」改成「本批」）。
   * `0` 表示不限；`null` 表示服务端没下发，界面不显示上限提示。
   */
  modelCallLimit: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  summary?: ImportSummary;
  /** 本批提炼进度；从未入队过（或这一批一条都没排上）为 null。 */
  extractBatch: ImportExtractBatch | null;
}

export interface ImportItem {
  id: string;
  filename: string;
  sizeBytes: number;
  stage: ImportItemStage;
  attempts: number;
  error: string | null;
  objectId: string | null;
  duplicateOf: string | null;
  aiCategory: string | null;
  aiTags: string[];
  aiConfidence: number | null;
  assetsCreated: number;
  /** 最后推进时刻：逐条进度里用来判断「这篇多久没动了」。 */
  updatedAt: string;
}

export interface ImportJobDetail {
  job: ImportJob;
  items: ImportItem[];
}

export interface CreateImportJobInput {
  name?: string;
  autoExtract: boolean;
  /** 指定大类：分类名或标识；传空表示让 AI 自己判断分类。 */
  category?: string | null;
}

/** 作业还在推进：页面据此决定是否每 3 秒拉一次详情。 */
export function isLiveJobStatus(status: ImportJobStatus): boolean {
  return status === "queued" || status === "running";
}

/** 逐条正在被 worker 处理：用于「正在处理」那一行。 */
export function isActiveStage(stage: ImportItemStage): boolean {
  return (
    stage === "parsing" ||
    stage === "converting" ||
    stage === "classifying" ||
    stage === "extracting"
  );
}

/** 作业已收尾（含 `partial`）：不再自动推进，但 `partial` 还能「提炼这批」（ADR-040）。 */
export function isSettledJobStatus(status: ImportJobStatus): boolean {
  return (
    status === "done" ||
    status === "partial" ||
    status === "failed" ||
    status === "cancelled"
  );
}

/** 「提炼这批」什么时候出现：还有未提炼的草稿，且作业已经停在可继续的状态（ADR-040）。 */
export function canExtractBatch(job: Pick<ImportJob, "pendingExtract" | "status">): boolean {
  return (
    job.pendingExtract > 0 && (job.status === "partial" || job.status === "failed")
  );
}

/**
 * 批次的唯一标识：同一作业再入队会换 `startedAt`，进度从头开始算。
 *
 * 页面用它记住「本页见过哪几批在跑」，好让跑完的那一批还能停在 100% 一屏。
 */
export function extractBatchKey(
  job: Pick<ImportJob, "id" | "extractBatch">,
): string | null {
  return job.extractBatch ? `${job.id}:${job.extractBatch.startedAt}` : null;
}

/**
 * 还没提炼完的篇数 = 停在未提炼的 + 本批里还在跑的。
 *
 * 批次进行中条目处于 `ready` / `extracting`，`pendingExtract` 会暂时归零；
 * 只看它，目录角标和摘要会在提炼途中掉到 0，看起来像「没有待办了」。
 */
export function unrefinedCount(
  job: Pick<ImportJob, "status" | "pendingExtract" | "extractBatch">,
): number {
  const batch = job.extractBatch;
  const inFlight = batch && isLiveJobStatus(job.status) ? batch.remaining : 0;
  return job.pendingExtract + inFlight;
}

/** 刚跑完没多久的批次还算「本次提炼」：刷新页面后仍能看到收尾的 100%。 */
export const RECENT_BATCH_MS = 30 * 60 * 1000;

/**
 * 这一行要不要显示本批进度（全部来自服务端，刷新后照样成立）：
 * 本批在跑、本批没跑完，或这批是半小时内开的（刚收尾，还值得看一屏）。
 *
 * 页内还会叠加「本页见过它在跑」的记忆，所以跑到一半的长批次收尾时不会突然消失。
 */
export function isBatchVisible(
  job: Pick<ImportJob, "status" | "extractBatch">,
  now: number = Date.now(),
): boolean {
  const batch = job.extractBatch;
  if (!batch) return false;
  if (isLiveJobStatus(job.status) || batch.remaining > 0) return true;
  const startedAt = Date.parse(batch.startedAt);
  return Number.isFinite(startedAt) && now - startedAt < RECENT_BATCH_MS;
}

/** 提炼预算设置的合法值（ADR-040）：0 表示不限，其余取 20–20000。 */
export const IMPORT_BUDGET_MIN = 20;
export const IMPORT_BUDGET_MAX = 20000;

export function isValidBudgetValue(value: number): boolean {
  if (!Number.isInteger(value)) return false;
  return value === 0 || (value >= IMPORT_BUDGET_MIN && value <= IMPORT_BUDGET_MAX);
}

/**
 * 提交前的粗略预估：每份 1 次分类；自动提炼再加 1 次提炼
 * 与平均 2 条候选各 1 次六维评分。真实消耗以作业内的 modelCalls 为准。
 */
export function estimateModelCalls(fileCount: number, autoExtract: boolean): number {
  if (!Number.isFinite(fileCount) || fileCount <= 0) return 0;
  return Math.ceil(fileCount) * (autoExtract ? 4 : 1);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function toJobStatus(value: unknown): ImportJobStatus {
  return importJobStatuses.includes(value as ImportJobStatus)
    ? (value as ImportJobStatus)
    : "queued";
}

function toItemStage(value: unknown): ImportItemStage {
  return importItemStages.includes(value as ImportItemStage)
    ? (value as ImportItemStage)
    : "pending";
}

/**
 * 重复文件有两种下发方式：旧约定是 item 里的字符串 id，
 * 现在的接口把 `duplicateOf` 放在响应顶层、形如 `{ objectId, filename, title }`。
 * 两种都收成同一个「已有草稿 id」。
 */
function toDuplicateId(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  return asStringOrNull(asRecord(value).objectId);
}

function normalizeSummary(value: unknown): ImportSummary | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = asRecord(value);
  const categories = Array.isArray(raw.newCategories) ? raw.newCategories : [];

  return {
    newCategories: categories.map((entry) => {
      const item = asRecord(entry);
      return { code: asString(item.code), label: asString(item.label) };
    }),
    newTags: Array.isArray(raw.newTags)
      ? raw.newTags.filter((tag): tag is string => typeof tag === "string")
      : [],
    modelCalls: asNumber(raw.modelCalls),
    assetsCreated: asNumber(raw.assetsCreated),
    stopReason: asStringOrNull(raw.stopReason),
    stopCode: toStopCode(raw.stopCode),
  };
}

const stopCodes: readonly ImportStopCode[] = ["auto_off", "per_batch", "daily", "no_model"];

function toStopCode(value: unknown): ImportStopCode | null {
  return stopCodes.includes(value as ImportStopCode) ? (value as ImportStopCode) : null;
}

/**
 * 本批进度是后端算好的派生值，这里只做兜底：缺字段当没有（`null`），
 * 数字互相矛盾时以 `total` 为准夹紧，免得进度条出现超过 100% 或负数。
 */
function normalizeExtractBatch(value: unknown): ImportExtractBatch | null {
  if (!value || typeof value !== "object") return null;

  const raw = asRecord(value);
  const total = Math.max(0, Math.round(asNumber(raw.total)));
  if (total === 0) return null;

  const done = Math.min(Math.max(0, Math.round(asNumber(raw.done))), total);
  const failed = Math.min(Math.max(0, Math.round(asNumber(raw.failed))), total - done);
  const rest = total - done - failed;
  const remaining = Math.min(Math.max(0, Math.round(asNumber(raw.remaining, rest))), rest);

  return { total, done, failed, remaining, startedAt: asString(raw.startedAt) };
}

/** 同时接受 `summary` 与数据表里的 `summary_json`，其余字段缺省即归零。 */
function normalizeJob(value: unknown): ImportJob {
  const raw = asRecord(value);
  const summary = normalizeSummary(raw.summary ?? raw.summaryJson);

  return {
    id: asString(raw.id),
    name: asString(raw.name),
    status: toJobStatus(raw.status),
    autoExtract: raw.autoExtract !== false,
    categoryCode: asStringOrNull(raw.categoryCode),
    total: asNumber(raw.total),
    done: asNumber(raw.done),
    failed: asNumber(raw.failed),
    skipped: asNumber(raw.skipped),
    pendingExtract: asNumber(raw.pendingExtract),
    modelCalls: asNumber(raw.modelCalls),
    extractCallsUsed: asNumber(raw.extractCallsUsed),
    // 上限由服务端按「提炼预算」下发；没下发就当作未知，界面不编一个数字出来。
    modelCallLimit:
      typeof raw.modelCallLimit === "number" && Number.isFinite(raw.modelCallLimit)
        ? raw.modelCallLimit
        : null,
    error: asStringOrNull(raw.error),
    createdAt: asString(raw.createdAt),
    finishedAt: asStringOrNull(raw.finishedAt),
    ...(summary ? { summary } : {}),
    extractBatch: normalizeExtractBatch(raw.extractBatch),
  };
}

function normalizeItem(value: unknown): ImportItem {
  const raw = asRecord(value);

  return {
    id: asString(raw.id),
    filename: asString(raw.filename),
    sizeBytes: asNumber(raw.sizeBytes),
    stage: toItemStage(raw.stage),
    attempts: asNumber(raw.attempts),
    error: asStringOrNull(raw.error),
    objectId: asStringOrNull(raw.objectId),
    duplicateOf: toDuplicateId(raw.duplicateOf),
    aiCategory: asStringOrNull(raw.aiCategory),
    aiTags: Array.isArray(raw.aiTags)
      ? raw.aiTags.filter((tag): tag is string => typeof tag === "string")
      : [],
    aiConfidence: typeof raw.aiConfidence === "number" ? raw.aiConfidence : null,
    assetsCreated: asNumber(raw.assetsCreated),
    updatedAt: asString(raw.updatedAt),
  };
}

export function listImportJobs(): Promise<ApiCallResult<{ jobs: ImportJob[] }>> {
  return callJson<unknown>("/api/import/jobs", { cache: "no-store" }).then((result) => {
    if (!result.ok) return result;

    const raw = asRecord(result.data);
    const jobs = Array.isArray(raw.jobs) ? raw.jobs.map(normalizeJob) : [];
    return { ok: true as const, data: { jobs } };
  });
}

/** `POST /api/import/jobs` 回的是 `{ id, ...Job }`，这里统一成 Job。 */
export function createImportJob(
  input: CreateImportJobInput,
): Promise<ApiCallResult<ImportJob>> {
  return callJson<unknown>("/api/import/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
      ...(input.category?.trim() ? { category: input.category.trim() } : {}),
      autoExtract: input.autoExtract,
    }),
  }).then((result) => {
    if (!result.ok) return result;
    return { ok: true as const, data: normalizeJob(result.data) };
  });
}

export function getImportJob(id: string): Promise<ApiCallResult<ImportJobDetail>> {
  return callJson<unknown>(`/api/import/jobs/${encodeURIComponent(id)}`, {
    cache: "no-store",
  }).then((result) => {
    if (!result.ok) return result;

    const raw = asRecord(result.data);
    const job = normalizeJob(raw.job ?? raw);
    const items = Array.isArray(raw.items) ? raw.items.map(normalizeItem) : [];
    return { ok: true as const, data: { job, items } };
  });
}

/** 逐份上传：multipart 只有 `file` 一个字段，不设 Content-Type 让浏览器补 boundary。 */
export function uploadImportItem(
  jobId: string,
  file: File,
): Promise<ApiCallResult<{ item: ImportItem }>> {
  const body = new FormData();
  body.append("file", file, file.name);

  return callJson<unknown>(`/api/import/jobs/${encodeURIComponent(jobId)}/items`, {
    method: "POST",
    body,
  }).then((result) => {
    if (!result.ok) return result;

    const raw = asRecord(result.data);
    const item = asRecord(raw.item ?? raw);
    // 重复文件时 `duplicateOf` 挂在响应的顶层，合并进 item 后再归一化。
    return {
      ok: true as const,
      data: { item: normalizeItem({ ...item, duplicateOf: item.duplicateOf ?? raw.duplicateOf }) },
    };
  });
}

export function cancelImportJob(jobId: string): Promise<ApiCallResult<ImportJob>> {
  return callJson<unknown>(`/api/import/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
  }).then((result) => {
    if (!result.ok) return result;

    const raw = asRecord(result.data);
    return { ok: true as const, data: normalizeJob(raw.job ?? raw) };
  });
}

export function retryImportItem(itemId: string): Promise<ApiCallResult<ImportItem>> {
  return callJson<unknown>(`/api/import/items/${encodeURIComponent(itemId)}/retry`, {
    method: "POST",
  }).then((result) => {
    if (!result.ok) return result;

    const raw = asRecord(result.data);
    return { ok: true as const, data: normalizeItem(raw.item ?? raw) };
  });
}

/**
 * 「提炼这批」（ADR-040）：只把 `pending_extract` 重新入队，执行仍由 worker 推进。
 * 响应 `{ job, queued }`；`queued` 是这次重新入队的条目数。
 */
export function extractImportBatch(
  jobId: string,
): Promise<ApiCallResult<{ job: ImportJob; queued: number }>> {
  return callJson<unknown>(`/api/import/jobs/${encodeURIComponent(jobId)}/extract`, {
    method: "POST",
  }).then((result) => {
    if (!result.ok) return result;

    const raw = asRecord(result.data);
    return {
      ok: true as const,
      data: { job: normalizeJob(raw.job ?? raw), queued: asNumber(raw.queued) },
    };
  });
}

/**
 * 全局一键提炼（ADR-041）：缺省 `jobIds` 表示「本人全部还有未提炼的作业」。
 *
 * 与单作业接口的差别在「部分成功」：某一单被拒只进 `blocked`，
 * 其余照常入队，所以响应本身永远是 200，界面要逐条说明被拒的原因。
 */
export interface BulkExtractResult {
  /** 本次实际入队的条目数。 */
  queued: number;
  /** 逐单结果；`queued > 0` 的才是真的排上了队。 */
  jobs: Array<{ id: string; queued: number }>;
  /** 被服务端拒绝的作业及原因（作业推进中 / 已取消 / 没有待提炼的草稿）。 */
  blocked: Array<{ id: string; reason: string }>;
  /** 无需处理的条目数（已在队列或状态不允许）。 */
  skipped: number;
}

function normalizeBulkExtract(value: unknown): BulkExtractResult {
  const raw = asRecord(value);
  const entries = (input: unknown) =>
    Array.isArray(input) ? input.map(asRecord).filter((entry) => asString(entry.id)) : [];

  return {
    queued: asNumber(raw.queued),
    jobs: entries(raw.jobs).map((entry) => ({
      id: asString(entry.id),
      queued: asNumber(entry.queued),
    })),
    blocked: entries(raw.blocked).map((entry) => ({
      id: asString(entry.id),
      reason: asString(entry.reason) || "这个作业现在不能入队",
    })),
    skipped: asNumber(raw.skipped),
  };
}

export function extractImportAll(
  input: { jobIds?: readonly string[] } = {},
): Promise<ApiCallResult<BulkExtractResult>> {
  // 全选时省略 `jobIds`：由服务端取「本人全部有未提炼的作业」，避免把一份可能过期的
  // 客户端列表写死进请求（ADR-041 第 4 条）。
  const jobIds = input.jobIds && input.jobIds.length > 0 ? [...input.jobIds] : null;

  return callJson<unknown>("/api/import/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(jobIds ? { jobIds } : {}),
  }).then((result) => {
    if (!result.ok) return result;
    return { ok: true as const, data: normalizeBulkExtract(result.data) };
  });
}

/** 提炼预算（ADR-040）：`0` 表示不限；`source` 标明是保存值还是回退的默认值。 */
export interface ImportBudget {
  batchLimit: number;
  dailyLimit: number;
  dailyUsed: number;
  /** 当日计数对应的本地日期（YYYY-MM-DD）。 */
  dailyDate: string;
  source: "saved" | "default";
}

function normalizeBudget(value: unknown): ImportBudget {
  const raw = asRecord(value);
  return {
    batchLimit: asNumber(raw.batchLimit),
    dailyLimit: asNumber(raw.dailyLimit),
    dailyUsed: asNumber(raw.dailyUsed),
    dailyDate: asString(raw.dailyDate),
    source: raw.source === "saved" ? "saved" : "default",
  };
}

export function getImportBudget(): Promise<ApiCallResult<ImportBudget>> {
  return callJson<unknown>("/api/settings/import", { cache: "no-store" }).then((result) => {
    if (!result.ok) return result;
    return { ok: true as const, data: normalizeBudget(result.data) };
  });
}

/** 只提交改过的字段；越界时服务端 400 并在 `details.field` 指名是哪一项。 */
export function updateImportBudget(input: {
  batchLimit?: number;
  dailyLimit?: number;
}): Promise<ApiCallResult<ImportBudget>> {
  return callJson<unknown>("/api/settings/import", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).then((result) => {
    if (!result.ok) return result;
    return { ok: true as const, data: normalizeBudget(result.data) };
  });
}
