import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  computeIngestScore,
  insertIngestItems,
  listIngestItems,
  listPendingAssessmentItems,
  parseIngestAssessment,
  readIngestEnabled,
  runIngest,
  runIngestTick,
  writeIngestEnabled,
  type IngestBridgeClient,
  type IngestItemInput,
} from "../../src/modules/ingest";
import {
  AI_NEWS_HOT_URL,
  type AiNewsHttpClient,
  type AiNewsHttpResponse,
} from "../../src/modules/ai-news";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import {
  auditEvents,
  categories,
  ingestItems,
  lifecycleJobs,
  objects,
  settings,
  tags,
} from "../../src/server/db/schema";
import { seedCategory, seedTag } from "../helpers/seed";

const actor = {
  sub: "owner-ingest",
  userId: "u-ingest",
  permissions: ["settings:write", "system:read"],
};

const NOW = new Date("2026-12-13T08:00:00.000Z");

let jobCategoryCode = "";

function item(overrides: Partial<IngestItemInput> = {}): IngestItemInput {
  return {
    source: "aihot",
    url: "https://example.com/a",
    urlKey: "https://example.com/a",
    title: "简历初筛的判断标准",
    titleHash: "a".repeat(64),
    summary: "一篇讲简历初筛标准的文章",
    bodyText: "正文",
    author: null,
    publishedAt: null,
    signals: {},
    raw: {},
    fetchedAt: NOW.toISOString(),
    ...overrides,
  };
}

function assessmentJson(
  score = 80,
  contentKind: "news" | "evergreen" = "evergreen",
): string {
  return JSON.stringify({
    contentKind,
    kindReason:
      contentKind === "news"
        ? "事件主体是模型发布，价值随当天时效快速衰减"
        : "文中给出了可复用的判断标准与操作步骤",
    dimensions: {
      relevance: score,
      density: score,
      timeliness: score,
      reusability: score,
      originality: score,
    },
    reason:
      contentKind === "news"
        ? "当天事件播报，缺少可复用方法"
        : "有具体方法与可复用标准",
    keyPoints: ["要点一", "要点二", "要点三"],
    summary: "这篇内容给出了一套可复用的简历初筛判断标准，适合转成资产长期查阅。",
  });
}

function classificationJson(): string {
  return JSON.stringify({
    title: "",
    category: "求职",
    tags: ["简历筛选", "初筛标准"],
    confidence: 0.9,
    summary: "关于简历初筛的内容。",
  });
}

/**
 * 同一个 chat 注入同时服务初判与分类：按系统提示词分流。
 * 这样测试走真实 parse / classifyAndTag / 落库链路，不 mock 业务函数。
 */
function fakeChat(
  score = 80,
  resolveKind?: (userPrompt: string) => "news" | "evergreen",
  classify?: (userPrompt: string) => string,
) {
  return async ({ system, user }: { system: string; user: string }) => {
    if (system.includes("内容筛选员")) {
      const kind = resolveKind?.(user) ?? "evergreen";
      return assessmentJson(score, kind);
    }
    return classify ? classify(user) : classificationJson();
  };
}

const DEFAULT_AI_NEWS_ITEMS: Array<Record<string, unknown>> = [
  {
    id: "ai-1",
    title: "AI 产品发布与工作方法",
    summary: "一条 AI 热点摘要",
    source: { name: "示例来源" },
    links: {
      aihot: "https://aihot.news/items/ai-1",
      original: "https://example.com/ai-1",
    },
    publishedAt: "2026-12-13T01:00:00.000Z",
    discoveredAt: "2026-12-13T01:05:00.000Z",
    category: "ai-products",
    score: 90,
  },
];

class FakeAiNewsClient implements AiNewsHttpClient {
  constructor(private readonly items: Array<Record<string, unknown>> = DEFAULT_AI_NEWS_ITEMS) {}

  async get(url: string): Promise<AiNewsHttpResponse> {
    if (url.includes("hot-topics") || url === AI_NEWS_HOT_URL) {
      return { status: 200, etag: null, json: { items: [] } };
    }
    return {
      status: 200,
      etag: null,
      json: { items: this.items },
    };
  }
}

function fakeBridge(existing = false): IngestBridgeClient {
  return {
    async collect(source) {
      if (source === "github_trending") {
        return {
          ok: true,
          items: [
            {
              title: "owner / repo",
              url: "https://github.com/owner/repo",
              summary: "一个当日的开源项目",
              author: null,
              publishedAt: null,
              signals: { 语言: "TypeScript", "今日新增 star": 100, "总 star": 1000 },
            },
          ],
        };
      }
      return {
        ok: true,
        items: [
          {
            title: existing ? "同一篇论文" : "一篇新的论文",
            url: "https://huggingface.co/papers/2601.00001",
            summary: "论文摘要",
            author: "Alice, Bob",
            publishedAt: "2026-12-13T02:00:00.000Z",
            signals: { 点赞: 42 },
          },
        ],
      };
    },
  };
}

describe("内容入库：归一化、去重与阈值", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    jobCategoryCode = seedCategory(handle, "求职");
  });

  afterEach(() => {
    handle.close();
  });

  it("URL 去跟踪参数后唯一；同来源同标题 7 天内只留一条", () => {
    const first = insertIngestItems(
      handle.db,
      actor.sub,
      [item({ url: "https://example.com/a?utm_source=x", urlKey: "https://example.com/a" })],
      NOW,
    );
    expect(first.inserted).toBe(1);

    const sameUrl = insertIngestItems(
      handle.db,
      actor.sub,
      [item({ url: "https://example.com/a#top", urlKey: "https://example.com/a" })],
      NOW,
    );
    expect(sameUrl.inserted).toBe(0);
    expect(sameUrl.duplicates).toBe(1);

    const sameTitle = insertIngestItems(
      handle.db,
      actor.sub,
      [
        item({
          url: "https://example.com/b",
          urlKey: "https://example.com/b",
          title: "简历初筛的判断标准！",
          titleHash: "a".repeat(64),
        }),
      ],
      NOW,
    );
    expect(sameTitle.inserted).toBe(0);
    expect(sameTitle.duplicates).toBe(1);
  });

  it("7 天窗口外同标题可以再进；与已有资产同标题不导入", () => {
    insertIngestItems(handle.db, actor.sub, [item()], NOW);

    const later = new Date(NOW.getTime() + 8 * 86_400_000);
    const afterWindow = insertIngestItems(
      handle.db,
      actor.sub,
      [
        item({
          url: "https://example.com/c",
          urlKey: "https://example.com/c",
        }),
      ],
      later,
    );
    expect(afterWindow.inserted).toBe(1);

    handle.sqlite
      .prepare(
        `insert into objects (id, type, title, title_norm, library, source, origin, category_code, priority, owner_sub, revision, created_at, updated_at)
         values ('obj-existing', 'work', '已有资产标题', '已有资产标题', 'external', 'handwritten', 'self', ?, 'medium', ?, 1, ?, ?)`,
      )
      .run(jobCategoryCode, actor.sub, NOW.toISOString(), NOW.toISOString());

    const assetDupe = insertIngestItems(
      handle.db,
      actor.sub,
      [
        item({
          source: "hf_papers",
          url: "https://example.com/d",
          urlKey: "https://example.com/d",
          title: "已有资产标题",
          titleHash: "b".repeat(64),
        }),
      ],
      NOW,
    );
    expect(assetDupe.inserted).toBe(0);
    expect(assetDupe.duplicates).toBe(1);
  });

  it("固定权重算分，低于阈值只存档", () => {
    expect(
      computeIngestScore({
        relevance: 80,
        density: 70,
        timeliness: 60,
        reusability: 75,
        originality: 50,
      }),
    ).toBe(71);

    const low = parseIngestAssessment(assessmentJson(30), "fake", NOW.toISOString());
    expect(low.score).toBe(30);
    expect(() => parseIngestAssessment('{"dimensions":{}}', "fake", NOW.toISOString())).toThrow();
  });

  it("待初判队列只取还没通过 / 没转草稿的条目", () => {
    insertIngestItems(handle.db, actor.sub, [item()], NOW);
    expect(listPendingAssessmentItems(handle.db, actor.sub, 10)).toHaveLength(1);
  });
});

describe("内容入库：转草稿与生命周期接入", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    jobCategoryCode = seedCategory(handle, "求职");
  });

  afterEach(() => {
    handle.close();
  });

  it("三个源通过初判后生成外库资产草稿并进入评分队列", async () => {
    const report = await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: fakeBridge(),
      deps: { chat: fakeChat(80), model: "fake" },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    expect(report.status).toBe("ok");
    expect(report.inserted).toBe(3);
    expect(report.passed).toBe(3);
    expect(report.drafted).toBe(3);

    const assets = handle.db.select().from(objects).all();
    expect(assets).toHaveLength(3);
    for (const asset of assets) {
      expect(asset.type).toBe("asset");
      expect(asset.library).toBe("external");
      expect(asset.aiStatus).toBe("unscored");
      expect(asset.categoryCode).toBe(jobCategoryCode);
    }

    const jobs = handle.db.select().from(lifecycleJobs).all();
    expect(jobs).toHaveLength(3);
    expect(jobs.map((job) => job.action)).toEqual(["score", "score", "score"]);

    const rows = listIngestItems(handle.db, actor.sub, { limit: 10 });
    expect(rows.every((row) => row.status === "draft")).toBe(true);
    expect(rows.every((row) => row.destination === "asset")).toBe(true);
    expect(rows.every((row) => row.aiKind === "evergreen")).toBe(true);
    expect(rows.every((row) => row.draftObjectId !== null)).toBe(true);
    expect(rows.every((row) => row.tags.length >= 1)).toBe(true);
  });

  it("news 只进新闻池，分数再高也不转资产", async () => {
    const report = await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: { chat: fakeChat(95, () => "news"), model: "fake" },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    expect(report.status).toBe("ok");
    expect(report.news).toBe(1);
    expect(report.passed).toBe(0);
    expect(report.drafted).toBe(0);
    expect(handle.db.select().from(objects).all()).toHaveLength(0);
    expect(handle.db.select().from(lifecycleJobs).all()).toHaveLength(0);

    const row = handle.db.select().from(ingestItems).all()[0];
    expect(row?.status).toBe("news");
    expect(row?.destination).toBe("news");
    expect(row?.aiStatus).toBe("news");
    expect(row?.aiKind).toBe("news");
    expect(row?.aiKindReason).toContain("时效");
  });

  it("低于阈值的条目只存档，不转草稿", async () => {
    const report = await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: { chat: fakeChat(30), model: "fake" },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    expect(report.rejected).toBe(1);
    expect(report.drafted).toBe(0);
    expect(handle.db.select().from(objects).all()).toHaveLength(0);
    expect(handle.db.select().from(lifecycleJobs).all()).toHaveLength(0);

    const rows = handle.db.select().from(ingestItems).all();
    expect(rows[0]?.status).toBe("archived");
    expect(rows[0]?.destination).toBe("archive");
    expect(rows[0]?.aiStatus).toBe("rejected");
  });

  it("第二次抓到同一批只计去重，不重复转草稿", async () => {
    const options = {
      trigger: "manual" as const,
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: fakeBridge(),
      deps: { chat: fakeChat(80), model: "fake" },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    };
    await runIngest(handle.db, actor, options);
    const second = await runIngest(handle.db, actor, options);

    expect(second.inserted).toBe(0);
    expect(second.duplicates).toBe(3);
    expect(second.drafted).toBe(0);
    expect(handle.db.select().from(objects).all()).toHaveLength(3);
  });

  it("分类覆盖不了时可以新建，并写词表与审计", async () => {
    handle.sqlite.prepare("delete from categories").run();
    seedCategory(handle, "未分类", "uncategorized");

    await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: {
        chat: async ({ system }: { system: string }) =>
          system.includes("内容筛选员")
            ? assessmentJson(90)
            : JSON.stringify({
                title: "",
                category: "职业发展",
                tags: ["新标签一", "新标签二", "新标签三", "新标签四"],
                confidence: 0.95,
                summary: "分类测试。",
              }),
        model: "fake",
      },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    const asset = handle.db.select().from(objects).all()[0];
    const created = handle.db
      .select()
      .from(categories)
      .all()
      .find((row) => row.label === "职业发展");
    expect(created).toBeTruthy();
    expect(asset?.categoryCode).toBe(created?.code);
    expect(asset?.categoryCode).not.toBe("uncategorized");

    const auditActions = handle.db
      .select()
      .from(auditEvents)
      .all()
      .map((row) => row.action);
    expect(auditActions).toContain("vocabulary.category.create");
    expect(auditActions).toContain("ingest.vocabulary");
    // 标签新增上限 3 个：第四个新标签不再建。
    const createdTags = handle.db.select().from(tags).all();
    expect(createdTags).toHaveLength(3);
  });

  it("新分类与现有分类相近时先复用，不重复建", async () => {
    await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: {
        chat: async ({ system }: { system: string }) =>
          system.includes("内容筛选员")
            ? assessmentJson(90)
            : JSON.stringify({
                title: "",
                category: "求职面试",
                tags: ["简历筛选"],
                confidence: 0.95,
                summary: "相近分类测试。",
              }),
        model: "fake",
      },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    const categoryRows = handle.db.select().from(categories).all();
    expect(categoryRows.some((row) => row.label === "求职")).toBe(true);
    expect(categoryRows.some((row) => row.label === "求职面试")).toBe(false);
    const asset = handle.db.select().from(objects).all()[0];
    expect(asset?.categoryCode).toBe(jobCategoryCode);

    const vocabAudit = handle.db
      .select()
      .from(auditEvents)
      .all()
      .find((row) => row.action === "ingest.vocabulary");
    expect(vocabAudit?.detail).toContain("求职面试");
  });

  it("大类只从真实工作台分类里选，旧内容形态不进入模型范围", async () => {
    handle.sqlite.prepare("delete from categories").run();
    const legacyCode = seedCategory(handle, "旧文章形态", "article");
    const toolsCode = seedCategory(handle, "工具");
    seedTag(handle, "AI Agent");
    let classifyPrompt = "";

    await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: {
        chat: async ({ system, user }: { system: string; user: string }) => {
          if (system.includes("内容筛选员")) return assessmentJson(90);
          classifyPrompt = user;
          return JSON.stringify({
            title: "",
            category: "工具",
            tags: ["AI Agent"],
            confidence: 0.95,
            summary: "分类范围测试。",
          });
        },
        model: "fake",
      },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    expect(classifyPrompt).toContain("工具");
    expect(classifyPrompt).not.toContain("旧文章形态");
    const asset = handle.db.select().from(objects).all()[0];
    expect(asset?.categoryCode).toBe(toolsCode);
    expect(asset?.categoryCode).not.toBe(legacyCode);
  });

  it("两条草稿各自都有标签，前一条不会耗尽整轮新标签预算", async () => {
    const report = await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient([
        {
          id: "ai-a",
          title: "第一篇：可复用的 Agent 工作系统",
          summary: "第一篇摘要",
          source: { name: "示例来源" },
          links: {
            aihot: "https://aihot.news/items/ai-a",
            original: "https://example.com/ai-a",
          },
          publishedAt: "2026-12-13T01:00:00.000Z",
          category: "ai-products",
          score: 90,
        },
        {
          id: "ai-b",
          title: "第二篇：可复用的个人知识库方法",
          summary: "第二篇摘要",
          source: { name: "示例来源" },
          links: {
            aihot: "https://aihot.news/items/ai-b",
            original: "https://example.com/ai-b",
          },
          publishedAt: "2026-12-13T02:00:00.000Z",
          category: "ai-products",
          score: 90,
        },
      ]),
      bridgeClient: null,
      deps: {
        chat: fakeChat(90, undefined, (user) =>
          JSON.stringify({
            title: "",
            category: "求职",
            tags: user.includes("第一篇")
              ? ["甲一", "甲二", "甲三"]
              : ["乙一", "乙二", "乙三"],
            confidence: 0.95,
            summary: "标签预算测试。",
          }),
        ),
        model: "fake",
      },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    expect(report.drafted).toBe(2);
    const rows = listIngestItems(handle.db, actor.sub, { limit: 10 });
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.tags).toHaveLength(3);
    expect(handle.db.select().from(tags).all()).toHaveLength(6);
  });

  it("已有标签按 normalized 匹配复用，不重复新建", async () => {
    seedTag(handle, "Resume Screening");

    await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: {
        chat: fakeChat(90, undefined, () =>
          JSON.stringify({
            title: "",
            category: "求职",
            tags: ["resume screening"],
            confidence: 0.95,
            summary: "标签复用测试。",
          }),
        ),
        model: "fake",
      },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    const row = listIngestItems(handle.db, actor.sub, { limit: 10 })[0];
    expect(row?.tags).toEqual(["Resume Screening"]);
    expect(handle.db.select().from(tags).all()).toHaveLength(1);
  });

  it("模型没给标签时按正文复用现有标签，保证回写", async () => {
    seedTag(handle, "产品");

    await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: {
        chat: fakeChat(90, undefined, () =>
          JSON.stringify({
            title: "",
            category: "求职",
            tags: [],
            confidence: 0.95,
            summary: "标签兜底测试。",
          }),
        ),
        model: "fake",
      },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    const row = listIngestItems(handle.db, actor.sub, { limit: 10 })[0];
    expect(row?.tags).toContain("产品");
    expect(handle.db.select().from(tags).all()).toHaveLength(1);
  });

  it("新建分类后按共同标签回溯已有入库草稿，并保留旧分类", async () => {
    const tagOne = seedTag(handle, "resume-screening");
    const tagTwo = seedTag(handle, "interview-method");
    handle.sqlite
      .prepare(
        `insert into objects (id, type, title, title_norm, library, source, origin, category_code,
           priority, owner_sub, revision, created_at, updated_at, source_type, ai_status)
         values ('obj-prior', 'asset', '一篇旧草稿', '一篇旧草稿', 'external', 'imported', 'imported',
           'uncategorized', 'medium', ?, 1, ?, ?, 'external_direct', 'unscored')`,
      )
      .run(actor.sub, NOW.toISOString(), NOW.toISOString());
    handle.sqlite
      .prepare("insert into object_tags (object_id, tag_id) values (?, ?), (?, ?)")
      .run("obj-prior", tagOne, "obj-prior", tagTwo);
    handle.sqlite
      .prepare(
        `insert into ingest_items (id, owner_sub, source, url, url_key, title, title_hash,
           summary, body_text, fetched_at, status, destination, ai_status, draft_object_id,
           created_at, updated_at)
         values ('ingest-prior', ?, 'aihot', 'https://example.com/prior',
           'https://example.com/prior', '一篇旧草稿', ?, '', '', ?, 'draft', 'asset',
           'passed', 'obj-prior', ?, ?)`,
      )
      .run(
        actor.sub,
        "c".repeat(64),
        NOW.toISOString(),
        NOW.toISOString(),
        NOW.toISOString(),
      );

    await runIngest(handle.db, actor, {
      trigger: "manual",
      now: NOW,
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: {
        chat: async ({ system }: { system: string }) =>
          system.includes("内容筛选员")
            ? assessmentJson(90)
            : JSON.stringify({
                title: "",
                category: "职业发展",
                tags: ["resume-screening", "interview-method"],
                confidence: 0.95,
                summary: "回溯测试。",
              }),
        model: "fake",
      },
      perSource: 10,
      maxAssess: 10,
      maxDrafts: 10,
      minScore: 60,
    });

    const synced = handle.db
      .select()
      .from(objects)
      .all()
      .find((row) => row.id === "obj-prior");
    const newCategory = handle.db
      .select()
      .from(categories)
      .all()
      .find((row) => row.label === "职业发展");
    expect(synced?.categoryCode).toBe(newCategory?.code);

    const syncAudit = handle.db
      .select()
      .from(auditEvents)
      .all()
      .find((row) => row.action === "ingest.category.sync");
    expect(syncAudit?.detail).toContain('"previousCategoryCode":"uncategorized"');
  });
});

describe("内容入库：每日调度开关", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    seedCategory(handle, "求职");
  });

  afterEach(() => {
    handle.close();
  });

  it("默认开；关掉后到点也不跑，手工 runIngest 不受影响", async () => {
    expect(readIngestEnabled(handle.db)).toBe(true);
    writeIngestEnabled(handle.db, actor, false, NOW.toISOString());
    expect(readIngestEnabled(handle.db)).toBe(false);

    const tick = await runIngestTick(handle.db, actor, {
      now: new Date("2026-12-13T09:00:00.000Z"),
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: { chat: fakeChat(80), model: "fake" },
    });
    expect(tick).toBeNull();

    const manual = await runIngest(handle.db, actor, {
      trigger: "manual",
      now: new Date("2026-12-13T09:00:00.000Z"),
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: { chat: fakeChat(80), model: "fake" },
    });
    expect(manual.inserted).toBe(1);
  });

  it("到点后一天只跑一次", async () => {
    const options = {
      now: new Date("2026-12-13T09:00:00.000Z"),
      aihotClient: new FakeAiNewsClient(),
      bridgeClient: null,
      deps: { chat: fakeChat(80), model: "fake" },
    };

    const first = await runIngestTick(handle.db, actor, options);
    expect(first?.status).toBe("ok");
    const second = await runIngestTick(handle.db, actor, options);
    expect(second).toBeNull();

    const claimed = handle.db
      .select()
      .from(settings)
      .all()
      .find((row) => row.key === "ingest:last_run");
    expect(claimed?.valueEncrypted).toBe("2026-12-13");
  });
});
