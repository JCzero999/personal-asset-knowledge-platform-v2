import { and, desc, eq } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import type { VideoJobStatus, VideoPlatformId, VideoSourceKind } from "@/lib/video";
import {
  isVideoJobStatus,
  isVideoPlatformId,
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

import {
  generateVideoContent,
  type GenerateVideoOptions,
  type VideoGenerationOutcome,
  type VideoSourceContent,
} from "./generation";
import {
  emptyQaPayload,
  type VideoJobView,
  type VideoQaPayload,
  type VideoScriptPayload,
  type VideoSourceOption,
  type VideoSourceOptions,
  type VideoStoryboardPayload,
} from "./types";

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

function parseQa(raw: string): VideoQaPayload {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return emptyQaPayload();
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
    };
  } catch {
    return emptyQaPayload();
  }
}

function toView(row: typeof videoJobs.$inferSelect): VideoJobView {
  const script = parseScript(row.scriptJson);
  return {
    id: row.id,
    sourceKind: row.sourceKind as VideoSourceKind,
    sourceId: row.sourceId,
    platform: row.platform as VideoPlatformId,
    structureTemplateIds: parseStringArray(row.structureTemplateIds),
    title: row.title,
    status: row.status as VideoJobStatus,
    durationSec: script?.estimatedDurationSec ?? null,
    script,
    storyboard: parseStoryboard(row.storyboardJson),
    qa: parseQa(row.qaJson),
    exportPath: row.exportPath,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listVideoJobs(
  db: AppDatabase,
  ownerSub: string,
  limit = 50,
): VideoJobView[] {
  return db
    .select()
    .from(videoJobs)
    .where(eq(videoJobs.ownerSub, ownerSub))
    .orderBy(desc(videoJobs.updatedAt), desc(videoJobs.id))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all()
    .map(toView);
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
  return toView(row);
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

function qaFromOutcome(outcome: VideoGenerationOutcome, generatedAt: string | null): VideoQaPayload {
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
  };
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
  const qa = qaFromOutcome(outcome, outcome.status === "ok" ? generatedAt : null);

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
        status: "draft",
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
  if (current.status === "exported") {
    throw new DomainError("INVALID_TRANSITION", "已导出的视频不能原地重生成，请新建一条", {
      from: current.status,
    });
  }

  const source = resolveVideoSource(db, actor.sub, current.sourceKind, current.sourceId);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const { outcome, generatedAt } = await generateForSource(
    db,
    actor.sub,
    source,
    current.platform,
    { ...options, now },
  );
  const qa = qaFromOutcome(outcome, outcome.status === "ok" ? generatedAt : null);

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const patch: Partial<typeof videoJobs.$inferInsert> = {
      qaJson: JSON.stringify(qa),
      status: "draft",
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

export function markVideoJobReviewed(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): VideoJobView {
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

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(videoJobs)
      .set({ status: "reviewed", updatedAt: nowIso })
      .where(eq(videoJobs.id, id))
      .run();

    writeAudit(database, {
      actor,
      action: "video.job.review",
      targetType: "video_job",
      targetId: id,
      detail: { from: current.status, to: "reviewed" },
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
