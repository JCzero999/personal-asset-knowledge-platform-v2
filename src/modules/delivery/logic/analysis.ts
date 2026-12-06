import { localDateKey } from "@/lib/commerce";

/**
 * 经营分析（ADR-066）：只做算术，不读库、不写库。
 *
 * 口径：
 * - 收入只来自 revenue_entries，开支只来自 operating_costs，两边不复用、不互改。
 * - 全部按本地日历月统计，日期是 `YYYY-MM-DD` 字符串，比较用字典序。
 * - 没卖出东西时「还差几单」给 null，不给 0，避免把 0 单误读成已经够本。
 */

export interface RevenuePoint {
  entryDate: string;
  amountFen: number;
}

export interface CostPoint {
  spentAt: string;
  category: string;
  amountFen: number;
}

export interface DailyPoint {
  date: string;
  revenueFen: number;
  costFen: number;
  netFen: number;
}

export interface BusinessAnalysis {
  monthStart: string;
  monthEnd: string;
  today: string;
  revenueFen: number;
  costFen: number;
  netFen: number;
  orderCount: number;
  avgOrderFen: number | null;
  /** 本月净额是否已经不为负。 */
  breakeven: boolean;
  /** 按当前均价，还要几单才够本；已经够本或没有成交均价时为 null。 */
  ordersToBreakeven: number | null;
  monthlyTargetFen: number;
  /** 按当前均价，还要几单才到目标；没有成交均价时为 null。 */
  ordersToTarget: number | null;
  daysLeft: number;
  daily: readonly DailyPoint[];
  costByCategory: readonly { category: string; amountFen: number }[];
}

function lastDayOfMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** 当月边界与剩余天数；`daysLeft` 含今天。 */
export function monthBounds(now: Date): { start: string; end: string; daysLeft: number } {
  const year = now.getFullYear();
  const month = now.getMonth();
  const last = lastDayOfMonth(year, month);
  const start = `${year}-${pad(month + 1)}-01`;
  const end = `${year}-${pad(month + 1)}-${pad(last)}`;
  const daysLeft = last - now.getDate() + 1;
  return { start, end, daysLeft };
}

function inRange(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

export function analyzeBusiness(input: {
  revenue: readonly RevenuePoint[];
  costs: readonly CostPoint[];
  now: Date;
  monthlyTargetFen: number;
}): BusinessAnalysis {
  const { start, end, daysLeft } = monthBounds(input.now);
  const today = localDateKey(input.now);

  const revenue = input.revenue.filter((item) => inRange(item.entryDate, start, end));
  const costs = input.costs.filter((item) => inRange(item.spentAt, start, end));

  const revenueFen = revenue.reduce((sum, item) => sum + item.amountFen, 0);
  const costFen = costs.reduce((sum, item) => sum + item.amountFen, 0);
  const netFen = revenueFen - costFen;
  const orderCount = revenue.length;
  const avgOrderFen = orderCount > 0 ? Math.round(revenueFen / orderCount) : null;

  const ordersToBreakeven =
    netFen < 0 && avgOrderFen && avgOrderFen > 0 ? Math.ceil(-netFen / avgOrderFen) : null;
  const ordersToTarget =
    revenueFen < input.monthlyTargetFen && avgOrderFen && avgOrderFen > 0
      ? Math.ceil((input.monthlyTargetFen - revenueFen) / avgOrderFen)
      : null;

  // 按天铺满本月 1 号到今天，缺的补 0，方便界面直接画。
  const daily: DailyPoint[] = [];
  const cursor = new Date(input.now.getFullYear(), input.now.getMonth(), 1);
  const stop = localDateKey(input.now);
  while (localDateKey(cursor) <= stop) {
    const key = localDateKey(cursor);
    const dayRevenue = revenue
      .filter((item) => item.entryDate === key)
      .reduce((sum, item) => sum + item.amountFen, 0);
    const dayCost = costs
      .filter((item) => item.spentAt === key)
      .reduce((sum, item) => sum + item.amountFen, 0);
    daily.push({ date: key, revenueFen: dayRevenue, costFen: dayCost, netFen: dayRevenue - dayCost });
    cursor.setDate(cursor.getDate() + 1);
  }

  const byCategory = new Map<string, number>();
  for (const item of costs) {
    byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + item.amountFen);
  }
  const costByCategory = [...byCategory.entries()]
    .map(([category, amountFen]) => ({ category, amountFen }))
    .sort((a, b) => b.amountFen - a.amountFen);

  return {
    monthStart: start,
    monthEnd: end,
    today,
    revenueFen,
    costFen,
    netFen,
    orderCount,
    avgOrderFen,
    breakeven: netFen >= 0,
    ordersToBreakeven,
    monthlyTargetFen: input.monthlyTargetFen,
    ordersToTarget,
    daysLeft,
    daily,
    costByCategory,
  };
}
