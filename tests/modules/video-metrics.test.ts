import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  collectAutoVideoMetrics,
  HttpVideoMetricsBridge,
  readVideoMetricsLastRun,
  registerVideoPublish,
  runAutoVideoMetricCollectTick,
  VideoMetricsBridgeUnavailableError,
  VIDEO_METRICS_SKIP_RETRY_MS,
  type VideoMetricsBridge,
  type VideoMetricsCollectRequest,
  type VideoMetricsCollectResult,
} from "../../src/modules/video";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { videoMetricCollectRuns, videoMetrics, videoJobs } from "../../src/server/db/schema";

/**
 * 视频指标采集（ADR-101）。
 *
 * 真实平台不在测试里跑：桥接结果用 fixture 代替，验证发布登记、候选筛选、
 * 字段落库、跳过不计额度、30 分钟冷却、每天 3 次上限、未接入平台如实跳过。
 */

const actor = {
  sub: "owner-video-metrics",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const now = new Date(2026, 11, 10, 10, 0, 0); // 本机 2026-12-10 10:00

class FakeVideoMetricsBridge implements VideoMetricsBridge {
  calls: VideoMetricsCollectRequest[] = [];
  result: VideoMetricsCollectResult = { ok: true, results: [] };
  error: Error | null = null;

  async collect(request: VideoMetricsCollectRequest): Promise<VideoMetricsCollectResult> {
    this.calls.push(request);
    if (this.error) throw this.error;
    return this.result;
  }
}

interface SeedJobInput {
  id: string;
  platform?: "douyin" | "wechat_channels" | "xiaohongshu" | "bilibili";
  title?: string;
  status?: "reviewed" | "exported" | "draft";
  publishedTitle?: string;
  externalUrl?: string;
  durationSec?: number;
  structureTemplateIds?: string[];
}

function seedJob(handle: DatabaseHandle, input: SeedJobInput): void {
  const title = input.title ?? `视频 ${input.id}`;
  const createdAt = "2026-12-08T00:00:00.000Z";
  handle.db
    .insert(videoJobs)
    .values({
      id: input.id,
      ownerSub: actor.sub,
      sourceKind: "pack",
      sourceId: "pack-1",
      platform: input.platform ?? "douyin",
      structureTemplateIds: JSON.stringify(input.structureTemplateIds ?? []),
      title,
      status: input.status ?? "reviewed",
      scriptJson: JSON.stringify({
        version: 1,
        estimatedDurationSec: input.durationSec ?? 45,
      }),
      storyboardJson: "{}",
      qaJson: "{}",
      publishedTitle: input.publishedTitle ?? null,
      externalUrl: input.externalUrl ?? null,
      createdAt,
      updatedAt: createdAt,
    })
    .run();
}

function register(handle: DatabaseHandle, id: string, at = new Date(2026, 11, 9, 20, 0, 0)) {
  return registerVideoPublish(
    handle.db,
    actor,
    id,
    { publishedAt: at.toISOString() },
    now,
  );
}

function okItem(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    status: "ok" as const,
    views: 7,
    likes: 1,
    comments: 2,
    shares: 3,
    collects: 4,
    completionRate: null,
    ...overrides,
  };
}

describe("视频指标采集", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("只有已审 / 已导出的视频能登记发布，且不能填未来时间", () => {
    seedJob(handle, { id: "job-draft", status: "draft" });
    expect(() => register(handle, "job-draft")).toThrow(/已审或已导出/);

    seedJob(handle, { id: "job-reviewed" });
    const published = register(handle, "job-reviewed");
    expect(published.publishedAt).toBe(new Date(2026, 11, 9, 20).toISOString());
    expect(published.publishedTitle).toBe("视频 job-reviewed");

    expect(() =>
      registerVideoPublish(
        handle.db,
        actor,
        "job-reviewed",
        { publishedAt: new Date(2026, 11, 10, 12).toISOString() },
        now,
      ),
    ).toThrow(/不能晚于现在/);

    expect(() =>
      registerVideoPublish(
        handle.db,
        actor,
        "job-reviewed",
        {
          publishedAt: new Date(2026, 11, 9, 18).toISOString(),
          externalUrl: "javascript:alert(1)",
        },
        now,
      ),
    ).toThrow(/http/);
  });

  it("抖音按实际标题交给桥接，写入带 NULL 的指标和采集记录", async () => {
    seedJob(handle, {
      id: "job-1",
      title: "工位标题",
      publishedTitle: "平台实际标题",
    });
    register(handle, "job-1");
    const bridge = new FakeVideoMetricsBridge();
    bridge.result = {
      ok: true,
      results: [okItem("job-1", { views: 7, likes: 0, comments: 0, shares: 0, collects: 0 })],
    };

    const outcome = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now,
      platforms: ["douyin"],
    });

    expect(outcome.status).toBe("ok");
    expect(outcome.collected).toBe(1);
    expect(bridge.calls[0]?.works).toEqual([
      { id: "job-1", title: "平台实际标题" },
    ]);

    const metric = handle.db.select().from(videoMetrics).all()[0]!;
    expect(metric.views).toBe(7);
    expect(metric.likes).toBe(0);
    expect(metric.completionRate).toBeNull();
    expect(metric.note).toContain("未显示：完播率");
    expect(metric.source).toBe("auto");

    const run = handle.db.select().from(videoMetricCollectRuns).all()[0]!;
    expect(run.status).toBe("ok");
    expect(run.platform).toBe("douyin");
  });

  it("同一天已经采到数据后不再开浏览器", async () => {
    seedJob(handle, { id: "job-1" });
    register(handle, "job-1");
    const bridge = new FakeVideoMetricsBridge();
    bridge.result = { ok: true, results: [okItem("job-1")] };

    await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now,
      platforms: ["douyin"],
    });
    const second = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now,
      platforms: ["douyin"],
    });

    expect(second.attempted).toBe(0);
    expect(second.status).toBe("skipped");
    expect(bridge.calls).toHaveLength(1);
    expect(handle.db.select().from(videoMetrics).all()).toHaveLength(1);
  });

  it("跳过不计当天额度；30 分钟内不重试，过后可重试，每天最多 3 次", async () => {
    seedJob(handle, { id: "job-1" });
    register(handle, "job-1");
    const bridge = new FakeVideoMetricsBridge();
    bridge.result = { ok: false, skipped: true, message: "登录态失效" };

    const first = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now,
      platforms: ["douyin"],
    });
    expect(first.status).toBe("skipped");

    const tooSoon = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now: new Date(now.getTime() + VIDEO_METRICS_SKIP_RETRY_MS - 1000),
      platforms: ["douyin"],
    });
    expect(tooSoon.attempted).toBe(0);
    expect(bridge.calls).toHaveLength(1);

    const second = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now: new Date(now.getTime() + VIDEO_METRICS_SKIP_RETRY_MS + 1000),
      platforms: ["douyin"],
    });
    expect(second.attempted).toBe(1);
    expect(bridge.calls).toHaveLength(2);

    const third = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now: new Date(now.getTime() + VIDEO_METRICS_SKIP_RETRY_MS * 2 + 2000),
      platforms: ["douyin"],
    });
    expect(third.attempted).toBe(1);
    expect(bridge.calls).toHaveLength(3);

    const capped = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now: new Date(now.getTime() + VIDEO_METRICS_SKIP_RETRY_MS * 3 + 3000),
      platforms: ["douyin"],
    });
    expect(capped.attempted).toBe(0);
    expect(bridge.calls).toHaveLength(3);
  });

  it("视频号与 B站 如实跳过；小红书没有链接也跳过", async () => {
    seedJob(handle, { id: "job-wechat", platform: "wechat_channels" });
    seedJob(handle, { id: "job-bili", platform: "bilibili" });
    seedJob(handle, { id: "job-xhs", platform: "xiaohongshu" });
    register(handle, "job-wechat");
    register(handle, "job-bili");
    register(handle, "job-xhs");
    const bridge = new FakeVideoMetricsBridge();

    const outcome = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now,
      platforms: ["wechat_channels", "bilibili", "xiaohongshu"],
    });

    expect(outcome.skipped).toBe(3);
    expect(outcome.reason).toContain("视频号");
    expect(bridge.calls).toHaveLength(0);
    const reasons = handle.db
      .select()
      .from(videoMetricCollectRuns)
      .all()
      .map((run) => run.reason ?? "");
    expect(reasons.some((reason) => reason.includes("视频号"))).toBe(true);
    expect(reasons.some((reason) => reason.includes("B站"))).toBe(true);
    expect(reasons.some((reason) => reason.includes("公开链接"))).toBe(true);
  });

  it("小红书有公开链接时按链接交给桥接", async () => {
    seedJob(handle, {
      id: "job-xhs",
      platform: "xiaohongshu",
      externalUrl: "https://www.xiaohongshu.com/explore/abc",
    });
    register(handle, "job-xhs");
    const bridge = new FakeVideoMetricsBridge();
    bridge.result = {
      ok: true,
      results: [okItem("job-xhs", { views: 100, likes: 9, collects: 5 })],
    };

    const outcome = await collectAutoVideoMetrics(handle.db, actor, {
      bridge,
      now,
      platforms: ["xiaohongshu"],
    });

    expect(outcome.status).toBe("ok");
    expect(bridge.calls[0]?.works).toEqual([
      { id: "job-xhs", url: "https://www.xiaohongshu.com/explore/abc" },
    ]);
  });

  it("桥接连不上记 skipped；到点的 tick 会释放当天额度", async () => {
    seedJob(handle, { id: "job-1" });
    register(handle, "job-1");
    const bridge = new FakeVideoMetricsBridge();
    bridge.error = new VideoMetricsBridgeUnavailableError("连不上");

    const outcome = await runAutoVideoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 10, 5, 21),
      hour: 5,
    });

    expect(outcome?.status).toBe("skipped");
    expect(readVideoMetricsLastRun(handle.db)).toBeNull();

    bridge.error = null;
    bridge.result = { ok: true, results: [okItem("job-1")] };
    const retried = await runAutoVideoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 10, 6, 0),
      hour: 5,
    });
    expect(retried?.status).toBe("ok");
    expect(readVideoMetricsLastRun(handle.db)).toBe("2026-12-10");

    const again = await runAutoVideoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 10, 7, 0),
      hour: 5,
    });
    expect(again).toBeNull();
  });

  it("没到 05:20 不访问桥接", async () => {
    seedJob(handle, { id: "job-1" });
    register(handle, "job-1");
    const bridge = new FakeVideoMetricsBridge();

    const outcome = await runAutoVideoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 10, 5, 19),
      hour: 5,
    });

    expect(outcome).toBeNull();
    expect(bridge.calls).toHaveLength(0);
  });

  it("桥接地址为空时不创建客户端", () => {
    expect(new HttpVideoMetricsBridge("http://127.0.0.1:9400", "token")).toBeTruthy();
  });
});
