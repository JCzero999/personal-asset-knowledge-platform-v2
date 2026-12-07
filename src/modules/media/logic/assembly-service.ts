import { and, desc, eq, gt, gte, lt } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import type { MediaPlatformId } from "@/lib/media";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { demandAssemblyRuns, demandTopics, generatedPacks } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import type { AssetAiDeps } from "@/shared/contracts/asset-ai";
import { listApprovedDemandTopics } from "@/shared/contracts/demand-topics";
import { generateKnowledgePack } from "@/shared/contracts/studio-generation";

import { autoScheduleEpisodes } from "./auto-schedule";
import { prepareCopies, type PrepareDeps } from "./copy-service";
import { createEpisode } from "./episode-service";
import { readMediaSettings } from "./settings-service";
import { demandTopicFingerprint } from "./topic-fingerprint";

export { demandTopicFingerprint };

/**
 * 已通过需求 → 知识包 → 一期的每日自动装配（ADR-079）。
 *
 * 这是 ADR-069「不因自动通过而自动生成」的唯一显式例外，默认关闭：
 * - 只处理 `approved`，不碰 pending / rejected；
 * - 每天最多执行 1 次（成功或失败都算一次），按本机本地日历切天；
 * - 7 天内同一题目指纹（规范化标题）已装配过就跳过；
 * - 复用人工路径的 `generateKnowledgePack` / `createEpisode` / `prepareCopies`；
 * - 生产物写 `generated_by = auto-assembly`，关联原 demandTopicId；
 * - 失败写 `failed` + 原因，当天不重试；不自动发布、不打分、不进内库。
 */

export const ASSEMBLY_DEDUPE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const REASON_MAX = 300;

export type DemandAssemblyStatus = "disabled" | "skipped" | "done" | "failed";

export interface DemandAssemblyResult {
  enabled: boolean;
  status: DemandAssemblyStatus;
  reason: string | null;
  demandTopicId: string | null;
  packId: string | null;
  episodeId: string | null;
  fingerprint: string | null;
  runId: string | null;
}

export interface DemandAssemblyDeps {
  /** 模型调用替身；不传时走已绑定的真实模型。 */
  ai?: AssetAiDeps;
  /** 文案生成依赖；测试用它避免真实公众号改写与 Chrome。 */
  prepare?: PrepareDeps;
  /** 目标平台；不传时按现有文案规则用全部已接入图文平台。 */
  platforms?: MediaPlatformId[];
}

export interface DemandAssemblyOptions {
  now?: Date;
  deps?: DemandAssemblyDeps;
}

export interface DemandAssemblyRunView {
  id: string;
  demandTopicId: string;
  topicText: string;
  topicFingerprint: string;
  packId: string | null;
  episodeId: string | null;
  status: "done" | "failed";
  reason: string | null;
  runAt: string;
}

/** 页面只读：最近的自动装配记录，带原始题目方便核对。 */
export function listRecentAssemblyRuns(
  db: AppDatabase,
  ownerSub: string,
  limit = 10,
): DemandAssemblyRunView[] {
  return db
    .select({
      id: demandAssemblyRuns.id,
      demandTopicId: demandAssemblyRuns.demandTopicId,
      topicText: demandTopics.topicText,
      topicFingerprint: demandAssemblyRuns.topicFingerprint,
      packId: demandAssemblyRuns.packId,
      episodeId: demandAssemblyRuns.episodeId,
      status: demandAssemblyRuns.status,
      reason: demandAssemblyRuns.reason,
      runAt: demandAssemblyRuns.runAt,
    })
    .from(demandAssemblyRuns)
    .innerJoin(demandTopics, eq(demandAssemblyRuns.demandTopicId, demandTopics.id))
    .where(eq(demandAssemblyRuns.ownerSub, ownerSub))
    .orderBy(desc(demandAssemblyRuns.runAt), desc(demandAssemblyRuns.id))
    .limit(Math.max(1, Math.min(limit, 50)))
    .all()
    .map((row) => ({
      ...row,
      status: row.status as "done" | "failed",
    }));
}

/**
 * 题目指纹：NFKC、小写、去掉空白与标点。
 *
 * 实现在 `topic-fingerprint.ts`，与线索自动转需求共用同一口径；
 * 这里保留同名再导出，旧调用方不用改。
 */

function skipped(reason: string): DemandAssemblyResult {
  return {
    enabled: true,
    status: "skipped",
    reason,
    demandTopicId: null,
    packId: null,
    episodeId: null,
    fingerprint: null,
    runId: null,
  };
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, REASON_MAX);
}

function recordRun(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    demandTopicId: string;
    fingerprint: string;
    packId: string | null;
    episodeId: string | null;
    status: "done" | "failed";
    reason: string | null;
    nowIso: string;
  },
): string {
  const id = ulid();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(demandAssemblyRuns)
      .values({
        id,
        ownerSub: actor.sub,
        demandTopicId: input.demandTopicId,
        topicFingerprint: input.fingerprint,
        packId: input.packId,
        episodeId: input.episodeId,
        status: input.status,
        reason: input.reason,
        runAt: input.nowIso,
        createdAt: input.nowIso,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "media.demand.auto_assembly",
      targetType: "demand_topic",
      targetId: input.demandTopicId,
      detail: {
        status: input.status,
        fingerprint: input.fingerprint,
        packId: input.packId,
        episodeId: input.episodeId,
        reason: input.reason,
      },
      createdAt: input.nowIso,
    });
  });
  return id;
}

/** 同一天是否已经尝试过（成功或失败都算）。 */
function attemptedToday(
  db: AppDatabase,
  ownerSub: string,
  today: string,
): boolean {
  const { start, end } = localDayRange(today);
  const row = db
    .select({ id: demandAssemblyRuns.id })
    .from(demandAssemblyRuns)
    .where(
      and(
        eq(demandAssemblyRuns.ownerSub, ownerSub),
        gte(demandAssemblyRuns.runAt, start),
        lt(demandAssemblyRuns.runAt, end),
      ),
    )
    .get();
  return Boolean(row);
}

/** 近 7 天已经装配过的题目指纹：成功记录与已生成的知识包都算。 */
function recentlyAssembledFingerprints(
  db: AppDatabase,
  ownerSub: string,
  cutoffIso: string,
): Set<string> {
  const fingerprints = new Set<string>();

  const runs = db
    .select({ fingerprint: demandAssemblyRuns.topicFingerprint })
    .from(demandAssemblyRuns)
    .where(
      and(
        eq(demandAssemblyRuns.ownerSub, ownerSub),
        eq(demandAssemblyRuns.status, "done"),
        gt(demandAssemblyRuns.runAt, cutoffIso),
      ),
    )
    .all();
  for (const row of runs) fingerprints.add(row.fingerprint);

  // 人工点「生成知识包」也算同一主题装过，避免自动装配重复产出。
  const packs = db
    .select({ topicText: generatedPacks.topicText })
    .from(generatedPacks)
    .where(
      and(
        eq(generatedPacks.ownerSub, ownerSub),
        gt(generatedPacks.generatedAt, cutoffIso),
      ),
    )
    .all();
  for (const row of packs) fingerprints.add(demandTopicFingerprint(row.topicText));

  return fingerprints;
}

/**
 * 运营循环的一轮每日装配。开关关闭时直接返回，不读不写业务表。
 * 失败不抛出，交给调用方写入状态；只有记录本身写不进去时才会抛。
 */
export async function runDailyDemandAssembly(
  db: AppDatabase,
  actor: ActorContext,
  options: DemandAssemblyOptions = {},
): Promise<DemandAssemblyResult> {
  const now = options.now ?? new Date();
  const settings = readMediaSettings(db, actor.sub);
  if (!settings.demandDailyAssembly) {
    return {
      enabled: false,
      status: "disabled",
      reason: "未打开「已通过需求自动装配」，行为与以前一致",
      demandTopicId: null,
      packId: null,
      episodeId: null,
      fingerprint: null,
      runId: null,
    };
  }

  const today = localDateKey(now);
  if (attemptedToday(db, actor.sub, today)) {
    return skipped("今天已经装配过一次（成功或失败），不重复执行");
  }

  const nowIso = now.toISOString();
  const cutoffIso = new Date(now.getTime() - ASSEMBLY_DEDUPE_DAYS * DAY_MS).toISOString();
  const blocked = recentlyAssembledFingerprints(db, actor.sub, cutoffIso);

  const candidates = listApprovedDemandTopics(db)
    .map((topic) => ({ topic, fingerprint: demandTopicFingerprint(topic.topicText) }))
    .filter((item) => !blocked.has(item.fingerprint));

  if (candidates.length === 0) {
    return skipped(
      "没有可装配的已通过需求：没有 approved，或近 7 天同一题目都已装配过",
    );
  }

  const chosen = candidates[0];
  let packId: string | null = null;
  let episodeId: string | null = null;

  try {
    const pack = await generateKnowledgePack(db, actor, chosen.topic.id, {
      ...(options.deps?.ai ?? {}),
      generatedBy: "auto-assembly",
      now,
    });
    packId = pack.id;

    const episode = await createEpisode(
      db,
      actor,
      { sourceKind: "pack", sourceId: pack.id },
      now,
    );
    episodeId = episode.id;

    // 自动装配本身不直接发布；排期由 ADR-081 的自动排期规则补 publishAt，
    // 关闭自动排期时一期停在 ready / 待发布。
    await prepareCopies(db, actor, episode.id, {
      platforms: options.deps?.platforms,
      now,
      deps: options.deps?.prepare,
    });

    // 自动装配生成后立即按自动排期规则补 publishAt（ADR-081）。
    // 排期失败不否定已经生成的知识包 / 一期：留给下一轮 tick 兜底。
    try {
      autoScheduleEpisodes(db, actor, { now, episodeIds: [episode.id] });
    } catch {
      // 内容已落库，排期是附加动作；失败不写 failed，不影响当天装配结果。
    }

    const runId = recordRun(db, actor, {
      demandTopicId: chosen.topic.id,
      fingerprint: chosen.fingerprint,
      packId,
      episodeId,
      status: "done",
      reason: null,
      nowIso,
    });

    return {
      enabled: true,
      status: "done",
      reason: null,
      demandTopicId: chosen.topic.id,
      packId,
      episodeId,
      fingerprint: chosen.fingerprint,
      runId,
    };
  } catch (error) {
    const reason = errorText(error);
    const runId = recordRun(db, actor, {
      demandTopicId: chosen.topic.id,
      fingerprint: chosen.fingerprint,
      packId,
      episodeId,
      status: "failed",
      reason,
      nowIso,
    });

    return {
      enabled: true,
      status: "failed",
      reason,
      demandTopicId: chosen.topic.id,
      packId,
      episodeId,
      fingerprint: chosen.fingerprint,
      runId,
    };
  }
}
