/**
 * 本机运营循环的心跳（由 scripts/ops-loop.mts 每轮写入 data/ops/status.json）。
 *
 * 只读，不改业务数据。页面用它回答一个问题：桥接和循环现在是不是活着。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface OpsStatusView {
  /** 最后一轮跑完的时间，本地时间字符串。 */
  updatedAt: string | null;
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
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** 解析写法可能变更的 status.json；坏数据只当作「没有心跳」，不抛错。 */
export function parseOpsStatus(raw: string): OpsStatusView | null {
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

  return {
    updatedAt: text(root.updated_at),
    tickCount: typeof root.tick_count === "number" ? root.tick_count : 0,
    loopStartedAt: text(root.loop_started_at),
    bridge: {
      up: bridge.up === true,
      wechatApi: bridge.wechatApi === true,
      checkedAt: text(bridge.checked_at),
    },
    lastErrorCount: Array.isArray(media.errors) ? media.errors.length : 0,
  };
}

/** 读不到文件返回 null；页面据此显示「循环还没跑过」。 */
export function readOpsStatus(file: string): OpsStatusView | null {
  try {
    return parseOpsStatus(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function defaultOpsStatusFile(): string {
  return join(process.cwd(), "data", "ops", "status.json");
}
