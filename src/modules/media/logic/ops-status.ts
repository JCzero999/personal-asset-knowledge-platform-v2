/**
 * 本机运营循环的心跳（由 scripts/ops-loop.mts 每轮写入 data/ops/status.json）。
 *
 * 只读，不改业务数据。页面用它回答两个问题：
 * 1. 桥接和循环现在是不是活着；
 * 2. 最近一轮保活检查发现了什么、有没有还没恢复的故障。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  formatLocalStamp,
  isHeartbeatStale,
  parseOpsTimestamp,
} from "./ops-health";

export interface OpsCheckView {
  id: string;
  label: string;
  state: "ok" | "fail" | "unknown";
  detail: string;
  nextStep: string | null;
  checkedAt: string | null;
}

export interface OpsFaultView {
  check: string;
  label: string;
  consecutive: number;
  firstFailureAt: string | null;
  lastFailureAt: string | null;
  alertedAt: string | null;
  detail: string | null;
  nextStep: string | null;
}

export interface OpsAlertView {
  at: string | null;
  kind: "down" | "recovered";
  check: string;
  title: string;
  message: string;
  nextStep: string | null;
}

export interface PendingPublishStatusItem {
  copyId: string;
  episodeId: string | null;
  episodeTitle: string | null;
  title: string;
  status: string;
}

export interface PendingPublishStatusView {
  checkedAt: string | null;
  count: number;
  notifiedToday: number;
  lastNotifiedAt: string | null;
  items: PendingPublishStatusItem[];
}

export interface OpsStatusView {
  /** 最后一轮跑完的时间，原始字符串（历史字段是 UTC）。 */
  updatedAt: string | null;
  /** 同一时间的本机本地显示值。 */
  updatedAtLocal: string | null;
  /** 最后一轮 tick 的 ISO 时间，保活检查用它判断新鲜度。 */
  lastTickAt: string | null;
  lastTickAtLocal: string | null;
  /** 按当前时间算，心跳是否已经超过 25 分钟没更新。 */
  heartbeatStale: boolean;
  /** 本次循环启动以来跑过多少轮。 */
  tickCount: number;
  loopStartedAt: string | null;
  bridge: {
    up: boolean;
    wechatApi: boolean;
    checkedAt: string | null;
  };
  /** 本轮运营循环收集到的错误条数，不是历史累计。 */
  lastErrorCount: number;
  checks: OpsCheckView[];
  activeFaults: OpsFaultView[];
  /** 公众号待发表提醒的本轮快照；旧 status.json 没有时为 null。 */
  pendingPublish: PendingPublishStatusView | null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function checkState(value: unknown): OpsCheckView["state"] {
  return value === "ok" || value === "fail" ? value : "unknown";
}

function parseChecks(value: unknown): OpsCheckView[] {
  if (!Array.isArray(value)) return [];
  const checks: OpsCheckView[] = [];
  for (const item of value) {
    const row = record(item);
    const id = text(row.id);
    if (!id) continue;
    checks.push({
      id,
      label: text(row.label) ?? id,
      state: checkState(row.state),
      detail: text(row.detail) ?? "",
      nextStep: text(row.nextStep),
      checkedAt: text(row.checkedAt),
    });
  }
  return checks;
}

function parseFaults(value: unknown): OpsFaultView[] {
  if (!Array.isArray(value)) return [];
  const faults: OpsFaultView[] = [];
  for (const item of value) {
    const row = record(item);
    const check = text(row.check);
    if (!check) continue;
    const consecutive = typeof row.consecutive === "number" ? row.consecutive : 0;
    faults.push({
      check,
      label: text(row.label) ?? check,
      consecutive,
      firstFailureAt: text(row.firstFailureAt),
      lastFailureAt: text(row.lastFailureAt),
      alertedAt: text(row.alertedAt),
      detail: text(row.detail),
      nextStep: text(row.nextStep),
    });
  }
  return faults;
}

function parsePendingPublish(value: unknown): PendingPublishStatusView | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = record(value);
  const items: PendingPublishStatusItem[] = [];
  if (Array.isArray(row.items)) {
    for (const entry of row.items) {
      const item = record(entry);
      const copyId = text(item.copyId);
      const title = text(item.title);
      if (!copyId || !title) continue;
      items.push({
        copyId,
        episodeId: text(item.episodeId),
        episodeTitle: text(item.episodeTitle),
        title,
        status: text(item.status) ?? "unknown",
      });
    }
  }
  return {
    checkedAt: text(row.checkedAt),
    count: typeof row.count === "number" ? row.count : items.length,
    notifiedToday: typeof row.notifiedToday === "number" ? row.notifiedToday : 0,
    lastNotifiedAt: text(row.lastNotifiedAt),
    items,
  };
}

/** 解析写法可能变更的 status.json；坏数据只当作「没有心跳」，不抛错。 */
export function parseOpsStatus(
  raw: string,
  now: Date = new Date(),
): OpsStatusView | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;

  const root = record(data);
  const bridge = record(root.bridge);
  const media = record(root.media);
  const health = record(root.health);
  const lastTickAt = text(root.lastTickAt);
  const updatedAt = text(root.updated_at);
  const heartbeatAt =
    lastTickAt && parseOpsTimestamp(lastTickAt) ? lastTickAt : updatedAt;

  return {
    updatedAt,
    updatedAtLocal: formatLocalStamp(heartbeatAt),
    lastTickAt,
    lastTickAtLocal: formatLocalStamp(lastTickAt),
    heartbeatStale: isHeartbeatStale(heartbeatAt, now),
    tickCount: typeof root.tick_count === "number" ? root.tick_count : 0,
    loopStartedAt: text(root.loop_started_at),
    bridge: {
      up: bridge.up === true,
      wechatApi: bridge.wechatApi === true,
      checkedAt: text(bridge.checked_at),
    },
    lastErrorCount: Array.isArray(media.errors) ? media.errors.length : 0,
    checks: parseChecks(root.checks),
    activeFaults: parseFaults(health.activeFaults),
    pendingPublish: parsePendingPublish(root.pendingPublish),
  };
}

/** 读不到文件返回 null；页面据此显示「循环还没跑过」。 */
export function readOpsStatus(
  file: string,
  now: Date = new Date(),
): OpsStatusView | null {
  try {
    return parseOpsStatus(readFileSync(file, "utf8"), now);
  } catch {
    return null;
  }
}

export function defaultOpsStatusFile(): string {
  return join(process.cwd(), "data", "ops", "status.json");
}

export function defaultAlertsFile(): string {
  return join(process.cwd(), "data", "ops", "alerts.json");
}

export function defaultAlertHistoryFile(): string {
  return join(process.cwd(), "data", "ops", "alerts.jsonl");
}

/** 解析 alerts.jsonl；坏行跳过，不因为一行写坏丢掉全部历史。 */
export function parseAlertHistory(raw: string, limit = 20): OpsAlertView[] {
  const alerts: OpsAlertView[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let body: unknown;
    try {
      body = JSON.parse(line);
    } catch {
      continue;
    }
    const row = record(body);
    const kind = row.kind === "down" || row.kind === "recovered" ? row.kind : null;
    const check = text(row.check);
    if (!kind || !check) continue;
    alerts.push({
      at: text(row.at) ?? text(row.ts),
      kind,
      check,
      title: text(row.title) ?? check,
      message: text(row.message) ?? "",
      nextStep: text(row.nextStep),
    });
  }
  return limit > 0 ? alerts.slice(-limit) : alerts;
}

export function readAlertHistory(file: string, limit = 20): OpsAlertView[] {
  try {
    return parseAlertHistory(readFileSync(file, "utf8"), limit);
  } catch {
    return [];
  }
}

/** 给页面用的「多少分钟前」；无法解析返回 null。 */
export function heartbeatAgeMinutes(
  value: unknown,
  now: Date = new Date(),
): number | null {
  const at = parseOpsTimestamp(value);
  if (!at) return null;
  return Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000));
}
