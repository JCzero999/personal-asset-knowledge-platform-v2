import { and, desc, eq, gte, sql } from "drizzle-orm";

import { DomainError, isDomainError, NotFoundError } from "@/domain/errors";
import { sanitizePublicUrl } from "@/lib/identity";
import type { KeywordCloudSourceDoc } from "@/lib/keyword-cloud";
import {
  RADAR_CANDIDATE_STATUSES,
  isRadarPlatform,
  type RadarCandidateCounts,
  type RadarCandidateStatus,
  type RadarCandidateView,
} from "@/lib/radar";
import { createRadarDemandTopic } from "@/shared/contracts/demand-topics";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { demandTopics, radarCandidates } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  normalizeRadarSignals,
  normalizeRadarSummary,
  normalizeRadarTitle,
  radarFingerprint,
} from "./fingerprint";
import { isRadarItemUrl } from "./url-policy";

/**
 * 选题雷达候选（ADR-083）。
 *
 * 只写 `radar_candidates`；通过时调用 demand 的公开契约生成一条 pending
 * 需求主题，再把候选标成 promoted。忽略只改候选状态，不动需求。
 */

const LIST_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 30;

/** 桥接返回的一条公开列表信息。字段都可能缺失或格式不对。 */
export interface RadarBridgeItem {
  title?: unknown;
  url?: unknown;
  summary?: unknown;
  signals?: unknown;
}

export interface NormalizedRadarCandidate {
  title: string;
  url: string;
  summary: string;
  signals: Record<string, string | number>;
  fingerprint: string;
}

function parseSignals(raw: string): Record<string, string | number> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return normalizeRadarSignals(parsed);
  } catch {
    return {};
  }
}

function toView(row: typeof radarCandidates.$inferSelect): RadarCandidateView {
  return {
    id: row.id,
    platform: row.platform as RadarCandidateView["platform"],
    title: row.title,
    url: row.url,
    signals: parseSignals(row.signals),
    summary: row.summary,
    firstSeenAt: row.firstSeenAt,
    status: row.status as RadarCandidateView["status"],
    promotedTopicId: row.promotedTopicId,
  };
}

/** 把桥接返回的条目收敛成可落库的形状；不合法返回 null，不抛错。 */
export function normalizeRadarCandidate(raw: RadarBridgeItem): NormalizedRadarCandidate | null {
  const title = normalizeRadarTitle(raw.title);
  if (!title) return null;

  if (typeof raw.url !== "string") return null;
  const parsed = sanitizePublicUrl(raw.url);
  if (!parsed.ok) return null;

  return {
    title,
    url: parsed.url,
    summary: normalizeRadarSummary(title, raw.summary),
    signals: normalizeRadarSignals(raw.signals),
    fingerprint: radarFingerprint(title),
  };
}

export function insertRadarCandidates(
  db: AppDatabase,
  ownerSub: string,
  platform: RadarCandidateView["platform"],
  batchId: string,
  items: RadarBridgeItem[],
  nowIso: string,
  options: { keyword?: string | null } = {},
): { inserted: number; duplicates: number; filtered: number } {
  let inserted = 0;
  let duplicates = 0;
  let filtered = 0;
  const keyword = typeof options.keyword === "string" ? options.keyword.trim() : "";

  for (const item of items) {
    const normalized = normalizeRadarCandidate(item);
    if (!normalized) continue;
    // 只收条目页；搜索页 UI 噪声（首页、大家都在搜等）不落候选。
    if (!isRadarItemUrl(platform, normalized.url)) {
      filtered += 1;
      continue;
    }
    const signals = keyword
      ? { ...normalized.signals, 信号源: `搜索:${keyword}` }
      : normalized.signals;
    const result = db
      .insert(radarCandidates)
      .values({
        id: ulid(),
        ownerSub,
        platform,
        title: normalized.title,
        url: normalized.url,
        signals: JSON.stringify(signals),
        summary: normalized.summary,
        fingerprint: normalized.fingerprint,
        firstSeenAt: nowIso,
        status: "pending",
        batchId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
    if (result.changes > 0) inserted += 1;
    else duplicates += 1;
  }

  return { inserted, duplicates, filtered };
}

export function listRadarCandidates(
  db: AppDatabase,
  ownerSub: string,
  filter: RadarCandidateStatus | "all" = "pending",
  limit = DEFAULT_LIST_LIMIT,
): RadarCandidateView[] {
  const bounded = Math.max(1, Math.min(limit, LIST_LIMIT));
  return db
    .select()
    .from(radarCandidates)
    .where(
      filter === "all"
        ? eq(radarCandidates.ownerSub, ownerSub)
        : and(eq(radarCandidates.ownerSub, ownerSub), eq(radarCandidates.status, filter)),
    )
    .orderBy(desc(radarCandidates.firstSeenAt), desc(radarCandidates.id))
    .limit(bounded)
    .all()
    .map(toView);
}

/**
 * 词云只读数据源（ADR-106）：窗口内抓到的候选标题与 ≤120 字摘要。
 * 不返回链接与作者账号；词云只关心词频与时间。
 */
export function listRadarCloudSource(
  db: AppDatabase,
  ownerSub: string,
  sinceIso: string,
  limit = 300,
): KeywordCloudSourceDoc[] {
  const bounded = Math.max(1, Math.min(limit, 500));
  return db
    .select({
      title: radarCandidates.title,
      summary: radarCandidates.summary,
      firstSeenAt: radarCandidates.firstSeenAt,
    })
    .from(radarCandidates)
    .where(
      and(
        eq(radarCandidates.ownerSub, ownerSub),
        gte(radarCandidates.firstSeenAt, sinceIso),
      ),
    )
    .orderBy(desc(radarCandidates.firstSeenAt), desc(radarCandidates.id))
    .limit(bounded)
    .all()
    .map((row) => ({
      title: row.title,
      summary: row.summary,
      effectiveAt: row.firstSeenAt,
      source: "radar" as const,
      sourceCategory: null,
    }));
}

export function radarCandidateCounts(  db: AppDatabase,
  ownerSub: string,
): RadarCandidateCounts {
  const rows = db
    .select({ status: radarCandidates.status, n: sql<number>`count(*)` })
    .from(radarCandidates)
    .where(eq(radarCandidates.ownerSub, ownerSub))
    .groupBy(radarCandidates.status)
    .all();

  const counts: RadarCandidateCounts = {
    pending: 0,
    approved: 0,
    dismissed: 0,
    promoted: 0,
  };
  for (const row of rows) {
    if ((RADAR_CANDIDATE_STATUSES as readonly string[]).includes(row.status)) {
      counts[row.status as RadarCandidateStatus] = Number(row.n);
    }
  }
  return counts;
}

function readCandidate(
  db: AppDatabase,
  ownerSub: string,
  id: string,
): typeof radarCandidates.$inferSelect {
  const row = db
    .select()
    .from(radarCandidates)
    .where(and(eq(radarCandidates.id, id), eq(radarCandidates.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这条选题雷达候选");
  return row;
}

export interface ApproveRadarResult {
  candidate: RadarCandidateView;
  demandTopicId: string;
}

/**
 * 通过候选：生成一条 pending 需求主题，候选转 promoted。
 *
 * 已 promoted 的候选直接返回原结果，不重复建题。若需求主题已存在
 * （例如上一次更新候选失败后重试），按 `radar:<候选 id>` 找回原题，
 * 不新建、不覆盖。
 */
export function approveRadarCandidate(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): ApproveRadarResult {
  const nowIso = now.toISOString();
  const current = readCandidate(db, actor.sub, id);

  if (current.status === "dismissed") {
    throw new DomainError("INVALID_TRANSITION", "这条候选已经忽略了，不能再通过", {
      from: current.status,
      to: "promoted",
    });
  }
  if (current.status === "promoted" && current.promotedTopicId) {
    return { candidate: toView(current), demandTopicId: current.promotedTopicId };
  }
  if (!isRadarPlatform(current.platform)) {
    throw new DomainError("INTERNAL", "候选来源不认识");
  }

  let demandTopicId = "";
  try {
    const topic = createRadarDemandTopic(
      db,
      actor,
      {
        topicText: current.title,
        channel: current.platform,
        sourceUrl: current.url,
        candidateId: current.id,
      },
      nowIso,
    );
    demandTopicId = topic.id;
  } catch (error) {
    if (!isDomainError(error) || error.code !== "CONFLICT") throw error;
    const existing = db
      .select({ id: demandTopics.id })
      .from(demandTopics)
      .where(
        and(
          eq(demandTopics.channel, current.platform),
          eq(demandTopics.sourceTopicId, `radar:${current.id}`),
        ),
      )
      .get();
    if (!existing) throw error;
    demandTopicId = existing.id;
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(radarCandidates)
      .set({
        status: "promoted",
        promotedTopicId: demandTopicId,
        updatedAt: nowIso,
      })
      .where(eq(radarCandidates.id, current.id))
      .run();

    writeAudit(database, {
      actor,
      action: "radar.candidate.promote",
      targetType: "radar_candidate",
      targetId: current.id,
      detail: { platform: current.platform, demandTopicId },
      createdAt: nowIso,
    });
  });

  return {
    candidate: toView(readCandidate(db, actor.sub, current.id)),
    demandTopicId,
  };
}

export function dismissRadarCandidate(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): RadarCandidateView {
  const nowIso = now.toISOString();
  const current = readCandidate(db, actor.sub, id);
  if (current.status === "promoted") {
    throw new DomainError("INVALID_TRANSITION", "这条候选已经生成需求，不能再忽略", {
      from: current.status,
      to: "dismissed",
    });
  }
  if (current.status === "dismissed") return toView(current);

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(radarCandidates)
      .set({ status: "dismissed", updatedAt: nowIso })
      .where(eq(radarCandidates.id, current.id))
      .run();

    writeAudit(database, {
      actor,
      action: "radar.candidate.dismiss",
      targetType: "radar_candidate",
      targetId: current.id,
      detail: { platform: current.platform },
      createdAt: nowIso,
    });
  });

  return toView(readCandidate(db, actor.sub, current.id));
}
