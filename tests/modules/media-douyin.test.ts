import { describe, expect, it } from "vitest";

import {
  MEDIA_PLATFORMS,
  createCollection,
  createEpisode,
  dispatchDueEpisodes,
  listCopies,
  prepareCopies,
  publishEpisode,
  saveMediaSettings,
  updateCopy,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

/**
 * 抖音图文接入（ADR-082）。
 *
 * 只测平台规则、文案字段、发布前检查与失败降级；真实发布需要主人账号登录态，
 * 这里不调用桥接脚本，也不访问抖音页面。
 */

const actor = {
  sub: "owner-douyin",
  userId: "owner-douyin",
  permissions: ["settings:write", "system:read"],
};

const douyinCopy = async (input: {
  title: string;
  topicText: string;
  bodyMarkdown: string;
  fallbackBody: string;
}) => ({
  body: `先说最近一段经历。${input.topicText}，把结果写清楚，比形容词有用。`,
  tags: ["简历", "应届生", "求职"],
  source: "llm" as const,
  note: null,
});

const deps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
  douyinCopy,
  visuals: false as const,
};

class FakeBridge implements MediaBridge {
  calls: PublishJob[] = [];
  result: PublishResult = { ok: true, externalUrl: null };

  async publish(job: PublishJob): Promise<PublishResult> {
    this.calls.push(job);
    const contentManagement = {
      collectionName: job.collectionName,
      collectionId: job.collectionId,
      collectionSelected: Boolean(job.collectionName),
      filledFields: job.collectionName ? ["合集"] : [],
      missingFields: [],
      notes: [],
    };
    return { ...this.result, contentManagement: this.result.contentManagement ?? contentManagement };
  }
}

/** 这些用例关注抖音发布链路；给账号登记能覆盖测试主题的合集，避免内容管理拦发布。 */
function seedCollections(db: DatabaseHandle["db"]): void {
  createCollection(db, actor, {
    platform: "douyin",
    name: "简历与求职",
    description: "简历写法与求职记录",
  });
}

function openSeeded(): DatabaseHandle {
  const handle = openDatabase({ file: ":memory:" });
  seedCollections(handle.db);
  return handle;
}

async function seedEpisode(
  db: DatabaseHandle["db"],
  title = "应届生转行简历初筛通过法",
): Promise<string> {
  const episode = await createEpisode(db, actor, {
    sourceKind: "free",
    title,
    topicText: "简历怎么写才能过初筛",
    bodyMarkdown: "# 应届生转行简历初筛通过法\n\n先改最近一段经历，把结果写清楚。",
  });
  await prepareCopies(db, actor, episode.id, { platforms: ["douyin"], deps });
  return episode.id;
}

describe("抖音图文平台", () => {
  it("登记为可发布的图文平台，限制按保守值", () => {
    const douyin = MEDIA_PLATFORMS.find((item) => item.id === "douyin")!;
    expect(douyin.state).toBe("active");
    expect(douyin.contentKind).toBe("image-text");
    expect(douyin.driver).toBe("bridge");
    expect(douyin.titleMax).toBe(20);
    expect(douyin.bodyMax).toBe(1000);
    expect(douyin.tagMax).toBe(5);
    expect(douyin.imageMax).toBe(12);
    expect(douyin.imageMin).toBe(1);
    expect(douyin.coverRatio).toBe("3:4");
    // 视频号仍是视频、仍是 planned，没有被顺手放开。
    const channels = MEDIA_PLATFORMS.find((item) => item.id === "wechat_channels")!;
    expect(channels.contentKind).toBe("video");
    expect(channels.state).toBe("planned");
  });

  it("生成短标题、口语正文和 3–5 个话题", async () => {
    const handle = openSeeded();
    try {
      const episode = await createEpisode(handle.db, actor, {
        sourceKind: "free",
        title: "应届生转行简历初筛通过法",
        topicText: "简历怎么写才能过初筛",
        bodyMarkdown: "# 应届生转行简历初筛通过法\n\n先改最近一段经历。",
      });
      const result = await prepareCopies(handle.db, actor, episode.id, {
        platforms: ["douyin"],
        deps,
      });
      const copy = result.copies.find((item) => item.platform === "douyin")!;
      expect(copy.title.length).toBeLessThanOrEqual(20);
      expect(copy.body).toContain("先说最近一段经历");
      expect(copy.tags.length).toBeGreaterThanOrEqual(3);
      expect(copy.tags.length).toBeLessThanOrEqual(5);
      expect(copy.status).toBe("draft");
    } finally {
      handle.close();
    }
  });

  it("模型多给标签时截到 5 个，超过限制的标题 / 正文 / 图片 / 标签被拒绝", async () => {
    const handle = openSeeded();
    try {
      const episode = await createEpisode(handle.db, actor, {
        sourceKind: "free",
        title: "标题",
        topicText: "简历",
        bodyMarkdown: "# 标题\n\n先改最近一段经历。",
      });
      await prepareCopies(handle.db, actor, episode.id, {
        platforms: ["douyin"],
        deps: {
          visuals: false,
          douyinCopy: async () => ({
            body: "正文",
            tags: ["一", "二", "三", "四", "五", "六", "七"],
            source: "llm" as const,
            note: null,
          }),
        },
      });
      const copy = listCopies(handle.db, episode.id).find(
        (item) => item.platform === "douyin",
      )!;
      expect(copy.tags).toHaveLength(5);

      expect(() =>
        updateCopy(handle.db, actor, copy.id, { title: "简".repeat(21) }),
      ).toThrow(/最多 20 字/);
      expect(() =>
        updateCopy(handle.db, actor, copy.id, { body: "简".repeat(1001) }),
      ).toThrow(/最多 1000 字/);
      expect(() =>
        updateCopy(handle.db, actor, copy.id, { tags: ["一", "二", "三", "四", "五", "六"] }),
      ).toThrow(/最多 5 个标签/);
      expect(() =>
        updateCopy(handle.db, actor, copy.id, {
          images: Array.from({ length: 13 }, (_, index) => `${index}.png`),
        }),
      ).toThrow(/最多 12 张图/);
    } finally {
      handle.close();
    }
  });

  it("缺图时停在 manual，不把没图的内容交给桥接", async () => {
    const handle = openSeeded();
    try {
      const episodeId = await seedEpisode(handle.db);
      const bridge = new FakeBridge();
      const outcome = await publishEpisode(handle.db, actor, episodeId, {
        mode: "auto",
        bridge,
        visuals: async () => ({
          status: "manual",
          reason: "没有找到本机 Chrome",
          dir: "",
          contentHash: "",
          assets: [],
          coverPath: null,
          wechatCoverPath: null,
          flowPath: null,
          secondaryPath: null,
          rendered: 0,
          cards: [],
          pointCount: 0,
          review: null,
          contentPaths: [],
        }),
      });
      expect(outcome.published).toBe(0);
      expect(bridge.calls).toHaveLength(0);
      const copy = listCopies(handle.db, episodeId).find(
        (item) => item.platform === "douyin",
      )!;
      expect(copy.status).toBe("manual");
      expect(copy.error).toContain("Chrome");
    } finally {
      handle.close();
    }
  });

  it("桥接返回 manual 时记等你点发布，不写假链接", async () => {
    const handle = openSeeded();
    try {
      const episodeId = await seedEpisode(handle.db);
      const bridge = new FakeBridge();
      bridge.result = {
        ok: false,
        manual: true,
        message: "抖音登录态失效了，先运行 npm run media:login 扫码，再发。",
      };
      const outcome = await publishEpisode(handle.db, actor, episodeId, {
        mode: "auto",
        bridge,
      });
      expect(outcome.published).toBe(0);
      expect(outcome.manual).toBe(1);
      const copy = listCopies(handle.db, episodeId).find(
        (item) => item.platform === "douyin",
      )!;
      expect(copy.status).toBe("manual");
      expect(copy.externalUrl).toBeNull();
      expect(copy.error).toContain("登录态");
    } finally {
      handle.close();
    }
  });

  it("停在 manual 后不会被下一轮 tick 反复重发", async () => {
    const handle = openSeeded();
    try {
      const episodeId = await seedEpisode(handle.db);
      saveMediaSettings(handle.db, actor, { publishMode: "auto", dailyLimit: 20 });
      const bridge = new FakeBridge();
      bridge.result = { ok: false, manual: true, message: "抖音登录态失效了" };
      await publishEpisode(handle.db, actor, episodeId, { mode: "auto", bridge });
      expect(bridge.calls).toHaveLength(1);

      const again = await dispatchDueEpisodes(handle.db, actor, {
        bridge,
        now: new Date("2027-06-01T09:00:00Z"),
      });
      expect(again.dispatched).toBe(0);
      expect(bridge.calls).toHaveLength(1);
      expect(listCopies(handle.db, episodeId)[0].status).toBe("manual");
    } finally {
      handle.close();
    }
  });

  it("与自动排期串联：到点后用假桥接发出抖音图文工单", async () => {
    const handle = openSeeded();
    try {
      const episode = await createEpisode(handle.db, actor, {
        sourceKind: "free",
        title: "到点发抖音",
        topicText: "简历怎么写才能过初筛",
        bodyMarkdown: "# 到点发抖音\n\n先改最近一段经历。",
        publishAt: "2027-05-01T12:00:00.000Z",
      });
      await prepareCopies(handle.db, actor, episode.id, {
        platforms: ["douyin"],
        deps,
      });
      const copy = listCopies(handle.db, episode.id)[0];
      updateCopy(handle.db, actor, copy.id, {
        images: ["data/ops/media-assets/episodes/e1/cover.png"],
        coverPath: "data/ops/media-assets/episodes/e1/cover.png",
      });

      saveMediaSettings(handle.db, actor, { publishMode: "auto", dailyLimit: 20 });
      const bridge = new FakeBridge();
      const result = await dispatchDueEpisodes(handle.db, actor, {
        bridge,
        now: new Date("2027-05-01T13:00:00Z"),
      });

      expect(result.dispatched).toBe(1);
      expect(result.outcomes[0].published).toBe(1);
      expect(bridge.calls).toHaveLength(1);
      const job = bridge.calls[0];
      expect(job.platform).toBe("douyin");
      expect(job.title.length).toBeLessThanOrEqual(20);
      expect(job.tags.length).toBeGreaterThanOrEqual(3);
      expect(job.images[0]).toContain("cover.png");
      expect(job.autoClick).toBe(true);
      expect(listCopies(handle.db, episode.id)[0].status).toBe("published");
    } finally {
      handle.close();
    }
  });
});
