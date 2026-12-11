import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildEgoPageRegistryPayload,
  parseEgoPages,
  writeEgoPageRegistry,
} from "../../src/modules/media/logic/ego-pages";

/**
 * ego 页面登记（ADR-123 / ADR-131）。
 *
 * 2026-12-11 真机验证发现：ego lite 把脚本里的 console.log 全部写到 stderr，
 * stdout 为空；桥接只解析 stdout，导致 media-pages.json 里从来没有发布页记录，
 * 草稿记录上的 copyId / mode 也落不下来。这里锁住「只读 stdout 会漏、合并 stderr 才对」。
 */
describe("ego 页面登记", () => {
  it("MEDIA_PAGES 只在 stderr 时也能解析出来", () => {
    const stdout = 'MEDIA_RESULT:{"ok":true,"manual":true}\n';
    const stderr =
      'MEDIA_PAGES:[{"platform":"xiaohongshu","url":"https://creator.example/note","page":"p1","reused":true}]\n' +
      'MEDIA_RESULT:{"ok":true,"manual":true}\n';

    // 旧行为：只看 stdout 会得到空数组，发布页记录永远不落盘。
    expect(parseEgoPages(stdout)).toEqual([]);
    expect(parseEgoPages(stdout, stderr)).toEqual([
      {
        platform: "xiaohongshu",
        url: "https://creator.example/note",
        page: "p1",
        reused: true,
      },
    ]);
  });

  it.each([
    ["publish:xiaohongshu", "xiaohongshu"],
    ["publish:douyin", "douyin"],
  ])("%s 的落盘记录带 copyId 与 mode=draft", (source, platform) => {
    const dir = mkdtempSync(join(tmpdir(), "ego-pages-"));
    try {
      const file = join(dir, "media-pages.json");
      const pages = parseEgoPages(
        "",
        `MEDIA_PAGES:[{"platform":"${platform}","page":"p1","reused":true}]\n`,
      );

      writeEgoPageRegistry(
        file,
        pages,
        source,
        { copyId: "copy-1", mode: "draft" },
        new Date("2026-12-11T12:00:00.000Z"),
      );

      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
        updatedAt: "2026-12-11T12:00:00.000Z",
        source,
        copyId: "copy-1",
        mode: "draft",
        pages: [{ platform, url: null, page: "p1", reused: true }],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("没有页面记录时不生成内容，避免覆盖上一次有效登记", () => {
    expect(buildEgoPageRegistryPayload([], "publish:xiaohongshu")).toBeNull();
  });
});
