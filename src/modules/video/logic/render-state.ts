import type { VideoJobView } from "./types";

/**
 * 合成状态的小工具（ADR-103）。
 *
 * 单独放一个文件，避免 render-service 与 video-service 互相 import 成环。
 * 进程重启后数据库里可能留下 rendering；超过 20 分钟视为上一次已中断，
 * 允许重新发起，但不自动把旧任务判成功。
 */

export const RENDER_STALE_MS = 20 * 60 * 1000;

export function isVideoRenderStale(job: VideoJobView, now = new Date()): boolean {
  if (job.renderStatus !== "rendering") return false;
  if (!job.renderStartedAt) return true;
  const started = new Date(job.renderStartedAt).getTime();
  if (Number.isNaN(started)) return true;
  return now.getTime() - started > RENDER_STALE_MS;
}

export function isVideoRenderRunning(job: VideoJobView, now = new Date()): boolean {
  return job.renderStatus === "rendering" && !isVideoRenderStale(job, now);
}
