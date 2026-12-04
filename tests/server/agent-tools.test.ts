import { readFileSync } from "node:fs";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildValueScores } from "../../src/domain/value";
import { DomainError } from "../../src/domain/errors";
import type { BusinessObject } from "../../src/domain/objects";
import { agentToolNames, permissionForAgentTool } from "../../src/server/agent-tools/contract";
import { serveAgentToolsGet, serveAgentToolsPost } from "../../src/server/agent-tools/http";
import { invokeAgentTool, parseAgentToolCall } from "../../src/server/agent-tools/invoke";
import type {
  LightragDeleteResult,
  LightragDocumentPage,
  LightragSubgraph,
} from "../../src/server/adapters/lightrag/client";
import { toActor } from "../../src/server/authz";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { lifecycleJobs } from "../../src/server/db/schema";
import type { Session } from "../../src/server/ports/session";
import { SqliteContentStore } from "../../src/server/repositories/sqlite-content-store";
import { SqliteObjectRepository } from "../../src/server/repositories/sqlite-object-repository";
import type { GraphGateway } from "../../src/server/services/graph-service";
import { exportKnowledgePack } from "../../src/server/services/knowledge-pack-service";
import { getObject, listObjects } from "../../src/server/services/object-service";
import { searchContent, type SearchGateway } from "../../src/server/services/search-service";
import { listObjectContent } from "../../src/server/services/content-service";

/**
 * 阶段 2：agent-tools 只读转发。
 * 成功体与原服务一致；他人的 id 是 404；作品不是资产；调用不写库。
 */

const OWNER = "agent-tools-owner";
const OTHER = "agent-tools-other";
const at = "2026-12-04T00:00:00.000Z";

function session(sub: string, permissions: string[]): Session {
  return {
    sub,
    name: "测试",
    email: null,
    userId: null,
    permissions,
    isAdmin: false,
  };
}

const reader = session(OWNER, ["object:read"]);
const exporter = session(OWNER, ["object:read", "object:export"]);
const stranger = session("agent-tools-nobody", []);

function scores(point: number) {
  return buildValueScores({
    scores: {
      practice: point,
      reuse: point,
      transferability: point,
      uniqueness: point,
      timeliness: point,
    },
    assessedAt: at,
    model: "test",
    source: "model",
  });
}

class FakeGraph implements GraphGateway {
  subgraph: LightragSubgraph = { nodes: [], edges: [] };
  labels: string[] = [];

  async insertText(): Promise<void> {}

  async listDocuments(): Promise<LightragDocumentPage> {
    return { documents: [], total: 0 };
  }

  async deleteDocuments(): Promise<LightragDeleteResult> {
    return { status: "unknown", message: "" };
  }

  async query(): Promise<{ response: string; references: [] }> {
    return { response: "", references: [] };
  }

  async listLabels(): Promise<string[]> {
    return this.labels;
  }

  async getSubgraph(): Promise<LightragSubgraph> {
    return this.subgraph;
  }
}

let handle: DatabaseHandle;
let repo: SqliteObjectRepository;

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterAll(() => {
  handle.close();
});

beforeEach(() => {
  handle.sqlite.exec(`
    DELETE FROM lifecycle_jobs;
    DELETE FROM sync_jobs;
    DELETE FROM library_events;
    DELETE FROM content_refs;
    DELETE FROM audit_events;
    DELETE FROM value_assessment_history;
    DELETE FROM object_tags;
    DELETE FROM objects;
  `);
  repo = new SqliteObjectRepository(handle.db);
});

async function externalAsset(title: string, ownerSub = OWNER): Promise<BusinessObject> {
  return repo.create({
    type: "asset",
    title,
    library: "external",
    ownerSub,
    aiStatus: "unscored",
    description: `${title}的说明`,
  });
}

async function internalAsset(title: string, point: number, ownerSub = OWNER): Promise<BusinessObject> {
  const value = scores(point);
  return repo.create({
    type: "asset",
    title,
    library: "internal",
    ownerSub,
    category: "course",
    aiStatus: "approved",
    valueLevel: value.level,
    valueScores: value,
    valueAssessedAt: value.assessedAt,
    contentSnapshot: `${title}的快照`,
    sourceType: "external_direct",
  });
}

function fingerprint() {
  return {
    objects: handle.sqlite
      .prepare(
        `select id, revision, updated_at, library, ai_status, value_level, title
           from objects order by id`,
      )
      .all(),
    refs: handle.sqlite.prepare("select count(*) as n from content_refs").get(),
    syncJobs: handle.sqlite.prepare("select count(*) as n from sync_jobs").get(),
    lifecycleJobs: handle.sqlite.prepare("select count(*) as n from lifecycle_jobs").get(),
    history: handle.sqlite.prepare("select count(*) as n from value_assessment_history").get(),
    audits: handle.sqlite.prepare("select count(*) as n from audit_events").get(),
  };
}

async function call(body: unknown, who: Session | null = reader) {
  const response = await serveAgentToolsPost(who, body, {
    db: handle.db,
    env: {},
    now: new Date("2026-12-04T03:00:00.000Z"),
  });
  return { status: response.status, body: await response.json() };
}

describe("agent-tools 契约", () => {
  it("只登记九个只读工具，知识包单独要导出权限", () => {
    expect([...agentToolNames]).toEqual([
      "search",
      "get_asset",
      "list_assets",
      "list_asset_content",
      "query_graph",
      "list_graph_labels",
      "list_graph_documents",
      "get_knowledge_pack",
      "get_lifecycle_status",
    ]);
    expect(permissionForAgentTool("search")).toBe("object:read");
    expect(permissionForAgentTool("get_knowledge_pack")).toBe("object:export");
    expect(permissionForAgentTool("get_lifecycle_status")).toBe("object:read");

    const invokeSource = readFileSync("src/server/agent-tools/invoke.ts", "utf8");
    expect(invokeSource).toMatch(/readLifecycleQueueStatus/);
    expect(invokeSource).not.toMatch(
      /scoreExternalAsset|practiceObject|uploadObjectContent|changeObjectStatus|enqueueJob|\bqueryGraph\b|requeueFailedScores|runLifecycleScoreOnce|runLifecycleScorePass/,
    );
    const routeSource = readFileSync("src/app/api/agent-tools/route.ts", "utf8");
    expect(routeSource).toContain("requirePermission(");
    expect(routeSource).not.toMatch(/scoreExternalAsset|practiceObject/);
  });

  it("未登录是 401，未知工具与坏请求在有读权限之后才返回", async () => {
    const anonymous = await call({ tool: "get_asset", input: { id: "x" } }, null);
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe("UNAUTHORIZED");

    const nameless = await call({ input: {} }, stranger);
    expect(nameless.status).toBe(403);
    expect(nameless.body.error.code).toBe("FORBIDDEN");

    const unknown = await call({ tool: "practice", input: {} });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("UNKNOWN_TOOL");
    expect(unknown.body.error.details.allowed).toEqual([...agentToolNames]);

    const notObject = await call([]);
    expect(notObject.status).toBe(400);
    expect(notObject.body.error.code).toBe("VALIDATION_FAILED");

    expect(() => parseAgentToolCall({ tool: "search", input: [] })).toThrow(DomainError);
  });

  it("目录只给有 object:read 的会话", async () => {
    const denied = serveAgentToolsGet(null, handle.db);
    expect(denied.status).toBe(401);

    const listed = serveAgentToolsGet(reader, handle.db);
    expect(listed.status).toBe(200);
    const body = await listed.json();
    expect(body.readonly).toBe(true);
    expect(body.tools.map((tool: { name: string }) => tool.name)).toEqual([...agentToolNames]);
  });
});

describe("agent-tools 读行为与隔离", () => {
  it("search / get_asset / list_assets 与原服务一致，且不写库、不越权", async () => {
    const mine = await externalAsset("星图笔记");
    const work = await repo.create({
      type: "work",
      title: "星图作品",
      library: "external",
      category: "course",
      ownerSub: OWNER,
    });
    const other = await externalAsset("星图笔记", OTHER);
    const foreignWork = await repo.create({
      type: "work",
      title: "别人的作品",
      library: "external",
      category: "course",
      ownerSub: OTHER,
    });
    const before = fingerprint();

    const searched = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({ tool: "search", input: { q: "星图", mode: "lexical", limit: 10 } }),
      { env: {} },
    );
    const directSearch = await searchContent(handle.db, OWNER, {
      question: "星图",
      mode: "lexical",
      limit: 10,
    });
    expect(searched).toEqual(directSearch);
    const hitIds = directSearch.hits.map((hit) => hit.object.id);
    expect(hitIds).toContain(mine.id);
    expect(hitIds).toContain(work.id);
    expect(hitIds).not.toContain(other.id);

    const loaded = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({ tool: "get_asset", input: { id: mine.id, ownerSub: OTHER } }),
    );
    expect(loaded).toEqual(await getObject(handle.db, OWNER, mine.id));

    const hidden = await call({ tool: "get_asset", input: { id: other.id } });
    expect(hidden.status).toBe(404);
    expect(hidden.body.error.code).toBe("NOT_FOUND");

    const hiddenWork = await call({ tool: "get_asset", input: { id: foreignWork.id } });
    expect(hiddenWork.status).toBe(404);
    expect(hiddenWork.body.error.code).toBe("NOT_FOUND");

    const notAsset = await call({ tool: "get_asset", input: { id: work.id } });
    expect(notAsset.status).toBe(422);
    expect(notAsset.body.error).toMatchObject({
      code: "NOT_AN_ASSET",
      details: { id: work.id, type: "work" },
    });

    const listed = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({ tool: "list_assets", input: { q: "星图", ownerSub: OTHER } }),
    );
    expect(listed).toEqual(
      await listObjects(handle.db, { ownerSub: OWNER, type: "asset", search: "星图" }),
    );
    expect((listed as BusinessObject[]).map((item) => item.id)).toEqual([mine.id]);

    const widened = await call({ tool: "list_assets", input: { type: "work" } });
    expect(widened.status).toBe(400);
    expect(widened.body.error).toMatchObject({ code: "VALIDATION_FAILED", details: { field: "type" } });

    const syntax = await call({ tool: "search", input: { q: "复盘 OR 写作", mode: "lexical" } });
    expect(syntax.status).toBe(400);
    expect(syntax.body.error.code).toBe("QUERY_SYNTAX");
    expect(syntax.body.error.details.position).toBe(3);

    expect(fingerprint()).toEqual(before);
  });

  it("语义层挂起时词法命中仍然返回", async () => {
    await externalAsset("星图笔记");
    const hung: SearchGateway = {
      async listDatasets() {
        return new Promise(() => {});
      },
      async retrieve() {
        return new Promise(() => {});
      },
    };

    const result = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({ tool: "search", input: { q: "星图", mode: "hybrid" } }),
      { search: { client: hung, semanticTimeoutMs: 20, env: {} } },
    );

    expect(result).toMatchObject({
      mode: "hybrid",
      semantic: { status: "timeout" },
    });
    expect((result as { hits: unknown[] }).hits.length).toBeGreaterThan(0);
  });

  it("list_asset_content 只列本人资产的引用", async () => {
    const mine = await externalAsset("带正文的资产");
    const store = new SqliteContentStore(handle.db);
    await store.upsert({
      ownerType: "asset",
      ownerId: mine.id,
      datasetId: "ds_main",
      documentId: "doc_mine",
      contentKey: `obj:${mine.id}:primary`,
      parseStatus: "succeeded",
    });
    const work = await repo.create({
      type: "work",
      title: "作品不走这个工具",
      library: "external",
      category: "course",
      ownerSub: OWNER,
    });

    const refs = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({ tool: "list_asset_content", input: { id: mine.id } }),
    );
    expect(refs).toEqual(await listObjectContent(handle.db, OWNER, mine.id));
    expect(refs).toHaveLength(1);

    const rejected = await call({ tool: "list_asset_content", input: { id: work.id } });
    expect(rejected.status).toBe(422);
    expect(rejected.body.error.code).toBe("NOT_AN_ASSET");
  });

  it("query_graph 只留下当前用户的节点，并与邻域服务一致", async () => {
    const mine = await externalAsset("图谱资产");
    const other = await externalAsset("别人的图谱", OTHER);
    const graph = new FakeGraph();
    graph.labels = ["星图"];
    graph.subgraph = {
      nodes: [
        {
          id: "星图",
          type: "concept",
          description: "本人的",
          filePath: `pakp:obj:${mine.id}:abc`,
        },
        {
          id: "别人",
          type: "concept",
          description: "他人的",
          filePath: `pakp:obj:${other.id}:def`,
        },
      ],
      edges: [
        {
          source: "星图",
          target: "别人",
          description: "跨账号",
          filePath: `pakp:obj:${mine.id}:abc`,
        },
      ],
    };

    const neighborhood = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({
        tool: "query_graph",
        input: { label: "星图", depth: 2, maxNodes: 50 },
      }),
      { graph: { client: graph, env: {} } },
    );
    expect(neighborhood).toEqual({
      nodes: [graph.subgraph.nodes[0]],
      edges: [],
    });

    const depth = await call({ tool: "query_graph", input: { label: "星图", depth: 9 } });
    expect(depth.status).toBe(400);
    expect(depth.body.error).toMatchObject({ code: "VALIDATION_FAILED", details: { field: "depth" } });

    const labels = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({ tool: "list_graph_labels", input: {} }),
      { graph: { client: graph, env: {} } },
    );
    expect(labels).toEqual({ labels: ["星图"] });

    const documents = await invokeAgentTool(
      handle.db,
      reader,
      parseAgentToolCall({ tool: "list_graph_documents", input: { label: "星图" } }),
      { graph: { client: graph, env: {} } },
    );
    expect(documents).toMatchObject({
      documents: [{ objectId: mine.id, title: mine.title }],
    });
    expect(JSON.stringify(documents)).not.toContain(other.id);
  });

  it("知识包与导出服务一致，只读账号不能调，源数据不变", async () => {
    const sellable = await internalAsset("可售方法", 5);
    await internalAsset("乙等留下", 3);
    await internalAsset("别人的", 5, OTHER);
    const now = new Date("2026-12-04T03:00:00.000Z");
    const before = fingerprint();

    const pack = await invokeAgentTool(
      handle.db,
      exporter,
      parseAgentToolCall({ tool: "get_knowledge_pack", input: { minLevel: "A", graph: "local" } }),
      { env: { LIGHTRAG_BASE_URL: "http://127.0.0.1:9" }, now },
    );
    const direct = await exportKnowledgePack(handle.db, toActor(exporter), {
      minLevel: "A",
      now,
      lightrag: { mode: "skip" },
    });
    expect(pack).toEqual(direct);
    expect(direct.metadata.readonly).toBe(true);
    expect(direct.metadata.billing).toBe(false);
    expect(direct.metadata.assetCount).toBe(1);
    expect(direct.metadata.assets.map((item) => item.id)).toEqual([sellable.id]);
    expect(direct.metadata.graph.lightrag).toEqual({ status: "not_requested" });
    expect(fingerprint()).toEqual(before);

    const forbidden = await call(
      { tool: "get_knowledge_pack", input: {} },
      reader,
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toMatchObject({
      code: "FORBIDDEN",
      details: { permission: "object:export" },
    });
  });

  it("get_lifecycle_status 只读本人的失败队列，忽略请求里的 ownerSub", async () => {
    const mine = await externalAsset("我的待评");
    const theirs = await externalAsset("别人的待评", OTHER);
    handle.db
      .insert(lifecycleJobs)
      .values([
        {
          id: "job-mine",
          ownerSub: OWNER,
          objectId: mine.id,
          action: "score",
          state: "failed",
          attempts: 3,
          lastError: "模型连接失败",
          availableAt: at,
          createdAt: at,
          updatedAt: at,
        },
        {
          id: "job-other",
          ownerSub: OTHER,
          objectId: theirs.id,
          action: "score",
          state: "failed",
          attempts: 3,
          lastError: "别人的错误",
          availableAt: at,
          createdAt: at,
          updatedAt: "2026-12-04T01:00:00.000Z",
        },
      ])
      .run();

    const rowsBefore = handle.sqlite
      .prepare("select id, state, attempts, last_error from lifecycle_jobs order by id")
      .all();

    const result = await call({
      tool: "get_lifecycle_status",
      input: { ownerSub: OTHER },
    });

    expect(result.status).toBe(200);
    expect(result.body.tool).toBe("get_lifecycle_status");
    expect(result.body.data).toMatchObject({
      pending: 0,
      running: 0,
      failed: 1,
      stopped: true,
      latestFailure: {
        objectId: mine.id,
        title: "我的待评",
        message: "模型连接失败",
        attempts: 3,
      },
    });
    expect(JSON.stringify(result.body.data)).not.toContain("别人的错误");
    expect(JSON.stringify(result.body.data)).not.toContain(theirs.id);
    expect(
      handle.sqlite.prepare("select id, state, attempts, last_error from lifecycle_jobs order by id").all(),
    ).toEqual(rowsBefore);
  });
});
