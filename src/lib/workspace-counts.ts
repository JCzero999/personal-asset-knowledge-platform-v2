import type { WorkStatus } from "@/domain/objects";
import type { ObjectSummary } from "@/server/ports/object-repository";

/**
 * 摘要 → 工作台计数的换算（纯函数）。
 *
 * 计数只来自 `summarize` 的 SQL 分组，不再「取一批对象再 filter」：
 * 一旦取样有上限（曾经是 200 条），侧栏数字就会比真实库少，和系统页打架。
 */

export interface SummaryCounts {
  total: number;
  assets: number;
  works: number;
  internal: number;
  external: number;
  /** 作品四阶段；资产没有阶段，恒为 0。 */
  stages: Record<WorkStatus, number>;
}

/** 空摘要（空库、或不带条件但一条都没有）。 */
export function emptySummaryCounts(): SummaryCounts {
  return {
    total: 0,
    assets: 0,
    works: 0,
    internal: 0,
    external: 0,
    stages: { draft: 0, finished: 0, published: 0, practiced: 0 },
  };
}

/**
 * 把 `type × library × status` 的分组累加成侧栏需要的几个数字。
 * `total` 用摘要自己的合计，保证「全部内容」和分组之和永远一致。
 */
export function countsFromSummary(summary: ObjectSummary): SummaryCounts {
  const counts = emptySummaryCounts();
  counts.total = summary.total;

  for (const group of summary.groups) {
    if (group.type === "asset") counts.assets += group.count;
    else counts.works += group.count;

    if (group.library === "internal") counts.internal += group.count;
    else counts.external += group.count;

    if (group.type === "work" && group.status && group.status in counts.stages) {
      counts.stages[group.status] += group.count;
    }
  }

  return counts;
}
