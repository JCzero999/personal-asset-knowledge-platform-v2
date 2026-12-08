import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  convertContentItemToDraft,
  fetchContent,
  insertContentItems,
  listContentFetchRuns,
  listContentItems,
  normalizeBilibiliArticle,
  normalizeBilibiliVideo,
  normalizeContentUrl,
  parseBilibiliSearchBvids,
  parseWeChatArticle,
  runCaptureCollectTick,
  type CaptureHttpClient,
  type CaptureHttpResponse,
  type WeChatEgoClient,
  type WeChatEgoResult,
} from "../../src/modules/capture";
import { seedCategory } from "../helpers/seed";
import type { AiChatFn } from "../../src/modules/asset/logic/asset-ai";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

/**
 * 内容抓取 v1：归一化、去重、失败降级与转草稿。
 *
 * 全程假 HTTP 客户端 + 内存库 + 假模型；不访问公众号、B站或真实模型。
 */

const actor = {
  sub: "owner-capture",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const NOW = new Date("2026-12-09T09:00:00.000Z");

const WECHAT_HTML = `<!doctype html><html><head>
<meta property="og:title" content="转行简历怎么写才不空" />
</head><body>
<h1 id="activity-name">转行简历怎么写才不空</h1>
<span id="js_name">测试公众号</span>
<em id="publish_time">2026-12-08 07:56</em>
<script>
var ct = "1796687760";
var createTime = '2026-12-08 07:56';
var nickname = htmlDecode("测试公众号");
</script>
<div class="rich" id="js_content"><p>第一段&nbsp;内容，讲清楚转行简历的取舍。</p><div><p>第二段 <strong>重点</strong>：先删掉与目标岗位无关的经历。</p></div><p>第三段：每段经历都写清动作和结果。</p></div>
</body></html>`;

const BILIBILI_SEARCH_HTML = `<html><body>
<a href="//www.bilibili.com/video/BV1aaaaaaaaa/">视频一</a>
<a href="//www.bilibili.com/video/BV1bbbbbbbbb/?spm_id_from=333">视频二</a>
<a href="//www.bilibili.com/video/BV1aaaaaaaaa/">重复</a>
<a href="//www.bilibili.com/read/cv123456">专栏</a>
</body></html>`;

function videoJson(bvid: string, title: string) {
  return JSON.stringify({
    code: 0,
    message: "OK",
    data: {
      bvid,
      aid: 100,
      title,
      desc: `${title} 的公开简介`,
      pubdate: 1796687760,
      duration: 180,
      tname: "职场",
      owner: { name: "测试UP主" },
      stat: { view: 1000, like: 50, coin: 8, favorite: 20, reply: 6, share: 3 },
    },
  });
}

class FakeClient implements CaptureHttpClient {
  calls: string[] = [];
  wechat: CaptureHttpResponse = {
    status: 200,
    url: "https://mp.weixin.qq.com/s/test",
    body: WECHAT_HTML,
    contentType: "text/html",
  };
  search: CaptureHttpResponse = {
    status: 200,
    url: "https://search.bilibili.com/all",
    body: BILIBILI_SEARCH_HTML,
    contentType: "text/html",
  };
  searchStatus = 200;

  async get(url: string): Promise<CaptureHttpResponse> {
    this.calls.push(url);
    if (url.includes("search.bilibili.com")) {
      return { ...this.search, status: this.searchStatus };
    }
    if (url.includes("web-interface/view")) {
      const bvid = new URL(url).searchParams.get("bvid") ?? "BV1aaaaaaaaa";
      return {
        status: 200,
        url,
        body: videoJson(bvid, bvid === "BV1bbbbbbbbb" ? "第二支视频" : "简历视频一"),
        contentType: "application/json",
      };
    }
    return this.wechat;
  }
}

class FakeEgo implements WeChatEgoClient {
  calls: string[] = [];
  constructor(private readonly result: WeChatEgoResult) {}

  async fetchArticle(url: string): Promise<WeChatEgoResult> {
    this.calls.push(url);
    return this.result;
  }
}

const EGO_OK: WeChatEgoResult = {
  ok: true,
  item: {
    url: "https://mp.weixin.qq.com/s/test",
    title: "转行简历怎么写才不空",
    author: "测试公众号",
    publishedAt: "2026-12-08T07:56:00.000Z",
    publishedText: "2026-12-08 07:56",
    bodyText:
      "第一段 内容，讲清楚转行简历的取舍。\n第二段 重点：先删掉与目标岗位无关的经历。\n第三段：每段经历都写清动作和结果。",
  },
};

describe("内容抓取：归一化", () => {
  it("公众号正文、作者、发布时间与纯文本", () => {
    const parsed = parseWeChatArticle(WECHAT_HTML, "https://mp.weixin.qq.com/s/test");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.item.title).toBe("转行简历怎么写才不空");
    expect(parsed.item.author).toBe("测试公众号");
    expect(parsed.item.publishedAt).toBe(new Date(1796687760 * 1000).toISOString());
    expect(parsed.item.bodyText).toContain("第一段 内容");
    expect(parsed.item.bodyText).toContain("第二段 重点");
    expect(parsed.item.bodyText).not.toContain("<p>");
    expect(parsed.item.summary.length).toBeGreaterThan(0);
  });

  it("验证码 / 删除页如实失败，不猜正文", () => {
    const blocked = parseWeChatArticle("<html>环境异常，请完成验证</html>", "https://mp.weixin.qq.com/s/x");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toContain("验证");
  });

  it("B站搜索页只取 BV 号并按出现顺序去重", () => {
    expect(parseBilibiliSearchBvids(BILIBILI_SEARCH_HTML)).toEqual([
      "BV1aaaaaaaaa",
      "BV1bbbbbbbbb",
    ]);
  });

  it("B站视频元数据归一成标题、作者、时长、播放与点赞", () => {
    const item = normalizeBilibiliVideo(
      {
        bvid: "BV1aaaaaaaaa",
        aid: 100,
        title: "简历视频一",
        desc: "公开简介",
        pubdate: 1796687760,
        duration: 180,
        tname: "职场",
        owner: { name: "测试UP主" },
        stat: { view: 1000, like: 50 },
      },
      "简历",
    );
    expect(item).toMatchObject({
      platform: "bilibili",
      url: "https://www.bilibili.com/video/BV1aaaaaaaaa",
      title: "简历视频一",
      author: "测试UP主",
      category: "职场",
      tags: ["简历"],
    });
    expect(item?.raw).toMatchObject({ durationSec: 180, stats: { view: 1000, like: 50 } });
  });

  it("B站专栏合并 viewinfo 与 view，正文转纯文本", () => {
    const item = normalizeBilibiliArticle(
      { id: 123, title: "专栏标题", publish_time: 1796687760, stats: { view: 9 } },
      {
        id: 123,
        title: "专栏标题",
        content: "<p>第一段</p><p>第二段</p>",
        publish_time: 1796687760,
        author_name: "专栏作者",
      },
      "https://www.bilibili.com/read/cv123",
      null,
    );
    expect(item?.bodyText).toBe("第一段\n第二段");
    expect(item?.author).toBe("专栏作者");
    expect(item?.tags).toEqual([]);
  });

  it("链接规范化去掉跟踪参数，平台不符时能看出来", () => {
    expect(normalizeContentUrl("https://www.bilibili.com/video/BV1aaaaaaaaa/?spm_id_from=333")).toMatchObject({
      platform: "bilibili",
      url: "https://www.bilibili.com/video/BV1aaaaaaaaa",
      kind: "bilibili_video",
    });
    expect(normalizeContentUrl("https://mp.weixin.qq.com/s/abc123")).toMatchObject({
      platform: "wechat_mp",
      url: "https://mp.weixin.qq.com/s/abc123",
    });
    expect(normalizeContentUrl("https://example.com/a?utm=1#x")?.url).toBe(
      "https://example.com/a",
    );
  });
});

describe("内容抓取：抓取与降级", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  it("B站关键词抓取写入条目，重复链接不重复入库", async () => {
    const client = new FakeClient();
    const first = await fetchContent(
      handle.db,
      actor,
      { platform: "bilibili", mode: "keyword", keyword: "简历", sourceType: "search" },
      { now: NOW, client, trigger: "schedule" },
    );
    expect(first.status).toBe("ok");
    expect(first.fetched).toBe(2);
    expect(first.inserted).toBe(2);

    const second = await fetchContent(
      handle.db,
      actor,
      { platform: "bilibili", mode: "keyword", keyword: "简历", sourceType: "search" },
      { now: NOW, client, trigger: "schedule" },
    );
    expect(second.inserted).toBe(0);
    expect(second.duplicates).toBe(2);

    const items = listContentItems(handle.db, actor.sub);
    expect(items).toHaveLength(2);
    expect(items.map((row) => row.title).sort()).toEqual(["第二支视频", "简历视频一"]);
    expect(items.every((row) => row.status === "candidate")).toBe(true);
    expect(items.every((row) => row.sourceType === "search")).toBe(true);
  });

  it("公众号按关键词抓取直接跳过，不访问站点", async () => {
    const client = new FakeClient();
    const report = await fetchContent(
      handle.db,
      actor,
      { platform: "wechat_mp", mode: "keyword", keyword: "简历", sourceType: "search" },
      { now: NOW, client, trigger: "schedule" },
    );
    expect(report.status).toBe("skipped");
    expect(report.reason).toContain("robots");
    expect(client.calls).toHaveLength(0);
  });

  it("小红书链接如实降级，不写假条目", async () => {
    const before = listContentItems(handle.db, actor.sub).length;
    const report = await fetchContent(
      handle.db,
      actor,
      {
        platform: "xiaohongshu",
        mode: "url",
        url: "https://www.xiaohongshu.com/explore/abc",
        sourceType: "url",
      },
      { now: NOW, client: new FakeClient(), trigger: "schedule" },
    );
    expect(report.status).toBe("skipped");
    expect(listContentItems(handle.db, actor.sub)).toHaveLength(before);
  });

  it("B站搜索 412 记失败与原因，不写条目", async () => {
    const client = new FakeClient();
    client.searchStatus = 412;
    const report = await fetchContent(
      handle.db,
      actor,
      { platform: "bilibili", mode: "keyword", keyword: "风控", sourceType: "search" },
      { now: NOW, client, trigger: "schedule" },
    );
    expect(report.status).toBe("failed");
    expect(report.reason).toContain("412");
    expect(report.inserted).toBe(0);
  });

  it("公众号粘贴链接经 ego 读到正文并标注 via ego；平台不匹配时拒绝", async () => {
    const client = new FakeClient();
    const ego = new FakeEgo(EGO_OK);
    const report = await fetchContent(
      handle.db,
      actor,
      {
        platform: "wechat_mp",
        mode: "url",
        url: "https://mp.weixin.qq.com/s/test",
        sourceType: "url",
      },
      { now: NOW, client, egoClient: ego, trigger: "schedule" },
    );
    expect(report.status).toBe("ok");
    expect(report.inserted).toBe(1);
    expect(report.reason).toContain("ego");
    expect(ego.calls).toEqual(["https://mp.weixin.qq.com/s/test"]);

    const inserted = listContentItems(handle.db, actor.sub).find(
      (row) => row.url === "https://mp.weixin.qq.com/s/test",
    );
    expect(inserted).toMatchObject({
      platform: "wechat_mp",
      sourceType: "url",
      via: "ego",
      author: "测试公众号",
      publishedAt: "2026-12-08T07:56:00.000Z",
    });

    const wrong = await fetchContent(
      handle.db,
      actor,
      {
        platform: "bilibili",
        mode: "url",
        url: "https://mp.weixin.qq.com/s/test2",
        sourceType: "url",
      },
      { now: NOW, client, egoClient: ego, trigger: "schedule" },
    );
    expect(wrong.status).toBe("failed");
    expect(wrong.reason).toContain("不一致");
  });

  it("ego 读到验证页时如实跳过，不写条目", async () => {
    const before = listContentItems(handle.db, actor.sub).length;
    const report = await fetchContent(
      handle.db,
      actor,
      {
        platform: "wechat_mp",
        mode: "url",
        url: "https://mp.weixin.qq.com/s/blocked",
        sourceType: "url",
      },
      {
        now: NOW,
        client: new FakeClient(),
        egoClient: new FakeEgo({
          ok: false,
          skipped: true,
          reason: "页面停在验证 / 环境异常提示，已停止（不绕验证码）",
        }),
        trigger: "schedule",
      },
    );
    expect(report.status).toBe("skipped");
    expect(report.reason).toContain("验证");
    expect(listContentItems(handle.db, actor.sub)).toHaveLength(before);
  });

  it("本机桥接未配置时公众号链接跳过并说明原因", async () => {
    const report = await fetchContent(
      handle.db,
      actor,
      {
        platform: "wechat_mp",
        mode: "url",
        url: "https://mp.weixin.qq.com/s/no-bridge",
        sourceType: "url",
      },
      { now: NOW, client: new FakeClient(), egoClient: null, trigger: "schedule" },
    );
    expect(report.status).toBe("skipped");
    expect(report.reason).toContain("桥接");
    expect(report.inserted).toBe(0);
  });

  it("运行记录保留成功、跳过与失败的原因", () => {
    const runs = listContentFetchRuns(handle.db, actor.sub, 50);
    expect(runs.some((run) => run.status === "ok" && run.inserted > 0)).toBe(true);
    expect(runs.some((run) => run.status === "skipped" && run.reason?.includes("robots"))).toBe(true);
    expect(runs.some((run) => run.status === "failed" && run.reason?.includes("412"))).toBe(true);
  });
});

const PACK_OUTPUT = JSON.stringify({
  title: "转行简历先删再写",
  summary: "先删掉与目标岗位无关的经历，再给留下的每段补动作和结果。",
  audience: "适合准备转行、简历写满却抓不住重点的人。",
  keyPoints: ["先按目标岗位删经历", "每段写清动作和结果", "用结果词代替形容词"],
  steps: ["列目标岗位要求", "删掉无关经历", "给每段补结果"],
  checklist: ["每一段都能对上岗位要求", "没有编造没做过的项目"],
  cautions: ["不要编造没有做过的项目"],
  evidenceIds: [],
});

function chatWith(): AiChatFn {
  return async (request) => {
    if (request.system.includes("导入分类助手")) {
      return JSON.stringify({ category: "课程", tags: [], confidence: 0.9 });
    }
    if (request.system.includes("知识包编辑")) return PACK_OUTPUT;
    throw new Error(`未预期的模型调用：${request.system.slice(0, 40)}`);
  };
}

describe("内容抓取：每日调度", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  it("到点跑一次 B站关键词与公众号跳过，当天不重复", async () => {
    const client = new FakeClient();
    const now = new Date("2026-12-09T00:30:00.000Z");

    const first = await runCaptureCollectTick(handle.db, actor, { now, client });
    expect(first).not.toBeNull();
    expect(first?.keyword).toBeTruthy();
    expect(first?.bilibili?.status).toBe("ok");
    expect(first?.wechat?.status).toBe("skipped");
    expect(first?.wechat?.reason).toContain("robots");

    const second = await runCaptureCollectTick(handle.db, actor, { now, client });
    expect(second).toBeNull();
  });

  it("没到点不访问外网", async () => {
    const client = new FakeClient();
    const early = new Date("2026-12-09T00:00:00.000Z");
    const result = await runCaptureCollectTick(handle.db, actor, {
      now: early,
      time: { hour: 23, minute: 59 },
      client,
    });
    expect(result).toBeNull();
    expect(client.calls).toHaveLength(0);
  });
});

describe("内容抓取：转草稿", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    seedCategory(handle, "课程");
  });

  afterAll(() => {
    handle.close();
  });

  function seedItem(bvid = "BV1ccccccccc", title = "转行简历怎么写") {
    const url = `https://www.bilibili.com/video/${bvid}`;
    const result = insertContentItems(
      handle.db,
      actor.sub,
      [
        {
          platform: "bilibili",
          url,
          urlKey: url,
          title,
          author: "测试UP主",
          publishedAt: "2026-12-08T00:00:00.000Z",
          summary: "先删再写",
          bodyText: "先删掉无关经历，再补动作和结果。",
          category: "职场",
          tags: ["简历"],
          raw: { bvid },
        },
      ],
      "url",
      NOW.toISOString(),
    );
    expect(result.inserted).toBe(1);
    return handle.sqlite
      .prepare("select id from content_items where owner_sub = ? and url_key = ?")
      .get(actor.sub, url) as { id: string };
  }

  it("复用需求主题 → 生成知识包 → 外库草稿，并回写条目状态", async () => {
    const item = seedItem();
    const report = await convertContentItemToDraft(handle.db, actor, item.id, {
      chat: chatWith(),
      model: "test-model",
      now: NOW,
    });

    expect(report.alreadyConverted).toBe(false);
    expect(report.objectId).toBeTruthy();

    const row = handle.sqlite
      .prepare(
        "select status, demand_topic_id, generated_pack_id, draft_object_id from content_items where id = ?",
      )
      .get(item.id) as {
      status: string;
      demand_topic_id: string;
      generated_pack_id: string;
      draft_object_id: string;
    };
    expect(row).toEqual({
      status: "draft",
      demand_topic_id: report.demandTopicId,
      generated_pack_id: report.generatedPackId,
      draft_object_id: report.objectId,
    });

    const topic = handle.sqlite
      .prepare("select channel, status, source_topic_id, review_note from demand_topics where id = ?")
      .get(report.demandTopicId) as {
      channel: string;
      status: string;
      source_topic_id: string;
      review_note: string;
    };
    expect(topic).toMatchObject({
      channel: "bilibili",
      status: "approved",
      source_topic_id: `radar:capture:${item.id}`,
    });
    expect(topic.review_note).toContain("内容抓取");

    const draft = handle.sqlite
      .prepare("select type, library, status, source from objects where id = ?")
      .get(report.objectId) as { type: string; library: string; status: string; source: string };
    expect(draft).toEqual({
      type: "work",
      library: "external",
      status: "draft",
      source: "ai_extracted",
    });

    const again = await convertContentItemToDraft(handle.db, actor, item.id, {
      chat: chatWith(),
      model: "test-model",
      now: NOW,
    });
    expect(again.alreadyConverted).toBe(true);
    expect(again.generatedPackId).toBe(report.generatedPackId);
  });

  it("模型失败时条目保留，修好后可重试", async () => {
    const item = seedItem("BV1ddddddddd", "转行简历怎么写（第二篇）");

    await expect(
      convertContentItemToDraft(handle.db, actor, item.id, {
        chat: () => {
          throw new Error("模型不可用");
        },
        model: "test-model",
        now: NOW,
      }),
    ).rejects.toThrow();

    const pending = handle.sqlite
      .prepare("select status, demand_topic_id from content_items where id = ?")
      .get(item.id) as { status: string; demand_topic_id: string | null };
    expect(pending.status).toBe("candidate");
    expect(pending.demand_topic_id).toBeTruthy();

    const retry = await convertContentItemToDraft(handle.db, actor, item.id, {
      chat: chatWith(),
      model: "test-model",
      now: NOW,
    });
    expect(retry.alreadyConverted).toBe(false);
    expect(retry.objectId).toBeTruthy();
  });
});
