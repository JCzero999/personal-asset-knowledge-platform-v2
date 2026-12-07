import { and, eq, gt, gte, lt, sql } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { demandTopics, mediaLeadDemandRuns, mediaLeads } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import { createLeadDemandTopic } from "@/shared/contracts/demand-topics";

import type { LeadView } from "./lead-service";
import { readMediaSettings } from "./settings-service";
import { demandTopicFingerprint } from "./topic-fingerprint";

/**
 * 线索按规则自动转成待审核需求（ADR-080）。
 *
 * 这是 ADR-074「读取结果不自动转需求」的显式收紧，默认关闭：
 * - 只处理新写入的线索，在导入 / 采集的同一个请求里同步判断；
 * - 文本规范化后有效字符至少 8 个，纯表情 / 纯链接 / 过短文本忽略；
 * - 标题用规范化摘要，不写评论者身份；
 * - 7 天内任何状态的同指纹需求主题已存在就跳过；
 * - 每天最多创建 3 条，超出与重复都写 skipped 运行记录；
 * - 只创建 pending，不调用自动审核、不自动 approved。
 */

export const LEAD_AUTO_DEMAND_DAILY_LIMIT = 3;
export const LEAD_AUTO_DEMAND_DEDUPE_DAYS = 7;
export const LEAD_AUTO_DEMAND_MIN_CHARS = 8;
export const LEAD_AUTO_DEMAND_TITLE_MAX = 80;
export const LEAD_AUTO_DEMAND_ACTION = "media.lead.auto_demand";

const DAY_MS = 24 * 60 * 60 * 1000;
const REASON_MAX = 300;
const NON_CONTENT = /[\s\p{P}\p{S}]/gu;
const PURE_LINK = /^(?:https?:\/\/|www\.)\S+$/i;
const LONE_URL = /^https?:\/\/\S+$/i;

export type LeadAutoDemandStatus = "disabled" | "ignored" | "created" | "skipped";

export interface LeadAutoDemandResult {
  enabled: boolean;
  status: LeadAutoDemandStatus;
  leadId: string;
  demandTopicId: string | null;
  fingerprint: string | null;
  reason: string | null;
  runId: string | null;
}

export interface LeadEligibility {
  eligible: boolean;
  reason: string | null;
  title: string | null;
  fingerprint: string | null;
}

/** 只做 NFKC 与空白收敛，保留原句的可读性。 */
export function normalizeLeadText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

/** 去掉空白、标点与符号后的有效字符数；纯表情会得到 0。 */
export function leadContentLength(text: string): number {
  return normalizeLeadText(text).replace(NON_CONTENT, "").length;
}

/** 线索题目压缩成需求标题：去首尾标点、最多 80 字。 */
export function summarizeLeadForDemand(text: string): string {
  const normalized = normalizeLeadText(text)
    .replace(/^[\p{P}\p{S}\s]+/u, "")
    .replace(/[\p{P}\p{S}\s]+$/u, "");
  return normalized.slice(0, LEAD_AUTO_DEMAND_TITLE_MAX).trim();
}

/**
 * 线索是否满足自动转需求的文本规则。纯函数，方便单测直接覆盖。
 */
export function assessLeadForAutoDemand(text: string): LeadEligibility {
  const normalized = normalizeLeadText(text);
  if (!normalized) {
    return { eligible: false, reason: "线索是空的", title: null, fingerprint: null };
  }
  if (PURE_LINK.test(normalized) || LONE_URL.test(normalized)) {
    return { eligible: false, reason: "只有链接，没有可用文本", title: null, fingerprint: null };
  }
  const content = normalized.replace(NON_CONTENT, "");
  if (content.length < LEAD_AUTO_DEMAND_MIN_CHARS) {
    return {
      eligible: false,
      reason: `规范化后只有 ${content.length} 个有效字符，少于 ${LEAD_AUTO_DEMAND_MIN_CHARS}`,
      title: null,
      fingerprint: null,
    };
  }

  const title = summarizeLeadForDemand(text);
  if (title.length < 2) {
    return { eligible: false, reason: "摘要太短，不能当需求题目", title: null, fingerprint: null };
  }
  return {
    eligible: true,
    reason: null,
    title,
    fingerprint: demandTopicFingerprint(title),
  };
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, REASON_MAX);
}

function recordRun(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    leadId: string;
    demandTopicId: string | null;
    fingerprint: string;
    status: "created" | "skipped";
    reason: string | null;
    nowIso: string;
  },
): string {
  const id = ulid();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(mediaLeadDemandRuns)
      .values({
        id,
        ownerSub: actor.sub,
        leadId: input.leadId,
        demandTopicId: input.demandTopicId,
        fingerprint: input.fingerprint,
        status: input.status,
        reason: input.reason,
        runAt: input.nowIso,
        createdAt: input.nowIso,
      })
      .run();

    writeAudit(database, {
      actor,
      action: LEAD_AUTO_DEMAND_ACTION,
      targetType: "media_lead",
      targetId: input.leadId,
      detail: {
        status: input.status,
        demandTopicId: input.demandTopicId,
        fingerprint: input.fingerprint,
        reason: input.reason,
      },
      createdAt: input.nowIso,
    });
  });
  return id;
}

function createdToday(db: AppDatabase, ownerSub: string, today: string): number {
  const { start, end } = localDayRange(today);
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(mediaLeadDemandRuns)
    .where(
      and(
        eq(mediaLeadDemandRuns.ownerSub, ownerSub),
        eq(mediaLeadDemandRuns.status, "created"),
        gte(mediaLeadDemandRuns.runAt, start),
        lt(mediaLeadDemandRuns.runAt, end),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
}

/** 近 7 天所有状态的需求主题指纹；人工与自动创建的都算。 */
function recentDemandFingerprints(db: AppDatabase, cutoffIso: string): Set<string> {
  const rows = db
    .select({ topicText: demandTopics.topicText })
    .from(demandTopics)
    .where(gt(demandTopics.createdAt, cutoffIso))
    .all();
  return new Set(rows.map((row) => demandTopicFingerprint(row.topicText)));
}

function disabled(leadId: string): LeadAutoDemandResult {
  return {
    enabled: false,
    status: "disabled",
    leadId,
    demandTopicId: null,
    fingerprint: null,
    reason: "未打开「线索自动转待审核需求」，行为与以前一致",
    runId: null,
  };
}

/**
 * 一条线索写入后同步判断是否转需求。开关关闭时不读业务表、不写任何记录。
 * 不抛出：单个线索转换失败不能把整批导入或一轮评论采集打断。
 */
export function maybeAutoConvertLeadToDemand(
  db: AppDatabase,
  actor: ActorContext,
  lead: Pick<LeadView, "id" | "questionText" | "sourceUrl"> & {
    demandTopicId?: string | null;
  },
  now: Date = new Date(),
): LeadAutoDemandResult {
  try {
    return runMaybeAutoConvert(db, actor, lead, now);
  } catch (error) {
    // 线索已经写入；自动转换失败只降级，不把整批导入或一轮采集打断。
    return {
      enabled: true,
      status: "skipped",
      leadId: lead.id,
      demandTopicId: null,
      fingerprint: null,
      reason: `自动转需求失败：${errorText(error)}`,
      runId: null,
    };
  }
}

function runMaybeAutoConvert(
  db: AppDatabase,
  actor: ActorContext,
  lead: Pick<LeadView, "id" | "questionText" | "sourceUrl"> & {
    demandTopicId?: string | null;
  },
  now: Date,
): LeadAutoDemandResult {
  const settings = readMediaSettings(db, actor.sub);
  if (!settings.leadAutoDemand) return disabled(lead.id);
  if (lead.demandTopicId) {
    return {
      enabled: true,
      status: "skipped",
      leadId: lead.id,
      demandTopicId: lead.demandTopicId,
      fingerprint: null,
      reason: "这条线索已经转过需求",
      runId: null,
    };
  }

  const assessment = assessLeadForAutoDemand(lead.questionText);
  if (!assessment.eligible || !assessment.title || !assessment.fingerprint) {
    return {
      enabled: true,
      status: "ignored",
      leadId: lead.id,
      demandTopicId: null,
      fingerprint: null,
      reason: assessment.reason,
      runId: null,
    };
  }

  const nowIso = now.toISOString();
  const fingerprint = assessment.fingerprint;
  const skip = (reason: string): LeadAutoDemandResult => {
    const runId = recordRun(db, actor, {
      leadId: lead.id,
      demandTopicId: null,
      fingerprint,
      status: "skipped",
      reason: reason.slice(0, REASON_MAX),
      nowIso,
    });
    return {
      enabled: true,
      status: "skipped",
      leadId: lead.id,
      demandTopicId: null,
      fingerprint,
      reason,
      runId,
    };
  };

  const cutoffIso = new Date(now.getTime() - LEAD_AUTO_DEMAND_DEDUPE_DAYS * DAY_MS).toISOString();
  if (recentDemandFingerprints(db, cutoffIso).has(fingerprint)) {
    return skip(
      `近 ${LEAD_AUTO_DEMAND_DEDUPE_DAYS} 天已有同指纹需求主题，跳过`,
    );
  }

  const created = createdToday(db, actor.sub, localDateKey(now));
  if (created >= LEAD_AUTO_DEMAND_DAILY_LIMIT) {
    return skip(
      `今天已自动转 ${created} 条，达到每天 ${LEAD_AUTO_DEMAND_DAILY_LIMIT} 条上限`,
    );
  }

  try {
    const topic = createLeadDemandTopic(
      db,
      actor,
      {
        topicText: assessment.title,
        sourceUrl: lead.sourceUrl,
        leadId: lead.id,
      },
      nowIso,
    );
    db.update(mediaLeads)
      .set({ status: "converted", demandTopicId: topic.id, updatedAt: nowIso })
      .where(and(eq(mediaLeads.id, lead.id), eq(mediaLeads.ownerSub, actor.sub)))
      .run();

    const runId = recordRun(db, actor, {
      leadId: lead.id,
      demandTopicId: topic.id,
      fingerprint,
      status: "created",
      reason: null,
      nowIso,
    });

    return {
      enabled: true,
      status: "created",
      leadId: lead.id,
      demandTopicId: topic.id,
      fingerprint,
      reason: null,
      runId,
    };
  } catch (error) {
    return skip(`生成待审核需求失败：${errorText(error)}`);
  }
}
