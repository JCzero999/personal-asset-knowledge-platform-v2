import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createEpisode,
  listCopies,
  prepareCopies,
} from "../../src/modules/media";
import { markdownToPlain } from "../../src/modules/media/logic/copy-service";
import { saveStructureSettings } from "../../src/modules/structure";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { structureTemplates } from "../../src/server/db/schema";

/**
 * 模板注入文案生成（ADR-091）。
 *
 * 三个平台路径都读一次 active 模板：公众号 / 抖音把组织要求放进 prompt，
 * 小红书只在有模板时走一次结构化改写；没有模板时路径与原来一致。
 */

const actor = {
  sub: "owner-structure-copy",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const bodyMarkdown = [
  "# 应届生转行简历初筛通过法",
  "",
  "先锁定一个岗位，再拆关键词，最后对照要求自查。",
  "",
  "第 1 步，抄下岗位名称和前 5 条要求。",
  "",
  "第 2 步，把要求拆成 8-15 个关键词。",
].join("\n");

const skeleton = JSON.stringify({
  version: 1,
  hook: { type: "question", note: "先问读者卡住的事" },
  sections: [
    { role: "hook", share: 0.2, note: "场景" },
    { role: "steps", share: 0.6, note: "三个动作" },
    { role: "cta", share: 0.2, note: "让读者收藏" },
  ],
  pacing: { paragraphs: 8, avgParagraphChars: 70, shortSentenceRatio: 0.4 },
  ending: { type: "call", note: "给一个具体动作" },
  imageRhythm: { count: 2, positions: ["top", "middle"] },
  titleStyle: "数字 + 结果",
});

function seedTemplate(
  handle: DatabaseHandle,
  platform: "xiaohongshu" | "douyin" | "wechat_mp",
  name: string,
  status: "draft" | "active" = "active",
) {
  const now = "2026-12-09T00:00:00.000Z";
  handle.db
    .insert(structureTemplates)
    .values({
      id: `tpl-${platform}`,
      ownerSub: actor.sub,
      platform,
      name,
      skeleton,
      tricks: JSON.stringify(["数字具体", "先场景后步骤"]),
      sourceSummary: JSON.stringify({
        platform,
        sampleTitle: "公开样本",
        url: "https://mp.weixin.qq.com/s/abc",
      }),
      status,
      origin: "ai_extracted",
      sampleBatchId: "batch",
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

async function seedEpisode(handle: DatabaseHandle): Promise<string> {
  const episode = await createEpisode(handle.db, actor, {
    sourceKind: "free",
    title: "应届生转行简历初筛通过法",
    topicText: "简历怎么写才能过初筛",
    bodyMarkdown,
  });
  return episode.id;
}

describe("结构模板注入文案生成", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("没有 active 模板时，三个平台路径不变，也不调用小红书改写", async () => {
    const calls = { wechat: 0, douyin: 0, xhs: 0 };
    const episodeId = await seedEpisode(handle);
    const result = await prepareCopies(handle.db, actor, episodeId, {
      platforms: ["xiaohongshu", "wechat_mp", "douyin"],
      deps: {
        visuals: false,
        wechatArticle: async (input) => {
          calls.wechat += 1;
          expect(input.structurePrompt ?? "").toBe("");
          return input.bodyMarkdown;
        },
        douyinCopy: async (input) => {
          calls.douyin += 1;
          expect(input.structurePrompt ?? "").toBe("");
          return { body: "抖音正文", tags: ["简历"], source: "llm", note: null };
        },
        xiaohongshuCopy: async () => {
          calls.xhs += 1;
          return { body: "不该出现", source: "llm", note: null };
        },
      },
    });

    expect(result.created).toBe(3);
    expect(calls).toEqual({ wechat: 1, douyin: 1, xhs: 0 });
    const copies = listCopies(handle.db, episodeId);
    const xhs = copies.find((copy) => copy.platform === "xiaohongshu");
    expect(xhs?.body).toBe(markdownToPlain(bodyMarkdown).slice(0, 1000));
  });

  it("有 active 模板时，公众号 / 抖音拿到组织要求，小红书走一次结构化改写", async () => {
    seedTemplate(handle, "wechat_mp", "公众号问句开场三步法");
    seedTemplate(handle, "douyin", "抖音口语三段法");
    seedTemplate(handle, "xiaohongshu", "小红书清单开场法");

    const prompts: Record<string, string> = {};
    const episodeId = await seedEpisode(handle);
    await prepareCopies(handle.db, actor, episodeId, {
      platforms: ["xiaohongshu", "wechat_mp", "douyin"],
      deps: {
        visuals: false,
        wechatArticle: async (input) => {
          prompts.wechat = input.structurePrompt ?? "";
          return input.bodyMarkdown;
        },
        douyinCopy: async (input) => {
          prompts.douyin = input.structurePrompt ?? "";
          return { body: "抖音正文", tags: ["简历"], source: "llm", note: null };
        },
        xiaohongshuCopy: async (input) => {
          prompts.xhs = input.structurePrompt;
          return {
            body: `${input.fallbackBody}（按模板重排）`,
            source: "llm",
            note: null,
          };
        },
      },
    });

    expect(prompts.wechat).toContain("公众号问句开场三步法");
    expect(prompts.douyin).toContain("抖音口语三段法");
    expect(prompts.xhs).toContain("小红书清单开场法");
    expect(prompts.wechat).toContain("组织要求");
    expect(prompts.xhs).toContain("组织要求");

    const copies = listCopies(handle.db, episodeId);
    expect(copies.find((copy) => copy.platform === "xiaohongshu")?.body).toContain(
      "按模板重排",
    );
    // 字数限制不变。
    expect(
      copies.find((copy) => copy.platform === "douyin")?.body.length,
    ).toBeLessThanOrEqual(1000);
  });

  it("总开关关闭后即使有 active 模板也不注入", async () => {
    seedTemplate(handle, "wechat_mp", "公众号问句开场三步法");
    saveStructureSettings(handle.db, actor, { enabled: false });

    let prompt: string | null = null;
    const episodeId = await seedEpisode(handle);
    await prepareCopies(handle.db, actor, episodeId, {
      platforms: ["wechat_mp"],
      deps: {
        visuals: false,
        wechatArticle: async (input) => {
          prompt = input.structurePrompt ?? "";
          return input.bodyMarkdown;
        },
      },
    });
    expect(prompt).toBe("");
  });
});
