import { DomainError, ValidationError } from "@/domain/errors";
import type { VideoDraftStatus, VideoPlatformId } from "@/lib/video";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { eq } from "drizzle-orm";
import { videoJobs } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { assertVideoFilePath } from "./final-file";
import { getVideoJob } from "./video-service";

/**
 * 成片草稿箱上传（ADR-100 第二期）。
 *
 * 只把人工从剪映导出的 mp4 交给本机桥接：抖音打开创作中心上传、填标题 /
 * 简介 / 话题，保存为草稿或停在发布前；视频号只在已登录时填写，未登录记
 * skipped。桥接永远不点「发布」；这里也不伪造成功，不写平台链接除非平台返回。
 */

export type VideoDraftPlatform = "douyin" | "wechat_channels";

export interface VideoDraftRequest {
  jobId: string;
  platform: VideoDraftPlatform;
  /** 绝对路径；桥接不按仓库相对路径解析。 */
  videoPath: string;
  title: string;
  body: string;
  tags: string[];
  coverPath: string | null;
}

export interface VideoDraftResult {
  ok: boolean;
  manual?: boolean;
  /** true = 已保存进草稿箱；false / 缺省 = 只填写或跳过。 */
  draftSaved?: boolean;
  skipped?: boolean;
  message?: string;
  externalUrl?: string | null;
  proxy?: string;
}

export interface VideoDraftBridge {
  upload(job: VideoDraftRequest): Promise<VideoDraftResult>;
}

export class HttpVideoDraftBridge implements VideoDraftBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 300_000,
  ) {}

  async upload(job: VideoDraftRequest): Promise<VideoDraftResult> {
    const response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/video-draft`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(job),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const payload = (await response.json().catch(() => null)) as
      | (VideoDraftResult & { error?: string })
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    if (!response.ok) {
      throw new Error(payload.message || payload.error || `本机桥接返回 ${response.status}`);
    }
    return payload;
  }
}

export function videoDraftBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): VideoDraftBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpVideoDraftBridge(base, token);
}

export interface UploadVideoDraftOptions {
  bridge?: VideoDraftBridge | null;
  now?: Date;
  /** 覆盖页面上的标题 / 简介 / 话题；不传用脚本里的第一候选与钩子。 */
  title?: string;
  body?: string;
  tags?: string[];
}

const MAX_TITLE_CHARS: Record<VideoDraftPlatform, number> = {
  douyin: 30,
  wechat_channels: 22,
};

function cleanText(value: string, max: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function draftPlatformOf(platform: VideoPlatformId): VideoDraftPlatform {
  if (platform === "douyin" || platform === "wechat_channels") return platform;
  throw new ValidationError(
    "草稿箱上传只接入抖音和视频号；小红书与 B站这一期不做",
    { field: "platform" },
  );
}

function normalizeTags(raw: string[] | undefined, fallback: string[]): string[] {
  const source = raw ?? fallback;
  const tags = source
    .map((tag) => tag.replace(/^#+/, "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((tag) => tag.slice(0, 20));
  return [...new Set(tags)].slice(0, 10);
}

function statusFromResult(result: VideoDraftResult): VideoDraftStatus {
  if (result.skipped) return "skipped";
  if (result.draftSaved) return "uploaded";
  if (result.manual) return "manual";
  return result.ok ? "manual" : "failed";
}

/**
 * 上传一条成片草稿。只有已审 / 已导出的视频可以传；桥接不可用时写 skipped，
 * 不把「没做事」记成成功。返回更新后的工位视图，页面读 draft_* 与 note。
 */
export async function uploadVideoDraft(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  options: UploadVideoDraftOptions = {},
): Promise<{ job: ReturnType<typeof getVideoJob>; draftStatus: VideoDraftStatus; note: string | null }> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const current = getVideoJob(db, actor.sub, id);
  if (current.status !== "reviewed" && current.status !== "exported") {
    throw new DomainError("INVALID_TRANSITION", "先质检通过并标记已审，再传草稿箱", {
      from: current.status,
    });
  }
  if (!current.script) {
    throw new DomainError("INVALID_TRANSITION", "没有脚本，不知道要填什么标题和简介", {
      from: current.status,
    });
  }
  if (!current.finalVideoPath) {
    throw new ValidationError("先登记剪映导出的成片路径", { field: "finalVideoPath" });
  }
  const videoPath = assertVideoFilePath(current.finalVideoPath);
  const platform = draftPlatformOf(current.platform);
  const limit = MAX_TITLE_CHARS[platform];
  const title = cleanText(
    options.title?.trim() || current.script.titleCandidates[0] || current.title,
    limit,
  );
  if (!title) throw new ValidationError("标题不能为空", { field: "title" });
  const body = options.body?.trim()
    ? options.body.trim().slice(0, 1000)
    : current.script.hook3s.slice(0, 1000);
  const tags = normalizeTags(options.tags, current.script.hashtags);

  const setDraft = (
    status: VideoDraftStatus,
    note: string | null,
    url: string | null = null,
    uploadedAt: string | null = null,
  ) => {
    db.update(videoJobs)
      .set({
        draftStatus: status,
        draftNote: note ? note.slice(0, 500) : null,
        draftUrl: url ? url.slice(0, 500) : null,
        draftUploadedAt: uploadedAt,
        updatedAt: nowIso,
      })
      .where(eq(videoJobs.id, id))
      .run();
  };

  const bridge = options.bridge === undefined ? videoDraftBridgeFromEnv() : options.bridge;
  if (!bridge) {
    const note = "没有配置本机桥接，先启动 npm run media:bridge；成片路径已保留。";
    setDraft("skipped", note);
    writeAudit(db, {
      actor,
      action: "video.draft.upload",
      targetType: "video_job",
      targetId: id,
      detail: { status: "skipped", reason: note, platform },
      createdAt: nowIso,
    });
    return { job: getVideoJob(db, actor.sub, id), draftStatus: "skipped", note };
  }

  let result: VideoDraftResult;
  try {
    result = await bridge.upload({
      jobId: id,
      platform,
      videoPath,
      title,
      body,
      tags,
      coverPath: null,
    });
  } catch (error) {
    const note = `连不上本机桥接或桥接报错：${
      error instanceof Error ? error.message : String(error)
    }`.slice(0, 300);
    setDraft("failed", note);
    writeAudit(db, {
      actor,
      action: "video.draft.upload",
      targetType: "video_job",
      targetId: id,
      detail: { status: "failed", reason: note, platform },
      createdAt: nowIso,
    });
    return { job: getVideoJob(db, actor.sub, id), draftStatus: "failed", note };
  }

  const draftStatus = statusFromResult(result);
  const note = result.message ?? null;
  const uploadedAt =
    draftStatus === "uploaded" || draftStatus === "manual" ? nowIso : null;
  setDraft(draftStatus, note, result.externalUrl ?? null, uploadedAt);
  writeAudit(db, {
    actor,
    action: "video.draft.upload",
    targetType: "video_job",
    targetId: id,
    detail: {
      status: draftStatus,
      platform,
      draftSaved: result.draftSaved === true,
      proxy: result.proxy ?? null,
      note,
    },
    createdAt: nowIso,
  });
  return { job: getVideoJob(db, actor.sub, id), draftStatus, note };
}
