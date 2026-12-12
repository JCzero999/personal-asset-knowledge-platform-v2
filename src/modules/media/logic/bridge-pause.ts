/**
 * 媒体桥的暂停门（ADR-124 / ADR-125）。
 *
 * 只做纯判断，不读数据库、不碰环境变量，方便单测覆盖「暂停 / 放行」两个分支。
 * 桥接进程在读取 `ops:platform-pause` 后调用它；健康检查是 GET，不经过这道门。
 *
 * 范围按工单路径判断：闲鱼页面登录只受 `xianyu` 范围约束；发布 / 登录检测 /
 * 评论 / 视频草稿 / 结构样本受 `media` 约束；指标、雷达、AI 热点、费用分别
 * 受 `metrics` / `radar` / `news` / `cost` 约束。
 */

import {
  isScopePaused,
  scopePausedMessage,
  type PlatformPauseState,
  type PlatformScope,
} from "@/server/services/platform-pause-service";

export type BridgePauseState = PlatformPauseState;

export const BRIDGE_PAUSED_MESSAGE =
  "平台自动化已暂停：桥接不会打开任何平台页面，也不会执行发布、登录检测或采集。恢复需要主人明确同意，再由管理员运行 npm run ops:pause -- --off --reason \"...\"。";

export interface BridgePauseDecision {
  status: 503;
  body: Record<string, unknown>;
}

/** 工单路径 → 平台范围；未知路径返回 null，交给后面的 404 处理。 */
export function bridgeScopeForRoute(url: string | undefined): PlatformScope | null {
  if (!url) return null;
  const path = url.split("?")[0];
  switch (path) {
    case "/xianyu/page-login":
      return "xianyu";
    case "/login-status":
    case "/publish":
    case "/video-draft":
    case "/comments/collect":
    case "/structures/collect":
    case "/structures/video-collect":
    case "/structures/article":
      return "media";
    case "/metrics/collect":
      return "metrics";
    case "/radar/collect":
    case "/capture/wechat":
    case "/ingest/collect":
      return "radar";
    case "/model-cost/usage":
      return "cost";
    default:
      return null;
  }
}

/**
 * 返回 503 决策表示拒绝；返回 null 表示放行。
 *
 * 所有 POST 都是会触达平台的工单。GET `/health` 必须继续可用，因此不拦。
 */
export function bridgePauseDecision(
  method: string,
  url: string | undefined,
  state: BridgePauseState,
): BridgePauseDecision | null {
  if (method.toUpperCase() !== "POST") return null;

  const scope = bridgeScopeForRoute(url);

  // 全局总开关：所有 POST 都拒绝；未知路径也想给出明确的范围信息。
  if (state.active) {
    const message = scope
      ? scopePausedMessage(state, scope)
      : scopePausedMessage(state, "media");
    return {
      status: 503,
      body: {
        ok: false,
        paused: true,
        scope,
        message,
        reason: scope
          ? state.scopes[scope].reason ?? state.reason
          : state.reason,
      },
    };
  }

  if (!scope) return null;
  if (!isScopePaused(state, scope)) return null;

  return {
    status: 503,
    body: {
      ok: false,
      paused: true,
      scope,
      message: scopePausedMessage(state, scope),
      reason: state.scopes[scope].reason,
    },
  };
}
