import { ValidationError } from "@/domain/errors";

/**
 * 视频结构字段（ADR-099）。
 *
 * 结构模板与结构样本共用同一组视频字段：目标时长、钩子类型、分镜数、
 * 字幕风格与结尾 CTA。图文行这些字段为空；视频行必须齐全才参与注入。
 */

export interface StructureVideoFields {
  durationSec: number;
  hookType: string;
  shotCount: number;
  subtitleStyle: string;
  cta: string;
}

/** 视频字段的「部分填写」形态：采集 / 录屏导入后由人补全。 */
export interface StructureVideoDraft {
  durationSec: number | null;
  hookType: string | null;
  shotCount: number | null;
  subtitleStyle: string | null;
  cta: string | null;
}

function readDraftInt(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = Math.round(number);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function readDraftText(value: unknown, max: number): string | null {
  const text =
    typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
  return text || null;
}

/** 从数据库行读取部分视频字段；图文行全部为空。 */
export function readVideoDraftFromRow(row: {
  videoDurationSec: number | null;
  videoHookType: string | null;
  videoShotCount: number | null;
  videoSubtitleStyle: string | null;
  videoCta: string | null;
}): StructureVideoDraft {
  return {
    durationSec: readDraftInt(row.videoDurationSec, 1, 3600),
    hookType: readDraftText(row.videoHookType, 20),
    shotCount: readDraftInt(row.videoShotCount, 1, 200),
    subtitleStyle: readDraftText(row.videoSubtitleStyle, 40),
    cta: readDraftText(row.videoCta, 80),
  };
}

export function isVideoDraftComplete(draft: StructureVideoDraft): boolean {
  return (
    draft.durationSec !== null &&
    draft.hookType !== null &&
    draft.shotCount !== null &&
    draft.subtitleStyle !== null &&
    draft.cta !== null
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function intBetween(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = Math.round(number);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

/** 校验模型或页面提交的视频字段；不合法返回 null。 */
export function normalizeVideoFields(raw: unknown): StructureVideoFields | null {
  if (!isRecord(raw)) return null;
  const durationSec = intBetween(raw.durationSec, 1, 3600);
  const shotCount = intBetween(raw.shotCount, 1, 200);
  const hookType = text(raw.hookType, 20);
  const subtitleStyle = text(raw.subtitleStyle, 40);
  const cta = text(raw.cta, 80);
  if (durationSec === null || shotCount === null) return null;
  if (!hookType || !subtitleStyle || !cta) return null;
  return { durationSec, hookType, shotCount, subtitleStyle, cta };
}

/** 页面提交的视频字段：缺项或越界直接报 400，不静默补默认值。 */
export function requireVideoFields(raw: unknown): StructureVideoFields {
  const fields = normalizeVideoFields(raw);
  if (!fields) {
    throw new ValidationError(
      "视频字段要齐全：时长 1–3600 秒、钩子类型 1–20 字、分镜数 1–200、字幕风格 1–40 字、CTA 1–80 字",
      { field: "video" },
    );
  }
  return fields;
}

/** 从数据库行读取视频字段；图文行返回 null，视频行字段不全也返回 null。 */
export function readVideoFieldsFromRow(row: {
  videoDurationSec: number | null;
  videoHookType: string | null;
  videoShotCount: number | null;
  videoSubtitleStyle: string | null;
  videoCta: string | null;
}): StructureVideoFields | null {
  return normalizeVideoFields({
    durationSec: row.videoDurationSec,
    hookType: row.videoHookType,
    shotCount: row.videoShotCount,
    subtitleStyle: row.videoSubtitleStyle,
    cta: row.videoCta,
  });
}

/** 视频样本的结构拆解 JSON；只要对象，字段由主人自由填写，限长在表约束。 */
export function readVideoBreakdown(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 页面提交的结构拆解：必须是对象，序列化后不超过 8000 字。 */
export function requireVideoBreakdown(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) {
    throw new ValidationError("结构拆解要写成 JSON 对象", { field: "breakdown" });
  }
  if (JSON.stringify(raw).length > 8000) {
    throw new ValidationError("结构拆解太长，最多 8000 字", { field: "breakdown" });
  }
  return raw;
}
