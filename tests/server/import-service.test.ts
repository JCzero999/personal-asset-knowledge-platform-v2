import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { AI_DIMENSIONS, VALUE_DIMENSION_KEYS } from "../../src/domain/value";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { categories, importItems, importJobs } from "../../src/server/db/schema";
import { SqliteContentStore } from "../../src/server/repositories/sqlite-content-store";
import { getObject } from "../../src/server/services/object-service";
import type { AiChatFn } from "../../src/server/services/asset-ai";
import {
  advanceImportOnce,
  cancelImportJob,
  createImportJob,
  getImportJob,
  listImportJobs,
  parseBulkExtractJobIds,
  queueExtractAll,
  queueExtractBatch,
  retryImportItem,
  uploadImportItem,
  type ImportServiceDeps,
} from "../../src/server/services/import-service";
import {
  bumpDailyUsed,
  readImportBudget,
  updateImportBudget,
} from "../../src/server/services/import-budget-service";
import { localDateKey } from "../../src/server/services/usage-review-schedule";
import type { ChunkGateway } from "../../src/server/services/import-markdown";
import type { ContentGateway } from "../../src/server/services/content-service";
import type {
  CreateDatasetInput,
  RagflowChunkPage,
  RagflowDataset,
} from "../../src/server/adapters/ragflow";
import { actor } from "../helpers/actor";
import { seedTag } from "../helpers/seed";

/**
 * 批量导入服务（ADR-032）：去重、阶段推进、失败重试与作业状态。
 * 全部用假网关 + 假模型，不连 RAGFlow、不连大模型。
 */

const CONTENT = [
  "选题四象限法把选题按「需求强度」和「差异度」两个维度切分，形成四个象限。第一象限是需求强、差异度高，适合优先投入；第二象限是需求强、差异度低，需要靠执行和渠道取胜；第三象限是需求弱、差异度高，适合小成本试验；第四象限是需求弱、差异度低，应当直接放弃。",
  "交付检查清单用于开课前逐项确认：先确认课程目标与受众，再检查素材、演练与备份方案，最后确认通知、场地和设备。清单的价值不在于长，而在于每一项都能在出问题前被检查到，并且每次复盘后只增补真正踩过的坑，把经验变成下一次的默认动作。",
].join("\n\n");

const EXTRACT_BODY = JSON.stringify({
  assets: [
    {
      title: "选题四象限法",
      summary:
        "选题四象限用需求强度和差异度两个维度把题目分成四类，只有需求强且差异度高的象限值得优先投入，其余象限要么靠执行取胜，要么小成本试验，要么直接放弃。",
      scenario: "判断一个选题是否值得投入",
      keyPoints: ["需求强、差异度高：优先投入资源", "需求弱、差异度低：直接放弃"],
      excerpt:
        "选题四象限法把选题按「需求强度」和「差异度」两个维度切分，形成四个象限。第一象限是需求强、差异度高，适合优先投入；第二象限是需求强、差异度低，需要靠执行和渠道取胜；第三象限是需求弱、差异度高，适合小成本试验；第四象限是需求弱、差异度低，应当直接放弃。",
      tags: ["复盘"],
    },
    {
      title: "交付检查清单",
      summary:
        "交付检查清单把课程开始前必须确认的事项固定下来，依次检查目标与受众、素材与演练、通知与设备，价值在于每项都能在出问题前被发现，并在每次复盘后只增补真正踩过的坑。",
      scenario: "开课前做最后确认",
      keyPoints: ["按目标、素材、通知、设备的顺序逐项确认", "每次复盘后只增补真正踩过的坑"],
      excerpt:
        "交付检查清单用于开课前逐项确认：先确认课程目标与受众，再检查素材、演练与备份方案，最后确认通知、场地和设备。清单的价值不在于长，而在于每一项都能在出问题前被检查到，并且每次复盘后只增补真正踩过的坑，把经验变成下一次的默认动作。",
      tags: [],
    },
  ],
});

const CLASSIFICATION = {
  title: "",
  category: "课程",
  tags: ["复盘"],
  confidence: 0.9,
  summary: "一份课程复盘记录，包含选题方法与交付清单。",
};

function fakeChat(classification: unknown = CLASSIFICATION): AiChatFn {
  return async (request) => {
    if (request.system.includes("导入分类助手")) {
      return JSON.stringify(classification);
    }
    if (request.system.includes("内容提炼助手")) {
      return EXTRACT_BODY;
    }
    if (request.system.includes("5 维价值评估")) {
      return JSON.stringify({
        dimensions: VALUE_DIMENSION_KEYS.map((key) => ({ key, score: 4, reason: "理由" })),
      });
    }

    return JSON.stringify({
      dimensions: AI_DIMENSIONS.map((dimension) => ({
        key: dimension.key,
        score: 80,
        reason: "理由",
      })),
    });
  };
}

/** 假 RAGFlow：记录文档内容，分块按空行切分，可指定「解析后的文本」。 */
class FakeGateway implements ContentGateway, ChunkGateway {
  readonly documents = new Map<string, { filename: string; text: string }>();
  /** 文件名 → 解析器给出的正文（默认同上传原文）。 */
  readonly parsed = new Map<string, string>();
  failedChunks = new Set<string>();
  private nextId = 1;

  textOf(documentId: string): string {
    return this.documents.get(documentId)?.text ?? "";
  }

  async listDatasets(): Promise<RagflowDataset[]> {
    return [this.dataset()];
  }

  async createDataset(input: CreateDatasetInput): Promise<RagflowDataset> {
    return { ...this.dataset(), name: input.name };
  }

  async createDocument(
    _datasetId: string,
    input: { filename: string; data: Uint8Array; mimeType?: string },
  ): Promise<{ id: string }> {
    const id = `doc-${this.nextId}`;
    this.nextId += 1;
    const text = this.parsed.get(input.filename) ?? new TextDecoder().decode(input.data);
    this.documents.set(id, { filename: input.filename, text });
    return { id };
  }

  async deleteDocument(): Promise<void> {}
  async renameDocument(): Promise<void> {}
  async updateDocumentMetaFields(): Promise<void> {}
  async startParsing(): Promise<void> {}

  async listChunks(
    _datasetId: string,
    documentId: string,
  ): Promise<RagflowChunkPage> {
    if (this.failedChunks.has(documentId)) {
      throw new Error("分块服务不可用");
    }

    const chunks = this.textOf(documentId)
      .split(/\n{2,}/)
      .map((content) => content.trim())
      .filter((content) => content.length > 0)
      .map((content, index) => ({ id: `${documentId}-c${index}`, content }));

    return { chunks, total: chunks.length };
  }

  private dataset(): RagflowDataset {
    return {
      id: "ds-1",
      name: "导入测试库",
      description: null,
      embeddingModel: null,
      documentCount: this.documents.size,
      chunkCount: 0,
      createdAt: null,
      updatedAt: null,
    };
  }
}

let handle: DatabaseHandle;
let gateway: FakeGateway;
/** 可推进的时钟：每次上传/推进后前进 1 秒，保证排序与退避可测。 */
let clock = Date.parse("2026-03-01T08:00:00.000Z");

function now(): string {
  return new Date(clock).toISOString();
}

function tickClock(ms = 1_000): void {
  clock += ms;
}

function deps(patch: Partial<ImportServiceDeps> = {}): ImportServiceDeps {
  return {
    client: gateway,
    readContent: async () => CONTENT,
    now,
    ...patch,
  };
}

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
  seedTag(handle, "复盘");
});

afterAll(() => {
  handle.close();
});

beforeEach(() => {
  handle.sqlite.exec(`
    DELETE FROM import_items;
    DELETE FROM import_jobs;
    DELETE FROM sync_jobs;
    DELETE FROM library_events;
    DELETE FROM content_refs;
    DELETE FROM audit_events;
    DELETE FROM objects;
    DELETE FROM settings WHERE key LIKE 'import:%';
  `);
  gateway = new FakeGateway();
  clock = Date.parse("2026-03-01T08:00:00.000Z");
});

function owner(sub = "u1") {
  return actor(sub);
}

async function upload(
  jobId: string,
  filename: string,
  content: string,
  options: { mime?: string; deps?: ImportServiceDeps; actorSub?: string } = {},
) {
  const form = new FormData();
  form.append("file", new Blob([content], { type: options.mime ?? "text/plain" }), filename);

  return uploadImportItem(
    handle.db,
    owner(options.actorSub ?? "u1"),
    jobId,
    form,
    options.deps ?? deps(),
  );
}

function itemRow(itemId: string) {
  return handle.db.select().from(importItems).where(eq(importItems.id, itemId)).get()!;
}

function jobRow(jobId: string) {
  return handle.db.select().from(importJobs).where(eq(importJobs.id, jobId)).get()!;
}

async function refsOf(objectId: string) {
  return new SqliteContentStore(handle.db).listByOwner("work", objectId);
}

/** 模拟 RAGFlow 解析完成。 */
async function settleParses(objectId: string | null): Promise<void> {
  if (!objectId) return;
  const store = new SqliteContentStore(handle.db);

  for (const ref of await refsOf(objectId)) {
    if (ref.parseStatus === "pending" || ref.parseStatus === "running") {
      await store.updateState(ref.id, { parseStatus: "succeeded", now: now() });
    }
  }
}

async function failParses(objectId: string | null): Promise<void> {
  if (!objectId) return;
  const store = new SqliteContentStore(handle.db);

  for (const ref of await refsOf(objectId)) {
    await store.updateState(ref.id, {
      parseStatus: "failed",
      parseError: "格式不支持",
      now: now(),
    });
  }
}

/** 推进一次并让解析立即完成，返回本轮落到的阶段。 */
async function tick(serviceDeps: ImportServiceDeps = deps()) {
  const result = await advanceImportOnce(handle.db, serviceDeps);
  if (result.itemId) {
    const item = itemRow(result.itemId);
    await settleParses(item.objectId);
  }
  tickClock();
  return result;
}

async function runUntilIdle(max = 20, serviceDeps: ImportServiceDeps = deps()) {
  const stages: string[] = [];

  for (let index = 0; index < max; index += 1) {
    const result = await tick(serviceDeps);
    if (!result.advanced) break;
    stages.push(result.stage ?? "?");
  }

  return stages;
}

async function newJob(patch: { autoExtract?: boolean } = {}) {
  const job = createImportJob(handle.db, owner(), { name: "测试导入", ...patch });
  return job.id;
}

describe("createImportJob / listImportJobs", () => {
  it("不传名字时用日期兜底，默认自动提炼", () => {
    const job = createImportJob(handle.db, owner(), {});

    expect(job.name).toMatch(/^批量导入 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // 默认名用本机时间，与用户时钟一致（不是 UTC 的 toISOString 切片）。
    const local = new Date(job.createdAt);
    const pad = (value: number) => String(value).padStart(2, "0");
    const expected = `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())} ${pad(local.getHours())}:${pad(local.getMinutes())}`;
    expect(job.name).toBe(`批量导入 ${expected}`);
    expect(job.status).toBe("queued");
    expect(job.autoExtract).toBe(true);
    // 上限改成设置项（ADR-040）：默认每批 400，不再是常量 200。
    expect(job.modelCallLimit).toBe(400);
    expect(job.pendingExtract).toBe(0);
    expect(job.extractCallsUsed).toBe(0);
    expect(job.summary).toEqual({
      newTags: [],
      newCategories: [],
      modelCalls: 0,
      assetsCreated: 0,
      stopReason: null,
      stopCode: null,
    });
  });

  it("参数类型不对直接拒绝", () => {
    expect(() => createImportJob(handle.db, owner(), { name: 123 })).toThrow();
    expect(() => createImportJob(handle.db, owner(), { autoExtract: "yes" })).toThrow();
    expect(() =>
      createImportJob(handle.db, owner(), { name: "长".repeat(101) }),
    ).toThrow();
  });

  it("只列自己的作业，别人的作业按不存在处理", () => {
    const job = createImportJob(handle.db, owner(), { name: "我的导入" });

    expect(listImportJobs(handle.db, owner()).map((row) => row.id)).toContain(job.id);
    expect(listImportJobs(handle.db, owner("u2"))).toHaveLength(0);
    expect(() => getImportJob(handle.db, owner("u2"), job.id)).toThrow(/不存在/);
  });
});

describe("uploadImportItem", () => {
  it("纯文本直接作主内容，草稿按导入标记落库", async () => {
    const jobId = await newJob();
    const { item, duplicate } = await upload(jobId, "复盘方法论.txt", CONTENT);

    expect(duplicate).toBe(false);
    expect(item.stage).toBe("uploaded");
    expect(item.sizeBytes).toBe(Buffer.byteLength(CONTENT, "utf8"));
    expect(item.objectId).toBeTruthy();

    const object = await getObject(handle.db, "u1", item.objectId!);
    expect(object).toMatchObject({
      type: "work",
      title: "复盘方法论",
      library: "external",
      status: "draft",
      source: "imported",
      origin: "imported",
    });
    expect(object.tags).toContain("批量导入");

    const refs = await refsOf(item.objectId!);
    expect(refs).toHaveLength(1);
    expect(refs[0].role).toBe("primary");
    expect(refs[0].documentName).toBe("复盘方法论.txt");
    expect(gateway.textOf(refs[0].documentId)).toBe(CONTENT);
  });

  it("同一作业内相同内容只处理一次，第二次记 skipped", async () => {
    const jobId = await newJob();
    const first = await upload(jobId, "复盘方法论.txt", CONTENT);
    const second = await upload(jobId, "复盘方法论-副本.txt", CONTENT);

    expect(second.duplicate).toBe(true);
    expect(second.item.stage).toBe("skipped");
    expect(second.item.error).toBe("重复文件，已存在同内容草稿（复盘方法论.txt）");
    expect(second.item.objectId).toBe(first.item.objectId);
    expect(second.duplicateOf?.objectId).toBe(first.item.objectId);

    const detail = getImportJob(handle.db, owner(), jobId);
    expect(detail.items).toHaveLength(2);
    expect(detail.job.total).toBe(2);
    expect(detail.job.skipped).toBe(1);
  });

  it("跨作业相同内容指向已有草稿，全局去重", async () => {
    const firstJob = await newJob();
    const first = await upload(firstJob, "复盘方法论.txt", CONTENT);

    const secondJob = await newJob();
    const second = await upload(secondJob, "换个名字.txt", CONTENT);

    expect(second.duplicate).toBe(true);
    expect(second.item.stage).toBe("skipped");
    expect(second.duplicateOf?.objectId).toBe(first.item.objectId);
    expect(second.item.objectId).toBe(first.item.objectId);
  });

  it("不支持的类型与空文件直接报错，不留下条目", async () => {
    const jobId = await newJob();

    await expect(upload(jobId, "说明.exe", "x")).rejects.toThrow(/不支持的文件类型/);
    await expect(upload(jobId, "空文件.txt", "")).rejects.toThrow(/不能为空/);
    expect(getImportJob(handle.db, owner(), jobId).items).toHaveLength(0);
  });

  it("单作业最多 100 个文件", async () => {
    const jobId = await newJob();
    const at = now();

    handle.db
      .insert(importItems)
      .values(
        Array.from({ length: 100 }, (_, index) => ({
          id: `fill-${index}`,
          jobId,
          filename: `f${index}.txt`,
          sizeBytes: 1,
          stage: "skipped",
          attempts: 0,
          assetsCreated: 0,
          createdAt: at,
          updatedAt: at,
        })),
      )
      .run();

    await expect(upload(jobId, "第101个.txt", "内容")).rejects.toThrow(/最多 100 个文件/);
  });

  it("上传失败会软删草稿并留下失败条目", async () => {
    const jobId = await newJob();

    class BrokenGateway extends FakeGateway {
      async createDocument(): Promise<{ id: string }> {
        throw new Error("RAGFlow 502");
      }
    }

    const { item } = await upload(jobId, "失败样本.txt", CONTENT, {
      deps: deps({ client: new BrokenGateway() }),
    });

    expect(item.stage).toBe("failed");
    expect(item.objectId).toBeNull();
    expect(item.error).toBe("上传失败：RAGFlow 502");

    const rows = handle.db.select().from(importItems).all();
    expect(rows).toHaveLength(1);
    expect(jobRow(jobId).failed).toBe(1);
  });
});

describe("阶段推进", () => {
  it("纯文本走完 uploaded → done，并写回分类、标签与提炼资产", async () => {
    const jobId = await newJob();
    const { item } = await upload(jobId, "复盘方法论.txt", CONTENT, {
      deps: deps({ chat: fakeChat() }),
    });

    const stages = await runUntilIdle(12, deps({ chat: fakeChat() }));

    expect(stages).toEqual([
      "parsing",
      "converting",
      "classifying",
      "ready",
      "extracting",
      "done",
    ]);

    const finalItem = itemRow(item.id);
    expect(finalItem.stage).toBe("done");
    expect(finalItem.assetsCreated).toBe(2);
    expect(finalItem.aiCategory).toBe("课程");
    expect(finalItem.aiConfidence).toBeCloseTo(0.9);
    expect(JSON.parse(finalItem.aiTagsJson ?? "[]")).toEqual(["复盘"]);

    const object = await getObject(handle.db, "u1", item.objectId!);
    expect(object.category).toBe("course");
    expect(object.tags).toEqual(expect.arrayContaining(["批量导入", "复盘"]));
    expect(object.description).toBe(CLASSIFICATION.summary);

    const job = jobRow(jobId);
    expect(job.status).toBe("done");
    expect(job.done).toBe(1);
    // 1 次分类 + 1 次提炼 + 2 条打分
    expect(job.modelCalls).toBe(4);
  });

  it("非纯文本先生成 Markdown 主内容，再进入分类", async () => {
    gateway.parsed.set("课程报告.pdf", CONTENT);

    const jobId = await newJob();
    const { item } = await upload(jobId, "课程报告.pdf", "%PDF-1.7 二进制", {
      mime: "application/pdf",
      deps: deps({ chat: fakeChat() }),
    });

    const stages = await runUntilIdle(12, deps({ chat: fakeChat() }));

    expect(stages[0]).toBe("parsing");
    expect(stages).toContain("done");

    const refs = await refsOf(item.objectId!);
    const primary = refs.find((ref) => ref.role === "primary");
    expect(primary).toBeTruthy();
    expect(primary?.documentName).toBe("课程报告.md");

    const markdown = gateway.textOf(primary!.documentId);
    expect(markdown.startsWith("# 课程报告")).toBe(true);
    expect(markdown).toContain("选题四象限法");
  });

  it("模型未配置：条目停在未提炼，作业部分完成", async () => {
    const jobId = await newJob();
    const { item } = await upload(jobId, "无模型.txt", CONTENT);
    const stages = await runUntilIdle(12);

    expect(stages).toContain("ready");
    expect(stages).toContain("pending_extract");
    expect(stages).not.toContain("done");

    const finalItem = itemRow(item.id);
    expect(finalItem.stage).toBe("pending_extract");
    expect(finalItem.assetsCreated).toBe(0);
    expect(finalItem.aiCategory).toBeNull();
    expect(finalItem.error).toBe("尚未绑定大模型：1 篇草稿已停在未提炼；绑定后可点「提炼这批」。");

    const job = jobRow(jobId);
    expect(job.status).toBe("partial");
    expect(job.pendingExtract).toBe(1);
    expect(job.modelCalls).toBe(0);
    expect(JSON.parse(job.summaryJson ?? "{}").stopReason).toContain("尚未绑定大模型");
    expect(JSON.parse(job.summaryJson ?? "{}").stopCode).toBe("no_model");
  });

  it("关闭自动提炼：分类完停在未提炼，不再调用模型", async () => {
    const jobId = await newJob({ autoExtract: false });
    const { item } = await upload(jobId, "只分类.txt", CONTENT, {
      deps: deps({ chat: fakeChat() }),
    });

    await runUntilIdle(12, deps({ chat: fakeChat() }));

    const finalItem = itemRow(item.id);
    expect(finalItem.stage).toBe("pending_extract");
    expect(finalItem.error).toBe("未开启自动提炼：本作业 1 篇草稿已停在未提炼。");
    expect(jobRow(jobId).modelCalls).toBe(1);
    expect(jobRow(jobId).status).toBe("partial");
    expect(JSON.parse(jobRow(jobId).summaryJson ?? "{}").stopCode).toBe("auto_off");
  });

  it("显式提炼会打开导入时关闭的自动提炼，并真的开始提炼（ADR-047）", async () => {
    const jobId = await newJob({ autoExtract: false });
    const { item } = await upload(jobId, "稍后提炼.txt", CONTENT, {
      deps: deps({ chat: fakeChat() }),
    });

    await runUntilIdle(16, deps({ chat: fakeChat() }));
    expect(itemRow(item.id).stage).toBe("pending_extract");
    expect(jobRow(jobId).autoExtract).toBe(false);

    const queued = queueExtractBatch(handle.db, owner(), jobId);
    expect(queued.queued).toBe(1);
    expect(queued.job.autoExtract).toBe(true);
    expect(jobRow(jobId).autoExtract).toBe(true);

    await runUntilIdle(16, deps({ chat: fakeChat() }));
    expect(itemRow(item.id).stage).toBe("done");
  });

  it("本批提炼额度用尽后停在未提炼", async () => {
    const jobId = await newJob();
    const { item } = await upload(jobId, "限额.txt", CONTENT, {
      deps: deps({ chat: fakeChat() }),
    });

    const chatDeps = deps({ chat: fakeChat() });

    // 先推进到 ready（分类会 +1 次调用），再把本批提炼计数推到上限。
    for (let index = 0; index < 5; index += 1) {
      const result = await tick(chatDeps);
      if (result.stage === "ready") break;
    }
    expect(itemRow(item.id).stage).toBe("ready");

    handle.db
      .update(importJobs)
      .set({ extractCalls: 400 })
      .where(eq(importJobs.id, jobId))
      .run();

    const result = await tick(chatDeps);
    expect(result.stage).toBe("pending_extract");
    expect(itemRow(item.id).stage).toBe("pending_extract");
    expect(itemRow(item.id).error).toContain("达到本批提炼上限 400");
    expect(itemRow(item.id).assetsCreated).toBe(0);
    expect(jobRow(jobId).status).toBe("partial");
  });
});

describe("失败与重试", () => {
  async function failedAtParsing(baseMs = 60_000) {
    const jobId = await newJob();
    const { item } = await upload(jobId, "解析失败.txt", CONTENT);

    // uploaded → parsing，然后把解析标成失败。
    await tick(deps({ retryBaseMs: baseMs }));
    await failParses(item.objectId);
    expect(itemRow(item.id).stage).toBe("parsing");

    return { jobId, itemId: item.id, objectId: item.objectId! };
  }

  it("解析失败先退避重试，超过次数才落 failed 并保留断点", async () => {
    const { jobId, itemId } = await failedAtParsing();
    const startedAt = clock;

    const first = await tick(deps({ retryBaseMs: 60_000 }));
    expect(first.message).toContain("解析失败：格式不支持");

    let row = itemRow(itemId);
    expect(row.stage).toBe("parsing");
    expect(row.attempts).toBe(1);
    expect(row.resumeStage).toBe("parsing");
    expect(row.error).toContain("第 1 次失败，稍后自动重试");
    expect(row.retryAt).toBe(new Date(startedAt + 60_000).toISOString());

    // 退避未到：不推进。
    const blocked = await advanceImportOnce(handle.db, deps({ retryBaseMs: 60_000 }));
    expect(blocked.advanced).toBe(false);

    // 第一次退避到点：再失败一次，间隔翻倍。
    clock = startedAt + 60_001;
    const second = await tick(deps({ retryBaseMs: 60_000 }));
    expect(second.stage).toBe("parsing");
    row = itemRow(itemId);
    expect(row.attempts).toBe(2);
    expect(row.retryAt).toBe(new Date(clock - 1_000 + 120_000).toISOString());

    // 第三次失败到达上限：落 failed。
    clock += 200_000;
    const third = await tick(deps({ retryBaseMs: 60_000 }));
    expect(third.stage).toBe("failed");

    row = itemRow(itemId);
    expect(row.stage).toBe("failed");
    expect(row.attempts).toBe(3);
    expect(row.resumeStage).toBe("parsing");
    expect(row.retryAt).toBeNull();
    expect(row.error).toBe("解析失败：格式不支持");

    const job = jobRow(jobId);
    expect(job.failed).toBe(1);
    expect(job.done).toBe(0);
  });

  it("单条重试从断点继续，不清空已完成的步骤", async () => {
    const { jobId, itemId } = await failedAtParsing();
    const serviceDeps = deps({ retryBaseMs: 0 });

    // retryBase 0：连续三次立刻失败，落到 failed。
    await runUntilIdle(6, serviceDeps);
    expect(itemRow(itemId).stage).toBe("failed");

    const retried = retryImportItem(handle.db, owner(), itemId);

    expect(retried.stage).toBe("parsing");
    expect(retried.attempts).toBe(0);
    expect(retried.error).toBeNull();
    expect(jobRow(jobId).status).toBe("running");
  });

  it("连续 5 条失败后整单停下", async () => {
    const jobId = await newJob();
    // 批次窗口以 created_at 起算，测试时钟与建作业的真实时钟要对齐。
    handle.db
      .update(importJobs)
      .set({ createdAt: now(), updatedAt: now() })
      .where(eq(importJobs.id, jobId))
      .run();
    const ids: string[] = [];

    for (let index = 0; index < 5; index += 1) {
      const { item } = await upload(jobId, `失败-${index}.txt`, `第 ${index} 份不同的内容`);
      ids.push(item.id);
      await failParses(item.objectId);
      tickClock();
    }

    const serviceDeps = deps({ retryBaseMs: 0 });
    await runUntilIdle(30, serviceDeps);

    const rows = ids.map(itemRow);
    expect(rows.every((row) => row.stage === "failed")).toBe(true);

    const job = jobRow(jobId);
    expect(job.status).toBe("failed");
    expect(job.failed).toBe(5);
    expect(job.error).toContain("连续 5 条处理失败");

    // 作业已停：不再认领任何条目。
    const after = await advanceImportOnce(handle.db, serviceDeps);
    expect(after.advanced).toBe(false);
  });
});

describe("提炼这批与预算（ADR-040）", () => {
  /** 上传 n 份互不相同的内容，返回条目 id。 */
  async function uploadMany(jobId: string, count: number, tag = "文件"): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const { item } = await upload(jobId, `${tag}-${index}.txt`, `${CONTENT}\n\n${tag}${index}`);
      ids.push(item.id);
    }
    return ids;
  }

  function setStage(itemId: string, stage: string, error: string | null = null): void {
    handle.db
      .update(importItems)
      .set({ stage, error, updatedAt: now() })
      .where(eq(importItems.id, itemId))
      .run();
  }

  /** 作业窗口与测试时钟对齐：批次窗口从 created_at 起算。 */
  function alignJobClock(jobId: string): void {
    handle.db
      .update(importJobs)
      .set({ createdAt: now(), updatedAt: now() })
      .where(eq(importJobs.id, jobId))
      .run();
  }

  it("停机时把本作业其余可归位的 ready 一并归位", async () => {
    const jobId = await newJob({ autoExtract: false });
    alignJobClock(jobId);
    const ids = await uploadMany(jobId, 3, "归位");
    for (const id of ids) setStage(id, "ready");

    const first = await tick(deps({ chat: fakeChat() }));

    expect(first.stage).toBe("pending_extract");
    expect(ids.map((id) => itemRow(id).stage)).toEqual([
      "pending_extract",
      "pending_extract",
      "pending_extract",
    ]);
    expect(itemRow(ids[0]).error).toBe("未开启自动提炼：本作业 3 篇草稿已停在未提炼。");

    const job = jobRow(jobId);
    expect(job.status).toBe("partial");
    expect(job.pendingExtract).toBe(3);

    // 一次推进就收尾：没有 active 条目，worker 不再认领。
    const again = await advanceImportOnce(handle.db, deps({ chat: fakeChat() }));
    expect(again.advanced).toBe(false);
  });

  it("提炼这批：入队未提炼条目、重置批次基线，重复点击 409", async () => {
    const jobId = await newJob({ autoExtract: false });
    alignJobClock(jobId);
    const ids = await uploadMany(jobId, 2, "入队");
    for (const id of ids) setStage(id, "pending_extract", "未开启自动提炼：本作业 2 篇草稿已停在未提炼。");
    handle.db
      .update(importJobs)
      .set({
        status: "partial",
        pendingExtract: 2,
        summaryJson: JSON.stringify({ newTags: [], newCategories: [], stopReason: "旧原因" }),
        extractCalls: 7,
        extractBudgetBase: 5,
      })
      .where(eq(importJobs.id, jobId))
      .run();

    const result = queueExtractBatch(handle.db, owner(), jobId);

    expect(result.queued).toBe(2);
    expect(result.job.status).toBe("running");
    expect(result.job.pendingExtract).toBe(0);
    expect(result.job.extractCallsUsed).toBe(0);
    expect(ids.map((id) => itemRow(id).stage)).toEqual(["ready", "ready"]);

    const job = jobRow(jobId);
    expect(job.extractBudgetBase).toBe(job.extractCalls);
    expect(job.extractStartedAt).toBeTruthy();
    expect(job.error).toBeNull();
    expect(JSON.parse(job.summaryJson ?? "{}").stopReason).toBeNull();
    expect(JSON.parse(job.summaryJson ?? "{}").stopCode).toBeNull();

    // 幂等：第二次已落在 running，CAS 兜底。
    expect(() => queueExtractBatch(handle.db, owner(), jobId)).toThrow(/正在推进/);
    expect(jobRow(jobId).extractStartedAt).toBe(job.extractStartedAt);
    expect(jobRow(jobId).extractBudgetBase).toBe(job.extractBudgetBase);
  });

  it("提炼这批：已完成的作业返回 0 条，已取消的作业拒绝", async () => {
    const jobId = await newJob({ autoExtract: false });
    const ids = await uploadMany(jobId, 1, "已完成");
    for (const id of ids) setStage(id, "done");
    handle.db
      .update(importJobs)
      .set({ status: "done", done: 1, total: 1 })
      .where(eq(importJobs.id, jobId))
      .run();

    const result = queueExtractBatch(handle.db, owner(), jobId);
    expect(result.queued).toBe(0);
    expect(result.job.status).toBe("done");

    const cancelledId = await newJob({ autoExtract: false });
    cancelImportJob(handle.db, owner(), cancelledId);
    expect(() => queueExtractBatch(handle.db, owner(), cancelledId)).toThrow(/已取消/);

    expect(() => queueExtractBatch(handle.db, owner("u2"), jobId)).toThrow(/不存在/);
  });

  it("单条重试对未提炼条目返回 409", async () => {
    const jobId = await newJob({ autoExtract: false });
    const ids = await uploadMany(jobId, 1, "重试");
    setStage(ids[0], "pending_extract", "未开启自动提炼");

    expect(() => retryImportItem(handle.db, owner(), ids[0])).toThrow(
      /该条停在未提炼，请用「提炼这批」或打开草稿单独提炼/,
    );
  });

  it("部分完成的作业不能再上传、不能再取消", async () => {
    const jobId = await newJob({ autoExtract: false });
    alignJobClock(jobId);
    const ids = await uploadMany(jobId, 1, "闸门");
    setStage(ids[0], "pending_extract", "未开启自动提炼");
    handle.db
      .update(importJobs)
      .set({ status: "partial", pendingExtract: 1 })
      .where(eq(importJobs.id, jobId))
      .run();

    await expect(upload(jobId, "闸门后.txt", "另一份内容")).rejects.toThrow(/已结束/);
    expect(() => cancelImportJob(handle.db, owner(), jobId)).toThrow(/已结束/);
  });

  it("每日上限用完时停机，文案指向今日额度", async () => {
    const jobId = await newJob();
    alignJobClock(jobId);
    const ids = await uploadMany(jobId, 1, "每日");
    setStage(ids[0], "ready");
    updateImportBudget(handle.db, owner(), { dailyLimit: 20 });
    bumpDailyUsed(handle.db, localDateKey(new Date(now())), 20, now(), "u1");

    const result = await tick(deps({ chat: fakeChat() }));

    expect(result.stage).toBe("pending_extract");
    expect(itemRow(ids[0]).error).toContain("今日提炼额度已用完（20 / 20 次）");
    expect(jobRow(jobId).status).toBe("partial");
    expect(readImportBudget(handle.db, new Date(now())).dailyUsed).toBe(20);
  });

  it("新批次不因历史尾部的失败被判死", async () => {
    const jobId = await newJob({ autoExtract: false });
    alignJobClock(jobId);
    const ids = await uploadMany(jobId, 6, "窗口");
    for (const id of ids.slice(0, 5)) setStage(id, "failed", "解析失败：格式不支持");
    setStage(ids[5], "pending_extract", "未开启自动提炼");
    handle.db
      .update(importJobs)
      .set({ status: "partial", failed: 5, pendingExtract: 1 })
      .where(eq(importJobs.id, jobId))
      .run();

    // 触发一个新的批次窗口：5 条历史失败都在窗口之前，不参与连续失败计数。
    const queued = queueExtractBatch(handle.db, owner(), jobId);
    expect(queued.queued).toBe(1);
    expect(jobRow(jobId).status).toBe("running");

    // ADR-047 之后显式提炼会打开自动提炼，本批次会真的跑完，而不是被历史失败判死。
    await runUntilIdle(16, deps({ chat: fakeChat() }));
    expect(itemRow(ids[5]).stage).toBe("done");
    expect(jobRow(jobId).status).toBe("done");
    expect(jobRow(jobId).error).toBeNull();
  });

  it("整单判死时把未被租约的 ready 归位到未提炼", async () => {
    const jobId = await newJob();
    alignJobClock(jobId);
    const ids = await uploadMany(jobId, 6, "判死");
    const rows = ids.map(itemRow);
    // 前 5 条会解析失败，第 6 条已经到 ready 等推进。
    for (const row of rows.slice(0, 5)) await failParses(row.objectId);
    setStage(ids[5], "ready");

    await runUntilIdle(40, deps({ retryBaseMs: 0 }));

    expect(ids.slice(0, 5).map((id) => itemRow(id).stage)).toEqual([
      "failed",
      "failed",
      "failed",
      "failed",
      "failed",
    ]);

    const job = jobRow(jobId);
    expect(job.status).toBe("failed");
    expect(job.failed).toBe(5);
    // 留在 active 里的第 6 条被归位，作业不会卡在「永不推进」。
    expect(job.pendingExtract).toBe(1);
    expect(itemRow(ids[5]).stage).toBe("pending_extract");
  });
});

describe("一键提炼全部（ADR-041）", () => {
  function setStage(itemId: string, stage: string, error: string | null = null): void {
    handle.db
      .update(importItems)
      .set({ stage, error, updatedAt: now() })
      .where(eq(importItems.id, itemId))
      .run();
  }

  /** 作业窗口与测试时钟对齐：批次窗口从 created_at 起算。 */
  function alignJobClock(jobId: string): void {
    handle.db
      .update(importJobs)
      .set({ createdAt: now(), updatedAt: now() })
      .where(eq(importJobs.id, jobId))
      .run();
  }

  /** 建一个「已收尾、n 篇未提炼」的 partial 作业（可指定归属）。 */
  async function pendingJob(count: number, sub = "u1", tag = "批量") {
    const job = createImportJob(handle.db, owner(sub), { name: `${tag}导入`, autoExtract: false });
    alignJobClock(job.id);
    const ids: string[] = [];

    for (let index = 0; index < count; index += 1) {
      const { item } = await upload(job.id, `${tag}-${index}.txt`, `${CONTENT}\n\n${tag}${index}`, {
        actorSub: sub,
      });
      ids.push(item.id);
      setStage(item.id, "pending_extract", "未开启自动提炼");
    }

    handle.db
      .update(importJobs)
      .set({ status: "partial", pendingExtract: count })
      .where(eq(importJobs.id, job.id))
      .run();

    return { jobId: job.id, ids };
  }

  it("一次调用把多个作业的未提炼全部入队", async () => {
    const first = await pendingJob(2, "u1", "甲");
    const second = await pendingJob(3, "u1", "乙");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});

    try {
      const result = queueExtractAll(handle.db, owner());

      expect(result.queued).toBe(5);
      expect(result.skipped).toBe(0);
      expect(result.blocked).toEqual([]);
      expect(result.jobs).toHaveLength(2);
      expect(result.jobs).toEqual(
        expect.arrayContaining([
          { id: first.jobId, queued: 2 },
          { id: second.jobId, queued: 3 },
        ]),
      );

      for (const id of [...first.ids, ...second.ids]) {
        expect(itemRow(id).stage).toBe("ready");
        expect(itemRow(id).attempts).toBe(0);
      }
      for (const jobId of [first.jobId, second.jobId]) {
        expect(jobRow(jobId).status).toBe("running");
        expect(jobRow(jobId).pendingExtract).toBe(0);
        expect(jobRow(jobId).extractStartedAt).toBeTruthy();
      }

      expect(log).toHaveBeenCalledWith("[import] bulk extract jobs=2 queued=5 blocked=0");
    } finally {
      log.mockRestore();
    }
  });

  it("运行中的作业记 blocked，其余作业照常入队", async () => {
    const busy = await pendingJob(2, "u1", "在跑");
    handle.db
      .update(importJobs)
      .set({ status: "running" })
      .where(eq(importJobs.id, busy.jobId))
      .run();
    const waiting = await pendingJob(1, "u1", "在等");

    const result = queueExtractAll(handle.db, owner(), [busy.jobId, waiting.jobId]);

    expect(result.queued).toBe(1);
    expect(result.jobs).toEqual([{ id: waiting.jobId, queued: 1 }]);
    expect(result.blocked).toEqual([
      { id: busy.jobId, reason: "作业正在推进，不能重复提炼" },
    ]);
    // 被拒的作业一点没动，另一单照常推进。
    expect(jobRow(busy.jobId).status).toBe("running");
    expect(itemRow(busy.ids[0]).stage).toBe("pending_extract");
    expect(jobRow(waiting.jobId).status).toBe("running");
  });

  it("可入队条目为 0 时整单不动，记 skipped，不推成 running", async () => {
    const { jobId, ids } = await pendingJob(1, "u1", "空批次");
    setStage(ids[0], "done");

    const baseline = "2026-03-01T00:00:00.000Z";
    handle.db
      .update(importJobs)
      .set({
        status: "partial",
        done: 1,
        pendingExtract: 0,
        extractStartedAt: baseline,
        extractBudgetBase: 4,
        extractCalls: 4,
        error: "上一批的错误",
        summaryJson: JSON.stringify({
          newTags: [],
          newCategories: [],
          stopReason: "上一批停止原因",
        }),
      })
      .where(eq(importJobs.id, jobId))
      .run();
    const before = jobRow(jobId);

    const result = queueExtractAll(handle.db, owner(), [jobId]);

    expect(result).toEqual({ queued: 0, jobs: [], blocked: [], skipped: 1 });

    // jobs 表一个字段都没被写过：状态、批次窗口、预算基线、错误、停止原因、updated_at 全部保持原值。
    const after = jobRow(jobId);
    expect(after).toEqual(before);
    expect(after.status).toBe("partial");
    expect(after.extractStartedAt).toBe(baseline);
    expect(JSON.parse(after.summaryJson ?? "{}").stopReason).toBe("上一批停止原因");
  });

  it("可入队条目全被租约挡住时，单作业也返回 0 条而不是 409", async () => {
    const { jobId, ids } = await pendingJob(1, "u1", "租约");
    handle.db
      .update(importItems)
      .set({ stage: "ready", claimedAt: new Date(Date.now() + 3_600_000).toISOString() })
      .where(eq(importItems.id, ids[0]))
      .run();
    const before = jobRow(jobId);

    const result = queueExtractBatch(handle.db, owner(), jobId);

    expect(result.queued).toBe(0);
    expect(result.job.status).toBe("partial");
    expect(jobRow(jobId)).toEqual(before);
  });

  it("空库返回全 0，只打一行汇总日志", () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});

    try {
      const result = queueExtractAll(handle.db, owner());

      expect(result).toEqual({ queued: 0, jobs: [], blocked: [], skipped: 0 });
      expect(log).toHaveBeenCalledWith("[import] bulk extract jobs=0 queued=0 blocked=0");
    } finally {
      log.mockRestore();
    }
  });

  it("未知 id 与别人的作业都按不存在处理，且不改动对方作业", async () => {
    const theirs = await pendingJob(1, "u2", "他的");

    const result = queueExtractAll(handle.db, owner(), ["job-missing", theirs.jobId]);

    expect(result.queued).toBe(0);
    expect(result.jobs).toEqual([]);
    expect(result.blocked).toEqual([
      { id: "job-missing", reason: "不存在或无权访问" },
      { id: theirs.jobId, reason: "不存在或无权访问" },
    ]);
    expect(result.skipped).toBe(0);
    expect(jobRow(theirs.jobId).status).toBe("partial");
    expect(itemRow(theirs.ids[0]).stage).toBe("pending_extract");
  });

  it("缺省只挑本人的作业，跨账号的作业不进候选", async () => {
    const mine = await pendingJob(1, "u1", "我的");
    const theirs = await pendingJob(2, "u2", "他的");

    const result = queueExtractAll(handle.db, owner());

    expect(result.jobs).toEqual([{ id: mine.jobId, queued: 1 }]);
    expect(result.queued).toBe(1);
    expect(jobRow(theirs.jobId).status).toBe("partial");
    expect(jobRow(theirs.jobId).pendingExtract).toBe(2);
  });

  it("显式传了没有未提炼的作业记 skipped，不改状态也不进 jobs", async () => {
    const jobId = await newJob({ autoExtract: false });
    const { item } = await upload(jobId, "已完成.txt", CONTENT);
    setStage(item.id, "done");
    handle.db
      .update(importJobs)
      .set({ status: "done", done: 1, total: 1 })
      .where(eq(importJobs.id, jobId))
      .run();

    const result = queueExtractAll(handle.db, owner(), [jobId]);

    expect(result).toEqual({ queued: 0, jobs: [], blocked: [], skipped: 1 });
    expect(jobRow(jobId).status).toBe("done");
  });

  it("已取消的作业进 blocked，用与单作业接口一致的文案", async () => {
    const jobId = await newJob({ autoExtract: false });
    cancelImportJob(handle.db, owner(), jobId);

    const result = queueExtractAll(handle.db, owner(), [jobId]);

    expect(result.blocked).toEqual([{ id: jobId, reason: "作业已取消，不能提炼" }]);
    expect(jobRow(jobId).status).toBe("cancelled");
  });

  it("状态不在可入队范围（paused）时记 blocked，不让整次请求失败", async () => {
    const { jobId } = await pendingJob(1, "u1", "暂停");
    handle.db.update(importJobs).set({ status: "paused" }).where(eq(importJobs.id, jobId)).run();

    const result = queueExtractAll(handle.db, owner(), [jobId]);

    expect(result.queued).toBe(0);
    expect(result.blocked).toEqual([{ id: jobId, reason: "作业没有待提炼的草稿" }]);
    expect(jobRow(jobId).status).toBe("paused");
  });

  it("jobIds 形状与上限：省略为全部，非字符串数组或超过 100 个都是 400", () => {
    expect(parseBulkExtractJobIds(undefined)).toBeUndefined();
    expect(parseBulkExtractJobIds(null)).toBeUndefined();
    expect(parseBulkExtractJobIds([])).toEqual([]);
    // 去空白、去重，保持首次出现的顺序。
    expect(parseBulkExtractJobIds([" b ", "a", "b", ""])).toEqual(["b", "a"]);
    expect(() => parseBulkExtractJobIds("abc")).toThrow(/jobIds 必须是字符串数组/);
    expect(() => parseBulkExtractJobIds(["a", 1])).toThrow(/jobIds 必须是字符串数组/);
    expect(() =>
      parseBulkExtractJobIds(Array.from({ length: 101 }, (_, index) => `j-${index}`)),
    ).toThrow(/一次最多提炼 100 个作业/);
    expect(
      parseBulkExtractJobIds(Array.from({ length: 100 }, (_, index) => `j-${index}`)),
    ).toHaveLength(100);
  });

  it("显式空数组按「一个都不选」处理，不退化成全部", async () => {
    await pendingJob(1, "u1", "保底");

    const result = queueExtractAll(handle.db, owner(), []);

    expect(result).toEqual({ queued: 0, jobs: [], blocked: [], skipped: 0 });
    expect(jobRow(handle.db.select().from(importJobs).all()[0].id).status).toBe("partial");
  });
});

describe("取消与归属", () => {
  it("取消后不再推进，也不能继续上传", async () => {
    const jobId = await newJob();
    const { item } = await upload(jobId, "取消前.txt", CONTENT);

    const cancelled = cancelImportJob(handle.db, owner(), jobId);
    expect(cancelled.status).toBe("cancelled");

    const advance = await advanceImportOnce(handle.db, deps());
    expect(advance.advanced).toBe(false);
    expect(itemRow(item.id).stage).toBe("uploaded");

    await expect(upload(jobId, "取消后.txt", "别的文件内容")).rejects.toThrow(/已结束/);
    expect(() => cancelImportJob(handle.db, owner(), jobId)).not.toThrow();
  });

  it("别人的作业不能查看详情", () => {
    const job = createImportJob(handle.db, owner(), { name: "私有作业" });

    expect(() => getImportJob(handle.db, owner("u2"), job.id)).toThrow(/不存在/);
  });
});

describe("指定大类（ADR-036）", () => {
  it("分类不存在时按名新建，作业记住这个分类", () => {
    const job = createImportJob(handle.db, owner(), {
      name: "姜胡说知识库导入",
      category: "姜胡说知识库",
    });

    expect(job.categoryCode).toBeTruthy();
    const category = handle.db
      .select()
      .from(categories)
      .where(eq(categories.code, job.categoryCode!))
      .get()!;
    expect(category.label).toBe("姜胡说知识库");

    const again = createImportJob(handle.db, owner(), { name: "再来一次", category: "姜胡说知识库" });
    expect(again.categoryCode).toBe(job.categoryCode);
  });

  it("分类阶段把草稿钉在指定大类，模型只贡献标签", async () => {
    const serviceDeps = deps({ chat: fakeChat() });
    const job = createImportJob(handle.db, owner(), { name: "锁大类", category: "姜胡说知识库" });
    const { item } = await upload(job.id, "笔记.md", CONTENT, { deps: serviceDeps });

    // 假模型照旧答「课程」，指定大类必须覆盖它。
    await runUntilIdle(12, serviceDeps);

    const object = await getObject(handle.db, "u1", itemRow(item.id).objectId!);
    expect(object.category).toBe(job.categoryCode);
    expect(object.tags).toContain("复盘");
    expect(itemRow(item.id).aiCategory).toBe("姜胡说知识库");
  });
});

describe("推进租约（ADR-036）", () => {
  it("被别的推进者认领时不再选中，推进结束后释放租约", async () => {
    const jobId = await newJob();
    const { item } = await upload(jobId, "认领.txt", CONTENT);

    handle.db
      .update(importItems)
      .set({ claimedAt: new Date(clock + 600_000).toISOString(), claimedBy: "other" })
      .where(eq(importItems.id, item.id))
      .run();

    const blocked = await advanceImportOnce(handle.db, deps(), { workerId: "me" });
    expect(blocked.advanced).toBe(false);
    expect(itemRow(item.id).stage).toBe("uploaded");

    handle.db
      .update(importItems)
      .set({ claimedAt: new Date(clock - 1_000).toISOString(), claimedBy: "other" })
      .where(eq(importItems.id, item.id))
      .run();

    const done = await advanceImportOnce(handle.db, deps(), { workerId: "me" });
    expect(done.advanced).toBe(true);
    expect(itemRow(item.id).claimedAt).toBeNull();
    expect(itemRow(item.id).claimedBy).toBeNull();
  });

  it("两个推进者同时上手，只有先到的那个推进该条目", async () => {
    const jobId = await newJob();
    const { item } = await upload(jobId, "并发.txt", CONTENT);

    const [first, second] = await Promise.all([
      advanceImportOnce(handle.db, deps(), { workerId: "a" }),
      advanceImportOnce(handle.db, deps(), { workerId: "b" }),
    ]);

    expect([first.advanced, second.advanced].filter(Boolean)).toHaveLength(1);
    // 两个推进者都只处理了这一条，没有重复上传文档。
    expect(gateway.documents.size).toBe(1);
    expect(itemRow(item.id).stage).not.toBe("uploaded");
  });
});
