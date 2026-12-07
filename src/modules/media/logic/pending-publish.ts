/**
 * 公众号「停在发表前」的本机提醒（自闭环 4 收尾）。
 *
 * 公众号个人订阅号没有发布接口权限，桥接只能把文案填进编辑器，最后一下由人点。
 * 这里回答两个问题：
 * 1. 现在有哪些 `wechat_mp` 文案已经生成 / 已填好，但还没有 `external_url`、未标记发布；
 * 2. 其中哪些今天还没提醒过。
 *
 * 判定集中在纯函数 `isPendingWechatCopy`；去重状态落在 `data/ops/pending-publish.json`，
 * 按本机本地日期记 copyId。每轮最多弹一条汇总，不按篇轰炸；标记发布后自然不再出现。
 */
import { and, eq } from "drizzle-orm";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { localDateKey, shiftDateKey } from "@/lib/commerce";
import type { AppDatabase } from "@/server/db/client";
import { mediaCopies, mediaEpisodes } from "@/server/db/schema";

/** 只有这三种状态算「文案已备好、在等人点发表」；发布中 / 失败 / 暂停不提醒。 */
export const PENDING_WECHAT_STATUSES = ["draft", "queued", "manual"] as const;
export type PendingWechatStatus = (typeof PENDING_WECHAT_STATUSES)[number];

/** 去重记录保留天数；超过后旧日期自动清掉。 */
export const PENDING_PUBLISH_KEEP_DAYS = 14;

export const PENDING_PUBLISH_TOAST_TITLE = "公众号有文案等你点发表";

export interface PendingWechatCopyInput {
  platform: string;
  status: string;
  body: string;
  externalUrl: string | null;
  publishedAt: string | null;
}

/**
 * 公众号待发表判定。
 *
 * - 平台必须是 `wechat_mp`；
 * - 状态是 `draft`（文案已生成）/ `queued`（已排期）/ `manual`（已填进编辑器等你点）；
 * - 正文非空，且没有 `externalUrl` / `publishedAt`；
 * - `published`、`publishing`、`failed`、`paused` 都不算，避免把失败或刚发出的当成待点。
 */
export function isPendingWechatCopy(copy: PendingWechatCopyInput): boolean {
  if (copy.platform !== "wechat_mp") return false;
  if (!(PENDING_WECHAT_STATUSES as readonly string[]).includes(copy.status)) {
    return false;
  }
  if (copy.externalUrl && copy.externalUrl.trim().length > 0) return false;
  if (copy.publishedAt) return false;
  return copy.body.trim().length > 0;
}

export interface PendingPublishItem {
  copyId: string;
  episodeId: string;
  episodeTitle: string;
  title: string;
  status: string;
  updatedAt: string;
}

/** 只读列出当前所有待发表公众号文案；页面与循环共用。 */
export function listPendingWechatCopies(
  db: AppDatabase,
  ownerSub: string,
): PendingPublishItem[] {
  return db
    .select({
      copyId: mediaCopies.id,
      episodeId: mediaCopies.episodeId,
      episodeTitle: mediaEpisodes.title,
      title: mediaCopies.title,
      platform: mediaCopies.platform,
      status: mediaCopies.status,
      body: mediaCopies.body,
      externalUrl: mediaCopies.externalUrl,
      publishedAt: mediaCopies.publishedAt,
      updatedAt: mediaCopies.updatedAt,
    })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaCopies.platform, "wechat_mp"),
      ),
    )
    .all()
    .filter(isPendingWechatCopy)
    .map((row) => ({
      copyId: row.copyId,
      episodeId: row.episodeId,
      episodeTitle: row.episodeTitle,
      title: row.title,
      status: row.status,
      updatedAt: row.updatedAt,
    }))
    .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
}

export interface PendingPublishDayRecord {
  copyIds: string[];
  notifiedAt: string;
}

export interface PendingPublishState {
  version: 1;
  updatedAt: string;
  days: Record<string, PendingPublishDayRecord>;
  lastNotifiedAt: string | null;
  lastNotifiedCount: number;
}

export function emptyPendingPublishState(
  now: Date = new Date(),
): PendingPublishState {
  return {
    version: 1,
    updatedAt: now.toISOString(),
    days: {},
    lastNotifiedAt: null,
    lastNotifiedCount: 0,
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 坏文件按「今天还没提醒」处理，不因为去重文件写坏拖垮运营循环。 */
export function loadPendingPublishState(file: string): PendingPublishState {
  try {
    const body = record(JSON.parse(readFileSync(file, "utf8")));
    const rawDays = record(body.days);
    const days: Record<string, PendingPublishDayRecord> = {};
    for (const [key, value] of Object.entries(rawDays)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
      const row = record(value);
      const copyIds = Array.isArray(row.copyIds)
        ? row.copyIds.filter((item): item is string => typeof item === "string")
        : [];
      if (copyIds.length === 0) continue;
      days[key] = {
        copyIds,
        notifiedAt:
          typeof row.notifiedAt === "string"
            ? row.notifiedAt
            : new Date(0).toISOString(),
      };
    }
    return {
      version: 1,
      updatedAt:
        typeof body.updatedAt === "string"
          ? body.updatedAt
          : new Date(0).toISOString(),
      days,
      lastNotifiedAt:
        typeof body.lastNotifiedAt === "string" ? body.lastNotifiedAt : null,
      lastNotifiedCount:
        typeof body.lastNotifiedCount === "number" ? body.lastNotifiedCount : 0,
    };
  } catch {
    return emptyPendingPublishState(new Date(0));
  }
}

export function savePendingPublishState(
  file: string,
  state: PendingPublishState,
): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

/**
 * 只保留最近若干天的日期记录。日期 key 是 `YYYY-MM-DD`，字符串比较即时间顺序。
 * 同时丢掉未来日期（系统时钟回拨留下的脏记录）。
 */
export function prunePendingPublishState(
  state: PendingPublishState,
  today: string,
  keepDays: number = PENDING_PUBLISH_KEEP_DAYS,
): PendingPublishState {
  const cutoff = shiftDateKey(today, -(Math.max(1, keepDays) - 1));
  const days: Record<string, PendingPublishDayRecord> = {};
  for (const [key, value] of Object.entries(state.days)) {
    if (key >= cutoff && key <= today) days[key] = value;
  }
  return { ...state, days };
}

/** 一天最多一条汇总 toast；标题最多列 3 篇，其余给总数。 */
export function buildPendingPublishMessage(items: PendingPublishItem[]): string {
  const titles = items.slice(0, 3).map((item) => item.title).join("、");
  const more = items.length > 3 ? ` 等 ${items.length} 篇` : "";
  return `${items.length} 篇公众号文案等你点发表：${titles}${more}。去 /admin/media 确认发表并登记链接。`;
}

export interface PendingPublishToast {
  show(title: string, body: string): Promise<void> | void;
  /** 关闭时只记录状态、不弹窗，也不占当天的提醒名额。 */
  enabled?: boolean;
}

export interface PendingPublishReminderOptions {
  db: AppDatabase;
  ownerSub: string;
  now?: Date;
  stateFile: string;
  toast?: PendingPublishToast | null;
  keepDays?: number;
}

export interface PendingPublishReminderResult {
  checkedAt: string;
  today: string;
  pending: PendingPublishItem[];
  /** 本次真正弹进汇总的文案；同一天已提醒过的不再出现。 */
  notified: PendingPublishItem[];
  summary: string | null;
  state: PendingPublishState;
  notifyError: string | null;
}

/**
 * 运营循环每轮调用一次：列待发表 → 去掉今天已提醒的 → 有新增就弹一条汇总 → 落盘。
 * 弹窗失败不占用当天名额（下一轮可以再试），也不向外抛。
 */
export async function runPendingPublishReminder(
  options: PendingPublishReminderOptions,
): Promise<PendingPublishReminderResult> {
  const now = options.now ?? new Date();
  const today = localDateKey(now);
  const pending = listPendingWechatCopies(options.db, options.ownerSub);
  const state = prunePendingPublishState(
    loadPendingPublishState(options.stateFile),
    today,
    options.keepDays,
  );

  const reminded = new Set(state.days[today]?.copyIds ?? []);
  const due = pending.filter((item) => !reminded.has(item.copyId));
  const toastEnabled = options.toast != null && options.toast.enabled !== false;

  let notified: PendingPublishItem[] = [];
  let summary: string | null = null;
  let notifyError: string | null = null;

  if (due.length > 0 && toastEnabled) {
    summary = buildPendingPublishMessage(due);
    try {
      await options.toast!.show(PENDING_PUBLISH_TOAST_TITLE, summary);
      notified = due;
      const nowIso = now.toISOString();
      state.days[today] = {
        copyIds: [...reminded, ...due.map((item) => item.copyId)],
        notifiedAt: nowIso,
      };
      state.lastNotifiedAt = nowIso;
      state.lastNotifiedCount = due.length;
    } catch (error) {
      notifyError = (error instanceof Error ? error.message : String(error))
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160);
    }
  }

  state.updatedAt = now.toISOString();
  savePendingPublishState(options.stateFile, state);

  return {
    checkedAt: state.updatedAt,
    today,
    pending,
    notified,
    summary,
    state,
    notifyError,
  };
}
