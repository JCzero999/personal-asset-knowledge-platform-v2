import type { IconName } from "@/components/icon";

/**
 * 三条流程页的唯一定义处（首页右侧入口卡与流程页左侧栏共用）。
 *
 * 名字刻意用大白话：页面上不出现「状态机」三个字，用户看到的是
 * 「一条内容的一生 / 作品怎么推进 / 资产怎么升级」。
 */

export type FlowKey = "main" | "work" | "asset";

export interface FlowEntry {
  key: FlowKey;
  /** 入口卡左上角的小标（如「主流程」）。 */
  kicker: string;
  title: string;
  /** 一句话说明，入口卡第二行。 */
  desc: string;
  href: string;
  icon: IconName;
}

export const FLOW_ENTRIES: readonly FlowEntry[] = [
  {
    key: "main",
    kicker: "主流程",
    title: "一条内容的一生",
    desc: "从外部资料到内库资产，会经过哪几个岔路口",
    href: "/flows/main",
    icon: "workflow",
  },
  {
    key: "work",
    kicker: "作品线",
    title: "作品怎么推进",
    desc: "草稿、已完成、已发布、已实践",
    href: "/flows/work",
    icon: "book",
  },
  {
    key: "asset",
    kicker: "资产线",
    title: "资产怎么升级",
    desc: "打分分流、人工复核，再落到 S / A / B / C",
    href: "/flows/asset",
    icon: "sparkles",
  },
];

export function flowHref(key: FlowKey): string {
  return `/flows/${key}`;
}
