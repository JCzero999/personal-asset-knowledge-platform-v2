import { and, eq, sql } from "drizzle-orm";

import {
  INGEST_DEFAULT_COLLECT_TIME,
  type IngestRunReport,
} from "@/lib/ingest";
import { localDateKey } from "@/lib/commerce";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";
import { shouldRunDaily } from "@/server/services/usage-review-schedule";

import { runIngest, type RunIngestOptions } from "./pipeline";
import {
  INGEST_LAST_RUN_KEY,
  readIngestEnabled,
  readIngestLastRun,
} from "./store";

/**
 * 每日入库调度（ADR-136）。
 *
 * 运营循环每 10 分钟一轮；本地时间过了设定时刻且今天还没跑过才跑。
 * 默认 07:00，可用 `INGEST_COLLECT_TIME` 改（HH:MM）。只在既有
 * ops-loop 内调用，不新增常驻进程；失败只记录，当天不再自动重试。
 */

export interface IngestCollectTime {
  hour: number;
  minute: number;
}

const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

export function parseIngestCollectTime(raw: string | null | undefined): IngestCollectTime {
  const text = (raw ?? "").trim();
  const match = TIME_PATTERN.exec(text);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  const [hour, minute] = INGEST_DEFAULT_COLLECT_TIME.split(":").map(Number);
  return { hour, minute };
}

export function ingestCollectTriggerLabel(time: IngestCollectTime): string {
  return `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
}

function claimDailyRun(
  db: AppDatabase,
  actor: ActorContext,
  input: { today: string; nowIso: string },
): boolean {
  const result = db
    .insert(settings)
    .values({
      key: INGEST_LAST_RUN_KEY,
      valueEncrypted: input.today,
      updatedAt: input.nowIso,
      updatedBy: actor.sub,
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: input.today,
        updatedAt: input.nowIso,
        updatedBy: actor.sub,
      },
      where: sql`${settings.valueEncrypted} <> ${input.today}`,
    })
    .run();
  return result.changes > 0;
}

function releaseDailyRun(
  db: AppDatabase,
  actor: ActorContext,
  input: { today: string; previous: string | null; nowIso: string },
): void {
  const guard = and(
    eq(settings.key, INGEST_LAST_RUN_KEY),
    eq(settings.valueEncrypted, input.today),
  );
  if (input.previous !== null) {
    db.update(settings)
      .set({
        valueEncrypted: input.previous,
        updatedAt: input.nowIso,
        updatedBy: actor.sub,
      })
      .where(guard)
      .run();
    return;
  }
  db.delete(settings).where(guard).run();
}

export interface IngestTickOptions extends Omit<RunIngestOptions, "trigger"> {
  time?: IngestCollectTime;
}

/**
 * 到点才跑。每日开关关闭、没到点或今天已经跑过都返回 null，不访问外网。
 * 采集 / 模型失败留在运行记录里，当天不再自动重试；手动 CLI 不受此限制。
 */
export async function runIngestTick(
  db: AppDatabase,
  actor: ActorContext,
  options: IngestTickOptions = {},
): Promise<IngestRunReport | null> {
  if (!readIngestEnabled(db)) return null;

  const now = options.now ?? new Date();
  const time = options.time ?? parseIngestCollectTime(process.env.INGEST_COLLECT_TIME);
  const lastRun = readIngestLastRun(db);

  if (!shouldRunDaily(lastRun, now, time.hour, time.minute)) return null;

  const claim = { today: localDateKey(now), nowIso: now.toISOString() };
  if (!claimDailyRun(db, actor, claim)) return null;

  try {
    return await runIngest(db, actor, { ...options, trigger: "schedule" });
  } catch (error) {
    releaseDailyRun(db, actor, { ...claim, previous: lastRun });
    throw error;
  }
}
