import { describe, expect, it } from "vitest";

import {
  BRIDGE_PAUSED_MESSAGE,
  bridgePauseDecision,
} from "../../src/modules/media/logic/bridge-pause";

/**
 * 媒体桥暂停门（ADR-124）。
 *
 * 桥接进程把这道门放在 HTTP handler 最前面：所有 POST 工单在暂停时
 * 直接 503，不校验字段、不调 ego、不打开平台页面；`GET /health` 必须放行。
 */

describe("媒体桥暂停门", () => {
  it("暂停时所有 POST 工单返回 503 与中文提示", () => {
    const decision = bridgePauseDecision("POST", "/publish", {
      active: true,
      reason: "账号处罚事件",
    });

    expect(decision?.status).toBe(503);
    expect(decision?.body).toMatchObject({
      ok: false,
      paused: true,
      message: BRIDGE_PAUSED_MESSAGE,
      reason: "账号处罚事件",
    });
    expect(String(decision?.body.message)).toContain("平台自动化已暂停");
  });

  it("暂停时健康检查（GET /health）不受影响", () => {
    expect(
      bridgePauseDecision("GET", "/health", { active: true, reason: "账号处罚事件" }),
    ).toBeNull();
  });

  it("未暂停时 POST 正常放行", () => {
    expect(
      bridgePauseDecision("POST", "/publish", { active: false, reason: null }),
    ).toBeNull();
  });
});
