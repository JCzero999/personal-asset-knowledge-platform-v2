import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createCollection,
  createEpisode,
  dispatchDueEpisodes,
  listCollections,
  listCopies,
  prepareCopies,
  republishAssetCopies,
  updateCopy,
  publishEpisode,
  saveMediaSettings,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
import { PUBLISH_UNKNOWN_PREFIX } from "../../src/modules/media/logic/publish-agent";
import {
  CONTENT_MANAGEMENT_MATCH_MIN,
  buildContentManagementResult,
  matchCollectionForCopy,
  mergeContentManagement,
} from "../../src/modules/media/logic/content-management";
import { listAuditEvents } from "../../src/server/services/audit-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const deps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
};

const COLLECTION_NAME = "简历与求职";
const COLLECTION_DESCRIPTION = "简历写法与求职记录";

function seedCollections(db: DatabaseHandle["db"]): void {
  for (const platform of ["xiaohongshu", "wechat_mp", "douyin"] as const) {
    createCollection(db, actor, {
      platform,
      name: COLLECTION_NAME,
      description: COLLECTION_DESCRIPTION,
    });
  }
}

class FakeBridge implements MediaBridge {
  calls: PublishJob[] = [];
  fail = false;
  unknown = false;
  manual = false;
  manualMessage = "已填好，停在发布按钮前，请在页面里点发布；发完回来点「登记已发布」填链接。";

  async publish(job: PublishJob): Promise<PublishResult> {
    this.calls.push(job);
    if (this.fail) throw new Error("桥接挂了");
    if (this.unknown) {
      return {
        ok: true,
        manual: true,
        publishState: "unknown",
        message: `${PUBLISH_UNKNOWN_PREFIX}：已提交，但 60 秒内没看到成功信号`,
        contentManagement: {
          collectionName: job.collectionName,
          collectionId: job.collectionId,
          collectionSelected: Boolean(job.collectionName),
          filledFields: ["标题", "正文", "图片", "话题", "合集"],
          missingFields: ["地点"],
          notes: [],
          topicCount: job.tags.length,
          topics: job.tags,
        },
      };
    }
    if (this.manual) {
      return {
        ok: true,
        manual: true,
        draft: true,
        message: this.manualMessage,
        contentManagement: {
          collectionName: job.collectionName,
          collectionId: job.collectionId,
          collectionSelected: Boolean(job.collectionName),
          filledFields: ["标题", "正文", "图片", "话题", "合集"],
          missingFields: ["地点"],
          notes: [],
          topicCount: job.tags.length,
          topics: job.tags,
        },
      };
    }
    return { ok: true, externalUrl: `https://example.com/${job.platform}/${job.jobId}` };
  }
}

async function seedEpisode(handle: DatabaseHandle, title: string): Promise<string> {
  const episode = await createEpisode(handle.db, actor, {
    sourceKind: "free",
    title,
    topicText: "简历怎么改",
    bodyMarkdown: "# 简历怎么改\n\n先改最近一段经历。",
  });
  await prepareCopies(handle.db, actor, episode.id, { deps });
  return episode.id;
}

describe("自媒体发布", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    // 每个平台都登记同一内容线的合集；内容管理按标题 / 主题匹配到它。
    seedCollections(handle.db);
  });

  afterAll(() => {
    handle.close();
  });

  it("manual 模式只准备，不调桥接", async () => {
    const episodeId = await seedEpisode(handle, "手动模式");
    const bridge = new FakeBridge();
    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "manual",
      bridge,
    });
    expect(outcome.mode).toBe("manual");
    expect(bridge.calls).toHaveLength(0);
    expect(listCopies(handle.db, episodeId).every((item) => item.status === "manual")).toBe(true);
  });

  it("auto 模式交给桥接，成功后各自记链接", async () => {
    const episodeId = await seedEpisode(handle, "自动模式");
    const bridge = new FakeBridge();
    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "auto",
      bridge,
    });
    expect(outcome.published).toBe(3);
    expect(bridge.calls).toHaveLength(3);
    const copies = listCopies(handle.db, episodeId);
    expect(copies.every((item) => item.status === "published")).toBe(true);
    expect(copies.every((item) => Boolean(item.externalUrl))).toBe(true);
  });

  it("发布前统一过滤旧文案里的链接与微信号，并写审计", async () => {
    const episodeId = await seedEpisode(handle, "旧文案过滤");
    const xhs = listCopies(handle.db, episodeId).find(
      (item) => item.platform === "xiaohongshu",
    )!;
    // 模拟旧库里已经存下的、带站外链接与联系方式的文案。
    updateCopy(handle.db, actor, xhs.id, {
      body: "先改最近一段经历。\n\n公开链接：https://www.bilibili.com/video/BV1xx\n微信号：abc12345",
    });

    const bridge = new FakeBridge();
    await publishEpisode(handle.db, actor, episodeId, {
      mode: "auto",
      bridge,
      now: new Date("2027-05-01T09:00:00Z"),
    });

    const job = bridge.calls.find((item) => item.platform === "xiaohongshu")!;
    expect(job.body).toContain("先改最近一段经历。");
    expect(job.body).not.toContain("bilibili");
    expect(job.body).not.toContain("公开链接");
    expect(job.body).not.toContain("微信号");
    expect(
      listAuditEvents(handle.db, { action: "media.publish.sanitized" }).items.length,
    ).toBeGreaterThan(0);
  });

  it("公众号发布带上合集名，并补写文案的合集链接", async () => {
    const collection = listCollections(handle.db, actor.sub, "wechat_mp").find(
      (item) => item.name === COLLECTION_NAME,
    )!;
    const episodeId = await seedEpisode(handle, "带合集发布");
    const mp = listCopies(handle.db, episodeId).find(
      (item) => item.platform === "wechat_mp",
    )!;
    // 模拟历史文案没有合集链接：发布时应按该平台唯一合集补上。
    updateCopy(handle.db, actor, mp.id, { collectionId: null });

    const bridge = new FakeBridge();
    await publishEpisode(handle.db, actor, episodeId, {
      mode: "auto",
      bridge,
    });

    const job = bridge.calls.find((item) => item.platform === "wechat_mp")!;
    expect(job.collectionId).toBe(collection.id);
    expect(job.collectionName).toBe("简历与求职");
    expect(job.collectionDescription).toBe("简历写法与求职记录");
    expect(
      listCopies(handle.db, episodeId).find((item) => item.platform === "wechat_mp")
        ?.collectionId,
    ).toBe(collection.id);
  });

  it("桥接失败只记 failed，不伪造成功", async () => {
    const episodeId = await seedEpisode(handle, "失败模式");
    const bridge = new FakeBridge();
    bridge.fail = true;
    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "auto",
      bridge,
    });
    expect(outcome.failed).toBe(3);
    expect(listCopies(handle.db, episodeId).every((item) => item.status === "failed")).toBe(true);
  });

  it("提交后没看到成功信号时记结果未知，按渠道重发前要求先查是否已发", async () => {
    saveMediaSettings(handle.db, actor, { publishMode: "auto", dailyLimit: 20 });
    const episodeId = await seedEpisode(handle, "结果未知");
    const bridge = new FakeBridge();
    bridge.unknown = true;

    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "auto",
      bridge,
    });
    expect(outcome.published).toBe(0);
    expect(outcome.manual).toBe(3);
    const copies = listCopies(handle.db, episodeId);
    expect(copies.every((item) => item.status === "manual")).toBe(true);
    // 状态不冒充成功或失败；说明以固定前缀进发布记录，便于人确认。
    expect(copies.every((item) => item.error?.startsWith(PUBLISH_UNKNOWN_PREFIX))).toBe(true);
    expect(listAuditEvents(handle.db, { action: "media.publish.unknown" }).items).toHaveLength(3);

    bridge.unknown = false;
    bridge.calls = [];
    const xhs = copies.find((item) => item.platform === "xiaohongshu")!;
    const result = await republishAssetCopies(
      handle.db,
      actor,
      { copyId: xhs.id, channel: "xiaohongshu" },
      { bridge, deps: { visuals: false } },
    );

    expect(result.published).toBe(1);
    expect(bridge.calls).toHaveLength(1);
    // 重发时把「上次结果未知」带给桥接：先查平台是否已有同标题内容。
    expect(bridge.calls[0].precheckExisting).toBe(true);
    expect(
      listCopies(handle.db, episodeId).find((item) => item.id === xhs.id)?.status,
    ).toBe("published");
  });

  it("auto 但没配桥接时退回 manual，并说明原因", async () => {
    const episodeId = await seedEpisode(handle, "没桥接");
    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "auto",
      bridge: null,
    });
    expect(outcome.mode).toBe("manual");
    expect(outcome.reason ?? "").toContain("本机桥接");
  });

  it("正文加标签不超过平台上限", async () => {
    const episodeId = await seedEpisode(handle, "正文上限");
    const copy = listCopies(handle.db, episodeId).find(
      (item) => item.platform === "xiaohongshu",
    )!;
    updateCopy(handle.db, actor, copy.id, {
      body: "简".repeat(990),
      tags: ["简历", "应届生", "求职", "转行", "修改"],
    });
    const bridge = new FakeBridge();
    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "auto",
      bridge,
      now: new Date("2027-02-01T09:00:00Z"),
    });
    expect(outcome.published).toBe(3);
    const job = bridge.calls.find((item) => item.platform === "xiaohongshu")!;
    const suffix = job.tags.length > 0 ? "\n\n" + job.tags.map((tag) => "#" + tag).join(" ") : "";
    expect(job.body.length + suffix.length).toBeLessThanOrEqual(1000);
  });

  it("排期的期到点后由 auto 调度发出排队文案", async () => {
    const fresh = openDatabase({ file: ":memory:" });
    try {
      seedCollections(fresh.db);
      const episode = await createEpisode(fresh.db, actor, {
        sourceKind: "free",
        title: "排队发布",
        topicText: "简历怎么改",
        bodyMarkdown: "# 简历怎么改\n\n先改最近一段经历。",
        publishAt: "2027-03-01T08:00:00.000Z",
      });
      await prepareCopies(fresh.db, actor, episode.id, { deps });
      expect(listCopies(fresh.db, episode.id).every((item) => item.status === "queued")).toBe(
        true,
      );

      saveMediaSettings(fresh.db, actor, { publishMode: "auto", dailyLimit: 20 });
      const bridge = new FakeBridge();
      const result = await dispatchDueEpisodes(fresh.db, actor, {
        bridge,
        now: new Date("2027-03-01T09:00:00Z"),
      });

      expect(result.dispatched).toBe(1);
      expect(result.outcomes[0].published).toBe(3);
      expect(bridge.calls).toHaveLength(3);
      expect(
        listCopies(fresh.db, episode.id).every((item) => item.status === "published"),
      ).toBe(true);
    } finally {
      fresh.close();
    }
  });

  it("每日上限到了就跳过，不连发", async () => {
    saveMediaSettings(handle.db, actor, { publishMode: "auto", dailyLimit: 1 });
    const first = await seedEpisode(handle, "上限一");
    const second = await seedEpisode(handle, "上限二");
    const bridge = new FakeBridge();
    const firstOutcome = await publishEpisode(handle.db, actor, first, {
      mode: "auto",
      bridge,
      now: new Date("2027-01-01T09:00:00Z"),
    });
    expect(firstOutcome.published).toBe(3);

    const secondOutcome = await publishEpisode(handle.db, actor, second, {
      mode: "auto",
      bridge,
      now: new Date("2027-01-01T10:00:00Z"),
    });
    expect(secondOutcome.skipped).toBe(3);
    expect(secondOutcome.reason ?? "").toContain("每日上限");
  });

  it("发布设置为 manual 时默认走 draft：只填不点，文案停在发布按钮前", async () => {
    saveMediaSettings(handle.db, actor, { publishMode: "manual", dailyLimit: 20 });
    const episodeId = await seedEpisode(handle, "默认草稿");
    const bridge = new FakeBridge();
    bridge.manual = true;

    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      bridge,
      now: new Date("2027-07-01T09:00:00Z"),
    });

    expect(outcome.mode).toBe("draft");
    expect(outcome.published).toBe(0);
    expect(outcome.manual).toBe(3);
    expect(bridge.calls).toHaveLength(3);
    expect(bridge.calls.every((job) => job.autoClick === false && job.mode === "draft")).toBe(
      true,
    );
    const copies = listCopies(handle.db, episodeId);
    expect(copies.every((copy) => copy.status === "manual")).toBe(true);
    expect(copies.every((copy) => copy.error?.includes("停在发布按钮前"))).toBe(true);
    expect(copies.every((copy) => copy.externalUrl === null && copy.publishedAt === null)).toBe(
      true,
    );
  });

  it("draft 模式即使桥接回了成功信号也不冒充已发布", async () => {
    saveMediaSettings(handle.db, actor, { publishMode: "manual", dailyLimit: 20 });
    const episodeId = await seedEpisode(handle, "草稿成功信号");
    const bridge = new FakeBridge();
    // 真实草稿模式不会点发布；这里用假桥接模拟「返回了不该有的成功信号」。

    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "draft",
      bridge,
      now: new Date("2027-07-02T09:00:00Z"),
    });

    expect(outcome.published).toBe(0);
    expect(outcome.manual).toBe(3);
    const copies = listCopies(handle.db, episodeId);
    expect(copies.every((copy) => copy.status === "manual")).toBe(true);
    expect(copies.every((copy) => copy.publishedAt === null)).toBe(true);
  });

  it("draft 但没配桥接时退回 manual，并说明原因", async () => {
    saveMediaSettings(handle.db, actor, { publishMode: "manual", dailyLimit: 20 });
    const episodeId = await seedEpisode(handle, "草稿没桥接");
    const outcome = await publishEpisode(handle.db, actor, episodeId, {
      mode: "draft",
      bridge: null,
    });
    expect(outcome.mode).toBe("manual");
    expect(outcome.reason ?? "").toContain("本机桥接");
  });

  it("manual 设置下运营循环绝不自动调用 auto 模式", async () => {
    const fresh = openDatabase({ file: ":memory:" });
    try {
      seedCollections(fresh.db);
      saveMediaSettings(fresh.db, actor, { publishMode: "manual", dailyLimit: 20 });
      const episode = await createEpisode(fresh.db, actor, {
        sourceKind: "free",
        title: "手动不调度",
        topicText: "简历怎么改",
        bodyMarkdown: "# 手动不调度\n\n先改最近一段经历。",
        publishAt: "2027-08-01T08:00:00.000Z",
      });
      await prepareCopies(fresh.db, actor, episode.id, { deps });
      const bridge = new FakeBridge();
      const result = await dispatchDueEpisodes(fresh.db, actor, {
        bridge,
        now: new Date("2027-08-01T09:00:00Z"),
      });
      expect(result.dispatched).toBe(0);
      expect(bridge.calls).toHaveLength(0);
      expect(listCopies(fresh.db, episode.id).every((item) => item.status === "queued")).toBe(
        true,
      );
    } finally {
      fresh.close();
    }
  });
});

describe("发布前内容管理", () => {
  function withCollections(): DatabaseHandle {
    const handle = openDatabase({ file: ":memory:" });
    seedCollections(handle.db);
    return handle;
  }

  it("按标题 / 主题匹配到合集，并写进发布记录", async () => {
    const db = withCollections();
    try {
      const episodeId = await seedEpisode(db, "简历怎么改");
      const bridge = new FakeBridge();
      bridge.manual = true;

      await publishEpisode(db.db, actor, episodeId, { mode: "draft", bridge });

      const job = bridge.calls.find((item) => item.platform === "xiaohongshu")!;
      expect(job.collectionName).toBe(COLLECTION_NAME);
      expect(job.collectionId).toBeTruthy();
      expect(job.mode).toBe("draft");

      const copy = listCopies(db.db, episodeId).find(
        (item) => item.platform === "xiaohongshu",
      )!;
      expect(copy.collectionId).toBe(job.collectionId);
      expect(copy.status).toBe("manual");
      expect(copy.contentManagement?.collectionName).toBe(COLLECTION_NAME);
      expect(copy.contentManagement?.collectionSelected).toBe(true);
      expect(copy.contentManagement?.filledFields).toEqual(
        expect.arrayContaining(["标题", "正文", "图片", "话题", "合集"]),
      );
      expect(copy.contentManagement?.missingFields).toContain("地点");
      expect(copy.contentManagement?.topicCount).toBe(job.tags.length);
      expect(copy.error ?? "").toContain("合集已选");
    } finally {
      db.close();
    }
  });

  it("平台没有合集时不编造，停在发布按钮前并写清登记入口", async () => {
    const db = openDatabase({ file: ":memory:" });
    try {
      const episodeId = await seedEpisode(db, "没有合集");
      const bridge = new FakeBridge();

      const outcome = await publishEpisode(db.db, actor, episodeId, {
        mode: "auto",
        bridge,
      });

      expect(outcome.published).toBe(0);
      expect(outcome.manual).toBe(3);
      const job = bridge.calls.find((item) => item.platform === "douyin")!;
      expect(job.collectionId).toBeNull();
      expect(job.collectionName).toBeNull();
      // 合集缺失时即使策略是 auto，也只推草稿、不点发布。
      expect(job.autoClick).toBe(false);
      expect(job.mode).toBe("draft");

      const copy = listCopies(db.db, episodeId).find(
        (item) => item.platform === "douyin",
      )!;
      expect(copy.status).toBe("manual");
      expect(copy.collectionId).toBeNull();
      expect(copy.publishedAt).toBeNull();
      expect(copy.contentManagement?.collectionName).toBeNull();
      expect(copy.contentManagement?.collectionSelected).toBe(false);
      expect(copy.contentManagement?.missingFields).toContain("合集");
      const notes = (copy.contentManagement?.notes ?? []).join(" ");
      expect(notes).toContain("合集缺失");
      expect(notes).toContain("/api/admin/media/collections");
      expect(copy.error ?? "").toContain("合集缺失");
    } finally {
      db.close();
    }
  });

  it("只有不相关合集时也不硬选", async () => {
    const db = openDatabase({ file: ":memory:" });
    try {
      createCollection(db.db, actor, {
        platform: "xiaohongshu",
        name: "生活日常",
        description: "日常记录",
      });
      const episodeId = await seedEpisode(db, "简历怎么改");
      const bridge = new FakeBridge();
      bridge.manual = true;

      await publishEpisode(db.db, actor, episodeId, { mode: "draft", bridge });

      const job = bridge.calls.find((item) => item.platform === "xiaohongshu")!;
      expect(job.collectionId).toBeNull();
      expect(job.collectionName).toBeNull();
      const copy = listCopies(db.db, episodeId).find(
        (item) => item.platform === "xiaohongshu",
      )!;
      expect(copy.collectionId).toBeNull();
      expect((copy.contentManagement?.notes ?? []).join(" ")).toContain("合集缺失");
    } finally {
      db.close();
    }
  });

  it("合集匹配：命中、无关、空列表与同分不猜", () => {
    const candidates = [
      { id: "a", name: COLLECTION_NAME, description: COLLECTION_DESCRIPTION },
      { id: "b", name: "生活日常", description: "日常记录" },
    ];
    const hit = matchCollectionForCopy(candidates, {
      title: "简历怎么改",
      topicText: "简历怎么改",
      tags: ["简历修改"],
    });
    expect(hit.collection?.name).toBe(COLLECTION_NAME);
    expect(hit.score).toBeGreaterThanOrEqual(CONTENT_MANAGEMENT_MATCH_MIN);

    const miss = matchCollectionForCopy([candidates[1]], {
      title: "简历怎么改",
      topicText: "简历怎么改",
      tags: [],
    });
    expect(miss.collection).toBeNull();
    expect(miss.reason).toBe("no-match");

    const empty = matchCollectionForCopy([], { title: "简历", tags: [] });
    expect(empty.reason).toBe("no-collections");

    const ambiguous = matchCollectionForCopy(
      [
        { id: "x", name: "简历甲", description: null },
        { id: "y", name: "简历乙", description: null },
      ],
      { title: "简历", topicText: "简历", tags: [] },
    );
    expect(ambiguous.collection).toBeNull();
    expect(ambiguous.reason).toBe("ambiguous");
  });

  it("字段补齐映射：素材能填的写已补，地点 / 原创声明留空", () => {
    const result = buildContentManagementResult({
      platform: "xiaohongshu",
      title: "简历怎么改",
      body: "先改最近一段经历。",
      tags: ["简历", "求职"],
      hasMedia: true,
      collectionName: COLLECTION_NAME,
      collectionSelected: true,
    });
    expect(result.filledFields).toEqual(
      expect.arrayContaining(["标题", "正文", "图片", "话题", "合集"]),
    );
    expect(result.missingFields).toEqual(
      expect.arrayContaining(["地点", "原创声明"]),
    );
    expect(result.topicCount).toBe(2);
    expect(result.notes).toContain(`合集已选：${COLLECTION_NAME}`);
    expect(result.notes.join(" ")).toContain("地点：素材里没有真实地点");
  });

  it("页面没选上合集时，不因为服务端匹配到就冒充已选", () => {
    const planned = buildContentManagementResult(
      {
        platform: "xiaohongshu",
        title: "简历怎么改",
        body: "正文",
        tags: ["简历"],
        hasMedia: true,
        collectionName: COLLECTION_NAME,
        collectionSelected: false,
      },
      { plannedCollection: true },
    );
    const merged = mergeContentManagement(planned, {
      collectionName: COLLECTION_NAME,
      collectionSelected: false,
      notes: ["合集没选上：页面上没有同名选项"],
    });
    expect(merged.collectionSelected).toBe(false);
    expect(merged.missingFields).toContain("合集");
    expect(merged.notes.join(" ")).toContain("合集未选中");
  });
});
