import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * 桥接生成的浏览器脚本由 ego lite 用 `await import(fileUrl)` 当 ES module 加载。
 * module 顶层不允许 `return`，`task.finish({ keep })` 也只收数组 / "all"。
 * 这里把真实生成的脚本文本落地，逐个过 `node --check`，防止只有某个平台
 * 从未真跑过就把语法错误留到真实发布时才暴露（抖音图文就踩过这一条）。
 */
const ROOT = process.cwd();

function generateScripts(): Record<string, string> {
  const result = spawnSync(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", "scripts/media-bridge.mts", "--dump-scripts"],
    { cwd: ROOT, encoding: "utf8", timeout: 120_000 },
  );
  if (result.status !== 0) {
    throw new Error(
      `生成脚本失败（exit ${result.status}）：${result.stderr || result.stdout}`.slice(0, 600),
    );
  }
  const parsed = JSON.parse(result.stdout.trim()) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("--dump-scripts 没有返回对象");
  }
  return parsed as Record<string, string>;
}

describe("media-bridge 生成脚本语法", () => {
  it("十三类脚本都是合法 ES module，且 finish 的 keep 值合法", () => {
    const scripts = generateScripts();
    const names = [
      "xiaohongshu",
      "douyin",
      "wechat_mp_page",
      "xhs_comments",
      "metrics",
      "metrics_douyin",
      "model_cost_usage",
      "radar",
      "structure_wechat",
      "structure_xhs",
      "video_douyin",
      "video_wechat",
      "login_status",
    ];
    expect(Object.keys(scripts).sort()).toEqual([...names].sort());

    const dir = mkdtempSync(join(tmpdir(), "media-bridge-scripts-"));
    try {
      for (const name of names) {
        const code = scripts[name];
        expect(code, `${name} 没有生成内容`).toBeTruthy();
        expect(code, `${name} 仍含非法 keep: true`).not.toMatch(/keep:\s*true/);
        expect(code, `${name} 顶层仍有 return finish`).not.toMatch(/^\s*return finish\(/m);
        // 生成脚本由 ego lite 单独进程加载，拿不到桥接进程里的绝对路径工具。
        expect(code, `${name} 调用了宿主侧 absolute()`).not.toMatch(/\babsolute\(/);
        if (name.startsWith("video_")) {
          // 草稿脚本只能点暂存 / 存草稿，绝不能出现点「发布」的分支。
          expect(code, `${name} 出现点击发布`).not.toMatch(/=== "发布"|=== "发表"/);
        }
        if (name === "xiaohongshu" || name === "douyin") {
          // 草稿模式固定提示：填好、停在发布按钮前、回来登记。
          // 前缀会带本次补了哪些字段（ADR-135），只锁后半句。
          expect(code, `${name} 缺少草稿提示`).toContain(
            "停在发布按钮前，请你在页面里点发布；发完回来点「登记已发布」填链接。",
          );
        }

        const file = join(dir, `${name}.mjs`);
        writeFileSync(file, code, "utf8");
        const check = spawnSync(process.execPath, ["--check", file], {
          encoding: "utf8",
          timeout: 30_000,
        });
        expect(
          check.status,
          `${name} 语法校验失败：${(check.stderr || check.stdout).slice(0, 400)}`,
        ).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("media-bridge 页面登记", () => {
  it("小红书 / 抖音发布都同时解析 stdout 与 stderr", () => {
    // 发布记录实际只在 ego 的 stderr 里；只传 stdout 会让 copyId / mode 落不了盘。
    const source = readFileSync(join(ROOT, "scripts/media-bridge.mts"), "utf8");
    expect(source.match(/parseEgoPages\(result\.stdout, result\.stderr\)/g)).toHaveLength(2);
  });
});
