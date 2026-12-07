/**
 * 独立保活看门狗（`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 4 项 / `docs/22_TODO.md` P0-5）。
 *
 * 运营循环自己停掉时，循环内的检查没有机会运行。这个进程只做一件事：
 * 每 10 分钟确认 `data/ops/status.json` 的 `lastTickAt` 是否还新鲜；
 * 连续 2 次不新鲜就发一次告警，恢复后发一次「已恢复」。
 *
 * 告警状态写在 `data/ops/watchdog-alerts.json`，与运营循环的 `alerts.json`
 * 分开，避免两个进程同时写同一个状态文件。通知历史共用 `alerts.jsonl`。
 *
 * 跑法：node node_modules/tsx/dist/cli.mjs scripts/ops-watchdog.mts
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import {
  createOpsNotifiersFromEnv,
  safeRunHeartbeatWatchdog,
} from "../src/modules/media";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走。
}

const OPS_DIR = "data/ops";
const STATUS = `${OPS_DIR}/status.json`;
const ALERTS = `${OPS_DIR}/watchdog-alerts.json`;
const ALERT_HISTORY = `${OPS_DIR}/alerts.jsonl`;
const LOOP_PID_FILE = `${OPS_DIR}/loop.pid`;
const WATCHDOG_PID_FILE = `${OPS_DIR}/watchdog.pid`;
const INTERVAL_MS = 10 * 60 * 1000;
const NOTIFIERS = createOpsNotifiersFromEnv({ historyFile: ALERT_HISTORY });

function stamp(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

async function run(): Promise<void> {
  const outcome = await safeRunHeartbeatWatchdog({
    now: new Date(),
    statusFile: STATUS,
    alertsFile: ALERTS,
    historyFile: ALERT_HISTORY,
    pidFile: LOOP_PID_FILE,
    notifiers: NOTIFIERS,
  });
  if (!outcome.ok) {
    console.log(stamp(), "看门狗检查失败：", outcome.error);
    return;
  }
  for (const alert of [...outcome.result.newAlerts, ...outcome.result.recovered]) {
    console.log(stamp(), "保活提醒：", alert.message);
  }
  if (outcome.result.notifierErrors.length > 0) {
    console.log(stamp(), "看门狗通知部分失败：", outcome.result.notifierErrors.join("；"));
  }
}

mkdirSync(OPS_DIR, { recursive: true });
writeFileSync(WATCHDOG_PID_FILE, String(process.pid));
process.on("exit", () => {
  try {
    if (readFileSync(WATCHDOG_PID_FILE, "utf8").trim() === String(process.pid)) {
      rmSync(WATCHDOG_PID_FILE, { force: true });
    }
  } catch {
    // pid 文件已经没了就不用管。
  }
});
console.log(stamp(), "保活看门狗启动，每 10 分钟检查一次心跳");
await run();
setInterval(() => {
  void run().catch((error) => console.log(stamp(), "看门狗本轮失败：", error));
}, INTERVAL_MS);
