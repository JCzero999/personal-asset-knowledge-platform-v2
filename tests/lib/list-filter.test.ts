import { describe, expect, it } from "vitest";

import {
  buildFilterCloud,
  buildFilterKeys,
  canonicalFilterWord,
  filterTagFontSize,
  matchesFilterKeys,
  tokenizeFilterText,
} from "@/lib/list-filter";

const ITEMS = [
  { id: "1", title: "简历模板与求职面试", tags: ["小红书", "待审核"] },
  { id: "2", title: "简历写作指南", tags: ["小红书", "待审核"] },
  { id: "3", title: "求职面试问题", tags: ["B站", "待审核"] },
  { id: "4", title: "AI 工具与模型", tags: ["公众号", "已通过"] },
  { id: "5", title: "AI 模型观察", tags: ["公众号", "已通过"] },
];

describe("词云筛选纯函数", () => {
  it("显式标签权重更高，重复词进词云", () => {
    const tags = buildFilterCloud(ITEMS);
    const byLabel = new Map(tags.map((tag) => [tag.label, tag]));
    expect(byLabel.get("小红书")?.count).toBe(4);
    expect(byLabel.get("简历")?.count).toBe(2);
    expect(tags.length).toBeGreaterThanOrEqual(4);
  });

  it("同义词合并成同一个键：AI 与人工智能", () => {
    expect(canonicalFilterWord("人工智能")).toEqual({ key: "ai", label: "AI" });
    expect(matchesFilterKeys(buildFilterKeys(ITEMS[3]), ["ai"])).toBe(true);
    expect(matchesFilterKeys(buildFilterKeys(ITEMS[0]), ["ai"])).toBe(false);
  });

  it("多选按 OR：命中任意一个词就通过；空选择全通过", () => {
    const keys = buildFilterKeys(ITEMS[0]);
    expect(matchesFilterKeys(keys, ["简历", "根本不存在"])).toBe(true);
    expect(matchesFilterKeys(keys, ["模型"])).toBe(false);
    expect(matchesFilterKeys(keys, [])).toBe(true);
  });

  it("纯数字与编号不进词云", () => {
    const tags = buildFilterCloud([{ id: "1", title: "年薪八十万 2027 年" }], 20);
    expect(tags.some((tag) => tag.label === "八十")).toBe(false);
    expect(tags.some((tag) => /^\d+$/.test(tag.label))).toBe(false);
  });

  it("字号随权重变化且有上限", () => {
    expect(filterTagFontSize(0)).toBe("12.5px");
    expect(filterTagFontSize(2)).toBe("21.5px");
    expect(tokenizeFilterText("AI 简历")).toContain("AI");
  });
});
