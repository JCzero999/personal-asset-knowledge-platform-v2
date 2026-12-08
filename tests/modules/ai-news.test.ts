import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  approveAiNewsItem,
  collectAiNews,
  listAiNews,
  normalizeAiNewsCategory,
  normalizeAiNewsSource,
  normalizeAiNewsTitle,
  normalizeHotItem,
  normalizeSelectedItem,
  parseAiNewsCollectTime,
  runAiNewsCollectTick,
  type AiNewsHttpClient,
  type AiNewsHttpResponse,
} from "../../src/modules/ai-news";
import { aiNewsTitleHash, inferAiNewsCategory } from "../../src/modules/ai-news/logic/normalize";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { aiNewsItems, aiNewsRuns, demandTopics } from "../../src/server/db/schema";

const actor = {
  sub: "owner-ai-news",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const NOW = new Date("2026-12-08T07:10:00.000Z");

function selectedItem(id: string, title: string, url: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title,
    summary: `${title} 的 AIHOT 摘要`,
    source: { name: "X：Alice (@alice)" },
    links: {
      aihot: `https://aihot.news/items/${id}`,
      original: url,
    },
    publishedAt: "2026-12-08T03:00:00.000Z",
    discoveredAt: "2026-12-08T03:05:00.000Z",
    category: "ai-models",
    score: 88,
    ...extra,
  };
}

function hotItem(id: string, title: string, url: string, extra: Record<string, unknown> = {}) {
  return {
    rank: 2,
    id,
    storyPublicId: `story-${id}`,
    title,
    source: { name: "IT之家·人工智能" },
    links: {
      aihot: `https://aihot.news/items/${id}`,
      original: url,
      story: `https://aihot.news/story/story-${id}`,
    },
    sourceCount: 3,
    signalCount: 23,
    latestAt: "2026-12-08T05:00:00.000Z",
    ...extra,
  };
}

class FakeClient implements AiNewsHttpClient {
  calls: Array<{ url: string; headers: Record<string, string> }> = [];
  items: AiNewsHttpResponse = { status: 200, etag: '"items-1"', json: { items: [] } };
  hot: AiNewsHttpResponse = { status: 200, etag: '"hot-1"', json: { items: [] } };
  itemsThrows: string | null = null;
  hotThrows: string | null = null;

  async get(url: string, headers: Record<string, string>): Promise<AiNewsHttpResponse> {
    this.calls.push({ url, headers });
    if (url.includes("hot-topics")) {
      if (this.hotThrows) throw new Error(this.hotThrows);
      return this.hot;
    }
    if (this.itemsThrows) throw new Error(this.itemsThrows);
    return this.items;
  }
}

describe("AI 热点：归一化", () => {
  it("标题去身份、标题哈希同口径", () => {
    expect(normalizeAiNewsTitle("@alice 新模型发布")).toBe("新模型发布");
    expect(normalizeAiNewsTitle("")).toBeNull();
    expect(aiNewsTitleHash("简历 初筛！")).toBe(aiNewsTitleHash("简历初筛"));
    expect(aiNewsTitleHash("ＡＢＣ 模型")).toBe(aiNewsTitleHash("abc模型"));
  });

  it("来源去掉 @ 账号，分类优先站点、缺失时推断", () => {
    expect(normalizeAiNewsSource("X：Alice (@alice)")).toBe("X：Alice");
    expect(normalizeAiNewsCategory("paper", "")).toEqual({
      category: "paper",
      inferred: false,
    });
    expect(normalizeAiNewsCategory(null, "团队发布开源模型权重")).toEqual({
      category: "ai-models",
      inferred: true,
    });
    expect(inferAiNewsCategory("arXiv 论文与数据集")).toBe("paper");
    expect(inferAiNewsCategory("公司融资与监管政策")).toBe("industry");
    expect(inferAiNewsCategory("这个标题没有明显词")).toBe("other");
  });

  it("精选条目原文不可用时退回站内页；热榜没有摘要与评分", () => {
    const selected = normalizeSelectedItem(
      selectedItem("a", "新模型发布", "https://example.com/a"),
    );
    expect(selected?.url).toBe("https://example.com/a");
    expect(selected?.isSelected).toBe(true);
    expect(selected?.score).toBe(88);
    expect(selected?.sourceName).toBe("X：Alice");

    const fallback = normalizeSelectedItem(
      selectedItem("b", "没有原文的条目", "javascript:alert(1)"),
    );
    expect(fallback?.url).toBe("https://aihot.news/items/b");

    expect(normalizeSelectedItem({ title: "x" })).toBeNull();

    const hot = normalizeHotItem(
      hotItem("a", "新模型发布", "https://example.com/a"),
    );
    expect(hot?.isHot).toBe(true);
    expect(hot?.summary).toBe("");
    expect(hot?.score).toBeNull();
    expect(hot?.hotRank).toBe(2);
    expect(hot?.hotSignalCount).toBe(23);
  });
});

describe("AI 热点：采集、去重与需求", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  function clientWithData() {
    const client = new FakeClient();
    client.items = {
      status: 200,
      etag: '"items-1"',
      json: {
        items: [
          selectedItem("a", "新模型发布：Qwen 4 上线", "https://example.com/a"),
          selectedItem("b", "某工具新增订阅功能", "https://example.com/b", {
            category: "ai-products",
          }),
        ],
      },
    };
    client.hot = {
      status: 200,
      etag: '"hot-1"',
      json: {
        items: [
          hotItem("a", "新模型发布：Qwen 4 上线", "https://example.com/a"),
          hotItem("c", "某公司完成新一轮融资", "https://example.com/c", {
            rank: 1,
            signalCount: 41,
            sourceCount: 5,
          }),
        ],
      },
    };
    return client;
  }

  it("同题合并、热榜补齐名次，重复抓取只更新不新增", async () => {
    const client = clientWithData();
    const report = await collectAiNews(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      client,
    });

    expect(report.status).toBe("ok");
    expect(report.itemsFetched).toBe(2);
    expect(report.hotFetched).toBe(2);
    expect(report.inserted).toBe(3);
    expect(report.updated).toBe(1);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[0].headers["accept-encoding"]).toBe("gzip");

    const rows = handle.db.select().from(aiNewsItems).all();
    expect(rows).toHaveLength(3);
    const merged = rows.find((row) => row.externalId === "a");
    expect(merged?.isSelected).toBe(true);
    expect(merged?.isHot).toBe(true);
    expect(merged?.hotRank).toBe(2);
    expect(merged?.score).toBe(88);
    expect(merged?.sourceName).toBe("X：Alice");

    const inferred = rows.find((row) => row.externalId === "c");
    expect(inferred?.category).toBe("industry");
    expect(inferred?.categoryInferred).toBe(true);

    const list = listAiNews(handle.db, { limit: 10 }, NOW);
    expect(list.summary.todayCount).toBe(3);
    expect(list.summary.todayCategories.map((item) => item.category)).toEqual([
      "ai-models",
      "ai-products",
      "industry",
    ]);
    expect(list.lastRun?.trigger).toBe("manual");

    const later = new Date(NOW.getTime() + 6 * 60 * 1000);
    const second = await collectAiNews(handle.db, actor, {
      trigger: "manual",
      now: later,
      client: clientWithData(),
    });
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(4);
    expect(handle.db.select().from(aiNewsItems).all()).toHaveLength(3);
    expect(handle.db.select().from(aiNewsRuns).all()).toHaveLength(2);
  });

  it("手动刷新 5 分钟内冷却，不访问接口但仍留跳过记录", async () => {
    const client = clientWithData();
    await collectAiNews(handle.db, actor, { trigger: "manual", now: NOW, client });
    const callsAfterFirst = client.calls.length;

    const skipped = await collectAiNews(handle.db, actor, {
      trigger: "manual",
      now: new Date(NOW.getTime() + 60_000),
      client,
    });
    expect(skipped.status).toBe("skipped");
    expect(skipped.reason).toContain("5 分钟");
    expect(client.calls.length).toBe(callsAfterFirst);
    expect(handle.db.select().from(aiNewsRuns).all()).toHaveLength(2);
  });

  it("304 视为成功且远端未变化", async () => {
    const client = new FakeClient();
    client.items = { status: 304, etag: '"items-1"', json: null };
    client.hot = { status: 304, etag: '"hot-1"', json: null };
    const report = await collectAiNews(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      client,
    });
    expect(report.status).toBe("ok");
    expect(report.notModified).toBe(true);
    expect(report.inserted).toBe(0);
    expect(report.updated).toBe(0);
  });

  it("一个接口失败记 partial，两个都失败记 failed，不写假条目", async () => {
    const partialClient = clientWithData();
    partialClient.hotThrows = "connect ECONNREFUSED";
    const partial = await collectAiNews(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      client: partialClient,
    });
    expect(partial.status).toBe("partial");
    expect(partial.inserted).toBe(2);
    expect(partial.reason).toContain("热榜接口请求失败");

    const failedClient = new FakeClient();
    failedClient.itemsThrows = "timeout";
    failedClient.hotThrows = "timeout";
    const later = new Date(NOW.getTime() + 6 * 60 * 1000);
    const failed = await collectAiNews(handle.db, actor, {
      trigger: "manual",
      now: later,
      client: failedClient,
    });
    expect(failed.status).toBe("failed");
    expect(failed.inserted).toBe(0);
    expect(failed.reason).toContain("精选接口请求失败");
    expect(handle.db.select().from(aiNewsItems).all()).toHaveLength(2);
  });

  it("通过只生成 pending 需求主题，重复通过幂等", async () => {
    await collectAiNews(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      client: clientWithData(),
    });
    const item = listAiNews(handle.db, { limit: 10 }, NOW).items.find(
      (row) => row.externalId === "a",
    );
    expect(item).toBeTruthy();

    const first = approveAiNewsItem(handle.db, actor, item!.id, NOW);
    expect(first.demandTopicId).toBeTruthy();
    const topics = handle.db.select().from(demandTopics).all();
    expect(topics).toHaveLength(1);
    expect(topics[0].channel).toBe("aihot");
    expect(topics[0].status).toBe("pending");
    expect(topics[0].sourceTopicId).toBe(`ai-news:${item!.id}`);

    const second = approveAiNewsItem(handle.db, actor, item!.id, NOW);
    expect(second.demandTopicId).toBe(first.demandTopicId);
    expect(handle.db.select().from(demandTopics).all()).toHaveLength(1);
    expect(
      handle.db.select().from(aiNewsItems).all().find((row) => row.id === item!.id)
        ?.promotedTopicId,
    ).toBe(first.demandTopicId);
  });
});

describe("AI 热点：每日调度", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("默认 07:10；到点后每天只跑一次", async () => {
    expect(parseAiNewsCollectTime(undefined)).toEqual({ hour: 7, minute: 10 });
    expect(parseAiNewsCollectTime("6:05")).toEqual({ hour: 6, minute: 5 });
    expect(parseAiNewsCollectTime("24:00")).toEqual({ hour: 7, minute: 10 });

    const before = new Date("2026-12-08T07:05:00");
    const early = await runAiNewsCollectTick(handle.db, actor, {
      now: before,
      client: new FakeClient(),
    });
    expect(early).toBeNull();

    const due = new Date("2026-12-08T07:10:00");
    const report = await runAiNewsCollectTick(handle.db, actor, {
      now: due,
      client: new FakeClient(),
    });
    expect(report?.trigger).toBe("schedule");

    const again = await runAiNewsCollectTick(handle.db, actor, {
      now: new Date("2026-12-08T07:20:00"),
      client: new FakeClient(),
    });
    expect(again).toBeNull();

    const nextDay = await runAiNewsCollectTick(handle.db, actor, {
      now: new Date("2026-12-09T07:10:00"),
      client: new FakeClient(),
    });
    expect(nextDay?.trigger).toBe("schedule");
  });
});
