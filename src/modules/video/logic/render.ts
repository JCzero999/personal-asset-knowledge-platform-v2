import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { VideoJobView, VideoRenderReport, VideoTtsEngine } from "./types";
import {
  buildAss,
  buildSrt,
  planRenderShots,
  planRenderTimeline,
  placeholderColors,
  RENDER_FPS,
  RENDER_HEIGHT,
  RENDER_WIDTH,
  type RenderAudioTiming,
  type RenderImageAsset,
  type RenderShotPlan,
  type RenderTimeline,
} from "./timeline";
import { probeVideoFile, readFfmpegVersion } from "./probe";
import { lastLine, runCommand } from "./process";
import { synthesizeSpeech, type TtsOptions } from "./tts";

/**
 * 本地成片合成（ADR-103）。
 *
 * 一条已审脚本 → edge-tts / SAPI 配音 → 知识包视觉图或渐变占位 → 按音频
 * 时长拼分镜 → 烧 ASS 字幕 → 音量归一化 → `data/exports/video-<id>/final.mp4`。
 *
 * 任一环节失败都抛 `RenderError` 并保留中间产物，不产出「看起来成功」的
 * 半成品。不接云渲染、不加 GPU 依赖，只用本机 ffmpeg 与系统自带 TTS。
 */

export class RenderError extends Error {
  constructor(
    message: string,
    readonly stage: string,
  ) {
    super(message);
    this.name = "RenderError";
  }
}

export interface RenderPipelinePaths {
  ffmpeg?: string;
  ffprobe?: string;
  python?: string;
  powershell?: string;
}

export interface RenderPipelineInput {
  job: VideoJobView;
  rootDir: string;
  visuals: RenderImageAsset[];
  now: Date;
  paths?: RenderPipelinePaths;
  tts?: TtsOptions;
  onProgress?: (note: string) => void;
}

export interface RenderPipelineResult {
  /** 仓库相对路径，正斜杠分隔。 */
  finalRelativePath: string;
  finalAbsolutePath: string;
  report: VideoRenderReport;
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function toPosix(relative: string): string {
  return relative.split(path.sep).join("/");
}

function concatFileLine(file: string): string {
  const normalized = file.split(path.sep).join("/").replace(/'/g, "'\\''");
  return `file '${normalized}'`;
}

function visualAbsolutePath(rootDir: string, relative: string): string | null {
  const absolute = path.isAbsolute(relative) ? relative : path.join(rootDir, relative);
  if (!existsSync(absolute)) return null;
  const ext = path.extname(absolute).toLowerCase();
  if (![".png", ".jpg", ".jpeg", ".webp", ".mp4", ".mov", ".m4v", ".webm"].includes(ext)) {
    return null;
  }
  try {
    return statSync(absolute).isFile() ? absolute : null;
  } catch {
    return null;
  }
}

function isVideoVisual(relative: string): boolean {
  return [".mp4", ".mov", ".m4v", ".webm"].includes(path.extname(relative).toLowerCase());
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    return message || error.name;
  }
  return String(error);
}

/**
 * 执行一次完整合成。成功返回报告与成片路径；失败抛 `RenderError`，
 * 失败摘要写到 `render/failure.json`，已完成的音频、分镜与字幕都留着。
 */
export async function runRenderPipeline(input: RenderPipelineInput): Promise<RenderPipelineResult> {
  const { job, rootDir, visuals, now } = input;
  const script = job.script;
  const storyboard = job.storyboard;
  const outDir = path.join(rootDir, "data", "exports", `video-${job.id}`);
  const renderDir = path.join(outDir, "render");
  const audioDir = path.join(renderDir, "audio");
  const clipDir = path.join(renderDir, "clips");
  mkdirSync(audioDir, { recursive: true });
  mkdirSync(clipDir, { recursive: true });

  const ffmpeg = input.paths?.ffmpeg ?? process.env.FFMPEG_PATH?.trim() ?? "ffmpeg";
  const ffprobe = input.paths?.ffprobe ?? process.env.FFPROBE_PATH?.trim() ?? "ffprobe";
  const ttsOptions: TtsOptions = {
    ...input.tts,
    ffprobePath: ffprobe,
    pythonPath: input.tts?.pythonPath ?? input.paths?.python,
    powershellPath: input.tts?.powershellPath ?? input.paths?.powershell,
  };
  const progress = (note: string) => {
    try {
      input.onProgress?.(note.slice(0, 200));
    } catch {
      // 进度写库失败不应该打断合成。
    }
  };

  const startedAt = now.toISOString();
  let stage = "准备";
  let report: VideoRenderReport | null = null;

  try {
    if (!script || script.segments.length === 0) {
      throw new RenderError("这条视频还没有可合成的口播脚本", "校验");
    }
    if (!storyboard) {
      throw new RenderError("这条视频还没有分镜，先重生成或补分镜", "校验");
    }

    stage = "检查工具";
    progress("检查 ffmpeg");
    let ffmpegVersion: string;
    try {
      ffmpegVersion = await readFfmpegVersion(ffmpeg);
    } catch (error) {
      throw new RenderError(
        `本机没有可用的 ffmpeg，无法合成：${errorMessage(error)}。安装 ffmpeg 或设置 FFMPEG_PATH 后重试。`,
        stage,
      );
    }

    // 1. 配音：逐段合成，实测时长作为画面与字幕的主时钟。
    stage = "配音";
    const timings: RenderAudioTiming[] = [];
    const segmentReports: VideoRenderReport["segments"] = [];
    for (const [position, segment] of script.segments.entries()) {
      progress(`配音 ${position + 1}/${script.segments.length}：${segment.section}`);
      const stem = `seg-${pad(position + 1)}`;
      let result;
      try {
        result = await synthesizeSpeech(segment.line, audioDir, stem, ttsOptions);
      } catch (error) {
        throw new RenderError(
          `第 ${segment.index} 段配音失败：${errorMessage(error)}`,
          stage,
        );
      }
      const plannedSec = Math.max(0.2, segment.endSec - segment.startSec);
      timings.push({
        index: segment.index,
        durationSec: result.durationSec,
        engine: result.engine,
      });
      segmentReports.push({
        index: segment.index,
        engine: result.engine,
        plannedSec: round(plannedSec),
        durationSec: round(result.durationSec),
        driftSec: round(Math.abs(result.durationSec - plannedSec)),
      });
    }

    // 2. 时间线：以音频为准定每镜时长；差 > 0.5 秒时重排字幕。
    stage = "时间线";
    progress("对齐字幕与画面时间码");
    let timeline: RenderTimeline;
    try {
      timeline = planRenderTimeline(script, timings);
    } catch (error) {
      throw new RenderError(`时间线计算失败：${errorMessage(error)}`, stage);
    }

    const warnings: string[] = [];
    const retimedSegments = segmentReports.filter(
      (segment) => Math.abs(segment.durationSec - segment.plannedSec) > 0.5,
    );
    if (timeline.retimed) {
      warnings.push(
        `配音与脚本时间码最大差 ${timeline.maxDriftSec.toFixed(2)} 秒（第 ${retimedSegments
          .map((segment) => segment.index)
          .join("、")} 段），字幕已按实测音频重排`,
      );
    }
    if (segmentReports.some((segment) => segment.engine === "sapi")) {
      warnings.push("部分段落用了 Windows SAPI 离线配音，音质比 edge-tts 朴素");
    }

    // 3. 画面：知识包视觉图优先；缺图用渐变占位，画面上方标注。
    stage = "画面";
    const usableVisuals: RenderImageAsset[] = [];
    for (const asset of visuals) {
      if (visualAbsolutePath(rootDir, asset.path)) usableVisuals.push(asset);
    }
    const shots = planRenderShots(timeline.segments, storyboard, usableVisuals);
    const placeholders = shots.filter((shot) => shot.placeholder);
    if (placeholders.length > 0) {
      warnings.push(
        `${placeholders.length}/${shots.length} 镜没有可用视觉图，已用渐变占位，并在画面上方标注「素材占位」`,
      );
    }
    if (usableVisuals.length === 0 && job.sourceKind === "pack") {
      warnings.push(
        "这个知识包还没有配图；先在自媒体运营生成配图，再重新合成会更接近可发布画面",
      );
    }

    const clipFiles: string[] = [];
    for (const shot of shots) {
      progress(`生成画面 ${shot.shot}/${shots.length}`);
      const clipFile = path.join(clipDir, `shot-${pad(shot.shot)}.mp4`);
      const duration = shot.durationSec.toFixed(3);
      const args = ["-y"];
      let videoFilter: string | null = null;
      if (shot.image) {
        const absolute = visualAbsolutePath(rootDir, shot.image);
        if (!absolute) {
          throw new RenderError(`第 ${shot.shot} 镜的图片读不到：${shot.image}`, stage);
        }
        if (isVideoVisual(shot.image)) {
          // 本地录屏素材：循环 / 截断到本镜时长，铺满竖屏画面。
          args.push("-stream_loop", "-1", "-t", duration, "-i", absolute);
          videoFilter =
            `[0:v]scale=${RENDER_WIDTH}:${RENDER_HEIGHT}:force_original_aspect_ratio=increase,` +
            `crop=${RENDER_WIDTH}:${RENDER_HEIGHT},format=yuv420p[v]`;
        } else {
          args.push(
            "-loop",
            "1",
            "-framerate",
            String(RENDER_FPS),
            "-t",
            duration,
            "-i",
            absolute,
          );
          // 竖屏化：完整图片居中，空白处用同一张图放大模糊填充，避免裁掉标题。
          videoFilter =
            `[0:v]scale=${RENDER_WIDTH}:${RENDER_HEIGHT}:force_original_aspect_ratio=increase,` +
            `crop=${RENDER_WIDTH}:${RENDER_HEIGHT},boxblur=24:2,eq=brightness=-0.08[bg];` +
            `[0:v]scale=${RENDER_WIDTH}:${RENDER_HEIGHT}:force_original_aspect_ratio=decrease[fg];` +
            `[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]`;
        }
      } else {
        const [c0, c1] = placeholderColors(shot.shot);
        args.push(
          "-f",
          "lavfi",
          "-i",
          `gradients=s=${RENDER_WIDTH}x${RENDER_HEIGHT}:c0=${c0}:c1=${c1}:x0=0:y0=0:x1=${RENDER_WIDTH}:y1=${RENDER_HEIGHT}:d=${duration}:r=${RENDER_FPS}`,
        );
      }
      if (videoFilter) {
        args.push("-filter_complex", videoFilter, "-map", "[v]");
      } else {
        args.push("-vf", "format=yuv420p");
      }
      args.push(
        "-r",
        String(RENDER_FPS),
        "-frames:v",
        String(shot.frames),
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
        clipFile,
      );
      const result = await runCommand(ffmpeg, args, { timeoutMs: 300_000, cwd: renderDir });
      if (result.code !== 0) {
        throw new RenderError(
          `第 ${shot.shot} 镜画面生成失败：${lastLine(result.stderr) || `ffmpeg 退出码 ${result.code}`}`,
          stage,
        );
      }
      clipFiles.push(clipFile);
    }

    stage = "拼接画面";
    progress("拼接分镜");
    const concatList = path.join(renderDir, "concat.txt");
    writeFileSync(concatList, `${clipFiles.map(concatFileLine).join("\n")}\n`, "utf8");
    const videoFile = path.join(renderDir, "video.mp4");
    const concatArgs = [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatList,
      "-c",
      "copy",
      videoFile,
    ];
    let concatResult = await runCommand(ffmpeg, concatArgs, {
      timeoutMs: 300_000,
      cwd: renderDir,
    });
    if (concatResult.code !== 0) {
      // 个别图片源的时间基准不同，copy 拼不起来时重编码一次，不直接失败。
      concatResult = await runCommand(
        ffmpeg,
        [
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          concatList,
          "-r",
          String(RENDER_FPS),
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "22",
          "-pix_fmt",
          "yuv420p",
          videoFile,
        ],
        { timeoutMs: 600_000, cwd: renderDir },
      );
    }
    if (concatResult.code !== 0) {
      throw new RenderError(
        `分镜拼接失败：${lastLine(concatResult.stderr) || "ffmpeg 退出码非 0"}`,
        stage,
      );
    }

    // 4. 音轨：逐段补 / 裁到整帧时长，拼接后做一次响度归一化。
    stage = "音轨";
    progress("拼接并归一化音轨");
    const audioInputs = timings.map((timing, position) => {
      const candidates = [
        path.join(audioDir, `seg-${pad(position + 1)}.mp3`),
        path.join(audioDir, `seg-${pad(position + 1)}.wav`),
      ];
      return candidates.find((file) => existsSync(file)) ?? candidates[0]!;
    });
    const audioFilters = timeline.segments.map((segment, position) => {
      const duration = segment.clipSec.toFixed(3);
      return `[${position}:a]apad=whole_dur=${duration},atrim=0:${duration},aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${position}]`;
    });
    const concatInputs = timeline.segments.map((_, position) => `[a${position}]`).join("");
    const filterComplex = `${audioFilters.join(";")};${concatInputs}concat=n=${timeline.segments.length}:v=0:a=1[c];[c]loudnorm=I=-16:TP=-1.5:LRA=11[aout]`;
    const audioFile = path.join(renderDir, "audio.m4a");
    const audioArgs = [
      "-y",
      ...audioInputs.flatMap((file) => ["-i", file]),
      "-filter_complex",
      filterComplex,
      "-map",
      "[aout]",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-t",
      timeline.durationSec.toFixed(3),
      "-movflags",
      "+faststart",
      audioFile,
    ];
    const audioResult = await runCommand(ffmpeg, audioArgs, {
      timeoutMs: 300_000,
      cwd: renderDir,
    });
    if (audioResult.code !== 0) {
      throw new RenderError(
        `音轨生成失败：${lastLine(audioResult.stderr) || "ffmpeg 退出码非 0"}`,
        stage,
      );
    }

    // 5. 字幕：ASS 烧进画面；同时留一份与成片同时间码的 SRT。
    stage = "字幕";
    progress("生成并烧入字幕");
    const ass = buildAss(timeline, {
      placeholders: placeholders.map((shot) => ({
        shot: shot.shot,
        startSec: shot.startSec,
        endSec: shot.endSec,
        visual: shot.visual,
      })),
    });
    writeFileSync(path.join(renderDir, "subtitles.ass"), ass, "utf8");
    writeFileSync(path.join(renderDir, "subtitles.render.srt"), buildSrt(timeline.cues), "utf8");

    stage = "合轨";
    progress("合成成片");
    const finalFile = path.join(outDir, "final.mp4");
    const mergeArgs = [
      "-y",
      "-i",
      videoFile,
      "-i",
      audioFile,
      "-vf",
      "drawbox=x=0:y=ih-520:w=iw:h=520:color=black@0.72:t=fill,subtitles=subtitles.ass",
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "copy",
      "-movflags",
      "+faststart",
      "-shortest",
      finalFile,
    ];
    const mergeResult = await runCommand(ffmpeg, mergeArgs, {
      timeoutMs: 900_000,
      cwd: renderDir,
    });
    if (mergeResult.code !== 0) {
      throw new RenderError(
        `烧字幕 / 合轨失败：${lastLine(mergeResult.stderr) || "ffmpeg 退出码非 0"}`,
        stage,
      );
    }

    stage = "校验成片";
    progress("校验成片时长与分辨率");
    const probe = await probeVideoFile(finalFile, ffprobe);
    if (probe.width !== RENDER_WIDTH || probe.height !== RENDER_HEIGHT) {
      throw new RenderError(
        `成片分辨率 ${probe.width}×${probe.height}，不是 ${RENDER_WIDTH}×${RENDER_HEIGHT}`,
        stage,
      );
    }
    if (Math.abs(probe.durationSec - timeline.durationSec) > 1) {
      throw new RenderError(
        `成片时长 ${probe.durationSec.toFixed(2)} 秒，与音轨 ${timeline.durationSec.toFixed(2)} 秒差太多`,
        stage,
      );
    }
    if (!probe.audioCodec) {
      throw new RenderError("成片没有音轨，不能算成功", stage);
    }
    if (probe.bytes < 10_000) {
      throw new RenderError(`成片只有 ${probe.bytes} 字节，疑似损坏`, stage);
    }

    const finishedAt = new Date().toISOString();
    const ttsEngines = new Set(segmentReports.map((segment) => segment.engine));
    const ttsEngine: VideoTtsEngine | "mixed" =
      ttsEngines.size === 1 ? [...ttsEngines][0]! : "mixed";
    const firstEngine = segmentReports[0]?.engine;
    const ttsVoice =
      firstEngine === "sapi"
        ? (ttsOptions.sapiVoice ?? process.env.VIDEO_TTS_SAPI_VOICE?.trim() ?? "Microsoft Huihui Desktop")
        : (ttsOptions.edgeVoice ?? process.env.VIDEO_TTS_VOICE?.trim() ?? "zh-CN-XiaoxiaoNeural");

    report = {
      version: 1,
      ffmpeg: ffmpegVersion,
      ttsEngine,
      ttsVoice,
      segments: segmentReports,
      sync: {
        mode: timeline.syncMode,
        maxDriftSec: timeline.maxDriftSec,
        retimed: timeline.retimed,
      },
      shots: shots.map((shot) => ({
        shot: shot.shot,
        source: shot.placeholder
          ? "placeholder"
          : shot.image && isVideoVisual(shot.image)
            ? "recording"
            : "episode-visual",
        image: shot.image,
        durationSec: shot.durationSec,
        frames: shot.frames,
      })),
      placeholders: placeholders.length,
      subtitleCount: timeline.cues.length,
      warnings,
      files: {
        final: toPosix(path.relative(rootDir, finalFile)),
        video: toPosix(path.relative(rootDir, videoFile)),
        audio: toPosix(path.relative(rootDir, audioFile)),
        subtitles: toPosix(path.relative(rootDir, path.join(renderDir, "subtitles.ass"))),
      },
      output: {
        bytes: probe.bytes,
        durationSec: round(probe.durationSec),
        width: probe.width,
        height: probe.height,
        fps: round(probe.fps || RENDER_FPS, 2),
      },
      startedAt,
      finishedAt,
    };

    writeFileSync(
      path.join(renderDir, "report.json"),
      `${JSON.stringify(report, null, 2)}\n`,
      "utf8",
    );

    progress("成片完成");
    return {
      finalRelativePath: toPosix(path.relative(rootDir, finalFile)),
      finalAbsolutePath: finalFile,
      report,
    };
  } catch (error) {
    const message = errorMessage(error);
    const failure = {
      stage,
      message,
      startedAt,
      failedAt: new Date().toISOString(),
      kept: toPosix(path.relative(rootDir, renderDir)),
    };
    try {
      writeFileSync(
        path.join(renderDir, "failure.json"),
        `${JSON.stringify(failure, null, 2)}\n`,
        "utf8",
      );
    } catch {
      // 连失败摘要都写不下时仍然把原因抛给上层。
    }
    if (error instanceof RenderError) throw error;
    throw new RenderError(`[${stage}] ${message}`, stage);
  }
}

/** 把分镜计划转成页面可读的简短说明（不落库）。 */
export function describeShots(shots: RenderShotPlan[]): string {
  return shots
    .map((shot) => `#${shot.shot} ${shot.placeholder ? "渐变占位" : shot.imageKind ?? "图片"}`)
    .join(" · ");
}
