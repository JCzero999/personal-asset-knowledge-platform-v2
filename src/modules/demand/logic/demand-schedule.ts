/**
 * 需求主题每天收一次。判定复用使用度复核的纯函数，小时单独配置，
 * 默认 04:10，避开 03:10 的资产复核。
 */

import {
  reviewTriggerLabel,
  shouldRunDaily,
  USAGE_REVIEW_TRIGGER_MINUTE,
} from "@/server/services/usage-review-schedule";

export const DEMAND_COLLECT_LAST_RUN_KEY = "demand_collect:last_run";
export const DEMAND_COLLECT_LAST_REPORT_KEY = "demand_collect:last_report";
export const DEFAULT_DEMAND_COLLECT_HOUR = 4;

export function parseDemandCollectHour(raw: string | null | undefined): number {
  const text = (raw ?? "").trim();
  if (!text) return DEFAULT_DEMAND_COLLECT_HOUR;

  const hour = Number(text);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return DEFAULT_DEMAND_COLLECT_HOUR;
  return hour;
}

export function demandCollectMinute(): number {
  return USAGE_REVIEW_TRIGGER_MINUTE;
}

export function shouldCollectDemand(
  lastRun: string | null | undefined,
  now: Date,
  hour: number,
): boolean {
  return shouldRunDaily(lastRun, now, hour, demandCollectMinute());
}

export function demandCollectTriggerLabel(hour: number): string {
  return reviewTriggerLabel(hour, demandCollectMinute());
}
