import type { LogtoNextConfig } from "@logto/next";
import { getLogtoContext } from "@logto/next/server-actions";

import type { SessionIdentity, SessionPort } from "../../ports/session";
import { readLogtoConfig } from "./logto-env";

/**
 * Logto 适配器。
 *
 * 配置缺项时直接抛错：宁可启动时就暴露问题，也不要用空密钥静默降级成“未登录”。
 * 缺项判断在 `logto-env.ts`，这里只把它交给 Logto SDK。
 */

export function createLogtoConfig(env: NodeJS.ProcessEnv = process.env): LogtoNextConfig {
  return readLogtoConfig(env);
}

export class LogtoSessionAdapter implements SessionPort {
  constructor(private readonly config: LogtoNextConfig) {}

  async getCurrentSession(): Promise<SessionIdentity | null> {
    let context;

    try {
      context = await getLogtoContext(this.config);
    } catch (error) {
      // 过期或损坏的会话 Cookie 视同未登录，下一次请求重新走登录。
      console.warn("[session] 读取 Logto 会话失败，按未登录处理", error);
      return null;
    }

    const claims = context.claims;

    if (!context.isAuthenticated || !claims?.sub) {
      return null;
    }

    return {
      sub: claims.sub,
      name: claims.name ?? claims.username ?? claims.email ?? "用户",
      email: claims.email ?? null,
    };
  }
}
