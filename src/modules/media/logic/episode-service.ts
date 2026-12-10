import { and, desc, eq } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import {
  MEDIA_EPISODE_STATUSES,
  type MediaEpisodeStatus,
  type MediaSourceKind,
} from "@/lib/media";
import { sanitizeOutboundText } from "@/lib/outbound-sanitizer";
import { getObject, listObjects } from "@/shared/contracts/object-service";
import { getGeneratedPack, listGeneratedPacks } from "@/shared/contracts/studio-pack";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { mediaEpisodes, type MediaEpisodeRow } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  isRecord,
  readBodyMarkdown,
  readOptionalIso,
  readTitle,
  readQuestionText,
} from "./fields";

/**
 * 自媒体运营的「一期」。
 *
 * 一期只记录来源、标题、正文和计划时间；各平台文案由 copy-service 生成。
 * 来源可以是生成知识包、平台资产或手写一条。只引用来源，不复制评分、
 * 不改资产本身。
 */

const LIST_LIMIT = 100;

export interface EpisodeView {
  id: string;
  sourceKind: MediaSourceKind;
  sourceId: string | null;
  title: string;
  topicText: string;
  bodyMarkdown: string;
  status: MediaEpisodeStatus;
  publishAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * 去掉只给内部看的「生成内容」说明与元数据，留下可以公开的正文。
 *
 * 生成说明本身清完后，再复用统一出站 sanitizer 兜底：历史知识包里残留的
 * 「公开链接：…」行、站外 URL 与联系方式也一并去掉，口径与发布前一致。
 */
export function stripGenerationMeta(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const kept: string[] = [];
  let skippingQuote = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^>\s*\*\*生成内容\*\*/.test(trimmed)) {
      skippingQuote = true;
      continue;
    }
    if (skippingQuote && /^>/.test(trimmed)) continue;
    skippingQuote = false;
    if (/^-\s*(生成内容标记|来源需求|生成时间|使用模型|生成依据)[:：]/.test(trimmed)) continue;
    kept.push(line);
  }

  return sanitizeOutboundText(kept.join("\n")).text;
}

function toView(row: MediaEpisodeRow): EpisodeView {
  return {
    id: row.id,
    sourceKind: row.sourceKind as MediaSourceKind,
    sourceId: row.sourceId,
    title: row.title,
    topicText: row.topicText,
    bodyMarkdown: row.bodyMarkdown,
    status: row.status as MediaEpisodeStatus,
    publishAt: row.publishAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function readSourceKind(raw: unknown): MediaSourceKind {
  if (raw === "asset" || raw === "pack" || raw === "free") return raw;
  throw new ValidationError("来源只能是资产、生成知识包或手写", { field: "sourceKind" });
}

function readEpisodeStatus(raw: unknown): MediaEpisodeStatus {
  if (
    typeof raw === "string" &&
    (MEDIA_EPISODE_STATUSES as readonly string[]).includes(raw)
  ) {
    return raw as MediaEpisodeStatus;
  }
  throw new ValidationError("期状态取值非法", { field: "status" });
}

export async function createEpisode(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): Promise<EpisodeView> {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");

  const sourceKind = readSourceKind(body.sourceKind ?? "free");
  const nowIso = now.toISOString();
  let title = typeof body.title === "string" ? body.title.trim() : "";
  let topicText = typeof body.topicText === "string" ? body.topicText.trim() : "";
  let bodyMarkdown = typeof body.bodyMarkdown === "string" ? body.bodyMarkdown : "";
  let sourceId: string | null = null;

  if (sourceKind === "pack") {
    if (typeof body.sourceId !== "string" || !body.sourceId.trim()) {
      throw new ValidationError("请选择一份生成知识包", { field: "sourceId" });
    }
    sourceId = body.sourceId.trim();
    const pack = getGeneratedPack(db, actor.sub, sourceId);
    title = title || pack.title;
    topicText = topicText || pack.topicText;
    bodyMarkdown = bodyMarkdown || stripGenerationMeta(pack.bodyMarkdown);
  } else if (sourceKind === "asset") {
    if (typeof body.sourceId !== "string" || !body.sourceId.trim()) {
      throw new ValidationError("请选择一条资产", { field: "sourceId" });
    }
    sourceId = body.sourceId.trim();
    const asset = await getObject(db, actor.sub, sourceId);
    title = title || asset.title;
    topicText = topicText || asset.description || asset.title;
    bodyMarkdown = bodyMarkdown || `# ${asset.title}\n\n${asset.description ?? ""}`.trim();
  }

  const input = {
    title: readTitle(title),
    topicText: readQuestionText(topicText),
    bodyMarkdown: readBodyMarkdown(bodyMarkdown),
    publishAt: readOptionalIso(body.publishAt, "publishAt"),
  };

  const id = ulid();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(mediaEpisodes)
      .values({
        id,
        ownerSub: actor.sub,
        sourceKind,
        sourceId,
        title: input.title,
        topicText: input.topicText,
        bodyMarkdown: input.bodyMarkdown,
        status: "draft",
        publishAt: input.publishAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "media.episode.create",
      targetType: "media_episode",
      targetId: id,
      detail: { sourceKind, sourceId },
      createdAt: nowIso,
    });
  });

  return getEpisode(db, actor.sub, id);
}

export function listEpisodes(
  db: AppDatabase,
  ownerSub: string,
  limit = LIST_LIMIT,
): EpisodeView[] {
  return db
    .select()
    .from(mediaEpisodes)
    .where(eq(mediaEpisodes.ownerSub, ownerSub))
    .orderBy(desc(mediaEpisodes.createdAt), desc(mediaEpisodes.id))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all()
    .map(toView);
}

export function getEpisode(
  db: AppDatabase,
  ownerSub: string,
  id: string,
): EpisodeView {
  const row = db
    .select()
    .from(mediaEpisodes)
    .where(and(eq(mediaEpisodes.id, id), eq(mediaEpisodes.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这一期内容");
  return toView(row);
}

export function updateEpisode(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  body: unknown,
  now: Date = new Date(),
): EpisodeView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = getEpisode(db, actor.sub, id);

  const patch: Partial<typeof mediaEpisodes.$inferInsert> = {
    updatedAt: now.toISOString(),
  };

  if (body.title !== undefined) patch.title = readTitle(body.title);
  if (body.topicText !== undefined) patch.topicText = readQuestionText(body.topicText);
  if (body.bodyMarkdown !== undefined) patch.bodyMarkdown = readBodyMarkdown(body.bodyMarkdown);
  if (body.publishAt !== undefined) patch.publishAt = readOptionalIso(body.publishAt, "publishAt");
  if (body.status !== undefined) {
    const next = readEpisodeStatus(body.status);
    if (current.status === "published" && next === "draft") {
      throw new DomainError("INVALID_TRANSITION", "已发布的一期不能退回草稿，可以复制成新一期", {
        from: current.status,
        to: next,
      });
    }
    patch.status = next;
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(mediaEpisodes)
      .set(patch)
      .where(and(eq(mediaEpisodes.id, id), eq(mediaEpisodes.ownerSub, actor.sub)))
      .run();

    writeAudit(database, {
      actor,
      action: "media.episode.update",
      targetType: "media_episode",
      targetId: id,
      detail: { fields: Object.keys(patch).filter((key) => key !== "updatedAt") },
      createdAt: now.toISOString(),
    });
  });

  return getEpisode(db, actor.sub, id);
}

/** 页面用：可选的来源清单。只读，不改任何资产。 */
export async function listEpisodeSources(
  db: AppDatabase,
  ownerSub: string,
): Promise<{
  packs: { id: string; title: string; topicText: string }[];
  assets: { id: string; title: string }[];
}> {
  const packs = listGeneratedPacks(db, ownerSub, 50).map((pack) => ({
    id: pack.id,
    title: pack.title,
    topicText: pack.topicText,
  }));

  const assets = await listObjects(db, {
    ownerSub,
    type: "asset",
    library: "external",
    limit: 50,
  }).then((objects) => objects.map((item) => ({ id: item.id, title: item.title })));

  return { packs, assets };
}
