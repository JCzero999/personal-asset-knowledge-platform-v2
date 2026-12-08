import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createXianyuAuth,
  writeXianyuTokenState,
  xianyuFetch,
} from "../../src/modules/delivery/logic/xianyu-auth";

const HOUR = 60 * 60 * 1000;

function jwt(expMs: number): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    sub: "1",
    exp: Math.floor(expMs / 1000),
  })}.sig`;
}

describe("闲鱼登录态自动续期（ADR-098）", () => {
  let dir: string;
  let tokenFile: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "xianyu-auth-"));
    tokenFile = join(dir, "xianyu-auth.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("token 文件缺失时回落到 XIANYU_BRIDGE_TOKEN", async () => {
    const auth = createXianyuAuth({
      env: { XIANYU_BRIDGE_TOKEN: "env-token" },
      tokenFile,
    });

    await expect(auth.getToken()).resolves.toMatchObject({
      token: "env-token",
      source: "env",
      refreshToken: null,
    });
  });

  it("token 文件存在时优先于环境变量", async () => {
    writeXianyuTokenState(
      {
        accessToken: "file-token",
        refreshToken: "refresh-token",
        expiresAt: null,
        refreshExpiresAt: null,
        refreshedAt: "2026-12-08T00:00:00.000Z",
      },
      tokenFile,
    );
    const auth = createXianyuAuth({
      env: { XIANYU_BRIDGE_TOKEN: "env-token" },
      tokenFile,
    });

    await expect(auth.getToken()).resolves.toMatchObject({
      token: "file-token",
      source: "file",
      refreshToken: "refresh-token",
    });
  });

  it("请求遇 401 时刷新一次、写回文件并重试一次", async () => {
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    const oldToken = jwt(now + HOUR);
    const newToken = jwt(now + 24 * HOUR);
    const newRefresh = jwt(now + 24 * HOUR);
    writeXianyuTokenState(
      {
        accessToken: oldToken,
        refreshToken: jwt(now + 7 * 24 * HOUR),
        expiresAt: new Date(now + HOUR).toISOString(),
        refreshExpiresAt: new Date(now + 7 * 24 * HOUR).toISOString(),
        refreshedAt: new Date(now).toISOString(),
      },
      tokenFile,
    );

    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/api/v1/auth/refresh")) {
        return Response.json({ success: true, token: newToken, refresh_token: newRefresh });
      }
      if (url.endsWith("/api/v1/items?page=1&page_size=100")) {
        const header = new Headers(init?.headers).get("Authorization");
        if (header === `Bearer ${oldToken}`) {
          // 工具真实形状：HTTP 200 + 业务 code 401。
          return Response.json({
            success: false,
            code: 401,
            message: "Could not validate credentials",
            data: null,
          });
        }
        return Response.json({ items: [{ item_id: "ITEM-1", title: "简历模板" }] });
      }
      throw new Error(`unexpected ${url}`);
    };

    const auth = createXianyuAuth({
      env: { XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000" },
      tokenFile,
      fetchImpl,
      now: () => now,
    });

    const result = await xianyuFetch("/api/v1/items?page=1&page_size=100", {
      auth,
      env: { XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000" },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.response.status).toBe(200);
    expect(result.refreshed).toBe(true);
    expect(calls.filter((url) => url.endsWith("/api/v1/auth/refresh"))).toHaveLength(1);

    const saved = JSON.parse(readFileSync(tokenFile, "utf8")) as {
      accessToken: string;
      refreshToken: string;
    };
    expect(saved.accessToken).toBe(newToken);
    expect(saved.refreshToken).toBe(newRefresh);
  });

  it("并发刷新只发一次 refresh 请求", async () => {
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    const newToken = jwt(now + 24 * HOUR);
    writeXianyuTokenState(
      {
        accessToken: jwt(now - HOUR),
        refreshToken: jwt(now + 7 * 24 * HOUR),
        expiresAt: new Date(now - HOUR).toISOString(),
        refreshExpiresAt: new Date(now + 7 * 24 * HOUR).toISOString(),
        refreshedAt: new Date(now).toISOString(),
      },
      tokenFile,
    );

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let refreshCalls = 0;
    const fetchImpl: typeof fetch = async () => {
      refreshCalls += 1;
      await gate;
      return Response.json({ success: true, token: newToken, refresh_token: newToken });
    };

    const auth = createXianyuAuth({
      env: { XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000" },
      tokenFile,
      fetchImpl,
      now: () => now,
    });

    const pending = Promise.all([auth.refresh(), auth.refresh(), auth.refresh()]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshCalls).toBe(1);
    release();

    const results = await pending;
    expect(results.map((item) => item.token)).toEqual([newToken, newToken, newToken]);
    expect(refreshCalls).toBe(1);
  });

  it("剩余有效期低于 6 小时时 tick 会刷新，足够时不刷新", async () => {
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    const newToken = jwt(now + 24 * HOUR);
    let refreshCalls = 0;
    const fetchImpl: typeof fetch = async () => {
      refreshCalls += 1;
      return Response.json({ success: true, token: newToken, refresh_token: newToken });
    };
    const env = { XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000" };

    writeXianyuTokenState(
      {
        accessToken: jwt(now + 5 * HOUR),
        refreshToken: jwt(now + 7 * 24 * HOUR),
        expiresAt: new Date(now + 5 * HOUR).toISOString(),
        refreshExpiresAt: new Date(now + 7 * 24 * HOUR).toISOString(),
        refreshedAt: new Date(now).toISOString(),
      },
      tokenFile,
    );
    const soon = createXianyuAuth({ env, tokenFile, fetchImpl, now: () => now });
    const refreshed = await soon.ensureFresh();
    expect(refreshed.refreshed).toBe(true);
    expect(refreshCalls).toBe(1);

    const freshFile = join(dir, "fresh.json");
    writeXianyuTokenState(
      {
        accessToken: jwt(now + 7 * HOUR),
        refreshToken: jwt(now + 7 * 24 * HOUR),
        expiresAt: new Date(now + 7 * HOUR).toISOString(),
        refreshExpiresAt: new Date(now + 7 * 24 * HOUR).toISOString(),
        refreshedAt: new Date(now).toISOString(),
      },
      freshFile,
    );
    refreshCalls = 0;
    const fresh = createXianyuAuth({ env, tokenFile: freshFile, fetchImpl, now: () => now });
    const unchanged = await fresh.ensureFresh();
    expect(unchanged.refreshed).toBe(false);
    expect(unchanged.reason).toBeNull();
    expect(refreshCalls).toBe(0);
  });

  it("默认导出只在 file 来源时自动刷新；env 兜底 token 401 保持原样", async () => {
    let refreshCalls = 0;
    const fetchImpl: typeof fetch = async (input) => {
      if (String(input).endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        return Response.json({ success: true, token: "new", refresh_token: "new" });
      }
      return new Response("{}", { status: 401 });
    };
    const auth = createXianyuAuth({
      env: {
        XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000",
        XIANYU_BRIDGE_TOKEN: "env-token",
      },
      tokenFile,
      fetchImpl,
    });

    const result = await xianyuFetch("/api/v1/items", {
      auth,
      env: {
        XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000",
        XIANYU_BRIDGE_TOKEN: "env-token",
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.response.status).toBe(401);
    expect(result.refreshed).toBe(false);
    expect(refreshCalls).toBe(0);
  });

  it("ensureFresh 在没有 token 时给出明确原因，不抛错", async () => {
    const auth = createXianyuAuth({ env: {}, tokenFile: null });
    const result = await auth.ensureFresh();
    expect(result.refreshed).toBe(false);
    expect(result.source).toBe("none");
    expect(result.reason).toContain("未配置");
  });
});
