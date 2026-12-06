import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { NotFoundError } from "../../src/domain/errors";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { promotePackToAsset } from "../../src/modules/studio/logic/promotion";
import type { RagflowDataset } from "../../src/server/adapters/ragflow";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { generatedPacks, objects } from "../../src/server/db/schema";
import type { ContentGateway } from "../../src/shared/contracts/content-service";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read", "object:write"],
};

/** 只够跑通「建数据集 → 建文档 → 写元数据 → 改名 → 触发解析」的假网关。 */
class FakeGateway implements ContentGateway {
  datasets: RagflowDataset[] = [];
  documents: { id: string; datasetId: string; filename: string }[] = [];
  parseStarted: string[] = [];
  failCreateDocument: Error | null = null;

  async listDatasets(query?: { name?: string }): Promise<RagflowDataset[]> {
    const name = query?.name;
    return this.datasets.filter((item) => !name || item.name === name);
  }

  async createDataset(input: { name: string }): Promise<RagflowDataset> {
    const dataset: RagflowDataset = {
      id: `ds_${this.datasets.length + 1}`,
      name: input.name,
      description: null,
      embeddingModel: null,
      documentCount: 0,
      chunkCount: 0,
      createdAt: null,
      updatedAt: null,
    };
    this.datasets.push(dataset);
    return dataset;
  }

  async createDocument(datasetId: string, input: { filename: string }): Promise<{ id: string }> {
    if (this.failCreateDocument) throw this.failCreateDocument;
    const id = `doc_${this.documents.length + 1}`;
    this.documents.push({ id, datasetId, filename: input.filename });
    return { id };
  }

  async deleteDocument(_datasetId: string, documentIds: string | string[]): Promise<void> {
    const ids = Array.isArray(documentIds) ? documentIds : [documentIds];
    this.documents = this.documents.filter((item) => !ids.includes(item.id));
  }

  async updateDocumentMetaFields(): Promise<void> {}

  async renameDocument(_datasetId: string, documentId: string, name: string): Promise<void> {
    const doc = this.documents.find((item) => item.id === documentId);
    if (doc) doc.filename = name;
  }

  async startParsing(_datasetId: string, documentIds: string | string[]): Promise<void> {
    const ids = Array.isArray(documentIds) ? documentIds : [documentIds];
    this.parseStarted.push(...ids);
  }
}

const markdown = "# 生成内容测试\n\n> **生成内容**：这份稿子由 AI 整理。\n\n## 步骤\n\n- 第一条\n";

function seedPack(handle: DatabaseHandle, id: string, topicText: string, title: string): void {
  const topic = createManualDemandTopic(handle.db, actor, { topicText });
  reviewDemandTopic(handle.db, actor, topic.id, { status: "approved" });
  const nowIso = new Date().toISOString();
  handle.db
    .insert(generatedPacks)
    .values({
      id,
      ownerSub: actor.sub,
      demandTopicId: topic.id,
      topicText,
      sourceUrl: null,
      title,
      summary: "五个步骤。",
      bodyMarkdown: markdown,
      evidence: "[]",
      model: "test-model",
      generated: true,
      generatedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();
}

function liveTitles(handle: DatabaseHandle): string[] {
  return handle.db
    .select()
    .from(objects)
    .all()
    .filter((row) => row.deletedAt === null)
    .map((row) => row.title);
}

describe("生成知识包入库", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    seedPack(handle, "pack_test_1", "笔记怎么整理", "把笔记整理成可卖的资料");
    seedPack(handle, "pack_test_2", "第二个题目", "第二份包");
  });

  afterAll(() => {
    handle.close();
  });

  it("入库成外库资产，正文写进内容库，且只入一次", async () => {
    const gateway = new FakeGateway();
    const promoted = await promotePackToAsset(handle.db, actor, "pack_test_1", { gateway });

    const object = handle.db.select().from(objects).all().find((row) => row.id === promoted.objectId);
    expect(object?.library).toBe("external");
    expect(object?.source).toBe("ai_extracted");
    expect(gateway.documents).toHaveLength(1);
    expect(gateway.parseStarted).toHaveLength(1);

    await expect(
      promotePackToAsset(handle.db, actor, "pack_test_1", { gateway }),
    ).rejects.toThrow(/已经存进知识库/);
  });

  it("正文写失败时撤回刚建的资产，包可以重试", async () => {
    const gateway = new FakeGateway();
    gateway.failCreateDocument = new Error("RAGFlow 挂了");

    await expect(promotePackToAsset(handle.db, actor, "pack_test_2", { gateway })).rejects.toThrow(
      /入库已撤回/,
    );
    expect(liveTitles(handle)).not.toContain("第二份包");
  });

  it("别人的包当作不存在", async () => {
    await expect(
      promotePackToAsset(handle.db, { ...actor, sub: "someone-else" }, "pack_test_1", {
        gateway: new FakeGateway(),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
