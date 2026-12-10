import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openDatabase, type DatabaseHandle } from "@/server/db/client";
import { setPlatformPause } from "@/server/services/platform-pause-service";

/**
 * 应用侧平台入口的暂停行为（ADR-124 / ADR-125）。
 *
 * 默认只停闲鱼：订单同步等闲鱼入口 503，雷达 / 媒体入口照常；
 * 打开对应范围后只有该范围拒绝。全局总开关打开时全部 503。
 * 只读快照与本地页面数据不受影响。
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

async function errorCode(response: Response): Promise<{ code: string; message: string }> {
  expect(response.status).toBe(503);
  const body = (await response.json()) as { error: { code: string; message: string } };
  return body.error;
}

beforeEach(() => {
  handle = openDatabase({ file: ":memory:" });
  state.db = handle.db;
  state.session = owner;
});

afterEach(() => {
  handle.close();
});

describe("应用侧平台入口按范围暂停", () => {
  it("默认只停闲鱼：订单同步 503，雷达入口照常", async () => {
    const orders = await errorCode(await syncOrdersRoute());
    expect(orders.code).toBe("PLATFORM_PAUSED");
    expect(orders.message).toContain("闲鱼已永久停用");

    const radar = await collectRadarRoute(request("http://localhost/api/admin/radar/collect"));
    expect(radar.status).toBe(200);
  });

  it("暂停时只读登录快照仍返回 200，本地数据不受影响", async () => {
    const response = await listLoginStatus();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: unknown[] };
    expect(Array.isArray(body.items)).toBe(true);
  });

  it("媒体范围打开后登录检测 503，雷达仍照常", async () => {
    setPlatformPause(handle.db, {
      active: true,
      reason: "暂停媒体发布",
      by: "tester",
      scope: "media",
    });

    const login = await errorCode(await refreshLoginStatus());
    expect(login.code).toBe("PLATFORM_PAUSED");
    expect(login.message).toContain("自媒体发布与登录检测");

    const radar = await collectRadarRoute(request("http://localhost/api/admin/radar/collect"));
    expect(radar.status).toBe(200);
  });

  it("全局总开关打开时雷达也 503", async () => {
    setPlatformPause(handle.db, {
      active: true,
      reason: "应急全停",
      by: "tester",
    });
    const radar = await errorCode(
      await collectRadarRoute(request("http://localhost/api/admin/radar/collect")),
    );
    expect(radar.code).toBe("PLATFORM_PAUSED");
  });

  it("显式恢复闲鱼范围后订单同步恢复：没配闲鱼工具时按 skipped 降级", async () => {
    setPlatformPause(handle.db, {
      active: false,
      reason: "单测恢复闲鱼分支",
      by: "tester",
      scope: "xianyu",
    });

    const response = await syncOrdersRoute();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { skipped?: boolean; reason?: string };
    expect(body.skipped).toBe(true);
    expect(body.reason).toContain("XIANYU_BRIDGE_BASE_URL");
  });
});
