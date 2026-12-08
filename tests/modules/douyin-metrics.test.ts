import { describe, expect, it } from "vitest";

import {
  douyinTitleMatches,
  matchDouyinWorks,
  normalizeDouyinTitle,
  parseDouyinCompletionRate,
  parseDouyinCount,
  parseDouyinDate,
  parseDouyinManageRows,
  type DouyinManageRawRow,
} from "../../src/modules/media/logic/douyin-metrics";

/**
 * 抖音创作中心列表解析与标题匹配（ADR-094）。
 *
 * fixture 按 2026-12-09 真实内容管理页的文本结构写：标题按钮是
 * 「标题 + 正文首行 + 话题」，指标是「标签\n数值」，分享 / 收藏在操作行
 * 里也会出现一次，解析必须取到指标行而不是操作按钮。
 */

function card(
  titleText: string,
  options: { date?: string; metrics?: Partial<Record<"播放" | "点赞" | "评论" | "分享" | "收藏", string>> } = {},
): DouyinManageRawRow {
  const values = {
    播放: "7",
    点赞: "0",
    评论: "0",
    分享: "0",
    收藏: "0",
    ...options.metrics,
  };
  return {
    titleText,
    dateText: options.date ?? "2026年12月08日 09:12",
    text: [
      "3张",
      titleText,
      "编辑作品",
      "设置权限",
      "作品置顶",
      "分享",
      "删除作品",
      options.date ?? "2026年12月08日 09:12",
      "播放",
      values.播放,
      "点赞",
      values.点赞,
      "评论",
      values.评论,
      "分享",
      values.分享,
      "收藏",
      values.收藏,
      "划走率",
      "0%",
      "文案展开率",
      "0%",
      "吸粉量",
      "0",
    ].join("\n"),
  };
}

describe("抖音创作中心计数解析", () => {
  it("支持千分位、万 / 亿 / w，拒绝百分比和日期", () => {
    expect(parseDouyinCount("7")).toBe(7);
    expect(parseDouyinCount("1,234")).toBe(1234);
    expect(parseDouyinCount("10.5万")).toBe(105000);
    expect(parseDouyinCount("1.2亿")).toBe(120000000);
    expect(parseDouyinCount("2w")).toBe(20000);
    expect(parseDouyinCount("0%")).toBeNull();
    expect(parseDouyinCount("2026年")).toBeNull();
    expect(parseDouyinCount("")).toBeNull();
    expect(parseDouyinCount(null)).toBeNull();
  });

  it("完播率只读明确的「完播率 xx%」；划走率不算，超过 100% 丢弃", () => {
    expect(parseDouyinCompletionRate("完播率 12.3%")).toBe(0.123);
    expect(parseDouyinCompletionRate("完播\n45%")).toBe(0.45);
    expect(parseDouyinCompletionRate("划走率 32%")).toBeNull();
    expect(parseDouyinCompletionRate("文案展开率 0%")).toBeNull();
    expect(parseDouyinCompletionRate("完播率 120%")).toBeNull();
    expect(parseDouyinCompletionRate("完播率 —")).toBeNull();
  });

  it("列表没有完播率时保持 null，不拿划走率反推", () => {
    const rows = parseDouyinManageRows([card("没有完播率")]);
    expect(rows[0]?.completionRate).toBeNull();
  });

  it("发布日期归一成日期键，其他格式保留原文", () => {
    expect(parseDouyinDate("2026年12月08日 09:12")).toBe("2026-12-08");
    expect(parseDouyinDate("2026-12-8")).toBe("2026-12-08");
    expect(parseDouyinDate("12月08日")).toBe("12月08日");
    expect(parseDouyinDate(null)).toBeNull();
  });
});

describe("抖音内容管理列表行解析", () => {
  it("从真实卡片结构读出五项指标与发布日期，操作行的「分享」不会串值", () => {
    const rows = parseDouyinManageRows([
      card("应届生转行简历初筛通过法。#应届生简历 #转行简历 #简历初筛"),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      displayTitle: "应届生转行简历初筛通过法。#应届生简历 #转行简历 #简历初筛",
      publishedAt: "2026-12-08",
      views: 7,
      likes: 0,
      comments: 0,
      shares: 0,
      collects: 0,
    });
  });

  it("万 / 亿单位换算后写入，缺字段为 null", () => {
    const rows = parseDouyinManageRows([
      card("老同事发来九百九云南游？先别交定金", {
        metrics: { 播放: "1.2万", 点赞: "3.4万", 评论: "5", 分享: "6", 收藏: "7" },
      }),
    ]);
    expect(rows[0]).toMatchObject({
      views: 12000,
      likes: 34000,
      comments: 5,
      shares: 6,
      collects: 7,
    });

    const missing = card("缺字段作品");
    missing.text = missing.text.replace(/收藏\n0\n/, "");
    const parsed = parseDouyinManageRows([missing]);
    expect(parsed[0]?.collects).toBeNull();
  });

  it("没有标题或全文的卡片丢弃", () => {
    expect(parseDouyinManageRows([{ titleText: "", text: "播放\n1" }])).toHaveLength(0);
    expect(parseDouyinManageRows([{ titleText: "标题", text: "" }])).toHaveLength(0);
  });
});

describe("抖音标题匹配", () => {
  it("列表标题以作品标题开头且边界是标点时匹配；更长标题不会被短标题吃掉", () => {
    expect(douyinTitleMatches("简历修改。#求职", "简历修改")).toBe(true);
    expect(douyinTitleMatches("简历修改 ｜ 三个细节", "简历修改")).toBe(true);
    expect(douyinTitleMatches("简历修改", "简历修改")).toBe(true);
    expect(douyinTitleMatches("简历修改方法", "简历")).toBe(false);
    expect(douyinTitleMatches("简历", "简历修改")).toBe(false);
  });

  it("标题归一化：NFKC、首尾空白、连续空白压缩", () => {
    expect(normalizeDouyinTitle("  简历　修改  ")).toBe("简历 修改");
  });

  it("精确命中一条行时返回五项指标与发布日期", () => {
    const rows = parseDouyinManageRows([card("应届生转行简历初筛通过法。#应届生简历")]);
    const matches = matchDouyinWorks(
      [{ id: "copy1", title: "应届生转行简历初筛通过法" }],
      rows,
    );
    expect(matches[0]).toMatchObject({
      id: "copy1",
      status: "ok",
      views: 7,
      likes: 0,
      comments: 0,
      shares: 0,
      collects: 0,
      publishedAt: "2026-12-08",
      reason: null,
    });
  });

  it("没有同名作品时跳过并写明原因，不写数据", () => {
    const rows = parseDouyinManageRows([card("另一条作品")]);
    const matches = matchDouyinWorks([{ id: "copy1", title: "找不到的作品" }], rows);
    expect(matches[0]).toMatchObject({ status: "skipped", views: null, likes: null });
    expect(matches[0]?.reason).toContain("没有同名作品");
  });

  it("列表有两条同名作品时跳过，不猜是哪一条", () => {
    const rows = parseDouyinManageRows([card("同名作品"), card("同名作品", { date: "2026年12月07日 08:00" })]);
    const matches = matchDouyinWorks([{ id: "copy1", title: "同名作品" }], rows);
    expect(matches[0]?.status).toBe("skipped");
    expect(matches[0]?.reason).toContain("2 条同名作品");
  });

  it("同一条列表行对上多个作品时全部跳过", () => {
    const rows = parseDouyinManageRows([card("同名作品")]);
    const matches = matchDouyinWorks(
      [
        { id: "copy1", title: "同名作品" },
        { id: "copy2", title: "同名作品" },
      ],
      rows,
    );
    expect(matches.every((item) => item.status === "skipped")).toBe(true);
    expect(matches[0]?.reason).toContain("匹配到多个作品");
  });

  it("读到同名作品但五项计数全空时跳过，不写全 0 假数据", () => {
    const rows = parseDouyinManageRows([card("没读数作品", { metrics: { 播放: "—", 点赞: "—", 评论: "—", 分享: "—", 收藏: "—" } })]);
    const matches = matchDouyinWorks([{ id: "copy1", title: "没读数作品" }], rows);
    expect(matches[0]?.status).toBe("skipped");
    expect(matches[0]?.reason).toContain("没有播放");
  });
});
