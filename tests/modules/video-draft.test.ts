import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { insertGeneratedPack } from "../../src/modules/studio/logic/pack-service";
import {
  createVideoJob,
  getVideoJob,
  markVideoJobReviewed,
  runVideoQa,
  setVideoFinalFile,
  uploadVideoDraft,
  type VideoDraftBridge,
  type VideoDraftRequest,
  type VideoDraftResult,
} from "../../src/modules/video";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-draft",
  userId: "u-draft",
  permissions: ["settings:write", "system:read"],
};

const modelOutput = JSON.stringify({
  titleCandidates: ["标题一", "标题二", "标题三"],
  hook3s: "先看结论，再讲怎么做。",
  script: [
    { section: "钩子", line: "先看结论，再讲怎么做。", durationSec: 4 },
    { section: "方法", line: "第一步按问题归档。", durationSec: 5 },
  ],
  subtitles: [
    { text: "先看结论", durationSec: 2 },
    { text: "再讲怎么做", durationSec: 2 },
    { text: "第一步按问题归档", durationSec: 5 },
  ],
  storyboard: [
    { durationSec: 4, visual: "出镜说话", material: "出镜" },
    { durationSec: 5, visual: "文件夹画面", material: "录入" },
  ],
  materials: [
    { kind: "video", label: "出镜", note: "横拍" },
    { kind: "video", label: "录入", note: "待补" },
  ],
  coverText: "先看结论",
  hashtags: ["方法"],
  estimatedDurationSec: 9,
});

/** 口播明显超过 5 字/秒，用来造一个 qa_failed 的稿子。 */
const fastModelOutput = JSON.stringify({
  ...JSON.parse(modelOutput),
  script: [
    { section: "钩子", line: "这是一段明显超过每秒五个字的超快口播内容", durationSec: 1 },
    { section: "方法", line: "第二步继续讲。", durationSec: 2 },
  ],
  subtitles: [
    { text: "这是一段明显超过每秒五个字的超快口播内容", durationSec: 1 },
    { text: "第二步继续讲", durationSec: 2 },
  ],
});

class FakeBridge implements VideoDraftBridge {
  readonly requests: VideoDraftRequest[] = [];
  constructor(private readonly result: VideoDraftResult) {}
  async upload(job: VideoDraftRequest): Promise<VideoDraftResult> {
    this.requests.push(job);
    return this.result;
  }
}

describe("视频草稿箱上传", () => {
  let handle: DatabaseHandle;
  let packId: string;
  let videoDir: string;
  let videoPath: string;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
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
      generatedAt: "2026-12-08T00:00:00.000Z",
    }).id;
    videoDir = mkdtempSync(path.join(tmpdir(), "video-draft-"));
    videoPath = path.join(videoDir, "成片.mp4");
    writeFileSync(videoPath, Buffer.from("fake mp4 bytes for tests"));
  });

  afterAll(() => {
    handle.close();
  });

  async function reviewedJob(platform: "douyin" | "wechat_channels" = "douyin") {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform },
      { chat: async () => modelOutput, model: "injected" },
    );
    expect(job.status).toBe("qa_passed");
    return markVideoJobReviewed(handle.db, actor, job.id);
  }

  it("没有标记已审不能传草稿箱", async () => {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "douyin" },
      { chat: async () => modelOutput, model: "injected" },
    );
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    await expect(
      uploadVideoDraft(handle.db, actor, job.id, { bridge: new FakeBridge({ ok: true }) }),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });

  it("没有登记成片不能传", async () => {
    const job = await reviewedJob();
    await expect(
      uploadVideoDraft(handle.db, actor, job.id, { bridge: new FakeBridge({ ok: true }) }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("桥接保存草稿后记 uploaded、时间和备注", async () => {
    const job = await reviewedJob();
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    const bridge = new FakeBridge({
      ok: true,
      manual: true,
      draftSaved: true,
      message: "已存草稿，没有点发布",
    });
    const result = await uploadVideoDraft(handle.db, actor, job.id, {
      bridge,
      now: new Date("2026-12-08T10:00:00.000Z"),
    });
    expect(result.draftStatus).toBe("uploaded");
    expect(result.job.draftStatus).toBe("uploaded");
    expect(result.job.draftUploadedAt).toBe("2026-12-08T10:00:00.000Z");
    expect(result.job.draftNote).toContain("没有点发布");
    expect(bridge.requests[0]).toMatchObject({
      platform: "douyin",
      title: "标题一",
      tags: ["方法"],
    });
    // 绝对路径交给桥接，避免 ego 按自己的 cwd 解析。
    expect(bridge.requests[0]?.videoPath).toBe(videoPath);
  });

  it("桥接只填写、没存草稿时记 manual", async () => {
    const job = await reviewedJob();
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    const result = await uploadVideoDraft(handle.db, actor, job.id, {
      bridge: new FakeBridge({ ok: true, manual: true, draftSaved: false, message: "停在发布前" }),
    });
    expect(result.draftStatus).toBe("manual");
    expect(result.job.draftUploadedAt).toBeTruthy();
  });

  it("未登录 / 跳过记 skipped，不记上传时间", async () => {
    const job = await reviewedJob("wechat_channels");
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    const result = await uploadVideoDraft(handle.db, actor, job.id, {
      bridge: new FakeBridge({ ok: false, skipped: true, message: "视频号没有登录" }),
    });
    expect(result.draftStatus).toBe("skipped");
    expect(result.job.draftUploadedAt).toBeNull();
  });

  it("桥接抛错记 failed 并保留原因", async () => {
    const job = await reviewedJob();
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    const bridge: VideoDraftBridge = {
      async upload() {
        throw new Error("连不上 9400");
      },
    };
    const result = await uploadVideoDraft(handle.db, actor, job.id, { bridge });
    expect(result.draftStatus).toBe("failed");
    expect(result.job.draftNote).toContain("连不上 9400");
  });

  it("没有配置桥接时 skipped", async () => {
    const job = await reviewedJob();
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    const result = await uploadVideoDraft(handle.db, actor, job.id, { bridge: null });
    expect(result.draftStatus).toBe("skipped");
    expect(result.job.draftNote).toContain("media:bridge");
  });

  it("换一条成片会清空上一次草稿箱结果", async () => {
    const job = await reviewedJob();
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    await uploadVideoDraft(handle.db, actor, job.id, {
      bridge: new FakeBridge({ ok: true, manual: true, draftSaved: true }),
    });
    const next = setVideoFinalFile(handle.db, actor, job.id, videoPath);
    expect(next.draftStatus).toBe("none");
    expect(next.draftNote).toBeNull();
    expect(next.draftUploadedAt).toBeNull();
  });

  it("小红书与 B站 这一期不传草稿箱", async () => {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "xiaohongshu" },
      { chat: async () => modelOutput, model: "injected" },
    );
    markVideoJobReviewed(handle.db, actor, job.id);
    setVideoFinalFile(handle.db, actor, job.id, videoPath);
    await expect(
      uploadVideoDraft(handle.db, actor, job.id, { bridge: new FakeBridge({ ok: true }) }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("质检失败必须填理由才能覆盖；理由写进 qa_json", async () => {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "douyin" },
      { chat: async () => fastModelOutput, model: "injected" },
    );
    expect(job.status).toBe("qa_failed");
    expect(job.qa.review.status).toBe("failed");

    expect(() => markVideoJobReviewed(handle.db, actor, job.id)).toThrow(
      "必须填写覆盖理由",
    );

    const reviewed = markVideoJobReviewed(handle.db, actor, job.id, {
      overrideReason: "口播会加速配音，人工确认过",
      now: new Date("2026-12-08T11:00:00.000Z"),
    });
    expect(reviewed.status).toBe("reviewed");
    expect(reviewed.qa.review.override).toMatchObject({
      reason: "口播会加速配音，人工确认过",
      at: "2026-12-08T11:00:00.000Z",
    });
  });

  it("已审视频不再重跑质检；草稿可以重跑", async () => {
    const job = await reviewedJob();
    expect(() => runVideoQa(handle.db, actor, job.id)).toThrow("已审的视频不再质检");

    const draft = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "douyin" },
      { chat: async () => fastModelOutput, model: "injected" },
    );
    const rerun = runVideoQa(handle.db, actor, draft.id);
    expect(rerun.status).toBe("qa_failed");
    expect(getVideoJob(handle.db, actor.sub, draft.id).qa.review.checks.length).toBeGreaterThan(0);
  });
});
