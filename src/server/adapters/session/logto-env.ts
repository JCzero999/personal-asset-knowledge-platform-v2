/**
 * Logto 配置的纯读取。
 *
 * 缺任一项就抛出可见错误，不返回一份能当成已登录的空配置。
 * 不 import Logto SDK，方便在没有 Next 运行时的测试里调用。
 */

export const logtoRequiredKeys = [
  "LOGTO_ENDPOINT",
  "LOGTO_APP_ID",
  "LOGTO_APP_SECRET",
  "LOGTO_COOKIE_SECRET",
] as const;

export interface LogtoEnvConfig {
  endpoint: string;
  appId: string;
  appSecret: string;
  baseUrl: string;
  cookieSecret: string;
  cookieSecure: boolean;
}

export function readLogtoConfig(
  env: Record<string, string | undefined> = process.env,
): LogtoEnvConfig {
  const missing = logtoRequiredKeys.filter((key) => !env[key]?.trim());

  if (missing.length > 0) {
    throw new Error(`AUTH_MODE=logto 缺少环境变量：${missing.join("、")}`);
  }

  return {
    endpoint: env.LOGTO_ENDPOINT!.trim().replace(/\/+$/, ""),
    appId: env.LOGTO_APP_ID!.trim(),
    appSecret: env.LOGTO_APP_SECRET!.trim(),
    baseUrl: (env.APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, ""),
    cookieSecret: env.LOGTO_COOKIE_SECRET!.trim(),
    cookieSecure: env.NODE_ENV === "production",
  };
}
