import { and, eq, sql } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { RadarCollectReport } from "@/lib/radar";
import {
  reviewTriggerLabel,
  shouldRunDaily,
  USAGE_REVIEW_TRIGGER_MINUTE,
} from "@/server/services/usage-review-schedule";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";

import { RADAR_SOURCES } from "./adapters";
import {
  collectRadar,
  type RadarBridge,
  type RadarCollectTrigger,
} from "./collect";
import { isRadarSourceEnabled, readRadarSettings } from "./settings";

/**
 * 选题雷达每天在固定窗口触发（ADR-083），沿用需求采集的每日判定：
 * 本地时间过了触发时刻且「今天还没跑过」才跑。默认 04:10 + 30 分钟，
 * 避开需求采集；可用 `RADAR_COLLECT_HOUR` 改小时。
 *
 * 每天的轮次上限（每源 ≤3 轮）与 30 秒间隔在 `collect.ts` 里判断；
 * 这个文件只负责「今天要不要跑这一轮」。
 */

export const RADAR_LAST_RUN_KEY = "radar:last_run";
export const DEFAULT_RADAR_COLLECT_HOUR = 4;
export const RADAR_COLLECT_MINUTE = USAGE_REVIEW_TRIGGER_MINUTE + 30;

export function parseRadarCollectHour(raw: string | null | undefined): number {
  const text = (raw ?? "").trim();
  if (!text) return DEFAULT_RADAR_COLLECT_HOUR;
  const hour = Number(text);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return DEFAULT_RADAR_COLLECT_HOUR;
  }
  return hour;
}

export function shouldCollectRadar(
  lastRun: string | null | undefined,
  now: Date,
  hour: number,
): boolean {
  return shouldRunDaily(lastRun, now, hour, RADAR_COLLECT_MINUTE);
}

export function radarCollectTriggerLabel(hour: number): string {
  return reviewTriggerLabel(hour, RADAR_COLLECT_MINUTE);
}

export function readRadarLastRun(db: AppDatabase): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, RADAR_LAST_RUN_KEY))
    .get();
  return row?.value ?? null;
}

function claimRadarRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string },
): boolean {
  const values = {
    key: RADAR_LAST_RUN_KEY,
    valueEncrypted: input.today,
    updatedAt: input.nowIso,
    updatedBy: input.actorSub,
  };
  const result = db
    .insert(settings)
    .values(values)
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: values.valueEncrypted,
        updatedAt: values.updatedAt,
        updatedBy: values.updatedBy,
      },
      where: sql`${settings.valueEncrypted} <> ${input.today}`,
    })
    .run();
  return result.changes > 0;
}

function releaseRadarRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string; previous: string | null },
): void {
  const guard = and(
    eq(settings.key, RADAR_LAST_RUN_KEY),
    eq(settings.valueEncrypted, input.today),
  );
  if (input.previous !== null) {
    db.update(settings)
      .set({
        valueEncrypted: input.previous,
        updatedAt: input.nowIso,
        updatedBy: input.actorSub,
      })
      .where(guard)
      .run();
    return;
  }
  db.delete(settings).where(guard).run();
}

export interface RadarTickOptions {
  now?: Date;
  hour?: number;
  bridge?: RadarBridge | null;
  trigger?: RadarCollectTrigger;
}

/**
 * 整轮都没有真正尝试过（全部 skipped，且不是「今天已抓满」）时，这一轮不算
 * 当天的调度额度：放开 `radar:last_run`，下一轮运营循环还能再试。
 * 公众号 / 视频号这类没有公开入口的来源、以及已达到每日 3 轮的来源不触发重试，
 * 避免每 10 分钟空转写库。
 */
function reportWorthRetry(
  db: AppDatabase,
  ownerSub: string,
  report: RadarCollectReport,
): boolean {
  const settingsView = readRadarSettings(db, ownerSub);
  const enabledPublic = RADAR_SOURCES.filter(
    (source) =>
      source.publiclyAccessible &&
      isRadarSourceEnabled(settingsView, source.platform),
  );
  if (enabledPublic.length === 0) return false;

  const byPlatform = new Map(report.platforms.map((item) => [item.platform, item]));
  let sawSkipped = false;
  for (const source of enabledPublic) {
    const item = byPlatform.get(source.platform);
    if (!item) continue;
    if (item.status === "ok" || item.status === "failed") return false;
    if (item.reason && item.reason.includes("今天这个来源已经抓过")) return false;
    sawSkipped = true;
  }
  return sawSkipped;
}

/**
 * 到点才跑。没到点或今天已经跑过返回 null，不访问外网。
 * 数据库失败放开当天标记，下一轮还能再试；整轮 skipped 不占当天额度。
 */
export async function runRadarCollectTick(
  db: AppDatabase,
  actor: ActorContext,
  options: RadarTickOptions = {},
): Promise<RadarCollectReport | null> {
  const now = options.now ?? new Date();
  const hour =
    options.hour ?? parseRadarCollectHour(process.env.RADAR_COLLECT_HOUR);
  const lastRun = readRadarLastRun(db);

  if (!shouldCollectRadar(lastRun, now, hour)) return null;

  const claim = {
    today: localDateKey(now),
    nowIso: now.toISOString(),
    actorSub: actor.sub,
  };
  if (!claimRadarRun(db, claim)) return null;

  try {
    const report = await collectRadar(db, actor, {
      bridge: options.bridge,
      now,
      trigger: options.trigger ?? "schedule",
    });
    if (reportWorthRetry(db, actor.sub, report)) {
      releaseRadarRun(db, { ...claim, previous: lastRun });
    }
    return report;
  } catch (error) {
    releaseRadarRun(db, { ...claim, previous: lastRun });
    throw error;
  }
}
