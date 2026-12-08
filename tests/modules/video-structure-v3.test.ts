import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ValidationError } from "../../src/domain/errors";
import {
  HIGH_LIKE_MIN,
  LOW_FOLLOWER_MAX,
  buildTemplateAdvice,
  isLowFollowerHighLike,
} from "../../src/lib/structures";
import {
  collectVideoStructureSamples,
  completeVideoStructureSample,
  createTemplateVersion,
  getRecordingMaterialsByIds,
  importLocalRecording,
  insertVideoStructureSamples,
  listActiveTemplatesForPlatform,
  listLocalRecordingMaterials,
  listPendingSamplesForPlatform,
  listStructureSamples,
  resolveRecordingFile,
  type StructureBridge,
  type StructureVideoBridgeSample,
} from "../../src/modules/structure";
import type {
  StructureVideoCollectBridgeResult,
  StructureVideoCollectRequest,
} from "../../src/modules/structure/logic/collect";
import {
  getVideoJob,
  listVideoTemplateUsageStats,
  setRenderRecordingIds,
} from "../../src/modules/video";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import {
  structureSamples,
  structureTemplates,
  videoJobs,
  videoMetrics,
} from "../../src/server/db/schema";
import {
  pacingOfShots,
  sampleTimes,
  type RecordingAnalysis,
  type RecordingShot,
} from "../../src/shared/media/video-analysis";

/**
 * 视频 V3：公开对标样本、本地录屏导入、模板版本与数据建议（ADR-104）。
 * 全部用替身 / 本机临时文件；不打开平台页面、不上传第三方、不下载视频。
 */

const actor = {
  sub: "owner-video-v3",
  userId: "u-v3",
  permissions: ["settings:write", "system:read"],
};

function shot(index: number, durationSec: number): RecordingShot {
  const startSec = index === 1 ? 0 : (index - 1) * durationSec;
  return {
    index,
    startSec,
    endSec: startSec + durationSec,
    durationSec,
  };
}

describe("视频结构与低粉高赞判定", () => {
  it("节奏按单镜头平均时长分档：<3 秒快、≤8 秒中、>8 秒慢", () => {
    expect(pacingOfShots([shot(1, 2)])).toBe("fast");
    expect(pacingOfShots([shot(1, 3)])).toBe("medium");
    expect(pacingOfShots([shot(1, 8), shot(2, 8)])).toBe("medium");
    expect(pacingOfShots([shot(1, 9), shot(2, 12)])).toBe("slow");
    expect(pacingOfShots([])).toBe("medium");
  });

  it("抽帧时间取 10% / 50% / 90%，短片的末帧不越过结尾", () => {
    expect(sampleTimes(10)).toEqual([1, 5, 9]);
    expect(sampleTimes(2)).toEqual([0.2, 1, 1.8]);
    expect(sampleTimes(0.5).every((value) => value > 0 && value < 0.5)).toBe(true);
  });

  it("低粉高赞：粉丝 ≤ 1 万、点赞 ≥ 1000 且赞粉比 ≥ 1", () => {
    expect(LOW_FOLLOWER_MAX).toBe(10_000);
    expect(HIGH_LIKE_MIN).toBe(1_000);

    expect(isLowFollowerHighLike(5_000, 6_000)).toBe(true);
    expect(isLowFollowerHighLike(10_000, 10_000)).toBe(true);
    expect(isLowFollowerHighLike(10_001, 100_000)).toBe(false);
    expect(isLowFollowerHighLike(5_000, 999)).toBe(false);
    expect(isLowFollowerHighLike(1_000, 500)).toBe(false);
    expect(isLowFollowerHighLike(null, 50_000)).toBe(false);
    expect(isLowFollowerHighLike(5_000, null)).toBe(false);
  });

  it("模板建议：样本不足如实写，达标后保留 / 修改 / 淘汰", () => {
    const baseline = {
      taskCount: 10,
      metricWorks: 6,
      observationDays: 14,
      avgViews: 10_000,
      avgLikes: 200,
      avgCompletionRate: 0.4,
    };
    const stat = (overrides: Partial<typeof baseline> = {}) => ({
      ...baseline,
      ...overrides,
    });

    const insufficient = buildTemplateAdvice(
      stat({ metricWorks: 2, observationDays: 5 }),
      baseline,
    );
    expect(insufficient.action).toBe("insufficient");
    expect(insufficient.basis).toContain("至少 3 条");
    expect(insufficient.basis).toContain("至少 7 天");

    expect(buildTemplateAdvice(stat({ avgLikes: 300 }), baseline).action).toBe("keep");
    expect(buildTemplateAdvice(stat({ avgLikes: 100 }), baseline).action).toBe("drop");
    expect(buildTemplateAdvice(stat({ avgLikes: 200 }), baseline).action).toBe("modify");
    expect(
      buildTemplateAdvice(stat({ avgLikes: 200, avgCompletionRate: 0.5 }), baseline)
        .action,
    ).toBe("keep");
  });
});

describe("公开视频样本与人工确认", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  const bridgeItems: StructureVideoBridgeSample[] = [
    {
      title: "低粉高赞样例 三句话讲清简历",
      url: "https://www.douyin.com/video/111",
      signals: { 点赞: "3.2万" },
      video: {
        durationSec: 38,
        authorFollowers: 5_200,
        likeCount: 32_000,
        publishedAt: "2026-12-01",
        author: "小号",
      },
    },
    {
      title: "高粉账号的日常",
      url: "https://www.douyin.com/video/222",
      video: { durationSec: 55, authorFollowers: 80_000, likeCount: 90_000 },
    },
    { title: "非条目页", url: "https://example.com/not-a-video" },
  ];

  it("只落公开可见字段，自动填时长 / 赞粉比 / 低粉高赞，人工字段留空", () => {
    const result = insertVideoStructureSamples(
      handle.db,
      actor.sub,
      "douyin",
      "batch-v3",
      bridgeItems,
      "2026-12-09T00:00:00.000Z",
      { keyword: "简历" },
    );
    expect(result).toEqual({ inserted: 2, duplicates: 0, filtered: 1 });

    const samples = listStructureSamples(handle.db, actor.sub, "pending", {
      kind: "video",
    });
    const low = samples.find((sample) => sample.likeCount === 32_000)!;
    expect(low.title).toBe("低粉高赞样例 三句话讲清简历");
    expect(low.sourceType).toBe("public");
    expect(low.lowFollowerHighLike).toBe(true);
    expect(low.authorFollowers).toBe(5_200);
    expect(low.publishedAt).toBe("2026-12-01");
    expect(low.videoDraft).toMatchObject({
      durationSec: 38,
      hookType: null,
      shotCount: null,
      subtitleStyle: null,
      cta: null,
    });
    expect(low.video).toBeNull();
    expect(low.confirmedAt).toBeNull();
    expect(low.signals["赞粉比"]).toBe(6.15);
    expect(low.signals["信号源"]).toBe("搜索:简历");
    expect(low.signals["粉丝"]).toBe(5_200);

    const high = samples.find((sample) => sample.likeCount === 90_000)!;
    expect(high.lowFollowerHighLike).toBe(false);

    // 未确认的视频样本不进入模板归纳。
    expect(
      listPendingSamplesForPlatform(handle.db, actor.sub, "douyin", 10, "video"),
    ).toHaveLength(0);

    // 列表里的 0 粉丝多半是选择器抓错，按「读不到」处理，不据此判定低粉高赞。
    insertVideoStructureSamples(
      handle.db,
      actor.sub,
      "douyin",
      "batch-v3-zero",
      [
        {
          title: "零粉丝解析",
          url: "https://www.douyin.com/video/555",
          video: { authorFollowers: 0, likeCount: 5_000 },
        },
      ],
      "2026-12-09T00:10:00.000Z",
    );
    const zero = listStructureSamples(handle.db, actor.sub, "pending", {
      kind: "video",
    }).find((sample) => sample.title === "零粉丝解析")!;
    expect(zero.authorFollowers).toBeNull();
    expect(zero.lowFollowerHighLike).toBe(false);
  });

  it("人工补全五字段并确认后才进入模板归纳；缺字段直接拒绝", () => {
    insertVideoStructureSamples(
      handle.db,
      actor.sub,
      "douyin",
      "batch-v3-confirm",
      [
        {
          title: "等待补全的视频",
          url: "https://www.douyin.com/video/333",
          video: { durationSec: 40, authorFollowers: 8_000, likeCount: 12_000 },
        },
      ],
      "2026-12-09T00:00:00.000Z",
    );
    const sample = listStructureSamples(handle.db, actor.sub, "pending", {
      kind: "video",
    })[0]!;

    expect(() =>
      completeVideoStructureSample(
        handle.db,
        actor,
        sample.id,
        { video: { hookType: "question" } },
        new Date("2026-12-09T01:00:00.000Z"),
      ),
    ).toThrow(ValidationError);

    const confirmed = completeVideoStructureSample(
      handle.db,
      actor,
      sample.id,
      {
        video: {
          hookType: "question",
          shotCount: 8,
          subtitleStyle: "短句一行",
          cta: "收藏后照着做",
        },
        breakdown: { hook: "先问卡点", sections: 3 },
      },
      new Date("2026-12-09T02:00:00.000Z"),
    );
    expect(confirmed.confirmedAt).toBe("2026-12-09T02:00:00.000Z");
    expect(confirmed.video).toEqual({
      durationSec: 40,
      hookType: "question",
      shotCount: 8,
      subtitleStyle: "短句一行",
      cta: "收藏后照着做",
    });
    expect(confirmed.breakdown).toMatchObject({
      confirmed: true,
      hook: "先问卡点",
      confirmedAt: "2026-12-09T02:00:00.000Z",
    });
    expect(
      listPendingSamplesForPlatform(handle.db, actor.sub, "douyin", 10, "video"),
    ).toHaveLength(1);
  });

  it("补全分镜数后才算完整并进入归纳；重复采到同一条只记重复", () => {
    insertVideoStructureSamples(
      handle.db,
      actor.sub,
      "douyin",
      "batch-v3-shot",
      [
        {
          title: "需要补分镜",
          url: "https://www.douyin.com/video/444",
          video: {
            durationSec: 30,
            authorFollowers: 3_000,
            likeCount: 8_000,
          },
        },
      ],
      "2026-12-09T00:00:00.000Z",
    );
    const sample = listStructureSamples(handle.db, actor.sub, "pending", {
      kind: "video",
    })[0]!;
    const confirmed = completeVideoStructureSample(
      handle.db,
      actor,
      sample.id,
      {
        video: {
          hookType: "result",
          shotCount: 7,
          subtitleStyle: "大字两行",
          cta: "评论区留关键词",
        },
      },
      new Date("2026-12-09T03:00:00.000Z"),
    );
    expect(confirmed.video).toEqual({
      durationSec: 30,
      hookType: "result",
      shotCount: 7,
      subtitleStyle: "大字两行",
      cta: "评论区留关键词",
    });
    expect(
      listPendingSamplesForPlatform(handle.db, actor.sub, "douyin", 10, "video"),
    ).toHaveLength(1);

    const again = insertVideoStructureSamples(
      handle.db,
      actor.sub,
      "douyin",
      "batch-v3-shot-2",
      [
        {
          title: "需要补分镜",
          url: "https://www.douyin.com/video/444",
          video: { durationSec: 30 },
        },
      ],
      "2026-12-09T04:00:00.000Z",
    );
    expect(again.inserted).toBe(0);
    expect(again.duplicates).toBe(1);
  });

  it("采集失败 / 被风控时如实 skipped，并受 60 秒限速", async () => {
    const bridge = new FakeVideoBridge();
    bridge.handler = async () => ({
      ok: true,
      items: bridgeItems,
    });
    const now = new Date("2026-12-09T05:00:00.000Z");

    const report = await collectVideoStructureSamples(handle.db, actor, {
      bridge,
      platform: "douyin",
      keyword: "简历",
      now,
    });
    expect(report.inserted).toBe(2);
    expect(report.filtered).toBe(1);
    expect(report.status).toBe("ok");
    expect(report.platforms[0]).toMatchObject({
      platform: "douyin",
      status: "ok",
      keyword: "简历",
      found: 3,
    });
    expect(bridge.calls[0]?.maxSamples).toBe(5);
    expect(bridge.calls[0]?.minLikes).toBe(0);

    const tooSoon = await collectVideoStructureSamples(handle.db, actor, {
      bridge,
      platform: "douyin",
      now: new Date(now.getTime() + 10_000),
    });
    expect(tooSoon.inserted).toBe(0);
    expect(tooSoon.rateLimited).toBe(1);
    expect(tooSoon.platforms[0]?.reason).toContain("60 秒");

    bridge.handler = async () => ({
      ok: false,
      skipped: true,
      reason: "页面要求登录 / 验证",
    });
    const blocked = await collectVideoStructureSamples(handle.db, actor, {
      bridge,
      platform: "xiaohongshu",
      now: new Date(now.getTime() + 120_000),
    });
    expect(blocked.status).toBe("skipped");
    expect(blocked.platforms[0]?.reason).toContain("登录");
  });
});

describe("本地录屏导入", () => {
  let handle: DatabaseHandle;
  let root: string;

  const analysis: RecordingAnalysis = {
    probe: {
      durationSec: 12.4,
      bytes: 16,
      width: 1080,
      height: 1920,
      fps: 30,
      videoCodec: "h264",
      audioCodec: "aac",
      hasAudio: true,
    },
    cuts: [3, 7],
    shots: [shot(1, 3), shot(2, 4), shot(3, 5.4)],
    pacing: "medium",
    frames: [
      {
        path: "data/uploads/recordings/fake/frames/frame-01.jpg",
        atSec: 1.24,
      },
    ],
    hasSubtitles: "unknown",
  };

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    root = mkdtempSync(path.join(tmpdir(), "video-v3-recording-"));
  });

  afterEach(() => {
    handle.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("只在本机复制并分析：落样本、生成素材条目、源文件不动", async () => {
    const source = path.join(root, "周末旅行.mp4");
    writeFileSync(source, "fake-video-bytes");

    const sample = await importLocalRecording(
      handle.db,
      actor,
      { platform: "xiaohongshu", localPath: source, title: "周末旅行 vlog" },
      {
        rootDir: root,
        now: new Date("2026-12-09T06:00:00.000Z"),
        analyze: async () => analysis,
      },
    );

    expect(sample.kind).toBe("video");
    expect(sample.title).toBe("周末旅行 vlog");
    expect(sample.url).toBeNull();
    expect(sample.sourceType).toBe("local_recording");
    expect(sample.sourceFilePath).toMatch(/^data\/uploads\/recordings\/.+\.mp4$/);
    expect(sample.videoDraft).toMatchObject({
      durationSec: 12,
      hookType: null,
      shotCount: 3,
      subtitleStyle: null,
      cta: null,
    });
    expect(sample.video).toBeNull();
    expect(sample.breakdown).toMatchObject({
      source: "local_recording",
      originalFileName: "周末旅行.mp4",
      durationSec: 12.4,
      shotCount: 3,
      pacing: "medium",
      hasAudio: true,
      hasSubtitles: "unknown",
    });
    expect(sample.signals["镜头数"]).toBe(3);
    expect(sample.confirmedAt).toBeNull();
    expect(sample.status).toBe("pending");

    const copied = path.join(root, sample.sourceFilePath!);
    expect(existsSync(copied)).toBe(true);
    expect(readFileSync(source, "utf8")).toBe("fake-video-bytes");
    expect(readFileSync(copied, "utf8")).toBe("fake-video-bytes");

    expect(listLocalRecordingMaterials(handle.db, actor.sub)).toHaveLength(1);
    const materials = getRecordingMaterialsByIds(
      handle.db,
      actor.sub,
      [sample.id],
      root,
    );
    expect(materials).toHaveLength(1);
    expect(materials[0]).toMatchObject({
      id: sample.id,
      title: "周末旅行 vlog",
      relativePath: sample.sourceFilePath,
    });
    expect(existsSync(materials[0]!.absolutePath)).toBe(true);
    expect(resolveRecordingFile(handle.db, "other-owner", sample.id, root)).toBeNull();

    // 未人工确认前，录屏样本不进入模板归纳。
    expect(
      listPendingSamplesForPlatform(
        handle.db,
        actor.sub,
        "xiaohongshu",
        10,
        "video",
      ),
    ).toHaveLength(0);

    const confirmed = completeVideoStructureSample(
      handle.db,
      actor,
      sample.id,
      {
        video: {
          hookType: "scene",
          subtitleStyle: "短句一行",
          cta: "收藏后照着做",
        },
      },
      new Date("2026-12-09T07:00:00.000Z"),
    );
    expect(confirmed.video).toEqual({
      durationSec: 12,
      hookType: "scene",
      shotCount: 3,
      subtitleStyle: "短句一行",
      cta: "收藏后照着做",
    });
    expect(
      listPendingSamplesForPlatform(
        handle.db,
        actor.sub,
        "xiaohongshu",
        10,
        "video",
      ),
    ).toHaveLength(1);
  });

  it("非法平台、非法扩展名、缺文件都在写样本前拒绝", async () => {
    const source = path.join(root, "录屏.mp4");
    writeFileSync(source, "bytes");
    const deps = {
      rootDir: root,
      analyze: async () => analysis,
    };

    await expect(
      importLocalRecording(
        handle.db,
        actor,
        { platform: "wechat_mp" as never, localPath: source },
        deps,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    const text = path.join(root, "录屏.txt");
    writeFileSync(text, "bytes");
    await expect(
      importLocalRecording(
        handle.db,
        actor,
        { platform: "douyin", localPath: text },
        deps,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      importLocalRecording(
        handle.db,
        actor,
        { platform: "douyin", localPath: path.join(root, "不存在.mp4") },
        deps,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(listStructureSamples(handle.db, actor.sub, "all")).toHaveLength(0);
  });

  it("标题为空时用文件名兜底，路径片段不可穿越目录", async () => {
    const source = path.join(root, "my-screen-recording.mp4");
    writeFileSync(source, "bytes");
    const sample = await importLocalRecording(
      handle.db,
      actor,
      { platform: "douyin", localPath: source },
      { rootDir: root, analyze: async () => analysis },
    );
    expect(sample.title).toBe("my-screen-recording");
    expect(resolveRecordingFile(handle.db, actor.sub, sample.id, root)?.relativePath).toMatch(
      /^data\/uploads\/recordings\//,
    );
  });
});

describe("结构模板版本与视频指标统计", () => {
  let handle: DatabaseHandle;
  let tempRecordingPath: string | null;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    tempRecordingPath = null;
  });

  afterEach(() => {
    handle.close();
    if (tempRecordingPath) {
      rmSync(tempRecordingPath, { force: true });
      tempRecordingPath = null;
    }
  });

  const createdAt = "2026-12-09T00:00:00.000Z";

  function insertVideoTemplate() {
    handle.db
      .insert(structureTemplates)
      .values({
        id: "tpl-v1",
        ownerSub: actor.sub,
        platform: "douyin",
        kind: "video",
        name: "三段口播",
        skeleton: "{}",
        tricks: '["先结论"]',
        sourceSummary: "{}",
        videoDurationSec: 30,
        videoHookType: "question",
        videoShotCount: 6,
        videoSubtitleStyle: "短句一行",
        videoCta: "收藏后照着做",
        version: 1,
        status: "active",
        origin: "manual",
        createdAt,
        updatedAt: createdAt,
      })
      .run();
  }

  function insertJob(
    id: string,
    templateIds: string[],
    publishedAt: string | null,
  ) {
    handle.db
      .insert(videoJobs)
      .values({
        id,
        ownerSub: actor.sub,
        sourceKind: "pack",
        sourceId: "pack-1",
        platform: "douyin",
        structureTemplateIds: JSON.stringify(templateIds),
        title: `视频任务 ${id}`,
        publishedAt,
        createdAt,
        updatedAt: createdAt,
      })
      .run();
  }

  function insertMetric(
    id: string,
    jobId: string,
    collectedAt: string,
    likes: number,
    completionRate: number,
  ) {
    handle.db
      .insert(videoMetrics)
      .values({
        id,
        ownerSub: actor.sub,
        jobId,
        collectedAt,
        likes,
        completionRate,
        source: "manual",
        createdAt: `${collectedAt}T00:00:00.000Z`,
      })
      .run();
  }

  it("改模板不改旧行：新版本继承家族根 id，旧任务仍指向旧版", () => {
    insertVideoTemplate();

    const v2 = createTemplateVersion(
      handle.db,
      actor,
      "tpl-v1",
      {
        name: "三段口播 B",
        video: {
          durationSec: 35,
          hookType: "result",
          shotCount: 7,
          subtitleStyle: "大字两行",
          cta: "评论区留关键词",
        },
        tricks: ["先结论", "再拆步骤"],
      },
      new Date("2026-12-10T00:00:00.000Z"),
    );
    expect(v2).toMatchObject({
      version: 2,
      rootTemplateId: "tpl-v1",
      parentTemplateId: "tpl-v1",
      status: "draft",
      name: "三段口播 B",
    });
    expect(v2.video).toMatchObject({ durationSec: 35, shotCount: 7 });

    const v3 = createTemplateVersion(
      handle.db,
      actor,
      v2.id,
      { name: "三段口播 C" },
      new Date("2026-12-11T00:00:00.000Z"),
    );
    expect(v3).toMatchObject({
      version: 3,
      rootTemplateId: "tpl-v1",
      parentTemplateId: v2.id,
      status: "draft",
    });

    const original = handle.db
      .select()
      .from(structureTemplates)
      .where(eq(structureTemplates.id, "tpl-v1"))
      .get()!;
    expect(original).toMatchObject({
      name: "三段口播",
      version: 1,
      status: "active",
      videoDurationSec: 30,
    });

    handle.db
      .update(structureTemplates)
      .set({ status: "active" })
      .where(eq(structureTemplates.id, v3.id))
      .run();
    const active = listActiveTemplatesForPlatform(
      handle.db,
      actor.sub,
      "douyin",
      "video",
    );
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: v3.id, version: 3, name: "三段口播 C" });
  });

  it("按模板聚合任务 / 已发布 / 指标，多条指标取最新一条", () => {
    insertVideoTemplate();
    insertJob("job-a", ["tpl-v1"], "2026-12-01T00:00:00.000Z");
    insertJob("job-b", ["tpl-v1"], "2026-12-03T00:00:00.000Z");
    insertJob("job-c", ["tpl-v1"], null);
    insertJob("job-d", ["tpl-v2"], "2026-12-04T00:00:00.000Z");

    insertMetric("m-a-1", "job-a", "2026-12-02", 100, 0.3);
    insertMetric("m-a-2", "job-a", "2026-12-08", 300, 0.4);
    insertMetric("m-b-1", "job-b", "2026-12-09", 200, 0.5);
    insertMetric("m-d-1", "job-d", "2026-12-05", 50, 0.2);

    const stats = listVideoTemplateUsageStats(handle.db, actor.sub);
    expect(stats.byTemplate["tpl-v1"]).toMatchObject({
      taskCount: 3,
      publishedCount: 2,
      metricWorks: 2,
      observationDays: 8,
      avgLikes: 250,
      avgCompletionRate: 0.45,
      earliestPublishedAt: "2026-12-01T00:00:00.000Z",
      latestCollectedAt: "2026-12-09",
    });
    expect(stats.byTemplate["tpl-v2"]).toMatchObject({
      taskCount: 1,
      publishedCount: 1,
      metricWorks: 1,
      avgLikes: 50,
    });
    expect(stats.baseline).toMatchObject({
      taskCount: 4,
      publishedCount: 3,
      metricWorks: 3,
      observationDays: 8,
      avgLikes: 183.333,
    });
  });

  it("录屏素材可选入合成，未知 id 与超过 20 条被拒绝", () => {
    insertJob("job-rec", [], null);
    const relative = "data/uploads/recordings/v3-test-selection.mp4";
    const absolute = path.join(process.cwd(), relative);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, "bytes");
    tempRecordingPath = absolute;

    handle.db
      .insert(structureSamples)
      .values({
        id: "rec-valid",
        ownerSub: actor.sub,
        platform: "douyin",
        kind: "video",
        title: "本地录屏素材",
        url: null,
        structure: "{}",
        signals: "{}",
        sourceType: "local_recording",
        sourceFilePath: relative,
        fingerprint: "fp-rec-valid",
        source: "manual",
        batchId: "recording-rec-valid",
        status: "pending",
        collectedAt: createdAt,
        createdAt,
        updatedAt: createdAt,
      })
      .run();

    const updated = setRenderRecordingIds(
      handle.db,
      actor,
      "job-rec",
      ["rec-valid", "rec-valid"],
      new Date("2026-12-09T08:00:00.000Z"),
    );
    expect(updated.renderRecordingIds).toEqual(["rec-valid"]);
    expect(getVideoJob(handle.db, actor.sub, "job-rec").renderRecordingIds).toEqual([
      "rec-valid",
    ]);

    expect(() =>
      setRenderRecordingIds(handle.db, actor, "job-rec", ["missing-id"]),
    ).toThrow(ValidationError);
    expect(() =>
      setRenderRecordingIds(
        handle.db,
        actor,
        "job-rec",
        Array.from({ length: 21 }, (_, index) => `id-${index}`),
      ),
    ).toThrow(/最多选 20 条/);
  });
});

class FakeVideoBridge implements StructureBridge {
  calls: StructureVideoCollectRequest[] = [];
  handler: () => Promise<StructureVideoCollectBridgeResult> = async () => ({
    ok: true,
    items: [],
  });

  async collect(): Promise<never> {
    throw new Error("这个用例不采集图文");
  }

  async article(): Promise<never> {
    throw new Error("这个用例不采集文章");
  }

  async videoCollect(
    request: StructureVideoCollectRequest,
  ): Promise<StructureVideoCollectBridgeResult> {
    this.calls.push(request);
    return this.handler();
  }
}
