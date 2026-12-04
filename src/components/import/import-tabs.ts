/**
 * `/import` 的分区（ADR-041）。
 *
 * 分区是 URL 状态：`?tab=import|extract`，缺省 `import`。解析放在这个没有
 * `"use client"` 的模块里，服务端页面与客户端总控共用同一份判定，
 * 刷新、前进 / 后退、分享链接都回到同一屏。
 */

export const importTabs = ["import", "extract"] as const;
export type ImportTab = (typeof importTabs)[number];

/** 只认两个值；其余一律回到「批量导入」，不报错也不留白屏。 */
export function parseImportTab(value: string | string[] | null | undefined): ImportTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "extract" ? "extract" : "import";
}
