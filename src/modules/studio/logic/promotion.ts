import { eq } from "drizzle-orm";

import { ConflictError, DomainError, NotFoundError } from "@/domain/errors";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { generatedPacks, packAssetLinks } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import {
  createObject,
  deleteObject,
} from "@/shared/contracts/object-service";
import {
  uploadObjectContent,
  type ContentGateway,
} from "@/shared/contracts/content-service";

/**
 * 生成知识包入库（ADR-067）。
 *
 * 人工点一次，才把一份生成物变成外库资产：
 * - 只写外库（library=external），source=ai_extracted，正文原样带「生成内容」标记；
 * - 正文写进 RAGFlow，内容和元数据都不经过评分；
 * - 一份包只入库一次；RAGFlow 写失败就撤回刚建的资产，不留半成品。
 */

/** 这份包已经存进哪条资产；没有就返回 null。 */
export function findPromotedObjectId(
  db: AppDatabase,
  ownerSub: string,
  packId: string,
): string | null {
  const row = db
    .select()
    .from(packAssetLinks)
    .where(eq(packAssetLinks.packId, packId))
    .get();
  return row && row.ownerSub === ownerSub ? row.objectId : null;
}

export interface PromotePackResult {
  packId: string;
  objectId: string;
  title: string;
}

export interface PromoteOptions {
  /** 测试注入；缺省按环境变量构造真实 RAGFlow 客户端。 */
  gateway?: ContentGateway;
  now?: Date;
}

function markdownFile(name: string, body: string): File {
  return new File([body], `${name}.md`, { type: "text/markdown" });
}

function safeFilename(title: string): string {
  // RAGFlow 的文件名按字节限长；标题里的斜杠会被当成路径。
  return title.replace(/[\/]/g, "·").slice(0, 40);
}

export async function promotePackToAsset(
  db: AppDatabase,
  actor: ActorContext,
  packId: string,
  options: PromoteOptions = {},
): Promise<PromotePackResult> {
  const pack = db
    .select()
    .from(generatedPacks)
    .where(eq(generatedPacks.id, packId))
    .get();

  if (!pack || pack.ownerSub !== actor.sub) {
    throw new NotFoundError("知识包不存在或已删除", { id: packId });
  }

  const existing = db
    .select()
    .from(packAssetLinks)
    .where(eq(packAssetLinks.packId, packId))
    .get();
  if (existing) {
    throw new ConflictError("这份知识包已经存进知识库了", { objectId: existing.objectId });
  }

  const object = await createObject(db, actor, {
    type: "asset",
    library: "external",
    title: pack.title,
    description: pack.summary,
    source: "ai_extracted",
    origin: "self",
  });

  const form = new FormData();
  form.set("role", "primary");
  form.set("file", markdownFile(safeFilename(pack.title), pack.bodyMarkdown));

  try {
    await uploadObjectContent(
      db,
      actor.sub,
      object.id,
      form,
      options.gateway ? { client: options.gateway } : {},
    );
  } catch (error) {
    // 元数据建好了、正文没写进去，等于一条指向空文档的资产：撤回，让用户重试。
    await deleteObject(db, actor, object.id).catch(() => undefined);
    throw new DomainError("INTERNAL", "正文没写进 RAGFlow，这次入库已撤回，稍后重试", {
      packId,
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(packAssetLinks)
      .values({ packId, ownerSub: actor.sub, objectId: object.id, createdAt: nowIso })
      .run();

    writeAudit(database, {
      actor,
      action: "studio.pack.promote",
      targetType: "object",
      targetId: object.id,
      detail: { packId, title: pack.title },
      createdAt: nowIso,
    });
  });

  return { packId, objectId: object.id, title: object.title };
}
