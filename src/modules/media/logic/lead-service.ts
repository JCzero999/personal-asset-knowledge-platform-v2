import { and, desc, eq, sql } from "drizzle-orm";

import { ConflictError, DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import {
  MEDIA_LEAD_STATUSES,
  type MediaLeadChannel,
  type MediaLeadStatus,
} from "@/lib/media";
import { createManualDemandTopic } from "@/shared/contracts/demand-topics";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { mediaLeads } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  fingerprintLead,
  isRecord,
  readDateKey,
  readLeadChannel,
  readOptionalPublicUrl,
  readQuestionText,
} from "./fields";
import { maybeAutoConvertLeadToDemand } from "./lead-auto-demand";

/**
 * 匿名线索箱（ADR-068）。
 *
 * 评论、私信、群里出现的问题，只记题目文字、渠道、时间和可选公开链接。
 * 不存评论者名字、账号、头像或原始响应。转成需求主题后走 demand 的审核，
 * 审核通过才能生成内容；线索本身不直接进知识库。
 */

const LIST_LIMIT = 100;
/** 一次粘贴导入最多接受的条数，防止误贴整页 HTML。 */
const IMPORT_LINE_LIMIT = 100;
const IMPORT_TEXT_LIMIT = 20_000;

export interface LeadView {
  id: string;
  channel: MediaLeadChannel;
  questionText: string;
  sourceUrl: string | null;
  collectedAt: string;
  status: MediaLeadStatus;
  demandTopicId: string | null;
  createdAt: string;
}

export interface LeadImportResult {
  created: LeadView[];
  duplicates: number;
  rejected: { line: number; reason: string }[];
  /** 导入时按规则自动转需求的结果；开关关闭时全是 0。 */
  autoDemand: { created: number; skipped: number; ignored: number };
}

/** 单条导入：重复返回 duplicate；格式错误抛 ValidationError，由调用方按行汇总。 */
export interface LeadImportAttempt {
  lead: LeadView | null;
  duplicate: boolean;
}

function toView(row: typeof mediaLeads.$inferSelect): LeadView {
  return {
    id: row.id,
    channel: row.channel as MediaLeadChannel,
    questionText: row.questionText,
    sourceUrl: row.sourceUrl,
    collectedAt: row.collectedAt,
    status: row.status as MediaLeadStatus,
    demandTopicId: row.demandTopicId,
    createdAt: row.createdAt,
  };
}

export function addLead(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): LeadView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const channel = readLeadChannel(body.channel);
  const questionText = readQuestionText(body.questionText);
  const sourceUrl = readOptionalPublicUrl(body.sourceUrl);
  const today = now.toISOString().slice(0, 10);
  const collectedAt =
    body.collectedAt === undefined ? today : readDateKey(body.collectedAt, "collectedAt");
  const fingerprint = fingerprintLead(channel, questionText);
  const nowIso = now.toISOString();

  const duplicate = db
    .select({ id: mediaLeads.id })
    .from(mediaLeads)
    .where(and(eq(mediaLeads.ownerSub, actor.sub), eq(mediaLeads.fingerprint, fingerprint)))
    .get();
  if (duplicate) {
    throw new ConflictError("同一句话已经记过，不用再写一条", { field: "questionText" });
  }

  const id = ulid();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(mediaLeads)
      .values({
        id,
        ownerSub: actor.sub,
        channel,
        questionText,
        fingerprint,
        sourceUrl,
        collectedAt,
        status: "pending",
        demandTopicId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "media.lead.create",
      targetType: "media_lead",
      targetId: id,
      detail: { channel, collectedAt },
      createdAt: nowIso,
    });
  });

  maybeAutoConvertLeadToDemand(db, actor, { id, questionText, sourceUrl }, now);
  return getLead(db, actor.sub, id);
}

/**
 * 导入一条已经拿到的题目文字。
 *
 * 与 `addLead` 的区别：重复不抛 409，返回 duplicate；调用方批量导入或
 * 评论采集时自己汇总，避免一条重复把整批打断。
 */
export function importLeadText(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    channel: MediaLeadChannel;
    questionText: unknown;
    sourceUrl: string | null;
    collectedAt: string;
  },
  now: Date = new Date(),
): LeadImportAttempt {
  const questionText = readQuestionText(input.questionText);
  const fingerprint = fingerprintLead(input.channel, questionText);
  const nowIso = now.toISOString();

  const duplicate = db
    .select({ id: mediaLeads.id })
    .from(mediaLeads)
    .where(and(eq(mediaLeads.ownerSub, actor.sub), eq(mediaLeads.fingerprint, fingerprint)))
    .get();
  if (duplicate) return { lead: null, duplicate: true };

  const id = ulid();
  const row: typeof mediaLeads.$inferInsert = {
    id,
    ownerSub: actor.sub,
    channel: input.channel,
    questionText,
    fingerprint,
    sourceUrl: input.sourceUrl,
    collectedAt: input.collectedAt,
    status: "pending",
    demandTopicId: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.insert(mediaLeads).values(row).run();
  return {
    lead: {
      id,
      channel: row.channel as MediaLeadChannel,
      questionText: row.questionText,
      sourceUrl: row.sourceUrl ?? null,
      collectedAt: row.collectedAt,
      status: row.status as MediaLeadStatus,
      demandTopicId: null,
      createdAt: row.createdAt,
    },
    duplicate: false,
  };
}

/**
 * 粘贴 / 批量导入（P0-4）。
 *
 * 一行一条评论；空行丢掉。每行先去掉账号、邮箱、链接再入库。
 * 重复的跳过并计数，格式不对的只记行号和原因，不把整批打回。
 * 审计只记条数，不记评论原文。
 */
export function importLeads(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): LeadImportResult {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const channel = readLeadChannel(body.channel);
  if (typeof body.text !== "string") {
    throw new ValidationError("请把评论粘贴进来，一行一条", { field: "text" });
  }
  const text = body.text.trim();
  if (!text) throw new ValidationError("粘贴内容不能为空", { field: "text" });
  if (text.length > IMPORT_TEXT_LIMIT) {
    throw new ValidationError("一次最多粘贴 20000 字，请分批导入", { field: "text" });
  }
  const sourceUrl = readOptionalPublicUrl(body.sourceUrl);
  const collectedAt =
    body.collectedAt === undefined
      ? now.toISOString().slice(0, 10)
      : readDateKey(body.collectedAt, "collectedAt");

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > IMPORT_LINE_LIMIT) {
    throw new ValidationError("一次最多导入 100 条，请分批粘贴", { field: "text" });
  }

  const created: LeadView[] = [];
  const rejected: { line: number; reason: string }[] = [];
  const autoDemand = { created: 0, skipped: 0, ignored: 0 };
  let duplicates = 0;

  lines.forEach((line, index) => {
    try {
      const attempt = importLeadText(
        db,
        actor,
        { channel, questionText: line, sourceUrl, collectedAt },
        now,
      );
      if (attempt.duplicate) {
        duplicates += 1;
        return;
      }
      if (!attempt.lead) return;

      const lead = attempt.lead;
      const auto = maybeAutoConvertLeadToDemand(db, actor, lead, now);
      if (auto.status === "created" && auto.demandTopicId) {
        autoDemand.created += 1;
        created.push({ ...lead, status: "converted", demandTopicId: auto.demandTopicId });
      } else {
        if (auto.status === "skipped") autoDemand.skipped += 1;
        else if (auto.status === "ignored") autoDemand.ignored += 1;
        created.push(lead);
      }
    } catch (error) {
      rejected.push({
        line: index + 1,
        reason: error instanceof ValidationError ? error.message : "这行没法识别",
      });
    }
  });

  if (created.length > 0) {
    writeAudit(db, {
      actor,
      action: "media.lead.import",
      targetType: "media_lead",
      targetId: actor.sub,
      detail: {
        channel,
        created: created.length,
        duplicates,
        rejected: rejected.length,
        autoDemand,
      },
      createdAt: now.toISOString(),
    });
  }

  return { created, duplicates, rejected, autoDemand };
}

export function listLeads(
  db: AppDatabase,
  ownerSub: string,
  status: MediaLeadStatus | "all" = "pending",
): LeadView[] {
  const rows = db
    .select()
    .from(mediaLeads)
    .where(
      status === "all"
        ? eq(mediaLeads.ownerSub, ownerSub)
        : and(eq(mediaLeads.ownerSub, ownerSub), eq(mediaLeads.status, status)),
    )
    .orderBy(desc(mediaLeads.collectedAt), desc(mediaLeads.id))
    .limit(LIST_LIMIT)
    .all();
  return rows.map(toView);
}

export function leadCounts(
  db: AppDatabase,
  ownerSub: string,
): Record<MediaLeadStatus, number> {
  const rows = db
    .select({ status: mediaLeads.status, n: sql<number>`count(*)` })
    .from(mediaLeads)
    .where(eq(mediaLeads.ownerSub, ownerSub))
    .groupBy(mediaLeads.status)
    .all();
  const counts: Record<MediaLeadStatus, number> = { pending: 0, converted: 0, ignored: 0 };
  for (const row of rows) {
    if ((MEDIA_LEAD_STATUSES as readonly string[]).includes(row.status)) {
      counts[row.status as MediaLeadStatus] = Number(row.n);
    }
  }
  return counts;
}

export function getLead(db: AppDatabase, ownerSub: string, id: string): LeadView {
  const row = db
    .select()
    .from(mediaLeads)
    .where(and(eq(mediaLeads.id, id), eq(mediaLeads.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这条线索");
  return toView(row);
}

export function ignoreLead(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): LeadView {
  const current = getLead(db, actor.sub, id);
  if (current.status !== "pending") {
    throw new DomainError("INVALID_TRANSITION", "这条线索已经处理过", { status: current.status });
  }
  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(mediaLeads)
      .set({ status: "ignored", updatedAt: nowIso })
      .where(eq(mediaLeads.id, id))
      .run();
    writeAudit(database, {
      actor,
      action: "media.lead.ignore",
      targetType: "media_lead",
      targetId: id,
      createdAt: nowIso,
    });
  });
  return getLead(db, actor.sub, id);
}

/** 线索 → 需求主题（待审核）。原始渠道保留在线索表里。 */
export function convertLeadToDemand(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): { lead: LeadView; demandTopicId: string } {
  const current = getLead(db, actor.sub, id);
  if (current.status !== "pending") {
    throw new DomainError("INVALID_TRANSITION", "这条线索已经处理过", { status: current.status });
  }
  if (current.demandTopicId) {
    return { lead: current, demandTopicId: current.demandTopicId };
  }

  const topic = createManualDemandTopic(
    db,
    actor,
    {
      topicText: current.questionText,
      sourceUrl: current.sourceUrl ?? undefined,
      sourceTopicId: `media:${current.id}`,
    },
    now.toISOString(),
  );

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(mediaLeads)
      .set({ status: "converted", demandTopicId: topic.id, updatedAt: nowIso })
      .where(eq(mediaLeads.id, id))
      .run();
    writeAudit(database, {
      actor,
      action: "media.lead.convert",
      targetType: "media_lead",
      targetId: id,
      detail: { demandTopicId: topic.id, channel: current.channel },
      createdAt: nowIso,
    });
  });

  return { lead: getLead(db, actor.sub, id), demandTopicId: topic.id };
}
