/**
 * 花费消耗计算（ADR-105）。
 *
 * 纯函数，不碰数据库：给定同一天的余额点，按时间顺序走一遍。
 * 余额下降记消耗，余额上升记充值（充值不计入消耗）。
 * 等价于「当天首条余额 − 当天最新余额 + 充值」，但没有充值时为 0，
 * 不会把充值算成负消耗。
 */

export interface BalancePoint {
  capturedAt: string;
  balanceFen: number;
  currency: string;
}

export interface ConsumptionSummary {
  consumptionFen: number;
  rechargeFen: number;
  firstBalanceFen: number | null;
  lastBalanceFen: number | null;
  /** 参与计算的余额点数量。 */
  points: number;
}

const EMPTY: ConsumptionSummary = {
  consumptionFen: 0,
  rechargeFen: 0,
  firstBalanceFen: null,
  lastBalanceFen: null,
  points: 0,
};

/**
 * 同一天、同币种的余额序列 → 当日消耗与充值。
 *
 * 只取最后一条余额的币种：DeepSeek 只有 CNY；将来多渠道若出现币种切换，
 * 从新币种的第一条重新开始算，不把两种币混在一起。
 */
export function computeConsumption(points: readonly BalancePoint[]): ConsumptionSummary {
  const sorted = [...points]
    .filter((point) => Number.isFinite(point.balanceFen) && point.balanceFen >= 0)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));

  if (sorted.length === 0) return { ...EMPTY };

  const currency = sorted[sorted.length - 1].currency;
  const same = sorted.filter((point) => point.currency === currency);
  if (same.length === 0) return { ...EMPTY };

  let consumptionFen = 0;
  let rechargeFen = 0;

  for (let index = 1; index < same.length; index += 1) {
    const delta = same[index - 1].balanceFen - same[index].balanceFen;
    if (delta > 0) {
      consumptionFen += delta;
    } else if (delta < 0) {
      rechargeFen += -delta;
    }
  }

  return {
    consumptionFen,
    rechargeFen,
    firstBalanceFen: same[0].balanceFen,
    lastBalanceFen: same[same.length - 1].balanceFen,
    points: same.length,
  };
}

/** 当天截至最新一条的消耗；余额没变就是 0，不是「无数据」。 */
export function todayConsumption(points: readonly BalancePoint[]): number | null {
  if (points.length === 0) return null;
  return computeConsumption(points).consumptionFen;
}
