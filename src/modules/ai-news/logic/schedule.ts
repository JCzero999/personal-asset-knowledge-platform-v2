import { and, eq, sql } from "drizzle-orm";

import type { AiNewsCollectReport } from "@/lib/ai-news";
import { localDateKey } from "@/lib/commerce";
import { shouldRunDaily } from "@/server/services/usage-review-schedule";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";

import {
  AI_NEWS_LAST_RUN_KEY,
  readAiNewsLastRun,
} from "./store";
import { collectAiNews, type AiNewsHttpClient } from "./collect";

/**
 * 每日采集调度（ADR-102）。
 *
 * 运营循环每 10 分钟一轮；本地时间过了设定时刻且「今天还没跑过」才跑。
 * 默认 07:10，可用 `AI_NEWS_COLLECT_TIME` 改（HH:MM）。只在运营循环内
 * 调用，不新增常驻进程；失败不自动重试，手动刷新仍可用。
 */

export const DEFAULT_AI_NEWS_COLLECT_TIME = "07:10";

export interface AiNewsCollectTime {
  hour: number;
  minute: number;
}

const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

export function parseAiNewsCollectTime(raw: string | null | undefined): AiNewsCollectTime {
  const text = (raw ?? "").trim();
  const match = TIME_PATTERN.exec(text);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  return { hour: 7, minute: 10 };
}

export function aiNewsCollectTriggerLabel(time: AiNewsCollectTime): string {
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
      key: AI_NEWS_LAST_RUN_KEY,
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
  input: { today: string; nowIso: string; previous: string | null; actor: ActorContext },
): void {
  const guard = and(
    eq(settings.key, AI_NEWS_LAST_RUN_KEY),
    eq(settings.valueEncrypted, input.today),
  );
  if (input.previous !== null) {
    db.update(settings)
      .set({
        valueEncrypted: input.previous,
        updatedAt: input.nowIso,
        updatedBy: input.actor.sub,
      })
      .where(guard)
      .run();
    return;
  }
  db.delete(settings).where(guard).run();
}

export interface AiNewsTickOptions {
  now?: Date;
  time?: AiNewsCollectTime;
  client?: AiNewsHttpClient;
}

/**
 * 到点才跑。没到点或今天已经跑过返回 null，不访问外网。
 * 数据库失败放开当天标记，下一轮还能再试；采集失败留在运行记录里，
 * 当天不再自动重试。
 */
export async function runAiNewsCollectTick(
  db: AppDatabase,
  actor: ActorContext,
  options: AiNewsTickOptions = {},
): Promise<AiNewsCollectReport | null> {
  const now = options.now ?? new Date();
  const time = options.time ?? parseAiNewsCollectTime(process.env.AI_NEWS_COLLECT_TIME);
  const lastRun = readAiNewsLastRun(db);

  if (!shouldRunDaily(lastRun, now, time.hour, time.minute)) return null;

  const claim = { today: localDateKey(now), nowIso: now.toISOString() };
  if (!claimDailyRun(db, actor, claim)) return null;

  try {
    return await collectAiNews(db, actor, {
      trigger: "schedule",
      now,
      client: options.client,
    });
  } catch (error) {
    releaseDailyRun(db, { ...claim, previous: lastRun, actor });
    throw error;
  }
}
