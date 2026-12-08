import type {
  VideoScriptPayload,
  VideoScriptSegment,
  VideoStoryboardPayload,
  VideoSubtitleLine,
} from "./types";

/**
 * 本地成片合成的时间线计算（ADR-103）。
 *
 * 这里只做纯计算：音频实测时长 → 分镜与字幕时间码 → ASS / SRT 文本。
 * 不调用 ffmpeg、不读写数据库，方便单测。
 *
 * 规则：
 * - 每个分镜的时长以对应音频实测时长为准，按 30fps 取整到整帧；
 * - 音频与脚本时间码最大差 ≤ 0.5 秒时保留脚本节奏，> 0.5 秒时以音频为准
 *   重排字幕；
 * - 烧进画面的字幕单行不超过 16 个汉字。
 */

export const RENDER_FPS = 30;
export const RENDER_WIDTH = 1080;
export const RENDER_HEIGHT = 1920;
export const SUBTITLE_MAX_LINE_CHARS = 16;
export const SUBTITLE_DRIFT_RETIME_SEC = 0.5;

export interface RenderAudioTiming {
  index: number;
  durationSec: number;
  /** edge-tts / sapi；只用于报告。 */
  engine: "edge-tts" | "sapi";
}

export interface RenderTimelineSegment {
  index: number;
  section: string;
  line: string;
  plannedStartSec: number;
  plannedEndSec: number;
  plannedSec: number;
  audioSec: number;
  clipSec: number;
  frames: number;
  startSec: number;
  endSec: number;
  driftSec: number;
}

export interface RenderSubtitleCue {
  index: number;
  text: string;
  startSec: number;
  endSec: number;
  segmentIndex: number | null;
}

export interface RenderTimeline {
  segments: RenderTimelineSegment[];
  cues: RenderSubtitleCue[];
  durationSec: number;
  maxDriftSec: number;
  syncMode: "audio" | "script";
  retimed: boolean;
}

export interface RenderImageAsset {
  /** 仓库相对路径或绝对路径。 */
  path: string;
  /** cover / flow / data 等，用于排序与报告。 */
  kind: string;
}

export interface RenderShotPlan {
  shot: number;
  segmentIndex: number;
  visual: string;
  durationSec: number;
  frames: number;
  startSec: number;
  endSec: number;
  /** null 表示没有可用图片，用渐变占位。 */
  image: string | null;
  imageKind: string | null;
  placeholder: boolean;
}

export class RenderTimelineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderTimelineError";
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundSec(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** 按标点优先、硬切兜底把字幕拆成每行不超过 maxChars。 */
export function wrapSubtitleLines(text: string, maxChars = SUBTITLE_MAX_LINE_CHARS): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  if (maxChars <= 0) return [normalized];
  if (normalized.length <= maxChars) return [normalized];

  const hardBreaks = new Set(["，", "。", "！", "？", "；", "：", "、", ",", ".", "!", "?", ";", ":", " "]);
  const lines: string[] = [];
  let rest = normalized;

  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    let cut = -1;
    // 从后往前找标点，至少保留 60% 的行宽，避免切出太短的一行。
    for (let index = window.length - 1; index >= Math.floor(maxChars * 0.6); index -= 1) {
      if (hardBreaks.has(window[index]!)) {
        cut = index + 1;
        break;
      }
    }
    if (cut <= 0) cut = maxChars;
    const line = rest.slice(0, cut).trim();
    if (line) lines.push(line);
    rest = rest.slice(cut).trim();
  }
  if (rest) lines.push(rest);
  return lines;
}

function findSegmentForTime(
  segments: RenderTimelineSegment[],
  startSec: number,
): RenderTimelineSegment | null {
  if (segments.length === 0) return null;
  for (const segment of segments) {
    if (startSec >= segment.plannedStartSec && startSec < segment.plannedEndSec) {
      return segment;
    }
  }
  // 落在最后一个段落末尾或时间码边界时，归到最近的一段。
  let nearest = segments[0]!;
  let best = Number.POSITIVE_INFINITY;
  for (const segment of segments) {
    const distance = Math.min(
      Math.abs(startSec - segment.plannedStartSec),
      Math.abs(startSec - segment.plannedEndSec),
    );
    if (distance < best) {
      best = distance;
      nearest = segment;
    }
  }
  return nearest;
}

function scriptModeCues(
  subtitles: VideoSubtitleLine[],
  segments: RenderTimelineSegment[],
): RenderSubtitleCue[] {
  const cues: RenderSubtitleCue[] = [];
  for (const line of subtitles) {
    const segment = findSegmentForTime(segments, line.startSec);
    if (!segment) continue;
    const offset = line.startSec - segment.plannedStartSec;
    const duration = Math.max(0.2, line.endSec - line.startSec);
    const latestStart = Math.max(segment.startSec, segment.endSec - 0.2);
    const start = clamp(segment.startSec + offset, segment.startSec, latestStart);
    const end = Math.min(segment.endSec, Math.max(start + 0.2, start + duration));
    if (end - start < 0.15) continue;
    cues.push({
      index: cues.length + 1,
      text: line.text,
      startSec: roundSec(start),
      endSec: roundSec(end),
      segmentIndex: segment.index,
    });
  }
  return cues;
}

function audioModeCues(
  subtitles: VideoSubtitleLine[],
  segments: RenderTimelineSegment[],
): RenderSubtitleCue[] {
  const groups = new Map<number, VideoSubtitleLine[]>();
  for (const line of subtitles) {
    const segment = findSegmentForTime(segments, line.startSec);
    if (!segment) continue;
    const list = groups.get(segment.index) ?? [];
    list.push(line);
    groups.set(segment.index, list);
  }

  const cues: RenderSubtitleCue[] = [];
  for (const segment of segments) {
    const lines = groups.get(segment.index) ?? [];
    if (lines.length === 0) continue;
    const weights = lines.map((line) => Math.max(0.3, line.endSec - line.startSec));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const available = Math.max(0.2, segment.endSec - segment.startSec);
    let cursor = segment.startSec;
    lines.forEach((line, position) => {
      const isLast = position === lines.length - 1;
      const share = (weights[position]! / totalWeight) * available;
      const end = isLast ? segment.endSec : Math.min(segment.endSec, cursor + share);
      cues.push({
        index: cues.length + 1,
        text: line.text,
        startSec: roundSec(cursor),
        endSec: roundSec(Math.max(cursor + 0.15, end)),
        segmentIndex: segment.index,
      });
      cursor = end;
    });
  }
  return cues;
}

/** 没有字幕稿时，从口播段落拆出短句，按段落时长均分。 */
function fallbackCues(segments: RenderTimelineSegment[]): RenderSubtitleCue[] {
  const cues: RenderSubtitleCue[] = [];
  for (const segment of segments) {
    const lines = wrapSubtitleLines(segment.line);
    if (lines.length === 0) continue;
    const available = Math.max(0.2, segment.endSec - segment.startSec);
    const share = available / lines.length;
    lines.forEach((text, position) => {
      const start = segment.startSec + share * position;
      const end = position === lines.length - 1 ? segment.endSec : start + share;
      cues.push({
        index: cues.length + 1,
        text,
        startSec: roundSec(start),
        endSec: roundSec(end),
        segmentIndex: segment.index,
      });
    });
  }
  return cues;
}

/**
 * 把脚本、分镜与音频实测时长合成一条可执行时间线。
 *
 * 段落数量以脚本 `segments` 为准；`audio` 按 index 对应。缺音频、时长为 0
 * 或负数时直接抛错，不猜一个时长糊过去。
 */
export function planRenderTimeline(
  script: VideoScriptPayload,
  audio: RenderAudioTiming[],
): RenderTimeline {
  if (script.segments.length === 0) {
    throw new RenderTimelineError("脚本没有口播段落，不能合成");
  }
  const audioByIndex = new Map(audio.map((item) => [item.index, item]));
  const segments: RenderTimelineSegment[] = [];
  let cursor = 0;
  let maxDrift = 0;

  for (const source of script.segments) {
    const timing = audioByIndex.get(source.index);
    if (!timing || !Number.isFinite(timing.durationSec) || timing.durationSec <= 0) {
      throw new RenderTimelineError(`第 ${source.index} 段没有可用的配音时长`);
    }
    const plannedSec = Math.max(0.2, source.endSec - source.startSec);
    const frames = Math.max(1, Math.round(timing.durationSec * RENDER_FPS));
    const clipSec = frames / RENDER_FPS;
    const driftSec = Math.abs(timing.durationSec - plannedSec);
    maxDrift = Math.max(maxDrift, driftSec);
    segments.push({
      index: source.index,
      section: source.section,
      line: source.line,
      plannedStartSec: source.startSec,
      plannedEndSec: source.endSec,
      plannedSec: roundSec(plannedSec),
      audioSec: roundSec(timing.durationSec),
      clipSec: roundSec(clipSec),
      frames,
      startSec: roundSec(cursor),
      endSec: roundSec(cursor + clipSec),
      driftSec: roundSec(driftSec),
    });
    cursor += clipSec;
  }

  const retimed = maxDrift > SUBTITLE_DRIFT_RETIME_SEC;
  const cues = script.subtitles.length > 0
    ? retimed
      ? audioModeCues(script.subtitles, segments)
      : scriptModeCues(script.subtitles, segments)
    : fallbackCues(segments);

  return {
    segments,
    cues: cues.map((cue, position) => ({ ...cue, index: position + 1 })),
    durationSec: roundSec(cursor),
    maxDriftSec: roundSec(maxDrift),
    syncMode: retimed ? "audio" : "script",
    retimed,
  };
}

/**
 * 分镜取图：知识包视觉图按顺序循环，缺图时该镜用渐变占位。
 * 画面顺序跟口播段落走，每镜时长 = 对应音频时长。
 */
export function planRenderShots(
  segments: RenderTimelineSegment[],
  storyboard: VideoStoryboardPayload | null,
  assets: RenderImageAsset[],
): RenderShotPlan[] {
  const usable = assets.filter((asset) => asset.path.trim().length > 0);
  return segments.map((segment, position) => {
    const shot = storyboard?.shots[position];
    const asset = usable.length > 0 ? usable[position % usable.length]! : null;
    return {
      shot: position + 1,
      segmentIndex: segment.index,
      visual: shot?.visual?.trim() || segment.section || segment.line.slice(0, 20),
      durationSec: segment.clipSec,
      frames: segment.frames,
      startSec: segment.startSec,
      endSec: segment.endSec,
      image: asset?.path ?? null,
      imageKind: asset?.kind ?? null,
      placeholder: asset === null,
    };
  });
}

/** 占位渐变的两组颜色，按镜号轮换，保证同一条视频内不刺眼也不单调。 */
const PLACEHOLDER_COLORS: [string, string][] = [
  ["0x1f2937", "0x0f172a"],
  ["0x312e81", "0x111827"],
  ["0x164e63", "0x0f172a"],
  ["0x3f1d38", "0x111827"],
];

export function placeholderColors(shot: number): [string, string] {
  return PLACEHOLDER_COLORS[(Math.max(1, shot) - 1) % PLACEHOLDER_COLORS.length]!;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "／")
    .replace(/\{/g, "（")
    .replace(/\}/g, "）")
    .trim();
}

export function formatAssTime(totalSeconds: number): string {
  const centiseconds = Math.max(0, Math.round(totalSeconds * 100));
  const hours = Math.floor(centiseconds / 360000);
  const minutes = Math.floor((centiseconds % 360000) / 6000);
  const seconds = Math.floor((centiseconds % 6000) / 100);
  const cs = centiseconds % 100;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function formatSrtTime(totalSeconds: number): string {
  const milliseconds = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1000);
  const ms = milliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export interface BuildAssOptions {
  /** 素材占位提示，按镜号写；没有占位时传空数组。 */
  placeholders?: { shot: number; startSec: number; endSec: number; visual: string }[];
  fontName?: string;
}

/**
 * 生成烧进画面的 ASS：底部安全区、白字黑描边、单行 ≤ 16 字。
 * 占位镜在画面上方加一行灰色提示，便于一眼看出哪里缺图。
 */
export function buildAss(timeline: RenderTimeline, options: BuildAssOptions = {}): string {
  const fontName = options.fontName ?? "Noto Sans SC";
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${RENDER_WIDTH}`,
    `PlayResY: ${RENDER_HEIGHT}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${fontName},64,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,3,1,2,80,80,320,1`,
    `Style: Placeholder,${fontName},34,&H00B8C0C8,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,8,60,60,110,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events: string[] = [];
  for (const cue of timeline.cues) {
    const lines = wrapSubtitleLines(cue.text).map(escapeAssText).filter(Boolean);
    if (lines.length === 0) continue;
    events.push(
      `Dialogue: 0,${formatAssTime(cue.startSec)},${formatAssTime(cue.endSec)},Default,,0,0,0,,${lines.join("\\N")}`,
    );
  }
  for (const item of options.placeholders ?? []) {
    const visual = escapeAssText(item.visual).slice(0, 24) || "缺图";
    events.push(
      `Dialogue: 1,${formatAssTime(item.startSec)},${formatAssTime(item.endSec)},Placeholder,,0,0,0,,素材占位 · ${visual}`,
    );
  }

  return `${header.join("\n")}\n${events.join("\n")}\n`;
}

export function buildSrt(cues: RenderSubtitleCue[]): string {
  return `${cues
    .map(
      (cue, position) =>
        `${position + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text}`,
    )
    .join("\n\n")}\n`;
}

/** 供页面与测试复用：脚本段落原始时间码。 */
export function segmentLines(script: VideoScriptPayload): VideoScriptSegment[] {
  return script.segments;
}
