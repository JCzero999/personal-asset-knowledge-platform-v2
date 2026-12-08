import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  listFeedbackInsights,
  runFeedbackAnalysis,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import {
  structureTemplates,
  videoJobs,
  videoMetrics,
} from "../../src/server/db/schema";

/**
 * 视频分桶与反哺（ADR-101）。
 *
 * 覆盖：结构模板 / 钩子类型 / 时长档 / 发布时段四类桶；单桶 ≥3 条且
 * 平台观测 ≥7 天才下结论；图文与视频分开计数；模型只对达标视频给建议。
 */

const actor = {
  sub: "owner-video-feedback",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const now = new Date(2026, 11, 10, 10, 0, 0);

const skeleton = JSON.stringify({
  version: 1,
  hook: { type: "question", note: "先问观众卡住的事" },
  sections: [],
  pacing: { paragraphs: 4, avgParagraphChars: 20, shortSentenceRatio: 0.5 },
  ending: { type: "call", note: "给一个动作" },
  imageRhythm: { count: 0, positions: [] },
  titleStyle: "结果 + 数字",
});

function seedVideoTemplate(handle: DatabaseHandle, id: string, name: string): void {
  const at = "2026-12-01T00:00:00.000Z";
  handle.db
    .insert(structureTemplates)
    .values({
      id,
      ownerSub: actor.sub,
      platform: "douyin",
      kind: "video",
      name,
      skeleton,
      tricks: JSON.stringify(["先问后答"]),
      sourceSummary: JSON.stringify({
        platform: "douyin",
        sampleTitle: "公开视频样本",
        url: "https://example.com",
      }),
      videoDurationSec: 45,
      videoHookType: "question",
      videoShotCount: 5,
      videoSubtitleStyle: "短句",
      videoCta: "让观众评论",
      status: "active",
      origin: "ai_extracted",
      sampleBatchId: "batch",
      createdAt: at,
      updatedAt: at,
    })
    .run();
}

interface SeedVideoInput {
  id: string;
  day: number;
  durationSec: number;
  likes?: number | null;
  views?: number | null;
  completionRate?: number | null;
  templateIds?: string[];
}

function seedVideo(handle: DatabaseHandle, input: SeedVideoInput): void {
  const at = "2026-12-01T00:00:00.000Z";
  const publishedAt = new Date(2026, 11, input.day, 20, 0, 0).toISOString();
  handle.db
    .insert(videoJobs)
    .values({
      id: input.id,
      ownerSub: actor.sub,
      sourceKind: "pack",
      sourceId: "pack-1",
      platform: "douyin",
      structureTemplateIds: JSON.stringify(input.templateIds ?? ["video-tpl"]),
      title: `视频 ${input.id}`,
      publishedTitle: `视频 ${input.id}`,
      status: "reviewed",
      scriptJson: JSON.stringify({
        version: 1,
        estimatedDurationSec: input.durationSec,
      }),
      storyboardJson: "{}",
      qaJson: "{}",
      publishedAt,
      externalUrl: null,
      createdAt: at,
      updatedAt: at,
    })
    .run();
  handle.db
    .insert(videoMetrics)
    .values({
      id: `metric-${input.id}`,
      ownerSub: actor.sub,
      jobId: input.id,
      collectedAt: "2026-12-10",
      views: input.views === undefined ? 100 : input.views,
      likes: input.likes === undefined ? 10 : input.likes,
      comments: 2,
      shares: 1,
      collects: 3,
      completionRate: input.completionRate === undefined ? null : input.completionRate,
      followersDelta: null,
      note: null,
      source: "auto",
      createdAt: at,
    })
    .run();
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

const llmConfig = {
  provider: "deepseek" as const,
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  apiKey: "test-key",
  timeoutMs: 5_000,
};

describe("视频数据反馈", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("视频样本不足时如实写样本不足，不调用模型", async () => {
    seedVideoTemplate(handle, "video-tpl", "抖音提问开场法");
    seedVideo(handle, { id: "v1", day: 1, durationSec: 20 });
    seedVideo(handle, { id: "v2", day: 2, durationSec: 40 });

    const run = await runFeedbackAnalysis(handle.db, actor, {
      now,
      deps: {
        config: llmConfig,
        fetchImpl: llmFetch([]), // 不应被调用
      },
    });

    expect(run.status).toBe("insufficient");
    expect(run.llmStatus).toBe("skipped");
    expect(run.videoSampleCount).toBe(2);
    expect(run.videoSufficientPlatforms).toBe(0);
    expect(run.reason).toContain("样本不足");

    const douyin = run.summary.videos.find((item) => item.platform === "douyin");
    expect(douyin?.works).toBe(2);
    expect(douyin?.sufficient).toBe(false);
    expect(douyin?.reason).toContain("至少 3 条");
    expect(listFeedbackInsights(handle.db, run.id)).toHaveLength(0);
  });

  it("3 条视频且观测 ≥7 天时按模板 / 钩子 / 时长 / 时段分桶，并只对视频出建议", async () => {
    seedVideoTemplate(handle, "video-tpl", "抖音提问开场法");
    seedVideo(handle, {
      id: "v1",
      day: 1,
      durationSec: 20,
      completionRate: 0.4,
      views: 100,
      likes: 10,
    });
    seedVideo(handle, {
      id: "v2",
      day: 2,
      durationSec: 40,
      completionRate: 0.6,
      views: 200,
      likes: 20,
    });
    seedVideo(handle, {
      id: "v3",
      day: 3,
      durationSec: 80,
      completionRate: null,
      views: null,
      likes: null,
    });

    const run = await runFeedbackAnalysis(handle.db, actor, {
      now,
      deps: {
        config: llmConfig,
        fetchImpl: llmFetch([
          {
            kind: "video",
            platform: "douyin",
            text: "继续用提问钩子，并把 31–60 秒作为优先时长档。",
            confidence: "high",
            sampleCount: 3,
            basis: ["hookType:question", "duration:31-60"],
          },
          {
            kind: "article",
            platform: "xiaohongshu",
            text: "图文没有达标，不应出现。",
            confidence: "high",
            sampleCount: 3,
            basis: [],
          },
        ]),
      },
    });

    expect(run.status).toBe("ok");
    expect(run.videoSampleCount).toBe(3);
    expect(run.videoSufficientPlatforms).toBe(1);
    expect(run.sampleCount).toBe(0);
    expect(run.sufficientPlatforms).toBe(0);

    const douyin = run.summary.videos.find((item) => item.platform === "douyin");
    expect(douyin?.sufficient).toBe(true);
    expect(douyin?.observationDays).toBeGreaterThanOrEqual(7);

    const template = douyin?.buckets.find(
      (bucket) => bucket.dimension === "template" && bucket.key === "video-tpl",
    );
    expect(template?.label).toBe("抖音提问开场法");
    expect(template?.works).toBe(3);
    expect(template?.sufficient).toBe(true);
    expect(template?.viewsAvg).toBe(150);
    expect(template?.likesAvg).toBe(15);
    // 一条读不到完播率，只按两条有值的算。
    expect(template?.completionRateAvg).toBe(0.5);

    const hook = douyin?.buckets.find(
      (bucket) => bucket.dimension === "hookType" && bucket.key === "question",
    );
    expect(hook?.works).toBe(3);

    const durationBuckets = douyin?.buckets.filter(
      (bucket) => bucket.dimension === "duration",
    );
    expect(durationBuckets?.map((bucket) => bucket.key).sort()).toEqual([
      "31-60",
      "61-120",
      "<=30",
    ]);
    expect(durationBuckets?.every((bucket) => bucket.sufficient === false)).toBe(true);

    const hour = douyin?.buckets.find(
      (bucket) => bucket.dimension === "publishHour" && bucket.key === "18-23",
    );
    expect(hour?.works).toBe(3);

    const insights = listFeedbackInsights(handle.db, run.id);
    expect(insights).toHaveLength(1);
    expect(insights[0]?.kind).toBe("video");
    expect(insights[0]?.platform).toBe("douyin");
    expect(insights[0]?.confidence).toBe("low");
  });

  it("图文与视频分开计数，不混算", async () => {
    seedVideoTemplate(handle, "video-tpl", "抖音提问开场法");
    seedVideo(handle, { id: "v1", day: 1, durationSec: 20 });

    const run = await runFeedbackAnalysis(handle.db, actor, { now });

    expect(run.sampleCount).toBe(0);
    expect(run.videoSampleCount).toBe(1);
    expect(run.summary.platforms.every((platform) => platform.works === 0)).toBe(true);
    const douyin = run.summary.videos.find((item) => item.platform === "douyin");
    expect(douyin?.works).toBe(1);
    expect(douyin?.buckets.every((bucket) => bucket.viewsAvg === null || bucket.works === 1)).toBe(
      true,
    );
  });
});
