import type { VideoPlatformId } from "@/lib/video";
import { VIDEO_PLATFORM_LABEL } from "@/lib/video";

import type {
  VideoQaCheck,
  VideoQaReview,
  VideoScriptPayload,
  VideoStoryboardPayload,
} from "./types";

/**
 * 视频质检（ADR-100 第二期）。
 *
 * 纯规则检查，不调用模型：3 秒钩子、字速、单行字幕长度、时间码连续与重叠、
 * 总时长、素材清单、敏感 / 违禁词、平台标题与话题长度。
 *
 * 词表是本地保守清单，只用来提前拦住明显风险，不能替代平台审核。
 * 检查结果写进 video_jobs.qa_json.review；整体有一条 fail 即 qa_failed。
 */

export interface VideoPlatformLimits {
  minDurationSec: number;
  maxDurationSec: number;
  maxTitleChars: number;
  maxHashtags: number;
  maxHashtagChars: number;
  maxSubtitleChars: number;
  maxSpeechCharsPerSec: number;
}

/**
 * 平台限制取保守值。抖音 / 视频号 / 小红书 / B站 的实际上限更高，
 * 这里先按「短视频」收紧，避免生成出过长或标题过长的稿子。
 */
export const VIDEO_PLATFORM_LIMITS: Record<VideoPlatformId, VideoPlatformLimits> = {
  douyin: {
    minDurationSec: 5,
    maxDurationSec: 180,
    maxTitleChars: 30,
    maxHashtags: 5,
    maxHashtagChars: 20,
    maxSubtitleChars: 20,
    maxSpeechCharsPerSec: 5,
  },
  wechat_channels: {
    minDurationSec: 5,
    maxDurationSec: 600,
    maxTitleChars: 22,
    maxHashtags: 10,
    maxHashtagChars: 20,
    maxSubtitleChars: 20,
    maxSpeechCharsPerSec: 5,
  },
  xiaohongshu: {
    minDurationSec: 5,
    maxDurationSec: 300,
    maxTitleChars: 20,
    maxHashtags: 10,
    maxHashtagChars: 20,
    maxSubtitleChars: 18,
    maxSpeechCharsPerSec: 5,
  },
  bilibili: {
    minDurationSec: 5,
    maxDurationSec: 600,
    maxTitleChars: 80,
    maxHashtags: 12,
    maxHashtagChars: 20,
    maxSubtitleChars: 24,
    maxSpeechCharsPerSec: 5,
  },
};

/** 本地保守词表；命中不等于平台一定违规，但不该直接发。 */
export const VIDEO_SENSITIVE_WORDS = [
  "国家级",
  "世界级",
  "顶级",
  "绝无仅有",
  "100%",
  "百分百",
  "稳赚",
  "零风险",
  "保证收益",
  "保证赚钱",
  "包治",
  "万能",
  "全网最低",
  "最便宜",
  "第一品牌",
  "绝对安全",
  "绝对有效",
  "永久有效",
  "秒杀",
  "内幕消息",
] as const;

const EPSILON = 0.01;

export function countChars(text: string): number {
  return Array.from(text.replace(/[\s​‌‍﻿]/gu, "")).length;
}

function fmtSec(value: number): string {
  return Number.isInteger(value) ? `${value} 秒` : `${value.toFixed(1)} 秒`;
}

function check(
  id: string,
  label: string,
  status: VideoQaCheck["status"],
  detail: string,
): VideoQaCheck {
  return { id, label, status, detail };
}

function speechRateCheck(script: VideoScriptPayload, limits: VideoPlatformLimits): VideoQaCheck {
  const offenders: string[] = [];
  let maxRate = 0;
  for (const segment of script.segments) {
    const duration = segment.endSec - segment.startSec;
    if (duration <= 0) {
      offenders.push(`第 ${segment.index} 段时长为 0`);
      continue;
    }
    const rate = countChars(segment.line) / duration;
    maxRate = Math.max(maxRate, rate);
    if (rate > limits.maxSpeechCharsPerSec + EPSILON) {
      offenders.push(
        `第 ${segment.index} 段 ${countChars(segment.line)} 字 / ${fmtSec(duration)} = ${rate.toFixed(1)} 字/秒`,
      );
    }
  }
  if (offenders.length > 0) {
    return check(
      "speech_rate",
      "字速 ≤ 5 字/秒",
      "fail",
      `最高 ${maxRate.toFixed(1)} 字/秒；${offenders.slice(0, 3).join("；")}`,
    );
  }
  return check(
    "speech_rate",
    "字速 ≤ 5 字/秒",
    "pass",
    `最高 ${maxRate.toFixed(1)} 字/秒`,
  );
}

function timecodeCheck(
  script: VideoScriptPayload,
  totalSec: number,
): VideoQaCheck {
  const problems: string[] = [];
  if (script.segments.length === 0) problems.push("没有口播段落");
  let previousEnd = 0;
  script.segments.forEach((segment, index) => {
    if (segment.endSec <= segment.startSec) {
      problems.push(`第 ${segment.index} 段结束时间不晚于开始时间`);
    }
    if (index === 0 && Math.abs(segment.startSec) > EPSILON) {
      problems.push(`第一段从 ${fmtSec(segment.startSec)} 开始，不是 0 秒`);
    }
    if (index > 0 && Math.abs(segment.startSec - previousEnd) > EPSILON) {
      problems.push(
        `第 ${segment.index} 段从 ${fmtSec(segment.startSec)} 开始，上一段在 ${fmtSec(previousEnd)} 结束`,
      );
    }
    previousEnd = segment.endSec;
  });

  if (script.subtitles.length === 0) problems.push("没有字幕行");
  let previousSubtitleEnd = 0;
  script.subtitles.forEach((line, index) => {
    if (line.endSec <= line.startSec) {
      problems.push(`字幕 ${line.index} 结束时间不晚于开始时间`);
    }
    if (index === 0 && Math.abs(line.startSec) > EPSILON) {
      problems.push(`第一条字幕从 ${fmtSec(line.startSec)} 开始，不是 0 秒`);
    }
    if (index > 0 && Math.abs(line.startSec - previousSubtitleEnd) > EPSILON) {
      problems.push(
        `字幕 ${line.index} 从 ${fmtSec(line.startSec)} 开始，上一条在 ${fmtSec(previousSubtitleEnd)} 结束`,
      );
    }
    if (line.endSec > totalSec + EPSILON) {
      problems.push(`字幕 ${line.index} 超出总时长 ${fmtSec(totalSec)}`);
    }
    previousSubtitleEnd = line.endSec;
  });

  if (problems.length > 0) {
    return check("timecode", "时间码连续无重叠", "fail", problems.slice(0, 3).join("；"));
  }
  return check(
    "timecode",
    "时间码连续无重叠",
    "pass",
    `口播 ${script.segments.length} 段、字幕 ${script.subtitles.length} 行均连续`,
  );
}

function subtitleLengthCheck(
  script: VideoScriptPayload,
  limits: VideoPlatformLimits,
): VideoQaCheck {
  const offenders = script.subtitles
    .map((line) => ({ line, chars: countChars(line.text) }))
    .filter((item) => item.chars > limits.maxSubtitleChars);
  if (offenders.length > 0) {
    const first = offenders[0]!;
    return check(
      "subtitle_length",
      "单行字幕长度",
      "fail",
      `${offenders.length} 行超过 ${limits.maxSubtitleChars} 字，例如第 ${first.line.index} 行 ${first.chars} 字`,
    );
  }
  const max = script.subtitles.reduce((value, line) => Math.max(value, countChars(line.text)), 0);
  return check(
    "subtitle_length",
    "单行字幕长度",
    "pass",
    `最长 ${max} 字，上限 ${limits.maxSubtitleChars} 字`,
  );
}

function hookCheck(script: VideoScriptPayload): VideoQaCheck {
  if (!script.hook3s.trim()) {
    return check("hook_3s", "3 秒钩子", "fail", "没有 3 秒钩子");
  }
  const first = script.segments[0];
  if (first && Math.abs(first.startSec) > EPSILON) {
    return check(
      "hook_3s",
      "3 秒钩子",
      "fail",
      `有钩子文案，但第一段从 ${fmtSec(first.startSec)} 开始，钩子不在开头`,
    );
  }
  return check(
    "hook_3s",
    "3 秒钩子",
    "pass",
    `“${script.hook3s.slice(0, 40)}${script.hook3s.length > 40 ? "…" : ""}”`,
  );
}

function durationCheck(totalSec: number, limits: VideoPlatformLimits): VideoQaCheck {
  if (totalSec < limits.minDurationSec) {
    return check(
      "duration",
      "总时长与平台限制",
      "fail",
      `总时长 ${fmtSec(totalSec)}，少于最短 ${limits.minDurationSec} 秒`,
    );
  }
  if (totalSec > limits.maxDurationSec) {
    return check(
      "duration",
      "总时长与平台限制",
      "fail",
      `总时长 ${fmtSec(totalSec)}，超过上限 ${limits.maxDurationSec} 秒`,
    );
  }
  return check(
    "duration",
    "总时长与平台限制",
    "pass",
    `${fmtSec(totalSec)}，允许 ${limits.minDurationSec}–${limits.maxDurationSec} 秒`,
  );
}

function materialsCheck(storyboard: VideoStoryboardPayload): VideoQaCheck {
  const problems: string[] = [];
  if (storyboard.materials.length === 0) problems.push("素材清单为空");
  if (storyboard.shots.length === 0) problems.push("没有分镜");
  const missingShotMaterials = storyboard.shots.filter(
    (shot) => !shot.material.trim() || shot.material.trim() === "待补素材",
  );
  if (missingShotMaterials.length > 0) {
    problems.push(
      `${missingShotMaterials.length} 个分镜没有写素材（镜号 ${missingShotMaterials
        .slice(0, 5)
        .map((shot) => shot.shot)
        .join("、")}）`,
    );
  }
  const emptyLabels = storyboard.materials.filter((item) => !item.label.trim());
  if (emptyLabels.length > 0) problems.push(`${emptyLabels.length} 项素材没有名称`);
  const paths = storyboard.materials.map((item) => item.path);
  if (new Set(paths).size !== paths.length) problems.push("素材占位路径有重复");

  if (problems.length > 0) {
    return check("materials", "素材清单完整", "fail", problems.join("；"));
  }

  const labels = storyboard.materials.map((item) => item.label.trim());
  const unmatched = storyboard.shots.filter(
    (shot) => !labels.some((label) => label.includes(shot.material.trim()) || shot.material.trim().includes(label)),
  );
  if (unmatched.length > 0) {
    return check(
      "materials",
      "素材清单完整",
      "warn",
      `${unmatched.length} 个分镜的素材名称没有和素材清单对上，开拍前人工核一下`,
    );
  }
  return check(
    "materials",
    "素材清单完整",
    "pass",
    `${storyboard.materials.length} 项素材，${storyboard.shots.length} 个分镜都有素材`,
  );
}

function sensitiveCheck(script: VideoScriptPayload): VideoQaCheck {
  const fields: { name: string; text: string }[] = [
    { name: "标题候选", text: script.titleCandidates.join("\n") },
    { name: "3 秒钩子", text: script.hook3s },
    { name: "口播", text: script.segments.map((segment) => segment.line).join("\n") },
    { name: "字幕", text: script.subtitles.map((line) => line.text).join("\n") },
    { name: "封面文案", text: script.coverText },
    { name: "话题", text: script.hashtags.join(" ") },
  ];
  const hits: string[] = [];
  for (const field of fields) {
    for (const word of VIDEO_SENSITIVE_WORDS) {
      if (field.text.includes(word)) hits.push(`${field.name}出现「${word}」`);
    }
  }
  if (hits.length > 0) {
    return check(
      "sensitive_words",
      "敏感 / 违禁词",
      "fail",
      `${hits.slice(0, 4).join("；")}；词表为本地保守清单，仍需按平台规则人工复核`,
    );
  }
  return check(
    "sensitive_words",
    "敏感 / 违禁词",
    "pass",
    "本地保守词表未命中，仍需按平台规则人工复核",
  );
}

function titleHashtagCheck(
  script: VideoScriptPayload,
  limits: VideoPlatformLimits,
  platform: VideoPlatformId,
): VideoQaCheck {
  const problems: string[] = [];
  if (script.titleCandidates.length === 0) {
    problems.push("没有标题候选");
  }
  for (const title of script.titleCandidates) {
    const chars = countChars(title);
    if (chars < 2) problems.push(`标题「${title}」少于 2 字`);
    if (chars > limits.maxTitleChars) {
      problems.push(`标题「${title}」${chars} 字，超过${VIDEO_PLATFORM_LABEL[platform]}上限 ${limits.maxTitleChars} 字`);
    }
  }
  if (script.hashtags.length > limits.maxHashtags) {
    problems.push(`话题 ${script.hashtags.length} 个，超过上限 ${limits.maxHashtags} 个`);
  }
  for (const tag of script.hashtags) {
    const chars = countChars(tag);
    if (chars < 1) problems.push("有空话题");
    if (chars > limits.maxHashtagChars) {
      problems.push(`话题「${tag}」${chars} 字，超过上限 ${limits.maxHashtagChars} 字`);
    }
  }
  if (problems.length > 0) {
    return check(
      "title_hashtags",
      "平台标题 / 话题长度",
      "fail",
      problems.slice(0, 3).join("；"),
    );
  }
  const longest = script.titleCandidates.reduce(
    (value, title) => Math.max(value, countChars(title)),
    0,
  );
  return check(
    "title_hashtags",
    "平台标题 / 话题长度",
    "pass",
    `标题最长 ${longest}/${limits.maxTitleChars} 字，话题 ${script.hashtags.length}/${limits.maxHashtags} 个`,
  );
}

export interface VideoQaResult {
  status: "passed" | "failed";
  checks: VideoQaCheck[];
  /** 所有分镜与字幕合计的总时长，按口播最后一段为准。 */
  durationSec: number;
}

/** 对一版脚本与分镜跑全部规则；不写库、不调模型。 */
export function runVideoQaChecks(
  script: VideoScriptPayload,
  storyboard: VideoStoryboardPayload,
  platform: VideoPlatformId,
): VideoQaResult {
  const limits = VIDEO_PLATFORM_LIMITS[platform];
  const durationSec = script.segments.reduce(
    (max, segment) => Math.max(max, segment.endSec),
    0,
  );
  const checks: VideoQaCheck[] = [
    hookCheck(script),
    speechRateCheck(script, limits),
    subtitleLengthCheck(script, limits),
    timecodeCheck(script, durationSec),
    durationCheck(durationSec, limits),
    materialsCheck(storyboard),
    sensitiveCheck(script),
    titleHashtagCheck(script, limits, platform),
  ];
  return {
    status: checks.some((item) => item.status === "fail") ? "failed" : "passed",
    checks,
    durationSec,
  };
}

export function buildQaReview(
  script: VideoScriptPayload,
  storyboard: VideoStoryboardPayload,
  platform: VideoPlatformId,
  now: Date,
): VideoQaReview {
  const result = runVideoQaChecks(script, storyboard, platform);
  return {
    version: 1,
    status: result.status,
    platform,
    checks: result.checks,
    runAt: now.toISOString(),
    override: null,
  };
}
