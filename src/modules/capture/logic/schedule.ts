import { and, eq, sql } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { ContentFetchReport } from "@/lib/content-capture";
import { readRadarSettings } from "@/modules/radar";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";
import { shouldRunDaily } from "@/server/services/usage-review-schedule";

import { fetchContent } from "./fetch";
import type { CaptureHttpClient } from "./http";
import {
  CAPTURE_LAST_RUN_KEY,
  readCaptureLastRun,
  recordContentFetchRun,
  writeCaptureSetting,
} from "./store";

/**
 * 每日内容抓取调度（ADR-107）。
 *
 * 运营循环每 10 分钟一轮；本地时间过了设定时刻且今天还没跑过才跑。
 * 关键词复用选题雷达已保存的词，每天轮换一个，不另外维护一份。
 * 公众号没有公开搜索，固定写一条 skipped 运行记录；不新增常驻进程。
 */

export const DEFAULT_CAPTURE_COLLECT_TIME = "08:20";

export interface CaptureCollectTime {
  hour: number;
  minute: number;
}

const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

export function parseCaptureCollectTime(raw: string | null | undefined): CaptureCollectTime {
  const text = (raw ?? "").trim();
  const match = TIME_PATTERN.exec(text);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  return { hour: 8, minute: 20 };
}

export function captureCollectTriggerLabel(time: CaptureCollectTime): string {
  return `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
}

/** 按本机日期轮换关键词：同一天始终同一词，失败不换词。 */
export function pickDailyKeyword(keywords: readonly string[], now: Date): string | null {
  if (keywords.length === 0) return null;
  const day = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000,
  );
  return keywords[((day % keywords.length) + keywords.length) % keywords.length] ?? null;
}

function claimDailyRun(
  db: AppDatabase,
  actor: ActorContext,
  input: { today: string; nowIso: string },
): boolean {
  const result = db
    .insert(settings)
    .values({
      key: CAPTURE_LAST_RUN_KEY,
      valueEncrypted: input.today,
      updatedAt: input.nowIso,
      updatedBy: actor.sub,
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: { valueEncrypted: input.today, updatedAt: input.nowIso, updatedBy: actor.sub },
      where: sql`${settings.valueEncrypted} <> ${input.today}`,
    })
    .run();
  return result.changes > 0;
}

function releaseDailyRun(
  db: AppDatabase,
  actor: ActorContext,
  input: { today: string; nowIso: string; previous: string | null },
): void {
  const guard = and(
    eq(settings.key, CAPTURE_LAST_RUN_KEY),
    eq(settings.valueEncrypted, input.today),
  );
  if (input.previous !== null) {
    writeCaptureSetting(db, actor, CAPTURE_LAST_RUN_KEY, input.previous, input.nowIso);
    return;
  }
  db.delete(settings).where(guard).run();
}

export interface CaptureTickOptions {
  now?: Date;
  time?: CaptureCollectTime;
  client?: CaptureHttpClient;
}

export interface CaptureTickResult {
  date: string;
  keyword: string | null;
  bilibili: ContentFetchReport | null;
  wechat: ContentFetchReport | null;
  reason: string | null;
}

export async function runCaptureCollectTick(
  db: AppDatabase,
  actor: ActorContext,
  options: CaptureTickOptions = {},
): Promise<CaptureTickResult | null> {
  const now = options.now ?? new Date();
  const time = options.time ?? parseCaptureCollectTime(process.env.CAPTURE_COLLECT_TIME);
  const lastRun = readCaptureLastRun(db);

  if (!shouldRunDaily(lastRun, now, time.hour, time.minute)) return null;

  const claim = { today: localDateKey(now), nowIso: now.toISOString() };
  if (!claimDailyRun(db, actor, claim)) return null;

  try {
    const radar = readRadarSettings(db, actor.sub);
    if (!radar.enabled) {
      const reason = "选题雷达总开关关闭，内容抓取跳过";
      recordContentFetchRun(db, {
        ownerSub: actor.sub,
        platform: "bilibili",
        mode: "keyword",
        sourceType: "radar",
        keyword: null,
        url: null,
        status: "skipped",
        fetched: 0,
        inserted: 0,
        duplicates: 0,
        failed: 0,
        reason,
        startedAt: claim.nowIso,
        finishedAt: claim.nowIso,
      });
      return {
        date: claim.today,
        keyword: null,
        bilibili: null,
        wechat: null,
        reason,
      };
    }

    const keyword = pickDailyKeyword(radar.keywords, now);
    if (!keyword) {
      return {
        date: claim.today,
        keyword: null,
        bilibili: null,
        wechat: null,
        reason: "没有保存关键词，内容抓取跳过",
      };
    }

    const bilibili = await fetchContent(
      db,
      actor,
      {
        platform: "bilibili",
        mode: "keyword",
        keyword,
        sourceType: "radar",
      },
      { now, client: options.client, trigger: "schedule" },
    );

    // 公众号固定跳过：把「没有公开搜索、robots 不允许自动抓」写进运行记录，
    // 页面不用猜为什么没有公众号条目。不访问 mp.weixin.qq.com。
    const wechat = await fetchContent(
      db,
      actor,
      {
        platform: "wechat_mp",
        mode: "keyword",
        keyword,
        sourceType: "radar",
      },
      { now, client: options.client, trigger: "schedule" },
    );

    return {
      date: claim.today,
      keyword,
      bilibili,
      wechat,
      reason: bilibili.reason,
    };
  } catch (error) {
    releaseDailyRun(db, actor, { ...claim, previous: lastRun });
    throw error;
  }
}
