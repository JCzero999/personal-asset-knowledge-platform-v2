import { describe, expect, it } from "vitest";

import { ValidationError } from "../../src/domain/errors";
import {
  listCopies,
  listEpisodes,
  listPublishableAssets,
  listRecentAssetPublishes,
  parseAssetPublishInput,
  publishAssetsFromSelection,
  saveMediaSettings,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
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
    return { ok: true, externalUrl: `https://example.com/${job.platform}/${job.jobId}` };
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
        { assetIds: [assetId], platforms: ["wechat_mp"], timing: "now" },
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
    }),
  );
});
