import { runCommand } from "./process";

/**
 * ffprobe / ffmpeg 探测（ADR-103）。
 *
 * 只读取媒体元数据，不修改文件。时长统一用秒的小数，读不到就抛错，
 * 不让上层拿 0 当真实时长。
 */

export interface MediaProbe {
  durationSec: number;
  bytes: number;
}

export interface VideoProbe extends MediaProbe {
  width: number;
  height: number;
  fps: number;
  videoCodec: string | null;
  audioCodec: string | null;
}

function parseFloatValue(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRate(value: unknown): number {
  if (typeof value !== "string") return 0;
  const [numerator, denominator] = value.split("/");
  const a = Number.parseFloat(numerator ?? "");
  const b = Number.parseFloat(denominator ?? "1");
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return 0;
  return a / b;
}

/** 读音频 / 视频时长；文件不存在、格式不对或没有时长时抛错。 */
export async function probeDurationSec(
  file: string,
  ffprobePath = "ffprobe",
  timeoutMs = 20_000,
): Promise<MediaProbe> {
  const result = await runCommand(
    ffprobePath,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size",
      "-of",
      "json",
      file,
    ],
    { timeoutMs },
  );
  if (result.code !== 0) {
    throw new Error(`ffprobe 读不到时长：${file}（${result.stderr.trim().slice(0, 200)}）`);
  }
  let parsed: { format?: { duration?: unknown; size?: unknown } };
  try {
    parsed = JSON.parse(result.stdout) as typeof parsed;
  } catch {
    throw new Error(`ffprobe 返回不是 JSON：${file}`);
  }
  const duration = parseFloatValue(parsed.format?.duration);
  const bytes = parseFloatValue(parsed.format?.size) ?? 0;
  if (duration === null || duration <= 0) {
    throw new Error(`ffprobe 读到的时长无效：${file}`);
  }
  return { durationSec: duration, bytes };
}

/** 读成片的宽高、帧率与编解码器，用于落库与页面展示。 */
export async function probeVideoFile(
  file: string,
  ffprobePath = "ffprobe",
  timeoutMs = 20_000,
): Promise<VideoProbe> {
  const result = await runCommand(
    ffprobePath,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size",
      "-show_entries",
      "stream=codec_type,codec_name,width,height,r_frame_rate",
      "-of",
      "json",
      file,
    ],
    { timeoutMs },
  );
  if (result.code !== 0) {
    throw new Error(`ffprobe 读不到成片信息：${result.stderr.trim().slice(0, 200)}`);
  }
  let parsed: {
    format?: { duration?: unknown; size?: unknown };
    streams?: {
      codec_type?: string;
      codec_name?: string;
      width?: unknown;
      height?: unknown;
      r_frame_rate?: unknown;
    }[];
  };
  try {
    parsed = JSON.parse(result.stdout) as typeof parsed;
  } catch {
    throw new Error("ffprobe 返回不是 JSON");
  }
  const video = parsed.streams?.find((stream) => stream.codec_type === "video");
  const audio = parsed.streams?.find((stream) => stream.codec_type === "audio");
  const duration = parseFloatValue(parsed.format?.duration);
  const width = parseFloatValue(video?.width);
  const height = parseFloatValue(video?.height);
  if (!video || duration === null || duration <= 0 || !width || !height) {
    throw new Error("成片缺少视频流或时长 / 宽高无效");
  }
  return {
    durationSec: duration,
    bytes: parseFloatValue(parsed.format?.size) ?? 0,
    width: Math.round(width),
    height: Math.round(height),
    fps: parseRate(video.r_frame_rate),
    videoCodec: video.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
  };
}

/** ffmpeg 版本第一行；工具不可用时抛错。 */
export async function readFfmpegVersion(
  ffmpegPath = "ffmpeg",
  timeoutMs = 15_000,
): Promise<string> {
  const result = await runCommand(ffmpegPath, ["-version"], { timeoutMs });
  if (result.code !== 0) {
    throw new Error(`ffmpeg 不可用：${result.stderr.trim().slice(0, 200) || "未知原因"}`);
  }
  const first = result.stdout.split(/\r?\n/)[0]?.trim() ?? "";
  return first || "ffmpeg（版本未知）";
}
