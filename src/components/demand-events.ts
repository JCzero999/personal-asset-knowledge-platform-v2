"use client";

/**
 * 需求主题队列的页内通知。
 *
 * 补录、审核、候选通过都会改变队列；这些动作分布在不同的客户端组件里，
 * 用一个简单的 window 事件通知队列按当前筛选重新拉取，避免整页刷新。
 */
export const DEMAND_TOPICS_CHANGED_EVENT = "demand-topics:changed";

export function notifyDemandTopicsChanged() {
  window.dispatchEvent(new Event(DEMAND_TOPICS_CHANGED_EVENT));
}
