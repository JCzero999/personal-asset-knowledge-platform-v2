import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DomainError } from "../../src/domain/errors";
import {
  GENERATED_PACK_MARKER,
  parseGeneratedPackPayload,
  renderGeneratedPackMarkdown,
} from "../../src/lib/generated-pack";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { generateKnowledgePack } from "../../src/modules/studio/logic/generation";
import { getGeneratedPack, listGeneratedPacks } from "../../src/modules/studio/logic/pack-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const modelOutput = JSON.stringify({
  title: "把零散笔记整理成可复用资料",
  summary: "先按问题归档，再给每条笔记补一句能被搜索到的结论，最后定期删掉重复内容。",
  audience: "适合笔记很多但找不回来的人。",
  keyPoints: ["先按问题而不是按来源归档", "每条笔记补一句结论", "每月合并重复内容"],
  steps: ["列出最近一个月真正用过的笔记", "按问题重命名并合并同类", "给每条补一句结论", "删掉没有再用过的重复项"],
  checklist: ["每条笔记都能被一个具体问题搜到", "没有两份内容几乎一样的笔记"],
  cautions: ["整理本身不是目的，先确认这些问题真的会再用"],
  evidenceIds: [],
});

describe("生成知识包", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  function approvedTopic(text: string): string {
    const created = createManualDemandTopic(handle.db, actor, { topicText: text });
    reviewDemandTopic(handle.db, actor, created.id, { status: "approved" });
    return created.id;
  }

  it("渲染结果开头就有生成内容标记，元数据里 generated 为 true", () => {
    const document = renderGeneratedPackMarkdown({
      source: { demandTopicId: "topic-1", topicText: "怎么整理笔记", sourceUrl: null },
      payload: {
        title: "整理笔记",
        summary: "先按问题归档，再统一命名。",
        audience: "笔记很多的人。",
        keyPoints: ["按问题归档", "统一命名"],
        steps: ["列出笔记", "重命名"],
        checklist: ["能搜到", "不重复"],
        cautions: [],
        evidenceIds: [],
      },
      model: "test-model",
      generatedAt: new Date("2026-12-05T00:00:00.000Z"),
      evidence: [],
    });

    expect(document.markdown).toContain("生成内容");
    expect(document.markdown).toContain(GENERATED_PACK_MARKER);
    expect(document.metadata.generated).toBe(true);
    expect(document.metadata.kind).toBe("generated-knowledge-pack");
  });

  it("sourceUrl 只留在内部字段，不写进正文的公开链接行", () => {
    const document = renderGeneratedPackMarkdown({
      source: {
        demandTopicId: "topic-1",
        topicText: "怎么整理笔记",
        sourceUrl: "https://www.bilibili.com/video/BV1xx",
      },
      payload: {
        title: "整理笔记",
        summary: "先按问题归档，再统一命名。",
        audience: "笔记很多的人。",
        keyPoints: ["按问题归档", "统一命名"],
        steps: ["列出笔记", "重命名"],
        checklist: ["能搜到", "不重复"],
        cautions: [],
        evidenceIds: [],
      },
      model: "test-model",
      generatedAt: new Date("2026-12-05T00:00:00.000Z"),
      evidence: [],
    });

    expect(document.markdown).not.toContain("公开链接");
    expect(document.markdown).not.toContain("bilibili");
    expect(document.metadata.demandTopicId).toBe("topic-1");
  });

  it("模型给的证据 id 只能是候选的子集", () => {
    const payload = parseGeneratedPackPayload(
      { ...JSON.parse(modelOutput), evidenceIds: ["asset-1", "made-up"] },
      [{ id: "asset-1", title: "已有资产" }],
    );
    expect(payload.evidenceIds).toEqual(["asset-1"]);
  });

  it("字段不合规直接拒绝，不落半成品", () => {
    expect(() =>
      parseGeneratedPackPayload(
        { ...JSON.parse(modelOutput), keyPoints: ["只有一条"] },
        [],
      ),
    ).toThrow(/keyPoints/);
  });

  it("未通过的题目不能生成", async () => {
    const created = createManualDemandTopic(handle.db, actor, { topicText: "还没审的题目" });
    await expect(
      generateKnowledgePack(handle.db, actor, created.id, {
        chat: async () => modelOutput,
        model: "test-model",
      }),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it("已通过的题目生成后追加 generated_packs，并自动建一条外库作品草稿", async () => {
    const topicId = approvedTopic("新手怎么把笔记变成可复用的资料");
    const beforeObjects = (
      handle.sqlite.prepare("select count(*) as n from objects").get() as { n: number }
    ).n;

    const pack = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: async () => modelOutput,
      model: "test-model",
      now: new Date("2026-12-05T01:02:03.000Z"),
    });

    const afterObjects = (
      handle.sqlite.prepare("select count(*) as n from objects").get() as { n: number }
    ).n;

    // 生成物本身不写 objects；新增的一行是自动建的外库作品草稿。
    expect(afterObjects).toBe(beforeObjects + 1);
    expect(pack.generated).toBe(true);
    expect(pack.demandTopicId).toBe(topicId);
    expect(pack.bodyMarkdown).toContain(GENERATED_PACK_MARKER);
    expect(pack.objectId).toBeTruthy();

    const draft = handle.sqlite
      .prepare("select type, library, status, source, origin from objects where id = ?")
      .get(pack.objectId) as {
      type: string;
      library: string;
      status: string;
      source: string;
      origin: string;
    };
    expect(draft).toEqual({
      type: "work",
      library: "external",
      status: "draft",
      source: "ai_extracted",
      origin: "self",
    });

    const raw = handle.sqlite
      .prepare("select generated from generated_packs where id = ?")
      .get(pack.id) as { generated: number };
    expect(raw.generated).toBe(1);

    const list = listGeneratedPacks(handle.db, actor.sub);
    expect(list.map((item) => item.id)).toContain(pack.id);
    expect(listGeneratedPacks(handle.db, "someone-else")).toHaveLength(0);
    expect(() => getGeneratedPack(handle.db, "someone-else", pack.id)).toThrow(/没有这份/);
  });

  it("同一题目生成两次会追加两版，旧版本还在", async () => {
    const topicId = approvedTopic("封面怎么做更容易被点开");
    const first = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: async () => modelOutput,
      model: "test-model",
    });
    const second = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: async () => modelOutput,
      model: "test-model",
    });

    expect(second.id).not.toBe(first.id);
    const ids = listGeneratedPacks(handle.db, actor.sub).map((item) => item.id);
    expect(ids).toContain(first.id);
    expect(ids).toContain(second.id);
  });
});
