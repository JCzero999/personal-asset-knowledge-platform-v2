import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isDomainError } from "../../src/domain/errors";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { fromError } from "../../src/server/http/respond";
import {
  PLATFORM_PAUSE_KEY,
  PLATFORM_SCOPES,
  assertPlatformAutomationAllowed,
  assertPlatformScopeAllowed,
  isPlatformAutomationPaused,
  isPlatformScopePaused,
  isScopePaused,
  readPlatformPause,
  setPlatformPause,
} from "../../src/server/services/platform-pause-service";

/**
 * 平台自动化暂停开关（ADR-124 / ADR-125）。
 *
 * 重点：
 * - 默认只停闲鱼，其余范围运行；全局总开关默认关；
 * - 旧版 `{active:true}` 行收窄成「只停闲鱼」，不静默继续全平台停摆；
 * - 行缺失 / JSON 损坏 / 读取失败 fail-closed 到全部范围暂停。
 */

let handle: DatabaseHandle;

beforeEach(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterEach(() => {
  handle.close();
});

describe("平台自动化暂停开关", () => {
  it("没有任何行时只暂停闲鱼，其余范围运行", () => {
    const state = readPlatformPause(handle.db);
    expect(state.active).toBe(false);
    expect(isPlatformAutomationPaused(handle.db)).toBe(false);
    expect(isScopePaused(state, "xianyu")).toBe(true);
    for (const scope of PLATFORM_SCOPES.filter((item) => item !== "xianyu")) {
      expect(isScopePaused(state, scope)).toBe(false);
    }
    expect(state.scopes.xianyu.reason).toContain("永久限制");
  });

  it("旧版单开关 active=true 收窄为只停闲鱼", () => {
    handle.sqlite
      .prepare(
        "insert into settings (key, value_encrypted, updated_at, updated_by) values (?, ?, ?, ?)",
      )
      .run(
        PLATFORM_PAUSE_KEY,
        JSON.stringify({
          active: true,
          reason: "2026-12-10 临时停用所有平台自动化",
          since: "2026-12-10T05:25:54.477Z",
          by: "tester",
        }),
        "2026-12-10T05:25:54.477Z",
        "tester",
      );

    const state = readPlatformPause(handle.db);
    expect(state.active).toBe(false);
    expect(isScopePaused(state, "xianyu")).toBe(true);
    expect(state.scopes.xianyu.reason).toContain("临时停用所有平台自动化");
    expect(isScopePaused(state, "media")).toBe(false);
    expect(isScopePaused(state, "cost")).toBe(false);
  });

  it("关闭全局开关后只写范围，闲鱼保持暂停", () => {
    setPlatformPause(handle.db, {
      active: false,
      reason: "主人同意恢复其他渠道",
      by: "tester",
      now: new Date("2026-12-10T06:00:00.000Z"),
    });
    const state = readPlatformPause(handle.db);
    expect(state.active).toBe(false);
    expect(isScopePaused(state, "xianyu")).toBe(true);
    expect(isScopePaused(state, "media")).toBe(false);
  });

  it("范围开关可单独暂停 / 恢复，且写明文 JSON", () => {
    setPlatformPause(handle.db, {
      active: true,
      reason: "先停媒体发布",
      by: "tester",
      scope: "media",
      now: new Date("2026-12-10T06:00:00.000Z"),
    });

    expect(isPlatformScopePaused(handle.db, "media")).toBe(true);
    expect(isPlatformScopePaused(handle.db, "radar")).toBe(false);
    expect(isPlatformScopePaused(handle.db, "xianyu")).toBe(true);

    const row = handle.sqlite
      .prepare("select value_encrypted from settings where key = ?")
      .get(PLATFORM_PAUSE_KEY) as { value_encrypted: string };
    expect(JSON.parse(row.value_encrypted)).toMatchObject({
      active: false,
      scopes: {
        media: { active: true, by: "tester" },
        xianyu: { active: true },
      },
    });
    expect(row.value_encrypted.startsWith("v1.")).toBe(false);

    setPlatformPause(handle.db, {
      active: false,
      reason: "恢复媒体发布",
      by: "tester",
      scope: "media",
    });
    expect(isPlatformScopePaused(handle.db, "media")).toBe(false);
    expect(isPlatformScopePaused(handle.db, "xianyu")).toBe(true);
  });

  it("全局总开关打开时所有范围都暂停", () => {
    setPlatformPause(handle.db, {
      active: true,
      reason: "应急全停",
      by: "tester",
    });
    const state = readPlatformPause(handle.db);
    for (const scope of PLATFORM_SCOPES) {
      expect(isScopePaused(state, scope)).toBe(true);
    }
  });

  it("范围暂停时入口守卫抛 PLATFORM_PAUSED，映射为 503 与中文提示", async () => {
    setPlatformPause(handle.db, {
      active: true,
      reason: "媒体发布临时停用",
      by: "tester",
      scope: "media",
    });

    let caught: unknown;
    try {
      assertPlatformScopeAllowed(handle.db, "media");
    } catch (error) {
      caught = error;
    }

    expect(isDomainError(caught)).toBe(true);
    const response = fromError(caught);
    expect(response.status).toBe(503);
    const body = (await response.json()) as {
      error: { code: string; message: string; details?: Record<string, unknown> };
    };
    expect(body.error.code).toBe("PLATFORM_PAUSED");
    expect(body.error.message).toContain("平台自动化已暂停");
    expect(body.error.message).toContain("媒体发布临时停用");
    expect(body.error.details).toMatchObject({
      platformPaused: true,
      scope: "media",
      global: false,
    });
  });

  it("闲鱼范围暂停时抛「闲鱼已永久停用」", () => {
    expect(() => assertPlatformScopeAllowed(handle.db, "xianyu")).toThrow(
      /闲鱼已永久停用/,
    );
    expect(() => assertPlatformScopeAllowed(handle.db, "radar")).not.toThrow();
  });

  it("全局开关之外，未暂停的范围入口放行", () => {
    expect(() => assertPlatformScopeAllowed(handle.db, "media")).not.toThrow();
    expect(() => assertPlatformScopeAllowed(handle.db, "metrics")).not.toThrow();
    expect(() => assertPlatformScopeAllowed(handle.db, "news")).not.toThrow();
    expect(() => assertPlatformScopeAllowed(handle.db, "cost")).not.toThrow();
    expect(() => assertPlatformAutomationAllowed(handle.db)).not.toThrow();
  });

  it("JSON 损坏时按全部范围暂停处理，不因坏数据放行", () => {
    handle.sqlite
      .prepare(
        "insert into settings (key, value_encrypted, updated_at, updated_by) values (?, ?, ?, ?)",
      )
      .run(PLATFORM_PAUSE_KEY, "{not-json", "2026-12-10T00:00:00.000Z", "tester");

    const state = readPlatformPause(handle.db);
    expect(state.active).toBe(true);
    expect(state.reason).toContain("数据损坏");
    for (const scope of PLATFORM_SCOPES) {
      expect(isScopePaused(state, scope)).toBe(true);
    }
    expect(() => assertPlatformScopeAllowed(handle.db, "media")).toThrow(
      /平台自动化已暂停/,
    );
  });

  it("原因不能为空，避免出现无法追溯的开关切换", () => {
    expect(() =>
      setPlatformPause(handle.db, { active: true, reason: "   ", by: "tester" }),
    ).toThrow(/原因/);
    expect(() =>
      setPlatformPause(handle.db, {
        active: false,
        reason: "",
        by: "tester",
        scope: "media",
      }),
    ).toThrow(/原因/);
  });
});
