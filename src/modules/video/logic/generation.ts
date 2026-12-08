import type { VideoPlatformId } from "@/lib/video";
import { VIDEO_PLATFORM_LABEL } from "@/lib/video";
import { isVideoMaterialKind } from "@/lib/video";
import type { AppDatabase } from "@/server/db/client";
import { createAssetAi, parseModelJson, type AssetAiDeps } from "@/shared/contracts/asset-ai";
import { getVideoStructurePromptContext } from "@/shared/contracts/structure-templates";

import type {
  VideoMaterialItem,
  VideoScriptPayload,
  VideoScriptSegment,
  VideoStoryboardPayload,
  VideoStoryboardShot,
  VideoSubtitleLine,
} from "./types";

/**
 * 视频脚本 / 分镜生成（ADR-099）。
 *
 * 只拿已通过审核的来源（生成知识包或 approved 需求）与同平台视频结构模板，
 * 交给现有模型客户端。模型不可用、输出不是 JSON、缺关键字段时返回失败原因，
 * 不补写内容、不编数字。时间码由服务端按段落时长统一计算，模型只给段落与
 * 分镜，不给毫秒时间码，避免模型时间码与字幕对不上。
 */

export interface VideoSourceContent {
  kind: "pack" | "demand";
  id: string;
  title: string;
  topicText: string;
  bodyMarkdown: string;
}

export interface VideoGenerationSuccess {
  status: "ok";
  script: VideoScriptPayload;
  storyboard: VideoStoryboardPayload;
  checks: string[];
  warnings: string[];
  structureTemplateIds: string[];
  model: string;
}

export interface VideoGenerationFailure {
  status: "failed";
  reason: string;
  structureTemplateIds: string[];
  model: string | null;
}

export type VideoGenerationOutcome = VideoGenerationSuccess | VideoGenerationFailure;

const MAX_BODY_CHARS = 6000;
const MAX_TITLE_CANDIDATES = 3;
const MIN_TITLE_CHARS = 2;
const MAX_TITLE_CHARS = 30;
const MAX_SEGMENTS = 24;
const MAX_SUBTITLES = 80;
const MAX_SHOTS = 30;
const MAX_MATERIALS = 40;
const MAX_HASHTAGS = 8;
const GENERATION_MAX_TOKENS = 4000;

const SYSTEM_PROMPT = [
  "你是中文短视频编导，负责把一份已有素材整理成可以直接开拍的短视频脚本与分镜。",
  "事实不能动：素材里的每一步、数字、判断和注意事项都要保留；不要编造案例、经历、数据、出处或平台规则。素材没写的，不要补。",
  "如果素材不足以撑满目标时长，宁可写得更短、更保守，也不要凑时长。",
  "",
  "写法：",
  "1. 开头 3 秒先给一个具体钩子：问题、反差、结果或数字，直接进入读者面对的场景。",
  "2. 口播按段落组织，每段只做一件事；段落之间自然承接，不写“首先 / 其次 / 最后”这类播报腔。",
  "3. 字幕逐行短句，一行尽量不超过 18 个字；按口播顺序，不重复标语。",
  "4. 分镜按镜头拆：每个镜头写清画面内容与需要的素材（出镜 / 录屏 / 配图 / 文字卡 / B-roll）。",
  "5. 素材清单只列需要准备的东西，不假设已经存在；没有的素材写清“待补”。",
  "6. 不用 Markdown、代码块、方括号标注、破折号或口号式结尾。",
  "7. 如果给了「视频结构要求」，按时长、钩子类型、分镜数与段落顺序组织；它只描述结构，不是要抄的内容。",
  "",
  "平台语气：",
  "- 抖音：开头更快，句子更短，动作更具体。",
  "- 视频号：语气稳，少夸张，适合讲清一个判断。",
  "- 小红书：像分享自己的做法，具体、可照做。",
  "- B站：可以多讲一层原因和过程，信息密度高一些。",
  "",
  "只输出一个 JSON 对象，不要 Markdown 代码块、解释或前后缀。",
  '输出格式：{"titleCandidates":["标题1","标题2","标题3"],"hook3s":"3 秒钩子","script":[{"section":"钩子","line":"口播","durationSec":5}],"subtitles":[{"text":"字幕","durationSec":2}],"storyboard":[{"durationSec":3,"visual":"画面","material":"素材"}],"materials":[{"kind":"image"|"video"|"tts"|"bgm"|"other","label":"素材名","note":"备注"}],"coverText":"封面文案","hashtags":["话题"],"estimatedDurationSec":45}',
  "titleCandidates 必须 3 个；script 至少 2 段；storyboard 至少 1 个镜头；hashtags 0-8 个。",
].join("\n");

function platformHint(platform: VideoPlatformId): string {
  const hints: Record<VideoPlatformId, string> = {
    douyin: "目标平台是抖音：前 3 秒要快，口播短句为主。",
    wechat_channels: "目标平台是视频号：语气稳，讲清一个判断即可。",
    xiaohongshu: "目标平台是小红书：像分享自己的做法，步骤可照做。",
    bilibili: "目标平台是 B站：可以多讲一层原因与过程。",
  };
  return hints[platform];
}

export function buildVideoGenerationPrompt(
  source: VideoSourceContent,
  platform: VideoPlatformId,
  structurePrompt: string,
): { system: string; user: string } {
  const body = source.bodyMarkdown.replace(/\r\n/g, "\n").trim().slice(0, MAX_BODY_CHARS);
  const user = [
    `平台：${VIDEO_PLATFORM_LABEL[platform]}`,
    platformHint(platform),
    `来源标题：${source.title}`,
    source.topicText ? `主题：${source.topicText}` : "",
    structurePrompt ? `视频结构要求：\n${structurePrompt}` : "视频结构要求：（本次没有启用中的视频模板）",
    "",
    "素材正文：",
    body || "（这份来源只有题目，没有正文；请只围绕题目写出保守、可执行的做法，不要编造事实。）",
  ]
    .filter(Boolean)
    .join("\n");
  return { system: SYSTEM_PROMPT, user };
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveInt(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = Math.round(number);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

export function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function withTimecode<T extends { startSec: number; endSec: number }>(
  item: T,
): T & { start: string; end: string } {
  return { ...item, start: formatTimecode(item.startSec), end: formatTimecode(item.endSec) };
}

/** 按标点与长度切字幕；不改变原文，只决定断行。 */
export function splitSubtitleChunks(text: string, maxChars = 18): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const pieces = clean
    .split(/(?<=[。！？!?；;，,、])/u)
    .map((piece) => piece.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  for (const piece of pieces.length > 0 ? pieces : [clean]) {
    if (piece.length <= maxChars) {
      chunks.push(piece);
      continue;
    }
    for (let index = 0; index < piece.length; index += maxChars) {
      chunks.push(piece.slice(index, index + maxChars));
    }
  }
  return chunks;
}

function allocateDurations(weights: number[], total: number): number[] {
  const safeTotal = Math.max(1, Math.round(total));
  // 字幕条数多于总秒数时，整数秒不够分；改用小数秒，SRT 仍能写毫秒，
  // 总时长与最后一条的结束时间保持一致。
  if (weights.length > safeTotal) {
    const each = safeTotal / weights.length;
    return weights.map(() => each);
  }
  const totalWeight = weights.reduce((sum, item) => sum + Math.max(0.1, item), 0);
  const durations = weights.map((weight) =>
    Math.max(1, Math.round((Math.max(0.1, weight) / totalWeight) * safeTotal)),
  );
  // 四舍五入后可能多 1–2 秒；从最长的一段里扣回来，保证总时长一致。
  let diff = durations.reduce((sum, item) => sum + item, 0) - safeTotal;
  while (diff > 0) {
    const index = durations.indexOf(Math.max(...durations));
    if (durations[index] <= 1) break;
    durations[index] -= 1;
    diff -= 1;
  }
  while (diff < 0) {
    const index = durations.indexOf(Math.max(...durations));
    durations[index] += 1;
    diff += 1;
  }
  return durations;
}

interface NormalizedSubtitles {
  subtitles: VideoSubtitleLine[];
  warnings: string[];
}

function normalizeSubtitles(
  raw: unknown,
  segments: VideoScriptSegment[],
  totalDurationSec: number,
): NormalizedSubtitles {
  const warnings: string[] = [];
  const list = Array.isArray(raw) ? raw.slice(0, MAX_SUBTITLES) : [];
  const items: { text: string; weight: number }[] = [];
  for (const entry of list) {
    if (typeof entry === "string") {
      const text = cleanText(entry, 60);
      if (text) items.push({ text, weight: text.length });
      continue;
    }
    if (!isRecord(entry)) continue;
    const text = cleanText(entry.text, 60);
    if (!text) continue;
    const duration = positiveInt(entry.durationSec, 1, 30);
    items.push({ text, weight: duration ?? text.length });
  }

  if (items.length === 0) {
    warnings.push("模型没有给字幕，已按口播逐行拆分");
    for (const segment of segments) {
      for (const chunk of splitSubtitleChunks(segment.line)) {
        items.push({ text: chunk, weight: chunk.length });
      }
    }
  }

  const durations = allocateDurations(
    items.map((item) => item.weight),
    totalDurationSec,
  );
  let cursor = 0;
  const subtitles: VideoSubtitleLine[] = items.map((item, index) => {
    const startSec = cursor;
    const endSec = Math.min(totalDurationSec, cursor + durations[index]);
    cursor = endSec;
    return withTimecode({
      index: index + 1,
      text: item.text,
      startSec,
      endSec,
    });
  });
  return { subtitles, warnings };
}

function materialPath(kind: string, index: number): string {
  const extension =
    kind === "image"
      ? "png"
      : kind === "video"
        ? "mp4"
        : kind === "tts" || kind === "bgm"
          ? "mp3"
          : "bin";
  return `materials/${String(index + 1).padStart(2, "0")}-${kind}.${extension}`;
}

function normalizeMaterials(
  raw: unknown,
  shots: VideoStoryboardShot[],
): VideoMaterialItem[] {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_MATERIALS) : [];
  const items: VideoMaterialItem[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const kind = isVideoMaterialKind(entry.kind) ? entry.kind : "other";
    const label = cleanText(entry.label, 60);
    if (!label) continue;
    const note = cleanText(entry.note, 120) || null;
    items.push({
      id: `m${String(items.length + 1).padStart(2, "0")}`,
      kind,
      label,
      path: materialPath(kind, items.length),
      placeholder: true,
      note,
    });
  }

  if (items.length > 0) return items;

  // 模型没给素材清单时，只把分镜里已经写过的素材名字收成占位项，不编新素材。
  const seen = new Set<string>();
  for (const shot of shots) {
    const label = shot.material.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    items.push({
      id: `m${String(items.length + 1).padStart(2, "0")}`,
      kind: "image",
      label: label.slice(0, 60),
      path: materialPath("image", items.length),
      placeholder: true,
      note: "来自分镜的素材占位，待补文件",
    });
    if (items.length >= MAX_MATERIALS) break;
  }
  return items;
}

export class VideoGenerationFailureError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
  }
}

/**
 * 把模型输出收敛成脚本与分镜；任何关键字段缺失都抛失败，不补写内容。
 */
export function normalizeVideoGeneration(
  raw: unknown,
  options: {
    source: VideoSourceContent;
    platform: VideoPlatformId;
    model: string;
    structureTemplateIds: string[];
    generatedAt: string;
  },
): VideoGenerationSuccess {
  if (!isRecord(raw)) throw new VideoGenerationFailureError("模型返回的不是 JSON 对象");

  const titleCandidates = [
    ...new Set(
      (Array.isArray(raw.titleCandidates) ? raw.titleCandidates : [])
        .filter((item): item is string => typeof item === "string")
        .map((item) => cleanText(item, MAX_TITLE_CHARS))
        .filter((item) => item.length >= MIN_TITLE_CHARS),
    ),
  ];
  if (titleCandidates.length < MAX_TITLE_CANDIDATES) {
    throw new VideoGenerationFailureError(
      `模型只给了 ${titleCandidates.length} 个有效标题候选，需要 3 个`,
    );
  }

  const hook3s = cleanText(raw.hook3s, 80);
  if (!hook3s) throw new VideoGenerationFailureError("模型没有给 3 秒钩子");

  const scriptRaw = Array.isArray(raw.script) ? raw.script.slice(0, MAX_SEGMENTS) : [];
  const segmentsSource: { section: string; line: string; durationSec: number }[] = [];
  for (const entry of scriptRaw) {
    if (!isRecord(entry)) continue;
    const line = cleanText(entry.line, 200);
    if (!line) continue;
    const section = cleanText(entry.section, 20) || `第 ${segmentsSource.length + 1} 段`;
    const durationSec =
      positiveInt(entry.durationSec, 1, 60) ??
      Math.max(1, Math.min(15, Math.ceil(line.length / 5)));
    segmentsSource.push({ section, line, durationSec });
  }
  if (segmentsSource.length < 2) {
    throw new VideoGenerationFailureError("模型给的口播稿少于 2 段，无法成片");
  }

  let cursor = 0;
  const segments: VideoScriptSegment[] = segmentsSource.map((item, index) => {
    const startSec = cursor;
    const endSec = cursor + item.durationSec;
    cursor = endSec;
    return withTimecode({
      index: index + 1,
      section: item.section,
      line: item.line,
      startSec,
      endSec,
    });
  });
  const computedDuration = cursor;

  const modelDuration = positiveInt(raw.estimatedDurationSec, 5, 3600);
  const warnings: string[] = [];
  // 以服务端口播时间码为准；模型给的预计时长只用于对账，避免字幕与展示时长不一致。
  const estimatedDurationSec = computedDuration;
  if (modelDuration !== null) {
    if (Math.abs(modelDuration - computedDuration) / Math.max(1, computedDuration) > 0.2) {
      warnings.push(
        `模型预计 ${modelDuration} 秒，与口播时间码 ${computedDuration} 秒差得较多，已按口播为准`,
      );
    }
  }

  const storyboardRaw = Array.isArray(raw.storyboard) ? raw.storyboard.slice(0, MAX_SHOTS) : [];
  const shots: VideoStoryboardShot[] = [];
  for (const entry of storyboardRaw) {
    if (!isRecord(entry)) continue;
    const visual = cleanText(entry.visual, 120);
    if (!visual) continue;
    shots.push({
      shot: shots.length + 1,
      durationSec: positiveInt(entry.durationSec, 1, 30) ?? 3,
      visual,
      material: cleanText(entry.material, 120) || "待补素材",
    });
  }
  if (shots.length === 0) {
    throw new VideoGenerationFailureError("模型没有给可用的分镜");
  }

  const subtitlesResult = normalizeSubtitles(raw.subtitles, segments, computedDuration);
  warnings.push(...subtitlesResult.warnings);

  const coverText = cleanText(raw.coverText, 40) || hook3s.slice(0, 40);
  if (!cleanText(raw.coverText, 40)) warnings.push("模型没有给封面文案，已用 3 秒钩子代替");

  const hashtags = [
    ...new Set(
      (Array.isArray(raw.hashtags) ? raw.hashtags : [])
        .filter((item): item is string => typeof item === "string")
        .map((item) => cleanText(item.replace(/^#+/, ""), 20))
        .filter(Boolean),
    ),
  ].slice(0, MAX_HASHTAGS);

  const materials = normalizeMaterials(raw.materials, shots);
  if (materials.length === 0) warnings.push("没有可识别的素材，分镜里的素材需要人工补");

  const checks = [
    `标题候选 ${MAX_TITLE_CANDIDATES} 个`,
    `口播 ${segments.length} 段 / ${formatTimecode(computedDuration)}`,
    `字幕 ${subtitlesResult.subtitles.length} 行，时间码与口播对齐`,
    `分镜 ${shots.length} 个`,
    `素材 ${materials.length} 项`,
  ];

  return {
    status: "ok",
    script: {
      version: 1,
      sourceTitle: options.source.title,
      titleCandidates: titleCandidates.slice(0, MAX_TITLE_CANDIDATES),
      hook3s,
      segments,
      subtitles: subtitlesResult.subtitles,
      coverText,
      hashtags,
      estimatedDurationSec,
      structureTemplateIds: options.structureTemplateIds,
      model: options.model,
      generatedAt: options.generatedAt,
    },
    storyboard: { version: 1, shots, materials },
    checks,
    warnings,
    structureTemplateIds: options.structureTemplateIds,
    model: options.model,
  };
}

export interface GenerateVideoOptions extends AssetAiDeps {
  now?: Date;
}

/**
 * 跑一次生成。失败返回原因，不抛到 HTTP 层；调用方把原因写进 qa_json。
 */
export async function generateVideoContent(
  db: AppDatabase,
  ownerSub: string,
  source: VideoSourceContent,
  platform: VideoPlatformId,
  options: GenerateVideoOptions = {},
): Promise<VideoGenerationOutcome> {
  const structure = getVideoStructurePromptContext(db, ownerSub, platform);
  const structureTemplateIds = structure.templates.map((template) => template.id);

  let ai;
  try {
    ai = createAssetAi(db, options);
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : "读取模型配置失败",
      structureTemplateIds,
      model: null,
    };
  }

  if (!ai.configured) {
    return {
      status: "failed",
      reason: "尚未绑定大模型，请到「设置 → 大模型」完成配置后再生成。",
      structureTemplateIds,
      model: null,
    };
  }

  const prompt = buildVideoGenerationPrompt(source, platform, structure.prompt);
  let raw: string;
  try {
    raw = await ai.complete({
      system: prompt.system,
      user: prompt.user,
      maxTokens: GENERATION_MAX_TOKENS,
      temperature: 0.5,
    });
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : "模型调用失败",
      structureTemplateIds,
      model: ai.model,
    };
  }

  try {
    const parsed = parseModelJson(raw);
    const normalized = normalizeVideoGeneration(parsed, {
      source,
      platform,
      model: ai.model,
      structureTemplateIds,
      generatedAt: (options.now ?? new Date()).toISOString(),
    });
    if (!structure.prompt) {
      normalized.warnings.push("没有启用的视频结构模板，本次未注入结构要求");
    }
    return normalized;
  } catch (error) {
    return {
      status: "failed",
      reason:
        error instanceof VideoGenerationFailureError
          ? error.reason
          : error instanceof Error
            ? error.message
            : "模型输出无法解析",
      structureTemplateIds,
      model: ai.model,
    };
  }
}
