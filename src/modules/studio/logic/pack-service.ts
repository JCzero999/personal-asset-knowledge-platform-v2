import { desc, eq, and } from "drizzle-orm";

import { NotFoundError } from "@/domain/errors";
import type { GeneratedPackEvidence, GeneratedPackOrigin } from "@/lib/generated-pack";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { generatedPacks } from "@/server/db/schema";
import type { ActorContext } from "@/server/authz";
import { writeAudit } from "@/server/services/audit-service";

/**
 * 生成知识包的存取。只写 `generated_packs`，不碰 `objects`、
 * 不写内容引用、不排评分任务。
 */

const LIST_LIMIT = 100;

export interface GeneratedPackView {
  id: string;
  demandTopicId: string;
  topicText: string;
  sourceUrl: string | null;
  title: string;
  summary: string;
  evidence: GeneratedPackEvidence[];
  model: string;
  generated: true;
  /** 谁触发的生成；自动装配为 auto-assembly（ADR-079）。 */
  generatedBy: GeneratedPackOrigin;
  /** 生成后自动创建的外库作品草稿 id；旧包或创建失败时为 null。 */
  objectId: string | null;
  generatedAt: string;
  bodyMarkdown: string;
}

function parseEvidence(raw: string): GeneratedPackEvidence[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is GeneratedPackEvidence =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as GeneratedPackEvidence).id === "string" &&
        typeof (item as GeneratedPackEvidence).title === "string",
    );
  } catch {
    return [];
  }
}

function toView(row: typeof generatedPacks.$inferSelect): GeneratedPackView {
  return {
    id: row.id,
    demandTopicId: row.demandTopicId,
    topicText: row.topicText,
    sourceUrl: row.sourceUrl,
    title: row.title,
    summary: row.summary,
    evidence: parseEvidence(row.evidence),
    model: row.model,
    generated: true,
    generatedBy: row.generatedBy as GeneratedPackOrigin,
    objectId: row.objectId ?? null,
    generatedAt: row.generatedAt,
    bodyMarkdown: row.bodyMarkdown,
  };
}

export function listGeneratedPacks(
  db: AppDatabase,
  ownerSub: string,
  limit = LIST_LIMIT,
): GeneratedPackView[] {
  return db
    .select()
    .from(generatedPacks)
    .where(eq(generatedPacks.ownerSub, ownerSub))
    .orderBy(desc(generatedPacks.generatedAt), desc(generatedPacks.id))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all()
    .map(toView);
}

export function getGeneratedPack(
  db: AppDatabase,
  ownerSub: string,
  id: string,
): GeneratedPackView {
  const row = db
    .select()
    .from(generatedPacks)
    .where(and(eq(generatedPacks.id, id), eq(generatedPacks.ownerSub, ownerSub)))
    .get();

  if (!row) throw new NotFoundError("没有这份生成知识包");
  return toView(row);
}

export interface InsertGeneratedPackInput {
  ownerSub: string;
  demandTopicId: string;
  topicText: string;
  sourceUrl: string | null;
  title: string;
  summary: string;
  bodyMarkdown: string;
  evidence: GeneratedPackEvidence[];
  model: string;
  generatedBy?: GeneratedPackOrigin;
  generatedAt: string;
}

/** 追加一版，不覆盖旧版本。生成结果写不进库时整笔事务回滚。 */
export function insertGeneratedPack(
  db: AppDatabase,
  actor: ActorContext,
  input: InsertGeneratedPackInput,
): GeneratedPackView {
  const id = ulid();

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;

    database
      .insert(generatedPacks)
      .values({
        id,
        ownerSub: input.ownerSub,
        demandTopicId: input.demandTopicId,
        topicText: input.topicText,
        sourceUrl: input.sourceUrl,
        title: input.title,
        summary: input.summary,
        bodyMarkdown: input.bodyMarkdown,
        evidence: JSON.stringify(input.evidence),
        model: input.model,
        generatedBy: input.generatedBy ?? "manual",
        generated: true,
        generatedAt: input.generatedAt,
        createdAt: input.generatedAt,
        updatedAt: input.generatedAt,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "studio.pack.generate",
      targetType: "generated_pack",
      targetId: id,
      detail: {
        demandTopicId: input.demandTopicId,
        model: input.model,
        evidenceCount: input.evidence.length,
        generatedBy: input.generatedBy ?? "manual",
      },
      createdAt: input.generatedAt,
    });
  });

  return getGeneratedPack(db, actor.sub, id);
}

export function countGeneratedPacks(db: AppDatabase, ownerSub: string): number {
  const row = db
    .select({ id: generatedPacks.id })
    .from(generatedPacks)
    .where(eq(generatedPacks.ownerSub, ownerSub))
    .all();
  return row.length;
}
