/**
 * 销售反馈维度（ADR-058）。
 *
 * 这是一个**新的、独立的**观察角度，不修改现有六维外库打分与五维内库打分。
 * 卖不动只说明这段时间没卖出去，不等于内容本身不合格；
 * 这里只给建议，不自动降级、不自动归档。
 */

export const SALES_FEEDBACK_DIMENSION = "sales";

export type SalesSuggestion = "none" | "observe" | "consider_archive";

export interface SalesFeedback {
  /** 0–5；未上架时没有销售信号，返回 null。 */
  score: number | null;
  label: string;
  note: string;
  suggestion: SalesSuggestion;
}

export interface SalesFeedbackInput {
  listed: boolean;
  /** 最近一次上架距今天数；没有上架时传 null。 */
  listingAgeDays: number | null;
  /** 最近 30 天归因到这份知识包的成交笔数。 */
  soldCount: number;
  revenueFen: number;
}

const OBSERVE_DAYS = 14;
const ARCHIVE_DAYS = 30;

export function salesFeedback(input: SalesFeedbackInput): SalesFeedback {
  if (!input.listed) {
    return {
      score: null,
      label: "未上架",
      note: "还没有上架，销售反馈维度暂无数据。",
      suggestion: "none",
    };
  }

  if (input.soldCount >= 10) {
    return {
      score: 5,
      label: "热卖",
      note: "近 30 天成交 10 笔以上。可以优先补同主题的下一份知识包。",
      suggestion: "none",
    };
  }
  if (input.soldCount >= 4) {
    return {
      score: 4,
      label: "稳定",
      note: "近 30 天有持续成交。",
      suggestion: "none",
    };
  }
  if (input.soldCount >= 1) {
    return {
      score: 3,
      label: "有成交",
      note: "近 30 天已经卖出，但数量还少；先观察标题、价格和交付说明。",
      suggestion: "observe",
    };
  }

  const age = input.listingAgeDays ?? 0;
  if (age < OBSERVE_DAYS) {
    return {
      score: 3,
      label: "观察中",
      note: `上架还不到 ${OBSERVE_DAYS} 天，先别急着下结论。`,
      suggestion: "observe",
    };
  }

  return {
    score: 2,
    label: "卖不动",
    note: "这段时间没有成交。只说明卖得不好，不说明内容不合格；可以换封面、标题或价格，再考虑归档。",
    suggestion: age >= ARCHIVE_DAYS ? "consider_archive" : "observe",
  };
}

/** 把「上架时间」换成整数天；未来时间按 0 天处理。 */
export function listingAgeDays(listedAt: string | null, now: Date): number | null {
  if (!listedAt) return null;
  const time = Date.parse(listedAt);
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.floor((now.getTime() - time) / (24 * 60 * 60 * 1_000)));
}
