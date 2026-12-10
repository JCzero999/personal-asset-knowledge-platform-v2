/**
 * 媒体桥的暂停门（ADR-124）。
 *
 * 只做纯判断，不读数据库、不碰环境变量，方便单测覆盖「暂停 / 放行」两个分支。
 * 桥接进程在读取 `ops:platform-pause` 后调用它；健康检查是 GET，不经过这道门。
 */

export interface BridgePauseState {
  active: boolean;
  reason: string | null;
}

export const BRIDGE_PAUSED_MESSAGE =
  "平台自动化已暂停：桥接不会打开任何平台页面，也不会执行发布、登录检测或采集。恢复需要主人明确同意，再由管理员运行 npm run ops:pause -- --off --reason \"...\"。";

export interface BridgePauseDecision {
  status: 503;
  body: Record<string, unknown>;
}

/**
 * 返回 503 决策表示拒绝；返回 null 表示放行。
 *
 * 所有 POST 都是会触达平台的工单（发布、登录检测、评论 / 数据采集、雷达、
 * 结构样本、费用用量、闲鱼页面登录）。GET `/health` 必须继续可用，因此不拦。
 */
export function bridgePauseDecision(
  method: string,
  _url: string | undefined,
  state: BridgePauseState,
): BridgePauseDecision | null {
  if (method.toUpperCase() !== "POST") return null;
  if (!state.active) return null;
  return {
    status: 503,
    body: {
      ok: false,
      paused: true,
      message: BRIDGE_PAUSED_MESSAGE,
      reason: state.reason,
    },
  };
}
