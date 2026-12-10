import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openDatabase, type DatabaseHandle } from "@/server/db/client";
import { setPlatformPause } from "@/server/services/platform-pause-service";

/**
 * 内容抓取接口鉴权与降级（ADR-107）。
 *
 * 只测不发真实请求的分支：公众号关键词固定 skipped、小红书链接固定 skipped、
 * 非法平台 400、转草稿不存在的条目 404。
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

import { POST as convertDraft } from "@/app/api/admin/capture/items/[id]/draft/route";
import { POST as fetchOne } from "@/app/api/admin/capture/fetch/route";
import { GET as listCapture } from "@/app/api/admin/capture/route";

let handle: DatabaseHandle;

const owner = {
  sub: "owner-capture-api",
  name: "所有者",
  email: null,
  userId: "u-owner",
  permissions: ["system:read", "settings:write"],
  isAdmin: true,
};

const viewer = {
  sub: "viewer-capture-api",
  name: "只读",
  email: null,
  userId: "u-viewer",
  permissions: ["object:read"],
  isAdmin: false,
};

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/admin/capture/fetch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  handle = openDatabase({ file: ":memory:" });
  state.db = handle.db;
  state.session = null;
  // 本文件只测抓取降级；平台自动化总暂停默认开启（ADR-124），先显式关闭。
  setPlatformPause(handle.db, { active: false, reason: "capture-api 单测", by: "test" });
});

afterEach(() => {
  handle.close();
});

describe("内容抓取接口", () => {
  it("GET 未登录 401，只读 403，有 system:read 返回空列表与平台边界", async () => {
    const denied = await listCapture(new Request("http://localhost/api/admin/capture"));
    expect(denied.status).toBe(401);

    state.session = viewer;
    const forbidden = await listCapture(new Request("http://localhost/api/admin/capture"));
    expect(forbidden.status).toBe(403);

    state.session = owner;
    const response = await listCapture(new Request("http://localhost/api/admin/capture"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      items: unknown[];
      summary: { total: number };
      platforms: Record<string, { search: boolean; url: boolean }>;
    };
    expect(body.items).toEqual([]);
    expect(body.summary.total).toBe(0);
    expect(body.platforms.wechat_mp).toMatchObject({ search: false, url: true });
    expect(body.platforms.bilibili).toMatchObject({ search: true, url: true });
  });

  it("抓取需要 settings:write；公众号关键词返回 skipped 原因", async () => {
    state.session = viewer;
    const denied = await fetchOne(
      jsonRequest({ platform: "bilibili", mode: "keyword", keyword: "简历" }),
    );
    expect(denied.status).toBe(403);

    state.session = owner;
    const response = await fetchOne(
      jsonRequest({ platform: "wechat_mp", mode: "keyword", keyword: "简历" }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; reason: string };
    expect(body.status).toBe("skipped");
    expect(body.reason).toContain("robots");
  });

  it("非法平台与非法方式是 400", async () => {
    state.session = owner;
    const badPlatform = await fetchOne(
      jsonRequest({ platform: "weibo", mode: "url", url: "https://weibo.com/1" }),
    );
    expect(badPlatform.status).toBe(400);

    const badMode = await fetchOne(
      jsonRequest({ platform: "bilibili", mode: "crawl" }),
    );
    expect(badMode.status).toBe(400);
  });

  it("转草稿不存在的条目 404，参数合法但没内容也不编", async () => {
    state.session = owner;
    const response = await convertDraft(
      new Request("http://localhost/api/admin/capture/items/nope/draft", { method: "POST" }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    expect(response.status).toBe(404);
  });
});
