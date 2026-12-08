import { describe, expect, it } from "vitest";

import {
  buildVideoGenerationPrompt,
  generateVideoContent,
  normalizeVideoGeneration,
  splitSubtitleChunks,
  VideoGenerationFailureError,
  type VideoSourceContent,
} from "../../src/modules/video/logic/generation";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const source: VideoSourceContent = {
  kind: "pack",
  id: "pack-1",
  title: "把零散笔记整理成可复用资料",
  topicText: "怎么整理笔记",
  bodyMarkdown: "先按问题归档，再给每条笔记补一句结论，最后每月合并重复内容。",
};

const validModelOutput = {
  titleCandidates: ["笔记找不到，不是记性问题", "先按问题归档", "三步找回旧笔记"],
  hook3s: "记了很多笔记，真要用时一条都找不到。",
  script: [
    { section: "钩子", line: "记了很多笔记，真要用时一条都找不到。", durationSec: 4 },
    { section: "方法", line: "先按问题归档，再给每条补一句结论。", durationSec: 5 },
    { section: "收束", line: "今天先整理最近一个月用过的那批。", durationSec: 5 },
  ],
  subtitles: ["记了很多笔记", "真要用时一条都找不到", "先按问题归档", "再给每条补一句结论"],
  storyboard: [
    { durationSec: 4, visual: "人对着镜头说话", material: "出镜" },
    { durationSec: 5, visual: "笔记列表特写", material: "笔记截图" },
    { durationSec: 5, visual: "整理后的文件夹", material: "录屏" },
  ],
  materials: [
    { kind: "video", label: "出镜口播", note: "手机横拍" },
    { kind: "image", label: "笔记截图", note: "待补" },
  ],
  coverText: "笔记找不到，不是记性问题",
  hashtags: ["笔记整理", "知识管理"],
  estimatedDurationSec: 14,
};

describe("视频生成", () => {
  const options = {
    source,
    platform: "douyin" as const,
    model: "test-model",
    structureTemplateIds: ["tpl-1"],
    generatedAt: "2026-12-08T00:00:00.000Z",
  };

  it("把模型 JSON 收敛成脚本、时间码、字幕、分镜与素材占位", () => {
    const result = normalizeVideoGeneration(validModelOutput, options);

    expect(result.status).toBe("ok");
    expect(result.script.titleCandidates).toHaveLength(3);
    expect(result.script.hook3s).toContain("找不到");
    expect(result.script.segments.map((item) => item.start)).toEqual(["00:00", "00:04", "00:09"]);
    expect(result.script.segments.at(-1)?.end).toBe("00:14");
    expect(result.script.subtitles.at(-1)?.endSec).toBe(14);
    expect(result.storyboard.shots).toHaveLength(3);
    expect(result.storyboard.materials[0]).toMatchObject({
      kind: "video",
      label: "出镜口播",
      placeholder: true,
    });
    expect(result.storyboard.materials[0]?.path).toMatch(/^materials\/01-video\.mp4$/);
    expect(result.checks.length).toBeGreaterThan(0);
  });

  it("标题候选不足 3 个时整次失败，不补写标题", () => {
    expect(() =>
      normalizeVideoGeneration(
        { ...validModelOutput, titleCandidates: ["只有一个"] },
        options,
      ),
    ).toThrow(VideoGenerationFailureError);
  });

  it("没有分镜时整次失败，不编分镜", () => {
    expect(() =>
      normalizeVideoGeneration({ ...validModelOutput, storyboard: [] }, options),
    ).toThrow("没有给可用的分镜");
  });

  it("模型没给字幕时按口播逐行拆，时间码仍与总时长一致", () => {
    const result = normalizeVideoGeneration(
      { ...validModelOutput, subtitles: [] },
      options,
    );
    expect(result.script.subtitles.length).toBeGreaterThan(0);
    expect(result.script.subtitles.at(-1)?.endSec).toBe(14);
    expect(result.warnings.join("")).toContain("按口播逐行拆分");
  });

  it("字幕断行不改变原文，只按长度与标点切", () => {
    expect(splitSubtitleChunks("先按问题归档。再补一句结论。")).toEqual([
      "先按问题归档。",
      "再补一句结论。",
    ]);
  });

  it("提示词带上平台、来源标题与素材正文", () => {
    const prompt = buildVideoGenerationPrompt(source, "bilibili", "结构要求");
    expect(prompt.user).toContain("B站");
    expect(prompt.user).toContain(source.title);
    expect(prompt.user).toContain("先按问题归档");
    expect(prompt.user).toContain("结构要求");
  });

  it("未绑定模型时返回失败原因，不抛错、不生成内容", async () => {
    const handle: DatabaseHandle = openDatabase({ file: ":memory:" });
    try {
      const result = await generateVideoContent(handle.db, "owner-1", source, "douyin", {
        env: {},
        envPath: "/nonexistent/llm.env",
      });
      expect(result.status).toBe("failed");
      if (result.status === "failed") {
        expect(result.reason).toContain("大模型");
      }
    } finally {
      handle.close();
    }
  });

  it("注入模型后返回完整脚本，失败模型输出只留原因", async () => {
    const handle: DatabaseHandle = openDatabase({ file: ":memory:" });
    try {
      const ok = await generateVideoContent(handle.db, "owner-1", source, "douyin", {
        chat: async () => JSON.stringify(validModelOutput),
        model: "injected",
      });
      expect(ok.status).toBe("ok");

      const failed = await generateVideoContent(handle.db, "owner-1", source, "douyin", {
        chat: async () => "这不是 JSON",
        model: "injected",
      });
      expect(failed.status).toBe("failed");
    } finally {
      handle.close();
    }
  });
});
