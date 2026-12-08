import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { toGalaxyObjects } from "../../src/lib/object-galaxy";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { generateKnowledgePack } from "../../src/modules/studio/logic/generation";
import { listObjects } from "../../src/modules/asset/logic/object-service";
import type { AiChatFn } from "../../src/modules/asset/logic/asset-ai";
import { normalizeTag } from "../../src/domain/vocabulary";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { seedCategory, seedTag } from "../helpers/seed";

/**
 * 生成知识包 → 外库作品草稿（带分类与标签）。
 *
 * 全程假模型 + 内存库：不连 RAGFlow、不连大模型、不碰真实数据。
 */

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read", "object:write"],
};

const PACK_OUTPUT = JSON.stringify({
  title: "把零散笔记整理成可复用资料",
  summary: "先按问题归档，再给每条笔记补一句能被搜索到的结论，最后定期删掉重复内容。",
  audience: "适合笔记很多但找不回来的人。",
  keyPoints: ["先按问题而不是按来源归档", "每条笔记补一句结论", "每月合并重复内容"],
  steps: ["列出最近一个月真正用过的笔记", "按问题重命名并合并同类", "给每条补一句结论"],
  checklist: ["每条笔记都能被一个具体问题搜到", "没有两份内容几乎一样的笔记"],
  cautions: ["整理本身不是目的，先确认这些问题真的会再用"],
  evidenceIds: [],
});

interface ClassificationShape {
  category: string;
  tags: string[];
  confidence: number;
}

function chatWith(classification: ClassificationShape | (() => never)): AiChatFn {
  return async (request) => {
    if (request.system.includes("导入分类助手")) {
      if (typeof classification === "function") classification();
      return JSON.stringify(classification);
    }

    if (request.system.includes("知识包编辑")) {
      return PACK_OUTPUT;
    }

    throw new Error(`未预期的模型调用：${request.system.slice(0, 40)}`);
  };
}

describe("生成知识包自动进外库草稿", () => {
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

  function objectRow(id: string) {
    return handle.sqlite
      .prepare(
        "select id, type, library, status, source, origin, source_type, category_code, owner_sub from objects where id = ?",
      )
      .get(id) as
      | {
          id: string;
          type: string;
          library: string;
          status: string;
          source: string;
          origin: string;
          source_type: string | null;
          category_code: string;
          owner_sub: string;
        }
      | undefined;
  }

  function tagLabels(objectId: string): string[] {
    return (
      handle.sqlite
        .prepare(
          `select t.label from object_tags ot
           join tags t on t.id = ot.tag_id
           where ot.object_id = ? order by t.label`,
        )
        .all(objectId) as Array<{ label: string }>
    ).map((row) => row.label);
  }

  /** 直接补一行词表；id 固定，避免 seedTag 对中文标签生成同一个 id。 */
  function ensureTag(label: string, id: string): void {
    handle.sqlite
      .prepare(
        `insert into tags (id, label, normalized, sort_order, created_at, updated_at)
         values (?, ?, ?, 0, ?, ?)
         on conflict(normalized) do nothing`,
      )
      .run(id, label, normalizeTag(label), "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
  }

  it("AI 命中现有分类与标签时，草稿带分类与标签，并回写 object_id", async () => {
    const categoryCode = seedCategory(handle, "课程");
    seedTag(handle, "复盘");
    const topicId = approvedTopic("怎么把课堂复盘整理成一份能卖的资料");

    const pack = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: chatWith({ category: "课程", tags: ["复盘"], confidence: 0.92 }),
      model: "test-model",
      now: new Date("2026-12-08T01:00:00.000Z"),
    });

    expect(pack.objectId).toBeTruthy();

    const draft = objectRow(pack.objectId!);
    expect(draft).toMatchObject({
      type: "work",
      library: "external",
      status: "draft",
      source: "ai_extracted",
      origin: "self",
      source_type: null,
      category_code: categoryCode,
      owner_sub: actor.sub,
    });
    expect(tagLabels(pack.objectId!)).toEqual(["复盘"]);

    const link = handle.sqlite
      .prepare("select object_id from generated_packs where id = ?")
      .get(pack.id) as { object_id: string };
    expect(link.object_id).toBe(pack.objectId);
  });

  it("模型给了不在词表里的标签时不新建，只保留现有标签", async () => {
    seedCategory(handle, "项目");
    const topicId = approvedTopic("一个副业项目怎么判断值不值得做");

    const beforeTags = (
      handle.sqlite.prepare("select count(*) as n from tags").get() as { n: number }
    ).n;

    const pack = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: chatWith({
        category: "项目",
        tags: ["复盘", "绝不存在的标签"],
        confidence: 0.9,
      }),
      model: "test-model",
    });

    const afterTags = (
      handle.sqlite.prepare("select count(*) as n from tags").get() as { n: number }
    ).n;

    expect(afterTags).toBe(beforeTags);
    expect(tagLabels(pack.objectId!)).toEqual(["复盘"]);
  });

  it("模型置信度低时草稿照常创建，分类留未分类、标签留空", async () => {
    const topicId = approvedTopic("这类题目的说法很含糊");
    const pack = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: chatWith({ category: "课程", tags: ["复盘"], confidence: 0.3 }),
      model: "test-model",
    });

    const draft = objectRow(pack.objectId!);
    expect(draft?.status).toBe("draft");
    expect(draft?.category_code).toBe("uncategorized");
    expect(tagLabels(pack.objectId!)).toEqual([]);
  });

  it("分类模型抛错时草稿照常创建，不阻塞生成", async () => {
    const topicId = approvedTopic("分类服务坏掉时的题目");
    const pack = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: chatWith(() => {
        throw new Error("分类服务不可用");
      }),
      model: "test-model",
    });

    const draft = objectRow(pack.objectId!);
    expect(draft?.status).toBe("draft");
    expect(draft?.category_code).toBe("uncategorized");
    expect(tagLabels(pack.objectId!)).toEqual([]);
  });

  it("流程标签「批量导入」被过滤，其他主题标签保留", async () => {
    seedCategory(handle, "项目");
    ensureTag("复盘", "tag_fupan");
    ensureTag("批量导入", "tag_batch_import");

    let classifyPrompt = "";
    const chat: AiChatFn = async (request) => {
      if (request.system.includes("导入分类助手")) {
        classifyPrompt = request.system;
        return JSON.stringify({
          category: "项目",
          tags: ["批量导入", "复盘"],
          confidence: 0.9,
        });
      }
      if (request.system.includes("知识包编辑")) return PACK_OUTPUT;
      throw new Error(`未预期的模型调用：${request.system.slice(0, 40)}`);
    };

    const topicId = approvedTopic("流程标签不该出现在知识包草稿上");
    const pack = await generateKnowledgePack(handle.db, actor, topicId, {
      chat,
      model: "test-model",
    });

    expect(tagLabels(pack.objectId!)).toEqual(["复盘"]);
    expect(classifyPrompt).toContain("不要用导入方式、系统、流程类词作标签");
  });

  it("星系查询能取到草稿的分类与标签", async () => {
    const topicId = approvedTopic("星系里要能看到这份草稿");
    const pack = await generateKnowledgePack(handle.db, actor, topicId, {
      chat: chatWith({ category: "课程", tags: ["复盘"], confidence: 0.95 }),
      model: "test-model",
    });

    const works = await listObjects(handle.db, {
      ownerSub: actor.sub,
      type: "work",
      library: "external",
    });
    const galaxy = toGalaxyObjects(works).find((item) => item.id === pack.objectId);

    expect(galaxy).toBeTruthy();
    // 分类在对象上存 code（种子分类「课程」的 code 是 course）。
    expect(galaxy?.category).toBe("course");
    expect(galaxy?.tags).toContain("复盘");
  });
});
