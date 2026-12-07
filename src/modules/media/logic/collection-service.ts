import { and, desc, eq } from "drizzle-orm";

import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import type { MediaPlatformId } from "@/lib/media";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { mediaCollections } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { isRecord, readPlatformId } from "./fields";

/**
 * 平台合集 / 系列（ADR-068）。
 *
 * 平台上的合集由人或在桥接里创建；这里只存名字、说明与平台 ID 的映射，
 * 让「这篇属于哪条内容线」在平台里可查，不依赖记忆。
 */

export interface CollectionView {
  id: string;
  platform: MediaPlatformId;
  name: string;
  description: string | null;
  platformCollectionId: string | null;
  createdAt: string;
  updatedAt: string;
}

function toView(row: typeof mediaCollections.$inferSelect): CollectionView {
  return {
    id: row.id,
    platform: row.platform as MediaPlatformId,
    name: row.name,
    description: row.description,
    platformCollectionId: row.platformCollectionId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function readName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("合集名称要写文字", { field: "name" });
  }
  const text = raw.trim();
  if (text.length < 1 || text.length > 20) {
    throw new ValidationError("合集名称最长 20 字", { field: "name" });
  }
  return text;
}

function readDescription(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ValidationError("合集简介要写文字", { field: "description" });
  }
  const text = raw.trim();
  if (text.length > 50) {
    throw new ValidationError("合集简介最长 50 字", { field: "description" });
  }
  return text || null;
}

function readPlatformCollectionId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ValidationError("平台合集 ID 要写文字", { field: "platformCollectionId" });
  }
  const text = raw.trim();
  if (text.length > 120) {
    throw new ValidationError("平台合集 ID 太长", { field: "platformCollectionId" });
  }
  return text || null;
}

export function listCollections(
  db: AppDatabase,
  ownerSub: string,
  platform?: MediaPlatformId,
): CollectionView[] {
  const where = platform
    ? and(eq(mediaCollections.ownerSub, ownerSub), eq(mediaCollections.platform, platform))
    : eq(mediaCollections.ownerSub, ownerSub);
  return db
    .select()
    .from(mediaCollections)
    .where(where)
    .orderBy(desc(mediaCollections.createdAt))
    .all()
    .map(toView);
}

export function getCollectionOwned(
  db: AppDatabase,
  ownerSub: string,
  id: string,
): CollectionView {
  const row = db
    .select()
    .from(mediaCollections)
    .where(and(eq(mediaCollections.id, id), eq(mediaCollections.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这个合集");
  return toView(row);
}

/** 按平台 + 同名查合集；没有就返回 null，不抛错。 */
export function findCollectionByPlatformName(
  db: AppDatabase,
  ownerSub: string,
  platform: MediaPlatformId,
  name: string,
): CollectionView | null {
  const row = db
    .select()
    .from(mediaCollections)
    .where(
      and(
        eq(mediaCollections.ownerSub, ownerSub),
        eq(mediaCollections.platform, platform),
        eq(mediaCollections.name, name),
      ),
    )
    .get();
  return row ? toView(row) : null;
}

/**
 * 给新文案挑一个默认合集：先按「同名」找（跨平台同一内容线），
 * 找不到且该平台只有一个合集时用它；有多个同名以外的不猜。
 */
export function resolveCollectionForPlatform(
  db: AppDatabase,
  ownerSub: string,
  platform: MediaPlatformId,
  preferredNames: string[],
): CollectionView | null {
  for (const name of preferredNames) {
    const found = findCollectionByPlatformName(db, ownerSub, platform, name);
    if (found) return found;
  }
  const all = listCollections(db, ownerSub, platform);
  return all.length === 1 ? all[0] : null;
}

export function createCollection(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): CollectionView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const platform = readPlatformId(body.platform);
  const name = readName(body.name);
  const description = readDescription(body.description);
  const platformCollectionId = readPlatformCollectionId(body.platformCollectionId);

  const existing = db
    .select({ id: mediaCollections.id })
    .from(mediaCollections)
    .where(
      and(
        eq(mediaCollections.ownerSub, actor.sub),
        eq(mediaCollections.platform, platform),
        eq(mediaCollections.name, name),
      ),
    )
    .get();
  if (existing) throw new ConflictError("这个平台已经有同名合集了");

  const nowIso = now.toISOString();
  const id = ulid();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(mediaCollections)
      .values({
        id,
        ownerSub: actor.sub,
        platform,
        name,
        description,
        platformCollectionId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    writeAudit(database, {
      actor,
      action: "media.collection.create",
      targetType: "media_collection",
      targetId: id,
      detail: { platform, name },
      createdAt: nowIso,
    });
  });

  return getCollectionOwned(db, actor.sub, id);
}

export function updateCollection(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  body: unknown,
  now: Date = new Date(),
): CollectionView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = getCollectionOwned(db, actor.sub, id);
  const name = body.name === undefined ? current.name : readName(body.name);
  const description =
    body.description === undefined
      ? current.description
      : readDescription(body.description);
  const platformCollectionId =
    body.platformCollectionId === undefined
      ? current.platformCollectionId
      : readPlatformCollectionId(body.platformCollectionId);

  if (name !== current.name) {
    const existing = db
      .select({ id: mediaCollections.id })
      .from(mediaCollections)
      .where(
        and(
          eq(mediaCollections.ownerSub, actor.sub),
          eq(mediaCollections.platform, current.platform),
          eq(mediaCollections.name, name),
        ),
      )
      .get();
    if (existing) throw new ConflictError("这个平台已经有同名合集了");
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(mediaCollections)
      .set({ name, description, platformCollectionId, updatedAt: nowIso })
      .where(eq(mediaCollections.id, id))
      .run();
    writeAudit(database, {
      actor,
      action: "media.collection.update",
      targetType: "media_collection",
      targetId: id,
      detail: { platform: current.platform, name },
      createdAt: nowIso,
    });
  });

  return getCollectionOwned(db, actor.sub, id);
}
