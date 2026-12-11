import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createCollection,
  createEpisode,
  latestLoginStatuses,
  listCopies,
  listRecentLoginSnapshots,
  prepareCopies,
  probeLoginStatuses,
  publishEpisode,
  recordLoginSnapshots,
  refreshLoginStatuses,
  runDailyLoginSnapshot,
  type MediaBridge,
  type OpsNotifier,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
import {
  groupForAnchor,
  MEDIA_GROUPS,
  normalizeHash,
} from "../../src/lib/media-groups";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

/**
 * 登录状态（ADR-109）。
 *
 * 真实浏览器与平台后台不在测试里跑：桥接结果用 fetch 替身，验证降级、
 * 快照只增不删、每日一次、刷新冷却、发布前拦截与通知。
 */

const actor = {
  sub: "owner-login-status",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const now = new Date("2026-12-09T10:00:00.000Z");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("登录状态探活", () => {
  it("没有配置桥接时账号类平台记 unknown，不猜成未登录", async () => {
    const results = await probeLoginStatuses({
      env: {},
      xianyuTokenFile: null,
      now,
      platforms: ["douyin", "xiaohongshu", "wechat_channels", "wechat_mp"],
    });
    expect(results).toHaveLength(4);
    for (const item of results) {
      expect(item.status).toBe("unknown");
      expect(item.detail).toContain("没有配置本机发布桥接");
    }
  });

  it("桥接明确报告登录 / 未登录 / 读不到", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      expect(String(input)).toContain("/login-status");
      return jsonResponse({
        ok: true,
        platforms: {
          xiaohongshu: { loggedIn: true, detail: "发布页可正常打开" },
          douyin: { loggedIn: false, detail: "页面提示扫码登录" },
          wechat_channels: { loggedIn: null, detail: "页面打不开" },
        },
      });
    }) as typeof fetch;

    const results = await probeLoginStatuses({
      env: { MEDIA_BRIDGE_BASE_URL: "http://127.0.0.1:9400", MEDIA_BRIDGE_TOKEN: "t" },
      fetchImpl,
      now,
      platforms: ["xiaohongshu", "douyin", "wechat_channels"],
    });
    expect(results.map((item) => item.status)).toEqual(["ok", "missing", "unknown"]);
    expect(results[1].detail).toContain("扫码登录");
  });

  it("桥接连不上时记 unknown 并保留原因", async () => {
    const fetchImpl = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    const results = await probeLoginStatuses({
      env: { MEDIA_BRIDGE_BASE_URL: "http://127.0.0.1:9400", MEDIA_BRIDGE_TOKEN: "t" },
      fetchImpl,
      now,
      platforms: ["xiaohongshu"],
    });
    expect(results[0].status).toBe("unknown");
    expect(results[0].detail).toContain("不可达");
  });

  it("RAGFlow / LightRAG 按只读接口结果给可用、鉴权失败或未知", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/v1/system/version")) return jsonResponse({ data: "v1" });
      return jsonResponse({ error: "unauthorized" }, 401);
    }) as typeof fetch;

    const results = await probeLoginStatuses({
      env: {
        RAGFLOW_BASE_URL: "http://ragflow.local",
        RAGFLOW_API_KEY: "k",
        LIGHTRAG_BASE_URL: "http://lightrag.local",
      },
      fetchImpl,
      now,
      platforms: ["ragflow", "lightrag"],
    });
    expect(results[0].status).toBe("ok");
    expect(results[1].status).toBe("missing");
    expect(results[1].detail).toContain("鉴权失败");
  });
});

describe("登录状态快照与调度", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  it("快照只增不删，最新状态取每个平台最后一条", () => {
    const base = "2026-12-09T01:00:00.000Z";
    recordLoginSnapshots(
      handle.db,
      "owner-snap",
      [
        {
          platform: "xiaohongshu",
          status: "missing",
          detail: "旧",
          checkedAt: base,
        },
      ],
      "ops-loop",
    );
    recordLoginSnapshots(
      handle.db,
      "owner-snap",
      [
        {
          platform: "xiaohongshu",
          status: "ok",
          detail: "新",
          checkedAt: "2026-12-09T02:00:00.000Z",
        },
      ],
      "manual",
    );

    const latest = latestLoginStatuses(handle.db, "owner-snap");
    const xhs = latest.find((item) => item.platform === "xiaohongshu")!;
    expect(xhs.status).toBe("ok");
    expect(xhs.detail).toBe("新");
    expect(listRecentLoginSnapshots(handle.db, "owner-snap")).toHaveLength(2);
  });

  it("每日只检测一次；同一天第二轮不再开浏览器", async () => {
    let calls = 0;
    const probe = async () => {
      calls += 1;
      return [
        {
          platform: "xiaohongshu" as const,
          status: "ok" as const,
          detail: "已登录",
          checkedAt: now.toISOString(),
        },
      ];
    };
    const first = await runDailyLoginSnapshot(handle.db, "owner-daily", {
      probe,
      now,
    });
    expect(first.checked).toBe(true);
    expect(calls).toBe(1);

    const second = await runDailyLoginSnapshot(handle.db, "owner-daily", {
      probe,
      now: new Date(now.getTime() + 10 * 60 * 1000),
    });
    expect(second.checked).toBe(false);
    expect(calls).toBe(1);
  });

  it("立即刷新 60 秒内只返回冷却，不重复检测", async () => {
    let calls = 0;
    const probe = async () => {
      calls += 1;
      return [
        {
          platform: "xiaohongshu" as const,
          status: "ok" as const,
          detail: "已登录",
          checkedAt: now.toISOString(),
        },
      ];
    };
    const first = await refreshLoginStatuses(handle.db, "owner-refresh", {
      probe,
      now,
    });
    expect(first.cooldown).toBe(false);
    expect(calls).toBe(1);

    const second = await refreshLoginStatuses(handle.db, "owner-refresh", {
      probe,
      now: new Date(now.getTime() + 30_000),
    });
    expect(second.cooldown).toBe(true);
    expect(second.retryAfterMs).toBeGreaterThan(0);
    expect(calls).toBe(1);
  });
});

class FakeBridge implements MediaBridge {
  calls: PublishJob[] = [];

  async publish(job: PublishJob): Promise<PublishResult> {
    this.calls.push(job);
    return {
      ok: true,
      externalUrl: `https://example.com/${job.platform}/${job.jobId}`,
      contentManagement: {
        collectionName: job.collectionName,
        collectionId: job.collectionId,
        collectionSelected: Boolean(job.collectionName),
        filledFields: job.collectionName ? ["合集"] : [],
        missingFields: [],
        notes: [],
      },
    };
  }
}

class CapturingNotifier implements OpsNotifier {
  name = "capture";
  events: unknown[] = [];

  send(event: unknown): void {
    this.events.push(event);
  }
}

describe("发布前登录预检", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    // 内容管理会先选合集；这些用例只关心登录拦截，先登记能覆盖标题的合集。
    for (const platform of ["xiaohongshu", "douyin", "wechat_mp"] as const) {
      createCollection(handle.db, actor, {
        platform,
        name: "拦截",
        description: "发布前拦截与账号状态",
      });
    }
  });

  afterAll(() => {
    handle.close();
  });

  it("未登录的平台跳过去、不调桥接，并提醒去登录", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "登录拦截",
      topicText: "登录拦截",
      bodyMarkdown: "# 标题\n\n正文。",
    });
    await prepareCopies(handle.db, actor, episode.id, {
      deps: { wechatArticle: async (input) => input.bodyMarkdown },
    });

    const bridge = new FakeBridge();
    const notifier = new CapturingNotifier();
    const outcome = await publishEpisode(handle.db, actor, episode.id, {
      mode: "auto",
      bridge,
      notifiers: [notifier],
      loginGuard: async (platform) =>
        platform === "xiaohongshu"
          ? {
              platform,
              status: "missing",
              detail: "发布页跳到登录页",
              checkedAt: now.toISOString(),
            }
          : {
              platform,
              status: "ok",
              detail: "已登录",
              checkedAt: now.toISOString(),
            },
    });

    expect(outcome.published).toBe(2);
    expect(outcome.skipped).toBe(1);
    expect(outcome.blocked?.map((item) => item.platform)).toEqual(["xiaohongshu"]);
    expect(bridge.calls.map((job) => job.platform).sort()).toEqual([
      "douyin",
      "wechat_mp",
    ]);

    const xhs = listCopies(handle.db, episode.id).find(
      (copy) => copy.platform === "xiaohongshu",
    )!;
    expect(xhs.status).toBe("paused");
    expect(xhs.error).toContain("未登录，已跳过");
    expect(notifier.events).toHaveLength(1);
    expect(JSON.stringify(notifier.events[0])).toContain("小红书");
  });

  it("unknown 不拦截，发布照旧走", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "未知不拦截",
      topicText: "未知不拦截",
      bodyMarkdown: "# 标题\n\n正文。",
    });
    await prepareCopies(handle.db, actor, episode.id, {
      deps: { wechatArticle: async (input) => input.bodyMarkdown },
    });
    const bridge = new FakeBridge();
    const outcome = await publishEpisode(handle.db, actor, episode.id, {
      mode: "auto",
      bridge,
      loginGuard: async (platform) => ({
        platform,
        status: "unknown",
        detail: "桥接读不到",
        checkedAt: now.toISOString(),
      }),
    });
    expect(outcome.published).toBe(3);
    expect(bridge.calls).toHaveLength(3);
  });
});

describe("运营页分组深链", () => {
  it("旧锚点能解析到新分组", () => {
    expect(normalizeHash("#media-data")).toBe("media-data");
    expect(groupForAnchor("#media-data")).toBe("data");
    expect(groupForAnchor("#media-structures")).toBe("produce");
    expect(groupForAnchor("#media-asset-publish")).toBe("publish");
    expect(groupForAnchor("#unknown-anchor")).toBe(null);
  });

  it("三个分组覆盖所有原区块，且没有重复", () => {
    const anchors = MEDIA_GROUPS.flatMap((group) => group.anchors);
    expect(new Set(anchors).size).toBe(anchors.length);
    expect(anchors.sort()).toEqual(
      [
        "media-asset-publish",
        "media-data",
        "media-episodes",
        "media-feedback",
        "media-health",
        "media-leads",
        "media-login-status",
        "media-overview",
        "media-platforms",
        "media-rules",
        "media-structures",
        "media-video",
      ].sort(),
    );
  });
});
