import { describe, expect, it } from "vitest";

import {
  bestMatchIndex,
  describeStepFailure,
  evaluatePublishSignals,
  isPublishUnknownNote,
  normalizeLabel,
  PUBLISH_UNKNOWN_PREFIX,
  textMatchScore,
} from "../../src/modules/media/logic/publish-agent";

/**
 * 「找元素」层的纯逻辑（ADR-123）。
 *
 * 浏览器脚本把同一批函数序列化进页面，所以这里测的就是线上真正跑的阈值与
 * 成功信号判定，不另写一份测试专用实现。
 */
describe("发布找元素层：文案匹配", () => {
  it("归一化去掉空白、标点与大小写", () => {
    expect(normalizeLabel(" 上传 图文！ ")).toBe("上传图文");
    expect(normalizeLabel("Publish Note")).toBe("publishnote");
    expect(normalizeLabel("「发布」")).toBe("发布");
    expect(normalizeLabel(null)).toBe("");
  });

  it("完全相等最高，包含次之，不同文字低分", () => {
    expect(textMatchScore("上传图文", "上传图文")).toBe(1);
    expect(textMatchScore("上传图文（推荐）", "上传图文")).toBeGreaterThanOrEqual(0.9);
    expect(textMatchScore("上传视频", "上传图文")).toBeLessThan(0.6);
    expect(textMatchScore("发布笔记", "发布")).toBeGreaterThanOrEqual(0.7);
    expect(textMatchScore("设置", "上传图文")).toBeLessThan(0.35);
  });

  it("页面改版出现多个同名 tab 时仍按文案选中上传图文", () => {
    const labels = ["上传视频", "上传视频", "上传图文", "上传图文", "写长文"];
    const hit = bestMatchIndex(labels, ["上传图文"], 0.6);
    expect(hit).not.toBeNull();
    expect(labels[hit!.index]).toBe("上传图文");
    expect(hit!.score).toBe(1);
  });

  it("threshold 以下不硬猜", () => {
    expect(bestMatchIndex(["设置", "帮助"], ["上传图文"], 0.6)).toBeNull();
  });
});

describe("发布找元素层：成功信号判定", () => {
  it("看到成功提示就算发布成功", () => {
    const state = evaluatePublishSignals({
      href: "https://creator.douyin.com/creator-micro/content/manage",
      text: "发布成功 作品已发布",
      title: "简历怎么改",
    });
    expect(state.toast).toBe(true);
    expect(state.verdict).toBe("published");
  });

  it("URL 到内容管理且列表出现同标题才算成功", () => {
    const state = evaluatePublishSignals({
      href: "https://creator.douyin.com/creator-micro/content/manage",
      text: "内容管理 作品 简历第一轮就被刷？先改这一段 2026-12-06",
      title: "简历第一轮就被刷？先改这一段",
      managePattern: "\\/content\\/manage",
    });
    expect(state.urlMoved).toBe(true);
    expect(state.listed).toBe(true);
    expect(state.verdict).toBe("published");
  });

  it("只跳到内容管理但列表还没加载时是 pending，不冒充成功", () => {
    const state = evaluatePublishSignals({
      href: "https://creator.douyin.com/creator-micro/content/manage",
      text: "内容管理 加载中",
      title: "简历怎么改",
      managePattern: "\\/content\\/manage",
    });
    expect(state.urlMoved).toBe(true);
    expect(state.listed).toBe(false);
    expect(state.verdict).toBe("pending");
  });

  it("没有成功文案也没有管理页时是 none", () => {
    const state = evaluatePublishSignals({
      href: "https://creator.xiaohongshu.com/publish/publish?source=official",
      text: "发布笔记",
      title: "简历怎么改",
    });
    expect(state.verdict).toBe("none");
  });

  it("失败文案优先于成功文案，避免把报错页记成成功", () => {
    const state = evaluatePublishSignals({
      href: "https://creator.douyin.com/creator-micro/content/upload",
      text: "发布失败 上传失败，请重试 发布成功（历史按钮文案）",
      title: "简历怎么改",
    });
    expect(state.failure).toBe(true);
    expect(state.verdict).toBe("failed");
  });

  it("同标题按归一化比较，不被空格与标点影响", () => {
    const state = evaluatePublishSignals({
      href: "https://creator.xiaohongshu.com/new/note-manager",
      text: "笔记管理 简历第一轮就被刷？ 先改这一段",
      title: "简历第一轮就被刷？先改这一段",
      managePattern: "\\/new\\/note-manager",
    });
    expect(state.listed).toBe(true);
    expect(state.verdict).toBe("published");
  });
});

describe("结果未知标记与失败说明", () => {
  it("只认固定的「结果未知」前缀", () => {
    expect(isPublishUnknownNote(`${PUBLISH_UNKNOWN_PREFIX}：已提交`)).toBe(true);
    expect(isPublishUnknownNote("  " + PUBLISH_UNKNOWN_PREFIX)).toBe(true);
    expect(isPublishUnknownNote("发布失败")).toBe(false);
    expect(isPublishUnknownNote(null)).toBe(false);
  });

  it("失败说明包含步骤、试过的策略与快照路径", () => {
    const text = describeStepFailure(
      "抖音查找图片上传入口",
      [
        { round: 1, strategy: "text", ok: false, reason: "没有匹配元素" },
        { round: 2, strategy: "css:input[type=file]", ok: true, reason: null },
      ],
      "data/ops/media-publish-errors/job-上传图文-1.png",
    );
    expect(text).toContain("抖音查找图片上传入口失败");
    expect(text).toContain("第1轮:text/没有匹配元素");
    expect(text).toContain("第2轮:css:input[type=file]/已操作");
    expect(text).toContain("页面快照");
  });
});
