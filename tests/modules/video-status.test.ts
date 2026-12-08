import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ValidationError } from "../../src/domain/errors";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { insertGeneratedPack } from "../../src/modules/studio/logic/pack-service";
import {
  createVideoJob,
  exportVideoMaterials,
  getVideoJob,
  listVideoJobs,
  markVideoJobReviewed,
  regenerateVideoJob,
} from "../../src/modules/video";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-video",
  userId: "u-video",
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

describe("视频工位状态流转", () => {
  let handle: DatabaseHandle;
  let packId: string;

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
  });

  afterAll(() => {
    handle.close();
  });

  it("从知识包新建后是草稿，脚本与分镜都落库", async () => {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "douyin" },
      { chat: async () => modelOutput, model: "injected" },
    );

    expect(job.status).toBe("qa_passed");
    expect(job.script?.titleCandidates).toHaveLength(3);
    expect(job.storyboard?.shots).toHaveLength(2);
    expect(job.qa.status).toBe("ok");
    expect(job.qa.review.status).toBe("passed");
    expect(job.durationSec).toBe(9);
    expect(listVideoJobs(handle.db, actor.sub)).toHaveLength(1);
    expect(listVideoJobs(handle.db, "someone-else")).toHaveLength(0);
    expect(() => getVideoJob(handle.db, "someone-else", job.id)).toThrow();
  });

  it("草稿质检通过后可以标记已审；已审才能导出；导出后不能原地重生成", async () => {
    const draft = listVideoJobs(handle.db, actor.sub)[0]!;
    expect(draft.status).toBe("qa_passed");
    const reviewed = markVideoJobReviewed(handle.db, actor, draft.id);
    expect(reviewed.status).toBe("reviewed");

    const root = mkdtempSync(path.join(tmpdir(), "video-status-"));
    const exported = exportVideoMaterials(handle.db, actor, draft.id, { rootDir: root });
    expect(exported.status).toBe("exported");
    expect(getVideoJob(handle.db, actor.sub, draft.id).status).toBe("exported");

    await expect(
      regenerateVideoJob(handle.db, actor, draft.id, {
        chat: async () => modelOutput,
        model: "injected",
      }),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });

  it("未审核的需求主题不能生成", async () => {
    const pending = createManualDemandTopic(handle.db, actor, { topicText: "还没审的题目" });
    await expect(
      createVideoJob(
        handle.db,
        actor,
        { sourceKind: "demand", sourceId: pending.id, platform: "xiaohongshu" },
        { chat: async () => modelOutput, model: "injected" },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("已审后重生成会退回草稿；模型失败时保留上一版脚本", async () => {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "bilibili" },
      { chat: async () => modelOutput, model: "injected" },
    );
    markVideoJobReviewed(handle.db, actor, job.id);

    const regenerated = await regenerateVideoJob(handle.db, actor, job.id, {
      chat: async () => modelOutput,
      model: "injected",
    });
    expect(regenerated.status).toBe("qa_passed");

    markVideoJobReviewed(handle.db, actor, job.id);
    const failed = await regenerateVideoJob(handle.db, actor, job.id, {
      chat: async () => "不是 JSON",
      model: "injected",
    });
    expect(failed.status).toBe("draft");
    expect(failed.qa.status).toBe("failed");
    expect(failed.qa.reason).toBeTruthy();
    expect(failed.script?.segments.length).toBeGreaterThan(0);
  });

  it("生成失败也保留一行，原因可读，之后可重生成", async () => {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "wechat_channels" },
      { chat: async () => "{}", model: "injected" },
    );
    expect(job.status).toBe("draft");
    expect(job.script).toBeNull();
    expect(job.qa.status).toBe("failed");
    expect(job.qa.reason).toContain("标题候选");

    expect(() => markVideoJobReviewed(handle.db, actor, job.id)).toThrow(
      "还没有可审的脚本",
    );
  });
});
