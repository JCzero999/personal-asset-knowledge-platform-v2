import { and, eq, gte, lt, sql } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import { localDayRange } from "@/lib/commerce";
import type { MediaPublishMode, MediaPlatformId } from "@/lib/media";
import { isMediaPublishMode } from "@/lib/media";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { mediaCopies, mediaEpisodes, mediaSettings } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { isRecord, readPositiveInt } from "./fields";

/**
 * 自媒体运营设置：发布模式与每日上限。
 *
 * 默认 manual：平台只准备文案，最后一下由人点。
 * 打开 auto 后，运营循环可以把到期的期交给本机桥接自动发布，
 * 但仍受每日上限约束；桥接不可用时退回 manual，不伪造成功。
 */

export interface MediaSettingsView {
  ownerSub: string;
  publishMode: MediaPublishMode;
  dailyLimit: number;
  /** 是否允许只读读取自己作品下的评论；默认关闭（ADR-074）。 */
  commentsEnabled: boolean;
  /** 是否允许运营循环把已通过需求自动装配成知识包与一期；默认关闭（ADR-079）。 */
  demandDailyAssembly: boolean;
  /** 是否允许新线索按规则自动转成待审核需求；默认关闭（ADR-080）。 */
  leadAutoDemand: boolean;
  /** 是否把没有 publishAt 的待发布期自动排到下一个可用发布日；默认开启（ADR-081）。 */
  autoScheduleEnabled: boolean;
  /** 自动排期的本地时间，`HH:mm`；默认 20:00（ADR-081）。 */
  autoScheduleTime: string;
  /** 是否允许运营循环每天只读采集自己作品的公开数据；默认开启（ADR-084）。 */
  metricsAutoEnabled: boolean;
  /** 是否允许运营循环每周固定窗口跑一次数据反馈分析；默认开启（ADR-096）。 */
  feedbackAutoEnabled: boolean;
  /** 每周自动分析的本地星期：1=周一 … 7=周日；默认周一。 */
  feedbackWeekday: number;
  /** 每周自动分析的本地时间，`HH:mm`；默认 06:30。 */
  feedbackTime: string;
  updatedAt: string | null;
}

const DEFAULT_LIMIT = 3;
export const DEFAULT_AUTO_SCHEDULE_TIME = "20:00";
export const DEFAULT_FEEDBACK_WEEKDAY = 1;
export const DEFAULT_FEEDBACK_TIME = "06:30";
const SCHEDULE_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * 校验并归一化自动排期时间。只接受 `HH:mm`，范围 00:00–23:59。
 * 迁移层也有同样的 CHECK；这里防止 API 传入非法值。
 */
export function readAutoScheduleTime(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("自动排期时间要写成 HH:mm", { field: "autoScheduleTime" });
  }
  const value = raw.trim();
  if (!SCHEDULE_TIME_PATTERN.test(value)) {
    throw new ValidationError("自动排期时间要写成 HH:mm（00:00–23:59）", {
      field: "autoScheduleTime",
    });
  }
  return value;
}

/** 数据反馈每周自动分析的本地时间；规则与自动排期一致（ADR-096）。 */
export function readFeedbackTime(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ValidationError("数据反馈时间要写成 HH:mm", { field: "feedbackTime" });
  }
  const value = raw.trim();
  if (!SCHEDULE_TIME_PATTERN.test(value)) {
    throw new ValidationError("数据反馈时间要写成 HH:mm（00:00–23:59）", {
      field: "feedbackTime",
    });
  }
  return value;
}

/** 每周自动分析日：1=周一 … 7=周日。 */
export function readFeedbackWeekday(raw: unknown): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 7) {
    throw new ValidationError("数据反馈星期要在 1（周一）到 7（周日）之间", {
      field: "feedbackWeekday",
    });
  }
  return value;
}

export function readMediaSettings(db: AppDatabase, ownerSub: string): MediaSettingsView {
  const row = db.select().from(mediaSettings).where(eq(mediaSettings.ownerSub, ownerSub)).get();
  if (!row) {
    return {
      ownerSub,
      publishMode: "manual",
      dailyLimit: DEFAULT_LIMIT,
      commentsEnabled: false,
      demandDailyAssembly: false,
      leadAutoDemand: false,
      autoScheduleEnabled: true,
      autoScheduleTime: DEFAULT_AUTO_SCHEDULE_TIME,
      metricsAutoEnabled: true,
      feedbackAutoEnabled: true,
      feedbackWeekday: DEFAULT_FEEDBACK_WEEKDAY,
      feedbackTime: DEFAULT_FEEDBACK_TIME,
      updatedAt: null,
    };
  }
  return {
    ownerSub: row.ownerSub,
    publishMode: row.publishMode as MediaPublishMode,
    dailyLimit: row.dailyLimit,
    commentsEnabled: row.commentsEnabled === 1,
    demandDailyAssembly: row.demandDailyAssembly === 1,
    leadAutoDemand: row.leadAutoDemand === 1,
    autoScheduleEnabled: row.autoScheduleEnabled === 1,
    autoScheduleTime: row.autoScheduleTime,
    metricsAutoEnabled: row.metricsAutoEnabled === 1,
    feedbackAutoEnabled: row.feedbackAutoEnabled === 1,
    feedbackWeekday: row.feedbackWeekday,
    feedbackTime: row.feedbackTime,
    updatedAt: row.updatedAt,
  };
}

export function saveMediaSettings(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): MediaSettingsView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = readMediaSettings(db, actor.sub);
  const publishMode = body.publishMode ?? current.publishMode;
  if (!isMediaPublishMode(publishMode)) {
    throw new ValidationError("发布模式只能是 manual 或 auto", { field: "publishMode" });
  }
  const dailyLimit =
    body.dailyLimit === undefined
      ? current.dailyLimit
      : readPositiveInt(body.dailyLimit, "dailyLimit", 20);
  const commentsEnabled =
    body.commentsEnabled === undefined ? current.commentsEnabled : Boolean(body.commentsEnabled);
  const demandDailyAssembly =
    body.demandDailyAssembly === undefined
      ? current.demandDailyAssembly
      : Boolean(body.demandDailyAssembly);
  const leadAutoDemand =
    body.leadAutoDemand === undefined
      ? current.leadAutoDemand
      : Boolean(body.leadAutoDemand);
  const autoScheduleEnabled =
    body.autoScheduleEnabled === undefined
      ? current.autoScheduleEnabled
      : Boolean(body.autoScheduleEnabled);
  const autoScheduleTime =
    body.autoScheduleTime === undefined
      ? current.autoScheduleTime
      : readAutoScheduleTime(body.autoScheduleTime);
  const metricsAutoEnabled =
    body.metricsAutoEnabled === undefined
      ? current.metricsAutoEnabled
      : Boolean(body.metricsAutoEnabled);
  const feedbackAutoEnabled =
    body.feedbackAutoEnabled === undefined
      ? current.feedbackAutoEnabled
      : Boolean(body.feedbackAutoEnabled);
  const feedbackWeekday =
    body.feedbackWeekday === undefined
      ? current.feedbackWeekday
      : readFeedbackWeekday(body.feedbackWeekday);
  const feedbackTime =
    body.feedbackTime === undefined
      ? current.feedbackTime
      : readFeedbackTime(body.feedbackTime);

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(mediaSettings)
      .values({
        ownerSub: actor.sub,
        publishMode,
        dailyLimit,
        commentsEnabled: commentsEnabled ? 1 : 0,
        demandDailyAssembly: demandDailyAssembly ? 1 : 0,
        leadAutoDemand: leadAutoDemand ? 1 : 0,
        autoScheduleEnabled: autoScheduleEnabled ? 1 : 0,
        autoScheduleTime,
        metricsAutoEnabled: metricsAutoEnabled ? 1 : 0,
        feedbackAutoEnabled: feedbackAutoEnabled ? 1 : 0,
        feedbackWeekday,
        feedbackTime,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: mediaSettings.ownerSub,
        set: {
          publishMode,
          dailyLimit,
          commentsEnabled: commentsEnabled ? 1 : 0,
          demandDailyAssembly: demandDailyAssembly ? 1 : 0,
          leadAutoDemand: leadAutoDemand ? 1 : 0,
          autoScheduleEnabled: autoScheduleEnabled ? 1 : 0,
          autoScheduleTime,
          metricsAutoEnabled: metricsAutoEnabled ? 1 : 0,
          feedbackAutoEnabled: feedbackAutoEnabled ? 1 : 0,
          feedbackWeekday,
          feedbackTime,
          updatedAt: nowIso,
        },
      })
      .run();

    writeAudit(database, {
      actor,
      action: "media.settings.update",
      targetType: "media_settings",
      targetId: actor.sub,
      detail: {
        publishMode,
        dailyLimit,
        commentsEnabled,
        demandDailyAssembly,
        leadAutoDemand,
        autoScheduleEnabled,
        autoScheduleTime,
        metricsAutoEnabled,
        feedbackAutoEnabled,
        feedbackWeekday,
        feedbackTime,
      },
      createdAt: nowIso,
    });
  });

  return readMediaSettings(db, actor.sub);
}

/** 今天已经发到某平台的条数。`today` 是本地日期 key，跨零点按本地日历切天。 */
export function publishedToday(
  db: AppDatabase,
  ownerSub: string,
  platform: MediaPlatformId,
  today: string,
): number {
  const { start, end } = localDayRange(today);
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaCopies.platform, platform),
        eq(mediaCopies.status, "published"),
        gte(mediaCopies.publishedAt, start),
        lt(mediaCopies.publishedAt, end),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
}
