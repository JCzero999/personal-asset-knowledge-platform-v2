import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  collectAutoMetrics,
  createEpisode,
  listCopies,
  listMetricCollectRuns,
  listMetricsWindow,
  markCopyPublished,
  prepareCopies,
  readMetricsLastRun,
  recordAutoMetric,
  recordMetric,
  saveMediaSettings,
  runAutoMetricCollectTick,
  METRICS_SKIP_RETRY_MS,
  MetricsBridgeUnavailableError,
  type MediaMetricsBridge,
  type MetricsCollectItem,
  type MetricsCollectRequest,
  type MetricsCollectResult,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

/**
 * 作品数据自动采集（ADR-084）。
 *
 * 真实抓取不在测试里跑：桥接结果用 fixture 代替，验证选作品、字段映射、
 * 登录态 / 页面异常跳过、每天每作品一次、写库幂等，以及人工登记共存。
 */

const actor = {
  sub: "owner-metrics-auto",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const now = new Date(2026, 11, 7, 10, 0, 0); // 本机 2026-12-07 10:00

class FakeMetricsBridge implements MediaMetricsBridge {
  calls: MetricsCollectRequest[] = [];
  result: MetricsCollectResult = { ok: true, results: [] };
  error: Error | null = null;
  /** 只让某个平台的调用抛错，用来验证一个平台失败不拖垮另一个。 */
  errorPlatform: MetricsCollectRequest["platform"] | null = null;

  async collect(request: MetricsCollectRequest): Promise<MetricsCollectResult> {
    this.calls.push(request);
    if (this.error && (!this.errorPlatform || this.errorPlatform === request.platform)) {
      throw this.error;
    }
    return this.result;
  }
}

async function seedPublished(
  handle: DatabaseHandle,
  title: string,
  options: {
    platform?: "xiaohongshu" | "wechat_mp" | "douyin";
    published?: boolean;
  } = {},
): Promise<string> {
  const platform = options.platform ?? "xiaohongshu";
  const episode = await createEpisode(handle.db, actor, {
    sourceKind: "free",
    title,
    topicText: `${title} 主题`,
    bodyMarkdown: `# ${title}\n\n先改最近一段经历。`,
  });
  const result = await prepareCopies(handle.db, actor, episode.id, {
    platforms: [platform],
  });
  const copy =
    result.copies.find((item) => item.platform === platform) ??
    listCopies(handle.db, episode.id)[0]!;
  if (options.published !== false) {
    markCopyPublished(
      handle.db,
      actor,
      copy.id,
      platform === "xiaohongshu"
        ? { externalUrl: `https://www.xiaohongshu.com/explore/${title}` }
        : {},
    );
  }
  return copy.id;
}

/** 抖音候选：返回库里的真实标题，用来验证服务端按标题把工单交给桥接。 */
async function seedDouyinPublished(
  handle: DatabaseHandle,
  title: string,
): Promise<{ id: string; title: string }> {
  const episode = await createEpisode(handle.db, actor, {
    sourceKind: "free",
    title,
    topicText: `${title} 主题`,
    bodyMarkdown: `# ${title}\n\n先改最近一段经历。`,
  });
  const result = await prepareCopies(handle.db, actor, episode.id, {
    platforms: ["douyin"],
  });
  const copy = result.copies.find((item) => item.platform === "douyin")!;
  markCopyPublished(handle.db, actor, copy.id, {});
  return { id: copy.id, title: copy.title };
}

function okItem(
  id: string,
  overrides: Partial<MetricsCollectItem> = {},
): MetricsCollectItem {
  return {
    id,
    status: "ok",
    likes: 12,
    collects: 3,
    comments: 4,
    views: null,
    shares: null,
    ...overrides,
  };
}

describe("作品数据自动采集（ADR-084）", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("开关关闭时只返回 skipped，不读桥接、不写运行记录", async () => {
    saveMediaSettings(handle.db, actor, { metricsAutoEnabled: false });
    const bridge = new FakeMetricsBridge();

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(outcome.status).toBe("skipped");
    expect(outcome.reason).toContain("没有开启");
    expect(bridge.calls).toHaveLength(0);
    expect(listMetricCollectRuns(handle.db, actor.sub)).toHaveLength(0);
  });

  it("只取已发布且有公开链接的小红书作品", async () => {
    const published = await seedPublished(handle, "已发布");
    await seedPublished(handle, "草稿", { published: false });
    await seedPublished(handle, "公众号作品", { platform: "wechat_mp" });

    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: true, results: [okItem(published)] };

    await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(bridge.calls).toHaveLength(1);
    expect(bridge.calls[0]?.works.map((work) => work.id)).toEqual([published]);
    expect(bridge.calls[0]?.works[0]?.url).toContain("xiaohongshu.com");
  });

  it("抖音已发布作品不要求 external_url，按标题交给桥接", async () => {
    const douyin = await seedDouyinPublished(handle, "抖音作品");
    const bridge = new FakeMetricsBridge();
    bridge.result = {
      ok: true,
      results: [
        {
          id: douyin.id,
          status: "ok",
          views: 7,
          likes: 0,
          comments: 0,
          shares: 0,
          collects: 0,
          publishedAt: "2026-12-08",
        },
      ],
    };

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(bridge.calls).toHaveLength(1);
    expect(bridge.calls[0]).toMatchObject({ platform: "douyin" });
    expect(bridge.calls[0]?.works[0]).toEqual({ id: douyin.id, title: douyin.title });
    expect(bridge.calls[0]?.works[0]?.url).toBeUndefined();
    expect(outcome.status).toBe("ok");
    expect(outcome.collected).toBe(1);
    const rows = listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" });
    expect(rows[0]).toMatchObject({
      copyId: douyin.id,
      platform: "douyin",
      views: 7,
      likes: 0,
      comments: 0,
      shares: 0,
      collects: 0,
      source: "auto",
    });
    expect(rows[0]?.note).toContain("抖音创作中心");
  });

  it("抖音列表缺字段时按实际写，0 不冒充：备注列出未显示字段", async () => {
    const douyin = await seedDouyinPublished(handle, "缺字段作品");
    const bridge = new FakeMetricsBridge();
    bridge.result = {
      ok: true,
      results: [
        {
          id: douyin.id,
          status: "ok",
          views: 12000,
          likes: 34,
          comments: 5,
          shares: null,
          collects: null,
          publishedAt: "2026-12-08",
        },
      ],
    };

    await collectAutoMetrics(handle.db, actor, { bridge, now });

    const rows = listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" });
    expect(rows[0]).toMatchObject({ views: 12000, likes: 34, comments: 5, shares: 0, collects: 0 });
    expect(rows[0]?.note).toContain("抖音创作中心");
    expect(rows[0]?.note).toContain("分享");
    expect(rows[0]?.note).toContain("收藏");
  });

  it("小红书与抖音各发一批桥接工单，每平台最多 5 条", async () => {
    const xhsIds: string[] = [];
    const douyinIds: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      xhsIds.push(await seedPublished(handle, `小红书作品${index}`));
      douyinIds.push((await seedDouyinPublished(handle, `抖音作品${index}`)).id);
    }
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: true, results: [] };

    await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(bridge.calls).toHaveLength(2);
    const xhsCall = bridge.calls.find((call) => call.platform === "xiaohongshu");
    const douyinCall = bridge.calls.find((call) => call.platform === "douyin");
    expect(xhsCall?.works).toHaveLength(5);
    expect(douyinCall?.works).toHaveLength(5);
    expect(douyinCall?.works.every((work) => typeof work.title === "string")).toBe(true);
  });

  it("抖音平台桥接不可用时只记该平台 skipped，小红书照常写库", async () => {
    const xhs = await seedPublished(handle, "小红书正常");
    const douyin = await seedDouyinPublished(handle, "抖音连不上");
    const bridge = new FakeMetricsBridge();
    bridge.error = new MetricsBridgeUnavailableError("连不上本机桥接");
    bridge.errorPlatform = "douyin";
    bridge.result = { ok: true, results: [okItem(xhs)] };

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(outcome.status).toBe("ok");
    expect(outcome.collected).toBe(1);
    expect(outcome.skipped).toBe(1);
    expect(listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" })).toHaveLength(1);
    const runs = listMetricCollectRuns(handle.db, actor.sub);
    expect(runs.find((run) => run.copyId === douyin.id)).toMatchObject({
      platform: "douyin",
      status: "skipped",
    });
    expect(runs.find((run) => run.copyId === xhs)?.platform).toBe("xiaohongshu");
  });

  it("抖音整轮 skipped 不占当天额度：放开 last_run 后可重试", async () => {
    const douyin = await seedDouyinPublished(handle, "抖音额度释放");
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: false, skipped: true, message: "抖音创作中心登录态失效了" };

    const first = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 6, 0, 0),
      hour: 5,
    });
    expect(first?.status).toBe("skipped");
    expect(readMetricsLastRun(handle.db)).toBeNull();

    bridge.result = {
      ok: true,
      results: [
        {
          id: douyin.id,
          status: "ok",
          views: 1,
          likes: 2,
          comments: 3,
          shares: 4,
          collects: 5,
        },
      ],
    };
    const second = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 6, 31, 0),
      hour: 5,
    });
    expect(second?.status).toBe("ok");
    expect(readMetricsLastRun(handle.db)).toBe("2026-12-07");
  });

  it("字段映射：点赞 / 收藏 / 评论写进同一张表；浏览拿不到就不填", async () => {
    const copyId = await seedPublished(handle, "字段映射");
    const bridge = new FakeMetricsBridge();
    bridge.result = {
      ok: true,
      results: [
        {
          id: copyId,
          status: "ok",
          likes: 12500,
          collects: 320,
          comments: 47,
          views: null,
          shares: null,
        },
      ],
    };

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(outcome.status).toBe("ok");
    expect(outcome.collected).toBe(1);
    const rows = listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      copyId,
      views: 0,
      likes: 12500,
      collects: 320,
      comments: 47,
      shares: 0,
      followersDelta: 0,
      source: "auto",
    });
    expect(rows[0]?.note).toContain("浏览未公开");
  });

  it("登录态缺失整轮 skipped，不写假数据", async () => {
    const copyId = await seedPublished(handle, "登录失效");
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: false, skipped: true, message: "小红书登录态失效了" };

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(outcome.status).toBe("skipped");
    expect(outcome.skipped).toBe(1);
    expect(outcome.works[0]?.status).toBe("skipped");
    expect(listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" })).toEqual([]);
    const runs = listMetricCollectRuns(handle.db, actor.sub);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ copyId, status: "skipped" });
    expect(runs[0]?.reason).toContain("登录");
  });

  it("页面打不开 / 笔记被删时按作品 skipped，不写假数据", async () => {
    const copyId = await seedPublished(handle, "页面打不开");
    const bridge = new FakeMetricsBridge();
    bridge.result = {
      ok: true,
      results: [
        {
          id: copyId,
          status: "skipped",
          reason: "笔记打不开（可能已删除或需要验证）",
        },
      ],
    };

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(outcome.status).toBe("skipped");
    expect(outcome.works[0]).toMatchObject({ status: "skipped" });
    expect(outcome.works[0]?.reason).toContain("笔记打不开");
    expect(listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" })).toEqual([]);
  });

  it("页面改版 / 读不到点赞收藏评论记 skipped 或 failed，不写 0 冒充", async () => {
    const copyId = await seedPublished(handle, "页面异常");
    const bridge = new FakeMetricsBridge();
    bridge.result = {
      ok: true,
      results: [
        {
          id: copyId,
          status: "ok",
          likes: null,
          collects: null,
          comments: null,
          views: null,
        },
      ],
    };

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(outcome.status).toBe("failed");
    expect(outcome.failed).toBe(1);
    expect(outcome.works[0]?.reason).toContain("页面没有读到");
    expect(listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" })).toEqual([]);
    expect(listMetricCollectRuns(handle.db, actor.sub)[0]?.status).toBe("failed");
  });

  it("每个作品每天最多读一次：同一天第二轮不再调桥接", async () => {
    const copyId = await seedPublished(handle, "每天一次");
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: true, results: [okItem(copyId)] };

    const first = await collectAutoMetrics(handle.db, actor, { bridge, now });
    const second = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(first.status).toBe("ok");
    expect(second.status).toBe("skipped");
    expect(second.reason).toContain("没有需要采集");
    expect(bridge.calls).toHaveLength(1);
    expect(listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" })).toHaveLength(1);
  });

  it("skipped 行不算今天已尝试：间隔不足 30 分钟不重试，超过后可以重试", async () => {
    const copyId = await seedPublished(handle, "跳过重试");
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: false, skipped: true, message: "发布空间状态异常" };

    const first = await collectAutoMetrics(handle.db, actor, { bridge, now });
    expect(first.status).toBe("skipped");
    expect(listMetricCollectRuns(handle.db, actor.sub)).toHaveLength(1);

    const tooSoon = await collectAutoMetrics(handle.db, actor, {
      bridge,
      now: new Date(now.getTime() + 10 * 60_000),
    });
    expect(tooSoon.status).toBe("skipped");
    expect(tooSoon.reason).toContain("没有需要采集");
    expect(bridge.calls).toHaveLength(1);
    // 跳过行保留作历史，不删除。
    expect(listMetricCollectRuns(handle.db, actor.sub)).toHaveLength(1);

    bridge.result = { ok: true, results: [okItem(copyId)] };
    const retried = await collectAutoMetrics(handle.db, actor, {
      bridge,
      now: new Date(now.getTime() + METRICS_SKIP_RETRY_MS + 60_000),
    });
    expect(retried.status).toBe("ok");
    expect(bridge.calls).toHaveLength(2);
    expect(listMetricCollectRuns(handle.db, actor.sub)).toHaveLength(2);
    expect(listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" })).toHaveLength(1);
  });

  it("每个作品每天最多尝试 3 次（跳过也算一次），超过后不再开页面", async () => {
    await seedPublished(handle, "尝试上限");
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: false, skipped: true, message: "登录态失效" };

    for (let round = 0; round < 3; round += 1) {
      const outcome = await collectAutoMetrics(handle.db, actor, {
        bridge,
        now: new Date(now.getTime() + round * (METRICS_SKIP_RETRY_MS + 60_000)),
      });
      expect(outcome.status).toBe("skipped");
      expect(bridge.calls).toHaveLength(round + 1);
    }

    const capped = await collectAutoMetrics(handle.db, actor, {
      bridge,
      now: new Date(now.getTime() + 3 * (METRICS_SKIP_RETRY_MS + 60_000)),
    });
    expect(capped.status).toBe("skipped");
    expect(capped.reason).toContain("没有需要采集");
    expect(bridge.calls).toHaveLength(3);
    expect(listMetricCollectRuns(handle.db, actor.sub)).toHaveLength(3);
  });

  it("整轮 skipped 不占当天额度：放开 last_run 后下一轮可重试", async () => {
    const copyId = await seedPublished(handle, "额度释放");
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: false, skipped: true, message: "发布空间状态异常" };

    const first = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 6, 0, 0),
      hour: 5,
    });
    expect(first?.status).toBe("skipped");
    expect(readMetricsLastRun(handle.db)).toBeNull();

    bridge.result = { ok: true, results: [okItem(copyId)] };
    const second = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 6, 31, 0),
      hour: 5,
    });
    expect(second?.status).toBe("ok");
    expect(readMetricsLastRun(handle.db)).toBe("2026-12-07");

    const third = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 7, 30, 0),
      hour: 5,
    });
    expect(third).toBeNull();
    expect(bridge.calls).toHaveLength(2);
  });

  it("一次最多 5 个作品", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      ids.push(await seedPublished(handle, `批量作品${index}`));
    }
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: true, results: ids.slice(0, 5).map((id) => okItem(id)) };

    const outcome = await collectAutoMetrics(handle.db, actor, { bridge, now });

    expect(bridge.calls[0]?.works).toHaveLength(5);
    expect(outcome.attempted).toBe(5);
    expect(listMetricCollectRuns(handle.db, actor.sub)).toHaveLength(5);
  });

  it("写库幂等：同日同一作品再写一次只保留一行", async () => {
    const id = await seedPublished(handle, "幂等");
    recordAutoMetric(handle.db, actor, {
      copyId: id,
      collectedAt: "2026-12-07",
      views: 0,
      likes: 1,
      comments: 2,
      collects: 3,
      shares: 0,
    });
    recordAutoMetric(handle.db, actor, {
      copyId: id,
      collectedAt: "2026-12-07",
      views: 0,
      likes: 9,
      comments: 8,
      collects: 7,
      shares: 0,
    });
    const rows = listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ likes: 9, collects: 7, comments: 8 });
  });

  it("人工登记与自动采集共存：人工先记则自动不覆盖；自动先记则人工可覆盖", async () => {
    const manualFirst = await seedPublished(handle, "人工优先");
    recordMetric(handle.db, actor, {
      copyId: manualFirst,
      collectedAt: "2026-12-07",
      views: 100,
      likes: 5,
      collects: 2,
      comments: 1,
    });
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: true, results: [okItem(manualFirst, { likes: 999 })] };

    const skipped = await collectAutoMetrics(handle.db, actor, { bridge, now });
    expect(skipped.status).toBe("skipped");
    expect(bridge.calls).toHaveLength(0);
    let rows = listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ likes: 5, collects: 2, source: "manual" });

    const autoFirst = await seedPublished(handle, "自动先记");
    bridge.result = { ok: true, results: [okItem(autoFirst)] };
    await collectAutoMetrics(handle.db, actor, { bridge, now });
    recordMetric(handle.db, actor, {
      copyId: autoFirst,
      collectedAt: "2026-12-07",
      views: 50,
      likes: 6,
      collects: 4,
      comments: 2,
    });
    rows = listMetricsWindow(handle.db, actor.sub, { today: "2026-12-07" });
    const autoRow = rows.find((row) => row.copyId === autoFirst);
    expect(autoRow).toMatchObject({ likes: 6, collects: 4, source: "manual" });
  });

  it("每天固定窗口只跑一轮：05:20 前不跑，跑过后当天不再跑", async () => {
    const copyId = await seedPublished(handle, "窗口");
    const bridge = new FakeMetricsBridge();
    bridge.result = { ok: true, results: [okItem(copyId)] };

    const beforeWindow = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      hour: 5,
    });
    expect(beforeWindow).toBeNull();

    const first = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 6, 0, 0),
      hour: 5,
    });
    expect(first?.status).toBe("ok");

    const second = await runAutoMetricCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 7, 0, 0),
      hour: 5,
    });
    expect(second).toBeNull();
    expect(bridge.calls).toHaveLength(1);
  });
});
