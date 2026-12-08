import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createEpisode,
  latestFeedbackRun,
  listCopies,
  listFeedbackInsights,
  prepareCopies,
  runFeedbackAnalysis,
  runWeeklyFeedbackTick,
  shouldRunWeeklyFeedback,
} from "../../src/modules/media";
import { saveStructureSettings } from "../../src/modules/structure";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import {
  mediaCopies,
  mediaEpisodes,
  mediaMetrics,
  structureTemplates,
} from "../../src/server/db/schema";

/**
 * 数据反馈与内容迭代 v1（ADR-096）。
 *
 * 覆盖：模板归属写入、分桶统计与门槛、样本不足提示、模型不可用降级、
 * 同日幂等、跨平台不混算、每周窗口判定。真实模型不在单测里跑。
 */

const actor = {
  sub: "owner-feedback",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const skeleton = JSON.stringify({
  version: 1,
  hook: { type: "question", note: "先问读者卡住的事" },
  sections: [
    { role: "hook", share: 0.2, note: "场景" },
    { role: "steps", share: 0.6, note: "三个动作" },
    { role: "cta", share: 0.2, note: "让读者收藏" },
  ],
  pacing: { paragraphs: 8, avgParagraphChars: 70, shortSentenceRatio: 0.4 },
  ending: { type: "call", note: "给一个具体动作" },
  imageRhythm: { count: 2, positions: ["top", "middle"] },
  titleStyle: "数字 + 结果",
});

function seedTemplate(
  handle: DatabaseHandle,
  id: string,
  platform: "xiaohongshu" | "douyin" | "wechat_mp",
  name: string,
): void {
  const now = "2026-12-01T00:00:00.000Z";
  handle.db
    .insert(structureTemplates)
    .values({
      id,
      ownerSub: actor.sub,
      platform,
      name,
      skeleton,
      tricks: JSON.stringify(["数字具体", "先场景后步骤"]),
      sourceSummary: JSON.stringify({ platform, sampleTitle: "公开样本", url: "https://example.com" }),
      status: "active",
      origin: "ai_extracted",
      sampleBatchId: "batch",
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

interface SeedWorkInput {
  id: string;
  platform: "xiaohongshu" | "douyin" | "wechat_mp";
  title: string;
  body: string;
  tags: string[];
  images: string[];
  templateIds?: string[];
  publishedAt: string;
  collectedAt: string;
  likes: number;
  collects?: number;
  comments?: number;
  shares?: number;
  views?: number;
}

function seedPublishedWork(handle: DatabaseHandle, input: SeedWorkInput): void {
  const now = "2026-12-01T00:00:00.000Z";
  handle.db
    .insert(mediaEpisodes)
    .values({
      id: `ep-${input.id}`,
      ownerSub: actor.sub,
      sourceKind: "free",
      sourceId: null,
      title: input.title,
      topicText: "简历怎么写",
      bodyMarkdown: input.body,
      status: "published",
      publishAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  handle.db
    .insert(mediaCopies)
    .values({
      id: input.id,
      episodeId: `ep-${input.id}`,
      platform: input.platform,
      title: input.title,
      body: input.body,
      tags: JSON.stringify(input.tags),
      images: JSON.stringify(input.images),
      structureTemplateIds: JSON.stringify(input.templateIds ?? []),
      collectionId: null,
      coverPath: null,
      mediaPath: null,
      status: "published",
      externalUrl: null,
      error: null,
      publishedAt: input.publishedAt,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  handle.db
    .insert(mediaMetrics)
    .values({
      id: `m-${input.id}-${input.collectedAt}`,
      copyId: input.id,
      collectedAt: input.collectedAt,
      views: input.views ?? 0,
      likes: input.likes,
      comments: input.comments ?? 0,
      collects: input.collects ?? 0,
      shares: input.shares ?? 0,
      followersDelta: 0,
      note: null,
      source: "auto",
      createdAt: now,
    })
    .run();
}

const now = new Date("2026-12-10T10:00:00");

function xhsWork(index: number, overrides: Partial<SeedWorkInput> = {}): SeedWorkInput {
  return {
    id: `xhs-${index}`,
    platform: "xiaohongshu",
    title: `简历初筛通过法 ${index}`,
    body: "先锁定岗位，再拆关键词，最后对照要求自查。".repeat(10),
    tags: ["简历", "求职", "转行"],
    images: ["a.png", "b.png"],
    templateIds: ["tpl-xhs"],
    publishedAt: `2026-12-0${index}T12:00:00.000Z`,
    collectedAt: "2026-12-10",
    likes: 10 * index,
    collects: 2 * index,
    comments: index,
    shares: index,
    ...overrides,
  };
}

function llmFetch(suggestions: unknown[]): typeof fetch {
  return async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(suggestions) } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
}

describe("数据反馈与内容迭代 v1", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("生成文案时记录实际注入的模板 id；结构关闭或没有模板时为空", async () => {
    seedTemplate(handle, "tpl-xhs", "xiaohongshu", "小红书清单开场法");
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "应届生转行简历初筛通过法",
      topicText: "简历怎么写才能过初筛",
      bodyMarkdown: "# 简历\n\n先锁定岗位，再拆关键词。",
    });
    const prepared = await prepareCopies(handle.db, actor, episode.id, {
      platforms: ["xiaohongshu"],
      deps: {
        visuals: false,
        xiaohongshuCopy: async (input) => ({
          body: `${input.fallbackBody}（按模板重排）`,
          source: "llm",
          note: null,
        }),
      },
    });
    expect(prepared.copies[0]?.structureTemplateIds).toEqual(["tpl-xhs"]);

    saveStructureSettings(handle.db, actor, { enabled: false });
    const second = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "第二篇",
      topicText: "简历怎么写",
      bodyMarkdown: "# 第二篇\n\n正文。",
    });
    await prepareCopies(handle.db, actor, second.id, {
      platforms: ["xiaohongshu"],
      deps: { visuals: false, xiaohongshuCopy: async () => ({ body: "不该调用", source: "llm", note: null }) },
    });
    const copies = listCopies(handle.db, second.id);
    expect(copies[0]?.structureTemplateIds).toEqual([]);

    // 有 active 模板但模型失败、退回原文时，同样不算「用了模板」。
    saveStructureSettings(handle.db, actor, { enabled: true });
    const third = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "第三篇",
      topicText: "简历怎么写",
      bodyMarkdown: "# 第三篇\n\n正文。",
    });
    await prepareCopies(handle.db, actor, third.id, {
      platforms: ["xiaohongshu"],
      deps: {
        visuals: false,
        xiaohongshuCopy: async (input) => ({
          body: input.fallbackBody,
          source: "fallback",
          note: "模型不可用",
        }),
      },
    });
    expect(listCopies(handle.db, third.id)[0]?.structureTemplateIds).toEqual([]);
  });

  it("按模板与长度分桶；3 条作品且观测期 ≥7 天才算样本足够", async () => {
    seedTemplate(handle, "tpl-xhs", "xiaohongshu", "小红书清单开场法");
    seedPublishedWork(handle, xhsWork(1));
    seedPublishedWork(handle, xhsWork(2));
    seedPublishedWork(handle, xhsWork(3));

    const run = await runFeedbackAnalysis(handle.db, actor, { now });
    const xhs = run.summary.platforms.find((platform) => platform.platform === "xiaohongshu");
    expect(xhs?.works).toBe(3);
    expect(xhs?.observationDays).toBeGreaterThanOrEqual(7);
    expect(xhs?.sufficient).toBe(true);

    const templateBucket = xhs?.buckets.find(
      (bucket) => bucket.dimension === "template" && bucket.key === "tpl-xhs",
    );
    expect(templateBucket?.label).toBe("小红书清单开场法");
    expect(templateBucket?.works).toBe(3);
    expect(templateBucket?.sufficient).toBe(true);
    expect(templateBucket?.likesAvg).toBe(20);

    const titleBucket = xhs?.buckets.find(
      (bucket) => bucket.dimension === "titleLength" && bucket.sufficient,
    );
    expect(titleBucket?.works).toBe(3);
    expect(run.status).toBe("ok");
    expect(run.llmStatus).toBe("skipped");
    expect(listFeedbackInsights(handle.db, run.id)).toHaveLength(0);
  });

  it("作品不足 3 条时明确提示样本不足，不调用模型", async () => {
    seedPublishedWork(handle, xhsWork(1));
    seedPublishedWork(handle, xhsWork(2));

    const run = await runFeedbackAnalysis(handle.db, actor, { now });
    expect(run.status).toBe("insufficient");
    expect(run.llmStatus).toBe("skipped");
    expect(run.reason).toContain("样本不足，不下结论");
    const xhs = run.summary.platforms.find((platform) => platform.platform === "xiaohongshu");
    expect(xhs?.sufficient).toBe(false);
    expect(xhs?.reason).toContain("样本不足");
    expect(listFeedbackInsights(handle.db, run.id)).toHaveLength(0);
  });

  it("有 3 条作品但观测期不足 7 天时仍不下结论", async () => {
    const shortWindow = {
      publishedAt: "2026-12-09T12:00:00.000Z",
      collectedAt: "2026-12-10",
    };
    seedPublishedWork(handle, xhsWork(1, shortWindow));
    seedPublishedWork(handle, xhsWork(2, shortWindow));
    seedPublishedWork(handle, xhsWork(3, shortWindow));

    const run = await runFeedbackAnalysis(handle.db, actor, { now });
    const xhs = run.summary.platforms.find((platform) => platform.platform === "xiaohongshu");
    expect(xhs?.works).toBe(3);
    expect(xhs?.observationDays).toBe(2);
    expect(xhs?.sufficient).toBe(false);
    expect(run.status).toBe("insufficient");
  });

  it("模型不可用时只出统计表，不编造建议", async () => {
    seedPublishedWork(handle, xhsWork(1));
    seedPublishedWork(handle, xhsWork(2));
    seedPublishedWork(handle, xhsWork(3));

    const run = await runFeedbackAnalysis(handle.db, actor, { now });
    expect(run.llmStatus).toBe("skipped");
    expect(run.reason).toContain("模型");
    expect(listFeedbackInsights(handle.db, run.id)).toHaveLength(0);
    expect(run.summary.platforms.length).toBe(3);
  });

  it("达到门槛且模型可用时产出建议，置信度按样本数收紧", async () => {
    seedPublishedWork(handle, xhsWork(1));
    seedPublishedWork(handle, xhsWork(2));
    seedPublishedWork(handle, xhsWork(3));

    const run = await runFeedbackAnalysis(handle.db, actor, {
      now,
      deps: {
        config: {
          provider: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-chat",
          apiKey: "test-key",
          timeoutMs: 5_000,
        },
        fetchImpl: llmFetch([
          {
            platform: "xiaohongshu",
            text: "标题 11–20 字的作品互动更高，优先保持这个长度。",
            confidence: "high",
            sampleCount: 3,
            basis: ["titleLength:11-20"],
          },
          {
            platform: "douyin",
            text: "这个平台没有达到门槛，不应出现。",
            confidence: "high",
            sampleCount: 99,
            basis: [],
          },
        ]),
      },
    });

    expect(run.status).toBe("ok");
    expect(run.llmStatus).toBe("ok");
    const insights = listFeedbackInsights(handle.db, run.id);
    expect(insights).toHaveLength(1);
    expect(insights[0]?.platform).toBe("xiaohongshu");
    expect(insights[0]?.confidence).toBe("low");
    expect(insights[0]?.sampleCount).toBe(3);
    expect(insights[0]?.basis).toEqual(["titleLength:11-20"]);
  });

  it("同一天重复分析只保留一份结果", async () => {
    seedPublishedWork(handle, xhsWork(1));
    const first = await runFeedbackAnalysis(handle.db, actor, { now });
    const second = await runFeedbackAnalysis(handle.db, actor, { now });
    expect(second.id).toBe(first.id);
    const count = handle.sqlite
      .prepare("select count(*) as n from feedback_analysis_runs where owner_sub = ?")
      .get(actor.sub) as { n: number };
    expect(count.n).toBe(1);
    expect(latestFeedbackRun(handle.db, actor.sub)?.id).toBe(first.id);
  });

  it("跨平台不混算：小红书和抖音各自统计", async () => {
    seedPublishedWork(handle, xhsWork(1));
    seedPublishedWork(handle, xhsWork(2));
    seedPublishedWork(handle, xhsWork(3));
    for (let index = 1; index <= 3; index += 1) {
      seedPublishedWork(handle, {
        id: `dy-${index}`,
        platform: "douyin",
        title: `抖音短标题 ${index}`,
        body: "口语正文。",
        tags: ["简历"],
        images: ["a.png"],
        templateIds: [],
        publishedAt: `2026-12-0${index}T12:00:00.000Z`,
        collectedAt: "2026-12-10",
        likes: 1,
        views: 5,
      });
    }

    const run = await runFeedbackAnalysis(handle.db, actor, { now });
    const xhs = run.summary.platforms.find((platform) => platform.platform === "xiaohongshu");
    const douyin = run.summary.platforms.find((platform) => platform.platform === "douyin");
    expect(xhs?.works).toBe(3);
    expect(douyin?.works).toBe(3);
    expect(xhs?.buckets.every((bucket) => bucket.works <= 3)).toBe(true);
    expect(douyin?.buckets.every((bucket) => bucket.works <= 3)).toBe(true);
    const xhsTemplate = xhs?.buckets.find((bucket) => bucket.key === "tpl-xhs");
    const douyinNoTemplate = douyin?.buckets.find(
      (bucket) => bucket.dimension === "template" && bucket.key === "none",
    );
    expect(xhsTemplate?.likesAvg).toBe(20);
    expect(douyinNoTemplate?.likesAvg).toBe(1);
  });

  it("每周窗口：周一 06:30 后且当天没跑过才触发", () => {
    expect(shouldRunWeeklyFeedback(null, new Date(2026, 11, 7, 6, 29), 1, "06:30")).toBe(false);
    expect(shouldRunWeeklyFeedback(null, new Date(2026, 11, 7, 6, 30), 1, "06:30")).toBe(true);
    expect(shouldRunWeeklyFeedback("2026-12-07", new Date(2026, 11, 7, 7, 0), 1, "06:30")).toBe(false);
    expect(shouldRunWeeklyFeedback(null, new Date(2026, 11, 8, 6, 30), 1, "06:30")).toBe(false);
  });

  it("运营循环每周任务跑完记下当天，同一天不再重复", async () => {
    seedPublishedWork(handle, xhsWork(1));
    const monday = new Date(2026, 11, 7, 6, 35);
    const first = await runWeeklyFeedbackTick(handle.db, actor, { now: monday });
    expect(first?.status).toBe("insufficient");
    const second = await runWeeklyFeedbackTick(handle.db, actor, { now: new Date(2026, 11, 7, 9, 0) });
    expect(second).toBeNull();
  });
});
