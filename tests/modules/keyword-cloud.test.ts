import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  generateKeywordCloud,
  mutateRadarKeyword,
  readKeywordCloudView,
  readLatestKeywordCloud,
  runKeywordCloudTick,
  saveRadarSettings,
} from "../../src/modules/radar";
import { classifyKeywordByRules } from "../../src/modules/radar/logic/keyword-cloud-classify";
import {
  canonicalizeKeyword,
  isUsefulKeyword,
  tokenizeKeywordText,
} from "../../src/modules/radar/logic/keyword-cloud-tokenize";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import {
  aiNewsItems,
  demandTopics,
  keywordCloudCategoryCache,
  keywordCloudSnapshots,
  radarCandidates,
} from "../../src/server/db/schema";

const actor = {
  sub: "owner-cloud",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

function titleHash(title: string): string {
  return createHash("sha256").update(title).digest("hex");
}

function seedAiNews(
  handle: DatabaseHandle,
  input: {
    id: string;
    title: string;
    summary?: string;
    category: string;
    source: "selected" | "hot";
    at: string;
  },
) {
  handle.db
    .insert(aiNewsItems)
    .values({
      id: input.id,
      url: `https://example.com/${input.id}`,
      aihotUrl: `https://aihot.news/items/${input.id}`,
      title: input.title,
      titleHash: titleHash(input.title),
      summary: input.summary ?? "",
      sourceName: null,
      category: input.category,
      categoryInferred: false,
      isSelected: input.source === "selected",
      isHot: input.source === "hot",
      publishedAt: input.at,
      discoveredAt: null,
      firstSeenAt: input.at,
      lastSeenAt: input.at,
      fetchedAt: input.at,
      rawJson: "{}",
      createdAt: input.at,
      updatedAt: input.at,
    })
    .run();
}

function seedRadar(
  handle: DatabaseHandle,
  input: { id: string; title: string; at: string },
) {
  handle.db
    .insert(radarCandidates)
    .values({
      id: input.id,
      ownerSub: actor.sub,
      platform: "xiaohongshu",
      title: input.title,
      url: `https://www.xiaohongshu.com/explore/${input.id}`,
      signals: "{}",
      summary: "",
      fingerprint: `fp-${input.id}`,
      firstSeenAt: input.at,
      status: "pending",
      batchId: "batch-1",
      createdAt: input.at,
      updatedAt: input.at,
    })
    .run();
}

function seedDemand(
  handle: DatabaseHandle,
  input: { id: string; text: string; at: string },
) {
  handle.db
    .insert(demandTopics)
    .values({
      id: input.id,
      topicText: input.text,
      channel: "manual",
      status: "pending",
      collectedAt: input.at,
      createdAt: input.at,
      updatedAt: input.at,
    })
    .run();
}

describe("领域关键词词云", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("抽词：中文 2–4 字、英文工具名、同义与大小写合并", () => {
    const tokens = tokenizeKeywordText(
      "GPT-5 发布，ChatGPT 和 gpt-5 都在聊简历初筛与人工智能",
    );
    expect(tokens).toEqual(expect.arrayContaining(["GPT-5", "ChatGPT", "简历", "初筛"]));

    expect(canonicalizeKeyword("gpt-5")).toEqual({ word: "GPT-5", key: "gpt-5" });
    expect(canonicalizeKeyword("ChatGPT")?.key).toBe("chatgpt");
    expect(canonicalizeKeyword("人工智能")).toEqual({ word: "AI", key: "ai" });
    expect(canonicalizeKeyword("找工作")).toEqual({ word: "求职", key: "求职" });

    expect(isUsefulKeyword("GPT-5")).toBe(true);
    expect(isUsefulKeyword("马斯克")).toBe(false);
    expect(isUsefulKeyword("我们")).toBe(false);
    expect(isUsefulKeyword("喜欢")).toBe(false);
    expect(isUsefulKeyword("建议")).toBe(false);
    expect(isUsefulKeyword("的")).toBe(false);
  });

  it("分类规则：求职转行 / 政策 / 工具 / 前沿 / 热点，互相冲突时交给模型", () => {
    const base = { key: "", contexts: [] as string[], sourceCategories: [] as string[] };
    expect(classifyKeywordByRules({ ...base, word: "简历", key: "简历" })).toEqual({
      category: "career",
      confident: true,
    });
    expect(classifyKeywordByRules({ ...base, word: "监管", key: "监管" })).toEqual({
      category: "policy",
      confident: true,
    });
    expect(classifyKeywordByRules({ ...base, word: "Claude", key: "claude" })).toEqual({
      category: "tool",
      confident: true,
    });
    expect(classifyKeywordByRules({ ...base, word: "多模态", key: "多模态" })).toEqual({
      category: "frontier",
      confident: true,
    });
    expect(classifyKeywordByRules({ ...base, word: "融资", key: "融资" })).toEqual({
      category: "hot",
      confident: true,
    });

    const conflict = classifyKeywordByRules({
      word: "FooBar",
      key: "foobar",
      contexts: ["FooBar 上线", "FooBar 论文"],
      sourceCategories: ["ai-products", "paper"],
    });
    expect(conflict.confident).toBe(false);
  });

  it("权重 = 频次 × 新鲜度 × 来源权重，精选 > 热榜 > 雷达，旧词衰减", async () => {
    const now = new Date(2026, 11, 9, 12, 0, 0);
    seedAiNews(handle, {
      id: "sel-1",
      title: "AlphaTool 发布",
      category: "ai-products",
      source: "selected",
      at: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    });
    seedAiNews(handle, {
      id: "hot-1",
      title: "BetaTool 发布",
      category: "ai-products",
      source: "hot",
      at: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    });
    seedAiNews(handle, {
      id: "hot-old",
      title: "OldTool 发布",
      category: "ai-products",
      source: "hot",
      at: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    });
    seedRadar(handle, {
      id: "radar-1",
      title: "GammaTool 选题",
      at: new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
    });
    seedDemand(handle, {
      id: "demand-1",
      text: "DeltaTool 需求",
      at: new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
    });
    saveRadarSettings(handle.db, actor, { keywords: [] });

    const result = await generateKeywordCloud(handle.db, actor, {
      now,
      trigger: "manual",
      classify: async (items) => ({
        categories: new Map(items.map((item) => [item.key, "tool" as const])),
        reason: null,
      }),
    });
    expect(result.status).toBe("ok");
    const words = result.snapshot!.words;
    const byWord = new Map(words.map((word) => [word.word, word]));
    expect(byWord.get("AlphaTool")?.weight).toBe(1);
    expect(byWord.get("BetaTool")!.weight).toBeCloseTo(0.85, 2);
    expect(byWord.get("BetaTool")!.weight).toBeGreaterThan(byWord.get("OldTool")!.weight);
    expect(byWord.get("GammaTool")!.weight).toBeLessThan(byWord.get("BetaTool")!.weight);
    expect(byWord.get("DeltaTool")!.weight).toBeLessThan(byWord.get("GammaTool")!.weight);
    expect(byWord.get("AlphaTool")!.sourceStats.selected).toBe(1);
    expect(byWord.get("GammaTool")!.sourceStats.radar).toBe(1);
    expect(byWord.get("DeltaTool")!.sourceStats.demand).toBe(1);
  });

  it("规则不确定的词只调一次模型并缓存，第二份快照不再调用", async () => {
    const day1 = new Date(2026, 11, 9, 12, 0, 0);
    seedAiNews(handle, {
      id: "foo-a",
      title: "FooBar 上线新功能",
      category: "ai-products",
      source: "selected",
      at: new Date(day1.getTime() - 60 * 60 * 1000).toISOString(),
    });
    seedAiNews(handle, {
      id: "foo-b",
      title: "FooBar 论文与基准",
      category: "paper",
      source: "hot",
      at: new Date(day1.getTime() - 60 * 60 * 1000).toISOString(),
    });
    saveRadarSettings(handle.db, actor, { keywords: [] });

    let calls = 0;
    const first = await generateKeywordCloud(handle.db, actor, {
      now: day1,
      trigger: "manual",
      classify: async (items) => {
        calls += 1;
        expect(items.map((item) => item.key)).toContain("foobar");
        return {
          categories: new Map(items.map((item) => [item.key, "tool" as const])),
          reason: null,
        };
      },
    });
    expect(first.status).toBe("ok");
    expect(calls).toBe(1);
    expect(first.snapshot!.words.find((word) => word.word === "FooBar")?.category).toBe("tool");
    expect(
      handle.db.select().from(keywordCloudCategoryCache).all().map((row) => row.normalized),
    ).toContain("foobar");

    const day2 = new Date(2026, 11, 10, 12, 0, 0);
    seedAiNews(handle, {
      id: "foo-c",
      title: "FooBar 上线第二版",
      category: "ai-products",
      source: "selected",
      at: new Date(day2.getTime() - 60 * 60 * 1000).toISOString(),
    });
    seedAiNews(handle, {
      id: "foo-d",
      title: "FooBar 新论文",
      category: "paper",
      source: "hot",
      at: new Date(day2.getTime() - 60 * 60 * 1000).toISOString(),
    });
    const second = await generateKeywordCloud(handle.db, actor, {
      now: day2,
      trigger: "manual",
      classify: async () => {
        calls += 1;
        return { categories: new Map(), reason: "不该被调用" };
      },
    });
    expect(second.status).toBe("ok");
    expect(calls).toBe(1);
    expect(second.snapshot!.words.find((word) => word.word === "FooBar")?.category).toBe("tool");
  });

  it("同日重算覆盖当天快照，旧日期保留；没有新数据沿用上一份", async () => {
    const day1 = new Date(2026, 11, 9, 12, 0, 0);
    seedAiNews(handle, {
      id: "snap-a",
      title: "GPT-5 发布",
      category: "ai-models",
      source: "selected",
      at: new Date(day1.getTime() - 60 * 60 * 1000).toISOString(),
    });
    saveRadarSettings(handle.db, actor, { keywords: [] });
    const first = await generateKeywordCloud(handle.db, actor, {
      now: day1,
      trigger: "manual",
      classify: async (items) => ({
        categories: new Map(items.map((item) => [item.key, "tool" as const])),
        reason: null,
      }),
    });
    expect(first.status).toBe("ok");
    const day1Count = handle.db.select().from(keywordCloudSnapshots).all().length;

    seedAiNews(handle, {
      id: "snap-b",
      title: "Claude 新功能",
      category: "ai-products",
      source: "selected",
      at: new Date(day1.getTime() - 30 * 60 * 1000).toISOString(),
    });
    const second = await generateKeywordCloud(handle.db, actor, {
      now: new Date(day1.getTime() + 10 * 60 * 1000),
      trigger: "manual",
      classify: async (items) => ({
        categories: new Map(items.map((item) => [item.key, "tool" as const])),
        reason: null,
      }),
    });
    expect(second.status).toBe("ok");
    const day1Rows = handle.db
      .select()
      .from(keywordCloudSnapshots)
      .all()
      .filter((row) => row.localDate === "2026-12-09");
    expect(day1Rows.some((row) => row.word === "Claude")).toBe(true);
    const keys = day1Rows.map((row) => row.normalized);
    expect(new Set(keys).size).toBe(keys.length);
    expect(day1Rows.length).toBeGreaterThanOrEqual(day1Count);

    const day2 = new Date(2026, 11, 10, 12, 0, 0);
    seedAiNews(handle, {
      id: "snap-c",
      title: "Sora 新版本",
      category: "ai-products",
      source: "selected",
      at: new Date(day2.getTime() - 60 * 60 * 1000).toISOString(),
    });
    const third = await generateKeywordCloud(handle.db, actor, {
      now: day2,
      trigger: "manual",
      classify: async (items) => ({
        categories: new Map(items.map((item) => [item.key, "tool" as const])),
        reason: null,
      }),
    });
    expect(third.status).toBe("ok");
    const allRows = handle.db.select().from(keywordCloudSnapshots).all();
    expect(allRows.some((row) => row.localDate === "2026-12-09")).toBe(true);
    expect(allRows.some((row) => row.localDate === "2026-12-10")).toBe(true);

    const stale = await generateKeywordCloud(handle.db, actor, {
      now: new Date(day2.getTime() + 60 * 60 * 1000),
      trigger: "schedule",
      classify: async () => ({ categories: new Map(), reason: null }),
    });
    expect(stale.status).toBe("stale");
    expect(stale.reason).toContain("沿用");
  });

  it("手动刷新 5 分钟冷却，同日只生成一次调度快照", async () => {
    saveRadarSettings(handle.db, actor, { keywords: ["简历"] });
    const now = new Date(2026, 11, 9, 12, 0, 0);
    const first = await generateKeywordCloud(handle.db, actor, { now, trigger: "manual" });
    expect(first.status).toBe("ok");

    const again = await generateKeywordCloud(handle.db, actor, {
      now: new Date(now.getTime() + 60 * 1000),
      trigger: "manual",
    });
    expect(again.status).toBe("skipped");
    expect(again.reason).toContain("5 分钟");

    const tick = await runKeywordCloudTick(handle.db, actor, {
      now: new Date(now.getTime() + 2 * 60 * 1000),
    });
    // 当天已经生成过，调度 tick 直接跳过。
    expect(tick).toBeNull();

    const view = readKeywordCloudView(handle.db, actor.sub, now);
    expect(view.snapshot?.words.map((word) => word.word)).toContain("简历");
    expect(view.keywords).toEqual(["简历"]);
    expect(view.cooldownRemainingMs).toBeGreaterThan(0);
    expect(readLatestKeywordCloud(handle.db, actor.sub, now)?.date).toBe("2026-12-09");
  });

  it("加入 / 移除走雷达关键词存储：去重、大小写、上限与下一轮可用", () => {
    const added = mutateRadarKeyword(handle.db, actor, { action: "add", keyword: "Claude" });
    expect(added.changed).toBe(true);
    expect(added.keywords).toContain("Claude");

    const duplicate = mutateRadarKeyword(handle.db, actor, { action: "add", keyword: "claude" });
    expect(duplicate.changed).toBe(false);
    expect(duplicate.reason).toContain("已经");

    const removed = mutateRadarKeyword(handle.db, actor, { action: "remove", keyword: "claude" });
    expect(removed.changed).toBe(true);
    expect(removed.keywords).not.toContain("Claude");

    const missing = mutateRadarKeyword(handle.db, actor, { action: "remove", keyword: "Claude" });
    expect(missing.changed).toBe(false);

    // 上限 20 个：第 21 个不悄悄丢弃。
    saveRadarSettings(handle.db, actor, {
      keywords: Array.from({ length: 20 }, (_, index) => `词${index + 1}`),
    });
    const overflow = mutateRadarKeyword(handle.db, actor, { action: "add", keyword: "第21个" });
    expect(overflow.changed).toBe(false);
    expect(overflow.reason).toContain("20");
  });

  it("手动关键词也进词云；新加入的词能读到下一轮设置", async () => {
    saveRadarSettings(handle.db, actor, { keywords: ["转行"] });
    const now = new Date(2026, 11, 9, 12, 0, 0);
    const result = await generateKeywordCloud(handle.db, actor, { now, trigger: "manual" });
    expect(result.status).toBe("ok");
    const word = result.snapshot!.words.find((item) => item.word === "转行");
    expect(word?.sourceStats.manual).toBe(1);
    expect(word?.category).toBe("career");

    mutateRadarKeyword(handle.db, actor, { action: "add", keyword: "Sora" });
    expect(readKeywordCloudView(handle.db, actor.sub, now).keywords).toContain("Sora");
  });
});
