import { createHash } from "node:crypto";

import { and, asc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";

import {
  EMPTY_IMPORT_SUMMARY,
  IMPORT_DEFAULT_TAG,
  IMPORT_MAX_ATTEMPTS,
  IMPORT_MAX_CONSECUTIVE_FAILURES,
  IMPORT_PREVIEW_CHARS,
  IMPORT_TOPIC_MAX_NEW_TAGS,
  activeImportItemStages,
  importStopCodes,
  importTitleFromFilename,
  isActiveImportStage,
  runnableImportJobStatuses,
  type ImportItemStage,
  type ImportJobStatus,
  type ImportJobSummary,
  type ImportStopCode,
  type StoredImportSummary,
} from "../../domain/import";
import { isTextDocument } from "../../lib/import-formats";
import type { BusinessObject } from "../../domain/objects";
import {
  ConflictError,
  DomainError,
  NotFoundError,
  ValidationError,
} from "../../domain/errors";
import { MAX_TAGS_PER_OBJECT, normalizeCategory, normalizeTag } from "../../domain/vocabulary";
import {
  IMPORT_EXTENSIONS,
  IMPORT_MAX_FILES,
  isImportableFilename,
} from "../../lib/import-formats";
import { permissionsForRoles, ROLE_PERMISSIONS, type ActorContext } from "../authz";
import { createRagflowClientFromEnv } from "../adapters/ragflow";
import type { AppDatabase } from "../db/client";
import { ulid } from "../db/id";
import { contentRefs, importItems, importJobs, objects } from "../db/schema";
import { SqliteContentStore } from "../repositories/sqlite-content-store";
import { SqliteObjectRepository } from "../repositories/sqlite-object-repository";
import { extractAssetsFromWork, type AssetServiceDeps } from "./asset-service";
import { createAssetAi } from "./asset-ai";
import {
  classifyImportContent,
  planImportVocabulary,
  vocabularyBudgetFrom,
  type CategoryOption,
  type TagOption,
} from "./import-ai";
import {
  bumpDailyUsed,
  readDailyUsed,
  readImportLimits,
} from "./import-budget-service";
import { readChunkPreview, readDocumentMarkdown, type ChunkGateway } from "./import-markdown";
import { MAX_CONTENT_BYTES, uploadObjectContent, type ContentGateway } from "./content-service";
import { getObject, updateObject } from "./object-service";
import { createCategory, createTag, listCategories, listVocabulary } from "./vocabulary-service";
import { findUserBySub, rolesForUser } from "./user-service";
import { localDateKey } from "./usage-review-schedule";

/**
 * 批量导入服务（ADR-032）：建作业、逐份上传、去重、阶段推进、取消与重试。
 *
 * 设计要点：
 * - 一个文件 = 一个条目 = 一个外库作品草稿（type=work / library=external /
 *   status=draft / origin=imported / source=imported）；原文件作 attachment，
 *   解析后拼出的 Markdown 作 primary；纯文本文件直接作 primary。
 * - worker 只靠数据库状态推进（`stage`），进程重启自动续跑；每轮只推进 1 条。
 * - 单进程内由 `import-worker-runtime` 串行调用；多进程部署会各自认领，
 *   本条链路的 CAS 只覆盖「同一阶段重复执行不会重复计费」的常见情形，
 *   严格多实例互斥需要分布式锁（当前部署形态不需要）。
 * - 模型不可用不让整单失败：草稿标「待人工确认」，其余条目照常推进。
 */

/** 解析阶段的等待上限：超过它仍未出结果就判失败，避免条目永远挂在 parsing。 */
const PARSE_TIMEOUT_MS = 30 * 60 * 1_000;
/** 重试退避基准：第 1 次 30 秒、第 2 次 60 秒。 */
const DEFAULT_RETRY_BASE_MS = 30_000;
const MAX_JOB_NAME = 100;
const LIST_LIMIT = 50;

export interface ImportServiceDeps extends AssetServiceDeps {
  /** 注入 RAGFlow 网关（上传 + 取分块）；缺省按环境变量构造。 */
  client?: ContentGateway & ChunkGateway;
  /** 退避基准，测试可调小。 */
  retryBaseMs?: number;
  /** 固定当前时间。 */
  now?: () => string;
}

function nowOf(deps: ImportServiceDeps): string {
  return deps.now?.() ?? new Date().toISOString();
}

/** 作业默认名用本机时间：用户看到的是自己时钟上的「几点几分」，不是 UTC。 */
function localStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function contentClient(deps: ImportServiceDeps): ContentGateway & ChunkGateway {
  return deps.client ?? createRagflowClientFromEnv(deps.env ?? process.env);
}

/* -------------------------------------------------------------------------- */
/* 视图                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 「本批提炼」进度：只统计最近一次入队真正放回队列的条目。
 *
 * 口径：`total` 本批入队条数（含已完成 / 失败 / 进行中），`done` / `failed`
 * 按条目当前终态，`remaining = total − done − failed`。额度用完停下时，
 * 没跑完的条目停在 `pending_extract`，仍留在 `remaining` 里，不自动归零。
 */
export interface ImportExtractBatchView {
  total: number;
  done: number;
  failed: number;
  remaining: number;
  startedAt: string;
}

export interface ImportJobView {
  id: string;
  name: string;
  status: ImportJobStatus;
  autoExtract: boolean;
  /** 指定大类（ADR-036）：非空时本作业的草稿固定落在该分类。 */
  categoryCode: string | null;
  total: number;
  done: number;
  failed: number;
  skipped: number;
  /** 停在「未提炼」的条目数（ADR-040）。 */
  pendingExtract: number;
  modelCalls: number;
  /** 本批提炼上限（设置项 batch_limit）；字段名沿用旧名，语义已改（ADR-040）。 */
  modelCallLimit: number;
  /** 本批已用的提炼调用数 = extract_calls − extract_budget_base。 */
  extractCallsUsed: number;
  /** 最近一次「提炼这批」的进度；从未入队过为 null（含 0 条可入队的情况）。 */
  extractBatch: ImportExtractBatchView | null;
  summary: ImportJobSummary;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ImportItemView {
  id: string;
  jobId: string;
  filename: string;
  sizeBytes: number;
  mime: string | null;
  contentHash: string | null;
  objectId: string | null;
  stage: ImportItemStage;
  attempts: number;
  error: string | null;
  aiCategory: string | null;
  aiTags: string[];
  aiConfidence: number | null;
  assetsCreated: number;
  createdAt: string;
  updatedAt: string;
}

type JobRow = typeof importJobs.$inferSelect;
type ItemRow = typeof importItems.$inferSelect;

function parseSummary(raw: string | null): StoredImportSummary {
  if (!raw) return { ...EMPTY_IMPORT_SUMMARY };

  try {
    const parsed = JSON.parse(raw) as Partial<StoredImportSummary>;

    return {
      newTags: Array.isArray(parsed.newTags) ? parsed.newTags.filter(isString) : [],
      newCategories: Array.isArray(parsed.newCategories)
        ? parsed.newCategories.filter(
            (entry): entry is { code: string; label: string } =>
              typeof entry === "object" &&
              entry !== null &&
              typeof entry.code === "string" &&
              typeof entry.label === "string",
          )
        : [],
      stopReason: typeof parsed.stopReason === "string" ? parsed.stopReason : null,
      stopCode: importStopCodes.includes(parsed.stopCode as ImportStopCode)
        ? (parsed.stopCode as ImportStopCode)
        : null,
    };
  } catch {
    return { ...EMPTY_IMPORT_SUMMARY };
  }
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function parseTags(raw: string | null): string[] {
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isString) : [];
  } catch {
    return [];
  }
}

function toJobView(
  db: AppDatabase,
  row: JobRow,
  batchLimit: number = readImportLimits(db).batchLimit,
): ImportJobView {
  const stored = parseSummary(row.summaryJson);
  const assetsCreated = db
    .select({ value: sql<number>`coalesce(sum(${importItems.assetsCreated}), 0)` })
    .from(importItems)
    .where(eq(importItems.jobId, row.id))
    .get()?.value ?? 0;

  return {
    id: row.id,
    name: row.name,
    status: row.status as ImportJobStatus,
    autoExtract: Boolean(row.autoExtract),
    categoryCode: row.categoryCode ?? null,
    total: row.total,
    done: row.done,
    failed: row.failed,
    skipped: row.skipped,
    pendingExtract: row.pendingExtract,
    modelCalls: row.modelCalls,
    modelCallLimit: batchLimit,
    extractCallsUsed: Math.max(0, row.extractCalls - row.extractBudgetBase),
    extractBatch: readExtractBatch(db, row),
    summary: {
      ...stored,
      modelCalls: row.modelCalls,
      assetsCreated: Number(assetsCreated) || 0,
    },
    error: row.error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 本批进度（见 `ImportExtractBatchView`）。
 *
 * 批次归属只看 `import_items.extract_batch_at`：入队时刻的精确标记，
 * 不受 `updated_at` 被重试 / 归位改写的影响；没有入队记录、或这一批
 * 一条都没入队（如并发抢占后为空）时返回 null，界面显示「未开始」。
 */
function readExtractBatch(db: AppDatabase, row: JobRow): ImportExtractBatchView | null {
  const startedAt = row.extractStartedAt;
  if (!startedAt) return null;

  const stages = db
    .select({ stage: importItems.stage })
    .from(importItems)
    .where(and(eq(importItems.jobId, row.id), eq(importItems.extractBatchAt, startedAt)))
    .all();

  if (stages.length === 0) return null;

  let done = 0;
  let failed = 0;

  for (const item of stages) {
    if (item.stage === "done") done += 1;
    else if (item.stage === "failed") failed += 1;
  }

  return {
    total: stages.length,
    done,
    failed,
    remaining: Math.max(0, stages.length - done - failed),
    startedAt,
  };
}

function toItemView(row: ItemRow): ImportItemView {
  return {
    id: row.id,
    jobId: row.jobId,
    filename: row.filename,
    sizeBytes: row.sizeBytes,
    mime: row.mime,
    contentHash: row.contentHash,
    objectId: row.objectId,
    stage: row.stage as ImportItemStage,
    attempts: row.attempts,
    error: row.error,
    aiCategory: row.aiCategory,
    aiTags: parseTags(row.aiTagsJson),
    aiConfidence: row.aiConfidence,
    assetsCreated: row.assetsCreated,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/* -------------------------------------------------------------------------- */
/* 作业                                                                        */
/* -------------------------------------------------------------------------- */

export function createImportJob(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
): ImportJobView {
  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};

  const rawName = record.name;
  if (rawName !== undefined && rawName !== null && typeof rawName !== "string") {
    throw new ValidationError("name 必须是字符串", { field: "name" });
  }

  const at = new Date().toISOString();
  const name =
    (typeof rawName === "string" ? rawName.trim() : "") || `批量导入 ${localStamp(new Date())}`;

  if (Array.from(name).length > MAX_JOB_NAME) {
    throw new ValidationError(`作业名不能超过 ${MAX_JOB_NAME} 个字`, {
      field: "name",
      max: MAX_JOB_NAME,
    });
  }

  const rawAuto = record.autoExtract;
  if (rawAuto !== undefined && rawAuto !== null && typeof rawAuto !== "boolean") {
    throw new ValidationError("autoExtract 必须是布尔值", { field: "autoExtract" });
  }

  const categoryCode = resolveJobCategory(db, actor, record.category);

  const id = ulid();

  db.transaction((tx) => {
    tx.insert(importJobs)
      .values({
        id,
        ownerSub: actor.sub,
        name,
        status: "queued",
        autoExtract: rawAuto !== false,
        categoryCode,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  });

  // 草稿固定挂「批量导入」：先建词条，第一条草稿创建时才有得挂。
  // 已存在时 createTag 按 normalized 复用，不会重复建。
  try {
    createTag(db, actor, { label: IMPORT_DEFAULT_TAG });
  } catch (error) {
    console.warn("[import] 建默认标签失败，草稿将不带该标签", error);
  }

  return toJobView(db, requireJobRow(db, actor.sub, id));
}

/**
 * 解析作业的「指定大类」（ADR-036）：接受分类标识或分类名，词表里没有就按领域校验新建。
 * 传空值表示不指定，沿用 ADR-032 的自动分类。
 */
function resolveJobCategory(
  db: AppDatabase,
  actor: ActorContext,
  raw: unknown,
): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ValidationError("category 必须是字符串", { field: "category" });
  }

  const value = raw.trim();
  if (!value) return null;

  const rows = listCategories(db);
  const normalized = normalizeCategory(value);
  const hit = rows.find((row) => row.code === value) ?? rows.find((row) => row.normalized === normalized);

  if (hit) {
    if (hit.state !== "active") {
      throw new ValidationError(`分类「${hit.label}」已停用，不能作为导入大类`, {
        field: "category",
      });
    }
    return hit.code;
  }

  const created = createCategory(db, actor, {
    label: value,
    reuseExisting: true,
    source: "inline",
  });
  return created.category.code;
}

function requireJobRow(db: AppDatabase, ownerSub: string, jobId: string): JobRow {  const row = db
    .select()
    .from(importJobs)
    .where(and(eq(importJobs.id, jobId), eq(importJobs.ownerSub, ownerSub)))
    .get();

  if (!row) {
    throw new NotFoundError("导入作业不存在", { jobId });
  }

  return row;
}

export function listImportJobs(db: AppDatabase, actor: ActorContext): ImportJobView[] {
  const { batchLimit } = readImportLimits(db);

  return db
    .select()
    .from(importJobs)
    .where(eq(importJobs.ownerSub, actor.sub))
    .orderBy(sql`${importJobs.createdAt} desc`)
    .limit(LIST_LIMIT)
    .all()
    .map((row) => toJobView(db, row, batchLimit));
}

export function getImportJob(
  db: AppDatabase,
  actor: ActorContext,
  jobId: string,
): { job: ImportJobView; items: ImportItemView[] } {
  const job = requireJobRow(db, actor.sub, jobId);
  const items = db
    .select()
    .from(importItems)
    .where(eq(importItems.jobId, job.id))
    .orderBy(asc(importItems.createdAt), asc(importItems.id))
    .all()
    .map(toItemView);

  return { job: toJobView(db, job), items };
}

export function cancelImportJob(
  db: AppDatabase,
  actor: ActorContext,
  jobId: string,
): ImportJobView {
  const job = requireJobRow(db, actor.sub, jobId);

  if (job.status === "cancelled") return toJobView(db, job);

  // partial 是收尾态（ADR-040）：没有可取消的推进，只能「提炼这批」。
  if (job.status === "done" || job.status === "partial" || job.status === "failed") {
    throw new ConflictError("作业已结束，不能取消", { jobId, status: job.status });
  }

  const at = new Date().toISOString();
  db.update(importJobs)
    .set({ status: "cancelled", updatedAt: at })
    .where(eq(importJobs.id, job.id))
    .run();

  // 取消不删除已建草稿与资产，只停止后续推进（ADR-032 第 10 条）。
  return toJobView(db, requireJobRow(db, actor.sub, jobId));
}

/* -------------------------------------------------------------------------- */
/* 上传                                                                        */
/* -------------------------------------------------------------------------- */

interface ParsedUpload {
  filename: string;
  mime: string | null;
  bytes: Uint8Array;
  contentHash: string;
}

function baseName(name: string): string {
  const segments = name.split(/[\\/]/);
  return (segments[segments.length - 1] ?? "").trim();
}

function truncateBytes(value: string, maxBytes: number): string {
  let result = value;
  while (result.length > 0 && Buffer.byteLength(result, "utf8") > maxBytes) {
    result = result.slice(0, -1);
  }
  return result;
}

/** 从 multipart 取 `file`：只认文件名、大小与内容，不执行任何内容。 */
async function readUploadForm(formData: FormData): Promise<ParsedUpload> {
  const file = formData.get("file");

  if (file === null || typeof file !== "object" || typeof (file as Blob).arrayBuffer !== "function") {
    throw new ValidationError("缺少文件字段 file", { field: "file" });
  }

  const filename = baseName((file as File).name ?? "");
  if (!filename) {
    throw new ValidationError("文件名不能为空", { field: "file" });
  }

  if (!isImportableFilename(filename)) {
    throw new ValidationError(`不支持的文件类型：${filename}`, {
      field: "file",
      allowed: IMPORT_EXTENSIONS,
    });
  }

  const declared = Number((file as Blob).size ?? 0);
  if (declared === 0) {
    throw new ValidationError("上传的文件不能为空", { field: "file" });
  }
  if (declared > MAX_CONTENT_BYTES) {
    throw new ValidationError(
      `文件不能超过 ${MAX_CONTENT_BYTES / (1024 * 1024)} MB`,
      { field: "file", maxBytes: MAX_CONTENT_BYTES },
    );
  }

  const bytes = new Uint8Array(await (file as Blob).arrayBuffer());

  if (bytes.byteLength === 0) {
    throw new ValidationError("上传的文件不能为空", { field: "file" });
  }
  if (bytes.byteLength > MAX_CONTENT_BYTES) {
    throw new ValidationError(
      `文件不能超过 ${MAX_CONTENT_BYTES / (1024 * 1024)} MB`,
      { field: "file", maxBytes: MAX_CONTENT_BYTES },
    );
  }

  return {
    filename,
    mime: (file as File).type || null,
    bytes,
    contentHash: createHash("sha256").update(bytes).digest("hex"),
  };
}

function buildUploadForm(
  role: "primary" | "attachment",
  filename: string,
  mime: string | null,
  bytes: Uint8Array,
): FormData {
  const form = new FormData();
  form.set("role", role);
  form.set("documentName", filename);
  const buffer = new Uint8Array(bytes);
  form.append("file", new Blob([buffer], mime ? { type: mime } : {}), filename);
  return form;
}

/** 草稿默认分类：未分类可用则用它，否则取第一个启用分类。 */
function draftCategoryCode(db: AppDatabase): string {
  const active = listCategories(db).filter((item) => item.state === "active");
  const fallback = active.find((item) => item.code === "uncategorized") ?? active[0];

  if (!fallback) {
    throw new ConflictError("还没有任何启用的分类，请先到词表里建一个分类再导入");
  }

  return fallback.code;
}

function createImportDraft(
  db: AppDatabase,
  actor: ActorContext,
  title: string,
  at: string,
): Promise<BusinessObject> {
  return new SqliteObjectRepository(db).create({
    type: "work",
    title,
    description: null,
    library: "external",
    source: "imported",
    origin: "imported",
    category: draftCategoryCode(db),
    tags: [IMPORT_DEFAULT_TAG],
    priority: "medium",
    ownerSub: actor.sub,
    now: at,
  });
}

/** 全库同 owner 的内容去重（ADR-032 第 9 条）。 */
function findDuplicateContent(
  db: AppDatabase,
  ownerSub: string,
  contentHash: string,
): { objectId: string; filename: string | null; title: string | null } | null {
  const hit = db
    .select({
      objectId: contentRefs.ownerId,
      filename: contentRefs.documentName,
      title: objects.title,
    })
    .from(contentRefs)
    .innerJoin(objects, eq(objects.id, contentRefs.ownerId))
    .where(
      and(
        eq(objects.ownerSub, ownerSub),
        eq(contentRefs.contentHash, contentHash),
        isNull(contentRefs.deletedAt),
        isNull(objects.deletedAt),
      ),
    )
    .limit(1)
    .get();

  return hit ? { objectId: hit.objectId, filename: hit.filename, title: hit.title } : null;
}

export interface UploadImportItemResult {
  item: ImportItemView;
  duplicate: boolean;
  duplicateOf: { objectId: string; filename: string | null; title: string | null } | null;
}

/**
 * 逐份上传一个文件（ADR-032 第 3、4、9 条）。
 *
 * 顺序：校验 → 去重 → 建草稿 → 上传 → 记条目。上传失败时软删草稿并留下
 * 一条 `failed` 条目，让使用者知道哪个文件没进来，而不是整个请求失败无痕。
 */
export async function uploadImportItem(
  db: AppDatabase,
  actor: ActorContext,
  jobId: string,
  formData: FormData,
  deps: ImportServiceDeps = {},
): Promise<UploadImportItemResult> {
  const job = requireJobRow(db, actor.sub, jobId);

  if (
    job.status === "cancelled" ||
    job.status === "failed" ||
    job.status === "done" ||
    job.status === "partial"
  ) {
    throw new ConflictError("作业已结束，不能再上传文件", { jobId, status: job.status });
  }

  const upload = await readUploadForm(formData);
  const at = nowOf(deps);

  const itemCount = db
    .select({ value: sql<number>`count(*)` })
    .from(importItems)
    .where(eq(importItems.jobId, job.id))
    .get()?.value;

  if (Number(itemCount ?? 0) >= IMPORT_MAX_FILES) {
    throw new ValidationError(`单次导入最多 ${IMPORT_MAX_FILES} 个文件`, {
      max: IMPORT_MAX_FILES,
    });
  }

  // 同一作业内重复：先于全库查重，避免同一批里出现两条同内容的失败记录。
  const sameJob = db
    .select()
    .from(importItems)
    .where(and(eq(importItems.jobId, job.id), eq(importItems.contentHash, upload.contentHash)))
    .get();

  if (sameJob) {
    const item = insertSkippedItem(db, job, upload, sameJob, at);
    return {
      item,
      duplicate: true,
      duplicateOf: {
        objectId: sameJob.objectId ?? "",
        filename: sameJob.filename,
        title: null,
      },
    };
  }

  const existing = findDuplicateContent(db, actor.sub, upload.contentHash);

  if (existing) {
    const item = insertSkippedItem(
      db,
      job,
      upload,
      { objectId: existing.objectId, filename: existing.filename },
      at,
    );

    return { item, duplicate: true, duplicateOf: existing };
  }

  const draft = await createImportDraft(
    db,
    actor,
    importTitleFromFilename(upload.filename),
    at,
  );

  const itemId = ulid();
  db.insert(importItems)
    .values({
      id: itemId,
      jobId: job.id,
      filename: upload.filename,
      sizeBytes: upload.bytes.byteLength,
      mime: upload.mime,
      contentHash: upload.contentHash,
      objectId: draft.id,
      stage: "uploaded",
      attempts: 0,
      assetsCreated: 0,
      createdAt: at,
      updatedAt: at,
    })
    .run();

  const role = isTextDocument(upload.filename) ? "primary" : "attachment";

  try {
    await uploadObjectContent(
      db,
      actor.sub,
      draft.id,
      buildUploadForm(role, upload.filename, upload.mime, upload.bytes),
      {
        ...(deps.client ? { client: contentClient(deps) } : {}),
        ...(deps.env ? { env: deps.env } : {}),
        now: at,
      },
    );
  } catch (error) {
    // 草稿没有内容就没有意义：软删掉，条目留作失败记录。
    try {
      await new SqliteObjectRepository(db).softDelete(draft.id, at, actor);
    } catch (deleteError) {
      console.warn("[import] 上传失败后清理草稿失败", draft.id, deleteError);
    }

    const message = `上传失败：${error instanceof Error ? error.message : String(error)}`;
    db.update(importItems)
      .set({ stage: "failed", objectId: null, attempts: 1, error: message, updatedAt: at })
      .where(eq(importItems.id, itemId))
      .run();

    refreshJob(db, job.id, at);

    const row = db.select().from(importItems).where(eq(importItems.id, itemId)).get();
    return { item: toItemView(row!), duplicate: false, duplicateOf: null };
  }

  refreshJob(db, job.id, at);

  const row = db.select().from(importItems).where(eq(importItems.id, itemId)).get();
  return { item: toItemView(row!), duplicate: false, duplicateOf: null };
}

function insertSkippedItem(
  db: AppDatabase,
  job: JobRow,
  upload: ParsedUpload,
  existing: { objectId: string | null; filename: string | null },
  at: string,
): ImportItemView {
  const message = existing.filename
    ? `重复文件，已存在同内容草稿（${existing.filename}）`
    : "重复文件，已存在同内容草稿";

  const id = ulid();

  db.transaction((tx) => {
    tx.insert(importItems)
      .values({
        id,
        jobId: job.id,
        filename: upload.filename,
        sizeBytes: upload.bytes.byteLength,
        mime: upload.mime,
        contentHash: upload.contentHash,
        objectId: existing.objectId,
        stage: "skipped",
        attempts: 0,
        error: message,
        assetsCreated: 0,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  });

  refreshJob(db, job.id, at);

  const row = db.select().from(importItems).where(eq(importItems.id, id)).get();
  return toItemView(row!);
}

/* -------------------------------------------------------------------------- */
/* 重试                                                                        */
/* -------------------------------------------------------------------------- */

export function retryImportItem(
  db: AppDatabase,
  actor: ActorContext,
  itemId: string,
): ImportItemView {
  const row = db
    .select({ item: importItems, job: importJobs })
    .from(importItems)
    .innerJoin(importJobs, eq(importJobs.id, importItems.jobId))
    .where(and(eq(importItems.id, itemId), eq(importJobs.ownerSub, actor.sub)))
    .get();

  if (!row) {
    throw new NotFoundError("导入条目不存在", { itemId });
  }

  const { item, job } = row;

  if (job.status === "cancelled") {
    throw new ConflictError("作业已取消，不能重试", { itemId, jobId: job.id });
  }

  if (item.stage === "done") {
    throw new ConflictError("该条已处理完成，无需重试", { itemId });
  }

  if (item.stage === "skipped") {
    throw new ConflictError("重复文件已跳过，无需重试", { itemId });
  }

  // 停在未提炼的条目只能被「提炼这批」或草稿自身的提炼入口放回队列（ADR-040 第 8 条）。
  if (item.stage === "pending_extract") {
    throw new ConflictError("该条停在未提炼，请用「提炼这批」或打开草稿单独提炼", { itemId });
  }

  if (isActiveImportStage(item.stage)) {
    throw new ConflictError("该条仍在处理中，请稍后再试", { itemId, stage: item.stage });
  }

  if (!item.objectId) {
    throw new ConflictError("该条没有可重试的内容，请重新上传这个文件", { itemId });
  }

  const at = new Date().toISOString();
  const resume = (item.resumeStage ?? "uploaded") as ImportItemStage;

  db.transaction((tx) => {
    tx.update(importItems)
      .set({
        stage: resume,
        resumeStage: null,
        attempts: 0,
        error: null,
        retryAt: null,
        updatedAt: at,
      })
      .where(eq(importItems.id, item.id))
      .run();

    tx.update(importJobs)
      .set({ status: "running", error: null, updatedAt: at })
      .where(eq(importJobs.id, job.id))
      .run();
  });

  refreshJob(db, job.id, at);

  const updated = db.select().from(importItems).where(eq(importItems.id, item.id)).get();
  return toItemView(updated!);
}

/* -------------------------------------------------------------------------- */
/* 提炼这批                                                                    */
/* -------------------------------------------------------------------------- */

export interface QueueExtractResult {
  job: ImportJobView;
  queued: number;
}

/**
 * 单作业「提炼这批」的三条拒绝文案。
 *
 * 一键提炼（ADR-041）要把同样是 409 的单个作业记进 `blocked`，两处必须逐字一致，
 * 否则界面同一件事出现两种说法；提成常量让改动只有一处。
 */
const EXTRACT_CANCELLED_REASON = "作业已取消，不能提炼";
const EXTRACT_RUNNING_REASON = "作业正在推进，不能重复提炼";
const EXTRACT_NOTHING_REASON = "作业没有待提炼的草稿";

/**
 * 「提炼这批」（ADR-040 第 6 条）：只入队，不跑长任务。
 *
 * 一个事务里先读后 CAS：只有一次请求能把作业从 `partial` / `failed` 推到 `running`，
 * 同时重置批次基线与批次窗口；条目只放回 `ready`，执行仍由同一个 worker 推进。
 * 效果幂等——第二次请求已落在 `running`，会拿到 409；响应本身不幂等。
 */
export function queueExtractBatch(
  db: AppDatabase,
  actor: ActorContext,
  jobId: string,
): QueueExtractResult {
  const job = requireJobRow(db, actor.sub, jobId);
  const status = job.status as ImportJobStatus;

  if (status === "cancelled") {
    throw new ConflictError(EXTRACT_CANCELLED_REASON, { jobId, status });
  }
  if (status === "queued" || status === "running") {
    throw new ConflictError(EXTRACT_RUNNING_REASON, { jobId, status });
  }
  // 没有未提炼条目：不改状态，按「已入队 0 条」返回。
  if (status === "done") {
    return { job: toJobView(db, job), queued: 0 };
  }

  const at = new Date().toISOString();
  let queued = 0;

  // 「有没有可入队条目」与下面那条 update 必须同一口径，范围写一次共用。
  const claimableScope = and(
    eq(importItems.jobId, jobId),
    inArray(importItems.stage, ["pending_extract", "ready"]),
    claimableCondition(at),
  );

  db.transaction((tx) => {
    // 先确认有可入队条目再 CAS：否则作业被推成 running 却没有批次，留下「进行中却一条都没有」的幽灵作业。
    const claimable = tx
      .select({ id: importItems.id })
      .from(importItems)
      .where(claimableScope)
      .limit(1)
      .all();
    if (claimable.length === 0) {
      const current = tx
        .select({ status: importJobs.status })
        .from(importJobs)
        .where(and(eq(importJobs.id, jobId), eq(importJobs.ownerSub, actor.sub)))
        .get();
      // 状态本可入队、只是没条目：整单一个字段都不改；不可入队的状态仍交给 CAS 拒绝。
      if (current?.status === "partial" || current?.status === "failed") return;
    }

    const cas = tx
      .update(importJobs)
      .set({
        status: "running",
        // 显式点提炼 = 现在就要提炼（ADR-047）：导入时关掉的「自动提炼」不再把这一步反锁。
        // 作业此时已是收尾态、不能再上传，打开后不会有新的自动提炼副作用。
        autoExtract: true,
        extractBudgetBase: sql`${importJobs.extractCalls}`,
        extractStartedAt: at,
        error: null,
        updatedAt: at,
      })
      .where(
        and(
          eq(importJobs.id, jobId),
          eq(importJobs.ownerSub, actor.sub),
          inArray(importJobs.status, ["partial", "failed"]),
        ),
      )
      .run();

    if (cas.changes === 0) {
      throw new ConflictError("作业没有待提炼的草稿，或状态已变化，请刷新后重试", { jobId });
    }

    queued = tx
      .update(importItems)
      .set({
        stage: "ready",
        attempts: 0,
        resumeStage: null,
        error: null,
        retryAt: null,
        // 批次标记与 extract_started_at 同一时刻：本批进度只认它（见 readExtractBatch）。
        extractBatchAt: at,
        updatedAt: at,
      })
      .where(claimableScope)
      .run().changes;

    // 上一批的停止原因显式置 null：这里不是「没传就不改」。
    const summary = parseSummary(job.summaryJson);
    tx.update(importJobs)
      .set({
        summaryJson: JSON.stringify({ ...summary, stopReason: null, stopCode: null }),
        updatedAt: at,
      })
      .where(eq(importJobs.id, jobId))
      .run();
  });

  // 没条目就没入队：作业保持原样，直接回原视图（不刷计数、不写任何字段）。
  if (queued === 0) {
    console.info(`[import] batch skip job=${jobId} no-claimable-items`);
    return { job: toJobView(db, job), queued: 0 };
  }

  const fresh = refreshJob(db, jobId, at);
  console.info(`[import] batch start job=${jobId} queued=${queued} base=${fresh.extractBudgetBase}`);

  return { job: toJobView(db, fresh), queued };
}

/* -------------------------------------------------------------------------- */
/* 一键提炼全部（ADR-041）                                                     */
/* -------------------------------------------------------------------------- */

/** 一次全局入队最多处理多少个作业：显式 `jobIds` 的硬上限，界面也按它分页。 */
export const BULK_EXTRACT_MAX_JOBS = 100;

export interface BulkExtractJobResult {
  id: string;
  /** 本作业这次放回队列的条数。 */
  queued: number;
}

export interface BulkExtractBlocked {
  id: string;
  /** 与单作业接口同一套说法；界面逐条展示。 */
  reason: string;
}

export interface BulkExtractResult {
  /** 所有作业合计入队条数。 */
  queued: number;
  /** 真正入队了的作业（`queued > 0`）。 */
  jobs: BulkExtractJobResult[];
  /** 拒绝入队的作业与原因；单个作业失败不影响其余作业。 */
  blocked: BulkExtractBlocked[];
  /** 显式传了、但这次没有可入队条目的作业数。 */
  skipped: number;
}

/**
 * 校验 `POST /api/import/extract` 的 `jobIds`（ADR-041）。
 *
 * 省略 / `null` → `undefined`，表示「本人全部有未提炼的作业」；显式空数组表示
 * 「一个都不选」，按空结果返回。元素必须是字符串，去空、去重后不超过
 * `BULK_EXTRACT_MAX_JOBS`，否则 400（形状校验放在服务层，路由只管取 body）。
 */
export function parseBulkExtractJobIds(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;

  if (!Array.isArray(raw)) {
    throw new ValidationError("jobIds 必须是字符串数组", { field: "jobIds" });
  }

  const ids: string[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (typeof item !== "string") {
      throw new ValidationError("jobIds 必须是字符串数组", { field: "jobIds" });
    }

    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }

  if (ids.length > BULK_EXTRACT_MAX_JOBS) {
    throw new ValidationError(`一次最多提炼 ${BULK_EXTRACT_MAX_JOBS} 个作业`, {
      field: "jobIds",
      max: BULK_EXTRACT_MAX_JOBS,
    });
  }

  return ids;
}

/**
 * 一键提炼全部（ADR-041）：把本人多个作业的未提炼草稿一次入队。
 *
 * 与单作业接口的语义差异：**单个作业失败不阻断其余作业**。每单单独判定、
 * 单独 try/catch，409 / 404 记进 `blocked` 并在界面逐条说明；任何一单异常
 * 都不能让整次请求失败（ADR-041 后果段）。真正入队仍复用 `queueExtractBatch`，
 * 本函数不重写任何入队逻辑。
 *
 * 判定顺序（逐单）：
 * 1. 读作业（只查本人）：不存在 / 跨账号 → `blocked`「不存在或无权访问」；
 * 2. `cancelled` → `blocked`「作业已取消，不能提炼」；
 * 3. `queued` / `running` → `blocked`「作业正在推进，不能重复提炼」；
 * 4. `done` → `skipped`（没有未提炼，也不动状态）；
 * 5. 其余状态交给 `queueExtractBatch`：状态已变化（并发抢占等）→ `blocked`「作业没有待提炼的草稿」；
 *    本可入队却一条可入队条目都没有 → `skipped`，作业一个字段都不动。
 */
export function queueExtractAll(
  db: AppDatabase,
  actor: ActorContext,
  jobIds?: readonly string[],
): BulkExtractResult {
  const candidates =
    jobIds === undefined
      ? selectJobsWithPendingExtract(db, actor.sub)
      : [...new Set(jobIds.map((id) => id.trim()).filter(Boolean))];

  const result: BulkExtractResult = { queued: 0, jobs: [], blocked: [], skipped: 0 };

  for (const id of candidates) {
    try {
      const job = requireJobRow(db, actor.sub, id);
      const status = job.status as ImportJobStatus;

      if (status === "cancelled") {
        result.blocked.push({ id, reason: EXTRACT_CANCELLED_REASON });
        continue;
      }
      if (status === "queued" || status === "running") {
        result.blocked.push({ id, reason: EXTRACT_RUNNING_REASON });
        continue;
      }
      if (status === "done") {
        result.skipped += 1;
        continue;
      }

      const batch = queueExtractBatch(db, actor, id);
      if (batch.queued === 0) {
        result.skipped += 1;
        continue;
      }

      result.queued += batch.queued;
      result.jobs.push({ id, queued: batch.queued });
    } catch (error) {
      result.blocked.push({ id, reason: bulkBlockedReason(error) });
    }
  }

  console.info(
    `[import] bulk extract jobs=${candidates.length} queued=${result.queued} blocked=${result.blocked.length}`,
  );

  return result;
}

/** 单作业异常的对外说法：404 按不存在处理，409 用与单作业接口一致的中文文案。 */
function bulkBlockedReason(error: unknown): string {
  if (error instanceof NotFoundError) return "不存在或无权访问";
  if (error instanceof ConflictError) return EXTRACT_NOTHING_REASON;

  console.error("[import] bulk extract job failed", error);
  return "入队失败，请稍后重试";
}

/** 缺省目标：本人全部「有未提炼」且可再触发的作业，按建作业时间正序。 */
function selectJobsWithPendingExtract(db: AppDatabase, ownerSub: string): string[] {
  return db
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.ownerSub, ownerSub),
        inArray(importJobs.status, ["partial", "failed"]),
        gt(importJobs.pendingExtract, 0),
      ),
    )
    .orderBy(asc(importJobs.createdAt))
    .all()
    .map((row) => row.id);
}

/* -------------------------------------------------------------------------- */
/* 作业计数                                                                    */
/* -------------------------------------------------------------------------- */

interface JobCounts {
  total: number;
  done: number;
  failed: number;
  skipped: number;
  /** 停在「未提炼」的条目数（ADR-040）。 */
  pendingExtract: number;
  active: number;
  /** 本批窗口内、从尾部往前连续失败的条数（跳过与未提炼不打断计数）。 */
  trailingFailed: number;
}

/** 批次窗口起点：本批从 extract_started_at 起算，没触发过则从建作业起算（ADR-040 第 7 条）。 */
function extractWindowStart(job: JobRow): string {
  return job.extractStartedAt ?? job.createdAt;
}

function countItems(db: AppDatabase, job: JobRow): JobCounts {
  const rows = db
    .select({ stage: importItems.stage, updatedAt: importItems.updatedAt })
    .from(importItems)
    .where(eq(importItems.jobId, job.id))
    .orderBy(asc(importItems.createdAt), asc(importItems.id))
    .all();

  const counts: JobCounts = {
    total: rows.length,
    done: 0,
    failed: 0,
    skipped: 0,
    pendingExtract: 0,
    active: 0,
    trailingFailed: 0,
  };

  for (const row of rows) {
    if (row.stage === "done") counts.done += 1;
    else if (row.stage === "pending_extract") counts.pendingExtract += 1;
    else if (row.stage === "failed") counts.failed += 1;
    else if (row.stage === "skipped") counts.skipped += 1;
    else if (isActiveImportStage(row.stage)) counts.active += 1;
  }

  // 只数本批窗口内的失败：否则尾部有历史失败的作业一触发新批次就被判死（ADR-040 第 7 条）。
  const windowStart = extractWindowStart(job);

  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const { stage, updatedAt } = rows[index];
    if (stage === "skipped" || stage === "pending_extract") continue;
    if (stage === "failed" && updatedAt >= windowStart) {
      counts.trailingFailed += 1;
      continue;
    }
    break;
  }

  return counts;
}

/** 归位后写在条目上的说明：作业停了，草稿仍在，可再触发「提炼这批」。 */
const PARKED_NOTE = "作业已停止推进，草稿停在未提炼";

/** 可归位条件：没被别的推进者租约住（ADR-040 第 3 条）。 */
function claimableCondition(at: string) {
  return or(isNull(importItems.claimedAt), lte(importItems.claimedAt, at));
}

/**
 * 把本作业可归位的 `ready` 条目一并搬回 `pending_extract`。
 *
 * ADR-040 第 3 条给「每轮只推进一条」开的窄例外：只写状态、不调模型、不跨作业；
 * 被租约中的条目跳过，留给持有者正常推进。
 */
function parkReadyItems(
  db: AppDatabase,
  jobId: string,
  exceptItemId: string | null,
  note: string,
  at: string,
): number {
  const scope = [eq(importItems.jobId, jobId), eq(importItems.stage, "ready"), claimableCondition(at)];
  if (exceptItemId) scope.push(ne(importItems.id, exceptItemId));

  const result = db
    .update(importItems)
    .set({ stage: "pending_extract", error: note, updatedAt: at })
    .where(and(...scope))
    .run();

  return result.changes;
}

/**
 * 数一下「这次停机后本作业还剩几篇未提炼」：已在未提炼的 + 这次会归位的 + 当前这条。
 * 停止原因里的「还有 N 篇」用这个口径，避免只报这一次归位的条数。
 */
function countExtractBacklog(
  db: AppDatabase,
  jobId: string,
  exceptItemId: string | null,
  at: string,
): number {
  const scope = [
    eq(importItems.jobId, jobId),
    or(
      eq(importItems.stage, "pending_extract"),
      and(eq(importItems.stage, "ready"), claimableCondition(at)),
    ),
  ];
  if (exceptItemId) scope.push(ne(importItems.id, exceptItemId));

  return Number(
    db
      .select({ value: sql<number>`count(*)` })
      .from(importItems)
      .where(and(...scope))
      .get()?.value ?? 0,
  );
}

/**
 * 按条目重算作业计数与状态。
 *
 * 计数是派生值，一律重算而不是自增，避免崩溃或重试后漂移；
 * 已取消 / 已失败的作业只更新计数，不改状态。
 */
function refreshJob(db: AppDatabase, jobId: string, at: string): JobRow {
  const job = db.select().from(importJobs).where(eq(importJobs.id, jobId)).get();

  if (!job) {
    throw new NotFoundError("导入作业不存在", { jobId });
  }

  const counts = countItems(db, job);

  let status = job.status as ImportJobStatus;
  let error = job.error;

  if (status !== "cancelled" && status !== "failed" && status !== "paused") {
    if (counts.active > 0) {
      status = "running";
    } else if (counts.total === 0) {
      status = "queued";
    } else if (counts.pendingExtract > 0) {
      status = "partial";
    } else {
      status = "done";
    }
  }

  if (
    counts.trailingFailed >= IMPORT_MAX_CONSECUTIVE_FAILURES &&
    (status === "running" || status === "done" || status === "partial")
  ) {
    status = "failed";
    error = `连续 ${IMPORT_MAX_CONSECUTIVE_FAILURES} 条处理失败，已停止本作业；已建好的草稿与资产保留`;
    // 不留「active 但永不推进」的条目，否则作业永远无法收尾（ADR-040 第 7 条）。
    counts.pendingExtract += parkReadyItems(db, jobId, null, PARKED_NOTE, at);
  }

  db.update(importJobs)
    .set({
      total: counts.total,
      done: counts.done,
      failed: counts.failed,
      skipped: counts.skipped,
      pendingExtract: counts.pendingExtract,
      status,
      error,
      updatedAt: at,
    })
    .where(eq(importJobs.id, jobId))
    .run();

  const updated = db.select().from(importJobs).where(eq(importJobs.id, jobId)).get();

  if (!updated) {
    throw new NotFoundError("导入作业不存在", { jobId });
  }

  return updated;
}

function appendSummary(
  db: AppDatabase,
  jobId: string,
  patch: Partial<StoredImportSummary>,
  at: string,
): StoredImportSummary {
  const job = db.select().from(importJobs).where(eq(importJobs.id, jobId)).get();

  if (!job) throw new NotFoundError("导入作业不存在", { jobId });

  const current = parseSummary(job.summaryJson);
  const categories = new Map(current.newCategories.map((entry) => [entry.code, entry]));

  for (const entry of patch.newCategories ?? []) {
    categories.set(entry.code, entry);
  }

  const next: StoredImportSummary = {
    newTags: [...new Set([...current.newTags, ...(patch.newTags ?? [])])],
    newCategories: [...categories.values()],
    stopReason: patch.stopReason ?? current.stopReason,
    stopCode: patch.stopCode ?? current.stopCode,
  };

  db.update(importJobs)
    .set({ summaryJson: JSON.stringify(next), updatedAt: at })
    .where(eq(importJobs.id, jobId))
    .run();

  return next;
}

function bumpModelCalls(db: AppDatabase, jobId: string, count: number, at: string): number {
  if (count <= 0) {
    const row = db.select({ value: importJobs.modelCalls }).from(importJobs).where(eq(importJobs.id, jobId)).get();
    return row?.value ?? 0;
  }

  db.update(importJobs)
    .set({ modelCalls: sql`${importJobs.modelCalls} + ${count}`, updatedAt: at })
    .where(eq(importJobs.id, jobId))
    .run();

  const row = db.select({ value: importJobs.modelCalls }).from(importJobs).where(eq(importJobs.id, jobId)).get();
  return row?.value ?? 0;
}

/**
 * 提炼专用计数（ADR-040 第 4、5 条）：作业累计 + 本批用量 + 当日用量一起加。
 *
 * 分类走 `bumpModelCalls`，**不计入提炼预算**；只有这里的三处计数才算「用掉额度」。
 */
function bumpExtractCalls(
  db: AppDatabase,
  jobId: string,
  count: number,
  at: string,
  actorSub: string,
): void {
  if (count <= 0) return;

  db.update(importJobs)
    .set({
      modelCalls: sql`${importJobs.modelCalls} + ${count}`,
      extractCalls: sql`${importJobs.extractCalls} + ${count}`,
      updatedAt: at,
    })
    .where(eq(importJobs.id, jobId))
    .run();

  bumpDailyUsed(db, localDateKey(new Date(at)), count, at, actorSub);
}

/* -------------------------------------------------------------------------- */
/* worker：每轮推进 1 条                                                        */
/* -------------------------------------------------------------------------- */

/** 认领租约：单条阶段的正常耗时远短于它；推进者崩了也会在到期后自动放回。 */
const CLAIM_LEASE_MS = 10 * 60 * 1_000;
const DEFAULT_CLAIMER_ID = `import-${process.pid}`;

/** 并行推进时的认领参数（ADR-036）；缺省按进程号认领、租约 10 分钟。 */
export interface AdvanceOptions {
  workerId?: string;
  claimMs?: number;
}

export interface AdvanceResult {
  advanced: boolean;
  itemId: string | null;
  jobId: string | null;
  stage: ImportItemStage | null;
  message: string | null;
}

/** 从归属用户构造 actor：worker 没有会话，用该用户自己的权限推进（ADR-032 第 11 条）。 */
export function actorForOwner(db: AppDatabase, sub: string): ActorContext {
  const user = findUserBySub(db, sub);

  if (!user) {
    return { sub, userId: null, permissions: [...ROLE_PERMISSIONS.owner] };
  }

  return {
    sub,
    userId: user.id,
    permissions: permissionsForRoles(rolesForUser(db, user.id)),
  };
}

function itemRefs(db: AppDatabase, objectId: string) {
  return new SqliteContentStore(db).listByOwner("work", objectId);
}

function parseFailureMessage(ref: { parseError: string | null }): string {
  const detail = ref.parseError?.trim();
  return detail ? `解析失败：${detail}` : "解析失败：解析器没有给出原因";
}

/**
 * 认领并推进一个可推进的条目。
 *
 * 每轮只处理一条、只前进一个阶段：单条模型调用失败不会拖住整批。
 * 认领（ADR-036）是一次性 CAS：拿到租约的推进者才跑该阶段，租约到期自动放回，
 * 因此多个进程 / 多个推进者可以并行，不会同一条重复跑两次模型。
 */
export async function advanceImportOnce(
  db: AppDatabase,
  deps: ImportServiceDeps = {},
  options: AdvanceOptions = {},
): Promise<AdvanceResult> {
  const now = nowOf(deps);
  const workerId = options.workerId ?? DEFAULT_CLAIMER_ID;
  const leaseUntil = new Date(
    Date.parse(now) + (options.claimMs ?? CLAIM_LEASE_MS),
  ).toISOString();

  const candidate = db
    .select({ item: importItems, ownerSub: importJobs.ownerSub })
    .from(importItems)
    .innerJoin(importJobs, eq(importJobs.id, importItems.jobId))
    .where(
      and(
        inArray(importJobs.status, [...runnableImportJobStatuses]),
        inArray(importItems.stage, [...activeImportItemStages]),
        or(isNull(importItems.retryAt), lte(importItems.retryAt, now)),
        or(isNull(importItems.claimedAt), lte(importItems.claimedAt, now)),
      ),
    )
    .orderBy(asc(importItems.createdAt), asc(importItems.id))
    .limit(1)
    .get();

  if (!candidate) {
    return { advanced: false, itemId: null, jobId: null, stage: null, message: null };
  }

  const { item } = candidate;

  // 一次性 CAS 认领：两个推进者同时看到同一条时，只有先到的那次 update 命中。
  const claim = db
    .update(importItems)
    .set({ claimedAt: leaseUntil, claimedBy: workerId })
    .where(
      and(
        eq(importItems.id, item.id),
        or(isNull(importItems.claimedAt), lte(importItems.claimedAt, now)),
      ),
    )
    .run();

  if (claim.changes === 0) {
    return { advanced: false, itemId: null, jobId: null, stage: null, message: null };
  }

  const actor = actorForOwner(db, candidate.ownerSub);

  try {
    const result = await runStage(db, actor, item, deps, now);

    return {
      advanced: true,
      itemId: item.id,
      jobId: item.jobId,
      stage: result.stage,
      message: result.message ?? null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stage = await failStage(db, item, message, deps, now);

    return { advanced: true, itemId: item.id, jobId: item.jobId, stage, message };
  } finally {
    releaseClaim(db, item.id, workerId);
  }
}

/** 释放自己持有的租约；被别人重新认领过就不动，避免抹掉别人的租约。 */
function releaseClaim(db: AppDatabase, itemId: string, workerId: string): void {
  db.update(importItems)
    .set({ claimedAt: null, claimedBy: null })
    .where(and(eq(importItems.id, itemId), eq(importItems.claimedBy, workerId)))
    .run();
}

interface StageResult {
  stage: ImportItemStage;
  message?: string;
}

async function runStage(
  db: AppDatabase,
  actor: ActorContext,
  item: ItemRow,
  deps: ImportServiceDeps,
  now: string,
): Promise<StageResult> {
  const stage = item.stage as ImportItemStage;

  switch (stage) {
    case "uploaded":
      return startParsing(db, actor, item, deps, now);
    case "parsing":
      return await waitForAttachment(db, item, deps, now);
    case "converting":
      return await convert(db, actor, item, deps, now);
    case "classifying":
      return await classify(db, actor, item, deps, now);
    case "ready":
      return await beginExtract(db, item, deps, now);
    case "extracting":
      return await extract(db, actor, item, deps, now);
    default:
      return { stage };
  }
}

function setItem(
  db: AppDatabase,
  itemId: string,
  patch: Partial<typeof importItems.$inferInsert>,
  now: string,
): void {
  db.update(importItems)
    .set({ ...patch, updatedAt: now })
    .where(eq(importItems.id, itemId))
    .run();
}

function startParsing(
  db: AppDatabase,
  _actor: ActorContext,
  item: ItemRow,
  _deps: ImportServiceDeps,
  now: string,
): StageResult {
  // 上传动作里已经触发解析，这里只是把阶段从 uploaded 推进到 parsing。
  setItem(db, item.id, { stage: "parsing", error: null }, now);
  return { stage: "parsing" };
}

async function waitForAttachment(
  db: AppDatabase,
  item: ItemRow,
  deps: ImportServiceDeps,
  now: string,
): Promise<StageResult> {
  if (!item.objectId) {
    throw new DomainError("NO_CONTENT", "条目没有关联草稿，请重新上传该文件");
  }

  const refs = await itemRefs(db, item.objectId);
  const target = refs.find((ref) => ref.role === "attachment") ?? refs.find((ref) => ref.role === "primary");

  if (!target) {
    throw new DomainError("NO_CONTENT", "找不到已上传的文件，请重新上传");
  }

  if (target.parseStatus === "succeeded") {
    setItem(db, item.id, { stage: "converting", error: null }, now);
    return { stage: "converting" };
  }

  if (target.parseStatus === "failed") {
    throw new DomainError("NO_CONTENT", parseFailureMessage(target));
  }

  const waitedMs = Date.parse(now) - Date.parse(item.updatedAt);
  if (Number.isFinite(waitedMs) && waitedMs > PARSE_TIMEOUT_MS) {
    throw new DomainError("NO_CONTENT", "解析超时：超过 30 分钟仍未完成，请重试");
  }

  void deps;
  return { stage: "parsing", message: "等待解析" };
}

async function convert(
  db: AppDatabase,
  actor: ActorContext,
  item: ItemRow,
  deps: ImportServiceDeps,
  now: string,
): Promise<StageResult> {
  if (!item.objectId) {
    throw new DomainError("NO_CONTENT", "条目没有关联草稿，请重新上传该文件");
  }

  const object = await getObject(db, actor.sub, item.objectId);
  const refs = await itemRefs(db, object.id);
  const primary = refs.find((ref) => ref.role === "primary");

  // 已有主内容（纯文本直接作主内容、或上一轮刚生成的 Markdown）：等它解析完。
  if (primary) {
    if (primary.parseStatus === "succeeded") {
      setItem(db, item.id, { stage: "classifying", error: null }, now);
      return { stage: "classifying" };
    }
    if (primary.parseStatus === "failed") {
      throw new DomainError("NO_CONTENT", parseFailureMessage(primary));
    }
    return { stage: "converting", message: "等待主内容解析" };
  }

  if (isTextDocument(item.filename)) {
    throw new DomainError("NO_CONTENT", "纯文本文件缺少主内容，请重新上传");
  }

  const attachment = refs.find((ref) => ref.role === "attachment");
  if (!attachment) {
    throw new DomainError("NO_CONTENT", "找不到原始附件，请重新上传");
  }
  if (attachment.parseStatus !== "succeeded") {
    throw new DomainError("NO_CONTENT", "原始附件尚未解析完成，无法生成 Markdown");
  }

  const markdown = await readDocumentMarkdown(
    contentClient(deps),
    attachment.datasetId,
    attachment.documentId,
    object.title,
  );

  if (!markdown.trim()) {
    throw new DomainError("NO_CONTENT", "解析结果为空，无法生成 Markdown");
  }

  const filename = truncateBytes(`${sanitizeMarkdownName(object.title)}.md`, 180);

  await uploadObjectContent(
    db,
    actor.sub,
    object.id,
    buildUploadForm("primary", filename, "text/markdown", new TextEncoder().encode(markdown)),
    {
      ...(deps.client ? { client: contentClient(deps) } : {}),
      ...(deps.env ? { env: deps.env } : {}),
      now,
    },
  );

  return { stage: "converting", message: "已生成 Markdown，等待解析" };
}

function sanitizeMarkdownName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || "导入文档";
}

async function classify(
  db: AppDatabase,
  actor: ActorContext,
  item: ItemRow,
  deps: ImportServiceDeps,
  now: string,
): Promise<StageResult> {
  if (!item.objectId) {
    throw new DomainError("NO_CONTENT", "条目没有关联草稿，请重新上传该文件");
  }

  const object = await getObject(db, actor.sub, item.objectId);
  const refs = await itemRefs(db, object.id);
  const primary = refs.find((ref) => ref.role === "primary");

  if (!primary) {
    throw new DomainError("NO_CONTENT", "主内容尚未生成，无法分类");
  }
  if (primary.parseStatus === "failed") {
    throw new DomainError("NO_CONTENT", parseFailureMessage(primary));
  }
  if (primary.parseStatus !== "succeeded") {
    return { stage: "classifying", message: "等待主内容解析" };
  }

  const preview = await readChunkPreview(
    contentClient(deps),
    primary.datasetId,
    primary.documentId,
    IMPORT_PREVIEW_CHARS,
  );

  const categories = listCategories(db);
  const tagList = listVocabulary(db).tags;
  // 指定大类（ADR-036）：作业锁了分类时，清单只给这一个，AI 的产出留给标签。
  const job = db.select().from(importJobs).where(eq(importJobs.id, item.jobId)).get();
  const forcedCategory = job?.categoryCode
    ? categories.find((row) => row.code === job.categoryCode && row.state === "active") ?? null
    : null;

  const { classification, reason } = await classifyImportContent(
    db,
    {
      filename: item.filename,
      text: preview,
      categories: forcedCategory
        ? [forcedCategory.label]
        : categories.filter((row) => row.state === "active").map((row) => row.label),
      tags: tagList.map((row) => row.label),
      topicTags: forcedCategory !== null,
    },
    deps,
  );

  if (!classification) {
    setItem(
      db,
      item.id,
      { stage: "ready", error: reason ?? "待人工确认：模型不可用", updatedAt: now },
      now,
    );
    return { stage: "ready", message: reason ?? "待人工确认" };
  }

  bumpModelCalls(db, item.jobId, 1, now);

  const summary = parseSummary(job?.summaryJson ?? null);

  const categoryOptions: CategoryOption[] = categories.map((row) => ({
    code: row.code,
    label: row.label,
    normalized: row.normalized,
    state: row.state,
  }));
  const tagOptions: TagOption[] = tagList.map((row) => ({
    id: row.id,
    label: row.label,
    normalized: row.normalized,
  }));

  const plan = planImportVocabulary(
    classification,
    { categories: categoryOptions, tags: tagOptions },
    {
      ...vocabularyBudgetFrom(summary),
      ...(forcedCategory ? { maxNewTags: IMPORT_TOPIC_MAX_NEW_TAGS } : {}),
    },
  );

  // 指定大类时不再新建分类：大类由作业决定，模型只贡献标签。
  if (forcedCategory) plan.newCategoryLabel = null;

  let categoryCode = forcedCategory?.code ?? plan.categoryCode ?? object.category;
  const newTags: string[] = [];
  const newCategories: Array<{ code: string; label: string }> = [];

  if (plan.newCategoryLabel) {
    try {
      const result = createCategory(db, actor, {
        label: plan.newCategoryLabel,
        reuseExisting: true,
        source: "inline",
      });
      categoryCode = result.category.code;
      if (result.created) {
        newCategories.push({ code: result.category.code, label: result.category.label });
      }
    } catch (error) {
      // 词表上限 / 停用同名等是「这条没建成」，不是整条导入失败。
      plan.notes.push(
        `分类「${plan.newCategoryLabel}」未新建：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  for (const label of plan.newTagLabels) {
    try {
      const tag = createTag(db, actor, { label });
      newTags.push(tag.label);
    } catch (error) {
      plan.notes.push(
        `标签「${label}」未新建：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (newTags.length > 0 || newCategories.length > 0) {
    appendSummary(db, item.jobId, { newTags, newCategories }, now);
  }

  const mergedTags = mergeTags(object.tags, [
    ...plan.existingTagLabels,
    ...plan.newTagLabels,
    ...newTags,
  ]);

  const title = plan.title ?? object.title;
  const description =
    object.description ?? (classification.summary ? classification.summary : null);

  const changed =
    title !== object.title ||
    categoryCode !== object.category ||
    description !== object.description ||
    mergedTags.join("\u0000") !== object.tags.join("\u0000");

  if (changed) {
    await updateObject(db, actor, object.id, {
      title,
      category: categoryCode,
      tags: mergedTags,
      description,
      expectedRevision: object.revision,
    });
  }

  const notes = [...plan.notes];
  if (plan.needsManualConfirm && notes.length === 0) {
    notes.push("待人工确认：模型置信度较低");
  }

  setItem(
    db,
    item.id,
    {
      stage: "ready",
      aiCategory: forcedCategory?.label ?? classification.category,
      aiTagsJson: JSON.stringify(classification.tags),
      aiConfidence: classification.confidence,
      error: notes.length > 0 ? notes.join("；") : null,
    },
    now,
  );

  return { stage: "ready", message: notes.length > 0 ? notes.join("；") : undefined };
}

/** 合并标签：保留原有在前，按 normalized 去重，受 MAX_TAGS_PER_OBJECT 约束。 */
function mergeTags(base: readonly string[], extra: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const label of [...base, ...extra]) {
    const normalized = normalizeTag(label);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(label);
  }

  return result.slice(0, MAX_TAGS_PER_OBJECT);
}

/** 四种停法的日志标签（ADR-040 可观测口径）。 */
type ExtractStopReason = "per_batch" | "daily" | "no_model" | "auto_off";

/**
 * 进入提炼前的闸门（ADR-040 第 3 条）。
 *
 * 三种停法（未开自动提炼 / 超预算 / 未绑模型）都落终态 `pending_extract`，
 * 并在同一次推进里把本作业其余可归位的 `ready` 一并归位——停法是作业级的，
 * 逐条空转只会每 5 秒写一次库、迟迟不收敛。
 */
async function beginExtract(
  db: AppDatabase,
  item: ItemRow,
  deps: ImportServiceDeps,
  now: string,
): Promise<StageResult> {
  const job = db.select().from(importJobs).where(eq(importJobs.id, item.jobId)).get();

  if (!job) throw new NotFoundError("导入作业不存在", { jobId: item.jobId });

  const limits = readImportLimits(db);
  const batchUsed = Math.max(0, job.extractCalls - job.extractBudgetBase);
  const today = localDateKey(new Date(now));
  const dailyUsed = readDailyUsed(db, today);

  const stop = (
    reason: ExtractStopReason,
    noteOf: (pending: number) => string,
    used: number,
    limit: number,
  ): StageResult => {
    // 归位条数先数后写：停止原因里要带「还有几篇未提炼」。
    const pending = countExtractBacklog(db, item.jobId, item.id, now) + 1;
    const note = noteOf(pending);

    setItem(db, item.id, { stage: "pending_extract", error: note }, now);
    parkReadyItems(db, item.jobId, item.id, note, now);
    appendSummary(db, item.jobId, { stopReason: note, stopCode: reason }, now);
    refreshJob(db, item.jobId, now);

    console.info(
      `[import] batch stop job=${item.jobId} reason=${reason} used=${used}/${limit} pending=${pending}`,
    );

    return { stage: "pending_extract", message: note };
  };

  if (!job.autoExtract) {
    return stop(
      "auto_off",
      (pending) => `未开启自动提炼：本作业 ${pending} 篇草稿已停在未提炼。`,
      batchUsed,
      limits.batchLimit,
    );
  }

  if (limits.batchLimit > 0 && batchUsed >= limits.batchLimit) {
    return stop(
      "per_batch",
      (pending) =>
        `达到本批提炼上限 ${limits.batchLimit} 次调用（已用 ${batchUsed}）：本作业还有 ${pending} 篇未提炼，可在「提炼预算」调高后重试。`,
      batchUsed,
      limits.batchLimit,
    );
  }

  if (limits.dailyLimit > 0 && dailyUsed >= limits.dailyLimit) {
    return stop(
      "daily",
      (pending) =>
        `今日提炼额度已用完（${dailyUsed} / ${limits.dailyLimit} 次）：本作业还有 ${pending} 篇未提炼，明天或调高「每日上限」后继续。`,
      dailyUsed,
      limits.dailyLimit,
    );
  }

  if (!createAssetAi(db, deps).configured) {
    return stop(
      "no_model",
      (pending) => `尚未绑定大模型：${pending} 篇草稿已停在未提炼；绑定后可点「提炼这批」。`,
      batchUsed,
      limits.batchLimit,
    );
  }

  setItem(db, item.id, { stage: "extracting", error: null }, now);
  return { stage: "extracting" };
}

async function extract(
  db: AppDatabase,
  actor: ActorContext,
  item: ItemRow,
  deps: ImportServiceDeps,
  now: string,
): Promise<StageResult> {
  if (!item.objectId) {
    throw new DomainError("NO_CONTENT", "条目没有关联草稿，无法提炼");
  }

  try {
    const assets = await extractAssetsFromWork(db, actor, item.objectId, deps);

    // 计数口径：1 次提炼 + 每条候选 1 次六维打分（打分失败也计入实际调用）。
    // 只有这几笔算「用掉提炼额度」，分类不算（ADR-040 第 4 条）。
    bumpExtractCalls(db, item.jobId, 1 + assets.length, now, actor.sub);

    setItem(
      db,
      item.id,
      { stage: "done", assetsCreated: assets.length, error: null },
      now,
    );

    refreshJob(db, item.jobId, now);
    return { stage: "done", message: `提炼出 ${assets.length} 条资产` };
  } catch (error) {
    if (error instanceof DomainError && error.code === "EXTRACT_DUPLICATE") {
      setItem(db, item.id, { stage: "done", error: "该草稿已提炼过，跳过" }, now);
      refreshJob(db, item.jobId, now);
      return { stage: "done", message: "该草稿已提炼过，跳过" };
    }

    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* 失败与退避                                                                  */
/* -------------------------------------------------------------------------- */

async function failStage(
  db: AppDatabase,
  item: ItemRow,
  message: string,
  deps: ImportServiceDeps,
  now: string,
): Promise<ImportItemStage> {
  const attempts = item.attempts + 1;
  const failedStage = item.stage as ImportItemStage;

  if (attempts > IMPORT_MAX_ATTEMPTS) {
    setItem(
      db,
      item.id,
      {
        stage: "failed",
        resumeStage: failedStage,
        attempts,
        error: message,
        retryAt: null,
      },
      now,
    );

    refreshJob(db, item.jobId, now);
    return "failed";
  }

  const base = deps.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
  const delay = base * 2 ** (attempts - 1);
  const retryAt = new Date(Date.parse(now) + delay).toISOString();

  setItem(
    db,
    item.id,
    {
      resumeStage: failedStage,
      attempts,
      error: `${message}（第 ${attempts} 次失败，稍后自动重试）`,
      retryAt,
    },
    now,
  );

  return failedStage;
}
