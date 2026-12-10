import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ValidationError } from "../../src/domain/errors";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand";
import {
  createCollection,
  createEpisode,
  getEpisode,
  listCollections,
  listCopies,
  markCopyPublished,
  prepareCopies,
  stripGenerationMeta,
  updateCopy,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { generatedPacks } from "../../src/server/db/schema";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const deps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
};

const markdown = [
  "# 简历第一轮就被刷，怎么改",
  "",
  "> **生成内容**：这份稿子由 AI 整理，不是个人实践笔记。",
  "> 涉及平台规则的部分请自己核实。",
  "",
  "- 生成内容标记：`generated-content`",
  "- 来源需求：简历怎么改",
  "- 生成时间：2026-12-06T00:00:00.000Z",
  "- 使用模型：test-model",
  "",
  "## 先说结论",
  "",
  "先改**最近一段经历**，再改格式。",
].join("\n");

function seedPack(handle: DatabaseHandle): void {
  const topic = createManualDemandTopic(handle.db, actor, { topicText: "简历怎么改" });
  reviewDemandTopic(handle.db, actor, topic.id, { status: "approved" });
  const now = new Date().toISOString();
  handle.db
    .insert(generatedPacks)
    .values({
      id: "pack_media_1",
      ownerSub: actor.sub,
      demandTopicId: topic.id,
      topicText: "简历怎么改",
      sourceUrl: null,
      title: "简历第一轮就被刷，怎么改",
      summary: "先改最近一段经历。",
      bodyMarkdown: markdown,
      evidence: "[]",
      model: "test-model",
      generated: true,
      generatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

describe("自媒体运营：期与平台文案", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    seedPack(handle);
  });

  afterAll(() => {
    handle.close();
  });

  it("从知识包起一期，公开正文去掉生成说明与元数据", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "pack",
      sourceId: "pack_media_1",
    });
    expect(episode.title).toBe("简历第一轮就被刷，怎么改");
    expect(episode.bodyMarkdown).toContain("先说结论");
    expect(episode.bodyMarkdown).not.toContain("生成内容");
    expect(episode.bodyMarkdown).not.toContain("使用模型");
  });

  it("stripGenerationMeta 复用出站过滤，历史公开链接与联系方式也被去掉", () => {
    const clean = stripGenerationMeta(
      [
        "# 标题",
        "",
        "正文保留。",
        "",
        "- 公开链接：https://www.bilibili.com/video/BV1xx",
        "微信号：abc12345",
      ].join("\n"),
    );
    expect(clean).toContain("正文保留。");
    expect(clean).not.toContain("公开链接");
    expect(clean).not.toContain("bilibili");
    expect(clean).not.toContain("微信号");
  });

  it("忠实整理只移除引流内容，正文要点不变", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "忠实整理测试",
      topicText: "引用链接",
      bodyMarkdown: [
        "# 忠实整理测试",
        "",
        "这段程序会读取链接数据，按步骤执行。",
        "",
        "公开链接：https://www.bilibili.com/video/BV1xx",
        "微信号：abc12345",
      ].join("\n"),
    });

    const result = await prepareCopies(handle.db, actor, episode.id, {
      divergence: "faithful",
      deps,
    });
    for (const copy of result.copies) {
      expect(copy.body).toContain("这段程序会读取链接数据，按步骤执行。");
      expect(copy.body).not.toContain("bilibili");
      expect(copy.body).not.toContain("公开链接");
      expect(copy.body).not.toContain("微信号");
    }
  });

  it("按平台生成文案：小红书截断标题、去 Markdown 记号", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "pack",
      sourceId: "pack_media_1",
    });
    const result = await prepareCopies(handle.db, actor, episode.id, { deps });
    expect(result.copies.map((item) => item.platform).sort()).toEqual([
      "douyin",
      "wechat_mp",
      "xiaohongshu",
    ]);

    const xhs = result.copies.find((item) => item.platform === "xiaohongshu")!;
    expect(xhs.title.length).toBeLessThanOrEqual(20);
    expect(xhs.body).not.toContain("**");
    expect(xhs.body).not.toContain("# 简历");
    expect(xhs.tags.length).toBeGreaterThan(0);

    const episodeAfter = getEpisode(handle.db, actor.sub, episode.id);
    expect(episodeAfter.status).toBe("ready");
  });

  it("公众号文案走真人语气生成器，小红书仍按规则截断", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "两个平台一起生成",
      topicText: "简历怎么改",
      bodyMarkdown: "# 两个平台一起生成\n\n先改最近一段经历。",
    });
    let called = false;
    const result = await prepareCopies(handle.db, actor, episode.id, {
      deps: {
        wechatArticle: async (input) => {
          called = true;
          return `## 改写后的正文\n\n${input.bodyMarkdown}`;
        },
      },
    });
    expect(called).toBe(true);
    const mp = result.copies.find((item) => item.platform === "wechat_mp")!;
    expect(mp.body).toContain("## 改写后的正文");
    const xhs = result.copies.find((item) => item.platform === "xiaohongshu")!;
    expect(xhs.body).not.toContain("##");
  });

  it("一次只生成目标平台的文案，重新生成沿用已有平台", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "pack",
      sourceId: "pack_media_1",
    });
    const first = await prepareCopies(handle.db, actor, episode.id, {
      platforms: ["xiaohongshu"],
    });
    expect(first.platforms).toEqual(["xiaohongshu"]);
    expect(first.copies.map((item) => item.platform)).toEqual(["xiaohongshu"]);

    // 不传 platforms 时沿用这一期已有的平台，不会偷偷把公众号也建出来。
    const again = await prepareCopies(handle.db, actor, episode.id);
    expect(again.copies.map((item) => item.platform)).toEqual(["xiaohongshu"]);
  });

  it("目标平台只接受已接入的图文平台，抖音图文可用、视频号仍拒绝", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "pack",
      sourceId: "pack_media_1",
    });
    await expect(
      prepareCopies(handle.db, actor, episode.id, { platforms: ["wechat_channels"] }),
    ).rejects.toThrow(ValidationError);
    await expect(
      prepareCopies(handle.db, actor, episode.id, { platforms: [] }),
    ).rejects.toThrow(/至少选择一个目标平台/);

    const douyin = await prepareCopies(handle.db, actor, episode.id, {
      platforms: ["douyin"],
      deps,
    });
    expect(douyin.platforms).toEqual(["douyin"]);
    expect(douyin.copies).toHaveLength(1);
    expect(douyin.copies[0].platform).toBe("douyin");
  });

  it("排期后文案进排队，期变已排期", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "free",
      title: "排期的一期",
      topicText: "简历怎么改",
      bodyMarkdown: "# 简历怎么改\n\n先改最近一段经历。",
      publishAt: "2027-01-01T09:00:00.000Z",
    });
    const result = await prepareCopies(handle.db, actor, episode.id, { deps });
    expect(result.copies.length).toBe(3);
    expect(result.copies.every((item) => item.status === "queued")).toBe(true);
    expect(getEpisode(handle.db, actor.sub, episode.id).status).toBe("scheduled");
  });

  it("轮播图和合集能存下来，按平台限制张数", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "pack",
      sourceId: "pack_media_1",
    });
    await prepareCopies(handle.db, actor, episode.id, { deps });
    const copies = listCopies(handle.db, episode.id);
    const xhs = copies.find((item) => item.platform === "xiaohongshu")!;

    updateCopy(handle.db, actor, xhs.id, { images: ["a.png", "b.png"] });
    expect(listCopies(handle.db, episode.id).find((item) => item.id === xhs.id)?.images).toEqual([
      "a.png",
      "b.png",
    ]);

    const collection = createCollection(handle.db, actor, {
      platform: "xiaohongshu",
      name: "简历与求职",
    });
    updateCopy(handle.db, actor, xhs.id, { collectionId: collection.id });
    expect(
      listCopies(handle.db, episode.id).find((item) => item.id === xhs.id)?.collectionId,
    ).toBe(collection.id);

    const mp = copies.find((item) => item.platform === "wechat_mp")!;
    // 公众号前两张是正文图（流程图 / 数据卡），封面单独走 coverPath。
    updateCopy(handle.db, actor, mp.id, { images: ["flow.png", "data.png"] });
    expect(
      listCopies(handle.db, episode.id).find((item) => item.id === mp.id)?.images,
    ).toEqual(["flow.png", "data.png"]);
    expect(() =>
      updateCopy(handle.db, actor, mp.id, {
        images: ["1.png", "2.png", "3.png", "4.png", "5.png", "6.png", "7.png"],
      }),
    ).toThrow(/最多 6 张/);
  });

  it("公众号新文案默认归入同名合集", async () => {
    const wechatCollection = createCollection(handle.db, actor, {
      platform: "wechat_mp",
      name: "简历与求职",
      description: "简历写法与求职记录",
    });
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "pack",
      sourceId: "pack_media_1",
    });
    // 先只建小红书，把合集挂到小红书上；再补公众号时按同名合集归集。
    const first = await prepareCopies(handle.db, actor, episode.id, {
      platforms: ["xiaohongshu"],
      deps,
    });
    const xhs = first.copies[0];
    // 前面的用例已经建过同名小红书合集，直接复用。
    const xhsCollection =
      listCollections(handle.db, actor.sub, "xiaohongshu").find(
        (item) => item.name === "简历与求职",
      ) ??
      createCollection(handle.db, actor, {
        platform: "xiaohongshu",
        name: "简历与求职",
      });
    updateCopy(handle.db, actor, xhs.id, { collectionId: xhsCollection.id });

    const result = await prepareCopies(handle.db, actor, episode.id, {
      platforms: ["xiaohongshu", "wechat_mp"],
      deps,
    });
    const mp = result.copies.find((item) => item.platform === "wechat_mp")!;
    expect(mp.collectionId).toBe(wechatCollection.id);

    const xhsAfter = result.copies.find((item) => item.platform === "xiaohongshu")!;
    expect(xhsAfter.collectionId).toBe(xhsCollection.id);
  });

  it("改文案时按平台字数拦住，发布后不能再改", async () => {
    const episode = await createEpisode(handle.db, actor, {
      sourceKind: "pack",
      sourceId: "pack_media_1",
    });
    await prepareCopies(handle.db, actor, episode.id, { deps });
    const xhs = listCopies(handle.db, episode.id).find(
      (item) => item.platform === "xiaohongshu",
    )!;

    expect(() =>
      updateCopy(handle.db, actor, xhs.id, { title: "一二三四五六七八九十一二三四五六七八九十一" }),
    ).toThrow(ValidationError);

    markCopyPublished(handle.db, actor, xhs.id, { externalUrl: "https://www.xiaohongshu.com/explore/abc" });
    expect(() => updateCopy(handle.db, actor, xhs.id, { title: "新标题" })).toThrow(
      /已发布/,
    );
  });
});
