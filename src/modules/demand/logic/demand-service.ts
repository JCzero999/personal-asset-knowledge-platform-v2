import { and, asc, desc, eq, gte, ne, sql } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import type {
  DemandListFilter,
  DemandStatus,
  DemandTopicCounts,
  DemandTopicView,
} from "@/lib/demand-topic";
import { isDemandListFilter } from "@/lib/demand-topic";
import type { KeywordCloudSourceDoc } from "@/lib/keyword-cloud";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { demandTopics } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  readOptionalPublicUrl,
  readOptionalSourceId,
  readTopicText,
} from "./fields";
import type { DemandCandidate } from "./channels";

/**
 * 需求主题的存取与审核。
 *
 * 只写 demand_topics。不写 objects，不打分，不进知识库。
 * 未审核的题目停在 pending，通过或拒绝之后才算人看过。
 */

const LIST_LIMIT = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toView(row: typeof demandTopics.$inferSelect): DemandTopicView {
  return {
    id: row.id,
    topicText: row.topicText,
    channel: row.channel as DemandTopicView["channel"],
    sourceUrl: row.sourceUrl,
    sourceTopicId: row.sourceTopicId,
    status: row.status as DemandTopicView["status"],
    collectedAt: row.collectedAt,
    reviewedAt: row.reviewedAt,
    reviewedBy: row.reviewedBy,
  };
}

export function demandTopicCounts(db: AppDatabase): DemandTopicCounts {
  const rows = db
    .select({ status: demandTopics.status, n: sql<number>`count(*)` })
    .from(demandTopics)
    .groupBy(demandTopics.status)
    .all();

  const counts: DemandTopicCounts = { pending: 0, approved: 0, rejected: 0 };
  for (const row of rows) {
    if (row.status === "pending" || row.status === "approved" || row.status === "rejected") {
      counts[row.status] = Number(row.n);
    }
  }
  return counts;
}

export function listDemandTopics(
  db: AppDatabase,
  filter: DemandListFilter,
): { items: DemandTopicView[]; counts: DemandTopicCounts } {
  const rows = db
    .select()
    .from(demandTopics)
    .where(filter === "all" ? undefined : eq(demandTopics.status, filter))
    .orderBy(desc(demandTopics.collectedAt), desc(demandTopics.id))
    .limit(LIST_LIMIT)
    .all();

  return { items: rows.map(toView), counts: demandTopicCounts(db) };
}

/**
 * 词云只读数据源（ADR-106）：窗口内的需求题目。不分渠道、不含被拒绝的题。
 * 只返回题目文本与收集时间，不返回审核备注。
 */
export function listDemandCloudSource(
  db: AppDatabase,
  sinceIso: string,
  limit = 300,
): KeywordCloudSourceDoc[] {
  const bounded = Math.max(1, Math.min(limit, 500));
  return db
    .select({
      topicText: demandTopics.topicText,
      collectedAt: demandTopics.collectedAt,
    })
    .from(demandTopics)
    .where(and(gte(demandTopics.collectedAt, sinceIso), ne(demandTopics.status, "rejected")))
    .orderBy(desc(demandTopics.collectedAt), desc(demandTopics.id))
    .limit(bounded)
    .all()
    .map((row) => ({
      title: row.topicText,
      summary: "",
      effectiveAt: row.collectedAt,
      source: "demand" as const,
      sourceCategory: null,
    }));
}

export function parseDemandListFilter(raw: string | null): DemandListFilter {  if (!raw || raw === "pending") return "pending";
  if (!isDemandListFilter(raw)) {
    throw new ValidationError("状态筛选只能是待审核、已通过、已拒绝或全部", { field: "status" });
  }
  return raw;
}

/**
 * 已通过需求的可装配候选（ADR-079）。
 *
 * 只读。按通过时间升序，先消积压；同时间再按收集时间与 id 保证顺序稳定。
 * 调用方（media 的每日装配）自己再做指纹去重与每日上限。
 */
export function listApprovedDemandTopics(
  db: AppDatabase,
  limit = 200,
): DemandTopicView[] {
  return db
    .select()
    .from(demandTopics)
    .where(eq(demandTopics.status, "approved"))
    .orderBy(
      asc(demandTopics.reviewedAt),
      asc(demandTopics.collectedAt),
      asc(demandTopics.id),
    )
    .limit(Math.max(1, Math.min(limit, 500)))
    .all()
    .map(toView);
}

function insertRow(
  db: AppDatabase,
  input: {
    topicText: string;
    channel: DemandTopicView["channel"];
    sourceUrl: string | null;
    sourceTopicId: string | null;
    nowIso: string;
  },
): "inserted" | "duplicate" {
  const result = db
    .insert(demandTopics)
    .values({
      id: ulid(),
      topicText: input.topicText,
      channel: input.channel,
      sourceUrl: input.sourceUrl,
      sourceTopicId: input.sourceTopicId,
      status: "pending",
      collectedAt: input.nowIso,
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
    })
    .onConflictDoNothing()
    .run();

  return result.changes > 0 ? "inserted" : "duplicate";
}

export function createManualDemandTopic(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  nowIso = new Date().toISOString(),
): DemandTopicView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");

  const topicText = readTopicText(body.topicText);
  const sourceUrl = readOptionalPublicUrl(body.sourceUrl);
  const sourceTopicId = readOptionalSourceId(body.sourceTopicId);

  let createdId = "";
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const before = database
      .select({ id: demandTopics.id })
      .from(demandTopics)
      .all()
      .map((row) => row.id);

    const outcome = insertRow(database, {
      topicText,
      channel: "manual",
      sourceUrl,
      sourceTopicId,
      nowIso,
    });
    if (outcome === "duplicate") {
      throw new DomainError("CONFLICT", "同一来源编号已经记过，不用再写一条", {
        field: "sourceTopicId",
      });
    }

    const after = database.select({ id: demandTopics.id }).from(demandTopics).all();
    const created = after.find((row) => !before.includes(row.id));
    if (!created) throw new DomainError("INTERNAL", "题目没有写进去");
    createdId = created.id;

    writeAudit(database, {
      actor,
      action: "demand.topic.create",
      targetType: "demand_topic",
      targetId: createdId,
      detail: { channel: "manual" },
      createdAt: nowIso,
    });
  });

  const row = db.select().from(demandTopics).where(eq(demandTopics.id, createdId)).get();
  if (!row) throw new DomainError("INTERNAL", "题目没有写进去");
  return toView(row);
}

/**
 * 线索按规则自动转成的需求主题（ADR-080）。
 *
 * 与手工转需求的区别只在来源：channel 写 `lead`，source_topic_id 回指
 * `lead:<线索 id>`，方便以后从需求反查原线索。状态仍是 pending，
 * 审批由现有审核流程负责。
 */
export function createLeadDemandTopic(
  db: AppDatabase,
  actor: ActorContext,
  input: { topicText: string; sourceUrl: string | null; leadId: string },
  nowIso = new Date().toISOString(),
): DemandTopicView {
  const topicText = readTopicText(input.topicText);
  const sourceUrl = readOptionalPublicUrl(input.sourceUrl ?? undefined);
  const leadId = input.leadId.trim();
  if (!leadId) throw new ValidationError("线索编号是空的", { field: "leadId" });
  const sourceTopicId = `lead:${leadId}`;
  if (sourceTopicId.length > 200) {
    throw new ValidationError("线索编号太长", { field: "leadId" });
  }

  let createdId = "";
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const outcome = insertRow(database, {
      topicText,
      channel: "lead",
      sourceUrl,
      sourceTopicId,
      nowIso,
    });
    if (outcome === "duplicate") {
      throw new DomainError("CONFLICT", "这条线索已经生成过需求", { field: "leadId" });
    }

    const created = database
      .select({ id: demandTopics.id })
      .from(demandTopics)
      .where(
        and(
          eq(demandTopics.channel, "lead"),
          eq(demandTopics.sourceTopicId, sourceTopicId),
        ),
      )
      .get();
    if (!created) throw new DomainError("INTERNAL", "题目没有写进去");
    createdId = created.id;

    writeAudit(database, {
      actor,
      action: "demand.topic.create",
      targetType: "demand_topic",
      targetId: createdId,
      detail: { channel: "lead", leadId },
      createdAt: nowIso,
    });
  });

  const row = db.select().from(demandTopics).where(eq(demandTopics.id, createdId)).get();
  if (!row) throw new DomainError("INTERNAL", "题目没有写进去");
  return toView(row);
}

const RADAR_DEMAND_CHANNELS = [
  "douyin",
  "xiaohongshu",
  "wechat_mp",
  "bilibili",
  "wechat_channels",
] as const;

export type RadarDemandChannel = (typeof RADAR_DEMAND_CHANNELS)[number];

function isRadarDemandChannel(value: string): value is RadarDemandChannel {
  return (RADAR_DEMAND_CHANNELS as readonly string[]).includes(value);
}

/**
 * 选题雷达候选通过后生成的需求主题（ADR-083）。
 *
 * 与线索转需求一样只写 `pending`，不送自动审核、不自动 approved。
 * 来源渠道按平台记录，`source_topic_id = radar:<候选 id>` 用于回溯与幂等。
 */
export function createRadarDemandTopic(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    topicText: string;
    channel: RadarDemandChannel;
    sourceUrl: string | null;
    candidateId: string;
  },
  nowIso = new Date().toISOString(),
): DemandTopicView {
  const topicText = readTopicText(input.topicText);
  const sourceUrl = readOptionalPublicUrl(input.sourceUrl ?? undefined);
  const candidateId = input.candidateId.trim();
  if (!candidateId) throw new ValidationError("候选编号是空的", { field: "candidateId" });
  if (!isRadarDemandChannel(input.channel)) {
    throw new ValidationError("选题雷达来源不认识", { field: "channel" });
  }
  const sourceTopicId = `radar:${candidateId}`;
  if (sourceTopicId.length > 200) {
    throw new ValidationError("候选编号太长", { field: "candidateId" });
  }

  let createdId = "";
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const outcome = insertRow(database, {
      topicText,
      channel: input.channel,
      sourceUrl,
      sourceTopicId,
      nowIso,
    });
    if (outcome === "duplicate") {
      throw new DomainError("CONFLICT", "这条候选已经生成过需求", { field: "candidateId" });
    }

    const created = database
      .select({ id: demandTopics.id })
      .from(demandTopics)
      .where(
        and(
          eq(demandTopics.channel, input.channel),
          eq(demandTopics.sourceTopicId, sourceTopicId),
        ),
      )
      .get();
    if (!created) throw new DomainError("INTERNAL", "题目没有写进去");
    createdId = created.id;

    writeAudit(database, {
      actor,
      action: "demand.topic.create",
      targetType: "demand_topic",
      targetId: createdId,
      detail: { channel: input.channel, radarCandidateId: candidateId },
      createdAt: nowIso,
    });
  });

  const row = db.select().from(demandTopics).where(eq(demandTopics.id, createdId)).get();
  if (!row) throw new DomainError("INTERNAL", "题目没有写进去");
  return toView(row);
}

/**
 * AIHOT 条目通过后生成的需求主题（ADR-102）。
 *
 * 与线索 / 雷达转需求一样只写 `pending`，不送自动审核、不自动 approved。
 * 渠道固定 `aihot`，`source_topic_id = ai-news:<条目 id>` 用于回溯与幂等。
 */
export function createAiNewsDemandTopic(
  db: AppDatabase,
  actor: ActorContext,
  input: { topicText: string; sourceUrl: string | null; itemId: string },
  nowIso = new Date().toISOString(),
): DemandTopicView {
  const topicText = readTopicText(input.topicText);
  const sourceUrl = readOptionalPublicUrl(input.sourceUrl ?? undefined);
  const itemId = input.itemId.trim();
  if (!itemId) throw new ValidationError("AI 热点条目编号是空的", { field: "itemId" });
  const sourceTopicId = `ai-news:${itemId}`;
  if (sourceTopicId.length > 200) {
    throw new ValidationError("AI 热点条目编号太长", { field: "itemId" });
  }

  let createdId = "";
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const outcome = insertRow(database, {
      topicText,
      channel: "aihot",
      sourceUrl,
      sourceTopicId,
      nowIso,
    });
    if (outcome === "duplicate") {
      throw new DomainError("CONFLICT", "这条 AI 热点已经生成过需求", {
        field: "itemId",
      });
    }

    const created = database
      .select({ id: demandTopics.id })
      .from(demandTopics)
      .where(
        and(
          eq(demandTopics.channel, "aihot"),
          eq(demandTopics.sourceTopicId, sourceTopicId),
        ),
      )
      .get();
    if (!created) throw new DomainError("INTERNAL", "题目没有写进去");
    createdId = created.id;

    writeAudit(database, {
      actor,
      action: "demand.topic.create",
      targetType: "demand_topic",
      targetId: createdId,
      detail: { channel: "aihot", aiNewsItemId: itemId },
      createdAt: nowIso,
    });
  });

  const row = db.select().from(demandTopics).where(eq(demandTopics.id, createdId)).get();
  if (!row) throw new DomainError("INTERNAL", "题目没有写进去");
  return toView(row);
}

export function reviewDemandTopic(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  body: unknown,
  nowIso = new Date().toISOString(),
): DemandTopicView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const status = body.status;
  if (status !== "approved" && status !== "rejected") {
    throw new ValidationError("只能选通过或拒绝", { field: "status" });
  }
  const note = readOptionalSourceId(body.note);
  if (note && note.length > 200) {
    throw new ValidationError("备注请控制在 200 字以内", { field: "note" });
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const current = database.select().from(demandTopics).where(eq(demandTopics.id, id)).get();
    if (!current) throw new NotFoundError("没有这条需求主题");
    if (current.status !== "pending") {
      throw new DomainError("INVALID_TRANSITION", "这条已经审过，不能再改", {
        from: current.status,
        to: status,
      });
    }

    database
      .update(demandTopics)
      .set({
        status,
        reviewedAt: nowIso,
        reviewedBy: actor.sub,
        reviewNote: note,
        updatedAt: nowIso,
      })
      .where(and(eq(demandTopics.id, id), eq(demandTopics.status, "pending")))
      .run();

    writeAudit(database, {
      actor,
      action: "demand.topic.review",
      targetType: "demand_topic",
      targetId: id,
      detail: { from: "pending", to: status },
      createdAt: nowIso,
    });
  });

  const row = db.select().from(demandTopics).where(eq(demandTopics.id, id)).get();
  if (!row) throw new NotFoundError("没有这条需求主题");
  return toView(row);
}

export function insertCollectedCandidate(
  db: AppDatabase,
  candidate: DemandCandidate,
  nowIso: string,
): "inserted" | "duplicate" {
  return insertRow(db, { ...candidate, nowIso });
}

export type { DemandStatus };

/** 按 id 读一条需求主题；内容抓取转草稿时用它判断是否已经审核过。 */
export function getDemandTopic(
  db: AppDatabase,
  id: string,
): DemandTopicView {
  const row = db.select().from(demandTopics).where(eq(demandTopics.id, id)).get();
  if (!row) throw new NotFoundError("没有这条需求主题");
  return toView(row);
}
