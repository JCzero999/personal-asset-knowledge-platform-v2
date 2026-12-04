import { describe, expect, it } from "vitest";

import { countsFromSummary, emptySummaryCounts } from "@/lib/workspace-counts";
import type { ObjectSummary } from "@/server/ports/object-repository";

/**
 * 摘要 → 侧栏计数：数字只能从 SQL 分组累加，不能依赖「取一批再 filter」。
 */

const empty: ObjectSummary = { total: 0, groups: [] };

describe("countsFromSummary", () => {
  it("空摘要得到全 0，四个阶段都在", () => {
    expect(countsFromSummary(empty)).toEqual({
      total: 0,
      assets: 0,
      works: 0,
      internal: 0,
      external: 0,
      stages: { draft: 0, finished: 0, published: 0, practiced: 0 },
    });
    expect(emptySummaryCounts()).toEqual(countsFromSummary(empty));
  });

  it("按类型、库别、阶段累加，资产不计入阶段", () => {
    const summary: ObjectSummary = {
      total: 7,
      groups: [
        { type: "work", library: "external", status: "draft", count: 2 },
        { type: "work", library: "external", status: "finished", count: 1 },
        { type: "work", library: "external", status: "published", count: 1 },
        { type: "work", library: "external", status: "practiced", count: 1 },
        { type: "asset", library: "external", status: null, count: 1 },
        { type: "asset", library: "internal", status: null, count: 1 },
      ],
    };

    expect(countsFromSummary(summary)).toEqual({
      total: 7,
      assets: 2,
      works: 5,
      internal: 1,
      external: 6,
      stages: { draft: 2, finished: 1, published: 1, practiced: 1 },
    });
  });

  it("total 跟随摘要合计，分组之和与它一致", () => {
    const summary: ObjectSummary = {
      total: 12,
      groups: [
        { type: "work", library: "external", status: "draft", count: 10 },
        { type: "asset", library: "internal", status: null, count: 2 },
      ],
    };

    const counts = countsFromSummary(summary);
    expect(counts.total).toBe(12);
    expect(counts.assets + counts.works).toBe(12);
    expect(counts.internal + counts.external).toBe(12);
  });

  it("未知/空阶段不会污染计数", () => {
    const summary: ObjectSummary = {
      total: 2,
      groups: [
        // 脏数据兜底：作品没有 status 时不计入任何阶段。
        { type: "work", library: "external", status: null, count: 1 },
        { type: "asset", library: "external", status: "draft", count: 1 },
      ],
    };

    const counts = countsFromSummary(summary);
    expect(counts.stages).toEqual({ draft: 0, finished: 0, published: 0, practiced: 0 });
    expect(counts.works).toBe(1);
    expect(counts.assets).toBe(1);
  });
});
