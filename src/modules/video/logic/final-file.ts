import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ValidationError } from "@/domain/errors";

/**
 * 页面直接上传成片（ADR-100 第二期）。
 *
 * 只接受 mp4 / mov / m4v，落到 `data/uploads/videos/`；返回仓库相对路径，
 * 交给 setVideoFinalFile 登记。文件名只保留扩展名和字母数字，避免路径穿越。
 * 也提供成片路径解析与存在性检查，供草稿箱上传复用。
 */

export const MAX_VIDEO_UPLOAD_BYTES = 500 * 1024 * 1024;
export const VIDEO_FILE_EXTENSIONS = [".mp4", ".mov", ".m4v"];

/** 仓库相对路径按当前工作目录解析；绝对路径原样使用。 */
export function resolveVideoFilePath(input: string): string {
  return path.isAbsolute(input) ? input : path.resolve(process.cwd(), input);
}

/** 检查成片路径存在、是文件、扩展名可接受；返回绝对路径。 */
export function assertVideoFilePath(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new ValidationError("成片路径不能为空", { field: "finalVideoPath" });
  }
  const absolute = resolveVideoFilePath(trimmed);
  if (!existsSync(absolute)) {
    throw new ValidationError("成片文件不存在，先上传或把 mp4 放好再登记", {
      field: "finalVideoPath",
    });
  }
  let stat;
  try {
    stat = statSync(absolute);
  } catch {
    throw new ValidationError("成片文件读不到，检查路径权限", { field: "finalVideoPath" });
  }
  if (!stat.isFile() || stat.size === 0) {
    throw new ValidationError("成片路径不是可读的视频文件", { field: "finalVideoPath" });
  }
  if (!VIDEO_FILE_EXTENSIONS.includes(path.extname(absolute).toLowerCase())) {
    throw new ValidationError("成片只接受 mp4 / mov / m4v", { field: "finalVideoPath" });
  }
  return absolute;
}

export interface UploadableVideoFile {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface SavedVideoFile {
  /** 仓库相对路径，正斜杠分隔。 */
  relativePath: string;
  /** 落盘绝对路径。 */
  absolutePath: string;
  bytes: number;
}

function safeExtension(name: string): string {
  const ext = path.extname(name || "").toLowerCase();
  if (!VIDEO_FILE_EXTENSIONS.includes(ext)) {
    throw new ValidationError("只接受 mp4 / mov / m4v 成片", { field: "file" });
  }
  return ext;
}

function safeStem(name: string): string {
  const stem = path
    .basename(name || "video", path.extname(name || ""))
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return stem || "video";
}

export function saveUploadedVideo(
  jobId: string,
  file: UploadableVideoFile,
  options: { rootDir?: string; stamp?: string } = {},
): SavedVideoFile {
  if (!file.size || file.size <= 0) {
    throw new ValidationError("上传的成片是空文件", { field: "file" });
  }
  if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
    throw new ValidationError("成片超过 500 MB，先压缩再上传", { field: "file" });
  }
  const ext = safeExtension(file.name);
  const stamp = (options.stamp ?? new Date().toISOString())
    .replace(/[:.]/g, "-")
    .slice(0, 32);
  const fileName = `${jobId}-${stamp}-${safeStem(file.name)}${ext}`;
  const rootDir = options.rootDir ?? process.cwd();
  const targetDir = path.join(rootDir, "data", "uploads", "videos");
  const absolutePath = path.join(targetDir, fileName);
  mkdirSync(targetDir, { recursive: true });
  return {
    relativePath: path.posix.join("data", "uploads", "videos", fileName),
    absolutePath,
    bytes: file.size,
  };
}

export async function writeUploadedVideo(
  file: UploadableVideoFile,
  target: SavedVideoFile,
): Promise<SavedVideoFile> {
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.byteLength !== file.size) {
    throw new ValidationError("上传过程中文件大小不一致，请重试", { field: "file" });
  }
  writeFileSync(target.absolutePath, buffer);
  return target;
}
