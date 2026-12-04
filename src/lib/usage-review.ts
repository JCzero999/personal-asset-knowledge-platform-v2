/**
 * 「资产复核」的接口形状（浏览器端用）。
 *
 * 与 `POST /api/admin/usage-review` 的返回值逐字段对应；这里单独声明一份，
 * 是为了客户端组件不必跨到服务端模块取类型（同 `lib/llm-settings.ts` 的做法）。
 */

export type UsageReviewLevel = "C" | "B" | "A" | "S";

export interface UsageReviewItem {
  id: string;
  title: string;
  from: UsageReviewLevel;
  to: UsageReviewLevel;
  trigger: "auto_upgrade" | "auto_downgrade";
  reason: string;
}

export interface UsageReviewFailure {
  id: string;
  title: string;
  message: string;
}

export interface UsageReviewResponse {
  scanned: number;
  adjusted: number;
  upgraded: number;
  downgraded: number;
  skippedLocked: number;
  failed: UsageReviewFailure[];
  items: UsageReviewItem[];
}
