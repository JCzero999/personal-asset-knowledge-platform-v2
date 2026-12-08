import { and, desc, eq } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import type {
  VideoJobStatus,
  VideoPlatformId,
  VideoSourceKind,
} from "@/lib/video";
import {
  isVideoDraftStatus,
  isVideoJobStatus,
  isVideoPlatformId,
  isVideoRenderStatus,
  isVideoSourceKind,
  VIDEO_JOB_STATUS_LABEL,
} from "@/lib/video";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { videoJobs } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import { listApprovedDemandTopics } from "@/shared/contracts/demand-topics";
import { getGeneratedPack, listGeneratedPacks } from "@/shared/contracts/studio-pack";
import { listStructureTemplatesByIds } from "@/shared/contracts/structure-templates";
import { getRecordingMaterialsByIds } from "@/shared/contracts/structure-recordings";

import {
  generateVideoContent,
  type GenerateVideoOptions,
  type VideoGenerationOutcome,
  type VideoSourceContent,
} from "./generation";
import {
  latestVideoCollectRunsForJobs,
  latestVideoMetricsForJobs,
  type VideoMetricCollectRunView,
  type VideoMetricView,
} from "./metrics";
import {
  emptyQaPayload,
  emptyQaReview,
  type VideoJobView,
  type VideoQaCheck,
  type VideoQaPayload,
  type VideoQaReview,
  type VideoRenderReport,
  type VideoScriptPayload,
  type VideoSourceOption,
  type VideoSourceOptions,
  type VideoStoryboardPayload,
} from "./types";
import { buildQaReview } from "./qa";
import { assertVideoFilePath } from "./final-file";
import { isVideoRenderRunning } from "./render-state";

/**
 * 视频工位的存取与状态流转（ADR-099）。
 *
 * 只写 `video_jobs`：创建即生成一版脚本；重生成会覆盖脚本但不会删除行；
 * 导出只把状态推到 exported。本轮不发布、不碰草稿箱、不写剪映工程。
 * 来源只接受生成知识包或已通过的需求主题；未审核题目在这里直接拒绝。
 */

const LIST_LIMIT = 100;
const SOURCE_LIMIT = 100;
const MAX_TITLE_CHARS = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseScript(raw: string): VideoScriptPayload | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;
    if (!Array.isArray(parsed.segments) || parsed.segments.length === 0) return null;
    return parsed as unknown as VideoScriptPayload;
  } catch {
    return null;
  }
}

function parseStoryboard(raw: string): VideoStoryboardPayload | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;
    if (!Array.isArray(parsed.shots) || parsed.shots.length === 0) return null;
    return parsed as unknown as VideoStoryboardPayload;
  } catch {
    return null;
  }
}

function parseQaChecks(raw: unknown): VideoQaCheck[] {
  if (!Array.isArray(raw)) return [];
  const checks: VideoQaCheck[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === "string" ? item.id : "";
    const label = typeof item.label === "string" ? item.label : "";
    const detail = typeof item.detail === "string" ? item.detail : "";
    const status =
      item.status === "pass" || item.status === "warn" || item.status === "fail"
        ? item.status
        : null;
    if (!id || !label || !status) continue;
    checks.push({ id, label, status, detail });
  }
  return checks;
}

function parseQaReview(raw: unknown, platform: VideoPlatformId): VideoQaReview {
  if (!isRecord(raw)) return emptyQaReview(platform);
  const status =
    raw.status === "passed" || raw.status === "failed" || raw.status === "pending"
      ? raw.status
      : "pending";
  const override = isRecord(raw.override) && typeof raw.override.reason === "string"
    ? {
        reason: raw.override.reason,
        at: typeof raw.override.at === "string" ? raw.override.at : "",
      }
    : null;
  return {
    version: 1,
    status,
    platform: isVideoPlatformId(raw.platform) ? raw.platform : platform,
    checks: parseQaChecks(raw.checks),
    runAt: typeof raw.runAt === "string" ? raw.runAt : null,
    override,
  };
}

function parseQa(raw: string, platform: VideoPlatformId): VideoQaPayload {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return emptyQaPayload(platform);
    return {
      version: 1,
      status:
        parsed.status === "ok" || parsed.status === "failed" || parsed.status === "pending"
          ? parsed.status
          : "pending",
      reason: typeof parsed.reason === "string" ? parsed.reason : null,
      model: typeof parsed.model === "string" ? parsed.model : null,
      checks: Array.isArray(parsed.checks)
        ? parsed.checks.filter((item): item is string => typeof item === "string")
        : [],
      warnings: Array.isArray(parsed.warnings)
        ? parsed.warnings.filter((item): item is string => typeof item === "string")
        : [],
      structureTemplateIds: Array.isArray(parsed.structureTemplateIds)
        ? parsed.structureTemplateIds.filter((item): item is string => typeof item === "string")
        : [],
      generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : null,
      review: parseQaReview(parsed.review, platform),
    };
  } catch {
    return emptyQaPayload(platform);
  }
}

function parseRenderReport(raw: string): VideoRenderReport | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || parsed.version !== 1) return null;
    if (!isRecord(parsed.output) || !isRecord(parsed.sync)) return null;
    return parsed as unknown as VideoRenderReport;
  } catch {
    return null;
  }
}

function toView(
  row: typeof videoJobs.$inferSelect,
  latestMetric: VideoMetricView | null = null,
  lastCollect: VideoMetricCollectRunView | null = null,
  templateRefs: Map<string, { id: string; name: string; version: number; platform: string; kind: string }> = new Map(),
): VideoJobView {
  const platform = row.platform as VideoPlatformId;
  const script = parseScript(row.scriptJson);
  const structureTemplateIds = parseStringArray(row.structureTemplateIds);
  return {
    id: row.id,
    sourceKind: row.sourceKind as VideoSourceKind,
    sourceId: row.sourceId,
    platform,
    structureTemplateIds,
    structureTemplates: structureTemplateIds
      .map((id) => templateRefs.get(id))
      .filter((item): item is NonNullable<typeof item> => item !== undefined),
    title: row.title,
    status: row.status as VideoJobStatus,
    durationSec: script?.estimatedDurationSec ?? null,
    script,
    storyboard: parseStoryboard(row.storyboardJson),
    qa: parseQa(row.qaJson, platform),
    exportPath: row.exportPath,
    finalVideoPath: row.finalVideoPath ?? null,
    renderStatus: isVideoRenderStatus(row.renderStatus) ? row.renderStatus : "none",
    renderStartedAt: row.renderStartedAt ?? null,
    renderFinishedAt: row.renderFinishedAt ?? null,
    renderDurationSec: row.renderDurationSec ?? null,
    renderWidth: row.renderWidth ?? null,
    renderHeight: row.renderHeight ?? null,
    renderNote: row.renderNote ?? null,
    renderError: row.renderError ?? null,
    renderReport: parseRenderReport(row.renderReportJson),
    renderRecordingIds: parseStringArray(row.renderRecordingIds),
    draftStatus: isVideoDraftStatus(row.draftStatus) ? row.draftStatus : "none",
    draftUrl: row.draftUrl ?? null,
    draftUploadedAt: row.draftUploadedAt ?? null,
    draftNote: row.draftNote ?? null,
    publishedAt: row.publishedAt ?? null,
    publishedTitle: row.publishedTitle ?? null,
    externalUrl: row.externalUrl ?? null,
    latestMetric,
    lastCollect,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function templateRefsFor(
  db: AppDatabase,
  ownerSub: string,
  ids: string[],
): Map<string, { id: string; name: string; version: number; platform: string; kind: string }> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  try {
    const rows = listStructureTemplatesByIds(db, ownerSub, unique);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          name: row.name,
          version: row.version,
          platform: row.platform,
          kind: row.kind,
        },
      ]),
    );
  } catch {
    return new Map();
  }
}

export function listVideoJobs(
  db: AppDatabase,
  ownerSub: string,
  limit = 50,
): VideoJobView[] {
  const rows = db
    .select()
    .from(videoJobs)
    .where(eq(videoJobs.ownerSub, ownerSub))
    .orderBy(desc(videoJobs.updatedAt), desc(videoJobs.id))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all();
  const ids = rows.map((row) => row.id);
  const metrics = latestVideoMetricsForJobs(db, ownerSub, ids);
  const runs = latestVideoCollectRunsForJobs(db, ownerSub, ids);
  const refs = templateRefsFor(
    db,
    ownerSub,
    rows.flatMap((row) => parseStringArray(row.structureTemplateIds)),
  );
  return rows.map((row) =>
    toView(row, metrics.get(row.id) ?? null, runs.get(row.id) ?? null, refs),
  );
}

export function getVideoJob(
  db: AppDatabase,
  ownerSub: string,
  id: string,
): VideoJobView {
  const row = db
    .select()
    .from(videoJobs)
    .where(and(eq(videoJobs.id, id), eq(videoJobs.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这条视频工位记录");
  const metric = latestVideoMetricsForJobs(db, ownerSub, [id]).get(id) ?? null;
  const run = latestVideoCollectRunsForJobs(db, ownerSub, [id]).get(id) ?? null;
  const refs = templateRefsFor(db, ownerSub, parseStringArray(row.structureTemplateIds));
  return toView(row, metric, run, refs);
}

/**
 * 可生成的两类来源：生成知识包，和已经审核通过的需求主题。
 * 未审核的需求不会出现在这里；直接引用也会在 resolve 时被拒。
 */
export function listVideoSources(db: AppDatabase, ownerSub: string): VideoSourceOptions {
  const packs: VideoSourceOption[] = listGeneratedPacks(db, ownerSub, SOURCE_LIMIT).map(
    (pack) => ({
      id: pack.id,
      label: pack.title,
      detail: pack.topicText,
    }),
  );
  const demands: VideoSourceOption[] = listApprovedDemandTopics(db, 500)
    .slice(0, SOURCE_LIMIT)
    .map((topic) => ({
      id: topic.id,
      label: topic.topicText,
      detail: `已通过 · ${topic.channel} · ${topic.collectedAt.slice(0, 10)}`,
    }));
  return { packs, demands };
}

function resolveVideoSource(
  db: AppDatabase,
  ownerSub: string,
  sourceKind: VideoSourceKind,
  sourceId: string,
): VideoSourceContent {
  if (sourceKind === "pack") {
    const pack = getGeneratedPack(db, ownerSub, sourceId);
    return {
      kind: "pack",
      id: pack.id,
      title: pack.title,
      topicText: pack.topicText,
      bodyMarkdown: pack.bodyMarkdown || pack.summary,
    };
  }

  const topic = listApprovedDemandTopics(db, 500).find((item) => item.id === sourceId);
  if (!topic) {
    throw new ValidationError("这条需求主题不存在或还没审核通过，不能生成视频", {
      field: "sourceId",
    });
  }
  return {
    kind: "demand",
    id: topic.id,
    title: topic.topicText.slice(0, 60),
    topicText: topic.topicText,
    bodyMarkdown: "",
  };
}

function qaFromOutcome(
  outcome: VideoGenerationOutcome,
  generatedAt: string | null,
  platform: VideoPlatformId,
  now: Date,
): VideoQaPayload {
  if (outcome.status === "ok") {
    return {
      version: 1,
      status: "ok",
      reason: null,
      model: outcome.model,
      checks: outcome.checks,
      warnings: outcome.warnings,
      structureTemplateIds: outcome.structureTemplateIds,
      generatedAt,
      review: buildQaReview(outcome.script, outcome.storyboard, platform, now),
    };
  }
  return {
    version: 1,
    status: "failed",
    reason: outcome.reason,
    model: outcome.model,
    checks: [],
    warnings: [],
    structureTemplateIds: outcome.structureTemplateIds,
    generatedAt: null,
    review: emptyQaReview(platform),
  };
}

function statusAfterGeneration(qa: VideoQaPayload): VideoJobStatus {
  if (qa.status !== "ok") return "draft";
  return qa.review.status === "failed" ? "qa_failed" : "qa_passed";
}

async function generateForSource(
  db: AppDatabase,
  ownerSub: string,
  source: VideoSourceContent,
  platform: VideoPlatformId,
  options: GenerateVideoOptions,
): Promise<{ outcome: VideoGenerationOutcome; generatedAt: string }> {
  const generatedAt = (options.now ?? new Date()).toISOString();
  const outcome = await generateVideoContent(db, ownerSub, source, platform, options);
  return { outcome, generatedAt };
}

export interface CreateVideoJobInput {
  sourceKind: VideoSourceKind;
  sourceId: string;
  platform: VideoPlatformId;
  title: string;
}

function parseCreateInput(body: unknown, source: VideoSourceContent): CreateVideoJobInput {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  if (!isVideoSourceKind(body.sourceKind)) {
    throw new ValidationError("来源只能是生成知识包或需求主题", { field: "sourceKind" });
  }
  if (typeof body.sourceId !== "string" || !body.sourceId.trim()) {
    throw new ValidationError("缺少来源 id", { field: "sourceId" });
  }
  if (body.sourceId.length > 80) {
    throw new ValidationError("来源 id 太长", { field: "sourceId" });
  }
  if (!isVideoPlatformId(body.platform)) {
    throw new ValidationError("平台只能是抖音、视频号、小红书或 B站", { field: "platform" });
  }
  const rawTitle = typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "";
  const title = (rawTitle || source.title || source.topicText)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_CHARS);
  if (!title) throw new ValidationError("标题不能为空", { field: "title" });
  return {
    sourceKind: body.sourceKind,
    sourceId: body.sourceId.trim(),
    platform: body.platform,
    title,
  };
}

/**
 * 新建一条视频工位：先用来源标题落一行，再同步跑一次生成。
 * 生成失败也保留这一行，失败原因在 qa.reason 里；不会因为模型不可用而丢记录。
 */
export async function createVideoJob(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  options: GenerateVideoOptions = {},
): Promise<VideoJobView> {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  if (!isVideoSourceKind(body.sourceKind)) {
    throw new ValidationError("来源只能是生成知识包或需求主题", { field: "sourceKind" });
  }
  if (typeof body.sourceId !== "string" || !body.sourceId.trim()) {
    throw new ValidationError("缺少来源 id", { field: "sourceId" });
  }
  const source = resolveVideoSource(
    db,
    actor.sub,
    body.sourceKind,
    body.sourceId.trim(),
  );
  const input = parseCreateInput(body, source);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const { outcome, generatedAt } = await generateForSource(
    db,
    actor.sub,
    source,
    input.platform,
    { ...options, now },
  );
  const id = ulid();
  const qa = qaFromOutcome(
    outcome,
    outcome.status === "ok" ? generatedAt : null,
    input.platform,
    now,
  );
  const initialStatus = statusAfterGeneration(qa);

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(videoJobs)
      .values({
        id,
        ownerSub: actor.sub,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        platform: input.platform,
        structureTemplateIds: JSON.stringify(outcome.structureTemplateIds),
        title: input.title,
        status: initialStatus,
        scriptJson: outcome.status === "ok" ? JSON.stringify(outcome.script) : "{}",
        storyboardJson:
          outcome.status === "ok" ? JSON.stringify(outcome.storyboard) : "{}",
        qaJson: JSON.stringify(qa),
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "video.job.create",
      targetType: "video_job",
      targetId: id,
      detail: {
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        platform: input.platform,
        generated: outcome.status === "ok",
        structureTemplateIds: outcome.structureTemplateIds,
      },
      createdAt: nowIso,
    });
  });

  return getVideoJob(db, actor.sub, id);
}

/**
 * 重生成：只对 draft / reviewed 开放；exported 不动，避免素材包与脚本对不上。
 * reviewed 重生成会退回 draft，因为人看过的版本已经被替换。
 * 失败时保留上一版脚本，只把 qa 写成 failed 并留下原因。
 */
export async function regenerateVideoJob(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  options: GenerateVideoOptions = {},
): Promise<VideoJobView> {
  const current = getVideoJob(db, actor.sub, id);
  const now = options.now ?? new Date();
  if (isVideoRenderRunning(current, now)) {
    throw new DomainError(
      "CONFLICT",
      "这条视频正在合成中，先等合成结束（或超过 20 分钟）再重生成",
      { renderStartedAt: current.renderStartedAt },
    );
  }
  if (current.publishedAt) {
    throw new DomainError(
      "INVALID_TRANSITION",
      "已经登记发布的视频不能原地重生成，请新建一条",
      { from: current.status },
    );
  }
  if (current.status === "exported") {
    throw new DomainError("INVALID_TRANSITION", "已导出的视频不能原地重生成，请新建一条", {
      from: current.status,
    });
  }

  const source = resolveVideoSource(db, actor.sub, current.sourceKind, current.sourceId);
  const nowIso = now.toISOString();
  const { outcome, generatedAt } = await generateForSource(
    db,
    actor.sub,
    source,
    current.platform,
    { ...options, now },
  );
  const qa = qaFromOutcome(
    outcome,
    outcome.status === "ok" ? generatedAt : null,
    current.platform,
    now,
  );
  const nextStatus = statusAfterGeneration(qa);

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const patch: Partial<typeof videoJobs.$inferInsert> = {
      qaJson: JSON.stringify(qa),
      status: nextStatus,
      updatedAt: nowIso,
    };
    if (outcome.status === "ok") {
      patch.scriptJson = JSON.stringify(outcome.script);
      patch.storyboardJson = JSON.stringify(outcome.storyboard);
      patch.structureTemplateIds = JSON.stringify(outcome.structureTemplateIds);
    }
    database.update(videoJobs).set(patch).where(eq(videoJobs.id, id)).run();

    writeAudit(database, {
      actor,
      action: "video.job.regenerate",
      targetType: "video_job",
      targetId: id,
      detail: {
        generated: outcome.status === "ok",
        reason: outcome.status === "failed" ? outcome.reason : null,
        fromStatus: current.status,
      },
      createdAt: nowIso,
    });
  });

  return getVideoJob(db, actor.sub, id);
}

export interface ReviewVideoOptions {
  /** 质检失败时必填；写进 qa_json.review.override。 */
  overrideReason?: string;
  now?: Date;
}

/**
 * 人工标记已审。
 *
 * 必须已有脚本，并且质检通过；质检失败要人工覆盖时必须填理由，理由写进
 * `qa_json.review.override`，不覆盖检查结果本身。
 */
export function markVideoJobReviewed(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  input: Date | ReviewVideoOptions = new Date(),
): VideoJobView {
  const options: ReviewVideoOptions = input instanceof Date ? { now: input } : input;
  const now = options.now ?? new Date();
  const current = getVideoJob(db, actor.sub, id);
  if (current.status === "exported") {
    throw new DomainError("INVALID_TRANSITION", "已导出的视频已经过审，不需要再标已审", {
      from: current.status,
    });
  }
  if (current.status === "reviewed") return current;
  if (!current.script) {
    throw new DomainError("INVALID_TRANSITION", "还没有可审的脚本，先重生成成功再标记", {
      from: current.status,
    });
  }

  const review = current.qa.review;
  let nextReview = review;
  if (review.status === "pending") {
    throw new DomainError("INVALID_TRANSITION", "还没有跑质检，先点「运行质检」", {
      from: current.status,
    });
  }
  if (review.status === "failed") {
    const reason = options.overrideReason?.replace(/\s+/g, " ").trim() ?? "";
    if (!reason) {
      throw new ValidationError("质检未通过，必须填写覆盖理由才能标记已审", {
        field: "overrideReason",
        failedChecks: review.checks
          .filter((item) => item.status === "fail")
          .map((item) => item.label),
      });
    }
    const nowIso = now.toISOString();
    nextReview = {
      ...review,
      override: { reason: reason.slice(0, 500), at: nowIso },
    };
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(videoJobs)
      .set({
        status: "reviewed",
        qaJson: JSON.stringify({ ...current.qa, review: nextReview }),
        updatedAt: nowIso,
      })
      .where(eq(videoJobs.id, id))
      .run();

    writeAudit(database, {
      actor,
      action: "video.job.review",
      targetType: "video_job",
      targetId: id,
      detail: {
        from: current.status,
        to: "reviewed",
        override: nextReview.override?.reason ?? null,
      },
      createdAt: nowIso,
    });
  });

  return getVideoJob(db, actor.sub, id);
}

/** 对现有脚本重跑质检；已审 / 已导出的视频不再改质检结果。 */
export function runVideoQa(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): VideoJobView {
  const current = getVideoJob(db, actor.sub, id);
  if (current.status === "reviewed" || current.status === "exported") {
    throw new DomainError("INVALID_TRANSITION", "已审的视频不再质检；要改脚本请先重生成", {
      from: current.status,
    });
  }
  if (!current.script || !current.storyboard) {
    throw new DomainError("INVALID_TRANSITION", "没有完整的脚本与分镜，无法质检", {
      from: current.status,
    });
  }

  const review = buildQaReview(current.script, current.storyboard, current.platform, now);
  const status: VideoJobStatus = review.status === "failed" ? "qa_failed" : "qa_passed";
  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(videoJobs)
      .set({
        status,
        qaJson: JSON.stringify({ ...current.qa, review }),
        updatedAt: nowIso,
      })
      .where(eq(videoJobs.id, id))
      .run();

    writeAudit(database, {
      actor,
      action: "video.job.qa",
      targetType: "video_job",
      targetId: id,
      detail: {
        status: review.status,
        failed: review.checks.filter((item) => item.status === "fail").map((item) => item.id),
      },
      createdAt: nowIso,
    });
  });

  return getVideoJob(db, actor.sub, id);
}

/**
 * 选择合成时使用的本地录屏素材（ADR-104）。
 * 只接受当前 owner 的 local_recording 样本，文件必须仍在；不下载 / 不复制。
 */
export function setRenderRecordingIds(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  rawIds: unknown,
  now: Date = new Date(),
): VideoJobView {
  const ids = Array.isArray(rawIds)
    ? [
        ...new Set(
          rawIds.filter(
            (item): item is string => typeof item === "string" && item.trim().length > 0,
          ),
        ),
      ]
    : [];
  if (ids.length > 20) {
    throw new ValidationError("最多选 20 条本地录屏素材", { field: "renderRecordingIds" });
  }
  const current = getVideoJob(db, actor.sub, id);
  if (ids.length > 0) {
    const found = getRecordingMaterialsByIds(db, actor.sub, ids);
    if (found.length !== ids.length) {
      throw new ValidationError("有录屏素材不存在或文件已被移动", {
        field: "renderRecordingIds",
      });
    }
  }
  const json = JSON.stringify(ids);
  if (json.length > 4000) {
    throw new ValidationError("选中的录屏素材太多", { field: "renderRecordingIds" });
  }
  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(videoJobs)
      .set({ renderRecordingIds: json, updatedAt: nowIso })
      .where(eq(videoJobs.id, id))
      .run();
    writeAudit(database, {
      actor,
      action: "video.job.render_recordings",
      targetType: "video_job",
      targetId: id,
      detail: { from: current.renderRecordingIds, to: ids },
      createdAt: nowIso,
    });
  });
  return getVideoJob(db, actor.sub, id);
}

/** 记录人工从剪映导出的成片路径；换文件会把上一次草稿箱结果清空。 */
export function setVideoFinalFile(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  finalVideoPath: string,
  now: Date = new Date(),
): VideoJobView {
  const path = finalVideoPath.replace(/\s+/g, " ").trim();
  if (!path) throw new ValidationError("成片路径不能为空", { field: "finalVideoPath" });
  if (path.length > 500) {
    throw new ValidationError("成片路径太长", { field: "finalVideoPath" });
  }
  const current = getVideoJob(db, actor.sub, id);
  if (isVideoRenderRunning(current, now)) {
    throw new DomainError(
      "CONFLICT",
      "这条视频正在合成中，先等合成结束（或超过 20 分钟）再替换成片路径",
      { renderStartedAt: current.renderStartedAt },
    );
  }
  assertVideoFilePath(path);
  const nowIso = now.toISOString();
  const replacesRender = path !== current.finalVideoPath;

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const patch: Partial<typeof videoJobs.$inferInsert> = {
      finalVideoPath: path,
      draftStatus: "none",
      draftUrl: null,
      draftUploadedAt: null,
      draftNote: null,
      updatedAt: nowIso,
    };
    if (replacesRender) {
      // 手工换成片后，旧合成报告不再对应当前文件；清空避免页面显示过期的时长与告警。
      patch.renderStatus = "none";
      patch.renderStartedAt = null;
      patch.renderFinishedAt = null;
      patch.renderDurationSec = null;
      patch.renderWidth = null;
      patch.renderHeight = null;
      patch.renderNote = null;
      patch.renderError = null;
      patch.renderReportJson = "{}";
    }
    database
      .update(videoJobs)
      .set(patch)
      .where(eq(videoJobs.id, id))
      .run();

    writeAudit(database, {
      actor,
      action: "video.job.final_file",
      targetType: "video_job",
      targetId: id,
      detail: { from: current.finalVideoPath, to: path },
      createdAt: nowIso,
    });
  });

  return getVideoJob(db, actor.sub, id);
}

export interface RegisterVideoPublishInput {
  /** 平台实际发布时间（ISO）；页面用 datetime-local 转成 ISO 后提交。 */
  publishedAt: string;
  /** 平台上的实际标题；不填退回工位标题。抖音按它对回创作中心列表。 */
  publishedTitle?: string;
  /** 小红书等平台的公开链接；可选，抖音不需要。 */
  externalUrl?: string;
}

/**
 * 登记视频已经在平台发布（ADR-101）。
 *
 * 只记录人工确认过的发布时间、实际标题与公开链接，不改状态机、不自动发布。
 * 只有已审 / 已导出的视频能登记；登记后才会进入指标采集候选。
 */
export function registerVideoPublish(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  body: unknown,
  now: Date = new Date(),
): VideoJobView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = getVideoJob(db, actor.sub, id);
  if (current.status !== "reviewed" && current.status !== "exported") {
    throw new DomainError(
      "INVALID_TRANSITION",
      "只有已审或已导出的视频才能登记发布",
      { from: current.status },
    );
  }

  if (typeof body.publishedAt !== "string" || !body.publishedAt.trim()) {
    throw new ValidationError("发布时间不能为空", { field: "publishedAt" });
  }
  const publishedDate = new Date(body.publishedAt.trim());
  if (Number.isNaN(publishedDate.getTime())) {
    throw new ValidationError("发布时间不是有效时间", { field: "publishedAt" });
  }
  if (publishedDate.getTime() > now.getTime() + 5 * 60 * 1000) {
    throw new ValidationError("发布时间不能晚于现在", { field: "publishedAt" });
  }

  const rawTitle =
    typeof body.publishedTitle === "string"
      ? body.publishedTitle.replace(/\s+/g, " ").trim()
      : current.publishedTitle ?? "";
  const publishedTitle = (rawTitle || current.title).slice(0, MAX_TITLE_CHARS);
  if (!publishedTitle) {
    throw new ValidationError("平台实际标题不能为空", { field: "publishedTitle" });
  }

  const rawUrl =
    typeof body.externalUrl === "string"
      ? body.externalUrl.trim()
      : current.externalUrl ?? "";
  if (rawUrl.length > 500) {
    throw new ValidationError("公开链接太长", { field: "externalUrl" });
  }
  if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
    throw new ValidationError("公开链接要以 http:// 或 https:// 开头", {
      field: "externalUrl",
    });
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(videoJobs)
      .set({
        publishedAt: publishedDate.toISOString(),
        publishedTitle,
        externalUrl: rawUrl || null,
        updatedAt: nowIso,
      })
      .where(eq(videoJobs.id, id))
      .run();

    writeAudit(database, {
      actor,
      action: "video.job.publish_registered",
      targetType: "video_job",
      targetId: id,
      detail: {
        platform: current.platform,
        publishedAt: publishedDate.toISOString(),
        publishedTitle,
        externalUrl: rawUrl || null,
      },
      createdAt: nowIso,
    });
  });

  return getVideoJob(db, actor.sub, id);
}

export function markVideoJobExported(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  exportPath: string,
  now: Date = new Date(),
): VideoJobView {
  const current = getVideoJob(db, actor.sub, id);
  if (current.status !== "reviewed") {
    throw new DomainError(
      "INVALID_TRANSITION",
      `只有已审的视频才能导出，当前是${VIDEO_JOB_STATUS_LABEL[current.status]}`,
      { from: current.status, to: "exported" },
    );
  }
  if (!current.script || !current.storyboard) {
    throw new DomainError("INVALID_TRANSITION", "没有完整的脚本与分镜，不能导出", {
      from: current.status,
    });
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(videoJobs)
      .set({ status: "exported", exportPath, updatedAt: nowIso })
      .where(eq(videoJobs.id, id))
      .run();

    writeAudit(database, {
      actor,
      action: "video.job.export",
      targetType: "video_job",
      targetId: id,
      detail: { exportPath },
      createdAt: nowIso,
    });
  });

  return getVideoJob(db, actor.sub, id);
}

export function videoJobStatusLabel(status: string): string {
  return isVideoJobStatus(status) ? VIDEO_JOB_STATUS_LABEL[status] : status;
}
