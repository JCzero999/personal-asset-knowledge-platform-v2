import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  approveRadarCandidate,
  collectRadar,
  DEFAULT_RADAR_KEYWORDS,
  dismissRadarCandidate,
  getRadarSource,
  isRadarItemUrl,
  listRadarCandidates,
  normalizeRadarCandidate,
  normalizeRadarKeywords,
  pickRadarKeyword,
  RADAR_DAILY_ROUNDS,
  RADAR_MIN_GAP_MS,
  readRadarLastRun,
  readRadarSettings,
  resolveRadarTarget,
  runRadarCollectTick,
  saveRadarSettings,
  shouldCollectRadar,
  type RadarBridge,
  type RadarBridgeRequest,
  type RadarBridgeResult,
} from "../../src/modules/radar";
import {
  normalizeRadarSummary,
  normalizeRadarTitle,
  radarFingerprint,
} from "../../src/modules/radar/logic/fingerprint";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { demandTopics, radarCandidates, radarCollectRuns } from "../../src/server/db/schema";

const actor = {
  sub: "owner-radar",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

class FakeRadarBridge implements RadarBridge {
  calls: RadarBridgeRequest[] = [];
  result: RadarBridgeResult = { ok: true, items: [] };
  /** 每轮返回不同标题，便于测限速。 */
  sequence: RadarBridgeResult[] | null = null;
  private index = 0;

  async collect(request: RadarBridgeRequest): Promise<RadarBridgeResult> {
    this.calls.push(request);
    if (this.sequence) {
      const result = this.sequence[Math.min(this.index, this.sequence.length - 1)];
      this.index += 1;
      return result;
    }
    return this.result;
  }
}

function onlyXiaohongshu(handle: DatabaseHandle) {
  saveRadarSettings(handle.db, actor, {
    enabled: true,
    sources: {
      wechat_mp: false,
      douyin: false,
      bilibili: false,
      wechat_channels: false,
    },
  });
}

function xhsItem(title: string, id: string) {
  return {
    title,
    url: `https://www.xiaohongshu.com/explore/${id}`,
    summary: `${title} 的列表简介`,
    signals: { 点赞: "1.2万", rank: 1 },
  };
}

describe("选题雷达", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("指纹同口径：NFKC、小写、去空白与标点", () => {
    expect(radarFingerprint("简历 初筛　通过法！")).toBe(
      radarFingerprint("简历初筛通过法"),
    );
    expect(radarFingerprint("ＡＢＣ 选题")).toBe(radarFingerprint("abc选题"));
    expect(radarFingerprint("")).toBe("radar");
  });

  it("摘要截到 120 字，标题去掉账号与 @", () => {
    const long = `@someone ${"很长的列表简介".repeat(40)}`;
    const summary = normalizeRadarSummary("标题", long);
    expect(summary).toHaveLength(120);
    expect(summary).not.toContain("@someone");

    expect(normalizeRadarTitle("@alice 简历第一轮就被刷")).toBe("简历第一轮就被刷");
    expect(normalizeRadarTitle("a")).toBeNull();
  });

  it("同一标题重复抓取只落一条，摘要不超过 120 字", async () => {
    onlyXiaohongshu(handle);
    const bridge = new FakeRadarBridge();
    bridge.result = {
      ok: true,
      items: [
        xhsItem("简历 初筛 通过法", "abc123"),
        xhsItem("简历初筛通过法！", "def456"),
      ],
    };

    const report = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      trigger: "manual",
    });

    expect(report.inserted).toBe(1);
    expect(report.duplicates).toBe(1);
    const rows = handle.db.select().from(radarCandidates).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.fingerprint).toBe(radarFingerprint("简历初筛通过法"));
    expect((rows[0]?.summary ?? "").length).toBeLessThanOrEqual(120);
    expect(rows[0]?.signals).toContain("点赞");
  });

  it("同源两轮至少隔 30 秒，每天最多 3 轮", async () => {
    onlyXiaohongshu(handle);
    const base = new Date(2026, 11, 7, 5, 0, 0).getTime();
    const bridge = new FakeRadarBridge();
    bridge.sequence = Array.from({ length: 5 }, (_, index) => ({
      ok: true,
      items: [xhsItem(`第 ${index + 1} 个选题`, `item${index + 1}`)],
    }));

    const first = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base),
      trigger: "manual",
    });
    expect(first.inserted).toBe(1);

    const tooSoon = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base + 10_000),
      trigger: "manual",
    });
    expect(tooSoon.platforms[0]?.status).toBe("skipped");
    expect(tooSoon.platforms[0]?.reason).toContain("30 秒");

    const second = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base + RADAR_MIN_GAP_MS + 1_000),
      trigger: "manual",
    });
    expect(second.platforms[0]?.status).toBe("ok");

    const third = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base + RADAR_MIN_GAP_MS * 2 + 2_000),
      trigger: "manual",
    });
    expect(third.platforms[0]?.status).toBe("ok");

    const capped = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base + RADAR_MIN_GAP_MS * 3 + 3_000),
      trigger: "manual",
    });
    expect(capped.platforms[0]?.status).toBe("skipped");
    expect(capped.platforms[0]?.reason).toContain(`${RADAR_DAILY_ROUNDS} 轮`);
    expect(bridge.calls).toHaveLength(RADAR_DAILY_ROUNDS);
  });

  it("skipped 轮不消耗每天 3 轮额度：30 秒后可重试，仍能正常抓取", async () => {
    onlyXiaohongshu(handle);
    const base = new Date(2026, 11, 7, 5, 0, 0).getTime();
    const bridge = new FakeRadarBridge();
    bridge.result = {
      ok: false,
      skipped: true,
      reason: "页面要求登录或验证，先扫码 / 完成验证后再抓",
    };

    // 连续 4 轮都 skipped：如果跳过消耗额度，第 4 轮会被「今天 3 轮」挡住。
    for (let round = 0; round < 4; round += 1) {
      const report = await collectRadar(handle.db, actor, {
        bridge,
        now: new Date(base + round * (RADAR_MIN_GAP_MS + 1_000)),
        trigger: "manual",
      });
      expect(report.platforms[0]?.status).toBe("skipped");
      expect(report.platforms[0]?.reason).toContain("登录");
    }
    expect(bridge.calls).toHaveLength(4);

    // 跳过后的两轮仍要隔 30 秒；限速跳过本身不算一次打开页面。
    const lastReal = base + 3 * (RADAR_MIN_GAP_MS + 1_000);
    const tooSoonAt = lastReal + 10_000;
    const tooSoon = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(tooSoonAt),
      trigger: "manual",
    });
    expect(tooSoon.platforms[0]?.status).toBe("skipped");
    expect(tooSoon.platforms[0]?.reason).toContain("30 秒");
    expect(bridge.calls).toHaveLength(4);

    bridge.result = { ok: true, items: [xhsItem("重新尝试成功", "retry001")] };
    const retried = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(tooSoonAt + RADAR_MIN_GAP_MS + 1_000),
      trigger: "manual",
    });
    expect(retried.platforms[0]?.status).toBe("ok");
    expect(bridge.calls).toHaveLength(5);
  });

  it("整轮 skipped 不占当天调度额度：放开 radar:last_run 后当天可再试", async () => {
    onlyXiaohongshu(handle);
    const bridge = new FakeRadarBridge();
    bridge.result = {
      ok: false,
      skipped: true,
      reason: "页面要求登录或验证，先扫码 / 完成验证后再抓",
    };

    const first = await runRadarCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      hour: 4,
    });
    expect(first?.platforms[0]?.status).toBe("skipped");
    expect(readRadarLastRun(handle.db)).toBeNull();

    bridge.result = { ok: true, items: [xhsItem("当天第二轮成功", "retry002")] };
    const second = await runRadarCollectTick(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 1, 0),
      hour: 4,
    });
    expect(second?.platforms[0]?.status).toBe("ok");
    expect(readRadarLastRun(handle.db)).toBe("2026-12-07");
    expect(bridge.calls).toHaveLength(2);
  });

  it("开关关闭时不调用桥接、不写候选", async () => {
    saveRadarSettings(handle.db, actor, { enabled: false });
    const bridge = new FakeRadarBridge();
    bridge.result = { ok: true, items: [xhsItem("不该被写入", "abc999")] };

    const report = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      trigger: "manual",
    });

    expect(bridge.calls).toHaveLength(0);
    expect(report.inserted).toBe(0);
    expect(report.platforms.every((item) => item.status === "skipped")).toBe(true);
    expect(handle.db.select().from(radarCandidates).all()).toHaveLength(0);
    expect(handle.db.select().from(radarCollectRuns).all()).toHaveLength(0);
  });

  it("页面要求登录时记 skipped，不写候选", async () => {
    onlyXiaohongshu(handle);
    const bridge = new FakeRadarBridge();
    bridge.result = {
      ok: false,
      skipped: true,
      reason: "页面要求登录或验证，先扫码 / 完成验证后再抓",
    };

    const report = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      trigger: "manual",
    });

    expect(report.platforms[0]?.status).toBe("skipped");
    expect(handle.db.select().from(radarCandidates).all()).toHaveLength(0);
    const runs = handle.db.select().from(radarCollectRuns).all();
    expect(runs[0]?.status).toBe("skipped");
    expect(runs[0]?.reason).toContain("登录");
  });

  it("公众号 / 视频号没有公开入口，固定跳过且不调用桥接", async () => {
    saveRadarSettings(handle.db, actor, {
      enabled: true,
      sources: {
        xiaohongshu: false,
        douyin: false,
        bilibili: false,
        wechat_mp: true,
        wechat_channels: true,
      },
    });
    const bridge = new FakeRadarBridge();
    bridge.result = { ok: true, items: [xhsItem("不该被写入", "abc888")] };

    const report = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      trigger: "manual",
    });

    const mp = report.platforms.find((item) => item.platform === "wechat_mp");
    const channels = report.platforms.find((item) => item.platform === "wechat_channels");
    expect(mp?.status).toBe("skipped");
    expect(mp?.reason).toContain("没有公开");
    expect(channels?.status).toBe("skipped");
    expect(bridge.calls).toHaveLength(0);
  });

  it("通过候选只生成 pending 需求主题，不自动 approved", async () => {
    onlyXiaohongshu(handle);
    const bridge = new FakeRadarBridge();
    bridge.result = { ok: true, items: [xhsItem("面试离职原因怎么说", "note123")] };
    await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      trigger: "manual",
    });

    const candidate = listRadarCandidates(handle.db, actor.sub, "pending")[0]!;
    const result = approveRadarCandidate(handle.db, actor, candidate.id);

    const topic = handle.db.select().from(demandTopics).all()[0]!;
    expect(topic.id).toBe(result.demandTopicId);
    expect(topic.status).toBe("pending");
    expect(topic.channel).toBe("xiaohongshu");
    expect(topic.topicText).toBe("面试离职原因怎么说");
    expect(topic.sourceTopicId).toBe(`radar:${candidate.id}`);

    const after = handle.db.select().from(radarCandidates).all()[0]!;
    expect(after.status).toBe("promoted");
    expect(after.promotedTopicId).toBe(result.demandTopicId);

    // 重复通过幂等，不新建第二条需求。
    const again = approveRadarCandidate(handle.db, actor, candidate.id);
    expect(again.demandTopicId).toBe(result.demandTopicId);
    expect(handle.db.select().from(demandTopics).all()).toHaveLength(1);
  });

  it("忽略候选不生成需求", async () => {
    onlyXiaohongshu(handle);
    const bridge = new FakeRadarBridge();
    bridge.result = { ok: true, items: [xhsItem("不值得做的选题", "note456")] };
    await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      trigger: "manual",
    });

    const candidate = listRadarCandidates(handle.db, actor.sub, "pending")[0]!;
    dismissRadarCandidate(handle.db, actor, candidate.id);

    expect(handle.db.select().from(radarCandidates).all()[0]?.status).toBe("dismissed");
    expect(handle.db.select().from(demandTopics).all()).toHaveLength(0);
  });

  it("桥接返回的离奇字段被清洗，链接只留公开地址", () => {
    const normalized = normalizeRadarCandidate({
      title: "  @alice  怎么做封面  ",
      url: "https://www.xiaohongshu.com/explore/abc123",
      summary: "简介 @bob",
      signals: { 点赞: "1.2万", 作者: "@alice", junk: { nested: true } },
    });
    expect(normalized?.title).toBe("怎么做封面");
    expect(normalized?.summary).not.toContain("@bob");
    expect(normalized?.signals.点赞).toBe("1.2万");
    expect(normalized?.signals.junk).toBeUndefined();
  });

  it("每日窗口只在过点且今天没跑过时触发", () => {
    expect(shouldCollectRadar(null, new Date(2026, 11, 7, 4, 0, 0), 4)).toBe(false);
    expect(shouldCollectRadar(null, new Date(2026, 11, 7, 4, 45, 0), 4)).toBe(true);
    expect(shouldCollectRadar("2026-12-07", new Date(2026, 11, 7, 23, 0, 0), 4)).toBe(
      false,
    );
  });

  it("关键词默认值与解析：去重、去空白、留空保存为空数组", () => {
    const fresh = readRadarSettings(handle.db, "fresh-keywords");
    expect(fresh.keywords).toEqual([...DEFAULT_RADAR_KEYWORDS]);

    expect(normalizeRadarKeywords(" 简历, 求职  简历，转行;面试、应届 ")).toEqual([
      "简历",
      "求职",
      "转行",
      "面试",
      "应届",
    ]);
    expect(normalizeRadarKeywords(["", "   ", "简历", 3 as unknown as string])).toEqual([
      "简历",
    ]);

    const saved = saveRadarSettings(handle.db, actor, {
      keywords: "简历，求职 求职",
    });
    expect(saved.keywords).toEqual(["简历", "求职"]);

    const cleared = saveRadarSettings(handle.db, actor, { keywords: "" });
    expect(cleared.keywords).toEqual([]);
    expect(readRadarSettings(handle.db, actor.sub).keywords).toEqual([]);
  });

  it("关键词按轮次轮换：每个来源每轮只取一个词，成功后前进，跨天回到开头", async () => {
    onlyXiaohongshu(handle);
    saveRadarSettings(handle.db, actor, { keywords: ["简历", "求职", "转行"] });
    const base = new Date(2026, 11, 7, 5, 0, 0).getTime();
    const bridge = new FakeRadarBridge();
    bridge.sequence = [
      { ok: true, items: [xhsItem("第一轮的简历选题", "kw001")] },
      { ok: true, items: [xhsItem("第二轮的求职选题", "kw002")] },
      { ok: true, items: [xhsItem("第三轮的转行选题", "kw003")] },
      { ok: true, items: [xhsItem("第二天回到简历选题", "kw004")] },
    ];

    for (let round = 0; round < 3; round += 1) {
      const report = await collectRadar(handle.db, actor, {
        bridge,
        now: new Date(base + round * (RADAR_MIN_GAP_MS + 1_000)),
        trigger: "manual",
      });
      expect(report.platforms[0]?.keyword).toBe(
        ["简历", "求职", "转行"][round],
      );
      expect(report.platforms[0]?.status).toBe("ok");
    }

    // 第二天的一轮：索引走完三个词后回到「简历」。
    const nextDay = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 8, 5, 0, 0),
      trigger: "manual",
    });
    expect(nextDay.platforms[0]?.keyword).toBe("简历");

    expect(bridge.calls.map((call) => call.keyword)).toEqual([
      "简历",
      "求职",
      "转行",
      "简历",
    ]);
    expect(pickRadarKeyword(["简历", "求职"], 5)).toBe("求职");
    expect(pickRadarKeyword([], 3)).toBeNull();
  });

  it("四源搜索 URL 构造：关键词编码进公开搜索页，留空退回 feed", () => {
    const xhs = getRadarSource("xiaohongshu")!;
    const xhsSearch = resolveRadarTarget(xhs, "简历");
    expect(xhsSearch?.mode).toBe("search");
    expect(xhsSearch?.entryUrl).toBe(
      "https://www.xiaohongshu.com/search_result?keyword=%E7%AE%80%E5%8E%86&source=web_search_result_notes",
    );
    expect(resolveRadarTarget(xhs, "")?.mode).toBe("feed");
    expect(resolveRadarTarget(xhs, "")?.entryUrl).toBe(
      "https://www.xiaohongshu.com/explore",
    );

    const bili = getRadarSource("bilibili")!;
    expect(resolveRadarTarget(bili, "转行")?.entryUrl).toBe(
      "https://search.bilibili.com/all?keyword=%E8%BD%AC%E8%A1%8C",
    );

    const douyin = getRadarSource("douyin")!;
    expect(resolveRadarTarget(douyin, "面试 应届")?.entryUrl).toBe(
      "https://www.douyin.com/search/%E9%9D%A2%E8%AF%95%20%E5%BA%94%E5%B1%8A",
    );

    // 公众号 / 视频号没有搜索入口。
    expect(getRadarSource("wechat_mp")?.search).toBeNull();
    expect(getRadarSource("wechat_channels")?.search).toBeNull();
    expect(resolveRadarTarget(getRadarSource("wechat_mp")!, "简历")).toBeNull();
  });

  it("只收条目页 URL：搜索页 UI 噪声在落库前被过滤并计数", async () => {
    onlyXiaohongshu(handle);
    const bridge = new FakeRadarBridge();
    bridge.result = {
      ok: true,
      items: [
        {
          title: "大家都在搜：简历模板",
          url: "https://www.xiaohongshu.com/",
          summary: "",
          signals: {},
        },
        {
          title: "正常笔记一",
          url: "https://www.xiaohongshu.com/explore/abc123",
          summary: "正常笔记一",
          signals: { 点赞: "12" },
        },
        {
          title: "正常发现页笔记",
          url: "https://www.xiaohongshu.com/discovery/item/def456",
          summary: "正常发现页笔记",
          signals: {},
        },
      ],
    };

    const report = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 8, 5, 0, 0),
      trigger: "manual",
    });

    expect(report.platforms[0]?.status).toBe("ok");
    expect(report.platforms[0]?.candidatesFound).toBe(3);
    expect(report.platforms[0]?.filtered).toBe(1);
    expect(report.platforms[0]?.inserted).toBe(2);
    expect(report.filtered).toBe(1);
    expect(report.inserted).toBe(2);
    expect(
      handle.db.select().from(radarCandidates).all().map((row) => row.title).sort(),
    ).toEqual(["正常发现页笔记", "正常笔记一"]);
    const run = handle.db.select().from(radarCollectRuns).all()[0]!;
    expect(run.filtered).toBe(1);
    expect(run.inserted).toBe(2);
  });

  it("三平台条目页 URL 规则：只放行条目路径，首页 / 搜索页 / 其它平台拒绝", () => {
    const cases = [
      ["xiaohongshu", "https://www.xiaohongshu.com/explore/6aaff4af0000000026032c6a", true],
      ["xiaohongshu", "https://www.xiaohongshu.com/discovery/item/abc123", true],
      ["xiaohongshu", "https://www.xiaohongshu.com/", false],
      ["xiaohongshu", "https://www.xiaohongshu.com/search_result?keyword=x", false],
      ["douyin", "https://www.douyin.com/video/7123456789", true],
      ["douyin", "https://www.douyin.com/note/7123456789", true],
      ["douyin", "https://www.douyin.com/", false],
      ["douyin", "https://www.douyin.com/search/x", false],
      ["bilibili", "https://www.bilibili.com/video/BV1kJ2vBJES4/", true],
      ["bilibili", "https://www.bilibili.com/cheese/play/ss531567674?x=1", true],
      ["bilibili", "https://www.bilibili.com/v/popular/all", false],
      ["bilibili", "https://www.bilibili.com/", false],
      ["wechat_mp", "https://mp.weixin.qq.com/s/abc", false],
      ["wechat_channels", "https://channels.weixin.qq.com/", false],
    ] as const;

    for (const [platform, url, expected] of cases) {
      expect(isRadarItemUrl(platform, url), `${platform} ${url}`).toBe(expected);
    }
  });

  it("空关键词退回 v1 feed：桥接不带关键词，候选不加搜索信号", async () => {
    onlyXiaohongshu(handle);
    saveRadarSettings(handle.db, actor, { keywords: [] });
    const bridge = new FakeRadarBridge();
    bridge.result = { ok: true, items: [xhsItem("feed 里的简历选题", "feed001")] };

    const report = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(2026, 11, 7, 5, 0, 0),
      trigger: "manual",
    });

    expect(report.platforms[0]?.status).toBe("ok");
    expect(report.platforms[0]?.keyword).toBeNull();
    expect(bridge.calls[0]?.keyword).toBeUndefined();
    const row = handle.db.select().from(radarCandidates).all()[0]!;
    expect(row.signals).not.toContain("信号源");
    expect(row.signals).toContain("点赞");
  });

  it("命中关键词写进 signals，指纹与 v1 一致去重", async () => {
    onlyXiaohongshu(handle);
    saveRadarSettings(handle.db, actor, { keywords: ["简历", "求职"] });
    const base = new Date(2026, 11, 7, 5, 0, 0).getTime();
    const bridge = new FakeRadarBridge();
    bridge.sequence = [
      { ok: true, items: [xhsItem("简历初筛通过法", "sig001")] },
      { ok: true, items: [xhsItem("简历初筛通过法！", "sig002")] },
    ];

    const first = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base),
      trigger: "manual",
    });
    expect(first.platforms[0]?.keyword).toBe("简历");
    const firstRow = handle.db.select().from(radarCandidates).all()[0]!;
    const signals = JSON.parse(firstRow.signals) as Record<string, string>;
    expect(signals.信号源).toBe("搜索:简历");
    expect(firstRow.fingerprint).toBe(radarFingerprint("简历初筛通过法"));

    const second = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base + RADAR_MIN_GAP_MS + 1_000),
      trigger: "manual",
    });
    expect(second.platforms[0]?.keyword).toBe("求职");
    expect(second.duplicates).toBe(1);
    expect(handle.db.select().from(radarCandidates).all()).toHaveLength(1);
  });

  it("搜索页要求登录时 skipped：不写候选、不前进关键词、不耗每日额度", async () => {
    onlyXiaohongshu(handle);
    saveRadarSettings(handle.db, actor, { keywords: ["简历", "求职"] });
    const base = new Date(2026, 11, 7, 5, 0, 0).getTime();
    const bridge = new FakeRadarBridge();
    bridge.result = {
      ok: false,
      skipped: true,
      reason: "页面要求登录或验证，先扫码 / 完成验证后再抓",
    };

    for (let round = 0; round < 4; round += 1) {
      const report = await collectRadar(handle.db, actor, {
        bridge,
        now: new Date(base + round * (RADAR_MIN_GAP_MS + 1_000)),
        trigger: "manual",
      });
      expect(report.platforms[0]?.status).toBe("skipped");
      expect(report.platforms[0]?.keyword).toBe("简历");
    }
    expect(bridge.calls).toHaveLength(4);
    expect(bridge.calls.every((call) => call.keyword === "简历")).toBe(true);
    expect(handle.db.select().from(radarCandidates).all()).toHaveLength(0);

    bridge.result = { ok: true, items: [xhsItem("登录恢复后的简历选题", "retry003")] };
    const retried = await collectRadar(handle.db, actor, {
      bridge,
      now: new Date(base + 4 * (RADAR_MIN_GAP_MS + 1_000)),
      trigger: "manual",
    });
    // 4 轮都是 skipped，不占每天 3 轮；恢复后仍从「简历」开始。
    expect(retried.platforms[0]?.status).toBe("ok");
    expect(retried.platforms[0]?.keyword).toBe("简历");
  });

  it("总开关默认开启，来源默认全开", () => {
    const settings = readRadarSettings(handle.db, "fresh-owner");
    expect(settings.enabled).toBe(true);
    expect(Object.values(settings.sources).every(Boolean)).toBe(true);
  });
});
