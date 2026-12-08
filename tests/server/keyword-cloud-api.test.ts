import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openDatabase, type DatabaseHandle } from "@/server/db/client";

/**
 * 词云接口鉴权与点选（ADR-106）。
 *
 * 用 mock 替换当前会话与 getDb：
 * - GET /api/admin/keyword-cloud 未登录 401、只读 403、有 system:read 200；
 * - POST /api/admin/radar/keywords 需要 settings:write，加入 / 移除都写进
 *   雷达关键词存储。
 */

const state = vi.hoisted(() => ({
  session: null as
    | {
        sub: string;
        name: string;
        email: string | null;
        userId: string | null;
        permissions: string[];
        isAdmin: boolean;
      }
    | null,
  db: null as unknown,
}));

vi.mock("@/server/session", () => ({
  getSession: async () => state.session,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.db };
});

import { GET as getKeywordCloud, POST as refreshKeywordCloud } from "@/app/api/admin/keyword-cloud/route";
import { POST as mutateKeywords } from "@/app/api/admin/radar/keywords/route";

let handle: DatabaseHandle;

const owner = {
  sub: "owner-keyword-cloud",
  name: "所有者",
  email: null,
  userId: "u-owner",
  permissions: ["system:read", "settings:write"],
  isAdmin: true,
};

const viewer = {
  sub: "viewer-keyword-cloud",
  name: "只读",
  email: null,
  userId: "u-viewer",
  permissions: ["object:read"],
  isAdmin: false,
};

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/admin/radar/keywords", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  handle = openDatabase({ file: ":memory:" });
  state.db = handle.db;
  state.session = null;
});

afterEach(() => {
  handle.close();
});

describe("关键词词云接口", () => {
  it("GET 未登录 401，只读 403，有 system:read 返回空快照与默认关键词", async () => {
    const denied = await getKeywordCloud();
    expect(denied.status).toBe(401);

    state.session = viewer;
    const forbidden = await getKeywordCloud();
    expect(forbidden.status).toBe(403);

    state.session = owner;
    const response = await getKeywordCloud();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      snapshot: unknown;
      keywords: string[];
      cooldownRemainingMs: number;
    };
    expect(body.snapshot).toBeNull();
    expect(body.keywords).toContain("简历");
    expect(body.cooldownRemainingMs).toBe(0);
  });

  it("词云刷新需要 settings:write，只读 403", async () => {
    state.session = viewer;
    const response = await refreshKeywordCloud(
      new Request("http://localhost/api/admin/keyword-cloud", { method: "POST" }),
    );
    expect(response.status).toBe(403);
  });

  it("加入 / 移除雷达关键词走现有设置存储", async () => {
    state.session = owner;
    const added = await mutateKeywords(
      jsonRequest({ action: "add", keyword: "Claude" }),
    );
    expect(added.status).toBe(200);
    const addedBody = (await added.json()) as {
      changed: boolean;
      keywords: string[];
    };
    expect(addedBody.changed).toBe(true);
    expect(addedBody.keywords).toContain("Claude");

    const duplicate = await mutateKeywords(
      jsonRequest({ action: "add", keyword: "claude" }),
    );
    const duplicateBody = (await duplicate.json()) as {
      changed: boolean;
      reason: string;
    };
    expect(duplicateBody.changed).toBe(false);
    expect(duplicateBody.reason).toContain("已经");

    const removed = await mutateKeywords(
      jsonRequest({ action: "remove", keyword: "Claude" }),
    );
    const removedBody = (await removed.json()) as {
      changed: boolean;
      keywords: string[];
    };
    expect(removedBody.changed).toBe(true);
    expect(removedBody.keywords).not.toContain("Claude");
  });

  it("非法 action / 关键词被拒绝", async () => {
    state.session = owner;
    const badAction = await mutateKeywords(jsonRequest({ action: "toggle", keyword: "x" }));
    expect(badAction.status).toBe(400);

    const badKeyword = await mutateKeywords(jsonRequest({ action: "add", keyword: 3 }));
    expect(badKeyword.status).toBe(400);
  });
});
