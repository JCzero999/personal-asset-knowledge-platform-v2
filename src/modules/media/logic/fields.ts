import { createHash } from "node:crypto";

import { ValidationError } from "@/domain/errors";
import { sanitizePublicUrl, stripIdentityText } from "@/lib/identity";
import {
  isMediaLeadChannel,
  isMediaPlatformId,
  type MediaLeadChannel,
  type MediaPlatformId,
} from "@/lib/media";

/** 自媒体运营的输入校验。只收已知字段，不接受静默忽略。 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(raw: unknown, field: string, min: number, max: number): string {
  if (typeof raw !== "string") {
    throw new ValidationError(`${field} 必须是文字`, { field });
  }
  const text = raw.trim();
  if (text.length < min) {
    throw new ValidationError(`${field} 太短，至少 ${min} 个字`, { field });
  }
  if (text.length > max) {
    throw new ValidationError(`${field} 请控制在 ${max} 字以内`, { field });
  }
  return text;
}

export function readTitle(raw: unknown, field = "title"): string {
  return readString(raw, field, 1, 120);
}

/** 线索题目去掉账号、邮箱、@ 和链接，只留问题本身。 */
export function readQuestionText(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("请填写问题或需求题目", { field: "questionText" });
  }
  const text = stripIdentityText(raw);
  if (text.length < 2) {
    throw new ValidationError("题目至少两个字，而且不能只写账号", { field: "questionText" });
  }
  if (text.length > 200) {
    throw new ValidationError("题目请控制在 200 字以内", { field: "questionText" });
  }
  return text;
}

export function readBodyMarkdown(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new ValidationError("正文不能为空", { field: "bodyMarkdown" });
  }
  if (raw.length > 200_000) {
    throw new ValidationError("正文太长，请拆成多期", { field: "bodyMarkdown" });
  }
  return raw.trim();
}

export function readOptionalText(raw: unknown, field: string, max: number): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  return readString(raw, field, 1, max);
}

export function readPlatformId(raw: unknown): MediaPlatformId {
  if (!isMediaPlatformId(raw)) {
    throw new ValidationError("平台只能是小红书、公众号、抖音或视频号", { field: "platform" });
  }
  return raw;
}

export function readLeadChannel(raw: unknown): MediaLeadChannel {
  if (!isMediaLeadChannel(raw)) {
    throw new ValidationError("线索渠道取值非法", { field: "channel" });
  }
  return raw;
}

export function readDateKey(raw: unknown, field: string): string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    throw new ValidationError(`${field} 要写成 2026-12-06`, { field });
  }
  const text = raw.trim();
  const parsed = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError(`${field} 不是有效日期`, { field });
  }
  return text;
}

export function readNonNegativeInt(raw: unknown, field: string): number {
  if (raw === undefined || raw === null || raw === "") return 0;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError(`${field} 必须是非负整数`, { field });
  }
  return value;
}

export function readPositiveInt(raw: unknown, field: string, max: number): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new ValidationError(`${field} 必须是 1 到 ${max} 之间的整数`, { field });
  }
  return value;
}

export function readOptionalPublicUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ValidationError("公开链接格式不对", { field: "sourceUrl" });
  }
  if (!raw.trim()) return null;
  const parsed = sanitizePublicUrl(raw);
  if (!parsed.ok) throw new ValidationError(parsed.reason, { field: "sourceUrl" });
  return parsed.url;
}

export function readOptionalIso(raw: unknown, field: string): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ValidationError(`${field} 要是 ISO 时间`, { field });
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError(`${field} 不是有效时间`, { field });
  }
  return parsed.toISOString();
}

/** 同一句话的归一化：NFKC、去空白、小写、去掉常见标点。 */
export function normalizeTopicForFingerprint(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s　]+/g, "")
    .replace(/[，。！？、；：,.!?;:'"“”‘’（）()【】\[\]…—\-_/\\]/g, "")
    .slice(0, 200);
}

export function fingerprintLead(channel: string, text: string): string {
  return createHash("sha256")
    .update(`${channel}\n${normalizeTopicForFingerprint(text)}`)
    .digest("hex")
    .slice(0, 32);
}
