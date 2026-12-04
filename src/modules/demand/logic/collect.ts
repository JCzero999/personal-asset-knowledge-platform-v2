import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { writeAudit } from "@/server/services/audit-service";
import type { DemandCollectReport } from "@/lib/demand-topic";

import { collectChannels, readChannelEnv, type ChannelEnvSource, type ChannelOutcome } from "./channels";
import { insertCollectedCandidate } from "./demand-service";
import { writeDemandCollectReport } from "./demand-state";

/**
 * 跑一轮采集。网络失败记在结果里，不抛到进程外。
 * 缺密钥是跳过，不是崩溃。不把令牌或原始响应写进库。
 */

export interface CollectOptions {
  env?: ChannelEnvSource;
  fetchImpl?: typeof fetch;
  now?: Date;
  trigger: "schedule" | "manual";
}

export async function collectDemandTopics(
  db: AppDatabase,
  actor: ActorContext,
  options: CollectOptions,
): Promise<DemandCollectReport> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const outcomes = await collectChannels(readChannelEnv(options.env), options.fetchImpl);

  return db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    let inserted = 0;
    let duplicates = 0;
    const channels = outcomes.map((outcome) => {
      const tallied = tally(database, outcome, nowIso);
      inserted += tallied.inserted;
      duplicates += tallied.duplicates;
      return tallied;
    });

    const report: DemandCollectReport = {
      at: nowIso,
      trigger: options.trigger,
      inserted,
      duplicates,
      channels,
    };

    writeDemandCollectReport(database, report, actor.sub);
    writeAudit(database, {
      actor,
      action: "demand.topic.collect",
      targetType: "demand_topic",
      targetId: null,
      detail: {
        trigger: report.trigger,
        inserted: report.inserted,
        duplicates: report.duplicates,
        channels: report.channels,
      },
      createdAt: nowIso,
    });

    return report;
  });
}

function tally(db: AppDatabase, outcome: ChannelOutcome, nowIso: string) {
  let inserted = 0;
  let duplicates = 0;
  if (outcome.status === "ok") {
    for (const candidate of outcome.candidates) {
      const result = insertCollectedCandidate(db, candidate, nowIso);
      if (result === "inserted") inserted += 1;
      else duplicates += 1;
    }
  }

  return {
    channel: outcome.channel,
    status: outcome.status,
    inserted,
    duplicates,
    reason: outcome.reason,
  };
}

export function formatDemandCollectLog(report: DemandCollectReport): string {
  const skipped = report.channels.filter((item) => item.status === "skipped").length;
  const failed = report.channels.filter((item) => item.status === "failed").length;
  return `[demand-collect] 完成：新增 ${report.inserted}，重复 ${report.duplicates}，跳过 ${skipped}，失败 ${failed}`;
}
