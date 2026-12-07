import { describe, expect, it } from "vitest";

import {
  spaceOwnershipAction,
  spaceOwnershipSource,
} from "../../src/modules/media/logic/space-ownership";

/**
 * media-publish Space 的占用分支（ADR-085）。
 *
 * ego lite 在 `task.finish()` 后把 ownership 交还 `user`（空闲）；下一次自动
 * 运行必须 claimTaskSpace 接管，不能当成「主人正在用」跳过。
 */

describe("发布空间 ownership 判定", () => {
  it("没有 Space 时新建", () => {
    expect(spaceOwnershipAction(null)).toBe("create");
    expect(spaceOwnershipAction(undefined)).toBe("create");
  });

  it("agent 直接用，agentDelegatedToUser 接管", () => {
    expect(spaceOwnershipAction({ ownership: "agent" })).toBe("task");
    expect(spaceOwnershipAction({ ownership: "agentDelegatedToUser" })).toBe(
      "takeover",
    );
  });

  it("user 是空闲，不是占用：走 claimTaskSpace", () => {
    expect(spaceOwnershipAction({ ownership: "user" })).toBe("claim");
  });

  it("unknown / 缺失 ownership 只跳过，不猜", () => {
    expect(spaceOwnershipAction({ ownership: "someoneElse" })).toBe("skip");
    expect(spaceOwnershipAction({ ownership: null })).toBe("skip");
    expect(spaceOwnershipAction({})).toBe("skip");
  });

  it("生成的脚本包含 claim 分支并保留未知值的实际内容", () => {
    const source = spaceOwnershipSource({
      space: "media-publish",
      emit: "emit",
      actionLabel: "读作品数据",
      skipKind: "skipped",
    });

    expect(source).toContain('await claimTaskSpace(entry.id)');
    expect(source).toContain('await takeOverTaskSpace(entry.id)');
    expect(source).toContain('await taskSpace(entry.id)');
    expect(source).toContain("String(entry.ownership)");
    expect(source).toContain("skipped: true");
    expect(source.indexOf('=== "agent"')).toBeLessThan(
      source.indexOf('=== "agentDelegatedToUser"'),
    );
    expect(source.indexOf('=== "agentDelegatedToUser"')).toBeLessThan(
      source.indexOf('=== "user"'),
    );
    // 默认声明 task，供没有外层变量的发布脚本使用。
    expect(source).toContain("let task;");
  });

  it("外层已有 let task 时不重复声明，避免遮蔽 catch / finish 用的变量", () => {
    const source = spaceOwnershipSource({
      space: "media-publish",
      emit: "emit",
      actionLabel: "发抖音",
      skipKind: "manual",
      declareTask: false,
    });
    expect(source).not.toContain("let task;");
    expect(source).toContain("manual: true");
  });
});
