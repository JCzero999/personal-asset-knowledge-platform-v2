import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { and, eq } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import type { StructurePlatformId } from "@/lib/structures";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { structureSamples } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import { analyzeRecording, type RecordingAnalysis } from "@/shared/media/video-analysis";

import { cleanStructureTitle, structureFingerprint } from "./fingerprint";
import { toSampleView, type StructureSampleView } from "./samples";

/**
 * 本地录屏导入（ADR-104）。
 *
 * 只在本机处理：把本人录屏复制到 `data/uploads/recordings/`（`/data/` 已在
 * .gitignore 里），用 ffprobe / ffmpeg 读时长、分辨率、帧率与音轨，按场景
 * 切换切镜头，抽 3 帧供人工确认字幕。不上传第三方、不公开、不删除源文件。
 *
 * 导入结果落 `structure_samples`（kind=video、source_type=local_recording），
 * 同时作为成片合成可选的本地素材条目。钩子 / 字幕风格 / CTA 留空，等待
 * 人工补全并确认后才参与模板归纳。
 */

export const RECORDING_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const RECORDING_DIR = path.posix.join("data", "uploads", "recordings");
const ALLOWED_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm"]);

export interface RecordingUploadFile {
  name: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export interface ImportRecordingInput {
  platform: StructurePlatformId;
  title?: unknown;
  /** 本机绝对路径；与 file 二选一。 */
  localPath?: unknown;
  /** 页面上传的文件；与 localPath 二选一。 */
  file?: RecordingUploadFile | null;
}

export interface ImportRecordingDeps {
  rootDir?: string;
  now?: Date;
  ffmpegPath?: string;
  ffprobePath?: string;
  analyze?: (
    file: string,
    rootDir: string,
    outputDir: string,
  ) => Promise<RecordingAnalysis>;
}

function videoPlatform(value: unknown): StructurePlatformId {
  if (
    value === "douyin" ||
    value === "wechat_channels" ||
    value === "xiaohongshu" ||
    value === "bilibili"
  ) {
    return value;
  }
  throw new ValidationError("录屏平台只能是抖音、视频号、小红书或 B站", {
    field: "platform",
  });
}

function extensionOf(name: string): string {
  const extension = path.extname(name).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new ValidationError("录屏只接受 .mp4 / .mov / .m4v / .webm", { field: "file" });
  }
  return extension;
}

function toPosix(relative: string): string {
  return relative.split(path.sep).join("/");
}

function titleFrom(name: string): string {
  const base = path.basename(name, path.extname(name)).replace(/[\\/:*?"<>|]/g, " ").trim();
  return (base.length >= 2 ? base : "本地录屏").slice(0, 200);
}

/** 把选中的本地文件复制进 data/uploads/recordings；源文件保持不动。 */
export function copyLocalRecording(
  localPath: string,
  recordingId: string,
  rootDir = process.cwd(),
): { absolutePath: string; relativePath: string; bytes: number; fileName: string } {
  const source = path.resolve(localPath.trim());
  if (!existsSync(source)) {
    throw new ValidationError(`录屏文件不存在：${localPath}`, { field: "path" });
  }
  const stat = statSync(source);
  if (!stat.isFile()) {
    throw new ValidationError("录屏路径不是文件", { field: "path" });
  }
  if (stat.size <= 0) {
    throw new ValidationError("录屏文件是空的", { field: "path" });
  }
  if (stat.size > RECORDING_MAX_BYTES) {
    throw new ValidationError("录屏文件太大，最多 2GB", { field: "path" });
  }
  const extension = extensionOf(source);
  const targetDir = path.join(rootDir, RECORDING_DIR.split("/").join(path.sep));
  mkdirSync(targetDir, { recursive: true });
  const absolutePath = path.join(targetDir, `${recordingId}${extension}`);
  copyFileSync(source, absolutePath);
  return {
    absolutePath,
    relativePath: toPosix(path.posix.join(RECORDING_DIR, `${recordingId}${extension}`)),
    bytes: stat.size,
    fileName: path.basename(source),
  };
}

/** 把页面上传的录屏写进 data/uploads/recordings。 */
export async function writeUploadedRecording(
  file: RecordingUploadFile,
  recordingId: string,
  rootDir = process.cwd(),
): Promise<{ absolutePath: string; relativePath: string; bytes: number; fileName: string }> {
  if (!file || typeof file.arrayBuffer !== "function") {
    throw new ValidationError("缺少录屏文件", { field: "file" });
  }
  if (file.size > RECORDING_MAX_BYTES) {
    throw new ValidationError("录屏文件太大，最多 2GB", { field: "file" });
  }
  const extension = extensionOf(file.name);
  const targetDir = path.join(rootDir, RECORDING_DIR.split("/").join(path.sep));
  mkdirSync(targetDir, { recursive: true });
  const absolutePath = path.join(targetDir, `${recordingId}${extension}`);
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0) {
    throw new ValidationError("录屏文件是空的", { field: "file" });
  }
  writeFileSync(absolutePath, buffer);
  return {
    absolutePath,
    relativePath: toPosix(path.posix.join(RECORDING_DIR, `${recordingId}${extension}`)),
    bytes: buffer.length,
    fileName: file.name,
  };
}

function framePaths(analysis: RecordingAnalysis): string[] {
  return analysis.frames.map((frame) => frame.path);
}

/**
 * 导入一条本地录屏。文件先落盘，再分析，最后写结构样本。
 * 分析失败时保留已复制文件并抛错，不写半条样本。
 */
export async function importLocalRecording(
  db: AppDatabase,
  actor: ActorContext,
  input: ImportRecordingInput,
  deps: ImportRecordingDeps = {},
): Promise<StructureSampleView> {
  const platform = videoPlatform(input.platform);
  const rootDir = deps.rootDir ?? process.cwd();
  const now = deps.now ?? new Date();
  const nowIso = now.toISOString();
  const recordingId = ulid();

  let saved: {
    absolutePath: string;
    relativePath: string;
    bytes: number;
    fileName: string;
  };
  if (input.file) {
    saved = await writeUploadedRecording(input.file, recordingId, rootDir);
  } else if (typeof input.localPath === "string" && input.localPath.trim()) {
    saved = copyLocalRecording(input.localPath, recordingId, rootDir);
  } else {
    throw new ValidationError("请选择本机录屏文件或填写本机路径", { field: "file" });
  }

  const outputDir = path.posix.join(RECORDING_DIR, recordingId, "frames");
  const analyze =
    deps.analyze ??
    ((file: string, root: string, output: string) =>
      analyzeRecording(file, root, output, {
        ffmpegPath: deps.ffmpegPath,
        ffprobePath: deps.ffprobePath,
      }));
  const analysis = await analyze(saved.absolutePath, rootDir, outputDir);

  const providedTitle = cleanStructureTitle(input.title);
  const title = providedTitle || titleFrom(saved.fileName);
  const structure = {
    source: "local_recording",
    originalFileName: saved.fileName,
    durationSec: analysis.probe.durationSec,
    width: analysis.probe.width,
    height: analysis.probe.height,
    fps: analysis.probe.fps,
    hasAudio: analysis.probe.hasAudio,
    videoCodec: analysis.probe.videoCodec,
    audioCodec: analysis.probe.audioCodec,
    shots: analysis.shots,
    shotCount: analysis.shots.length,
    pacing: analysis.pacing,
    cuts: analysis.cuts,
    frames: framePaths(analysis),
    hasSubtitles: analysis.hasSubtitles,
    note: "字幕有无无法离线判断，看抽帧人工确认；钩子 / 字幕风格 / CTA 需补全",
  };
  const signals = {
    时长: `${Math.round(analysis.probe.durationSec)}秒`,
    镜头数: analysis.shots.length,
    节奏: analysis.pacing === "fast" ? "快" : analysis.pacing === "slow" ? "慢" : "中",
    分辨率: `${analysis.probe.width}×${analysis.probe.height}`,
    音轨: analysis.probe.hasAudio ? "有" : "无",
    抽帧: analysis.frames.length,
  };

  const row: typeof structureSamples.$inferInsert = {
    id: recordingId,
    ownerSub: actor.sub,
    platform,
    kind: "video",
    title,
    url: null,
    structure: JSON.stringify(structure).slice(0, 8000),
    signals: JSON.stringify(signals).slice(0, 1000),
    videoDurationSec: Math.max(1, Math.min(3600, Math.round(analysis.probe.durationSec))),
    videoHookType: null,
    videoShotCount: Math.max(1, Math.min(200, analysis.shots.length)),
    videoSubtitleStyle: null,
    videoCta: null,
    sourceType: "local_recording",
    authorFollowers: null,
    likeCount: null,
    publishedAt: null,
    lowFollowerHighLike: 0,
    confirmedAt: null,
    sourceFilePath: saved.relativePath,
    fingerprint: structureFingerprint(title, saved.relativePath),
    source: "manual",
    batchId: `recording-${recordingId}`,
    status: "pending",
    collectedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const result = db.insert(structureSamples).values(row).onConflictDoNothing().run();
  if (result.changes === 0) {
    throw new ValidationError("这条录屏样本已经存在，换一个标题再导入", {
      field: "title",
    });
  }

  writeAudit(db, {
    actor,
    action: "structure.recording.import",
    targetType: "structure_sample",
    targetId: recordingId,
    detail: {
      platform,
      file: saved.relativePath,
      bytes: saved.bytes,
      durationSec: analysis.probe.durationSec,
      shots: analysis.shots.length,
    },
    createdAt: nowIso,
  });

  return toSampleView(
    db
      .select()
      .from(structureSamples)
      .where(eq(structureSamples.id, recordingId))
      .get()!,
  );
}

/** 读取一条本地录屏的绝对路径；只允许当前 owner 的 local_recording 样本。 */
export function resolveRecordingFile(
  db: AppDatabase,
  ownerSub: string,
  id: string,
  rootDir = process.cwd(),
): { absolutePath: string; relativePath: string } | null {
  const row = db
    .select()
    .from(structureSamples)
    .where(
      and(eq(structureSamples.id, id), eq(structureSamples.ownerSub, ownerSub)),
    )
    .get();
  if (!row || row.sourceType !== "local_recording" || !row.sourceFilePath) return null;
  const normalized = path.posix.normalize(row.sourceFilePath);
  if (!normalized.startsWith(`${RECORDING_DIR}/`)) return null;
  const absolutePath = path.join(rootDir, normalized.split("/").join(path.sep));
  return existsSync(absolutePath) ? { absolutePath, relativePath: normalized } : null;
}

export interface RecordingMaterial {
  id: string;
  title: string;
  relativePath: string;
  absolutePath: string;
}

/**
 * 按 id 取本地录屏素材；只返回当前 owner、类型正确且文件仍在的记录。
 * 视频模块经 `src/shared/contracts/structure-recordings.ts` 使用。
 */
export function getRecordingMaterialsByIds(
  db: AppDatabase,
  ownerSub: string,
  ids: string[],
  rootDir = process.cwd(),
): RecordingMaterial[] {
  const unique = [...new Set(ids.filter((id) => typeof id === "string" && id.trim()))].slice(
    0,
    20,
  );
  if (unique.length === 0) return [];
  return unique
    .map((id) => {
      const resolved = resolveRecordingFile(db, ownerSub, id, rootDir);
      if (!resolved) return null;
      const row = db
        .select({ title: structureSamples.title })
        .from(structureSamples)
        .where(and(eq(structureSamples.id, id), eq(structureSamples.ownerSub, ownerSub)))
        .get();
      return {
        id,
        title: row?.title ?? "本地录屏",
        relativePath: resolved.relativePath,
        absolutePath: resolved.absolutePath,
      };
    })
    .filter((item): item is RecordingMaterial => item !== null);
}
