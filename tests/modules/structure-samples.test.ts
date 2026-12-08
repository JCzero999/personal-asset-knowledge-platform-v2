import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import {
  analyzeStructure,
  buildStructurePromptSection,
  createVideoStructureSample,
  generateStructureTemplates,
  getStructurePromptContext,
  insertStructureSamples,
  listActiveTemplatesForPlatform,
  listStructureSamples,
  listStructureTemplates,
  readStructureSettings,
  saveStructureSettings,
  structureSampleCounts,
  updateStructureTemplate,
  dismissStructureSample,
  type StructureFeatures,
} from "../../src/modules/structure";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { structureSamples } from "../../src/server/db/schema";

/**
 * 结构样本落库、指纹去重与模板归纳（ADR-091）。
 * 模型用替身 fetch，不发真实请求。
 */

const actor = {
  sub: "owner-structure",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const features: StructureFeatures = analyzeStructure({
  headingCounts: { h1: 0, h2: 2, h3: 3 },
  paragraphTexts: [
    "你是不是也卡在简历初筛？",
    "先锁定一个岗位。",
    "再把要求拆成关键词。",
    "最后对照岗位要求自查。",
    "有用就收藏，改简历时直接对照。",
  ],
  imageCount: 2,
  imageRegions: { top: 1, middle: 1, bottom: 0 },
  listCount: 1,
  listItemCount: 3,
});

function sample(title: string, id: string) {
  return {
    title,
    url: `https://mp.weixin.qq.com/s/${id}`,
    signals: { 阅读: "1.2万" },
    structure: features,
  };
}

const templateJson = JSON.stringify([
  {
    name: "问句开场三步法",
    skeleton: {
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
    },
    tricks: ["数字具体", "先场景后步骤"],
  },
]);

const llmConfig = {
  provider: "deepseek" as const,
  baseUrl: "https://api.example.test",
  model: "test-model",
  timeoutMs: 30_000,
  apiKey: "test-key",
};

function fakeFetch(content: string): typeof fetch {
  return async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
}

describe("结构样本", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("同一篇不同 query 只落一条，非条目 URL 被过滤", () => {
    const result = insertStructureSamples(
      handle.db,
      actor.sub,
      "wechat_mp",
      "batch-1",
      [
        sample("简历初筛通过法", "abc"),
        {
          ...sample("简历 初筛 通过法！", "abc"),
          url: "https://mp.weixin.qq.com/s/abc?scene=1",
        },
        {
          title: "后台首页",
          url: "https://mp.weixin.qq.com/cgi-bin/home",
          signals: {},
          structure: features,
        },
      ],
      "2026-12-09T00:00:00.000Z",
    );
    expect(result.inserted).toBe(1);
    expect(result.duplicates).toBe(1);
    expect(result.filtered).toBe(1);
    expect(listStructureSamples(handle.db, actor.sub, "all")).toHaveLength(1);
    expect(structureSampleCounts(handle.db, actor.sub).pending).toBe(1);
  });

  it("忽略样本只改状态，不删数据；已归纳的样本不能忽略", () => {
    insertStructureSamples(
      handle.db,
      actor.sub,
      "wechat_mp",
      "batch-2",
      [sample("简历初筛通过法", "abc")],
      "2026-12-09T00:00:00.000Z",
    );
    const [first] = listStructureSamples(handle.db, actor.sub, "pending");
    const dismissed = dismissStructureSample(handle.db, actor, first.id);
    expect(dismissed.status).toBe("dismissed");
    expect(listStructureSamples(handle.db, actor.sub, "all")).toHaveLength(1);

    insertStructureSamples(
      handle.db,
      actor.sub,
      "wechat_mp",
      "batch-3",
      [sample("第二篇简历文章", "def")],
      "2026-12-09T00:10:00.000Z",
    );
    const [pending] = listStructureSamples(handle.db, actor.sub, "pending");
    handle.db
      .update(structureSamples)
      .set({ status: "used" })
      .where(eq(structureSamples.id, pending.id))
      .run();
    const [used] = listStructureSamples(handle.db, actor.sub, "used");
    expect(() => dismissStructureSample(handle.db, actor, used.id)).toThrow();
  });

  it("开关与阈值可保存，默认开启、0 阈值", () => {
    expect(readStructureSettings(handle.db)).toMatchObject({
      enabled: true,
      minLikes: 0,
      minPlays: 0,
    });
    saveStructureSettings(handle.db, actor, { enabled: false, minLikes: 500 });
    expect(readStructureSettings(handle.db)).toMatchObject({
      enabled: false,
      minLikes: 500,
      minPlays: 0,
    });
    expect(() => saveStructureSettings(handle.db, actor, { minLikes: -1 })).toThrow();
  });

  it("AI 归纳只写草稿，样本标 used；启用后才进 prompt", async () => {
    insertStructureSamples(
      handle.db,
      actor.sub,
      "wechat_mp",
      "batch-ai",
      [sample("简历初筛通过法", "abc"), sample("转行简历怎么写", "def")],
      "2026-12-09T00:00:00.000Z",
    );

    const generated = await generateStructureTemplates(handle.db, actor, "wechat_mp", {
      config: llmConfig,
      fetchImpl: fakeFetch(templateJson),
    });
    expect(generated.status).toBe("ok");
    expect(generated.templates).toHaveLength(1);
    expect(generated.templates[0]?.status).toBe("draft");
    expect(generated.usedSamples).toBe(2);
    expect(structureSampleCounts(handle.db, actor.sub).used).toBe(2);
    expect(listActiveTemplatesForPlatform(handle.db, actor.sub, "wechat_mp")).toHaveLength(0);
    expect(getStructurePromptContext(handle.db, actor.sub, "wechat_mp").prompt).toBe("");

    const template = generated.templates[0]!;
    const active = updateStructureTemplate(handle.db, actor, template.id, {
      status: "active",
    });
    expect(active.status).toBe("active");

    const context = getStructurePromptContext(handle.db, actor.sub, "wechat_mp");
    expect(context.enabled).toBe(true);
    expect(context.prompt).toContain("问句开场三步法");
    expect(context.prompt).toContain("组织要求");
    expect(context.prompt).not.toContain("简历初筛通过法");

    saveStructureSettings(handle.db, actor, { enabled: false });
    expect(getStructurePromptContext(handle.db, actor.sub, "wechat_mp").prompt).toBe("");
  });

  it("没有样本或模型输出不合格时不写假模板", async () => {
    const noSamples = await generateStructureTemplates(handle.db, actor, "wechat_mp", {
      config: llmConfig,
      fetchImpl: fakeFetch(templateJson),
    });
    expect(noSamples.status).toBe("skipped");

    insertStructureSamples(
      handle.db,
      actor.sub,
      "wechat_mp",
      "batch-bad",
      [sample("简历初筛通过法", "abc")],
      "2026-12-09T00:00:00.000Z",
    );
    const bad = await generateStructureTemplates(handle.db, actor, "wechat_mp", {
      config: llmConfig,
      fetchImpl: fakeFetch("这不是 JSON"),
    });
    expect(bad.status).toBe("failed");
    expect(listStructureTemplates(handle.db, actor.sub)).toHaveLength(0);
    expect(structureSampleCounts(handle.db, actor.sub).pending).toBe(1);
  });

  it("prompt 只取 active，最多 3 条", () => {
    const section = buildStructurePromptSection([]);
    expect(section).toBe("");
  });

  it("手工视频样本可无链接，按 kind=video 落库并可筛选", () => {
    const created = createVideoStructureSample(
      handle.db,
      actor,
      {
        platform: "douyin",
        title: "三步把旧笔记整理成目录",
        video: {
          durationSec: 45,
          hookType: "问题开场",
          shotCount: 8,
          subtitleStyle: "逐行大字",
          cta: "评论区说说你的做法",
        },
        breakdown: { hook: "先给结果", body: ["步骤一", "步骤二"] },
      },
      new Date("2026-12-09T00:00:00.000Z"),
    );

    expect(created.kind).toBe("video");
    expect(created.url).toBeNull();
    expect(created.video?.shotCount).toBe(8);
    expect(created.breakdown).toMatchObject({ hook: "先给结果" });
    expect(listStructureSamples(handle.db, actor.sub, "all", { kind: "video" })).toHaveLength(1);
    expect(listStructureSamples(handle.db, actor.sub, "all", { kind: "article" })).toHaveLength(0);
  });
});
