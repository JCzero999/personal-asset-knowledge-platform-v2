/**
 * 平台自动化暂停开关（ADR-124 / ADR-125）。
 *
 * 用法：
 *   npm run ops:pause -- --status
 *   npm run ops:pause -- --on  --reason "平台账号被永久禁用，先停所有对外自动化"
 *   npm run ops:pause -- --off --reason "主人已明确同意恢复，先人工小流量验证"
 *   npm run ops:pause -- --off --scope media --reason "只恢复抖音 / 小红书 / 公众号"
 *   npm run ops:pause -- --on  --scope radar --reason "临时停掉雷达抓取"
 *
 * 不传 `--scope` 时操作全局总开关（一键全停 / 全放）；传 `--scope` 时只改该范围。
 * 全局总开关关闭、闲鱼范围打开 = 只禁闲鱼，其余平台照常。
 * `--off` 必须由主人明确同意后再执行；脚本本身不做同意判断。
 *
 * 只写 `settings` 表的 `ops:platform-pause` 一行，不删数据、不改业务表。
 * 默认读 `data/app.db`；验证时可传 `--db <副本路径>` 或设置 `DATABASE_PATH`，
 * 避免改到正式库。
 */
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { resolve } from "node:path";

import { openDatabase } from "../src/server/db/client";
import {
  PLATFORM_PAUSE_KEY,
  PLATFORM_SCOPES,
  SCOPE_LABELS,
  isScopePaused,
  readPlatformPause,
  setPlatformPause,
  type PlatformScope,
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
      '  npm run ops:pause -- --on  --reason "原因" [--scope <范围>] [--by 操作者] [--db 数据库路径]',
      '  npm run ops:pause -- --off --reason "原因" [--scope <范围>] [--by 操作者] [--db 数据库路径]',
      "",
      `范围：${PLATFORM_SCOPES.join(" / ")}（省略 --scope 表示全局总开关）`,
    ].join("\n"),
  );
}

/** 解析 --scope；非法值返回 `bad`，没传返回 null。 */
function readScope(): PlatformScope | null | "bad" {
  const raw = flagValue("--scope");
  if (raw === null) return null;
  if ((PLATFORM_SCOPES as readonly string[]).includes(raw)) {
    return raw as PlatformScope;
  }
  return "bad";
}

const wantsOn = args.includes("--on");
const wantsOff = args.includes("--off");
const wantsStatus = args.includes("--status");
const scope = readScope();

if ([wantsOn, wantsOff, wantsStatus].filter(Boolean).length !== 1) {
  usage();
  process.exitCode = 1;
} else if (scope === "bad") {
  console.error(`范围只能是：${PLATFORM_SCOPES.join(" / ")}`);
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
        const state = readPlatformPause(handle.db);
        const effective = Object.fromEntries(
          PLATFORM_SCOPES.map((item) => [item, isScopePaused(state, item)]),
        );
        console.log(
          JSON.stringify(
            {
              db: dbFile,
              key: PLATFORM_PAUSE_KEY,
              global: {
                active: state.active,
                reason: state.reason,
                since: state.since,
                by: state.by,
              },
              scopes: state.scopes,
              effective,
            },
            null,
            2,
          ),
        );
        console.log(
          [
            `全局总开关：${state.active ? "开（全部范围暂停）" : "关"}`,
            ...PLATFORM_SCOPES.map(
              (item) =>
                `${SCOPE_LABELS[item]}（${item}）：${effective[item] ? "暂停" : "运行"}${
                  state.scopes[item].reason && effective[item]
                    ? `（${state.scopes[item].reason}）`
                    : ""
                }`,
            ),
          ].join("\n"),
        );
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
            scope: scope ?? undefined,
          });
          console.log(
            JSON.stringify(
              {
                db: dbFile,
                key: PLATFORM_PAUSE_KEY,
                global: {
                  active: state.active,
                  reason: state.reason,
                  since: state.since,
                  by: state.by,
                },
                scopes: state.scopes,
              },
              null,
              2,
            ),
          );
          if (scope) {
            console.log(
              wantsOn
                ? `已暂停范围「${SCOPE_LABELS[scope]}」(${scope})：该范围的对外动作会拒绝执行。`
                : `已恢复范围「${SCOPE_LABELS[scope]}」(${scope})：恢复前先人工小流量验证，账号动作保持人工节奏。`,
            );
            if (scope === "xianyu") {
              console.log(
                wantsOn
                  ? "闲鱼保持永久停用。"
                  : "注意：闲鱼账号处于永久限制的处罚期，恢复闲鱼自动化必须由主人明确同意并自行承担风险。",
              );
            }
          } else {
            console.log(
              wantsOn
                ? "已打开全局总开关：所有平台范围都会拒绝执行。"
                : "已关闭全局总开关：各范围按自己的开关运行；闲鱼范围仍保持暂停。",
            );
          }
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
