import { existsSync, statSync } from "node:fs";

import { DomainError, ValidationError } from "@/domain/errors";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { videoJobs } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import { eq } from "drizzle-orm";
import { listPackEpisodeVisuals } from "@/shared/contracts/media-visuals";
import { getRecordingMaterialsByIds } from "@/shared/contracts/structure-recordings";

import { getVideoJob } from "./video-service";
import type { VideoJobView } from "./types";
import { isVideoRenderRunning, isVideoRenderStale } from "./render-state";
import {
  RenderError,
  runRenderPipeline,
  type RenderPipelineInput,
  type RenderPipelineResult,
} from "./render";
import { readFfmpegVersion } from "./probe";
import type { RenderImageAsset } from "./timeline";
import type { TtsOptions } from "./tts";

/**
 * 成片合成任务的落库与状态流转（ADR-103）。
 *
 * 合成在应用进程内异步执行：接口先写 render_status=rendering 并立即返回，
 * 页面轮询 GET 看进度；成功写 final_video_path 与实测时长 / 分辨率，失败
 * 写原因并保留中间产物。
 *
 * 进程重启会留下 rendering 状态；超过 20 分钟后允许重新发起，不自动把
 * 旧任务判成功。
 */

const MAX_RENDER_NOTE = 200;
const MAX_RENDER_ERROR = 1000;

const activeRenders = new Set<string>();

export { isVideoRenderStale };

export interface VideoRenderDeps {
  rootDir?: string;
  now?: Date;
  /** 测试注入；默认走真实 ffmpeg 链路。 */
  pipeline?: (input: RenderPipelineInput) => Promise<RenderPipelineResult>;
  visuals?: RenderImageAsset[];
  tts?: TtsOptions;
  paths?: {
    ffmpeg?: string;
    ffprobe?: string;
    python?: string;
    powershell?: string;
  };
}

function nowDate(deps: VideoRenderDeps): Date {
  return deps.now ?? new Date();
}

function assertRenderable(job: VideoJobView, now: Date): void {
  if (job.status !== "reviewed" && job.status !== "exported") {
    throw new DomainError("INVALID_TRANSITION", "只有已审或已导出的视频才能合成成片", {
      from: job.status,
    });
  }
  if (!job.script || !job.storyboard) {
    throw new DomainError("INVALID_TRANSITION", "没有完整的脚本与分镜，不能合成", {
      from: job.status,
    });
  }
  if (isVideoRenderRunning(job, now)) {
    throw new DomainError("CONFLICT", "这条视频正在合成中，先看进度；超过 20 分钟可重新发起", {
      renderStartedAt: job.renderStartedAt,
    });
  }
}

function renderVisuals(
  db: AppDatabase,
  actor: ActorContext,
  job: VideoJobView,
  deps: VideoRenderDeps,
): RenderImageAsset[] {
  if (deps.visuals) return deps.visuals;
  const visuals: RenderImageAsset[] = [];
  if (job.sourceKind === "pack") {
    try {
      visuals.push(
        ...listPackEpisodeVisuals(
          db,
          actor.sub,
          job.sourceId,
          deps.rootDir ?? process.cwd(),
        ).map((asset) => ({ path: asset.path, kind: asset.kind })),
      );
    } catch {
      // 视觉图查询失败不阻断合成；缺图会走渐变占位并在报告里写明。
    }
  }
  // 本地录屏素材按选的顺序循环参与画面（ADR-104）。
  if (job.renderRecordingIds.length > 0) {
    try {
      const recordings = getRecordingMaterialsByIds(
        db,
        actor.sub,
        job.renderRecordingIds,
        deps.rootDir ?? process.cwd(),
      );
      visuals.push(
        ...recordings.map((recording) => ({
          path: recording.relativePath,
          kind: "recording",
        })),
      );
    } catch {
      // 素材读不到就只用知识包视觉图，不阻断合成。
    }
  }
  return visuals;
}

function normalizeError(error: unknown): string {
  if (error instanceof RenderError) {
    return `${error.message}`.slice(0, MAX_RENDER_ERROR);
  }
  if (error instanceof Error) {
    return (error.message || error.name).slice(0, MAX_RENDER_ERROR);
  }
  return String(error).slice(0, MAX_RENDER_ERROR);
}

/**
 * 标记开始并异步跑合成。工具缺失时直接报错，不留下「合成中」的假进度。
 */
export async function startVideoRender(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  deps: VideoRenderDeps = {},
): Promise<VideoJobView> {
  const now = nowDate(deps);
  const current = getVideoJob(db, actor.sub, id);
  assertRenderable(current, now);
  if (activeRenders.has(id)) {
    throw new DomainError("CONFLICT", "这条视频正在合成中，先看进度", {
      renderStartedAt: current.renderStartedAt,
    });
  }

  if (!deps.pipeline) {
    const ffmpeg = deps.paths?.ffmpeg ?? process.env.FFMPEG_PATH?.trim() ?? "ffmpeg";
    try {
      await readFfmpegVersion(ffmpeg);
    } catch (error) {
      throw new ValidationError(
        `本机没有可用的 ffmpeg，无法合成：${error instanceof Error ? error.message : String(error)}。安装 ffmpeg 或设置 FFMPEG_PATH 后重试。`,
        { field: "ffmpeg" },
      );
    }
  }

  void executeVideoRender(db, actor, id, deps).catch((error) => {
    // execute 内部已经落库失败原因；这里只防止未处理的 Promise 拒绝。
    console.error("[video-render] background render failed", error);
  });

  return getVideoJob(db, actor.sub, id);
}

/**
 * 同步执行一次合成并落库结果。测试与一次性脚本可直接 await。
 * 失败不会抛给调用方，而是写 render_status=failed；返回值就是最新记录。
 */
export async function executeVideoRender(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  deps: VideoRenderDeps = {},
): Promise<VideoJobView> {
  const start = nowDate(deps);
  const current = getVideoJob(db, actor.sub, id);
  assertRenderable(current, start);
  if (activeRenders.has(id)) {
    throw new DomainError("CONFLICT", "这条视频正在合成中，先看进度", {
      renderStartedAt: current.renderStartedAt,
    });
  }

  activeRenders.add(id);
  const startedIso = start.toISOString();
  let lastNote = "准备中";

  try {
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      database
        .update(videoJobs)
        .set({
          renderStatus: "rendering",
          renderStartedAt: startedIso,
          renderFinishedAt: null,
          renderNote: "准备中",
          renderError: null,
          updatedAt: startedIso,
        })
        .where(eq(videoJobs.id, id))
        .run();

      writeAudit(database, {
        actor,
        action: "video.job.render_start",
        targetType: "video_job",
        targetId: id,
        detail: { platform: current.platform, finalVideoPath: current.finalVideoPath },
        createdAt: startedIso,
      });
    });

    const writeProgress = (note: string) => {
      const clean = note.replace(/\s+/g, " ").trim().slice(0, MAX_RENDER_NOTE);
      if (!clean || clean === lastNote) return;
      lastNote = clean;
      try {
        db.update(videoJobs)
          .set({ renderNote: clean, updatedAt: new Date().toISOString() })
          .where(eq(videoJobs.id, id))
          .run();
      } catch (error) {
        console.error("[video-render] progress write failed", error);
      }
    };

    const pipeline = deps.pipeline ?? runRenderPipeline;
    const result = await pipeline({
      job: current,
      rootDir: deps.rootDir ?? process.cwd(),
      visuals: renderVisuals(db, actor, current, deps),
      now: start,
      paths: deps.paths,
      tts: deps.tts,
      onProgress: writeProgress,
    });

    if (!existsSync(result.finalAbsolutePath)) {
      throw new RenderError("合成报告成功，但成片文件不存在", "校验成片");
    }
    const stat = statSync(result.finalAbsolutePath);
    if (!stat.isFile() || stat.size === 0) {
      throw new RenderError("合成报告成功，但成片文件为空或不可读", "校验成片");
    }

    const finishedIso = new Date().toISOString();
    const { report } = result;
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      database
        .update(videoJobs)
        .set({
          finalVideoPath: result.finalRelativePath,
          renderStatus: "ready",
          renderFinishedAt: finishedIso,
          renderDurationSec: report.output.durationSec,
          renderWidth: report.output.width,
          renderHeight: report.output.height,
          renderNote: "成片完成",
          renderError: null,
          renderReportJson: JSON.stringify(report),
          // 换了一条成片，上一次草稿箱结果不再对应，清空等重新上传。
          draftStatus: "none",
          draftUrl: null,
          draftUploadedAt: null,
          draftNote: null,
          updatedAt: finishedIso,
        })
        .where(eq(videoJobs.id, id))
        .run();

      writeAudit(database, {
        actor,
        action: "video.job.render_done",
        targetType: "video_job",
        targetId: id,
        detail: {
          finalVideoPath: result.finalRelativePath,
          durationSec: report.output.durationSec,
          width: report.output.width,
          height: report.output.height,
          bytes: report.output.bytes,
          ttsEngine: report.ttsEngine,
          placeholders: report.placeholders,
        },
        createdAt: finishedIso,
      });
    });

    return getVideoJob(db, actor.sub, id);
  } catch (error) {
    const message = normalizeError(error);
    const failedIso = new Date().toISOString();
    const stage = error instanceof RenderError ? error.stage : "合成";
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      database
        .update(videoJobs)
        .set({
          renderStatus: "failed",
          renderFinishedAt: failedIso,
          renderNote: lastNote,
          renderError: message,
          updatedAt: failedIso,
        })
        .where(eq(videoJobs.id, id))
        .run();

      writeAudit(database, {
        actor,
        action: "video.job.render_failed",
        targetType: "video_job",
        targetId: id,
        detail: { stage, reason: message, note: lastNote },
        createdAt: failedIso,
      });
    });
    console.error(`[video-render] ${id} failed at ${stage}: ${message}`);
    return getVideoJob(db, actor.sub, id);
  } finally {
    activeRenders.delete(id);
  }
}

/** 只给测试用：模块级并发锁是否还占着某条记录。 */
export function isVideoRenderActive(id: string): boolean {
  return activeRenders.has(id);
}
