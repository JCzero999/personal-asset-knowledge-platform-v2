import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isDomainError } from "../../src/domain/errors";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { fromError } from "../../src/server/http/respond";
import {
  PLATFORM_PAUSE_KEY,
  assertPlatformAutomationAllowed,
  isPlatformAutomationPaused,
  readPlatformPause,
  setPlatformPause,
} from "../../src/server/services/platform-pause-service";

/**
 * 平台自动化总暂停（ADR-124）。
 *
 * 重点不是「能写一行设置」，而是 fail-closed：行缺失、JSON 损坏、读取失败
 * 都必须等于暂停；只有显式 `--off` 写成 active=false 才放行。
 */

let handle: DatabaseHandle;

beforeEach(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterEach(() => {
  handle.close();
});

describe("平台自动化暂停开关", () => {
  it("没有任何行时默认暂停", () => {
    const state = readPlatformPause(handle.db);
    expect(state.active).toBe(true);
    expect(state.reason).toContain("默认暂停");
    expect(isPlatformAutomationPaused(handle.db)).toBe(true);
  });

  it("关闭后写明文 JSON，可被没有加密密钥的进程直接读取", () => {
    const state = setPlatformPause(handle.db, {
      active: false,
      reason: "主人明确同意恢复，先人工小流量验证",
      by: "tester",
      now: new Date("2026-12-10T06:00:00.000Z"),
    });

    expect(state).toEqual({
      active: false,
      reason: "主人明确同意恢复，先人工小流量验证",
      since: "2026-12-10T06:00:00.000Z",
      by: "tester",
    });

    const row = handle.sqlite
      .prepare("select value_encrypted from settings where key = ?")
      .get(PLATFORM_PAUSE_KEY) as { value_encrypted: string };
    expect(JSON.parse(row.value_encrypted)).toMatchObject({
      active: false,
      by: "tester",
    });
    expect(row.value_encrypted.startsWith("v1.")).toBe(false);

    expect(readPlatformPause(handle.db).active).toBe(false);
    expect(isPlatformAutomationPaused(handle.db)).toBe(false);
  });

  it("打开后入口守卫抛 PLATFORM_PAUSED，统一映射为 503 与中文提示", async () => {
    setPlatformPause(handle.db, {
      active: true,
      reason: "平台账号被永久禁用，先停所有对外自动化",
      by: "tester",
    });

    let caught: unknown;
    try {
      assertPlatformAutomationAllowed(handle.db);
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
    expect(body.error.message).toContain("平台账号被永久禁用");
    expect(body.error.details).toMatchObject({ platformPaused: true, by: "tester" });
  });

  it("关闭后入口守卫放行", () => {
    setPlatformPause(handle.db, {
      active: false,
      reason: "恢复小流量验证",
      by: "tester",
    });

    expect(() => assertPlatformAutomationAllowed(handle.db)).not.toThrow();
  });

  it("JSON 损坏时按暂停处理，不因坏数据放行", () => {
    handle.sqlite
      .prepare(
        "insert into settings (key, value_encrypted, updated_at, updated_by) values (?, ?, ?, ?)",
      )
      .run(PLATFORM_PAUSE_KEY, "{not-json", "2026-12-10T00:00:00.000Z", "tester");

    const state = readPlatformPause(handle.db);
    expect(state.active).toBe(true);
    expect(state.reason).toContain("数据损坏");
  });

  it("原因不能为空，避免出现无法追溯的开关切换", () => {
    expect(() =>
      setPlatformPause(handle.db, { active: true, reason: "   ", by: "tester" }),
    ).toThrow(/原因/);
  });
});
