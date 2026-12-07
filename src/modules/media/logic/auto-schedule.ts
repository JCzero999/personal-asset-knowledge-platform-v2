import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { mediaCopies, mediaEpisodes } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { readMediaSettings, readAutoScheduleTime } from "./settings-service";

/**
 * 内容自动排期（ADR-081）。
 *
 * 新一期生成后不再由人设发布时间：把「还没有 publishAt、状态是 draft / ready」
 * 的期排到下一个可用本地发布日的 HH:mm（默认 20:00）。每天最多排 1 期，
 * 已有 publishAt 不覆盖。排期后走既有 `prepare` / `queued` 路径：文案从
 * draft 改 queued、期改 scheduled，到点仍由 `dispatchDueEpisodes` 交给桥接。
 *
 * 这里只写 `publishAt` 与状态，不直接调桥接、不点「发表」；关闭开关时零写入。
 */

export const AUTO_SCHEDULE_AUDIT_ACTION = "media.episode.auto_schedule";

/** 最多向后找 10 年；占满时宁可报错，也不覆盖已有排期。 */
const MAX_SLOT_DAYS = 3650;

/** 一期被排期后的结果。 */
export interface AutoScheduleItem {
  episodeId: string;
  publishAt: string;
}

export interface AutoScheduleResult {
  enabled: boolean;
  scheduled: AutoScheduleItem[];
  /** 本轮符合条件、进入排期计算的期数。 */
  candidates: number;
  reason: string | null;
}

export interface AutoScheduleOptions {
  now?: Date;
  /** 只处理这些期；自动装配用它只给新生一期排期，tick 不传则兜底全部。 */
  episodeIds?: string[];
}

/**
 * 下一个可用发布日的时间点。
 *
 * - 本机本地日历计算，跨零点 / 月末由 `Date` 自动进位；
 * - 当天 HH:mm 还没到就取今天，已到或正好到就取次日；
 * - `occupiedLocalDates` 里的本地日期已有排期，跳过并顺延。
 */
export function nextScheduleSlot(
  now: Date,
  time: string,
  occupiedLocalDates: ReadonlySet<string> = new Set(),
): Date {
  const normalized = readAutoScheduleTime(time);
  const [hour, minute] = normalized.split(":").map(Number);
  const slotOn = (offsetDays: number) =>
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offsetDays,
      hour,
      minute,
      0,
      0,
    );

  let offset = now.getTime() >= slotOn(0).getTime() ? 1 : 0;
  for (let attempt = 0; attempt < MAX_SLOT_DAYS; attempt += 1) {
    const slot = slotOn(offset);
    if (!occupiedLocalDates.has(localDateKey(slot))) return slot;
    offset += 1;
  }
  throw new Error("未来 10 年的发布日都已被占用，没有可用的自动排期日期");
}

/**
 * 运营循环的一轮自动排期。开关关闭时直接返回，不读候选、不写业务表。
 *
 * 已有 `publishAt` 的期（包括今天已排的）会占住对应的本地日期，
 * 所以同一天最多只有一期被排；积压会按天顺延，而不是挤在同一天。
 */
export function autoScheduleEpisodes(
  db: AppDatabase,
  actor: ActorContext,
  options: AutoScheduleOptions = {},
): AutoScheduleResult {
  const now = options.now ?? new Date();
  const settings = readMediaSettings(db, actor.sub);
  if (!settings.autoScheduleEnabled) {
    return {
      enabled: false,
      scheduled: [],
      candidates: 0,
      reason: "未打开自动排期，行为与以前一致",
    };
  }

  if (options.episodeIds && options.episodeIds.length === 0) {
    return { enabled: true, scheduled: [], candidates: 0, reason: null };
  }

  const conditions = [
    eq(mediaEpisodes.ownerSub, actor.sub),
    isNull(mediaEpisodes.publishAt),
    inArray(mediaEpisodes.status, ["draft", "ready"]),
  ];
  if (options.episodeIds) {
    conditions.push(inArray(mediaEpisodes.id, options.episodeIds));
  }

  const candidates = db
    .select({ id: mediaEpisodes.id })
    .from(mediaEpisodes)
    .where(and(...conditions))
    .orderBy(asc(mediaEpisodes.createdAt), asc(mediaEpisodes.id))
    .all();

  if (candidates.length === 0) {
    return { enabled: true, scheduled: [], candidates: 0, reason: null };
  }

  // 已有排期占住本地日期：不论是已发布、排队还是人工设的，都不再塞第二期。
  const occupied = new Set<string>();
  const existing = db
    .select({ publishAt: mediaEpisodes.publishAt })
    .from(mediaEpisodes)
    .where(
      and(
        eq(mediaEpisodes.ownerSub, actor.sub),
        isNotNull(mediaEpisodes.publishAt),
      ),
    )
    .all();
  for (const row of existing) {
    if (row.publishAt) occupied.add(localDateKey(new Date(row.publishAt)));
  }

  const planned: AutoScheduleItem[] = [];
  for (const candidate of candidates) {
    const slot = nextScheduleSlot(now, settings.autoScheduleTime, occupied);
    const publishAt = slot.toISOString();
    occupied.add(localDateKey(slot));
    planned.push({ episodeId: candidate.id, publishAt });
  }

  const nowIso = now.toISOString();
  const scheduled: AutoScheduleItem[] = [];
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    for (const item of planned) {
      // 再带一次 isNull：即使同进程外有人刚设了 publishAt，也不覆盖。
      const updated = database
        .update(mediaEpisodes)
        .set({ publishAt: item.publishAt, status: "scheduled", updatedAt: nowIso })
        .where(
          and(
            eq(mediaEpisodes.id, item.episodeId),
            eq(mediaEpisodes.ownerSub, actor.sub),
            isNull(mediaEpisodes.publishAt),
            inArray(mediaEpisodes.status, ["draft", "ready"]),
          ),
        )
        .run();
      if (updated.changes === 0) continue;

      // 与 prepareCopies 一致的排队语义：已备好的草稿文案转 queued。
      database
        .update(mediaCopies)
        .set({ status: "queued", updatedAt: nowIso })
        .where(
          and(
            eq(mediaCopies.episodeId, item.episodeId),
            eq(mediaCopies.status, "draft"),
          ),
        )
        .run();

      writeAudit(database, {
        actor,
        action: AUTO_SCHEDULE_AUDIT_ACTION,
        targetType: "media_episode",
        targetId: item.episodeId,
        detail: { publishAt: item.publishAt },
        createdAt: nowIso,
      });
      scheduled.push(item);
    }
  });

  return { enabled: true, scheduled, candidates: candidates.length, reason: null };
}
