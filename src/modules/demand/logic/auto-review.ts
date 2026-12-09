import { and, asc, eq, inArray } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import {
  type DemandChannel,
  type DemandTopicView,
} from "@/lib/demand-topic";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { demandTopics, demandAutoReviewSettings } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 需求的规则自动通过（ADR-069）。
 *
 * 为什么要有它：人工审核是「环」最容易断的地方。用户明确要求整套流程
 * 不依赖他每天点通过，所以把「人看一遍」改成「规则命中 + 留痕 + 可撤销」。
 *
 * 边界没有变：
 * - 只有来源在白名单、命中关键词（或没设关键词）、不重复、没超每日上限的
 *   待审核题目才会自动通过；
 * - 通过的备注写「自动通过：…」，审计里能查到；
 * - 生成内容仍然带「生成内容」标记，不自动打分、不进内库；
 * - 任何一条都能一键撤回成待审核。
 */

export interface AutoReviewSettingsView {
  ownerSub: string;
  enabled: boolean;
  channels: DemandChannel[];
  keywords: string[];
  dailyLimit: number;
  updatedAt: string | null;
}

const DEFAULT_CHANNELS: DemandChannel[] = ["manual", "douyin", "x"];
const DEFAULT_LIMIT = 10;

/**
 * 自动审核只允许原有四个渠道。选题雷达（ADR-083）与其它新渠道
 * 即使被请求体带上也不会进入白名单，保证雷达候选只做 pending。
 */
const AUTO_REVIEW_CHANNELS: readonly DemandChannel[] = ["manual", "douyin", "x", "lead"];

function isAutoReviewChannel(value: unknown): value is DemandChannel {
  return (
    typeof value === "string" &&
    (AUTO_REVIEW_CHANNELS as readonly string[]).includes(value)
  );
}

function parseJsonArray(raw: string): unknown[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function readAutoReviewSettings(
  db: AppDatabase,
  ownerSub: string,
): AutoReviewSettingsView {
  const row = db
    .select()
    .from(demandAutoReviewSettings)
    .where(eq(demandAutoReviewSettings.ownerSub, ownerSub))
    .get();
  if (!row) {
    return {
      ownerSub,
      enabled: false,
      channels: DEFAULT_CHANNELS,
      keywords: [],
      dailyLimit: DEFAULT_LIMIT,
      updatedAt: null,
    };
  }

  const channels = parseJsonArray(row.channels).filter(isAutoReviewChannel);
  const keywords = parseJsonArray(row.keywords).filter(
    (item): item is string => typeof item === "string",
  );
  return {
    ownerSub: row.ownerSub,
    enabled: row.enabled,
    channels: channels.length > 0 ? channels : DEFAULT_CHANNELS,
    keywords,
    dailyLimit: row.dailyLimit,
    updatedAt: row.updatedAt,
  };
}

function readKeywords(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new ValidationError("关键词要是数组", { field: "keywords" });
  }
  const keywords: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new ValidationError("关键词只能是文字", { field: "keywords" });
    }
    const text = item.trim();
    if (!text) continue;
    if (text.length > 20) {
      throw new ValidationError("单个关键词最长 20 字", { field: "keywords" });
    }
    if (!keywords.includes(text)) keywords.push(text);
  }
  if (keywords.length > 20) {
    throw new ValidationError("关键词最多 20 个", { field: "keywords" });
  }
  return keywords;
}

export function saveAutoReviewSettings(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): AutoReviewSettingsView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = readAutoReviewSettings(db, actor.sub);
  const enabled = body.enabled === undefined ? current.enabled : Boolean(body.enabled);
  const channels =
    body.channels === undefined
      ? current.channels
      : Array.isArray(body.channels)
        ? body.channels.filter(isAutoReviewChannel)
        : (() => {
            throw new ValidationError("渠道要是数组", { field: "channels" });
          })();
  const keywords = body.keywords === undefined ? current.keywords : readKeywords(body.keywords);
  const dailyLimit =
    body.dailyLimit === undefined ? current.dailyLimit : Number(body.dailyLimit);

  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 50) {
    throw new ValidationError("每日上限必须是 1 到 50 之间的整数", { field: "dailyLimit" });
  }
  if (channels.length === 0) {
    throw new ValidationError("至少留一个渠道，否则永远不会自动通过", { field: "channels" });
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(demandAutoReviewSettings)
      .values({
        ownerSub: actor.sub,
        enabled,
        channels: JSON.stringify(channels),
        keywords: JSON.stringify(keywords),
        dailyLimit,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: demandAutoReviewSettings.ownerSub,
        set: {
          enabled,
          channels: JSON.stringify(channels),
          keywords: JSON.stringify(keywords),
          dailyLimit,
          updatedAt: nowIso,
        },
      })
      .run();

    writeAudit(database, {
      actor,
      action: "demand.auto_review.settings",
      targetType: "demand_auto_review_settings",
      targetId: actor.sub,
      detail: { enabled, channels, keywords, dailyLimit },
      createdAt: nowIso,
    });
  });

  return readAutoReviewSettings(db, actor.sub);
}

function normalizeTopic(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s　]+/g, "")
    .replace(/[，。！？、；：,.!?;:'"“”‘’（）()【】\[\]…—\-_/\\]/g, "")
    .slice(0, 200);
}

function localDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface AutoReviewResult {
  enabled: boolean;
  approved: number;
  skipped: number;
  reason: string | null;
  approvedIds: string[];
}

export function runDemandAutoReview(
  db: AppDatabase,
  actor: ActorContext,
  options: { now?: Date; onlyIds?: string[] } = {},
): AutoReviewResult {
  const now = options.now ?? new Date();
  const settings = readAutoReviewSettings(db, actor.sub);
  if (!settings.enabled) {
    return { enabled: false, approved: 0, skipped: 0, reason: "自动审核没开", approvedIds: [] };
  }

  const today = localDay(now.toISOString());
  const approvedToday = new Set(
    db
      .select({
        id: demandTopics.id,
        reviewedAt: demandTopics.reviewedAt,
        reviewNote: demandTopics.reviewNote,
      })
      .from(demandTopics)
      .where(eq(demandTopics.status, "approved"))
      .all()
      .filter(
        (row) =>
          row.reviewedAt &&
          (row.reviewNote ?? "").startsWith("自动通过") &&
          localDay(row.reviewedAt) === today,
      )
      .map((row) => row.id),
  );
  let approvedCount = approvedToday.size;

  const pending = options.onlyIds
    ? db
        .select()
        .from(demandTopics)
        .where(
          and(
            eq(demandTopics.status, "pending"),
            inArray(demandTopics.id, options.onlyIds.length > 0 ? options.onlyIds : ["__none__"]),
          ),
        )
        .orderBy(asc(demandTopics.collectedAt))
        .all()
    : db
        .select()
        .from(demandTopics)
        .where(eq(demandTopics.status, "pending"))
        .orderBy(asc(demandTopics.collectedAt))
        .all();

  const seen = new Set(
    db
      .select({ topicText: demandTopics.topicText, status: demandTopics.status })
      .from(demandTopics)
      .where(inArray(demandTopics.status, ["approved", "rejected"]))
      .all()
      .map((row) => normalizeTopic(row.topicText)),
  );

  const approvedIds: string[] = [];
  let skipped = 0;

  for (const topic of pending) {
    if (approvedCount >= settings.dailyLimit) {
      skipped += 1;
      continue;
    }
    if (!settings.channels.includes(topic.channel as DemandChannel)) {
      skipped += 1;
      continue;
    }
    if (
      settings.keywords.length > 0 &&
      !settings.keywords.some((keyword) =>
        topic.topicText.toLowerCase().includes(keyword.toLowerCase()),
      )
    ) {
      skipped += 1;
      continue;
    }
    const normalized = normalizeTopic(topic.topicText);
    if (!normalized || seen.has(normalized)) {
      skipped += 1;
      continue;
    }

    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      database
        .update(demandTopics)
        .set({
          status: "approved",
          reviewedAt: now.toISOString(),
          reviewedBy: actor.sub,
          reviewNote: "自动通过：命中规则",
          updatedAt: now.toISOString(),
        })
        .where(and(eq(demandTopics.id, topic.id), eq(demandTopics.status, "pending")))
        .run();

      writeAudit(database, {
        actor,
        action: "demand.topic.auto_review",
        targetType: "demand_topic",
        targetId: topic.id,
        detail: {
          channel: topic.channel,
          keywords: settings.keywords,
          rule: "channel + keyword + dedupe + daily_limit",
        },
        createdAt: now.toISOString(),
      });
    });

    seen.add(normalized);
    approvedCount += 1;
    approvedIds.push(topic.id);
  }

  return {
    enabled: true,
    approved: approvedIds.length,
    skipped,
    reason: null,
    approvedIds,
  };
}

/** 撤回自动通过：只有备注以「自动通过」开头的才能退回待审核。 */
export function revokeAutoApproval(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): DemandTopicView {
  const row = db.select().from(demandTopics).where(eq(demandTopics.id, id)).get();
  if (!row) throw new NotFoundError("没有这条需求主题");
  if (row.status !== "approved" || !(row.reviewNote ?? "").startsWith("自动通过")) {
    throw new DomainError("INVALID_TRANSITION", "这条不是自动通过的，不能这样撤回", {
      status: row.status,
    });
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(demandTopics)
      .set({
        status: "pending",
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
        updatedAt: nowIso,
      })
      .where(eq(demandTopics.id, id))
      .run();

    writeAudit(database, {
      actor,
      action: "demand.topic.auto_review.revoke",
      targetType: "demand_topic",
      targetId: id,
      detail: { from: "approved", to: "pending" },
      createdAt: nowIso,
    });
  });

  const next = db.select().from(demandTopics).where(eq(demandTopics.id, id)).get();
  if (!next) throw new NotFoundError("没有这条需求主题");
  return {
    id: next.id,
    topicText: next.topicText,
    channel: next.channel as DemandTopicView["channel"],
    sourceUrl: next.sourceUrl,
    sourceTopicId: next.sourceTopicId,
    status: next.status as DemandTopicView["status"],
    collectedAt: next.collectedAt,
    reviewedAt: next.reviewedAt,
    reviewedBy: next.reviewedBy,
  };
}
