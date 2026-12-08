import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { insertGeneratedPack } from "../../src/modules/studio/logic/pack-service";
import {
  createVideoJob,
  exportVideoMaterials,
  markVideoJobReviewed,
  VIDEO_EXPORT_FILES,
} from "../../src/modules/video";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-export",
  userId: "u-export",
  permissions: ["settings:write", "system:read"],
};

const modelOutput = JSON.stringify({
  titleCandidates: ["标题一", "标题二", "标题三"],
  hook3s: "先看结论。",
  script: [
    { section: "钩子", line: "先看结论，再讲怎么做。", durationSec: 4 },
    { section: "方法", line: "第一步按问题归档。", durationSec: 6 },
  ],
  subtitles: [
    { text: "先看结论", durationSec: 2 },
    { text: "再讲怎么做", durationSec: 3 },
    { text: "第一步按问题归档", durationSec: 5 },
  ],
  storyboard: [
    { durationSec: 4, visual: "出镜说话", material: "出镜" },
    { durationSec: 6, visual: "文件夹画面", material: "录屏" },
  ],
  materials: [
    { kind: "video", label: "出镜", note: "横拍" },
    { kind: "tts", label: "配音", note: "待补" },
  ],
  coverText: "先看结论",
  hashtags: ["方法", "笔记"],
  estimatedDurationSec: 10,
});

describe("视频素材包导出", () => {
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

  async function reviewedJob() {
    const job = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "xiaohongshu" },
      { chat: async () => modelOutput, model: "injected" },
    );
    return markVideoJobReviewed(handle.db, actor, job.id);
  }

  it("导出五个文件，内容与脚本、时间码、分镜、素材占位一致", async () => {
    const job = await reviewedJob();
    const root = mkdtempSync(path.join(tmpdir(), "video-export-"));
    const result = exportVideoMaterials(handle.db, actor, job.id, { rootDir: root });

    const dir = path.join(root, "data", "exports", `video-${job.id}`);
    expect(result.exportPath).toBe(`data/exports/video-${job.id}`);
    expect(existsSync(dir)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual([...VIDEO_EXPORT_FILES].sort());

    const script = readFileSync(path.join(dir, "script.md"), "utf8");
    expect(script).toContain("把零散笔记整理成可复用资料");
    expect(script).toContain("标题一");
    expect(script).toContain("00:00–00:04");
    expect(script).toContain("#方法");

    const srt = readFileSync(path.join(dir, "subtitles.srt"), "utf8");
    expect(srt).toContain("1\n00:00:00,000 --> 00:00:02,000\n先看结论");
    expect(srt.trim().split(/\n\n/)).toHaveLength(3);

    const storyboard = readFileSync(path.join(dir, "storyboard.md"), "utf8");
    expect(storyboard).toContain("| 镜号 | 时长 | 画面 | 素材 |");
    expect(storyboard).toContain("| 1 | 4s | 出镜说话 | 出镜 |");

    const materials = JSON.parse(
      readFileSync(path.join(dir, "materials.json"), "utf8"),
    ) as { items: { kind: string; placeholder: boolean; path: string }[] };
    expect(materials.items).toHaveLength(2);
    expect(materials.items[0]).toMatchObject({
      kind: "video",
      placeholder: true,
      path: "materials/01-video.mp4",
    });
    expect(materials.items[1]).toMatchObject({
      kind: "tts",
      placeholder: true,
      path: "materials/02-tts.mp3",
    });

    const steps = readFileSync(path.join(dir, "import-steps.md"), "utf8");
    expect(steps).toContain("打开剪映 → 开始创作");
    expect(steps).toContain("智能字幕");
    expect(steps).toContain("subtitles.srt");
    expect(steps).toContain("草稿文件是加密的");
  });

  it("重复导出只覆盖同名文件，不追加也不删其他文件", async () => {
    const job = await reviewedJob();
    const root = mkdtempSync(path.join(tmpdir(), "video-reexport-"));
    exportVideoMaterials(handle.db, actor, job.id, { rootDir: root });
    const again = exportVideoMaterials(handle.db, actor, job.id, { rootDir: root });

    expect(again.reexported).toBe(true);
    const dir = path.join(root, "data", "exports", `video-${job.id}`);
    expect(readdirSync(dir).sort()).toEqual([...VIDEO_EXPORT_FILES].sort());
  });

  it("未标记已审的草稿不能导出", async () => {
    const draft = await createVideoJob(
      handle.db,
      actor,
      { sourceKind: "pack", sourceId: packId, platform: "douyin" },
      { chat: async () => modelOutput, model: "injected" },
    );
    expect(() =>
      exportVideoMaterials(handle.db, actor, draft.id, {
        rootDir: mkdtempSync(path.join(tmpdir(), "video-draft-")),
      }),
    ).toThrow("只有已审的视频才能导出素材包");
  });
});
