import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openDatabase, type DatabaseHandle } from "@/server/db/client";
import { setPlatformPause } from "@/server/services/platform-pause-service";

/**
 * 应用侧平台入口的暂停行为（ADR-124）。
 *
 * 暂停时发布 / 订单同步 / 雷达 / 登录检测等入口统一 503 + 中文提示；
 * 只读快照与本地页面数据不受影响。关闭开关后入口恢复原有降级行为。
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

import { POST as syncOrdersRoute } from "@/app/api/admin/delivery/orders/sync/route";
import {
  GET as listLoginStatus,
  POST as refreshLoginStatus,
} from "@/app/api/admin/media/login-status/route";
import { POST as collectRadarRoute } from "@/app/api/admin/radar/collect/route";

let handle: DatabaseHandle;

const owner = {
  sub: "owner-pause-api",
  name: "所有者",
  email: null,
  userId: "u-owner",
  permissions: ["system:read", "settings:write"],
  isAdmin: true,
};

function request(url: string): Request {
  return new Request(url, { method: "POST" });
}

beforeEach(() => {
  handle = openDatabase({ file: ":memory:" });
  state.db = handle.db;
  state.session = owner;
});

afterEach(() => {
  handle.close();
});

describe("应用侧平台入口在暂停时拒绝", () => {
  it("默认暂停：订单同步 / 雷达 / 登录检测都返回 503 与中文提示", async () => {
    for (const call of [
      () => syncOrdersRoute(),
      () => collectRadarRoute(request("http://localhost/api/admin/radar/collect")),
      () => refreshLoginStatus(),
    ]) {
      const response = await call();
      expect(response.status).toBe(503);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe("PLATFORM_PAUSED");
      expect(body.error.message).toContain("平台自动化已暂停");
    }
  });

  it("暂停时只读登录快照仍返回 200，本地数据不受影响", async () => {
    const response = await listLoginStatus();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: unknown[] };
    expect(Array.isArray(body.items)).toBe(true);
  });

  it("关闭开关后入口恢复：没配闲鱼工具时订单同步按 skipped 降级", async () => {
    setPlatformPause(handle.db, {
      active: false,
      reason: "单测恢复分支",
      by: "tester",
    });

    const response = await syncOrdersRoute();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { skipped?: boolean; reason?: string };
    expect(body.skipped).toBe(true);
    expect(body.reason).toContain("XIANYU_BRIDGE_BASE_URL");
  });
});
