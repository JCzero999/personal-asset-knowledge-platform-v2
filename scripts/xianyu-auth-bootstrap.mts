/**
 * 一次性初始化 / 重新初始化闲鱼本机工具登录态（ADR-098）。
 *
 * 用法：
 *   XIANYU_ADMIN_PASSWORD=... node node_modules/tsx/dist/cli.mjs scripts/xianyu-auth-bootstrap.mts
 *
 * 密码只从 `.env.local` 或当前进程环境读取，不写进代码、文档、日志或 token 文件；
 * 登录成功后在 `data/xianyu-auth.json` 写 access + refresh，之后由 ops-loop 与
 * 平台请求自动续期，日常不再需要用密码登录。
 *
 * 只有 refresh token 也过期（默认 7 天没续期）或文件丢失时才需要再跑一次。
 */
import {
  XIANYU_TOKEN_FILE,
  buildXianyuTokenState,
  writeXianyuTokenState,
} from "../src/modules/delivery/logic/xianyu-auth";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按当前进程环境变量走。
}

const base = (process.env.XIANYU_BRIDGE_BASE_URL || "").trim().replace(/\/+$/, "");
const username = (process.env.XIANYU_ADMIN_USERNAME || "admin").trim();
const password = process.env.XIANYU_ADMIN_PASSWORD || "";

if (!base) {
  console.error("缺少 XIANYU_BRIDGE_BASE_URL；请在 .env.local 里配置本机工具地址。");
  process.exit(1);
}
if (!password) {
  console.error(
    "缺少 XIANYU_ADMIN_PASSWORD；请临时放进 .env.local，初始化完成后删除。",
  );
  process.exit(1);
}

let response: Response;
try {
  response = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
    signal: AbortSignal.timeout(15_000),
  });
} catch (error) {
  console.error(
    "本机闲鱼工具不可用：",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
}

if (!response.ok) {
  console.error(`登录失败：本机工具返回 ${response.status}`);
  process.exit(1);
}

const payload = (await response.json()) as {
  success?: unknown;
  message?: unknown;
  token?: unknown;
  refresh_token?: unknown;
};
if (payload.success !== true || typeof payload.token !== "string" || !payload.token) {
  console.error(
    "登录失败：",
    typeof payload.message === "string" ? payload.message : "响应没有 token",
  );
  process.exit(1);
}
if (typeof payload.refresh_token !== "string" || !payload.refresh_token) {
  console.error("登录成功但没有返回 refresh_token；无法启用自动续期，请检查工具版本。");
  process.exit(1);
}

const state = buildXianyuTokenState(payload.token, payload.refresh_token);
writeXianyuTokenState(state);
console.log(
  "已写入",
  XIANYU_TOKEN_FILE,
  "；access 到期",
  state.expiresAt,
  "；refresh 到期",
  state.refreshExpiresAt,
);
console.log("现在可以从 .env.local 删除 XIANYU_ADMIN_PASSWORD。");
