import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * 本地录屏分析（ADR-104）。
 *
 * 只在本机读文件：ffprobe 取时长 / 分辨率 / 帧率 / 音轨，ffmpeg 的场景
 * 切换检测切镜头，再抽几张画面供人工判断有没有字幕。不上传第三方、
 * 不下载平台视频、不写回源文件。
 *
 * 放在 `src/shared/media/` 是因为结构库与视频工位都可能用到同一套本机
 * 媒体探测；它不是业务模块，不读写数据库。
 */

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  timeoutMs?: number;
  maxOutputChars?: number;
}

function run(
  command: string,
  args: string[],
  options: RunOptions = {},
): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const cap = options.maxOutputChars ?? 64 * 1024;
  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timer: NodeJS.Timeout | null = null;
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const finish = (result: CommandResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      child.kill();
      reject(error);
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill();
        fail(new Error(`命令超时（${Math.round(timeoutMs / 1000)} 秒）：${command}`));
      }, timeoutMs);
      timer.unref?.();
    }
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length < cap) stdout = (stdout + chunk).slice(-cap);
    });
    child.stderr?.on("data", (chunk: string) => {
      if (stderr.length < cap) stderr = (stderr + chunk).slice(-cap);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        fail(new Error(`找不到命令：${command}`));
        return;
      }
      fail(new Error(`命令启动失败：${command}（${error.message}）`));
    });
    child.on("close", (code) => finish({ code: code ?? -1, stdout, stderr }));
  });
}

export interface RecordingProbe {
  durationSec: number;
  bytes: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
}

function parseNumber(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRate(value: unknown): number {
  if (typeof value !== "string") return 0;
  const [a, b] = value.split("/");
  const numerator = Number.parseFloat(a ?? "");
  const denominator = Number.parseFloat(b ?? "1");
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return 0;
  }
  return numerator / denominator;
}

/** 读本地视频的时长、宽高、帧率与音轨；读不到就抛错，不返回 0。 */
export async function probeRecording(
  file: string,
  ffprobePath = "ffprobe",
  timeoutMs = 30_000,
): Promise<RecordingProbe> {
  if (!existsSync(file)) throw new Error(`文件不存在：${file}`);
  const result = await run(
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
    throw new Error(`ffprobe 读不到视频信息：${result.stderr.trim().slice(0, 200) || "未知原因"}`);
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
  const duration = parseNumber(parsed.format?.duration);
  const width = parseNumber(video?.width);
  const height = parseNumber(video?.height);
  if (!video || duration === null || duration <= 0 || !width || !height) {
    throw new Error("文件缺少视频流，或时长 / 宽高无效");
  }
  return {
    durationSec: Math.round(duration * 1000) / 1000,
    bytes: parseNumber(parsed.format?.size) ?? statSync(file).size,
    width: Math.round(width),
    height: Math.round(height),
    fps: Math.round(parseRate(video.r_frame_rate) * 100) / 100,
    videoCodec: video.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    hasAudio: Boolean(audio),
  };
}

export interface RecordingShot {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export type RecordingPacing = "fast" | "medium" | "slow";

export const SCENE_CUT_THRESHOLD = 0.3;
export const MIN_SHOT_SEC = 0.8;

function mergeCuts(cuts: number[], durationSec: number): number[] {
  const sorted = [...cuts]
    .filter((value) => Number.isFinite(value) && value > 0 && value < durationSec)
    .sort((a, b) => a - b);
  const merged: number[] = [];
  for (const cut of sorted) {
    const last = merged[merged.length - 1];
    if (last === undefined || cut - last >= MIN_SHOT_SEC) merged.push(cut);
  }
  return merged;
}

function shotsFromCuts(cuts: number[], durationSec: number): RecordingShot[] {
  const bounds = [0, ...cuts, durationSec];
  const shots: RecordingShot[] = [];
  for (let index = 0; index < bounds.length - 1; index += 1) {
    const start = bounds[index]!;
    const end = bounds[index + 1]!;
    const duration = Math.round((end - start) * 1000) / 1000;
    if (duration < 0.2) continue;
    shots.push({
      index: shots.length + 1,
      startSec: Math.round(start * 1000) / 1000,
      endSec: Math.round(end * 1000) / 1000,
      durationSec: duration,
    });
  }
  return shots;
}

/** 场景切换检测；读不到场景信息时返回空数组，由调用方按单镜头处理。 */
export async function detectSceneCuts(
  file: string,
  ffmpegPath = "ffmpeg",
  threshold = SCENE_CUT_THRESHOLD,
  timeoutMs = 180_000,
): Promise<number[]> {
  const result = await run(
    ffmpegPath,
    [
      "-hide_banner",
      "-nostats",
      "-i",
      file,
      "-filter:v",
      `select='gt(scene,${threshold})',metadata=print`,
      "-an",
      "-f",
      "null",
      "-",
    ],
    { timeoutMs },
  );
  if (result.code !== 0) return [];
  const cuts: number[] = [];
  const pattern = /pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g;
  const text = `${result.stdout}\n${result.stderr}`;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = Number.parseFloat(match[1] ?? "");
    if (Number.isFinite(value)) cuts.push(value);
  }
  return cuts;
}

export function pacingOfShots(shots: RecordingShot[]): RecordingPacing {
  if (shots.length === 0) return "medium";
  const average = shots.reduce((sum, shot) => sum + shot.durationSec, 0) / shots.length;
  if (average < 3) return "fast";
  if (average <= 8) return "medium";
  return "slow";
}

export interface SampleFrame {
  /** 仓库相对路径，正斜杠分隔。 */
  path: string;
  atSec: number;
}

function toPosix(relative: string): string {
  return relative.split(path.sep).join("/");
}

/**
 * 在给定时间点抽 1 帧，保存成 jpg，供人工判断字幕 / 画面。
 * 返回的是相对 `rootDir` 的路径；单帧失败不抛错，跳过即可。
 */
export async function extractSampleFrames(
  file: string,
  rootDir: string,
  outputDir: string,
  times: number[],
  ffmpegPath = "ffmpeg",
): Promise<SampleFrame[]> {
  mkdirSync(path.join(rootDir, outputDir), { recursive: true });
  const frames: SampleFrame[] = [];
  for (let index = 0; index < times.length; index += 1) {
    const at = Math.max(0, Math.round(times[index]! * 1000) / 1000);
    const fileName = `frame-${String(index + 1).padStart(2, "0")}.jpg`;
    const relative = path.posix.join(outputDir.replace(/\\/g, "/"), fileName);
    const absolute = path.join(rootDir, relative.split("/").join(path.sep));
    const result = await run(
      ffmpegPath,
      [
        "-y",
        "-ss",
        String(at),
        "-i",
        file,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        "-vf",
        "scale=360:-2",
        absolute,
      ],
      { timeoutMs: 30_000 },
    );
    if (result.code !== 0 || !existsSync(absolute)) continue;
    frames.push({ path: toPosix(relative), atSec: at });
  }
  return frames;
}

export interface RecordingAnalysis {
  probe: RecordingProbe;
  cuts: number[];
  shots: RecordingShot[];
  pacing: RecordingPacing;
  frames: SampleFrame[];
  /** 字幕有无无法离线可靠判断，统一留给人工看抽帧。 */
  hasSubtitles: "unknown";
}

export function sampleTimes(durationSec: number): number[] {
  const safeDuration = Math.max(durationSec, 0.1);
  return [0.1, 0.5, 0.9]
    .map((ratio) => Math.round(safeDuration * ratio * 1000) / 1000)
    .filter((value, index, list) => value > 0 && list.indexOf(value) === index)
    .map((value) => Math.min(value, Math.max(0, safeDuration - 0.05)));
}

/** 一次完整分析：探测 → 场景切换 → 分镜 → 抽帧。 */
export async function analyzeRecording(
  file: string,
  rootDir: string,
  outputDir: string,
  options: {
    ffmpegPath?: string;
    ffprobePath?: string;
    sceneThreshold?: number;
  } = {},
): Promise<RecordingAnalysis> {
  const ffmpeg = options.ffmpegPath ?? "ffmpeg";
  const ffprobe = options.ffprobePath ?? "ffprobe";
  const probe = await probeRecording(file, ffprobe);
  const cuts = await detectSceneCuts(
    file,
    ffmpeg,
    options.sceneThreshold ?? SCENE_CUT_THRESHOLD,
  );
  const shots = shotsFromCuts(mergeCuts(cuts, probe.durationSec), probe.durationSec);
  const frames = await extractSampleFrames(
    file,
    rootDir,
    outputDir,
    sampleTimes(probe.durationSec),
    ffmpeg,
  );
  return {
    probe,
    cuts: mergeCuts(cuts, probe.durationSec),
    shots,
    pacing: pacingOfShots(shots),
    frames,
    hasSubtitles: "unknown",
  };
}
