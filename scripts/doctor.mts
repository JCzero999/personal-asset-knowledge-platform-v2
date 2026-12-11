/**
 * 一键体检（item 59 · ADR-118）。
 *
 * 只读检查当前这台机器能不能把项目跑起来、能不能继续自动运营：
 *   - 环境：OS / Node、依赖、原生模块、ffmpeg、edge-tts、ego lite、cua-driver
 *   - 配置：.env.local 必需键是否存在（只报键名，不打印值）、.env.example 模板
 *   - 数据：SQLite 文件、迁移是否落后、运营循环主人 sub 是否还是有效用户
 *   - 服务：3000 / 9400 / 9000 / 9380 / 9621 / 9381、Logto、运营循环与看门狗、开机自启动机制
 *   - 功能：闲鱼工具真实商品数、DeepSeek 费用汇总新鲜度
 *
 * 用法：npm run doctor
 * 退出码：有「失败」项为 1，只有「警告 / 跳过」为 0。
 * 每一项的修复建议都对应 docs/ONBOARDING_AGENT.md 的章节。
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANUAL = "docs/ONBOARDING_AGENT.md";

type Status = "pass" | "warn" | "fail" | "skip";

interface Check {
  category: string;
  name: string;
  status: Status;
  detail: string;
}

const CHECKS: Check[] = [];

function add(category: string, name: string, status: Status, detail: string): void {
  CHECKS.push({ category, name, status, detail });
}

function manual(section: string, label: string): string {
  return `修复：见 ${MANUAL} §${section}（${label}）`;
}

function errText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/* ───────────────────────── 环境变量（只读键名） ───────────────────────── */

function readEnvFile(file: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    map.set(match[1], value);
  }
  return map;
}

const ENV_FILE = path.join(ROOT, ".env.local");
const ENV = readEnvFile(ENV_FILE);

function envValue(key: string): string {
  const fromFile = ENV.get(key);
  if (fromFile !== undefined && fromFile !== "") return fromFile;
  return process.env[key]?.trim() ?? "";
}

/** 不打印真实值：只显示前 4 位 + 省略号。 */
function mask(value: string): string {
  if (!value) return "（空）";
  if (value.length <= 4) return "****";
  return `${value.slice(0, 4)}…`;
}

/* ───────────────────────── 基础工具 ───────────────────────── */

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? "";
}

function probeCommand(command: string, args: string[]): { ok: boolean; out: string } {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 8_000,
    windowsHide: true,
  });
  const out = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  return { ok: !result.error && result.status === 0, out };
}

interface LocatedCommand {
  ok: boolean;
  path: string | null;
  version: string | null;
  out: string;
}

/**
 * 已知安装位置（不依赖 PATH）。
 * cua-driver 的 Windows 安装器默认放在 LOCALAPPDATA\Programs\Cua\...，
 * 用户不把它加进 PATH 也能被 doctor 找到。
 */
function knownCommandPaths(command: string): string[] {
  const exe = process.platform === "win32" ? `${command}.exe` : command;
  const candidates: string[] = [];
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA;
    const profile = process.env.USERPROFILE;
    if (local) {
      candidates.push(path.join(local, "Programs", "Cua", "cua-driver", "bin", exe));
      candidates.push(path.join(local, "Programs", "cua-driver", "bin", exe));
      candidates.push(path.join(local, "Cua", "cua-driver", "bin", exe));
    }
    if (profile) {
      candidates.push(path.join(profile, ".local", "bin", exe));
      candidates.push(path.join(profile, ".cargo", "bin", exe));
    }
    for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
      if (base) candidates.push(path.join(base, "Cua", "cua-driver", "bin", exe));
    }
  } else {
    candidates.push(
      `/usr/local/bin/${command}`,
      `/opt/homebrew/bin/${command}`,
      path.join(os.homedir(), ".local", "bin", command),
    );
  }
  return [...new Set(candidates)];
}

/** PATH 里命中时尽量解析成绝对路径；解析失败就保留命令名。 */
function resolveOnPath(command: string): string | null {
  const tool = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(tool, [command], {
    encoding: "utf8",
    timeout: 5_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return null;
  return (
    `${result.stdout ?? ""}`
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? null
  );
}

/** 先查 PATH，找不到再查已知安装路径；文件存在但 --version 失败也算找到。 */
function locateCommand(command: string, args: string[]): LocatedCommand {
  const fromPath = probeCommand(command, args);
  if (fromPath.ok) {
    return {
      ok: true,
      path: resolveOnPath(command) ?? command,
      version: firstLine(fromPath.out) || null,
      out: fromPath.out,
    };
  }
  for (const candidate of knownCommandPaths(command)) {
    if (!existsSync(candidate)) continue;
    const direct = probeCommand(candidate, args);
    return {
      ok: true,
      path: candidate,
      version: direct.ok ? firstLine(direct.out) || null : null,
      out: direct.out,
    };
  }
  return { ok: false, path: null, version: null, out: fromPath.out };
}

/**
 * 只读检查 Claude Code 的 MCP 列表里是否注册了某个服务。
 * 这是可选项：claude CLI 不在或列表失败只记「跳过 / 警告」，不影响退出码。
 */
function probeClaudeMcp(name: string): { status: Status; detail: string } {
  const result = spawnSync("claude", ["mcp", "list"], {
    encoding: "utf8",
    timeout: 20_000,
    windowsHide: true,
    // Windows 上 claude 通常是 .cmd / .ps1 shim，不带 shell 会 ENOENT。
    shell: process.platform === "win32",
  });
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return {
        status: "skip",
        detail: `未安装 claude CLI，跳过 MCP 注册检查（可选）。${manual("4.8", "cua-driver 探测方式")}`,
      };
    }
    return {
      status: "warn",
      detail: `claude mcp list 执行失败（${errText(result.error)}），跳过可选检查。${manual("4.8", "cua-driver 探测方式")}`,
    };
  }
  if (result.status !== 0) {
    return {
      status: "warn",
      detail: `claude mcp list 返回码 ${result.status}，无法确认 MCP 注册（可选）。${manual("4.8", "cua-driver 探测方式")}`,
    };
  }
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const line = output
    .split(/\r?\n/)
    .map((item) => item.replace(/\u001b\[[0-9;]*m/g, "").trim())
    .find((item) => item.toLowerCase().includes(name.toLowerCase()));
  if (!line) {
    return {
      status: "warn",
      detail: `claude mcp list 未发现 ${name} 注册（可选；不影响 doctor 的 cua-driver 可用性判定）。${manual("4.8", "cua-driver 探测方式")}`,
    };
  }
  if (/fail|error|✖/i.test(line)) {
    return {
      status: "warn",
      detail: `claude mcp list: ${line}。${manual("4.8", "cua-driver 探测方式")}`,
    };
  }
  return { status: "pass", detail: `claude mcp list: ${line}` };
}

async function portOpen(port: number, timeoutMs = 1_500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let settled = false;
    const done = (value: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

interface HttpResult {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  error: string | null;
}

async function httpGet(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 4_000,
): Promise<HttpResult> {
  try {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    const text = await response.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { status: response.status, json, text, error: null };
  } catch (error) {
    return { status: 0, json: null, text: "", error: errText(error) };
  }
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Windows 上无权限查询别人进程时也会报 EPERM，进程仍可能存在。
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readPid(file: string): number {
  if (!existsSync(file)) return 0;
  const raw = readFileSync(file, "utf8").split(/\r?\n/)[0]?.trim() ?? "";
  const pid = Number(raw);
  return Number.isInteger(pid) ? pid : 0;
}

/**
 * status.json 的 lastTickAt / updated_at 由 `toISOString()` 截断而来，是 UTC，
 * 形如 2026-12-10 01:38:53；没有时区后缀时按 UTC 解析。
 */
function parseStatusStamp(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value.trim().replace(" ", "T");
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalized);
  const date = new Date(hasZone ? normalized : `${normalized}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function monthsAgo(date: Date, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - date.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

/* ───────────────────────── 1. 环境 ───────────────────────── */

async function checkEnvironment(): Promise<void> {
  const [major, minor] = process.versions.node.split(".").map(Number);
  const nodeOk = major > 20 || (major === 20 && minor >= 9);
  add(
    "环境",
    "系统与 Node",
    nodeOk ? "pass" : "fail",
    nodeOk
      ? `${os.type()} ${os.release()} · Node ${process.version}`
      : `Node ${process.version} 低于 Next.js 16 要求的 20.9。${manual("2.1", "安装 Node 20.9+")}`,
  );

  const requiredPackages = ["next", "react", "better-sqlite3", "drizzle-orm", "tsx", "vitest"];
  const missing = requiredPackages.filter(
    (name) => !existsSync(path.join(ROOT, "node_modules", name)),
  );
  add(
    "环境",
    "依赖已安装",
    missing.length === 0 ? "pass" : "fail",
    missing.length === 0
      ? `node_modules 完整（${requiredPackages.length} 个关键包）`
      : `缺少：${missing.join("、")}。${manual("2.1", "npm install；不要先删 node_modules")}`,
  );

  let sqliteDetail = "";
  let sqliteOk = false;
  try {
    const require = createRequire(import.meta.url);
    const Database = require("better-sqlite3") as {
      new (file: string): {
        prepare(sql: string): { get(): unknown };
        close(): void;
      };
    };
    const version = (
      require("better-sqlite3/package.json") as { version?: string }
    ).version;
    const db = new Database(":memory:");
    db.prepare("select 1 as ok").get();
    db.close();
    sqliteOk = true;
    sqliteDetail = `better-sqlite3 ${version ?? ""} 原生模块可 require`;
  } catch (error) {
    sqliteDetail = `原生模块不可用：${errText(error)}。${manual("4.7", "原生模块不可编译")}`;
  }
  add("环境", "better-sqlite3", sqliteOk ? "pass" : "fail", sqliteDetail);

  const ffmpeg = probeCommand("ffmpeg", ["-version"]);
  add(
    "环境",
    "ffmpeg",
    ffmpeg.ok ? "pass" : "warn",
    ffmpeg.ok
      ? firstLine(ffmpeg.out)
      : `未找到 ffmpeg；视频合成 / 录屏分析不可用。${manual("4.8", "可选工具缺失")}`,
  );

  const edge = probeCommand("edge-tts", ["--version"]);
  add(
    "环境",
    "edge-tts",
    edge.ok ? "pass" : "warn",
    edge.ok
      ? firstLine(edge.out)
      : `未找到 edge-tts；视频配音会回退 Windows SAPI。${manual("4.8", "可选工具缺失")}`,
  );

  const egoBin = envValue("EGO_BROWSER_BIN") || "ego-browser";
  const ego = probeCommand(egoBin, ["--version"]);
  add(
    "环境",
    "ego lite",
    ego.ok ? "pass" : "fail",
    ego.ok
      ? `${firstLine(ego.out)}（${egoBin}）`
      : `未找到 ego-browser（${egoBin}）；发布、登录态与只读采集都不可用。${manual("3.3", "安装并登录 ego lite")}`,
  );

  const cua = locateCommand("cua-driver", ["--version"]);
  add(
    "环境",
    "cua-driver",
    cua.ok ? "pass" : "skip",
    cua.ok
      ? `${cua.version ?? "版本未知（--version 无输出）"}（${cua.path}）`
      : `未发现 cua-driver（已查 PATH、%LOCALAPPDATA%\\Programs\\Cua\\cua-driver\\bin 等已知路径；可选，不影响主流程）。${manual("4.8", "cua-driver 探测方式")}`,
  );

  const mcp = probeClaudeMcp("cua-driver");
  add("环境", "cua-driver MCP", mcp.status, mcp.detail);
}

/* ───────────────────────── 2. 配置 ───────────────────────── */

const ENV_TEMPLATE = `# 由 npm run doctor 生成的最小模板；真实值只写 .env.local，不要提交。
# 应用
APP_URL=http://localhost:3000
AUTH_MODE=logto
DATABASE_PATH=
SETTINGS_ENC_KEY=
ADMIN_SUBS=
OPS_OWNER_SUB=

# Logto（AUTH_MODE=logto 时必填）
LOGTO_ENDPOINT=
LOGTO_APP_ID=
LOGTO_APP_SECRET=
LOGTO_COOKIE_SECRET=

# 模型（也可以只写进数据库的「系统 → 大模型」）
OPENAI_API_KEY=
OPENAI_API_BASE=
OPENAI_MODEL_NAME=

# RAGFlow / LightRAG（不填则相应功能降级）
RAGFLOW_BASE_URL=
RAGFLOW_API_KEY=
RAGFLOW_DATASET_ID=
RAGFLOW_DATASET_NAME=
LIGHTRAG_BASE_URL=http://127.0.0.1:9621
LIGHTRAG_API_KEY=

# 本机自媒体桥接（必填 token；自己生成随机串）
MEDIA_BRIDGE_PORT=9400
MEDIA_BRIDGE_BASE_URL=http://127.0.0.1:9400
MEDIA_BRIDGE_TOKEN=
EGO_BROWSER_BIN=

# 闲鱼本机工具（9000）
XIANYU_BRIDGE_BASE_URL=http://127.0.0.1:9000
XIANYU_BRIDGE_TOKEN=
XIANYU_ADMIN_USERNAME=
XIANYU_ADMIN_PASSWORD=

# 公众号官方接口（可选；没有就走页面填写）
WECHAT_MP_APPID=
WECHAT_MP_APPSECRET=
WECHAT_MP_AUTHOR=
`;

async function checkConfig(): Promise<void> {
  if (!existsSync(ENV_FILE)) {
    add(
      "配置",
      ".env.local",
      "fail",
      `缺少 .env.local。${manual("2.2", "从 .env.example 复制并填本机值")}`,
    );
    return;
  }
  add("配置", ".env.local", "pass", "存在（只读键名，不打印值）");

  const authMode = (ENV.get("AUTH_MODE") || "").trim();
  const authOk = authMode === "mock" || authMode === "logto";
  add(
    "配置",
    "AUTH_MODE",
    authOk ? "pass" : "fail",
    authOk
      ? `AUTH_MODE=${authMode}`
      : `AUTH_MODE 只能是 mock 或 logto，当前为「${authMode || "空"}」。${manual("2.2", "配置 AUTH_MODE")}`,
  );

  const baseRequired = ["APP_URL", "AUTH_MODE", "SETTINGS_ENC_KEY", "MEDIA_BRIDGE_TOKEN"];
  const logtoRequired =
    authMode === "logto"
      ? ["LOGTO_ENDPOINT", "LOGTO_APP_ID", "LOGTO_APP_SECRET", "LOGTO_COOKIE_SECRET"]
      : [];
  const required = [...baseRequired, ...logtoRequired];
  const missingRequired = required.filter((key) => !ENV.get(key)?.trim());
  add(
    "配置",
    "必需键",
    missingRequired.length === 0 ? "pass" : "fail",
    missingRequired.length === 0
      ? `${required.length} 个必需键都有值（只查存在性，不打印值）`
      : `缺少：${missingRequired.join("、")}。${manual("2.2", "按 .env.example 补齐键名")}`,
  );

  const adminSubs = envValue("ADMIN_SUBS");
  add(
    "配置",
    "管理员引导键",
    adminSubs ? "pass" : "warn",
    adminSubs
      ? "ADMIN_SUBS 已配置（只在库里没有 owner 时作为引导）"
      : `ADMIN_SUBS 为空；已迁移库靠已有 owner 角色仍可登录，新库首次需要它或 npm run admin:grant。${manual("3.1", "Logto 与 owner")}`,
  );

  const optionalGroups: { label: string; keys: string[]; effect: string }[] = [
    {
      label: "RAGFlow",
      keys: ["RAGFLOW_BASE_URL", "RAGFLOW_API_KEY"],
      effect: "上传 / 解析 / 检索降级",
    },
    {
      label: "LightRAG",
      keys: ["LIGHTRAG_BASE_URL"],
      effect: "图谱页显示未连接",
    },
    {
      label: "闲鱼工具",
      keys: ["XIANYU_BRIDGE_BASE_URL"],
      effect: "订单同步与商品读取降级",
    },
  ];
  const missingOptional = optionalGroups
    .filter((group) => group.keys.some((key) => !ENV.get(key)?.trim()))
    .map((group) => `${group.label}（${group.effect}）`);
  add(
    "配置",
    "外部服务键",
    missingOptional.length === 0 ? "pass" : "warn",
    missingOptional.length === 0
      ? "RAGFlow / LightRAG / 闲鱼工具的地址键齐全"
      : `未配置：${missingOptional.join("、")}。系统会按降级契约继续跑。${manual("2.2", "外部服务键")}`,
  );

  const appUrl = ENV.get("APP_URL") || "";
  const logtoEndpoint = ENV.get("LOGTO_ENDPOINT") || "";
  let hostDetail = "无法解析 APP_URL / LOGTO_ENDPOINT";
  let hostStatus: Status = "warn";
  try {
    const appHost = new URL(appUrl).hostname;
    const logtoHost = new URL(logtoEndpoint).hostname;
    const loopback = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
    if (loopback.has(appHost) && loopback.has(logtoHost) && appHost !== logtoHost) {
      hostDetail = `APP_URL 用 ${appHost}，LOGTO_ENDPOINT 用 ${logtoHost}；浏览器请始终用 ${appHost} 打开应用，Cookie 按主机名隔离。${manual("4.3", "localhost 与 127.0.0.1 的 Logto cookie")}`;
    } else {
      hostStatus = "pass";
      hostDetail = `应用 ${appHost} · Logto ${logtoHost}`;
    }
  } catch (error) {
    hostDetail = `地址无法解析：${errText(error)}。${manual("2.2", "检查 APP_URL / LOGTO_ENDPOINT")}`;
  }
  add("配置", "回环地址一致", hostStatus, hostDetail);

  const exampleFile = path.join(ROOT, ".env.example");
  if (!existsSync(exampleFile)) {
    writeFileSync(exampleFile, ENV_TEMPLATE, "utf8");
    add("配置", ".env.example", "pass", "原本不存在，已按模板创建（只含键名与占位符）");
  } else {
    const template = readFileSync(exampleFile, "utf8");
    const templateKeys = new Set(
      [...template.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map((match) => match[1]),
    );
    const missingKeys = required.filter((key) => !templateKeys.has(key));
    add(
      "配置",
      ".env.example",
      missingKeys.length === 0 ? "pass" : "warn",
      missingKeys.length === 0
        ? `模板含全部 ${required.length} 个必需键名`
        : `模板缺少键名：${missingKeys.join("、")}。${manual("2.2", "补 .env.example；doctor 不覆盖已有文件")}`,
    );
  }
}

/* ───────────────────────── 3. 数据 ───────────────────────── */

const DB_FILE = envValue("DATABASE_PATH") || path.join(ROOT, "data", "app.db");
const STATUS_FILE = path.join(ROOT, "data", "ops", "status.json");
const AUTOSTART_TASK_NAME = "PAKP Ops Autostart";
const AUTOSTART_LOG = path.join(ROOT, "data", "ops", "autostart.log");

function openReadonlyDb(): {
  prepare(sql: string): { get(...args: unknown[]): unknown; all(...args: unknown[]): unknown[] };
  close(): void;
} | null {
  try {
    const require = createRequire(import.meta.url);
    const Database = require("better-sqlite3") as {
      new (file: string, options?: { readonly?: boolean; fileMustExist?: boolean }): {
        prepare(sql: string): {
          get(...args: unknown[]): unknown;
          all(...args: unknown[]): unknown[];
        };
        close(): void;
      };
    };
    return new Database(DB_FILE, { readonly: true, fileMustExist: true });
  } catch {
    return null;
  }
}

async function checkData(): Promise<void> {
  if (!existsSync(DB_FILE)) {
    add(
      "数据",
      "数据库文件",
      "fail",
      `缺少 ${path.relative(ROOT, DB_FILE)}。${manual("2.3", "首次启动应用会自动建库并迁移")}`,
    );
    return;
  }
  const sizeMb = (statSync(DB_FILE).size / 1024 / 1024).toFixed(1);
  add("数据", "数据库文件", "pass", `${path.relative(ROOT, DB_FILE)} · ${sizeMb} MB`);

  const db = openReadonlyDb();
  if (!db) {
    add(
      "数据",
      "迁移版本",
      "fail",
      `数据库打不开。${manual("4.2", "迁移落后于 dev server")}`,
    );
  } else {
    try {
      const applied = Number(
        (db.prepare("select count(*) as count from __drizzle_migrations").get() as {
          count: number;
        } | undefined)?.count ?? 0,
      );
      const journalFile = path.join(ROOT, "drizzle", "meta", "_journal.json");
      const journal = readJson(journalFile) as
        | { entries?: { tag?: string }[] }
        | null;
      const entries = journal?.entries?.length ?? 0;
      const latestTag = journal?.entries?.at(-1)?.tag ?? "未知";
      if (entries === 0) {
        add("数据", "迁移版本", "fail", `读不到 ${path.relative(ROOT, journalFile)}。${manual("4.2", "检查 drizzle 目录")}`);
      } else if (applied < entries) {
        add(
          "数据",
          "迁移版本",
          "warn",
          `已应用 ${applied} / ${entries} 条，落后 ${entries - applied} 条（最新 ${latestTag}）。${manual("4.2", "重启应用自动迁移；先备份")}`,
        );
      } else if (applied > entries) {
        add(
          "数据",
          "迁移版本",
          "warn",
          `数据库已应用 ${applied} 条，代码只有 ${entries} 条；数据库比代码新。不要回滚迁移，更新代码。${manual("4.2", "迁移落后于 dev server")}`,
        );
      } else {
        add("数据", "迁移版本", "pass", `${applied} / ${entries} 条 · 最新 ${latestTag}`);
      }

      const status = readJson(STATUS_FILE);
      const ownerSub =
        envValue("OPS_OWNER_SUB") ||
        (typeof status?.ownerSub === "string" ? status.ownerSub : "");
      if (!ownerSub) {
        add(
          "数据",
          "运营主人 sub",
          "warn",
          `无法确定 owner sub；在 .env.local 写 OPS_OWNER_SUB=<你的 Logto sub>。${manual("3.1", "Logto 与 owner sub")}`,
        );
      } else {
        const row = db
          .prepare(
            "select u.sub as sub, u.state as state, (select count(*) from user_roles ur where ur.user_id = u.id and ur.role_key in ('owner','admin')) as roles from users u where u.sub = ?",
          )
          .get(ownerSub) as { sub?: string; state?: string; roles?: number } | undefined;
        if (!row) {
          add(
            "数据",
            "运营主人 sub",
            "warn",
            `sub ${mask(ownerSub)} 不在 users 表；先用该账号登录一次，或 npm run admin:grant -- <sub>。${manual("3.1", "Logto 与 owner sub")}`,
          );
        } else if (row.state !== "active") {
          add(
            "数据",
            "运营主人 sub",
            "warn",
            `sub ${mask(ownerSub)} 状态为 ${row.state ?? "未知"}，运营循环会拒绝启动。${manual("3.1", "恢复账号状态")}`,
          );
        } else if (Number(row.roles ?? 0) === 0) {
          add(
            "数据",
            "运营主人 sub",
            "warn",
            `sub ${mask(ownerSub)} 没有 owner / admin 角色；npm run admin:grant -- <sub>。${manual("3.1", "恢复管理员")}`,
          );
        } else {
          add("数据", "运营主人 sub", "pass", `sub ${mask(ownerSub)} 是 active 的 owner / admin`);
        }
      }
    } catch (error) {
      add(
        "数据",
        "迁移版本",
        "fail",
        `读取数据库失败：${errText(error)}。${manual("4.2", "迁移落后于 dev server")}`,
      );
    } finally {
      db.close();
    }
  }
}

/* ───────────────────────── 4. 服务 ───────────────────────── */

async function checkServices(): Promise<void> {
  const appUrl = envValue("APP_URL") || "http://localhost:3000";
  const appUrlObj = new URL(appUrl);
  const appPort = Number(
    appUrlObj.port || (appUrlObj.protocol === "https:" ? 443 : 80),
  );
  const appReachable = await portOpen(appPort);
  if (!appReachable) {
    add(
      "服务",
      `应用 ${appPort}`,
      "fail",
      `端口未监听。${manual("2.4", "启动顺序")}`,
    );
  } else {
    const health = await httpGet(`${appUrl.replace(/\/$/, "")}/api/health`);
    const ok = health.status === 200 && health.json?.status === "ok";
    add(
      "服务",
      `应用 ${appPort}`,
      ok ? "pass" : "fail",
      ok
        ? `Next.js 在线（AUTH_MODE=${String(health.json?.authMode ?? "未知")}）`
        : `/api/health 返回 HTTP ${health.status}${health.error ? `（${health.error}）` : ""}。${manual("4.6", "端口占用或应用未起")}`,
    );
  }

  const bridgeBase = (envValue("MEDIA_BRIDGE_BASE_URL") || "http://127.0.0.1:9400").replace(
    /\/$/,
    "",
  );
  const bridgePort = Number(new URL(bridgeBase).port || 9400);
  const bridgeToken = envValue("MEDIA_BRIDGE_TOKEN");
  if (!(await portOpen(bridgePort))) {
    add(
      "服务",
      `媒体桥 ${bridgePort}`,
      "warn",
      `端口未监听；发布与只读采集改走手动。${manual("2.4", "启动 npm run media:bridge")}`,
    );
  } else if (!bridgeToken) {
    add(
      "服务",
      `媒体桥 ${bridgePort}`,
      "fail",
      `端口在，但 .env.local 没有 MEDIA_BRIDGE_TOKEN，桥接会拒绝所有工单。${manual("2.2", "生成随机 token")}`,
    );
  } else {
    const health = await httpGet(`${bridgeBase}/health`, {
      Authorization: `Bearer ${bridgeToken}`,
    });
    if (health.status === 200 && health.json?.ok === true) {
      add(
        "服务",
        `媒体桥 ${bridgePort}`,
        "pass",
        `在线 · 公众号 ${String(health.json?.wechatMode ?? "unknown")} · 自愈 ${health.json?.publishSelfHealing === true ? "开" : "关"}`,
      );
    } else if (health.status === 401 || health.status === 403) {
      add(
        "服务",
        `媒体桥 ${bridgePort}`,
        "fail",
        `token 不匹配（HTTP ${health.status}）；.env.local 与桥接进程必须用同一个值。${manual("2.2", "MEDIA_BRIDGE_TOKEN")}`,
      );
    } else {
      add(
        "服务",
        `媒体桥 ${bridgePort}`,
        "warn",
        `/health 异常（HTTP ${health.status}）。${manual("2.4", "重启桥接")}`,
      );
    }
  }

  const services: { label: string; port: number; url: string; hint: string }[] = [
    {
      label: "闲鱼工具",
      port: Number(new URL(envValue("XIANYU_BRIDGE_BASE_URL") || "http://127.0.0.1:9000").port || 9000),
      url: `${(envValue("XIANYU_BRIDGE_BASE_URL") || "http://127.0.0.1:9000").replace(/\/$/, "")}/`,
      hint: "订单同步、商品读取与发布工具不可用",
    },
    {
      label: "RAGFlow",
      port: 9380,
      url: "http://127.0.0.1:9380/api/v1/system/version",
      hint: "上传 / 解析 / 检索降级",
    },
    {
      label: "LightRAG",
      port: 9621,
      url: "http://127.0.0.1:9621/health",
      hint: "图谱页显示未连接",
    },
    {
      label: "embedding",
      port: 9381,
      url: "http://127.0.0.1:9381/v1/models",
      hint: "RAGFlow / LightRAG 的向量化不可用",
    },
  ];
  for (const service of services) {
    if (!(await portOpen(service.port))) {
      add(
        "服务",
        `${service.label} ${service.port}`,
        "warn",
        `端口未监听；${service.hint}。${manual("2.4", "启动顺序")}`,
      );
      continue;
    }
    const response = await httpGet(service.url);
    const ok = response.status >= 200 && response.status < 400;
    add(
      "服务",
      `${service.label} ${service.port}`,
      ok ? "pass" : "warn",
      ok
        ? `在线（HTTP ${response.status}）`
        : `端口在但健康接口返回 HTTP ${response.status}。${manual("2.4", "启动顺序")}`,
    );
  }

  const authMode = ENV.get("AUTH_MODE") || "";
  if (authMode !== "logto") {
    add("服务", "Logto", "skip", `AUTH_MODE=${authMode || "空"}，不走 Logto`);
  } else {
    const endpoint = (envValue("LOGTO_ENDPOINT") || "").replace(/\/$/, "");
    const response = endpoint
      ? await httpGet(`${endpoint}/oidc/.well-known/openid-configuration`)
      : { status: 0, json: null, text: "", error: "LOGTO_ENDPOINT 为空" };
    const ok = response.status === 200 && typeof response.json?.issuer === "string";
    add(
      "服务",
      "Logto",
      ok ? "pass" : "fail",
      ok
        ? `OIDC 可达（${endpoint}）`
        : `OIDC 不可达（HTTP ${response.status}${response.error ? `，${response.error}` : ""}）；登录会被挡。${manual("3.1", "Logto 与 owner sub")}`,
    );
  }

  const now = new Date();
  const loopPid = readPid(path.join(ROOT, "data", "ops", "loop.pid"));
  const loopAlive = pidAlive(loopPid);
  const status = readJson(STATUS_FILE);
  const tick = parseStatusStamp(status?.lastTickAt) ?? parseStatusStamp(status?.updated_at);
  const tickAgeMs = tick ? now.getTime() - tick.getTime() : Infinity;
  const fresh = tickAgeMs <= 30 * 60 * 1000;
  if (!loopAlive && !loopPid) {
    add(
      "服务",
      "运营循环",
      "warn",
      `没有 data/ops/loop.pid；自动运营未启动。${manual("4.9", "运营循环 / 看门狗没在跑")}`,
    );
  } else if (!loopAlive) {
    add(
      "服务",
      "运营循环",
      "warn",
      `PID ${loopPid} 不在运行；现有页面仍可手用。${manual("4.9", "运营循环 / 看门狗没在跑")}`,
    );
  } else if (!tick) {
    add(
      "服务",
      "运营循环",
      "warn",
      `PID ${loopPid} 在运行，但 status.json 没有心跳时间。${manual("4.9", "看日志 data/ops/loop.err.log")}`,
    );
  } else if (!fresh) {
    add(
      "服务",
      "运营循环",
      "warn",
      `PID ${loopPid} 在，但心跳在 ${monthsAgo(tick, now)}（超过 30 分钟）。${manual("4.9", "运营循环 / 看门狗没在跑")}`,
    );
  } else {
    add(
      "服务",
      "运营循环",
      "pass",
      `PID ${loopPid} · 心跳 ${monthsAgo(tick, now)}`,
    );
  }

  const watchdogPid = readPid(path.join(ROOT, "data", "ops", "watchdog.pid"));
  const watchdogAlive = pidAlive(watchdogPid);
  const watchdogState = readJson(path.join(ROOT, "data", "ops", "watchdog-alerts.json"));
  const watchdogChecked =
    typeof watchdogState?.updatedAt === "string"
      ? new Date(watchdogState.updatedAt)
      : null;
  const watchdogFresh =
    watchdogChecked && !Number.isNaN(watchdogChecked.getTime())
      ? now.getTime() - watchdogChecked.getTime() <= 30 * 60 * 1000
      : false;
  if (!watchdogAlive && !watchdogPid) {
    add(
      "服务",
      "看门狗",
      "warn",
      `没有 data/ops/watchdog.pid；循环停掉时没人提醒。${manual("4.9", "运营循环 / 看门狗没在跑")}`,
    );
  } else if (!watchdogAlive) {
    add(
      "服务",
      "看门狗",
      "warn",
      `PID ${watchdogPid} 不在运行。${manual("4.9", "运营循环 / 看门狗没在跑")}`,
    );
  } else {
    add(
      "服务",
      "看门狗",
      watchdogFresh && watchdogChecked ? "pass" : "warn",
      watchdogFresh && watchdogChecked
        ? `PID ${watchdogPid} · 上次检查 ${monthsAgo(watchdogChecked, now)}`
        : `PID ${watchdogPid} 在，但状态超过 30 分钟未更新。${manual("4.9", "看门狗检查")}`,
    );
  }

  checkAutostartMechanism(now);
}

/* ───────────────────────── 4b. 自启动机制 ───────────────────────── */

interface AutostartTaskInfo {
  state: string;
  enabled: boolean;
  lastRun: string;
  lastResult: number;
  action: string;
}

function readAutostartTask(): AutostartTaskInfo | null {
  if (process.platform !== "win32") return null;
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    `$t=Get-ScheduledTask -TaskName '${AUTOSTART_TASK_NAME}'`,
    "if(-not $t){'null';exit 0}",
    `$i=Get-ScheduledTaskInfo -TaskName '${AUTOSTART_TASK_NAME}'`,
    "$o=[pscustomobject]@{state=[string]$t.State;enabled=[bool]$t.Settings.Enabled;lastRun=$(if($i.LastRunTime){$i.LastRunTime.ToString('o')}else{''});lastResult=[int]$i.LastTaskResult;action=(($t.Actions|ForEach-Object{$_.Execute+' '+$_.Arguments}) -join '; ')}",
    "$o|ConvertTo-Json -Compress",
  ].join("; ");
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", timeout: 15_000, windowsHide: true },
  );
  if (result.error || result.status !== 0) return null;
  const text = (result.stdout ?? "").trim();
  if (!text || text === "null") return null;
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    return {
      state: typeof raw.state === "string" ? raw.state : "Unknown",
      enabled: raw.enabled === true,
      lastRun: typeof raw.lastRun === "string" ? raw.lastRun : "",
      lastResult: Number(raw.lastResult ?? 0),
      action: typeof raw.action === "string" ? raw.action : "",
    };
  } catch {
    return null;
  }
}

function readAutostartLog(): { mtime: Date | null; lastLine: string } {
  if (!existsSync(AUTOSTART_LOG)) return { mtime: null, lastLine: "" };
  try {
    const mtime = statSync(AUTOSTART_LOG).mtime;
    const lines = readFileSync(AUTOSTART_LOG, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.trim());
    return {
      mtime,
      lastLine: lines.length > 0 ? lines[lines.length - 1].trim() : "",
    };
  } catch {
    return { mtime: null, lastLine: "" };
  }
}

/**
 * 开机自恢复是否健康：优先看任务计划程序，其次看 Startup 兜底。
 * 任务计划需要管理员一次；没有时非管理员机器用隐藏 .vbs 兜底。
 */
function checkAutostartMechanism(now: Date): void {
  const startupDir = process.env.APPDATA
    ? path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup")
    : "";
  const fallbackVbs = startupDir ? path.join(startupDir, "PAKP Ops Autostart.vbs") : "";
  const legacyCmd = startupDir ? path.join(startupDir, "pakp-autostart.cmd") : "";
  const log = readAutostartLog();
  const logAge = log.mtime ? monthsAgo(log.mtime, now) : null;
  const logHint = logAge ? ` · 日志 ${logAge}` : " · 还没有 autostart.log";
  const failureHint = log.lastLine.includes("RESULT=FAIL")
    ? ` · 最近失败：${log.lastLine.slice(0, 90)}`
    : "";
  const bootMs = Date.now() - os.uptime() * 1000;
  const bootGrace = Date.now() - bootMs < 10 * 60 * 1000;
  const ranSinceBoot =
    log.mtime !== null && log.mtime.getTime() >= bootMs - 5 * 60 * 1000;
  const bootHint =
    log.mtime !== null && !ranSinceBoot && !bootGrace
      ? " · 本次开机后没有运行记录"
      : "";

  if (process.platform !== "win32") {
    add("服务", "自启动机制", "skip", "非 Windows 平台，不检查任务计划程序");
    return;
  }

  const task = readAutostartTask();
  if (task && !task.enabled) {
    add(
      "服务",
      "自启动机制",
      "warn",
      `任务计划「${AUTOSTART_TASK_NAME}」存在但被禁用${logHint}${failureHint}。${manual("2.4", "开机自启")}`,
    );
    return;
  }
  if (task) {
    const actionOk = task.action.toLowerCase().includes("ops-autostart.ps1");
    const resultOk = [0, 267009, 267011].includes(task.lastResult);
    const lastRunDate = task.lastRun ? new Date(task.lastRun) : null;
    const validLastRun =
      lastRunDate && !Number.isNaN(lastRunDate.getTime()) && lastRunDate.getFullYear() >= 2000
        ? lastRunDate
        : null;
    const lastRunText = validLastRun ? monthsAgo(validLastRun, now) : "尚未运行";
    const healthyNow = ranSinceBoot || bootGrace;
    const status: Status = actionOk && resultOk && healthyNow ? "pass" : "warn";
    add(
      "服务",
      "自启动机制",
      status,
      actionOk
        ? `任务计划已注册 · 上次运行 ${lastRunText} · 结果 ${task.lastResult}${logHint}${bootHint}${failureHint}`
        : `任务计划动作不是 ops-autostart.ps1（${task.action.slice(0, 80)}）。${manual("2.4", "开机自启")}`,
    );
    return;
  }
  if (fallbackVbs && existsSync(fallbackVbs)) {
    add(
      "服务",
      "自启动机制",
      "warn",
      `任务计划未注册（需管理员一次）；Startup 兜底已安装${logHint}${bootHint}${failureHint}。${manual("2.4", "开机自启")}`,
    );
    return;
  }
  if (legacyCmd && existsSync(legacyCmd)) {
    add(
      "服务",
      "自启动机制",
      "warn",
      `只有旧的 Startup cmd，没有健康检查与重试。建议安装 ops-autostart。${manual("2.4", "开机自启")}`,
    );
    return;
  }
  add(
    "服务",
    "自启动机制",
    "fail",
    `没有任务计划，也没有 Startup 自启；重启后自动运营不会恢复。${manual("2.4", "开机自启")}`,
  );
}

/* ───────────────────────── 5. 功能 ───────────────────────── */

function readXianyuToken(): { token: string; source: string; expiresAt: string | null } {
  const file = path.join(ROOT, "data", "xianyu-auth.json");
  const state = readJson(file);
  if (state && typeof state.accessToken === "string" && state.accessToken) {
    return {
      token: state.accessToken,
      source: "data/xianyu-auth.json",
      expiresAt: typeof state.expiresAt === "string" ? state.expiresAt : null,
    };
  }
  const envToken = envValue("XIANYU_BRIDGE_TOKEN");
  if (envToken) return { token: envToken, source: "XIANYU_BRIDGE_TOKEN", expiresAt: null };
  return { token: "", source: "无", expiresAt: null };
}

async function checkFunctions(): Promise<void> {
  const base = (envValue("XIANYU_BRIDGE_BASE_URL") || "").replace(/\/$/, "");
  if (!base) {
    add(
      "功能",
      "闲鱼 /api/v1/items",
      "fail",
      `未配置 XIANYU_BRIDGE_BASE_URL，读不到真实商品数。${manual("3.2", "闲鱼工具登录态")}`,
    );
  } else {
    const token = readXianyuToken();
    if (!token.token) {
      add(
        "功能",
        "闲鱼 /api/v1/items",
        "fail",
        `没有登录态（data/xianyu-auth.json 与 XIANYU_BRIDGE_TOKEN 都为空）。${manual("3.2", "恢复闲鱼登录态")}`,
      );
    } else if (token.expiresAt && new Date(token.expiresAt).getTime() < Date.now()) {
      add(
        "功能",
        "闲鱼 /api/v1/items",
        "fail",
        `token 已过期（${token.expiresAt}）。${manual("3.2", "恢复闲鱼登录态")}`,
      );
    } else {
      const response = await httpGet(
        `${base}/api/v1/items?page=1&page_size=100`,
        { Authorization: `Bearer ${token.token}` },
        6_000,
      );
      const code = Number(response.json?.code);
      const items = Array.isArray(response.json?.items) ? response.json.items : null;
      if (response.status === 0) {
        add(
          "功能",
          "闲鱼 /api/v1/items",
          "fail",
          `本机工具不可达：${response.error ?? "未知错误"}。${manual("3.2", "先启动 9000")}`,
        );
      } else if (response.status === 401 || code === 401) {
        add(
          "功能",
          "闲鱼 /api/v1/items",
          "fail",
          `token 未被接受（HTTP ${response.status}${code ? `，code ${code}` : ""}）。${manual("3.2", "恢复闲鱼登录态")}`,
        );
      } else if (!items) {
        add(
          "功能",
          "闲鱼 /api/v1/items",
          "fail",
          `返回形状不认识（HTTP ${response.status}）。${manual("3.2", "检查本机工具版本")}`,
        );
      } else if (items.length === 0) {
        add(
          "功能",
          "闲鱼 /api/v1/items",
          "warn",
          `登录态有效，但真实读到 0 条在售商品（可能全部下架）。${manual("3.2", "闲鱼工具登录态")}`,
        );
      } else {
        add(
          "功能",
          "闲鱼 /api/v1/items",
          "pass",
          `真实读到 ${items.length} 条在售商品（来源 ${token.source}）`,
        );
      }
    }
  }

  const db = openReadonlyDb();
  if (!db) {
    add(
      "功能",
      "DeepSeek 费用汇总",
      "warn",
      `数据库打不开，无法判断新鲜度。${manual("4.2", "迁移落后于 dev server")}`,
    );
    return;
  }
  try {
    const latest = db
      .prepare(
        "select captured_at as capturedAt, balance_fen as balanceFen, status as status from cost_snapshots order by captured_at desc limit 1",
      )
      .get() as
      | { capturedAt?: string; balanceFen?: number; status?: string }
      | undefined;
    if (!latest?.capturedAt) {
      add(
        "功能",
        "DeepSeek 费用汇总",
        "warn",
        `还没有费用快照；等运营循环跑一轮或到「交付与经营」手动采集。${manual("3.4", "DeepSeek 平台登录态")}`,
      );
    } else {
      const captured = new Date(latest.capturedAt);
      const ageMs = Date.now() - captured.getTime();
      const ageHours = ageMs / 3_600_000;
      const balance = Number(latest.balanceFen ?? 0) / 100;
      const statusOk = latest.status === "ok";
      let status: Status = "pass";
      let note = "";
      if (!statusOk) {
        status = "warn";
        note = `最近一次状态 ${latest.status ?? "未知"}；`;
      } else if (ageHours > 24) {
        status = "warn";
        note = `已超过 24 小时未更新；`;
      } else if (ageHours > 6) {
        status = "warn";
        note = `偏旧（运营循环默认 10 分钟一更）；`;
      }
      add(
        "功能",
        "DeepSeek 费用汇总",
        status,
        `${note}余额 ¥${balance.toFixed(2)} · ${monthsAgo(captured, new Date())}（/api/admin/costs/summary 同源表）`,
      );
      if (status !== "pass") {
        CHECKS[CHECKS.length - 1].detail += ` ${manual("3.4", "DeepSeek 平台登录态")}`;
      }
    }
  } catch (error) {
    add(
      "功能",
      "DeepSeek 费用汇总",
      "warn",
      `读取费用表失败：${errText(error)}。${manual("4.2", "迁移落后于 dev server")}`,
    );
  } finally {
    db.close();
  }
}

/* ───────────────────────── 输出 ───────────────────────── */

const LABEL: Record<Status, string> = {
  pass: "通过",
  warn: "警告",
  fail: "失败",
  skip: "跳过",
};

const COLOR: Record<Status, string> = {
  pass: "\u001b[32m",
  warn: "\u001b[33m",
  fail: "\u001b[31m",
  skip: "\u001b[90m",
};

const USE_COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

function color(status: Status, text: string): string {
  return USE_COLOR ? `${COLOR[status]}${text}\u001b[0m` : text;
}

function charWidth(char: string): number {
  const cp = char.codePointAt(0) ?? 0;
  const wide =
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff);
  return wide ? 2 : 1;
}

function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += charWidth(char);
  return width;
}

function padDisplay(text: string, width: number): string {
  const pad = Math.max(0, width - displayWidth(text));
  return text + " ".repeat(pad);
}

function wrapDisplay(text: string, width: number): string[] {
  if (displayWidth(text) <= width) return [text];
  const lines: string[] = [];
  let current = "";
  let currentWidth = 0;
  for (const char of text) {
    const w = charWidth(char);
    if (currentWidth + w > width && current) {
      lines.push(current);
      current = "";
      currentWidth = 0;
    }
    current += char;
    currentWidth += w;
  }
  if (current) lines.push(current);
  return lines;
}

function render(): void {
  const widths = [8, 22, 6, 74];
  const border = (left: string, mid: string, right: string): string =>
    left + widths.map((w) => "─".repeat(w + 2)).join(mid) + right;

  console.log("");
  console.log(`项目体检 · npm run doctor · ${new Date().toLocaleString("zh-CN", { hour12: false })}`);
  console.log(`仓库：${ROOT}`);
  console.log("");
  console.log(border("┌", "┬", "┐"));
  console.log(
    `│ ${padDisplay("类别", widths[0])} │ ${padDisplay("检查项", widths[1])} │ ${padDisplay("结果", widths[2])} │ ${padDisplay("说明与修复建议", widths[3])} │`,
  );
  console.log(border("├", "┼", "┤"));
  for (const check of CHECKS) {
    const detailLines = wrapDisplay(check.detail, widths[3]);
    const label = color(check.status, padDisplay(LABEL[check.status], widths[2]));
    console.log(
      `│ ${padDisplay(check.category, widths[0])} │ ${padDisplay(check.name, widths[1])} │ ${label} │ ${padDisplay(detailLines[0], widths[3])} │`,
    );
    for (const line of detailLines.slice(1)) {
      console.log(
        `│ ${padDisplay("", widths[0])} │ ${padDisplay("", widths[1])} │ ${padDisplay("", widths[2])} │ ${padDisplay(line, widths[3])} │`,
      );
    }
  }
  console.log(border("└", "┴", "┘"));

  const count = (status: Status) => CHECKS.filter((check) => check.status === status).length;
  const fail = count("fail");
  const warn = count("warn");
  const pass = count("pass");
  const skip = count("skip");
  console.log("");
  console.log(
    `汇总：通过 ${pass} · 警告 ${warn} · 失败 ${fail} · 跳过 ${skip}` +
      (fail > 0 ? ` · 退出码 1（先修失败项）` : ` · 退出码 0`),
  );
  if (warn > 0) {
    console.log(`警告项不阻塞启动，但会在对应功能里降级；逐条看「说明与修复建议」。`);
  }
  console.log(`手册：${MANUAL}`);
  console.log("");

  process.exitCode = fail > 0 ? 1 : 0;
}

/* ───────────────────────── 主流程 ───────────────────────── */

for (const [category, run] of [
  ["环境", checkEnvironment],
  ["配置", checkConfig],
  ["数据", checkData],
  ["服务", checkServices],
  ["功能", checkFunctions],
] as const) {
  try {
    await run();
  } catch (error) {
    add(category, "体检自身", "fail", `检查「${category}」时出错：${errText(error)}`);
  }
}

render();
