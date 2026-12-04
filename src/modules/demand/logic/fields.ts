import { ValidationError } from "@/domain/errors";

import { sanitizePublicUrl, stripIdentityText } from "./identity";

export function readTopicText(raw: unknown): string {
  if (typeof raw !== "string") throw new ValidationError("请填写需求题目", { field: "topicText" });
  const text = stripIdentityText(raw);
  if (text.length < 2) {
    throw new ValidationError("题目至少两个字，而且不能只写账号", { field: "topicText" });
  }
  if (text.length > 200) {
    throw new ValidationError("题目请控制在 200 字以内", { field: "topicText" });
  }
  return text;
}

export function readOptionalPublicUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError("公开链接格式不对", { field: "sourceUrl" });
  if (!raw.trim()) return null;
  const parsed = sanitizePublicUrl(raw);
  if (!parsed.ok) throw new ValidationError(parsed.reason, { field: "sourceUrl" });
  return parsed.url;
}

export function readOptionalSourceId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError("来源编号格式不对", { field: "sourceTopicId" });
  if (!raw.trim()) return null;
  const text = stripIdentityText(raw);
  if (!text) {
    throw new ValidationError("这里面只有账号信息，请删掉或留空", { field: "sourceTopicId" });
  }
  if (text.length > 200) throw new ValidationError("来源编号太长", { field: "sourceTopicId" });
  return text;
}
