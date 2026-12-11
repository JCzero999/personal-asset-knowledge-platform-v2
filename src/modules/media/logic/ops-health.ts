/**
 * 保活检查、告警状态机与通知适配器（`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 4 项）。
 *
 * 只做只读探测与本机落盘：
 * - 心跳：`data/ops/status.json` 的 `lastTickAt`（没有时退回 `updated_at`）是否超过阈值；
 * - 桥接：`GET {bridgeBase}/health`，Bearer token 只从调用方传入，不落盘、不打印；
 * - 登录态：只认桥接明确返回的平台登录标志。桥接没起来时记 `unknown`，不当成「没登录」；
 * - 应用：`GET {appUrl}`（默认 `127.0.0.1:3000/api/health`），有 HTTP 响应就算进程在。
 *
 * 状态机：连续 `ALERT_FAILURE_THRESHOLD` 次失败才发一次 down，已发过不重复；
 * 恢复后发一次 recovered 并清零；`unknown` 不改变状态。状态持久化到 `alertsFile`，
 * 通知事件由 `OpsNotifier` 处理，默认只追加 `alerts.jsonl`。
 */
import { spawn } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** 心跳超过这个时长视为不新鲜。运营循环 10 分钟一轮，留两次余量。 */
export const HEARTBEAT_STALE_MS = 25 * 60 * 1000;
/** 连续失败达到这个次数才告警，避免网络抖动或一轮超时。 */
export const ALERT_FAILURE_THRESHOLD = 2;
export const DEFAULT_APP_PROBE_URL = "http://127.0.0.1:3000/api/health";
const BRIDGE_TIMEOUT_MS = 3000;
const APP_TIMEOUT_MS = 1500;
const WEBHOOK_TIMEOUT_MS = 5000;

export type OpsCheckId = "heartbeat" | "bridge" | "login" | "app";
export type OpsCheckState = "ok" | "fail" | "unknown";

export const OPS_CHECK_LABEL: Record<OpsCheckId, string> = {
  heartbeat: "运营循环心跳",
  bridge: "本机发布桥接",
  login: "平台登录态",
  app: "应用 (3000)",
};

export interface OpsCheckResult {
  id: OpsCheckId;
  label: string;
  state: OpsCheckState;
  detail: string;
  nextStep: string | null;
  checkedAt: string;
  /** 结构化补充，例如桥接的 wechatApi / wechatMode；页面与 status 可用。 */
  meta?: Record<string, unknown>;
}

export interface OpsTrackedFailure {
  consecutive: number;
  firstFailureAt: string;
  lastFailureAt: string;
  alertedAt: string | null;
  detail: string;
  nextStep: string | null;
}

export interface OpsAlertState {
  version: 1;
  updatedAt: string;
  checks: Partial<Record<OpsCheckId, OpsTrackedFailure>>;
}

export interface OpsAlertEvent {
  id: string;
  at: string;
  kind: "down" | "recovered";
  check: OpsCheckId;
  title: string;
  message: string;
  nextStep: string | null;
}

export interface OpsFaultView extends OpsTrackedFailure {
  check: OpsCheckId;
  label: string;
}

export interface OpsHealthRunResult {
  checkedAt: string;
  checks: OpsCheckResult[];
  activeFaults: OpsFaultView[];
  newAlerts: OpsAlertEvent[];
  recovered: OpsAlertEvent[];
  notifierErrors: string[];
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function sanitizeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\s+/g, " ").trim().slice(0, 160);
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * 解析运营循环写的时间。历史字段来自 `toISOString()` 但截掉了 `Z`，
 * 看起来像本地时间，实际是 UTC；没有时区标记时按 UTC 解析。
 */
export function parseOpsTimestamp(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)
    ? raw
    : `${raw.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 页面显示用：转成本机本地时间 `YYYY-MM-DD HH:mm`。 */
export function formatLocalStamp(value: unknown): string | null {
  const date = value instanceof Date ? value : parseOpsTimestamp(value);
  if (!date) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** 心跳时间是否超过阈值；没有心跳当作不新鲜。 */
export function isHeartbeatStale(
  lastTickAt: unknown,
  now: Date = new Date(),
  staleMs: number = HEARTBEAT_STALE_MS,
): boolean {
  const at = parseOpsTimestamp(lastTickAt);
  if (!at) return true;
  return now.getTime() - at.getTime() > staleMs;
}

function makeCheck(
  id: OpsCheckId,
  state: OpsCheckState,
  detail: string,
  nextStep: string | null,
  now: Date,
): OpsCheckResult {
  return {
    id,
    label: OPS_CHECK_LABEL[id],
    state,
    detail,
    nextStep,
    checkedAt: now.toISOString(),
  };
}

/** 从 status.json 原文判定心跳；文件缺失、坏 JSON、没有时间字段都算失败。 */
export function evaluateHeartbeat(
  statusRaw: string | null,
  now: Date = new Date(),
  staleMs: number = HEARTBEAT_STALE_MS,
): OpsCheckResult {
  if (statusRaw === null) {
    return makeCheck(
      "heartbeat",
      "fail",
      "读不到 data/ops/status.json",
      "确认运营循环进程在跑；运行 autostart 或 node node_modules/tsx/dist/cli.mjs scripts/ops-loop.mts",
      now,
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(statusRaw);
  } catch {
    return makeCheck(
      "heartbeat",
      "fail",
      "status.json 不是合法 JSON",
      "检查 data/ops/status.json 是否被写坏；重跑运营循环会覆盖它",
      now,
    );
  }

  const root = record(body);
  const at = parseOpsTimestamp(root.lastTickAt ?? root.updated_at);
  if (!at) {
    return makeCheck(
      "heartbeat",
      "fail",
      "status.json 里没有 lastTickAt / updated_at",
      "确认运营循环版本正确，并重跑一轮",
      now,
    );
  }

  const ageMs = now.getTime() - at.getTime();
  const ageMinutes = Math.max(0, Math.round(ageMs / 60_000));
  const atLocal = formatLocalStamp(at) ?? at.toISOString();
  if (ageMs > staleMs) {
    return makeCheck(
      "heartbeat",
      "fail",
      `最后一轮是 ${atLocal}，已经 ${ageMinutes} 分钟没更新（阈值 ${Math.round(staleMs / 60_000)} 分钟）`,
      "检查 data/ops/loop.pid 对应进程和 data/ops/loop.log；重跑 autostart 或运营循环",
      now,
    );
  }

  return makeCheck(
    "heartbeat",
    "ok",
    `最后一轮 ${atLocal}，${ageMinutes} 分钟前`,
    null,
    now,
  );
}

export interface BridgeProbe {
  check: OpsCheckResult;
  body: Record<string, unknown> | null;
}

/** 探一次桥接 `/health`。token 只进请求头，不写日志、不进错误文本。 */
export async function probeBridge(input: {
  bridgeBase: string;
  bridgeToken: string;
  now?: Date;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<BridgeProbe> {
  const now = input.now ?? new Date();
  const base = input.bridgeBase.replace(/\/$/, "");
  if (!base) {
    const check = makeCheck(
      "bridge",
      "fail",
      "没有配置桥接地址",
      "在 .env.local 配 MEDIA_BRIDGE_BASE_URL，或使用默认 127.0.0.1:9400",
      now,
    );
    return { check, body: null };
  }
  if (!input.bridgeToken) {
    const check = makeCheck(
      "bridge",
      "fail",
      "没有配置 MEDIA_BRIDGE_TOKEN",
      "在 .env.local 配一个随机 token，再运行 npm run media:bridge；不要把 token 写进仓库",
      now,
    );
    return { check, body: null };
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${base}/health`, {
      headers: { Authorization: `Bearer ${input.bridgeToken}` },
      signal: AbortSignal.timeout(input.timeoutMs ?? BRIDGE_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      return {
        check: makeCheck(
          "bridge",
          "fail",
          `桥接鉴权失败（HTTP ${response.status}）`,
          "核对 .env.local 的 MEDIA_BRIDGE_TOKEN 与桥接进程一致；不要把 token 写进仓库",
          now,
        ),
        body: null,
      };
    }
    if (!response.ok) {
      return {
        check: makeCheck(
          "bridge",
          "fail",
          `桥接返回 HTTP ${response.status}`,
          "查看 data/ops/bridge.err.log 后重跑 npm run media:bridge",
          now,
        ),
        body: null,
      };
    }

    let body: Record<string, unknown> = {};
    try {
      body = record(await response.json());
    } catch {
      return {
        check: makeCheck(
          "bridge",
          "fail",
          "桥接 /health 返回的不是 JSON",
          "确认端口 9400 上跑的是 scripts/media-bridge.mts，不是别的服务",
          now,
        ),
        body: null,
      };
    }
    if (body.ok !== true) {
      return {
        check: makeCheck(
          "bridge",
          "fail",
          `桥接 /health 返回 ok=${String(body.ok)}`,
          "查看 data/ops/bridge.err.log；重启桥接",
          now,
        ),
        body,
      };
    }

    const wechat = body.wechatApi === true ? "官方 API" : "页面填写";
    return {
      check: {
        ...makeCheck("bridge", "ok", `桥接在线，公众号走${wechat}`, null, now),
        meta: {
          wechatApi: body.wechatApi === true,
          wechatMode: typeof body.wechatMode === "string" ? body.wechatMode : null,
        },
      },
      body,
    };
  } catch (error) {
    return {
      check: makeCheck(
        "bridge",
        "fail",
        `连不上 ${base}/health：${sanitizeError(error)}`,
        "运行 npm run media:bridge，或检查 scripts/autostart.ps1 是否拉起；端口 9400",
        now,
      ),
      body: null,
    };
  }
}

function platformLoginFlags(body: Record<string, unknown>): { label: string; value: boolean }[] {
  const flags: { label: string; value: boolean }[] = [];
  const direct: [string, string][] = [
    ["loggedIn", "本机登录态"],
    ["xiaohongshuLoggedIn", "小红书"],
    ["xhsLoggedIn", "小红书"],
    ["wechatLoggedIn", "公众号"],
    ["wechatLogin", "公众号"],
  ];
  for (const [key, label] of direct) {
    if (typeof body[key] === "boolean") flags.push({ label, value: body[key] });
  }

  const platforms = record(body.platforms ?? body.login);
  for (const [key, value] of Object.entries(platforms)) {
    const item = record(value);
    if (typeof item.loggedIn === "boolean") {
      const label =
        key === "xiaohongshu" || key === "xhs"
          ? "小红书"
          : key === "wechat_mp" || key === "wechat"
            ? "公众号"
            : key;
      flags.push({ label, value: item.loggedIn });
    }
  }
  return flags;
}

/**
 * 登录态只认桥接明确报告的平台标志。
 * 桥接不可达时是 `unknown`（服务没起来），不是「没登录」；`wechatApi=false`
 * 表示没有官方 API、走页面填写，也不是故障。
 */
export function evaluateLogin(
  body: Record<string, unknown> | null,
  bridge: OpsCheckResult,
  now: Date = new Date(),
): OpsCheckResult {
  if (bridge.state !== "ok" || body === null) {
    return makeCheck(
      "login",
      "unknown",
      "桥接不可用，无法判断登录态（不等于没登录）",
      null,
      now,
    );
  }

  const flags = platformLoginFlags(body);
  if (flags.length === 0) {
    const wechat = body.wechatApi === true ? "官方 API" : "页面填写";
    return makeCheck(
      "login",
      "unknown",
      `桥接未报告平台登录标志；公众号走${wechat}，页面模式下登录态要等发布时才能确认`,
      null,
      now,
    );
  }

  const missing = flags.filter((item) => !item.value).map((item) => item.label);
  if (missing.length > 0) {
    return makeCheck(
      "login",
      "fail",
      `未登录：${Array.from(new Set(missing)).join("、")}`,
      "运行 npm run media:login，在 ego lite 里对应平台的 media-publish-xiaohongshu / media-publish-douyin / media-publish-wechat_mp Space 扫码后重试",
      now,
    );
  }

  return makeCheck(
    "login",
    "ok",
    `已登录：${Array.from(new Set(flags.map((item) => item.label))).join("、")}`,
    null,
    now,
  );
}

/** 应用存活：有 HTTP 响应就算进程在；连接失败 / 超时才算失败。 */
export async function probeApp(input: {
  appUrl?: string;
  now?: Date;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<OpsCheckResult> {
  const now = input.now ?? new Date();
  const url = input.appUrl ?? DEFAULT_APP_PROBE_URL;
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(input.timeoutMs ?? APP_TIMEOUT_MS),
    });
    if (!response.ok) {
      return makeCheck(
        "app",
        "fail",
        `应用端口有响应但返回 HTTP ${response.status}`,
        "查看 dev.err.log / start.err.log；应用进程可能启动失败",
        now,
      );
    }
    return makeCheck("app", "ok", `应用在线（HTTP ${response.status}）`, null, now);
  } catch (error) {
    return makeCheck(
      "app",
      "fail",
      `连不上 ${url}：${sanitizeError(error)}`,
      "启动应用（npm run dev 或 npm start），或检查 autostart 是否带 -App",
      now,
    );
  }
}

export interface OpsHealthProbeOptions {
  now?: Date;
  statusFile: string;
  bridgeBase: string;
  bridgeToken: string;
  appUrl?: string;
  fetchImpl?: FetchLike;
  staleMs?: number;
}

/** 并行跑四项检查；单项失败只写结果，不向外抛。 */
export async function collectHealthChecks(
  options: OpsHealthProbeOptions,
): Promise<OpsCheckResult[]> {
  const now = options.now ?? new Date();
  const [heartbeat, bridge, app] = await Promise.all([
    Promise.resolve(
      evaluateHeartbeat(readText(options.statusFile), now, options.staleMs),
    ),
    probeBridge({
      bridgeBase: options.bridgeBase,
      bridgeToken: options.bridgeToken,
      now,
      fetchImpl: options.fetchImpl,
    }),
    probeApp({
      appUrl: options.appUrl,
      now,
      fetchImpl: options.fetchImpl,
    }),
  ]);
  return [
    heartbeat,
    bridge.check,
    evaluateLogin(bridge.body, bridge.check, now),
    app,
  ];
}

export function emptyAlertState(now: Date = new Date()): OpsAlertState {
  return { version: 1, updatedAt: now.toISOString(), checks: {} };
}

/** 坏文件按「还没有告警状态」处理，不因为告警文件写坏拖垮主 tick。 */
export function loadAlertState(file: string): OpsAlertState {
  const raw = readText(file);
  if (raw) {
    try {
      const body = record(JSON.parse(raw));
      if (body.version === 1 && body.checks && typeof body.checks === "object") {
        return {
          version: 1,
          updatedAt:
            typeof body.updatedAt === "string"
              ? body.updatedAt
              : new Date(0).toISOString(),
          checks: record(body.checks) as OpsAlertState["checks"],
        };
      }
    } catch {
      // 落到空状态。
    }
  }
  return emptyAlertState(new Date(0));
}

export function saveAlertState(file: string, state: OpsAlertState): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function activeFaults(state: OpsAlertState): OpsFaultView[] {
  return (Object.entries(state.checks) as [OpsCheckId, OpsTrackedFailure][])
    .filter(([, failure]) => failure && failure.consecutive > 0)
    .map(([check, failure]) => ({
      check,
      label: OPS_CHECK_LABEL[check] ?? check,
      ...failure,
    }));
}

export interface ApplyAlertOptions {
  threshold?: number;
  alertChecks?: OpsCheckId[];
}

/** 纯状态机：不读文件、不发通知，测试直接调它。 */
export function applyCheckResults(
  previous: OpsAlertState,
  checks: OpsCheckResult[],
  now: Date = new Date(),
  options: ApplyAlertOptions = {},
): { state: OpsAlertState; events: OpsAlertEvent[] } {
  const threshold = Math.max(1, options.threshold ?? ALERT_FAILURE_THRESHOLD);
  const allowed = options.alertChecks ? new Set(options.alertChecks) : null;
  const state: OpsAlertState = {
    version: 1,
    updatedAt: now.toISOString(),
    checks: { ...previous.checks },
  };
  const events: OpsAlertEvent[] = [];
  const at = now.toISOString();

  for (const check of checks) {
    if (allowed && !allowed.has(check.id)) continue;
    const id = check.id;
    const label = check.label;
    const tracked = state.checks[id];

    if (check.state === "ok") {
      if (tracked?.alertedAt) {
        events.push({
          id: `${id}:recovered:${at}`,
          at,
          kind: "recovered",
          check: id,
          title: `${label}已恢复`,
          message: `「${label}」已恢复正常。上次故障：${tracked.detail}`,
          nextStep: null,
        });
      }
      delete state.checks[id];
      continue;
    }

    if (check.state === "unknown") {
      // 无法判断时不累计、不发恢复，保留上一次已知状态。
      continue;
    }

    const consecutive = (tracked?.consecutive ?? 0) + 1;
    const firstFailureAt = tracked?.firstFailureAt ?? at;
    const next: OpsTrackedFailure = {
      consecutive,
      firstFailureAt,
      lastFailureAt: at,
      alertedAt: tracked?.alertedAt ?? null,
      detail: check.detail,
      nextStep: check.nextStep,
    };

    if (!next.alertedAt && consecutive >= threshold) {
      next.alertedAt = at;
      events.push({
        id: `${id}:down:${firstFailureAt}`,
        at,
        kind: "down",
        check: id,
        title: `${label}异常`,
        message: `「${label}」连续 ${consecutive} 次检查失败：${check.detail}`,
        nextStep: check.nextStep,
      });
    }
    state.checks[id] = next;
  }

  return { state, events };
}

// ---------------------------------------------------------------------------
// 通知适配器
// ---------------------------------------------------------------------------

export interface OpsNotifier {
  name: string;
  send(event: OpsAlertEvent): Promise<void> | void;
}

/** 默认通知：只追加本机 alerts.jsonl，页面读取它显示最近告警。 */
export class FileOpsNotifier implements OpsNotifier {
  name = "file";

  constructor(private readonly file: string) {}

  send(event: OpsAlertEvent): void {
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, `${JSON.stringify(event)}\n`, "utf8");
  }
}

/** 外部 webhook 只在显式配置 OPS_ALERT_WEBHOOK_URL 时启用；仓库没有默认 URL。 */
export class WebhookOpsNotifier implements OpsNotifier {
  name = "webhook";

  constructor(
    private readonly url: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async send(event: OpsAlertEvent): Promise<void> {
    const response = await this.fetchImpl(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`webhook HTTP ${response.status}`);
  }
}

/**
 * 只接受 http(s) 地址；配置写错就当作没配，不打印原值。
 */
export function webhookUrlFromEnv(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env.OPS_ALERT_WEBHOOK_URL?.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) return null;
  return raw;
}

// ---------------------------------------------------------------------------
// 本机弹窗（主人选定的通知渠道）
// ---------------------------------------------------------------------------

export interface ToastChild {
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  unref?: () => void;
}

export type ToastSpawn = (
  command: string,
  args: readonly string[],
  options: {
    detached: boolean;
    stdio: "ignore";
    windowsHide: boolean;
    env: NodeJS.ProcessEnv;
  },
) => ToastChild;

/**
 * 一次 PowerShell 调用完成 WinRT toast；WinRT 不可用时退回托盘气泡。
 * 标题和正文经环境变量传入，不拼进命令行，避免引号与中文转义问题。
 */
const TOAST_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
  $xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text></text><text></text></binding></visual></toast>')
  $nodes = $xml.GetElementsByTagName('text')
  $nodes.Item(0).AppendChild($xml.CreateTextNode($env:PAKP_TOAST_TITLE)) | Out-Null
  $nodes.Item(1).AppendChild($xml.CreateTextNode($env:PAKP_TOAST_BODY)) | Out-Null
  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($toast)
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $icon = New-Object System.Windows.Forms.NotifyIcon
  $icon.Icon = [System.Drawing.SystemIcons]::Information
  $icon.BalloonTipTitle = $env:PAKP_TOAST_TITLE
  $icon.BalloonTipText = $env:PAKP_TOAST_BODY
  $icon.Visible = $true
  $icon.ShowBalloonTip(6000)
  Start-Sleep -Seconds 7
  $icon.Dispose()
}
`.trim();

const TOAST_ARGS = [
  "-NoProfile",
  "-NonInteractive",
  "-WindowStyle",
  "Hidden",
  "-EncodedCommand",
  Buffer.from(TOAST_SCRIPT, "utf16le").toString("base64"),
] as const;

function toastLine(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

/** `OPS_TOAST_DISABLED=1` 关闭本机弹窗；其它平台没有 PowerShell toast，默认不启用。 */
export function toastEnabledFromEnv(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== "win32") return false;
  const raw = env.OPS_TOAST_DISABLED?.trim().toLowerCase();
  return !(raw === "1" || raw === "true" || raw === "yes" || raw === "on");
}

export interface LocalToastNotifierOptions {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  disabled?: boolean;
  spawnImpl?: ToastSpawn;
}

/**
 * Windows 本机弹窗通知器（`OpsNotifier`）。
 *
 * 默认启用；`OPS_TOAST_DISABLED=1` 时整个通知器变为 no-op。弹窗进程独立、
 * detached、stdio ignored，spawn 同步抛错与子进程 `error` 事件都被吞掉，
 * 不影响运营循环；这里不打印事件正文，避免把通知内容落进日志。
 */
export class LocalToastNotifier implements OpsNotifier {
  readonly name = "toast";
  readonly enabled: boolean;
  private readonly spawnImpl: ToastSpawn;

  constructor(options: LocalToastNotifierOptions = {}) {
    const platform = options.platform ?? process.platform;
    const env = options.env ?? process.env;
    this.enabled = !options.disabled && toastEnabledFromEnv(env, platform);
    this.spawnImpl = options.spawnImpl ?? (spawn as unknown as ToastSpawn);
  }

  show(title: string, body: string): void {
    if (!this.enabled) return;
    try {
      const child = this.spawnImpl("powershell.exe", TOAST_ARGS, {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: {
          ...process.env,
          PAKP_TOAST_TITLE: toastLine(title, 80),
          PAKP_TOAST_BODY: toastLine(body, 240),
        },
      });
      child.on?.("error", () => {
        // 子进程启动失败（例如 PowerShell 被策略禁用）只丢这一条提醒。
      });
      child.unref?.();
    } catch {
      // spawn 本身抛错（找不到 powershell.exe 等）也不影响主流程。
    }
  }

  send(event: OpsAlertEvent): void {
    this.show(event.title, event.message);
  }
}

export interface OpsNotifierEnvOptions {
  historyFile: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  platform?: NodeJS.Platform;
  /** 测试或脚本可注入同一个 toast 实例；不传按开关新建。 */
  toast?: OpsNotifier;
}

/**
 * 默认通知链：本机文件 + 本机弹窗（Windows）；webhook 只在显式配置时追加。
 * 弹窗关闭变量只影响弹窗，不影响文件与 webhook。
 */
export function createOpsNotifiersFromEnv(
  options: OpsNotifierEnvOptions,
): OpsNotifier[] {
  const env = options.env ?? process.env;
  const notifiers: OpsNotifier[] = [new FileOpsNotifier(options.historyFile)];
  if (toastEnabledFromEnv(env, options.platform)) {
    notifiers.push(
      options.toast ?? new LocalToastNotifier({ platform: options.platform, env }),
    );
  }
  const webhook = webhookUrlFromEnv(env);
  if (webhook) {
    notifiers.push(new WebhookOpsNotifier(webhook, options.fetchImpl));
  }
  return notifiers;
}

/** 逐个通知；一个渠道失败只记错误，不影响其它渠道，也不把 URL 写进错误。 */
export async function notifyAll(
  notifiers: OpsNotifier[],
  event: OpsAlertEvent,
): Promise<string[]> {
  const errors: string[] = [];
  for (const notifier of notifiers) {
    try {
      await notifier.send(event);
    } catch (error) {
      errors.push(`${notifier.name}: ${sanitizeError(error)}`);
    }
  }
  return errors;
}

export interface OpsHealthRunOptions extends OpsHealthProbeOptions {
  alertsFile: string;
  historyFile: string;
  notifiers?: OpsNotifier[];
  alertChecks?: OpsCheckId[];
  threshold?: number;
}

/** 检查 → 状态机 → 落盘 → 通知。通知失败只记在返回值里。 */
export async function runOpsHealthCheck(
  options: OpsHealthRunOptions,
): Promise<OpsHealthRunResult> {
  const now = options.now ?? new Date();
  const checks = await collectHealthChecks({ ...options, now });
  const previous = loadAlertState(options.alertsFile);
  const { state, events } = applyCheckResults(previous, checks, now, {
    threshold: options.threshold,
    alertChecks: options.alertChecks,
  });
  saveAlertState(options.alertsFile, state);

  const notifiers =
    options.notifiers ?? [new FileOpsNotifier(options.historyFile)];
  const notifierErrors: string[] = [];
  for (const event of events) {
    notifierErrors.push(...(await notifyAll(notifiers, event)));
  }

  return {
    checkedAt: now.toISOString(),
    checks,
    activeFaults: activeFaults(state),
    newAlerts: events.filter((event) => event.kind === "down"),
    recovered: events.filter((event) => event.kind === "recovered"),
    notifierErrors,
  };
}

export type SafeOpsHealthResult =
  | { ok: true; result: OpsHealthRunResult }
  | { ok: false; error: string };

/** 给运营循环用的兜底：保活自身坏了也不能影响主 tick。 */
export async function safeRunOpsHealthCheck(
  options: OpsHealthRunOptions,
): Promise<SafeOpsHealthResult> {
  try {
    return { ok: true, result: await runOpsHealthCheck(options) };
  } catch (error) {
    return { ok: false, error: sanitizeError(error) };
  }
}

function readPid(file: string): number | null {
  const raw = readText(file)?.trim();
  if (!raw) return null;
  const pid = Number(raw);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface HeartbeatWatchdogOptions {
  now?: Date;
  statusFile: string;
  alertsFile: string;
  historyFile: string;
  pidFile?: string;
  notifiers?: OpsNotifier[];
  threshold?: number;
  staleMs?: number;
  /**
   * 平台自动化总暂停（ADR-124）。暂停期间不因心跳偏旧发告警：
   * 主人可能主动停掉循环，此时的「没心跳」不是故障。
   */
  paused?: boolean;
}

/**
 * 独立看门狗只检查心跳。运营循环自己死了无法提醒自己，所以由
 * `scripts/ops-watchdog.mts` 使用单独的告警状态文件，避免和主循环重复。
 */
export async function runHeartbeatWatchdog(
  options: HeartbeatWatchdogOptions,
): Promise<OpsHealthRunResult> {
  const now = options.now ?? new Date();
  let check = options.paused
    ? makeCheck(
        "heartbeat",
        "ok",
        "平台自动化已暂停，跳过心跳告警",
        null,
        now,
      )
    : evaluateHeartbeat(
        readText(options.statusFile),
        now,
        options.staleMs,
      );

  if (!options.paused && check.state === "fail" && options.pidFile) {
    const pid = readPid(options.pidFile);
    const detail = !pid
      ? "loop.pid 缺失或读不到"
      : pidAlive(pid)
        ? `loop.pid 记录的进程 ${pid} 还在，但心跳没有更新`
        : `loop.pid 记录的进程 ${pid} 已不在`;
    check = { ...check, detail: `${check.detail}；${detail}` };
  }

  const previous = loadAlertState(options.alertsFile);
  const { state, events } = applyCheckResults(previous, [check], now, {
    threshold: options.threshold,
    alertChecks: ["heartbeat"],
  });
  saveAlertState(options.alertsFile, state);

  const notifiers =
    options.notifiers ?? [new FileOpsNotifier(options.historyFile)];
  const notifierErrors: string[] = [];
  for (const event of events) {
    notifierErrors.push(...(await notifyAll(notifiers, event)));
  }

  return {
    checkedAt: now.toISOString(),
    checks: [check],
    activeFaults: activeFaults(state),
    newAlerts: events.filter((event) => event.kind === "down"),
    recovered: events.filter((event) => event.kind === "recovered"),
    notifierErrors,
  };
}

export async function safeRunHeartbeatWatchdog(
  options: HeartbeatWatchdogOptions,
): Promise<SafeOpsHealthResult> {
  try {
    return { ok: true, result: await runHeartbeatWatchdog(options) };
  } catch (error) {
    return { ok: false, error: sanitizeError(error) };
  }
}
