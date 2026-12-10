/**
 * 平台自动化总暂停开关（ADR-124）。
 *
 * 用法：
 *   npm run ops:pause -- --status
 *   npm run ops:pause -- --on  --reason "平台账号被永久禁用，先停所有对外自动化"
 *   npm run ops:pause -- --off --reason "主人已明确同意恢复，先人工小流量验证"
 *
 * 只写 `settings` 表的 `ops:platform-pause` 一行，不删数据、不改业务表。
 * `--off` 必须由主人明确同意后再执行；脚本本身不做同意判断。
 *
 * 默认读 `data/app.db`；验证时可传 `--db <副本路径>` 或设置 `DATABASE_PATH`，
 * 避免改到正式库。
 */
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { resolve } from "node:path";

import { openDatabase } from "../src/server/db/client";
import {
  PLATFORM_PAUSE_KEY,
  readPlatformPause,
  setPlatformPause,
} from "../src/server/services/platform-pause-service";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按当前进程环境变量走；开关不需要加密密钥。
}

const args = process.argv.slice(2);

function flagValue(flag: string): string | null {
  const index = args.indexOf(flag);
  if (index === -1) return null;
  const raw = args[index + 1];
  if (!raw || raw.startsWith("--")) return null;
  return raw.trim() || null;
}

function usage(): void {
  console.error(
    [
      "用法：",
      "  npm run ops:pause -- --status",
      '  npm run ops:pause -- --on  --reason "原因" [--by 操作者] [--db 数据库路径]',
      '  npm run ops:pause -- --off --reason "原因" [--by 操作者] [--db 数据库路径]',
    ].join("\n"),
  );
}

const wantsOn = args.includes("--on");
const wantsOff = args.includes("--off");
const wantsStatus = args.includes("--status");

if ([wantsOn, wantsOff, wantsStatus].filter(Boolean).length !== 1) {
  usage();
  process.exitCode = 1;
} else {
  const dbFlag = flagValue("--db") ?? process.env.DATABASE_PATH?.trim() ?? "data/app.db";
  const dbFile = resolve(process.cwd(), dbFlag);
  if (!existsSync(dbFile)) {
    console.error(`数据库不存在：${dbFile}。检查 --db / DATABASE_PATH，或先启动应用创建 data/app.db。`);
    process.exitCode = 1;
  } else {
    const handle = openDatabase({ file: dbFile, migrate: false });
    try {
      if (wantsStatus) {
        console.log(JSON.stringify({ db: dbFile, key: PLATFORM_PAUSE_KEY, ...readPlatformPause(handle.db) }, null, 2));
      } else {
        const reason = flagValue("--reason");
        if (!reason) {
          console.error("必须写明原因：--reason 不能为空。暂停 / 恢复都要留原因，便于事后复盘。");
          process.exitCode = 1;
        } else {
          const by =
            flagValue("--by") ??
            process.env.OPS_OWNER_SUB?.trim() ??
            process.env.USERNAME?.trim() ??
            userInfo().username ??
            "local-operator";
          const state = setPlatformPause(handle.db, {
            active: wantsOn,
            reason,
            by,
          });
          console.log(JSON.stringify({ db: dbFile, key: PLATFORM_PAUSE_KEY, ...state }, null, 2));
          console.log(
            wantsOn
              ? "已暂停平台自动化：运营循环、媒体桥与应用侧平台动作都会拒绝执行。"
              : "已恢复平台自动化：请先人工小流量验证，账号动作保持人工节奏。",
          );
        }
      }
    } catch (error) {
      console.error(
        "写暂停开关失败：",
        error instanceof Error ? error.message : String(error),
      );
      process.exitCode = 1;
    } finally {
      handle.close();
    }
  }
}
