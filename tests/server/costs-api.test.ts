import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openDatabase, type DatabaseHandle } from "@/server/db/client";

/**
 * 花费看板接口鉴权（ADR-105）。
 *
 * 用 mock 替换当前会话与 getDb，验证 /api/admin/costs：
 * 未登录 401、只读角色 403、有 system:read 才 200。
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

import { GET } from "@/app/api/admin/costs/route";

let handle: DatabaseHandle;

beforeEach(() => {
  handle = openDatabase({ file: ":memory:" });
  state.db = handle.db;
  state.session = null;
});

afterEach(() => {
  handle.close();
});

describe("GET /api/admin/costs 鉴权", () => {
  it("未登录返回 401，不读数据", async () => {
    const response = await GET();
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("只读角色没有 system:read，返回 403", async () => {
    state.session = {
      sub: "viewer-1",
      name: "只读",
      email: null,
      userId: "u-viewer",
      permissions: ["object:read"],
      isAdmin: false,
    };

    const response = await GET();
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("有 system:read 时返回各渠道与近 7 天，且不写库", async () => {
    state.session = {
      sub: "owner-1",
      name: "所有者",
      email: null,
      userId: "u-owner",
      permissions: ["system:read"],
      isAdmin: true,
    };

    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      generatedAt: string;
      days: string[];
      channels: { code: string }[];
    };
    expect(body.days).toHaveLength(7);
    expect(body.channels.map((channel) => channel.code)).toContain("deepseek");

    const rows = handle.sqlite
      .prepare("select count(*) as n from cost_channels")
      .get() as { n: number };
    expect(rows.n).toBe(0);
  });
});
