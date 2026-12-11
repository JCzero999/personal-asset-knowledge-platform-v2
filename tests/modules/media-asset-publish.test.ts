import { describe, expect, it } from "vitest";

import { ValidationError } from "../../src/domain/errors";
import {
  createCollection,
  listCopies,
  listEpisodes,
  listPublishableAssets,
  listRecentAssetPublishes,
  parseAssetPublishInput,
  publishAssetsFromSelection,
  republishAssetCopies,
  saveMediaSettings,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
import { listAuditEvents } from "../../src/server/services/audit-service";
import { createObject } from "../../src/server/services/object-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-asset-publish",
  userId: "u-asset-publish",
  permissions: ["settings:write", "system:read"],
};

const deps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
  douyinCopy: async (input: { fallbackBody: string }) => ({
    body: input.fallbackBody,
    tags: ["简历", "求职", "转行"],
    source: "fallback" as const,
    note: null,
  }),
  visuals: false as const,
};

class FakeBridge implements MediaBridge {
  calls: PublishJob[] = [];
  fail = false;

  async publish(job: PublishJob): Promise<PublishResult> {
    this.calls.push(job);
    if (this.fail) throw new Error("桥接挂了");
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

/** 这些用例关注发布链路，不关注合集匹配；给三个平台各登记能覆盖测试主题的合集。 */
function seedCollections(db: DatabaseHandle["db"]): void {
  for (const platform of ["xiaohongshu", "wechat_mp", "douyin"] as const) {
    createCollection(db, actor, {
      platform,
      name: "简历与求职",
      description: "简历写法与求职记录",
    });
    createCollection(db, actor, {
      platform,
      name: "资产",
      description: "资产直接发布",
    });
  }
}

async function seedAsset(
  handle: DatabaseHandle,
  title: string,
  library: "internal" | "external" = "external",
  description: string | null = "先改最近一段经历，再改格式。",
): Promise<string> {
  const asset = await createObject(handle.db, actor, {
    type: "asset",
    library,
    title,
    ...(description ? { description } : {}),
  });
  return asset.id;
}

function withDb(run: (handle: DatabaseHandle) => Promise<void>): () => Promise<void> {
  return async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      seedCollections(handle.db);
      await run(handle);
    } finally {
      handle.close();
    }
  };
}

describe("选资产直接发布", () => {
  it(
    "资产 → 一期适配：标题与描述进正文，走既有文案与桥接",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "简历第一轮就被刷，怎么改");
      const bridge = new FakeBridge();

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [assetId],
          platforms: ["xiaohongshu"],
          timing: "now",
        },
        { bridge, deps },
      );

      expect(result.created).toBe(1);
      expect(result.published).toBe(1);
      expect(result.failed).toBe(0);
      expect(result.items[0].assetId).toBe(assetId);

      const episodes = listEpisodes(handle.db, actor.sub);
      expect(episodes).toHaveLength(1);
      expect(episodes[0].sourceKind).toBe("asset");
      expect(episodes[0].sourceId).toBe(assetId);

      const copies = listCopies(handle.db, episodes[0].id);
      expect(copies).toHaveLength(1);
      expect(copies[0].platform).toBe("xiaohongshu");
      expect(copies[0].status).toBe("published");
      expect(copies[0].body).toContain("先改最近一段经历");
      expect(bridge.calls).toHaveLength(1);
      expect(bridge.calls[0].platform).toBe("xiaohongshu");
    }),
  );

  it(
    "多选资产 = 多条各出一期，多平台各出一篇，不合并",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const first = await seedAsset(handle, "资产一", "external", "第一条资产的内容。");
      const second = await seedAsset(handle, "资产二", "internal", "第二条资产的内容。");
      const bridge = new FakeBridge();

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [first, second],
          platforms: ["xiaohongshu", "douyin"],
          timing: "now",
        },
        { bridge, deps },
      );

      expect(result.total).toBe(2);
      expect(result.created).toBe(2);
      expect(result.published).toBe(4);
      expect(result.items).toHaveLength(2);
      expect(result.items.every((item) => item.copies.length === 2)).toBe(true);

      const episodes = listEpisodes(handle.db, actor.sub);
      expect(episodes).toHaveLength(2);
      expect(new Set(episodes.map((episode) => episode.sourceId))).toEqual(
        new Set([first, second]),
      );
      expect(bridge.calls).toHaveLength(4);
    }),
  );

  it(
    "排期只写 publishAt，不调桥接；文案排队、期已排期",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "排期资产");
      const bridge = new FakeBridge();
      const now = new Date(2026, 11, 20, 10, 0, 0);
      const publishAt = new Date(2026, 11, 21, 20, 0, 0).toISOString();

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [assetId],
          platforms: ["xiaohongshu"],
          timing: "schedule",
          publishAt,
        },
        { bridge, deps, now },
      );

      expect(result.timing).toBe("schedule");
      expect(result.items[0].status).toBe("scheduled");
      expect(bridge.calls).toHaveLength(0);

      const [episode] = listEpisodes(handle.db, actor.sub);
      expect(episode.status).toBe("scheduled");
      expect(episode.publishAt).toBe(publishAt);
      expect(listCopies(handle.db, episode.id).every((copy) => copy.status === "queued")).toBe(
        true,
      );
    }),
  );

  it(
    "桥接失败只记 failed，不伪造成功；整批继续处理后面的资产",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "会失败的资产");
      const bridge = new FakeBridge();
      bridge.fail = true;

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        { assetIds: [assetId], platforms: ["xiaohongshu"], timing: "now" },
        { bridge, deps },
      );

      expect(result.failed).toBe(1);
      expect(result.published).toBe(0);
      expect(listCopies(handle.db, result.items[0].episodeId as string)[0].status).toBe(
        "failed",
      );
    }),
  );

  it(
    "auto 但没配桥接时退回 manual，不写假链接",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "没桥接的资产");

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        { assetIds: [assetId], platforms: ["xiaohongshu"], timing: "now" },
        { bridge: null, deps },
      );

      expect(result.manual).toBe(1);
      expect(result.published).toBe(0);
      const copies = listCopies(handle.db, result.items[0].episodeId as string);
      expect(copies[0].status).toBe("manual");
      expect(copies[0].externalUrl).toBeNull();
    }),
  );

  it(
    "只选中的平台出文案；公众号仍停在发表前",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "公众号资产");
      const bridge = new FakeBridge();

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [assetId],
          platforms: ["wechat_mp"],
          timing: "now",
          divergence: "creative",
        },
        { bridge, deps: { ...deps, wechatArticle: async () => "改写后的公众号正文" } },
      );

      const copies = listCopies(handle.db, result.items[0].episodeId as string);
      expect(copies).toHaveLength(1);
      expect(copies[0].platform).toBe("wechat_mp");
      expect(copies[0].body).toBe("改写后的公众号正文");
      expect(bridge.calls[0].autoClick).toBe(true);
      expect(bridge.calls[0].platform).toBe("wechat_mp");
    }),
  );

  it(
    "单条资产不存在时只记该条失败，其它资产照常发布",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "正常资产");
      const bridge = new FakeBridge();

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: ["01MISSINGASSET", assetId],
          platforms: ["xiaohongshu"],
          timing: "now",
        },
        { bridge, deps },
      );

      expect(result.total).toBe(2);
      expect(result.items[0].status).toBe("failed");
      expect(result.items[0].reason).toContain("不存在");
      expect(result.items[1].status).toBe("published");
      expect(result.published).toBe(1);
    }),
  );

  it("输入校验：必须显式选平台，排期必须有未来时间", () => {
    const now = new Date("2026-12-20T10:00:00.000Z");
    expect(() => parseAssetPublishInput({ assetIds: ["a"], timing: "now" }, now)).toThrow(
      ValidationError,
    );
    expect(() =>
      parseAssetPublishInput(
        { assetIds: ["a"], platforms: ["xiaohongshu"], timing: "schedule" },
        now,
      ),
    ).toThrow(ValidationError);
    expect(() =>
      parseAssetPublishInput(
        {
          assetIds: ["a"],
          platforms: ["xiaohongshu"],
          timing: "schedule",
          publishAt: "2026-12-19T10:00:00.000Z",
        },
        now,
      ),
    ).toThrow(ValidationError);
    expect(() =>
      parseAssetPublishInput(
        { assetIds: [], platforms: ["xiaohongshu"], timing: "now" },
        now,
      ),
    ).toThrow(ValidationError);
  });

  it(
    "内外库都能列出，关键字与库别筛选生效；最近提交直接读发布记录",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const external = await seedAsset(handle, "外库简历资产", "external", "外部内容。");
      const internal = await seedAsset(handle, "内库求职资产", "internal", "内部内容。");
      const bridge = new FakeBridge();

      const all = await listPublishableAssets(handle.db, actor.sub);
      expect(all.map((item) => item.id).sort()).toEqual([external, internal].sort());

      const internalOnly = await listPublishableAssets(handle.db, actor.sub, {
        library: "internal",
      });
      expect(internalOnly.map((item) => item.id)).toEqual([internal]);

      const searched = await listPublishableAssets(handle.db, actor.sub, {
        search: "简历",
      });
      expect(searched.map((item) => item.id)).toEqual([external]);

      await publishAssetsFromSelection(
        handle.db,
        actor,
        { assetIds: [external], platforms: ["xiaohongshu"], timing: "now" },
        { bridge, deps },
      );

      const recent = listRecentAssetPublishes(handle.db, actor.sub);
      expect(recent).toHaveLength(1);
      expect(recent[0].assetTitle).toBe("外库简历资产");
      expect(recent[0].platform).toBe("xiaohongshu");
      expect(recent[0].status).toBe("published");
      expect(recent[0].externalUrl).toContain("https://example.com/xiaohongshu/");
      expect(recent[0].divergence).toBe("faithful");
    }),
  );

  it(
    "忠实整理是默认：不调用模型，原文全部要点都在，不新增观点",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const original = [
        "要点一：先改最近一段经历，写清楚你做了什么。",
        "要点二：再把格式收紧到一页。",
        "要点三：最后核对数字，别把 8 条写成 6 条。",
      ].join("\n\n");
      const assetId = await seedAsset(handle, "知识型资产", "external", original);
      const bridge = new FakeBridge();
      const failIfCalled = async () => {
        throw new Error("忠实整理不应调用模型");
      };

      const result = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [assetId],
          platforms: ["xiaohongshu", "douyin", "wechat_mp"],
          timing: "now",
          // 不传 divergence：发布页默认必须是忠实整理。
        },
        {
          bridge,
          deps: {
            wechatArticle: failIfCalled,
            douyinCopy: failIfCalled,
            xiaohongshuCopy: failIfCalled,
            visuals: false,
          },
        },
      );

      expect(result.published).toBe(3);
      const copies = listCopies(handle.db, result.items[0].episodeId as string);
      expect(copies).toHaveLength(3);
      for (const copy of copies) {
        expect(copy.divergence).toBe("faithful");
        // 原文三段全部保留，不因模型改写被合并或删掉。
        for (const line of original.split("\n\n")) {
          expect(copy.body).toContain(line);
        }
        // 不新增原稿没有的观点。
        expect(copy.body).not.toContain("要点四");
      }
    }),
  );

  it(
    "轻度润色与发散创作会把档位传进生成器，并持久化到发布记录",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "润色资产");
      const seen: string[] = [];
      const bridge = new FakeBridge();

      await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [assetId],
          platforms: ["wechat_mp"],
          timing: "now",
          divergence: "polish",
        },
        {
          bridge,
          deps: {
            wechatArticle: async (input) => {
              seen.push(input.divergence ?? "none");
              return "润色后的正文";
            },
            visuals: false,
          },
        },
      );

      const copies = listCopies(
        handle.db,
        listEpisodes(handle.db, actor.sub)[0].id,
      );
      expect(seen).toEqual(["polish"]);
      expect(copies[0].divergence).toBe("polish");
      expect(copies[0].body).toBe("润色后的正文");
    }),
  );

  it(
    "按渠道重发：只重试选中的发布记录，另一渠道不动，并留审计",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "重发资产");
      const bridge = new FakeBridge();
      bridge.fail = true;

      const first = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [assetId],
          platforms: ["xiaohongshu", "douyin"],
          timing: "now",
        },
        { bridge, deps },
      );
      const episodeId = first.items[0].episodeId as string;
      const before = listCopies(handle.db, episodeId);
      const xhs = before.find((copy) => copy.platform === "xiaohongshu")!;
      const douyin = before.find((copy) => copy.platform === "douyin")!;
      expect(before.every((copy) => copy.status === "failed")).toBe(true);

      bridge.fail = false;
      const result = await republishAssetCopies(
        handle.db,
        actor,
        { copyId: xhs.id, channel: "xiaohongshu" },
        { bridge, deps },
      );

      expect(result.total).toBe(1);
      expect(result.published).toBe(1);
      const after = listCopies(handle.db, episodeId);
      const xhsAfter = after.find((copy) => copy.id === xhs.id)!;
      const douyinAfter = after.find((copy) => copy.id === douyin.id)!;
      // 同一条记录、同一个发散度，不新建期也不重新生成文案。
      expect(xhsAfter.id).toBe(xhs.id);
      expect(xhsAfter.body).toBe(xhs.body);
      expect(xhsAfter.divergence).toBe("faithful");
      expect(xhsAfter.status).toBe("published");
      expect(douyinAfter.status).toBe("failed");

      const audit = listAuditEvents(handle.db, { action: "media.copy.republish" });
      expect(audit.items.length).toBeGreaterThan(0);
      expect(audit.items[0].targetId).toBe(xhs.id);
    }),
  );

  it(
    "重发全部失败：只收失败记录，逐条复用原发布链路",
    withDb(async (handle) => {
      saveMediaSettings(handle.db, actor, { publishMode: "auto" });
      const assetId = await seedAsset(handle, "全部重发资产");
      const bridge = new FakeBridge();
      bridge.fail = true;

      const first = await publishAssetsFromSelection(
        handle.db,
        actor,
        {
          assetIds: [assetId],
          platforms: ["xiaohongshu", "wechat_mp"],
          timing: "now",
        },
        { bridge, deps },
      );
      const episodeId = first.items[0].episodeId as string;
      expect(listCopies(handle.db, episodeId).every((copy) => copy.status === "failed")).toBe(
        true,
      );

      bridge.fail = false;
      const result = await republishAssetCopies(
        handle.db,
        actor,
        { allFailed: true },
        { bridge, deps },
      );

      expect(result.total).toBe(2);
      expect(result.published).toBe(2);
      expect(
        listCopies(handle.db, episodeId).every((copy) => copy.status === "published"),
      ).toBe(true);
    }),
  );
});
