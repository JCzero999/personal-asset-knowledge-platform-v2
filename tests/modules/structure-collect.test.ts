import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  analyzeStructure,
  collectStructureArticle,
  collectStructureSamples,
  listStructureRuns,
  listStructureSamples,
  parseSignalNumber,
  selectStructureItems,
  STRUCTURE_MAX_SAMPLES_PER_SOURCE,
  STRUCTURE_MIN_GAP_MS,
  type StructureBridge,
  type StructureCollectRequest,
  type StructureCollectBridgeResult,
  type StructureFeatures,
} from "../../src/modules/structure";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

/**
 * 结构样本采集与限速（ADR-091）。
 * 桥接用替身；不打开真实页面、不访问平台。
 */

const actor = {
  sub: "owner-structure-collect",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const features: StructureFeatures = analyzeStructure({
  headingCounts: { h1: 0, h2: 1, h3: 2 },
  paragraphTexts: [
    "你是不是也在投简历？",
    "先锁定一个岗位。",
    "再拆关键词。",
    "有用就收藏。",
  ],
  imageCount: 2,
  imageRegions: { top: 1, middle: 1, bottom: 0 },
  listCount: 0,
  listItemCount: 0,
});

function item(title: string, url: string, signals: Record<string, string> = {}) {
  return { title, url, signals, structure: features };
}

class FakeStructureBridge implements StructureBridge {
  collectCalls: StructureCollectRequest[] = [];
  articleCalls: string[] = [];
  collectHandler: (request: StructureCollectRequest) => StructureCollectBridgeResult =
    () => ({ ok: false, skipped: true, reason: "登录态不可用" });
  articleHandler: () => StructureCollectBridgeResult = () => ({
    ok: false,
    skipped: true,
    reason: "页面不可读",
  });

  async collect(request: StructureCollectRequest): Promise<StructureCollectBridgeResult> {
    this.collectCalls.push(request);
    return this.collectHandler(request);
  }

  async article(request: { url: string }): Promise<StructureCollectBridgeResult> {
    this.articleCalls.push(request.url);
    return this.articleHandler();
  }

  async videoCollect(): Promise<{
    ok: boolean;
    skipped?: boolean;
    reason?: string;
    items?: never[];
  }> {
    return { ok: false, skipped: true, reason: "视频采集不在这个用例里" };
  }
}

function xhsSample(index: number) {
  return item(
    `小红书简历样本 ${index}`,
    `https://www.xiaohongshu.com/explore/note${index}`,
    { 点赞: "1.2万" },
  );
}

describe("结构样本采集", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("信号数字解析与阈值筛选：取最高的一批，最多 3 条", () => {
    expect(parseSignalNumber("1.2万")).toBe(12000);
    expect(parseSignalNumber("3.4w")).toBe(34000);
    expect(parseSignalNumber("1,234")).toBe(1234);
    expect(parseSignalNumber("—")).toBeNull();

    const items = Array.from({ length: 6 }, (_, index) =>
      item(`样本 ${index}`, `https://www.xiaohongshu.com/explore/n${index}`, {
        点赞: String(1000 + index * 100),
      }),
    );
    const selected = selectStructureItems("xiaohongshu", items, 1200, 0, 3);
    expect(selected).toHaveLength(3);
    expect(selected[0]).toMatchObject({ title: "样本 5" });
    expect(selected[1]).toMatchObject({ title: "样本 4" });
  });

  it("一轮里小红书 / B站新增样本，抖音 / 公众号跳过；立即再跑受 60 秒限速", async () => {
    const bridge = new FakeStructureBridge();
    bridge.collectHandler = (request) => {
      if (request.platform === "xiaohongshu") {
        return { ok: true, items: [xhsSample(1)] };
      }
      if (request.platform === "bilibili") {
        return {
          ok: true,
          items: [
            item("B站简历视频样本", "https://www.bilibili.com/video/BV1xx", {
              播放: "3.4万",
            }),
          ],
        };
      }
      return { ok: false, skipped: true, reason: "登录态不可用" };
    };

    const base = new Date(2026, 11, 9, 5, 0, 0);
    const first = await collectStructureSamples(handle.db, actor, { bridge, now: base });
    expect(first.inserted).toBe(2);
    expect(first.status).toBe("partial");
    expect(
      first.platforms.find((entry) => entry.platform === "xiaohongshu")?.status,
    ).toBe("ok");
    expect(first.platforms.find((entry) => entry.platform === "douyin")?.status).toBe(
      "skipped",
    );
    expect(listStructureSamples(handle.db, actor.sub, "all")).toHaveLength(2);

    const tooSoon = await collectStructureSamples(handle.db, actor, {
      bridge,
      now: new Date(base.getTime() + 10_000),
    });
    expect(tooSoon.inserted).toBe(0);
    expect(tooSoon.rateLimited).toBe(2);
    expect(
      tooSoon.platforms.find((entry) => entry.platform === "xiaohongshu")?.reason,
    ).toContain("60 秒");
    expect(listStructureRuns(handle.db, actor.sub)[0]?.rateLimited).toBe(2);
  });

  it("每个来源每天最多 3 轮，第 4 轮被限速拦下", async () => {
    const bridge = new FakeStructureBridge();
    let counter = 0;
    bridge.collectHandler = (request) => {
      if (request.platform !== "xiaohongshu") {
        return { ok: false, skipped: true, reason: "没有登录态" };
      }
      counter += 1;
      return { ok: true, items: [xhsSample(counter)] };
    };

    const base = new Date(2026, 11, 9, 6, 0, 0).getTime();
    for (let round = 0; round < 3; round += 1) {
      const report = await collectStructureSamples(handle.db, actor, {
        bridge,
        now: new Date(base + round * (STRUCTURE_MIN_GAP_MS + 1_000)),
      });
      expect(
        report.platforms.find((entry) => entry.platform === "xiaohongshu")?.status,
      ).toBe("ok");
    }

    const fourth = await collectStructureSamples(handle.db, actor, {
      bridge,
      now: new Date(base + 3 * (STRUCTURE_MIN_GAP_MS + 1_000)),
    });
    const xhs = fourth.platforms.find((entry) => entry.platform === "xiaohongshu");
    expect(xhs?.status).toBe("skipped");
    expect(xhs?.rateLimited).toBe(true);
    expect(xhs?.reason).toContain("3 轮");
  });

  it("没配桥接时每个来源 skipped，不写样本", async () => {
    const report = await collectStructureSamples(handle.db, actor, {
      bridge: null,
      now: new Date(2026, 11, 9, 7, 0, 0),
    });
    expect(report.status).toBe("skipped");
    expect(report.platforms).toHaveLength(4);
    expect(report.platforms.every((entry) => entry.status === "skipped")).toBe(true);
    expect(listStructureSamples(handle.db, actor.sub, "all")).toHaveLength(0);
  });

  it("粘贴公众号文章：成功落一条，重复跳过，非法链接拒绝", async () => {
    const bridge = new FakeStructureBridge();
    bridge.articleHandler = () => ({
      ok: true,
      items: [
        item("公众号简历样本", "https://mp.weixin.qq.com/s/abc123", {}),
      ],
    });

    const first = await collectStructureArticle(
      handle.db,
      actor,
      "https://mp.weixin.qq.com/s/abc123",
      { bridge, now: new Date(2026, 11, 9, 8, 0, 0) },
    );
    expect(first.ok).toBe(true);
    expect(first.sample?.title).toBe("公众号简历样本");
    expect(bridge.articleCalls).toEqual(["https://mp.weixin.qq.com/s/abc123"]);

    const again = await collectStructureArticle(
      handle.db,
      actor,
      "https://mp.weixin.qq.com/s/abc123",
      { bridge, now: new Date(2026, 11, 9, 8, 5, 0) },
    );
    expect(again.ok).toBe(false);
    expect(again.skipped).toBe(true);

    const invalid = await collectStructureArticle(handle.db, actor, "https://example.com/x", {
      bridge,
    });
    expect(invalid.skipped).toBe(true);
    expect(invalid.reason).toContain("mp.weixin.qq.com");
    expect(listStructureSamples(handle.db, actor.sub, "all")).toHaveLength(1);
  });

  it("每源每轮样本上限是 3", () => {
    expect(STRUCTURE_MAX_SAMPLES_PER_SOURCE).toBe(3);
  });
});
