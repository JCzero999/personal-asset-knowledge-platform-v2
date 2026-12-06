/** 交付与经营的共享常量（ADR-066）：服务端与浏览器都能安全引用。 */

export const COST_CATEGORIES = ["ai", "storage", "tool", "other"] as const;

export type CostCategory = (typeof COST_CATEGORIES)[number];

export const COST_CATEGORY_LABELS: Record<CostCategory, string> = {
  ai: "模型调用",
  storage: "网盘与存储",
  tool: "工具订阅",
  other: "其他",
};

/** 这一期的月目标：1000 元。 */
export const DELIVERY_MONTHLY_TARGET_FEN = 100_000;
