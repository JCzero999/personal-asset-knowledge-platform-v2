import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DomainError, ValidationError } from "../../src/domain/errors";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { insertGeneratedPack } from "../../src/modules/studio/logic/pack-service";
import {
  buildAss,
  createVideoJob,
  executeVideoRender,
  getVideoJob,
  isVideoRenderActive,
  markVideoJobReviewed,
  planRenderShots,
  planRenderTimeline,
  regenerateVideoJob,
  RenderError,
  setVideoFinalFile,
  startVideoRender,
  wrapSubtitleLines,
  type RenderPipelineResult,
  type VideoJobView,
  type VideoRenderReport,
  type VideoScriptPayload,
} from "../../src/modules/video";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { videoJobs } from "../../src/server/db/schema";

const actor = {
  sub: "owner-render",
  userId: "u-render",
  permissions: ["settings:write", "system:read"],
};

const modelOutput = JSON.stringify({
  titleCandidates: ["标题一", "标题二", "标题三"],
  hook3s: "先看结论。",
  script: [
    { section: "钩子", line: "先看结论，再讲怎么做。", durationSec: 4 },
    { section: "方法", line: "第一步按问题归档。", durationSec: 5 },
  ],
  subtitles: ["先看结论", "再讲怎么做", "第一步按问题归档"],
  storyboard: [
    { durationSec: 4, visual: "出镜说话", material: "出镜" },
    { durationSec: 5, visual: "文件夹画面", material: "录屏" },
  ],
  materials: [{ kind: "video", label: "出镜", note: "横拍" }],
  coverText: "先看结论",
  hashtags: ["方法"],
  estimatedDurationSec: 9,
});

function sampleScript(): VideoScriptPayload {
  return {
    version: 1,
    sourceTitle: "样例",
    titleCandidates: ["标题一", "标题二", "标题三"],
    hook3s: "先看结论。",
    segments: [
      {
        index: 1,
        section: "钩子",
        line: "先看结论，再讲怎么做。",
        startSec: 0,
        endSec: 4,
        start: "00:00",
        end: "00:04",
      },
      {
        index: 2,
        section: "方法",
        line: "第一步按问题归档。",
        startSec: 4,
        endSec: 10,
        start: "00:04",
        end: "00:10",
      },
    ],
    subtitles: [
      { index: 1, text: "先看结论", startSec: 0, endSec: 1.5, start: "00:00", end: "00:01" },
      { index: 2, text: "再讲怎么做", startSec: 1.5, endSec: 4, start: "00:01", end: "00:04" },
      { index: 3, text: "第一步按问题归档", startSec: 4, endSec: 7, start: "00:04", end: "00:07" },
    ],
    coverText: "先看结论",
    hashtags: ["方法"],
    estimatedDurationSec: 10,
    structureTemplateIds: [],
    model: "test",
    generatedAt: "2026-12-09T00:00:00.000Z",
  };
}

function fakeReport(overrides: Partial<VideoRenderReport> = {}): VideoRenderReport {
  return {
    version: 1,
    ffmpeg: "ffmpeg test",
    ttsEngine: "edge-tts",
    ttsVoice: "zh-CN-XiaoxiaoNeural",
    segments: [
      { index: 1, engine: "edge-tts", plannedSec: 4, durationSec: 4, driftSec: 0 },
      { index: 2, engine: "edge-tts", plannedSec: 5, durationSec: 5, driftSec: 0 },
    ],
    sync: { mode: "script", maxDriftSec: 0, retimed: false },
    shots: [
      { shot: 1, source: "placeholder", image: null, durationSec: 4, frames: 120 },
      { shot: 2, source: "placeholder", image: null, durationSec: 5, frames: 150 },
    ],
    placeholders: 2,
    subtitleCount: 3,
    warnings: ["2/2 镜没有可用视觉图，已用渐变占位"],
    files: {
      final: "data/exports/video-x/final.mp4",
      video: "data/exports/video-x/render/video.mp4",
      audio: "data/exports/video-x/render/audio.m4a",
      subtitles: "data/exports/video-x/render/subtitles.ass",
    },
    output: { bytes: 2048, durationSec: 9, width: 1080, height: 1920, fps: 30 },
    startedAt: "2026-12-09T00:00:00.000Z",
    finishedAt: "2026-12-09T00:05:00.000Z",
    ...overrides,
  };
}

function fakePipeline(
  root: string,
  options: { fail?: boolean; onProgress?: boolean } = {},
): (input: { job: VideoJobView; onProgress?: (note: string) => void }) => Promise<RenderPipelineResult> {
  return async (input) => {
    if (options.onProgress) input.onProgress?.("配音 1/2：钩子");
    if (options.fail) throw new RenderError("第 1 段配音失败：python 不可用", "配音");
    const relative = `data/exports/video-${input.job.id}/final.mp4`;
    const absolute = path.join(root, relative.split("/").join(path.sep));
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, Buffer.alloc(2048, 1));
    return { finalRelativePath: relative, finalAbsolutePath: absolute, report: fakeReport() };
  };
}

describe("视频合成时间线", () => {
  it("字幕按 16 字换行，优先在标点处断开", () => {
    const lines = wrapSubtitleLines("这是一句很长很长的字幕，需要在合适的位置换行显示");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => line.length <= 16)).toBe(true);
    expect(lines[0]).toContain("，");

    const hard = wrapSubtitleLines("一二三四五六七八九十一二三四五六七八九十");
    expect(hard).toEqual(["一二三四五六七八九十一二三四五六", "七八九十"]);
  });

  it("音频与脚本差 ≤ 0.5 秒时保留脚本节奏", () => {
    const timeline = planRenderTimeline(sampleScript(), [
      { index: 1, durationSec: 4.2, engine: "edge-tts" },
      { index: 2, durationSec: 5.8, engine: "edge-tts" },
    ]);
    expect(timeline.syncMode).toBe("script");
    expect(timeline.retimed).toBe(false);
    expect(timeline.maxDriftSec).toBeLessThanOrEqual(0.5);
    expect(timeline.durationSec).toBeCloseTo(10, 2);
    expect(timeline.cues).toHaveLength(3);
    expect(timeline.cues[0]!.startSec).toBeGreaterThanOrEqual(0);
    expect(timeline.cues[2]!.endSec).toBeLessThanOrEqual(timeline.segments[1]!.endSec);
  });

  it("差 > 0.5 秒时以音频为准重排字幕，仍落在各自分段内", () => {
    const timeline = planRenderTimeline(sampleScript(), [
      { index: 1, durationSec: 6, engine: "edge-tts" },
      { index: 2, durationSec: 5, engine: "sapi" },
    ]);
    expect(timeline.syncMode).toBe("audio");
    expect(timeline.retimed).toBe(true);
    expect(timeline.maxDriftSec).toBeGreaterThan(0.5);
    expect(timeline.durationSec).toBe(11);
    const first = timeline.cues.filter((cue) => cue.segmentIndex === 1);
    const second = timeline.cues.filter((cue) => cue.segmentIndex === 2);
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(1);
    expect(first[0]!.startSec).toBeGreaterThanOrEqual(timeline.segments[0]!.startSec);
    expect(first[1]!.endSec).toBeLessThanOrEqual(timeline.segments[0]!.endSec);
    expect(second[0]!.endSec).toBeLessThanOrEqual(timeline.segments[1]!.endSec);
  });

  it("缺音频时直接报错，不猜时长", () => {
    expect(() =>
      planRenderTimeline(sampleScript(), [{ index: 1, durationSec: 4, engine: "edge-tts" }]),
    ).toThrow(/第 2 段/);
  });

  it("分镜按段落取图，缺图标记占位", () => {
    const timeline = planRenderTimeline(sampleScript(), [
      { index: 1, durationSec: 4, engine: "edge-tts" },
      { index: 2, durationSec: 6, engine: "edge-tts" },
    ]);
    const withAssets = planRenderShots(
      timeline.segments,
      { version: 1, shots: [], materials: [] },
      [
        { path: "data/a.png", kind: "cover" },
        { path: "data/b.png", kind: "flow" },
      ],
    );
    expect(withAssets.map((shot) => shot.image)).toEqual(["data/a.png", "data/b.png"]);
    expect(withAssets.every((shot) => !shot.placeholder)).toBe(true);
    expect(withAssets[0]!.frames).toBe(120);

    const placeholder = planRenderShots(
      timeline.segments,
      { version: 1, shots: [], materials: [] },
      [],
    );
    expect(placeholder.every((shot) => shot.placeholder && shot.image === null)).toBe(true);
  });

  it("ASS 转义花括号、换行，并带上占位提示", () => {
    const timeline = planRenderTimeline(sampleScript(), [
      { index: 1, durationSec: 4, engine: "edge-tts" },
      { index: 2, durationSec: 6, engine: "edge-tts" },
    ]);
    const ass = buildAss(timeline, {
      placeholders: [{ shot: 1, startSec: 0, endSec: 4, visual: "出镜说话" }],
    });
    expect(ass).toContain("Style: Default,Noto Sans SC,64");
    expect(ass).toContain("Dialogue: 0,0:00:00.00,0:00:01.50,Default");
    expect(ass).toContain("素材占位 · 出镜说话");
    expect(ass).not.toContain("{");
  });
});

describe("视频合成落库与失败", () => {
  let handle: DatabaseHandle;
  let packId: string;
  let root: string;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    root = mkdtempSync(path.join(tmpdir(), "video-render-"));
    const topic = createManualDemandTopic(handle.db, actor, { topicText: "怎么整理笔记" });
    reviewDemandTopic(handle.db, actor, topic.id, { status: "approved" });
    packId = insertGeneratedPack(handle.db, actor, {
      ownerSub: actor.sub,
      demandTopicId: topic.id,
      topicText: "怎么整理笔记",
      sourceUrl: null,
      title: "把零散笔记整理成可复用资料",
      summary: "先按问题归档。",
      bodyMarkdown: "先按问题归档，再给每条补一句结论。",
      evidence: [],
      model: "test-model",
      generatedAt: "2026-12-09T00:00:00.000Z",
    }).id;
  });

  afterAll(() => {
    handle.close();
  });

  async function reviewedJob(): Promise<VideoJobView> {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "douyin" },
      { chat: async () => modelOutput, model: "injected" },
    );
    return markVideoJobReviewed(handle.db, actor, job.id);
  }

  it("成功时写成片路径、时长、分辨率并清空旧草稿结果", async () => {
    const job = await reviewedJob();
    handle.db
      .update(videoJobs)
      .set({ draftStatus: "uploaded", draftUrl: "https://example.com/draft" })
      .where(eqJob(job.id))
      .run();

    const result = await executeVideoRender(handle.db, actor, job.id, {
      rootDir: root,
      pipeline: fakePipeline(root),
    });

    expect(result.renderStatus).toBe("ready");
    expect(result.finalVideoPath).toBe(`data/exports/video-${job.id}/final.mp4`);
    expect(result.renderDurationSec).toBe(9);
    expect(result.renderWidth).toBe(1080);
    expect(result.renderHeight).toBe(1920);
    expect(result.renderError).toBeNull();
    expect(result.renderReport?.output.width).toBe(1080);
    expect(result.draftStatus).toBe("none");
    expect(result.draftUrl).toBeNull();
    expect(isVideoRenderActive(job.id)).toBe(false);
  });

  it("失败时写原因与失败前进度，保留旧成片路径", async () => {
    const job = await reviewedJob();
    handle.db
      .update(videoJobs)
      .set({ finalVideoPath: "data/uploads/videos/old.mp4" })
      .where(eqJob(job.id))
      .run();

    const result = await executeVideoRender(handle.db, actor, job.id, {
      rootDir: root,
      pipeline: fakePipeline(root, { fail: true, onProgress: true }),
    });

    expect(result.renderStatus).toBe("failed");
    expect(result.renderError).toContain("第 1 段配音失败");
    expect(result.renderNote).toBe("配音 1/2：钩子");
    expect(result.finalVideoPath).toBe("data/uploads/videos/old.mp4");
  });

  it("未审脚本不能合成", async () => {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "douyin" },
      { chat: async () => modelOutput, model: "injected" },
    );
    await expect(
      executeVideoRender(handle.db, actor, job.id, {
        rootDir: root,
        pipeline: fakePipeline(root),
      }),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it("正在合成的记录会阻塞重复发起，超过 20 分钟可重新发起", async () => {
    const job = await reviewedJob();

    handle.db
      .update(videoJobs)
      .set({ renderStatus: "rendering", renderStartedAt: new Date().toISOString() })
      .where(eqJob(job.id))
      .run();
    await expect(
      executeVideoRender(handle.db, actor, job.id, {
        rootDir: root,
        pipeline: fakePipeline(root),
      }),
    ).rejects.toBeInstanceOf(DomainError);

    handle.db
      .update(videoJobs)
      .set({
        renderStatus: "rendering",
        renderStartedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
      })
      .where(eqJob(job.id))
      .run();
    const result = await executeVideoRender(handle.db, actor, job.id, {
      rootDir: root,
      pipeline: fakePipeline(root),
    });
    expect(result.renderStatus).toBe("ready");
  });

  it("读数保留渲染字段的默认值", async () => {
    const job = await reviewedJob();
    const fresh = getVideoJob(handle.db, actor.sub, job.id);
    expect(fresh.renderStatus).toBe("none");
    expect(fresh.renderReport).toBeNull();
    expect(fresh.renderDurationSec).toBeNull();
  });

  it("异步启动后能轮询到 ready", async () => {
    const job = await reviewedJob();
    const started = await startVideoRender(handle.db, actor, job.id, {
      rootDir: root,
      pipeline: fakePipeline(root),
    });
    expect(["rendering", "ready"]).toContain(started.renderStatus);

    let current = started;
    for (let attempt = 0; attempt < 50 && current.renderStatus === "rendering"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      current = getVideoJob(handle.db, actor.sub, job.id);
    }
    expect(current.renderStatus).toBe("ready");
    expect(current.finalVideoPath).toContain("final.mp4");
  });

  it("ffmpeg 不存在时直接报错，不留下合成中状态", async () => {
    const job = await reviewedJob();
    await expect(
      startVideoRender(handle.db, actor, job.id, {
        rootDir: root,
        paths: { ffmpeg: "__definitely_missing_ffmpeg__" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(getVideoJob(handle.db, actor.sub, job.id).renderStatus).toBe("none");
  });

  it("手工换掉成片后清空旧合成报告，避免展示过期时长", async () => {
    const job = await reviewedJob();
    await executeVideoRender(handle.db, actor, job.id, {
      rootDir: root,
      pipeline: fakePipeline(root),
    });
    expect(getVideoJob(handle.db, actor.sub, job.id).renderStatus).toBe("ready");

    const manual = path.join(root, "manual.mp4");
    writeFileSync(manual, Buffer.alloc(1024, 2));
    const replaced = setVideoFinalFile(handle.db, actor, job.id, manual);
    expect(replaced.finalVideoPath).toBe(manual);
    expect(replaced.renderStatus).toBe("none");
    expect(replaced.renderDurationSec).toBeNull();
    expect(replaced.renderWidth).toBeNull();
    expect(replaced.renderReport).toBeNull();
    expect(replaced.renderFinishedAt).toBeNull();
  });

  it("正在合成时不允许替换成片或重生成", async () => {
    const job = await reviewedJob();
    handle.db
      .update(videoJobs)
      .set({ renderStatus: "rendering", renderStartedAt: new Date().toISOString() })
      .where(eqJob(job.id))
      .run();

    expect(() =>
      setVideoFinalFile(handle.db, actor, job.id, "data/uploads/videos/manual.mp4"),
    ).toThrow(DomainError);
    await expect(
      regenerateVideoJob(handle.db, actor, job.id, {
        now: new Date(),
        chat: async () => modelOutput,
        model: "injected",
      }),
    ).rejects.toBeInstanceOf(DomainError);
    expect(getVideoJob(handle.db, actor.sub, job.id).finalVideoPath).toBeNull();
  });
});

function eqJob(id: string) {
  return eq(videoJobs.id, id);
}
