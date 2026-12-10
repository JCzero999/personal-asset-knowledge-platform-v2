/**
 * 一次性初始化 / 重新初始化闲鱼本机工具登录态（ADR-098 / ADR-114）。
 *
 * 用法：
 *   node node_modules/tsx/dist/cli.mjs scripts/xianyu-auth-bootstrap.mts
 *
 * 密码只从 `.env.local` 或当前进程环境读取，不写进代码、文档、日志或 token 文件；
 * 登录成功后在 `data/xianyu-auth.json` 写 access + refresh。
 *
 * ADR-114 之后密码继续留在 `.env.local`，供 refresh token 也失效时自动登录；
 * 这个脚本只在需要手动确认登录态时跑一次，不再是唯一的恢复路径。
 */
import { existsSync } from "node:fs";

import {
  XIANYU_TOKEN_FILE,
  loginXianyu,
} from "../src/modules/delivery/logic/xianyu-auth";
import { openDatabase } from "../src/server/db/client";
import {
  isScopePaused,
  readPlatformPause,
} from "../src/server/services/platform-pause-service";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按当前进程环境变量走。
}

/** 闲鱼范围暂停（ADR-125）：暂停期间不刷新闲鱼 token、不调登录接口。 */
function xianyuPaused(): boolean {
  const file = process.env.DATABASE_PATH?.trim() || "data/app.db";
  try {
    if (!existsSync(file)) return true;
    const handle = openDatabase({ file, migrate: false });
    try {
      return isScopePaused(readPlatformPause(handle.db), "xianyu");
    } finally {
      handle.close();
    }
  } catch {
    return true;
  }
}

if (xianyuPaused()) {
  console.error(
    "闲鱼已永久停用（ADR-125）：不会刷新闲鱼 token 或调用登录接口。恢复需要主人明确同意，再运行 npm run ops:pause -- --off --scope xianyu --reason \"...\"。",
  );
  process.exit(1);
}

const base = (process.env.XIANYU_BRIDGE_BASE_URL || "").trim().replace(/\/+$/, "");
const password = process.env.XIANYU_ADMIN_PASSWORD || "";

if (!base) {
  console.error("缺少 XIANYU_BRIDGE_BASE_URL；请在 .env.local 里配置本机工具地址。");
  process.exit(1);
}
if (!password) {
  console.error(
    "缺少 XIANYU_ADMIN_PASSWORD；请在 .env.local 里配置（只留本机，已 gitignore）。",
  );
  process.exit(1);
}

try {
  const state = await loginXianyu();
  console.log(
    "已写入",
    XIANYU_TOKEN_FILE,
    "；access 到期",
    state.expiresAt,
    "；refresh 到期",
    state.refreshExpiresAt,
  );
  console.log(
    "密码继续留在 .env.local 供自动登录兜底；删除它等于关闭自动登录，refresh 失效时需再跑本脚本。",
  );
} catch (error) {
  console.error(
    "登录失败：",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
}
