import { describe, expect, it } from "vitest";

import {
  runVideoQaChecks,
  VIDEO_PLATFORM_LIMITS,
  type VideoScriptPayload,
  type VideoStoryboardPayload,
} from "../../src/modules/video";
import type { VideoPlatformId } from "../../src/lib/video";

function script(overrides: Partial<VideoScriptPayload> = {}): VideoScriptPayload {
  return {
    version: 1,
    sourceTitle: "测试来源",
    titleCandidates: ["先看结论", "三步整理旧笔记", "笔记找不到怎么办"],
    hook3s: "记了很多笔记，真要用时一条都找不到。",
    segments: [
      {
        index: 1,
        section: "钩子",
        line: "记了很多笔记。",
        startSec: 0,
        endSec: 2,
        start: "00:00",
        end: "00:02",
      },
      {
        index: 2,
        section: "方法",
        line: "先按问题归档。",
        startSec: 2,
        endSec: 6,
        start: "00:02",
        end: "00:06",
      },
    ],
    subtitles: [
      {
        index: 1,
        text: "记了很多笔记",
        startSec: 0,
        endSec: 2,
        start: "00:00",
        end: "00:02",
      },
      {
        index: 2,
        text: "先按问题归档",
        startSec: 2,
        endSec: 6,
        start: "00:02",
        end: "00:06",
      },
    ],
    coverText: "先看结论",
    hashtags: ["笔记整理", "知识管理"],
    estimatedDurationSec: 6,
    structureTemplateIds: [],
    model: "test-model",
    generatedAt: "2026-12-08T00:00:00.000Z",
    ...overrides,
  };
}

function storyboard(overrides: Partial<VideoStoryboardPayload> = {}): VideoStoryboardPayload {
  return {
    version: 1,
    shots: [
      { shot: 1, durationSec: 2, visual: "出镜说话", material: "出镜" },
      { shot: 2, durationSec: 4, visual: "笔记列表", material: "录屏" },
    ],
    materials: [
      {
        id: "m01",
        kind: "video",
        label: "出镜",
        path: "materials/01-video.mp4",
        placeholder: true,
        note: null,
      },
      {
        id: "m02",
        kind: "video",
        label: "录屏",
        path: "materials/02-video.mp4",
        placeholder: true,
        note: null,
      },
    ],
    ...overrides,
  };
}

function find(
  result: ReturnType<typeof runVideoQaChecks>,
  id: string,
) {
  const check = result.checks.find((item) => item.id === id);
  if (!check) throw new Error(`找不到检查项 ${id}`);
  return check;
}

describe("视频质检规则", () => {
  const platform: VideoPlatformId = "douyin";

  it("规则齐全且全部通过时是 passed", () => {
    const result = runVideoQaChecks(script(), storyboard(), platform);
    expect(result.status).toBe("passed");
    expect(result.checks.map((item) => item.id)).toEqual([
      "hook_3s",
      "speech_rate",
      "subtitle_length",
      "timecode",
      "duration",
      "materials",
      "sensitive_words",
      "title_hashtags",
    ]);
    expect(result.checks.every((item) => item.status !== "fail")).toBe(true);
  });

  it("没有 3 秒钩子时失败", () => {
    const result = runVideoQaChecks(script({ hook3s: "" }), storyboard(), platform);
    expect(result.status).toBe("failed");
    expect(find(result, "hook_3s").status).toBe("fail");
  });

  it("字速超过 5 字/秒时失败", () => {
    const fast = script();
    fast.segments[1] = {
      ...fast.segments[1]!,
      line: "这是一段明显超过每秒五个字的超快口播内容真的很快",
    };
    const result = runVideoQaChecks(fast, storyboard(), platform);
    expect(find(result, "speech_rate").status).toBe("fail");
    expect(result.status).toBe("failed");
  });

  it("单行字幕超过平台上限时失败", () => {
    const longSubtitle = script();
    longSubtitle.subtitles[0] = {
      ...longSubtitle.subtitles[0]!,
      text: "这一行字幕长得超过了二十个字的平台上限还需要再加几个字",
    };
    const result = runVideoQaChecks(longSubtitle, storyboard(), platform);
    expect(find(result, "subtitle_length").status).toBe("fail");
    expect(find(result, "subtitle_length").detail).toContain("20");
  });

  it("时间码有重叠或断档时失败", () => {
    const broken = script();
    broken.segments[1] = { ...broken.segments[1]!, startSec: 1 };
    const result = runVideoQaChecks(broken, storyboard(), platform);
    expect(find(result, "timecode").status).toBe("fail");
  });

  it("总时长超过平台上限时失败", () => {
    const long = script();
    long.segments = [
      {
        index: 1,
        section: "整段",
        line: "短。",
        startSec: 0,
        endSec: VIDEO_PLATFORM_LIMITS.douyin.maxDurationSec + 1,
        start: "00:00",
        end: "03:01",
      },
    ];
    long.subtitles = [
      {
        index: 1,
        text: "短",
        startSec: 0,
        endSec: VIDEO_PLATFORM_LIMITS.douyin.maxDurationSec + 1,
        start: "00:00",
        end: "03:01",
      },
    ];
    const result = runVideoQaChecks(long, storyboard(), platform);
    expect(find(result, "duration").status).toBe("fail");
  });

  it("素材清单为空或分镜没写素材时失败", () => {
    const empty = runVideoQaChecks(
      script(),
      storyboard({ materials: [] }),
      platform,
    );
    expect(find(empty, "materials").status).toBe("fail");

    const noMaterial = storyboard();
    noMaterial.shots[0] = { ...noMaterial.shots[0]!, material: "待补素材" };
    expect(find(runVideoQaChecks(script(), noMaterial, platform), "materials").status).toBe(
      "fail",
    );
  });

  it("命中本地敏感 / 违禁词时失败", () => {
    const risky = script({ hook3s: "全网最低价，稳赚不赔。" });
    const result = runVideoQaChecks(risky, storyboard(), platform);
    expect(find(result, "sensitive_words").status).toBe("fail");
    expect(find(result, "sensitive_words").detail).toContain("全网最低");
  });

  it("标题或话题超过平台长度时失败，不同平台上限不同", () => {
    const longTitle = "这是一个长度超过二十个字符的视频标题候选需要改短";
    const xhs = runVideoQaChecks(
      script({ titleCandidates: [longTitle] }),
      storyboard(),
      "xiaohongshu",
    );
    expect(find(xhs, "title_hashtags").status).toBe("fail");
    expect(find(xhs, "title_hashtags").detail).toContain(
      String(VIDEO_PLATFORM_LIMITS.xiaohongshu.maxTitleChars),
    );

    const douyin = runVideoQaChecks(
      script({ titleCandidates: [longTitle] }),
      storyboard(),
      "douyin",
    );
    expect(find(douyin, "title_hashtags").status).toBe("pass");
  });

  it("分镜素材和清单对不上只给 warn，不拖成 failed", () => {
    const mismatched = storyboard();
    mismatched.shots[1] = { ...mismatched.shots[1]!, material: "外部镜头" };
    const result = runVideoQaChecks(script(), mismatched, platform);
    expect(find(result, "materials").status).toBe("warn");
    expect(result.status).toBe("passed");
  });
});
