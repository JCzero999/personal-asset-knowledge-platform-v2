import { describe, expect, it } from "vitest";

import {
  bridgePauseDecision,
  bridgeScopeForRoute,
} from "../../src/modules/media/logic/bridge-pause";
import {
  defaultPlatformPause,
  type PlatformPauseState,
} from "../../src/server/services/platform-pause-service";

/**
 * 媒体桥暂停门（ADR-124 / ADR-125）。
 *
 * 桥接进程把这道门放在 HTTP handler 最前面：对应范围暂停时该工单直接 503，
 * 不校验字段、不调 ego、不打开平台页面；`GET /health` 必须放行。
 * 默认状态下只有闲鱼页面登录被拒绝，小红书 / 抖音 / 公众号工单照常。
 */

function withScope(scope: keyof PlatformPauseState["scopes"]): PlatformPauseState {
  const state = defaultPlatformPause();
  state.scopes[scope] = {
    active: true,
    reason: `${scope} 单测暂停`,
    since: null,
    by: "tester",
  };
  return state;
}

describe("媒体桥暂停门", () => {
  it("默认状态：闲鱼页面登录 503，媒体工单放行", () => {
    const state = defaultPlatformPause();

    const xianyu = bridgePauseDecision("POST", "/xianyu/page-login", state);
    expect(xianyu?.status).toBe(503);
    expect(xianyu?.body).toMatchObject({ ok: false, paused: true, scope: "xianyu" });
    expect(String(xianyu?.body.message)).toContain("闲鱼已永久停用");

    expect(bridgePauseDecision("POST", "/publish", state)).toBeNull();
    expect(bridgePauseDecision("POST", "/login-status", state)).toBeNull();
    expect(bridgePauseDecision("POST", "/metrics/collect", state)).toBeNull();
  });

  it("暂停时健康检查（GET /health）不受影响", () => {
    const state = defaultPlatformPause();
    state.active = true;
    expect(bridgePauseDecision("GET", "/health", state)).toBeNull();
  });

  it("媒体范围暂停：发布 / 登录检测 / 评论 / 视频草稿 / 结构样本 503", () => {
    const state = withScope("media");
    for (const path of [
      "/publish",
      "/login-status",
      "/comments/collect",
      "/video-draft",
      "/structures/collect",
      "/structures/video-collect",
      "/structures/article",
    ]) {
      const decision = bridgePauseDecision("POST", path, state);
      expect(decision?.status, path).toBe(503);
      expect(decision?.body, path).toMatchObject({ scope: "media" });
      expect(String(decision?.body.message)).toContain("自媒体发布与登录检测");
    }
    expect(bridgePauseDecision("POST", "/radar/collect", state)).toBeNull();
    expect(bridgePauseDecision("POST", "/xianyu/page-login", state)?.body.scope).toBe(
      "xianyu",
    );
  });

  it("指标 / 雷达 / 费用范围各自只拦自己的工单", () => {
    expect(
      bridgePauseDecision("POST", "/metrics/collect", withScope("metrics"))?.body.scope,
    ).toBe("metrics");
    expect(
      bridgePauseDecision("POST", "/radar/collect", withScope("radar"))?.body.scope,
    ).toBe("radar");
    expect(
      bridgePauseDecision("POST", "/capture/wechat", withScope("radar"))?.body.scope,
    ).toBe("radar");
    expect(
      bridgePauseDecision("POST", "/model-cost/usage", withScope("cost"))?.body.scope,
    ).toBe("cost");
    expect(
      bridgePauseDecision("POST", "/publish", withScope("metrics")),
    ).toBeNull();
  });

  it("全局总开关打开时所有 POST 工单返回 503", () => {
    const state = defaultPlatformPause();
    state.active = true;
    state.reason = "账号处罚事件";

    const decision = bridgePauseDecision("POST", "/publish", state);
    expect(decision?.status).toBe(503);
    expect(decision?.body).toMatchObject({
      ok: false,
      paused: true,
      reason: "账号处罚事件",
    });
    expect(String(decision?.body.message)).toContain("平台自动化已暂停");
  });

  it("未知路径不命中暂停门，交给后面的 404", () => {
    expect(bridgeScopeForRoute("/unknown")).toBeNull();
    expect(bridgePauseDecision("POST", "/unknown", defaultPlatformPause())).toBeNull();
  });
});
