import * as fsModule from "node:fs";
import * as pathModule from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  canonicalTabUrl,
  classifyTabUrl,
  egoTabsSource,
  planTabHygiene,
  PUBLISH_TAB_PATTERNS,
  READONLY_TAB_PATTERNS,
  type EgoTabEntry,
} from "../../src/modules/media/logic/ego-tabs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-11T12:00:00.000Z").getTime();

function tab(overrides: Record<string, unknown> = {}) {
  return {
    targetId: "t1",
    label: null,
    url: "https://platform.deepseek.com/usage",
    active: false,
    openedBy: "agent",
    ...overrides,
  };
}

function plan(tabs: ReturnType<typeof tab>[], registry: Record<string, EgoTabEntry> = {}) {
  return planTabHygiene(
    tabs,
    registry,
    NOW,
    3,
    DAY,
    [...PUBLISH_TAB_PATTERNS],
    [...READONLY_TAB_PATTERNS],
  );
}

describe("canonicalTabUrl", () => {
  it("忽略 query、hash、末尾斜杠与 host 大小写", () => {
    expect(canonicalTabUrl("https://Platform.DeepSeek.com/usage/?a=1#x")).toBe(
      "https://platform.deepseek.com/usage",
    );
    expect(
      canonicalTabUrl("https://mp.weixin.qq.com/cgi-bin/home?t=home/index&token=123"),
    ).toBe("https://mp.weixin.qq.com/cgi-bin/home");
  });

  it("空值返回空串", () => {
    expect(canonicalTabUrl("")).toBe("");
    expect(canonicalTabUrl(null)).toBe("");
  });
});

describe("classifyTabUrl", () => {
  it("识别发布页与只读页", () => {
    expect(
      classifyTabUrl(
        "https://creator.xiaohongshu.com/publish/publish?source=official",
        "agent",
        [...PUBLISH_TAB_PATTERNS],
        [...READONLY_TAB_PATTERNS],
      ),
    ).toBe("publish");
    expect(
      classifyTabUrl(
        "https://platform.deepseek.com/usage",
        "agent",
        [...PUBLISH_TAB_PATTERNS],
        [...READONLY_TAB_PATTERNS],
      ),
    ).toBe("readonly");
  });

  it("未知来源的普通页面按用户页面保护", () => {
    expect(
      classifyTabUrl(
        "https://example.com/",
        "unknown",
        [...PUBLISH_TAB_PATTERNS],
        [...READONLY_TAB_PATTERNS],
      ),
    ).toBe("user");
  });
});

describe("planTabHygiene", () => {
  it("同一 URL 的 agent 标签只留一个，保留 active 的", () => {
    const result = plan([
      tab({ targetId: "a", url: "https://platform.deepseek.com/usage" }),
      tab({ targetId: "b", url: "https://platform.deepseek.com/usage?x=1", active: true }),
    ]);
    expect(result.close.map((item) => item.tab.targetId)).toEqual(["a"]);
    expect(result.close[0].reason).toBe("duplicate-url");
    expect(Object.keys(result.entries)).toEqual(["b"]);
  });

  it("不关闭用户自己的标签页", () => {
    const result = plan([
      tab({ targetId: "user", url: "https://platform.deepseek.com/usage", openedBy: "unknown" }),
      tab({ targetId: "agent", url: "https://platform.deepseek.com/usage" }),
    ]);
    expect(result.close.map((item) => item.tab.targetId)).toEqual(["agent"]);
  });

  it("超过 24 小时的只读页会清理", () => {
    const registry: Record<string, EgoTabEntry> = {
      old: {
        url: "https://platform.deepseek.com/usage",
        role: "readonly",
        firstSeenAt: NOW - 3 * DAY,
        lastSeenAt: NOW - 2 * DAY,
      },
    };
    const result = plan(
      [tab({ targetId: "old", url: "https://platform.deepseek.com/usage" })],
      registry,
    );
    expect(result.close.map((item) => item.reason)).toEqual(["readonly-stale"]);
    expect(result.entries).not.toHaveProperty("old");
  });

  it("超过上限时只清最旧的非发布页", () => {
    const registry: Record<string, EgoTabEntry> = {
      a: { url: "https://a.example/", role: "readonly", firstSeenAt: 1, lastSeenAt: NOW - 1000 },
      b: { url: "https://b.example/", role: "readonly", firstSeenAt: 2, lastSeenAt: NOW - 1000 },
      c: { url: "https://c.example/", role: "other", firstSeenAt: 3, lastSeenAt: NOW - 1000 },
      p: {
        url: "https://creator.xiaohongshu.com/publish/publish",
        role: "publish",
        firstSeenAt: 0,
        lastSeenAt: NOW - 1000,
      },
    };
    const result = plan(
      [
        tab({ targetId: "a", url: "https://a.example/" }),
        tab({ targetId: "b", url: "https://b.example/" }),
        tab({ targetId: "c", url: "https://c.example/" }),
        tab({
          targetId: "p",
          url: "https://creator.xiaohongshu.com/publish/publish",
          openedBy: "agent",
        }),
      ],
      registry,
    );
    expect(result.close.map((item) => item.tab.targetId)).toEqual(["a"]);
    expect(result.close[0].reason).toBe("over-limit");
  });

  it("发布页不进入上限清理", () => {
    const result = plan([
      tab({
        targetId: "p1",
        url: "https://creator.xiaohongshu.com/publish/publish?source=official",
        active: true,
      }),
      tab({
        targetId: "p2",
        url: "https://creator.douyin.com/creator-micro/content/post/image",
      }),
      tab({ targetId: "m1", url: "https://mp.weixin.qq.com/cgi-bin/home?token=1" }),
      tab({ targetId: "m2", url: "https://mp.weixin.qq.com/cgi-bin/home?token=2" }),
    ]);
    // m1/m2 是只读页重复：关掉一个；两个发布页都保留。
    expect(result.close).toHaveLength(1);
    expect(result.close[0].tab.targetId).toBe("m1");
  });
});

describe("egoTabsSource", () => {
  it("把 Space、登记表与只读策略写进生成脚本", () => {
    const source = egoTabsSource({
      space: "media-publish-xiaohongshu",
      role: "readonly",
      source: "login-status",
      registryFile: "C:/data/ops/ego-tabs-media-publish-xiaohongshu.json",
      maxTabs: 3,
    });
    expect(source).toContain('"media-publish-xiaohongshu"');
    expect(source).toContain("ego-tabs-media-publish-xiaohongshu.json");
    expect(source).toContain("MEDIA_TABS:");
    expect(source).toContain("maxTabs: 3");
    expect(source).toContain("var th = await egoTabsStart");
  });

  it("运行时的 acquire 会复用同 URL 页面，finish 会关闭本次只读页", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ego-tabs-"));
    const logs: string[] = [];
    const closed: string[] = [];
    const finished: unknown[] = [];
    const page = {
      targetId: "deepseek",
      label: "p2",
      openedBy: "agent",
      url: async () => "https://platform.deepseek.com/usage",
      close: async () => closed.push("https://platform.deepseek.com/usage"),
    };
    const task = {
      tabs: async () => [
        {
          targetId: "deepseek",
          label: "p2",
          url: "https://platform.deepseek.com/usage?saved=1",
          openedBy: "agent",
          active: false,
        },
      ],
      page: () => page,
      adopt: async () => page,
      newPage: async () => page,
      finish: async (options: unknown) => finished.push(options),
      handOff: async () => undefined,
    };
    try {
      const source = egoTabsSource({
        space: "media-publish-wechat_mp",
        role: "readonly",
        source: "model-cost",
        registryFile: join(dir, "tabs.json"),
        maxTabs: 3,
      })
        // `new Function` 里没有 dynamic import 回调；真实脚本跑在 ego 的
        // Node 运行时里可以 import。测试用注入的 fs/path 替代这两行。
        .replace('const fs = await import("node:fs");', "const fs = __fs;")
        .replace('const nodePath = await import("node:path");', "const nodePath = __path;");
      const factory = new Function(
        "task",
        "console",
        "__fs",
        "__path",
        `return (async () => { ${source}; return th; })();`,
      ) as (
        task: unknown,
        logger: unknown,
        fs: unknown,
        path: unknown,
      ) => Promise<{
        acquire: (options: unknown) => Promise<{ reused: boolean }>;
        finish: (options: unknown) => Promise<void>;
      }>;
      const th = await factory(
        task,
        { log: (line: string) => logs.push(String(line)) },
        fsModule,
        pathModule,
      );
      const acquired = await th.acquire({
        url: "https://platform.deepseek.com/usage",
        role: "readonly",
      });
      expect(acquired.reused).toBe(true);
      await th.finish({ keep: "all" });
      expect(closed).toEqual(["https://platform.deepseek.com/usage"]);
      expect(finished).toEqual([{ keep: "all" }]);
      expect(logs.some((line) => line.includes('"phase":"start"'))).toBe(true);
      expect(logs.some((line) => line.includes('"phase":"end"'))).toBe(true);
      expect(logs.some((line) => line.includes('"space":"media-publish-wechat_mp"'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
