import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DomainError, ValidationError } from "../../src/domain/errors";
import { LightragClient } from "../../src/server/adapters/lightrag/client";
import { createRagflowClientFromEnv } from "../../src/server/adapters/ragflow";
import { readLogtoConfig } from "../../src/server/adapters/session/logto-env";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { syncJobs } from "../../src/server/db/schema";
import { fromError } from "../../src/server/http/respond";
import { importWorkerShouldStart } from "../../src/server/import-worker-runtime";
import { lifecycleWorkerShouldStart } from "../../src/server/lifecycle-worker-runtime";
import { resolveAuthMode } from "../../src/server/roles";
import { checkServices } from "../../src/server/services/admin-service";
import { uploadObjectContent } from "../../src/server/services/content-service";
import { pollParsingOnce } from "../../src/server/services/parse-service";
import { listGraphLabels } from "../../src/server/services/graph-service";
import { listObjects } from "../../src/server/services/object-service";
import { searchContent } from "../../src/server/services/search-service";
import { runSyncOnce } from "../../src/server/services/sync-service";
import { SqliteObjectRepository } from "../../src/server/repositories/sqlite-object-repository";
import { syncWorkerShouldStart } from "../../src/server/sync-worker-runtime";

/**
 * 阶段 4：RAGFlow / LightRAG / Logto 不可用时的降级。
 * 不连接真实服务。配置缺失或主动失败时，错误码可预期，其它读路径仍能返回。
 */

const at = "2026-12-04T00:00:00.000Z";
const OWNER = "bridge-user";

let handle: DatabaseHandle;

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterAll(() => {
  handle.close();
});

function logtoEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    LOGTO_ENDPOINT: "https://logto.example/",
    LOGTO_APP_ID: "app",
    LOGTO_APP_SECRET: "secret",
    LOGTO_COOKIE_SECRET: "cookie",
    APP_URL: "http://localhost:3000",
    NODE_ENV: "test",
    ...overrides,
  };
}

describe("RAGFlow 未配置或调用失败", () => {
  it("缺配置时构造客户端抛出明确的 INTERNAL，而不是空客户端", () => {
    expect(() => createRagflowClientFromEnv({})).toThrow(DomainError);
    try {
      createRagflowClientFromEnv({ RAGFLOW_BASE_URL: "http://127.0.0.1:9" });
      throw new Error("应当抛出");
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe("INTERNAL");
      expect((error as DomainError).message).toContain("RAGFLOW_BASE_URL");
      expect((error as DomainError).message).toContain("RAGFLOW_API_KEY");
    }
  });

  it("上传因缺配置失败且不写内容引用；词法检索与对象列表仍可用", async () => {
    const repo = new SqliteObjectRepository(handle.db);
    const asset = await repo.create({
      type: "asset",
      title: "桥接降级",
      library: "external",
      ownerSub: OWNER,
      aiStatus: "unscored",
    });
    const form = new FormData();
    form.set("file", new File(["hello"], "note.md", { type: "text/markdown" }));

    await expect(
      uploadObjectContent(handle.db, OWNER, asset.id, form, { env: {} }),
    ).rejects.toMatchObject({
      code: "INTERNAL",
      message: expect.stringContaining("RAGFLOW_BASE_URL"),
    });

    expect(handle.sqlite.prepare("select count(*) as n from content_refs").get()).toEqual({ n: 0 });

    const lexical = await searchContent(
      handle.db,
      OWNER,
      { question: "桥接", mode: "lexical" },
      { env: {} },
    );
    expect(lexical.semantic.status).toBe("skipped");
    expect(lexical.total).toBeGreaterThanOrEqual(0);

    const hybrid = await searchContent(
      handle.db,
      OWNER,
      { question: "桥接", mode: "hybrid" },
      { env: {} },
    );
    expect(hybrid.semantic.status).toBe("unavailable");
    expect(hybrid.hits).toEqual(expect.any(Array));

    const listed = await listObjects(handle.db, { ownerSub: OWNER, type: "asset" });
    expect(listed.map((item) => item.id)).toContain(asset.id);

    const parsed = await pollParsingOnce(handle.db, { env: {} });
    expect(parsed.checked).toBe(0);
    expect(parsed.failed).toBe(0);
  });

  it("没有 RAGFlow 时同步一轮直接失败，已入队的任务保持 pending", async () => {
    handle.db
      .insert(syncJobs)
      .values({
        id: "sync-bridge",
        ownerType: "asset",
        ownerId: "bridge-object",
        action: "upsert",
        state: "pending",
        attempts: 0,
        availableAt: at,
        createdAt: at,
        updatedAt: at,
      })
      .run();

    await expect(runSyncOnce(handle.db, { env: {} })).rejects.toMatchObject({
      code: "INTERNAL",
    });

    const row = handle.db.select().from(syncJobs).all().find((job) => job.id === "sync-bridge");
    expect(row?.state).toBe("pending");
    expect(row?.attempts).toBe(0);
  });

  it("同步与导入 worker 在缺配置时不启动，生命周期 worker 仍会启动", () => {
    expect(syncWorkerShouldStart({})).toBe(false);
    expect(importWorkerShouldStart({})).toBe(false);
    expect(
      syncWorkerShouldStart({
        RAGFLOW_BASE_URL: "http://127.0.0.1:9",
        RAGFLOW_API_KEY: "key",
        SYNC_WORKER_ENABLED: "false",
      }),
    ).toBe(false);
    expect(
      importWorkerShouldStart({
        RAGFLOW_BASE_URL: "http://127.0.0.1:9",
        RAGFLOW_API_KEY: "key",
      }),
    ).toBe(true);
    expect(lifecycleWorkerShouldStart({})).toBe(true);
    expect(lifecycleWorkerShouldStart({ RAGFLOW_BASE_URL: "" })).toBe(true);
    expect(lifecycleWorkerShouldStart({ LIFECYCLE_SCORE_ENABLED: "false" })).toBe(false);
  });
});

describe("LightRAG 未配置或主动失败", () => {
  it("未配置是 VALIDATION_FAILED，主动失败是 INTERNAL，对象列表不受影响", async () => {
    expect(() => new LightragClient({})).toThrow(ValidationError);

    let validation: unknown;
    try {
      await listGraphLabels(handle.db, "bridge-lightrag-owner", { env: {} });
    } catch (error) {
      validation = error;
    }
    expect(validation).toBeInstanceOf(ValidationError);
    const missing = fromError(validation);
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({
      error: { code: "VALIDATION_FAILED" },
    });

    const client = new LightragClient({
      baseUrl: "http://127.0.0.1:9",
      timeoutMs: 20,
      fetch: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    await expect(client.listLabels()).rejects.toMatchObject({ code: "INTERNAL" });

    let refused: unknown;
    try {
      await client.listLabels();
    } catch (error) {
      refused = error;
    }
    const down = fromError(refused);
    expect(down.status).toBe(500);
    expect((await down.json()).error.code).toBe("INTERNAL");

    const listed = await listObjects(handle.db, { ownerSub: OWNER, type: "asset" });
    expect(listed.length).toBeGreaterThan(0);
  });
});

describe("Logto 缺配置不静默变成已登录", () => {
  it("缺任一变量就抛出可见错误，凑齐后才返回配置", () => {
    expect(() => readLogtoConfig({})).toThrow(/LOGTO_ENDPOINT/);

    for (const key of ["LOGTO_ENDPOINT", "LOGTO_APP_ID", "LOGTO_APP_SECRET", "LOGTO_COOKIE_SECRET"]) {
      expect(() => readLogtoConfig(logtoEnv({ [key]: "  " }))).toThrow(new RegExp(key));
    }

    const config = readLogtoConfig(logtoEnv());
    expect(config.endpoint).toBe("https://logto.example");
    expect(config.appId).toBe("app");
    expect("isAuthenticated" in config).toBe(false);
  });

  it("生产缺省不是 mock；logto 分支只构造 Logto 适配器", () => {
    expect(resolveAuthMode({ NODE_ENV: "production" })).toBe("disabled");
    expect(resolveAuthMode({ AUTH_MODE: "logto", NODE_ENV: "production" })).toBe("logto");
    expect(resolveAuthMode({ NODE_ENV: "development" })).toBe("mock");

    const source = readFileSync("src/server/session.ts", "utf8");
    expect(source).toMatch(/case "logto":\s*return new LogtoSessionAdapter\(createLogtoConfig\(\)\)/);
    expect(source).not.toMatch(/case "logto":[\s\S]{0,180}MockSessionAdapter/);
    const adapter = readFileSync("src/server/adapters/session/logto.ts", "utf8");
    expect(adapter).toMatch(/return readLogtoConfig\(env\)/);
  });
});

describe("三个依赖同时探测", () => {
  it("都没配置时各自返回未配置，不抛错", async () => {
    const states = await checkServices({});
    expect(states.map((item) => item.name)).toEqual(["RAGFlow", "LightRAG", "Logto"]);
    expect(states.every((item) => item.ok === false && item.detail === "未配置地址")).toBe(true);
  });

  it("其中一个连不上时，另外两个仍返回自己的结果", async () => {
    const states = await checkServices({
      RAGFLOW_BASE_URL: "http://127.0.0.1:9",
      RAGFLOW_API_KEY: "key",
    });
    const ragflow = states.find((item) => item.name === "RAGFlow");
    const lightrag = states.find((item) => item.name === "LightRAG");
    const logto = states.find((item) => item.name === "Logto");
    expect(ragflow?.ok).toBe(false);
    expect(["无法连接", "请求超时"]).toContain(ragflow?.detail);
    expect(lightrag).toMatchObject({ ok: false, detail: "未配置地址" });
    expect(logto).toMatchObject({ ok: false, detail: "未配置地址" });
  });
});
