/**
 * 自媒体发布桥接（ADR-068 / ADR-074）。
 *
 * 跑在本机 127.0.0.1，只接受带 token 的工单：
 * - 小红书：调用 ego lite（ego-browser）在独立 Space 里像人一样填写，必要时点发布；
 * - 抖音图文：同一个 Space 里打开创作中心，上传图片、填标题正文话题后点发布；
 * - 公众号：有 appid/secret 时走官方草稿 + 发布接口，没有就退回 ego lite 填写；
 * - 视频号：视频后置，先返回未接入；
 * - 只读评论：用同一个 Space 打开使用者自己已发布的小红书作品，读取可见评论文字。
 *   不回复、不点赞、不关注、不发私信，只滚动和读取。
 * - 只读作品数据（ADR-084 / ADR-094）：小红书读自己已发布笔记公开页的点赞 /
 *   收藏 / 评论数；抖音读创作中心「内容管理」列表的播放 / 点赞 / 评论 /
 *   分享 / 收藏。两者都不点赞、不评论、不关注，读不到就返回 null / skipped。
 * - 闲鱼工具页面登录（ADR-114）：把 `data/xianyu-auth.json` 里的 token 写进
 *   工具页面的 localStorage，再打开首页确认不再停在登录页；不输密码、不改工具代码。
 *
 * 边界：
 * - 不存平台密码，不使用 Cookie 文件；登录态留在 ego lite 自己的 Space/配置里；
 * - 只在 127.0.0.1 监听；平台侧只发工单，不认识平台页面；
 * - 桥接没起时平台自动退回「等你点发布」，不会伪造成功。
 * - 抖音只做图文（ADR-082）：复用本系统生成的 3:4 封面与正文图，不发布视频，
 *   不关注、不点赞、不评论；登录态失效或页面结构变化时返回 manual 并说明原因，
 *   不点发布、不写假 URL。抖音一个工单一次，不批量、不多账号。
 * - 评论读取只接受 xiaohongshu.com 的笔记链接，每次最多 5 条作品、50 条评论，
 *   作品之间至少间隔 2.5 秒；登录态失效时返回 skipped，不当作成功。
 *
 * 跑法：
 *   node node_modules/tsx/dist/cli.mjs scripts/media-bridge.mts
 *   node node_modules/tsx/dist/cli.mjs scripts/media-bridge.mts --check
 *   node node_modules/tsx/dist/cli.mjs scripts/media-bridge.mts --login
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { spaceOwnershipSource } from "../src/modules/media/logic/space-ownership";
import { prepareEgoProxy, type ProxyMode } from "../src/modules/media/logic/ego-proxy";
import { bridgePauseDecision } from "../src/modules/media/logic/bridge-pause";
import {
  parseEgoPages,
  writeEgoPageRegistry,
  type EgoPageRecord,
} from "../src/modules/media/logic/ego-pages";
import { openDatabase } from "../src/server/db/client";
import {
  PLATFORM_SCOPES,
  failClosedPlatformPause,
  isScopePaused,
  readPlatformPause,
  scopePausedMessage,
  type PlatformPauseState,
} from "../src/server/services/platform-pause-service";
import {
  DOUYIN_MANAGE_URL,
  matchDouyinWorks,
  parseDouyinManageRows,
  type DouyinManageRawRow,
} from "../src/modules/media/logic/douyin-metrics";
import { DEEPSEEK_USAGE_PAGE } from "../src/modules/model-cost/logic/usage-page";
import {
  markdownToWechatHtml,
  markdownToWechatPlainText,
  splitWechatImageBlocks,
} from "../src/modules/media/logic/wechat-html";
import {
  wechatPageHelperSource,
} from "../src/modules/media/logic/wechat-page-selectors";
import {
  getRadarSource,
  RADAR_SOURCES,
  resolveRadarTarget,
  type RadarSourceConfig,
} from "../src/modules/radar/logic/adapters";
import type { IngestCollectResult } from "../src/lib/ingest";
import { structureExtractSource } from "../src/modules/structure/logic/features";
import {
  publishAgentSource,
  PUBLISH_UNKNOWN_PREFIX,
} from "../src/modules/media/logic/publish-agent";
import type { ContentManagementResult } from "../src/modules/media/logic/content-management";
import {
  createEgoQueue,
  EgoQueueTimeoutError,
} from "../src/modules/media/logic/ego-queue";
import { egoTabsSource } from "../src/modules/media/logic/ego-tabs";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走。
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const JOB_DIR = join(ROOT, "data", "ops", "media-jobs");
const PORT = Number(process.env.MEDIA_BRIDGE_PORT || 9400);
const TOKEN = process.env.MEDIA_BRIDGE_TOKEN || "";
const EGO = process.env.EGO_BROWSER_BIN || "ego-browser";
/**
 * 每个发布平台一个独立 Space（ADR-133）：每个 Space 是单独窗口，互不抢标签页，
 * 也不会动主人自己的空间。wechat_mp 同时承接公众号、视频号、模型用量等
 * 非小红书 / 抖音的只读任务，保证只新增三个发布空间。
 */
const SPACE_XIAOHONGSHU = "media-publish-xiaohongshu";
const SPACE_DOUYIN = "media-publish-douyin";
const SPACE_WECHAT_MP = "media-publish-wechat_mp";
/** 公开内容只读采集专用 Space（ADR-136）；不放发布页，读完备注关闭。 */
const SPACE_INGEST = "read-ingest";
const SPACE = SPACE_WECHAT_MP;
const MEDIA_SPACES = [SPACE_XIAOHONGSHU, SPACE_DOUYIN, SPACE_WECHAT_MP, SPACE_INGEST] as const;

/** 平台 → Space。不属于小红书 / 抖音的只读任务统一落 media-publish-wechat_mp。 */
function mediaSpaceFor(platform: string | null | undefined): string {
  const value = String(platform ?? "").toLowerCase();
  if (value.includes("xiaohongshu") || value === "xhs") return SPACE_XIAOHONGSHU;
  if (value.includes("douyin")) return SPACE_DOUYIN;
  return SPACE_WECHAT_MP;
}

/** 每个 Space 一份标签页登记表，避免一个 Space 的清理覆盖另一个。 */
function tabRegistryFor(space: string): string {
  return join(ROOT, "data", "ops", `ego-tabs-${space}.json`);
}
/**
 * 所有 ego lite 调用共用一把串行锁（ADR-131）。
 *
 * 2026-12-11 实测：登录态检测与发布工单同时到达时，两个 ego 进程并发操作
 * 同一个 Space，发布工单以「ego lite 没有返回结果（exit 0）」失败。这里让
 * 所有浏览器任务排队，一次只跑一个；排队上限可通过环境变量调整。
 */
const EGO_QUEUE_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.MEDIA_BRIDGE_QUEUE_TIMEOUT_MS || 10 * 60 * 1000) || 10 * 60 * 1000,
);
const egoQueue = createEgoQueue({
  timeoutMs: EGO_QUEUE_TIMEOUT_MS,
  onWait: ({ label, ahead }) => {
    log(`ego 排队：${label}，前面 ${ahead} 个任务`);
  },
  onStart: ({ label, ahead, waitedMs }) => {
    if (ahead > 0) log(`ego 排队结束：${label}，等待 ${waitedMs}ms 后开始`);
  },
});
const XIANYU_BASE = (process.env.XIANYU_BRIDGE_BASE_URL || "http://127.0.0.1:9000").replace(
  /\/+$/,
  "",
);
const XIANYU_TOKEN_FILE = join(ROOT, "data", "xianyu-auth.json");
/** 找元素失败时的截图目录（ADR-123）；只存失败现场，不存登录态。 */
const PUBLISH_ERROR_DIR = join(ROOT, "data", "ops", "media-publish-errors");
/** 登录检测打开过的页面登记表（ADR-123），发布时优先复用同平台标签页。 */
const PAGE_REGISTRY = join(ROOT, "data", "ops", "media-pages.json");
/** 最近一次 ego 任务开始 / 结束时的标签页数量，供 /health 自查。 */
const TAB_STATUS = join(ROOT, "data", "ops", "media-tabs.json");
/** 每个 Space 的标签页上限；超过就清最旧的非发布页。 */
const TAB_LIMIT = Math.max(2, Number(process.env.MEDIA_BRIDGE_MAX_TABS || 3) || 3);
const XHS_PUBLISH_URL = "https://creator.xiaohongshu.com/publish/publish?source=official";
const XHS_MANAGE_URL = "https://creator.xiaohongshu.com/new/note-manager";
const XHS_MANAGE_PATTERN = "\\/new\\/note-manager|\\/publish\\/success";

/**
 * 读取平台自动化总暂停开关（ADR-124）。
 *
 * 每次请求都重新读库，确保 `npm run ops:pause -- --off` 后下一条工单立即生效。
 * 数据库不存在、表不存在、JSON 损坏或读失败一律按暂停处理，桥接宁可不干活，
 * 也不在开关状态不确定时打开平台页面。
 */
function readBridgePause(): PlatformPauseState {
  const configured = process.env.DATABASE_PATH?.trim();
  const file = configured ? resolve(ROOT, configured) : join(ROOT, "data", "app.db");
  try {
    if (!existsSync(file)) {
      return failClosedPlatformPause("找不到数据库，按全部范围暂停处理");
    }
    const handle = openDatabase({ file, migrate: false });
    try {
      return readPlatformPause(handle.db);
    } finally {
      handle.close();
    }
  } catch {
    return failClosedPlatformPause("读取暂停开关失败，按全部范围暂停处理");
  }
}

/**
 * 读取最近一次 ego 任务的标签页状态（ADR-133）。
 * 状态文件不存在时返回 null，`/health` 照常可用。
 */
function readTabStatus(): Record<string, unknown> | null {
  try {
    if (!existsSync(TAB_STATUS)) return null;
    const parsed = JSON.parse(readFileSync(TAB_STATUS, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

interface PublishJob {
  jobId: string;
  platform: "xiaohongshu" | "wechat_mp" | "douyin" | "wechat_channels";
  title: string;
  body: string;
  tags: string[];
  images: string[];
  coverPath: string | null;
  mediaPath: string | null;
  /** 平台合集：公众号页面填写时加入 / 创建同名合集。 */
  collectionId: string | null;
  collectionName: string | null;
  collectionDescription: string | null;
  autoClick: boolean;
  /** 草稿模式：只填写，停在最终发布按钮前；auto 才允许点最后一下（ADR-131）。 */
  mode?: "auto" | "draft";
  /** true = 上一次结果未知，重发前先查平台上是否已有同标题作品（ADR-123）。 */
  precheckExisting?: boolean;
}

interface PublishResult {
  ok: boolean;
  externalUrl?: string | null;
  manual?: boolean;
  message?: string;
  /** published = 有成功信号；unknown = 已提交但没信号，平台侧记「结果未知」。 */
  publishState?: "published" | "unknown";
  /** true = 草稿模式：只填写、停在发布按钮前，未提交（ADR-131）。 */
  draft?: boolean;
  /** 草稿模式是否已把最终发布按钮滚到可见处。 */
  scrollToPublish?: boolean;
  /** 找元素失败时落下的页面快照，写进错误记录便于下次修。 */
  snapshotPath?: string | null;
  /** 这次 ego 调用实际走的网络：system / direct / none / unavailable / unknown。 */
  proxy?: ProxyMode;
  /** 发布前内容管理：合集是否选中、补了哪些字段、哪些留空（ADR-135）。 */
  contentManagement?: ContentManagementResult;
}

/** 成片草稿箱工单（ADR-100）：只带本机 mp4 路径与要填写的文字，不点发布。 */
interface VideoDraftJob {
  jobId: string;
  platform: "douyin" | "wechat_channels";
  videoPath: string;
  title: string;
  body: string;
  tags: string[];
  coverPath: string | null;
}

interface VideoDraftResult {
  ok: boolean;
  manual?: boolean;
  /** true = 已点「暂存离开 / 存草稿」，平台草稿箱应能看到。 */
  draftSaved?: boolean;
  skipped?: boolean;
  message?: string;
  externalUrl?: string | null;
  proxy?: ProxyMode;
}

/** 只读评论采集工单：只带自己已发布作品的公开链接，不带账号或 Cookie。 */
interface CommentCollectJob {
  platform: "xiaohongshu";
  works: { id: string; url: string }[];
  maxComments: number;
  minGapMs: number;
}

interface CommentCollectResult {
  ok: boolean;
  skipped?: boolean;
  comments?: { text: string; work?: string | null }[];
  worksScanned?: number;
  message?: string;
  proxy?: ProxyMode;
}

/** 只读作品数据采集工单（ADR-084 / ADR-094）：只带自己已发布作品的定位信息。 */
interface MetricCollectJob {
  platform: "xiaohongshu" | "douyin";
  works: { id: string; url?: string; title?: string }[];
  minGapMs: number;
}

interface MetricCollectItem {
  id: string;
  status: "ok" | "skipped" | "failed";
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  collects?: number | null;
  shares?: number | null;
  /** 完播率 0–1；后台列表不显示时为 null（ADR-101）。 */
  completionRate?: number | null;
  publishedAt?: string | null;
  reason?: string | null;
}

interface MetricCollectResult {
  ok: boolean;
  skipped?: boolean;
  message?: string;
  results?: MetricCollectItem[];
  proxy?: ProxyMode;
}

/** 选题雷达的只读采集工单：一个来源一次，只带平台名与关键词，不接任意 URL。 */
interface RadarCollectJob {
  platform: string;
  keyword?: string;
}

interface RadarCollectResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  items?: { title: string; url: string; summary: string; signals: Record<string, string> }[];
  proxy?: ProxyMode;
}

/** 模型用量页只读采集（ADR-093）：只打开页面读表格行 / 文本，返回原始行给服务端解析。 */
interface ModelCostUsageResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  collectedAt?: string;
  /** 三个官方只读接口的 JSON（ADR-117）；服务端解析后立即丢弃原始响应。 */
  summary?: unknown;
  amount?: unknown;
  cost?: unknown;
  /** 旧版表格 / 文本回退；新版不再使用。 */
  rows?: string[][];
  lines?: string[];
  proxy?: ProxyMode;
}

function log(...args: unknown[]): void {
  console.log(new Date().toISOString(), ...args);
}

function absolute(path: string | null): string | null {
  if (!path) return null;
  const full = path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) ? path : join(ROOT, path);
  return full.replace(/\\/g, "/");
}

interface EgoRunResult {
  code: number;
  stdout: string;
  stderr: string;
  proxy: ProxyMode;
}

/**
 * 所有 ego 调用的唯一入口（ADR-131）。
 *
 * 先排队，再检查系统代理，最后起 ego 进程。第三方调用方（登录检测、发布、
 * 评论、作品数据、雷达、结构样本、公众号读取、费用读取、闲鱼页面登录）
 * 都经过这里，所以同一时刻只会有一个 ego 进程在动浏览器。
 */
async function egoRun(scriptPath: string): Promise<EgoRunResult> {
  try {
    const result = await egoQueue.run(scriptPath, () => spawnEgoWithProxy(scriptPath));
    recordEgoTabs(parseEgoTabs(result.stdout), scriptPath);
    return result;
  } catch (error) {
    if (error instanceof EgoQueueTimeoutError) {
      log("ego 排队超时：", error.message);
      return {
        code: -3,
        stdout: "",
        stderr: error.message,
        proxy: "unknown",
      };
    }
    throw error;
  }
}

async function spawnEgoWithProxy(scriptPath: string): Promise<EgoRunResult> {
  const plan = await prepareEgoProxy();
  try {
    if (plan.mode === "unavailable") {
      log("ego 代理检查失败：", plan.reason ?? "");
      return {
        code: -2,
        stdout: "",
        stderr: `系统代理不可用：${plan.reason ?? ""}`,
        proxy: plan.mode,
      };
    }
    if (plan.mode === "direct") {
      log("系统代理不可用，已临时直连：", plan.reason ?? "");
    }
    const result = await spawnEgo(scriptPath);
    return { ...result, proxy: plan.mode };
  } finally {
    await plan.close();
  }
}

function spawnEgo(scriptPath: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const fileUrl = `file:///${scriptPath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
  const args = ["nodejs", "-e", `await import(${JSON.stringify(fileUrl)})`];
  return new Promise((resolvePromise) => {
    const child = spawn(EGO, args, {
      cwd: ROOT,
      shell: false,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      resolvePromise({ code: -1, stdout, stderr: `${stderr}\n超时` });
    }, 300_000);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({ code: -1, stdout, stderr: String(error) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
  });
}

function parseEgoPayload<T>(stdout: string, stderr = ""): T | null {
  const lines = `${stdout}\n${stderr}`
    .split(/\r?\n/)
    .filter((line) => line.startsWith("MEDIA_RESULT:"))
    .map((line) => line.slice("MEDIA_RESULT:".length));
  if (lines.length === 0) return null;
  try {
    return JSON.parse(lines[lines.length - 1]) as T;
  } catch {
    return null;
  }
}

function parseEgoResult(stdout: string, stderr = ""): PublishResult | null {
  return parseEgoPayload<PublishResult>(stdout, stderr);
}

/**
 * 把登录检测 / 发布实际用到的页面写进登记表（ADR-123）。
 * 只记录平台、URL、标签页 label 与是否复用；不记录页面正文或登录态。
 * 草稿模式额外写文案 id 与模式，方便从 `media-pages.json` 找到对应的发布记录。
 */
function recordEgoPages(
  pages: EgoPageRecord[],
  source: string,
  meta: { copyId?: string | null; mode?: string | null } = {},
): void {
  if (pages.length === 0) return;
  try {
    writeEgoPageRegistry(PAGE_REGISTRY, pages, source, meta);
  } catch (error) {
    log("页面登记写入失败：", String(error).slice(0, 160));
  }
}

interface EgoTabsReport {
  phase: "start" | "end" | string;
  space?: string;
  source?: string;
  role?: string;
  count?: number;
  afterCleanup?: number;
  closed?: { url?: string; reason?: string }[];
  closedThisRun?: string[];
  reused?: string[];
  limit?: number;
  at?: string;
}

/** 生成脚本用 `MEDIA_TABS:` 行报告任务开始 / 结束时的标签页数量。 */
function parseEgoTabs(stdout: string): EgoTabsReport[] {
  const reports: EgoTabsReport[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("MEDIA_TABS:")) continue;
    try {
      const parsed = JSON.parse(line.slice("MEDIA_TABS:".length)) as EgoTabsReport;
      if (parsed && typeof parsed === "object") reports.push(parsed);
    } catch {
      // 标签页统计失败不影响主流程。
    }
  }
  return reports;
}

/**
 * 把最近一次 ego 任务的标签页数量写进状态文件（ADR-133），并打一条日志。
 * 状态按 Space 分开，`/health` 只读这个文件，不为了统计再起 ego 进程。
 */
function recordEgoTabs(reports: EgoTabsReport[], scriptPath: string): void {
  if (reports.length === 0) return;
  const start = reports.find((item) => item.phase === "start");
  const end = [...reports].reverse().find((item) => item.phase === "end");
  const last = end ?? start ?? reports[reports.length - 1];
  const space = String(last.space ?? start?.space ?? SPACE);
  const closed = [
    ...(start?.closed ?? []),
    ...((end?.closedThisRun ?? []).map((url) => ({ url, reason: "closed-this-run" }))),
  ];
  const previous = readTabStatus();
  const spaces =
    previous && previous.spaces && typeof previous.spaces === "object"
      ? ({ ...(previous.spaces as Record<string, unknown>) } as Record<string, unknown>)
      : {};
  spaces[space] = {
    space,
    updatedAt: new Date().toISOString(),
    source: last.source ?? null,
    role: last.role ?? null,
    before: start?.count ?? null,
    after: end?.count ?? null,
    limit: last.limit ?? TAB_LIMIT,
    reused: end?.reused ?? [],
    closed,
    script: scriptPath.split(/[\\/]/).pop() ?? null,
  };
  try {
    mkdirSync(dirname(TAB_STATUS), { recursive: true });
    writeFileSync(
      TAB_STATUS,
      JSON.stringify(
        {
          updatedAt: new Date().toISOString(),
          limit: TAB_LIMIT,
          spaces,
        },
        null,
        2,
      ),
      "utf8",
    );
  } catch (error) {
    log("标签页状态写入失败：", String(error).slice(0, 160));
  }
  const closedOk = closed.filter((item) => !String(item.reason ?? "").startsWith("close-failed"));
  log(
    "标签页",
    `[${space}]`,
    `${start?.count ?? "?"} → ${end?.count ?? "?"}`,
    `关闭 ${closedOk.length} 个`,
    closedOk.map((item) => item.url).filter(Boolean).join(" | "),
    (end?.reused ?? []).length > 0 ? `复用 ${end?.reused?.join(" | ")}` : "",
  );
}

function writeNamedScript(name: string, script: string): string {
  mkdirSync(JOB_DIR, { recursive: true });
  const path = join(JOB_DIR, `${name.replace(/[^A-Za-z0-9_-]/g, "_")}.mjs`);
  writeFileSync(path, script, "utf8");
  return path;
}

function writeJobScript(job: PublishJob, script: string): string {
  return writeNamedScript(job.jobId, script);
}

const XHS_SCRIPT = (job: PublishJob) => `
// 生成脚本跑在 ego lite 里，拿不到桥接进程的路径工具；生成时就转绝对路径。
const images = ${JSON.stringify(job.images.map((item) => absolute(item)).filter(Boolean))};
const job = ${JSON.stringify({
  title: job.title,
  body: job.body,
  tags: job.tags,
  coverPath: absolute(job.coverPath),
  autoClick: job.autoClick,
})};
job.images = images.length > 0 ? images : job.coverPath ? [job.coverPath] : [];
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
const finish = async (payload) => {
  emit(payload);
  try {
    if (task) await th.finish({ keep: "all" });
  } catch (error) {}
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
};
${spaceOwnershipSource({
  space: SPACE_XIAOHONGSHU,
  emit: "emit",
  actionLabel: "发小红书",
  skipKind: "manual",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_XIAOHONGSHU,
  role: "publish",
  source: "publish:xiaohongshu",
  registryFile: tabRegistryFor(SPACE_XIAOHONGSHU),
  maxTabs: TAB_LIMIT,
})}
${publishAgentSource({ errorDir: PUBLISH_ERROR_DIR, jobId: job.jobId })}

if (entry && entry.ownership === "agentDelegatedToUser") {
  const tabs = await task.tabs();
  for (const tab of tabs) {
    if (!(tab.url || "").includes("appmsg_edit")) continue;
    const pending = tab.label ? task.page(tab.label) : await task.adopt(tab.page);
    const busy = await pending.evaluate(() => {
      const editors = [...document.querySelectorAll("div.ProseMirror")];
      if (editors.length < 2) return false;
      const title = (editors[0].innerText || "").trim();
      const body = (editors[1].innerText || "").trim();
      return title.length > 0 || body.length > 20;
    }).catch(() => false);
    if (busy) {
      await th.handOff();
      console.log("MEDIA_RESULT:" + JSON.stringify({ ok: false, manual: true, message: "公众号有一篇填好还没发，先处理完再发小红书。" }));
      process.exit(0);
    }
  }
}

let page;
try {
  const target = await paGetPlatformPage(task, "creator.xiaohongshu.com", th);
  page = target.page;
  await paDenyPermissions(page);
  await paPageLog("xiaohongshu", page, target.reused);

  if (job.images.length === 0) {
    await finish({
      ok: false,
      manual: true,
      message: "小红书图文至少需要一张图，先给这一期填 images 或 coverPath",
    });
  }

  // 上次结果是「未知」时，先查笔记管理里有没有同标题笔记，避免重复发布。
  if (job.precheckExisting) {
    const existing = await paFindExisting(page, {
      url: ${JSON.stringify(XHS_MANAGE_URL)},
      title: job.title,
    });
    if (existing.found) {
      await finish({
        ok: true,
        publishState: "published",
        externalUrl: null,
        message: "重发前检查：笔记管理里已有同标题笔记，按已发布登记，不重复发布。",
      });
    }
    if (existing.skipped) console.log("MEDIA_STEP:重发前检查跳过：" + (existing.error || ""));
  }

  const nav = await paEnsureUrl(
    page,
    ${JSON.stringify(XHS_PUBLISH_URL)},
    /creator\\.xiaohongshu\\.com\\/publish\\/publish/,
  );
  const login = await paLoginState(page, "xiaohongshu");
  if (login.loggedOut === true) {
    await finish({
      ok: false,
      manual: true,
      message: "小红书登录态失效了（" + (login.detail || "页面不可用") + "），先运行 npm run media:login 扫码，再发。",
    });
  }
  console.log("MEDIA_STEP:页面=" + nav.url + "，复用=" + target.reused + "，换页=" + nav.navigated);

  // 「我知道了」之类的信息弹层，找不到就算了，不阻塞发布。
  await paStep(page, {
    step: "关闭图片编辑提示",
    kind: "click",
    texts: ["我知道了", "知道了"],
    css: [".d-modal .d-button", ".d-modal button"],
    timeoutMs: 8000,
  }).catch(() => {});

  const upload = await paUpload(page, {
    images: job.images,
    label: "小红书切换上传图文",
    entries: [
      {
        texts: ["上传图文"],
        css: [".creator-tab", '[class*="creator-tab"]'],
        timeoutMs: 20000,
      },
    ],
    verify: { textIncludes: "图片编辑" },
  });
  if (!upload.ok) {
    const capture = await paCapture(page, "上传图文");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      message: describeStepFailure("小红书上传图文", upload.attempts, capture.snapshotPath) +
        "；页面摘要：" + (capture.pageText || upload.reason || "").slice(0, 220),
    });
  }

  const titleStep = await paStep(page, {
    step: "填写标题",
    kind: "fill",
    value: job.title,
    texts: ["填写标题会有更多赞哦", "标题"],
    roles: ["textbox"],
    css: ['input[placeholder*="标题"]', "input.d-text", 'input[type="text"]'],
    textMin: 0.55,
    fallbackMin: 0.4,
    verify: { inputContains: job.title.slice(0, Math.min(8, job.title.length)) },
  });
  if (!titleStep.ok) {
    const capture = await paCapture(page, "填写标题");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      message: describeStepFailure("小红书填写标题", titleStep.attempts, capture.snapshotPath) +
        "；页面摘要：" + (capture.pageText || "").slice(0, 220),
    });
  }

  // 话题不再直接拼进正文：先用正文填好内容，再逐条在编辑器里选中真实话题，
  // 平台才会把它们记成话题而不是普通文字（ADR-135）。
  const bodyText = job.body;
  const bodyStep = await paStep(page, {
    step: "填写正文",
    kind: "fill",
    value: bodyText,
    texts: ["输入正文", "添加正文", "正文"],
    roles: ["textbox"],
    css: ['div.tiptap.ProseMirror', 'div[contenteditable="true"]'],
    fallbackMin: 0.3,
    verify: { editableMinLen: Math.min(5, bodyText.length) },
  });
  if (!bodyStep.ok) {
    const capture = await paCapture(page, "填写正文");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      message: describeStepFailure("小红书填写正文", bodyStep.attempts, capture.snapshotPath) +
        "；页面摘要：" + (capture.pageText || "").slice(0, 220),
    });
  }

  // 内容管理：话题按 copy.tags 逐条选中；合集按登记名选中。
  // 两项都以页面读回状态为准，选不上就停在发布按钮前，不冒充填好（ADR-135）。
  const topicStep = await paSelectTopics(page, job.tags);
  const collectionStep = job.collectionName
    ? await paSelectCollection(page, job.collectionName)
    : { ok: false, skipped: true, reason: "没有登记合集" };
  const pageState = await paReadContentState(page, {
    collectionName: job.collectionName || "",
    tags: job.tags,
  });
  const collectionSelected = collectionStep.ok === true && pageState.collectionSelected === true;
  const topicMissing = job.tags.length > 0 && topicStep.missing.length > 0;
  const filledFields = ["标题", "正文", "图片"];
  if (job.tags.length > 0 && !topicMissing) filledFields.push("话题");
  if (collectionSelected) filledFields.push("合集");
  const missingFields = [];
  if (job.tags.length > 0 && topicMissing) missingFields.push("话题");
  if (job.collectionName && !collectionSelected) missingFields.push("合集");
  missingFields.push("地点");
  const contentManagement = {
    collectionName: job.collectionName || null,
    collectionSelected,
    filledFields,
    missingFields,
    notes: [
      collectionSelected
        ? "合集已选：" + job.collectionName
        : job.collectionName
          ? "合集未选中：" + job.collectionName + "（" + (collectionStep.reason || "页面没有找到可选项") + "）"
          : "合集缺失：这条文案没有可用的已登记合集",
      job.tags.length > 0
        ? "话题已选 " + (pageState.topicCount || topicStep.count || 0) + " / " + job.tags.length + " 个"
        : "没有话题需要选择",
      "地点：素材里没有真实地点，留空不编造",
    ],
    topicCount: pageState.topicCount || topicStep.count || 0,
    topics: pageState.topics || topicStep.topics || [],
    pageConfirmation:
      "合集：" + (pageState.collectionText || (collectionSelected ? job.collectionName : "未选")) +
      "；话题 " + (pageState.topicCount || topicStep.count || 0) + " 个",
  };
  const cmHint = collectionSelected
    ? "合集已选：" + job.collectionName + "；已补：" + filledFields.join("、")
    : job.collectionName
      ? "合集未选中：" + job.collectionName
      : "合集缺失";

  if (!job.autoClick || (job.collectionName && !collectionSelected) || topicMissing) {
    // 草稿模式或内容管理没做完：把内容全部填好，滚到最终发布按钮可见处，
    // 但不点击；合集 / 话题没选上时明确写进提示（ADR-131 / ADR-135）。
    let scrolled = false;
    try {
      scrolled = await paEval(
        page,
        "(() => { const nodes = [...document.querySelectorAll('button, [role=button]')]; const texts = ['发布', '发布笔记', '发表']; const target = nodes.find((node) => { const text = (node.textContent || '').trim(); return texts.indexOf(text) >= 0 && !node.disabled && node.getBoundingClientRect().width > 0; }); if (target) { target.scrollIntoView({ block: 'center' }); return true; } window.scrollTo(0, document.body.scrollHeight); return false; })()",
      );
    } catch (error) {}
    const problems = [];
    if (job.collectionName && !collectionSelected) {
      problems.push("合集没选上（" + (collectionStep.reason || "页面没有找到可选项") + "）");
    }
    if (topicMissing) problems.push("话题没选上：" + topicStep.missing.join("、"));
    const cmSummary = cmHint + (missingFields.length > 0 ? "；留空：" + missingFields.join("、") : "");
    const problemText = problems.length > 0 ? "；注意：" + problems.join("；") : "";
    await finish({
      ok: true,
      manual: true,
      draft: true,
      scrollToPublish: scrolled === true,
      contentManagement,
      message:
        "已填好标题、正文和 " + job.images.length + " 张图；" + cmSummary + problemText +
        "。停在发布按钮前，请你在页面里点发布；发完回来点「登记已发布」填链接。",
    });
  }

  const clicked = await paClickPublish(page, "xiaohongshu");
  if (!clicked.ok) {
    const capture = await paCapture(page, "点击发布");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      contentManagement,
      message: (clicked.reason || "发布按钮没点下去") + "；页面快照：" + (capture.snapshotPath || "未落盘"),
    });
  }

  const signal = await paAwaitSignal(page, {
    title: job.title,
    managePattern: ${JSON.stringify(XHS_MANAGE_PATTERN)},
    timeoutMs: 60000,
  });
  if (signal.verdict === "published") {
    await finish({
      ok: true,
      externalUrl: null,
      publishState: "published",
      contentManagement,
      message: signal.toast
        ? "已点击发布，页面出现成功提示"
        : "已点击发布，页面已到内容管理/成功页并出现同标题笔记",
    });
  }
  if (signal.verdict === "failed") {
    const capture = await paCapture(page, "发布失败");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      contentManagement,
      message: "小红书返回失败文案：" + (signal.text || "").slice(0, 160) + "；页面快照：" + (capture.snapshotPath || "未落盘"),
    });
  }

  // 点了发布但 60 秒内没有任何可判定信号：记「结果未知」，不冒充成功或失败。
  const capture = await paCapture(page, "发布确认");
  await finish({
    ok: true,
    manual: true,
    publishState: "unknown",
    snapshotPath: capture.snapshotPath,
    contentManagement,
    message:
      "${PUBLISH_UNKNOWN_PREFIX}：已提交发布，但 60 秒内没看到成功提示、成功页或同标题笔记。" +
      "下次按渠道重发会先查笔记管理里是否已有同标题笔记。页面摘要：" +
      (capture.pageText || "").slice(0, 160),
  });
} catch (error) {
  let capture = null;
  try {
    if (page) capture = await paCapture(page, "异常");
  } catch (inner) {}
  emit({
    ok: false,
    snapshotPath: capture ? capture.snapshotPath : null,
    message:
      "小红书发布异常：" + String(error).slice(0, 180) +
      (capture && capture.snapshotPath ? "；页面快照：" + capture.snapshotPath : ""),
  });
  try {
    if (task) await th.finish({ keep: "all" });
  } catch (inner) {}
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
}
`;

async function publishXiaohongshu(job: PublishJob): Promise<PublishResult> {
  const scriptPath = writeJobScript(job, XHS_SCRIPT(job));
  const result = await egoRun(scriptPath);
  recordEgoPages(parseEgoPages(result.stdout, result.stderr), "publish:xiaohongshu", {
    copyId: job.jobId,
    mode: job.mode ?? (job.autoClick ? "auto" : "draft"),
  });
  const parsed = parseEgoResult(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    proxy: result.proxy,
    message:
      `ego lite 没有返回结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 抖音图文（ADR-082） ---------------- */

/**
 * 抖音图文发布：在 media-publish-douyin Space 里打开创作中心。
 *
 * 只发图文，不碰视频；图片用本系统生成的 3:4 封面与正文图。
 * 登录态失效、找不到图片上传入口 / 标题 / 正文编辑框、找不到发布按钮，
 * 都返回 manual 并说明原因，不点发布、不写假 URL。一个工单一次，不批量。
 */
const DOUYIN_SCRIPT = (job: PublishJob) => `
// 生成脚本跑在 ego lite 里，拿不到桥接进程的路径工具；生成时就转绝对路径。
const images = ${JSON.stringify(job.images.map((item) => absolute(item)).filter(Boolean))};
const job = ${JSON.stringify({
  title: job.title,
  body: job.body,
  tags: job.tags,
  autoClick: job.autoClick,
  precheckExisting: job.precheckExisting === true,
})};
job.images = images;
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
const finish = async (payload) => {
  emit(payload);
  try {
    if (task) await th.finish({ keep: "all" });
  } catch {}
  // stdout 走管道时是异步写；立刻 exit 会丢掉最后一行，桥接就只看到空结果。
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
};
let page;
try {
${spaceOwnershipSource({
  space: SPACE_DOUYIN,
  emit: "emit",
  actionLabel: "发抖音",
  skipKind: "manual",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_DOUYIN,
  role: "publish",
  source: "publish:douyin",
  registryFile: tabRegistryFor(SPACE_DOUYIN),
  maxTabs: TAB_LIMIT,
})}
${publishAgentSource({ errorDir: PUBLISH_ERROR_DIR, jobId: job.jobId })}

  const target = await paGetPlatformPage(task, "creator.douyin.com", th);
  page = target.page;
  await paDenyPermissions(page);
  await paPageLog("douyin", page, target.reused);

  if (job.images.length === 0) {
    await finish({ ok: false, manual: true, message: "抖音图文至少需要一张图，先给这一期配图。" });
  }

  // 上次结果未知时，先查内容管理里有没有同标题作品，避免重复发布。
  if (job.precheckExisting) {
    const existing = await paFindExisting(page, {
      url: ${JSON.stringify(DOUYIN_MANAGE_URL)},
      title: job.title,
    });
    if (existing.found) {
      await finish({
        ok: true,
        publishState: "published",
        externalUrl: null,
        message: "重发前检查：内容管理里已有同标题作品，按已发布登记，不重复发布。",
      });
    }
    if (existing.skipped) console.log("MEDIA_STEP:重发前检查跳过：" + (existing.error || ""));
  }

  const nav = await paEnsureUrl(
    page,
    "https://creator.douyin.com/creator-micro/content/upload",
    /creator\\.douyin\\.com\\/creator-micro\\/content\\/upload/,
  );
  const login = await paLoginState(page, "douyin");
  if (login.loggedOut === true) {
    await finish({
      ok: false,
      manual: true,
      message: "抖音登录态失效了（" + (login.detail || "页面不可用") + "），先运行 npm run media:login 扫码，再发。",
    });
  }
  console.log("MEDIA_STEP:页面=" + nav.url + "，复用=" + target.reused + "，换页=" + nav.navigated);

  const upload = await paUpload(page, {
    images: job.images,
    label: "抖音图文上传入口",
    entries: [
      {
        texts: ["发布图文"],
        css: ['[class*="tab-item"]', '[role="tab"]'],
        timeoutMs: 20000,
      },
      {
        texts: ["上传图文", "上传图片", "添加图片", "点击上传"],
        css: ['[class*="container-drag"] button', 'button[class*="semi-button-primary"]'],
        timeoutMs: 20000,
      },
    ],
    verify: { selector: 'input[placeholder*="标题"]' },
  });
  if (!upload.ok) {
    const capture = await paCapture(page, "上传图文");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      message: describeStepFailure("抖音查找图片上传入口", upload.attempts, capture.snapshotPath) +
        "；页面摘要：" + (capture.pageText || upload.reason || "").slice(0, 220),
    });
  }

  const titleStep = await paStep(page, {
    step: "填写作品标题",
    kind: "fill",
    value: job.title,
    texts: ["添加作品标题", "作品标题", "标题"],
    roles: ["textbox"],
    css: ['input[placeholder*="标题"]', "input.semi-input"],
    textMin: 0.55,
    fallbackMin: 0.4,
    verify: { inputContains: job.title.slice(0, Math.min(8, job.title.length)) },
  });
  if (!titleStep.ok) {
    const capture = await paCapture(page, "填写标题");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      message: describeStepFailure("抖音填写作品标题", titleStep.attempts, capture.snapshotPath) +
        "；页面摘要：" + (capture.pageText || "").slice(0, 220),
    });
  }

  // 话题交给发布页的真实话题选择，不直接拼进作品描述（ADR-135）。
  const bodyText = job.body;
  const bodyStep = await paStep(page, {
    step: "填写作品描述",
    kind: "fill",
    value: bodyText,
    texts: ["添加作品描述", "作品描述", "描述"],
    roles: ["textbox"],
    css: ['div[contenteditable="true"]', '[class*="editor-comp-publish"]'],
    fallbackMin: 0.3,
    verify: { editableMinLen: Math.min(5, bodyText.length) },
  });
  if (!bodyStep.ok) {
    const capture = await paCapture(page, "填写正文");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      message: describeStepFailure("抖音填写作品描述", bodyStep.attempts, capture.snapshotPath) +
        "；页面摘要：" + (capture.pageText || "").slice(0, 220),
    });
  }

  // 内容管理：合集 + 话题。选不上就停在发布按钮前，不冒充填好（ADR-135）。
  const topicStep = await paSelectTopics(page, job.tags);
  const collectionStep = job.collectionName
    ? await paSelectCollection(page, job.collectionName)
    : { ok: false, skipped: true, reason: "没有登记合集" };
  const pageState = await paReadContentState(page, {
    collectionName: job.collectionName || "",
    tags: job.tags,
  });
  const collectionSelected = collectionStep.ok === true && pageState.collectionSelected === true;
  const topicMissing = job.tags.length > 0 && topicStep.missing.length > 0;
  const filledFields = ["作品标题", "作品描述", "图片"];
  if (job.tags.length > 0 && !topicMissing) filledFields.push("话题");
  if (collectionSelected) filledFields.push("合集");
  const missingFields = [];
  if (job.tags.length > 0 && topicMissing) missingFields.push("话题");
  if (job.collectionName && !collectionSelected) missingFields.push("合集");
  missingFields.push("地点");
  const contentManagement = {
    collectionName: job.collectionName || null,
    collectionSelected,
    filledFields,
    missingFields,
    notes: [
      collectionSelected
        ? "合集已选：" + job.collectionName
        : job.collectionName
          ? "合集未选中：" + job.collectionName + "（" + (collectionStep.reason || "页面没有找到可选项") + "）"
          : "合集缺失：这条文案没有可用的已登记合集",
      job.tags.length > 0
        ? "话题已选 " + (pageState.topicCount || topicStep.count || 0) + " / " + job.tags.length + " 个"
        : "没有话题需要选择",
      "地点：素材里没有真实地点，留空不编造",
    ],
    topicCount: pageState.topicCount || topicStep.count || 0,
    topics: pageState.topics || topicStep.topics || [],
    pageConfirmation:
      "合集：" + (pageState.collectionText || (collectionSelected ? job.collectionName : "未选")) +
      "；话题 " + (pageState.topicCount || topicStep.count || 0) + " 个",
  };
  const cmHint = collectionSelected
    ? "合集已选：" + job.collectionName + "；已补：" + filledFields.join("、")
    : job.collectionName
      ? "合集未选中：" + job.collectionName
      : "合集缺失";

  if (!job.autoClick || (job.collectionName && !collectionSelected) || topicMissing) {
    // 草稿模式或内容管理没做完：把内容全部填好，滚到最终发布按钮可见处，
    // 但不点击；合集 / 话题没选上时明确写进提示（ADR-131 / ADR-135）。
    let scrolled = false;
    try {
      scrolled = await paEval(
        page,
        "(() => { const nodes = [...document.querySelectorAll('button, [role=button]')]; const texts = ['发布', '发布笔记', '发表']; const target = nodes.find((node) => { const text = (node.textContent || '').trim(); return texts.indexOf(text) >= 0 && !node.disabled && node.getBoundingClientRect().width > 0; }); if (target) { target.scrollIntoView({ block: 'center' }); return true; } window.scrollTo(0, document.body.scrollHeight); return false; })()",
      );
    } catch (error) {}
    const problems = [];
    if (job.collectionName && !collectionSelected) {
      problems.push("合集没选上（" + (collectionStep.reason || "页面没有找到可选项") + "）");
    }
    if (topicMissing) problems.push("话题没选上：" + topicStep.missing.join("、"));
    const cmSummary = cmHint + (missingFields.length > 0 ? "；留空：" + missingFields.join("、") : "");
    const problemText = problems.length > 0 ? "；注意：" + problems.join("；") : "";
    await finish({
      ok: true,
      manual: true,
      draft: true,
      scrollToPublish: scrolled === true,
      contentManagement,
      message:
        "已填好作品标题、描述和 " + job.images.length + " 张图；" + cmSummary + problemText +
        "。停在发布按钮前，请你在页面里点发布；发完回来点「登记已发布」填链接。",
    });
  }

  const clicked = await paClickPublish(page, "douyin");
  if (!clicked.ok) {
    const capture = await paCapture(page, "点击发布");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      contentManagement,
      message: (clicked.reason || "没找到可点的「发布」按钮") + "；页面快照：" + (capture.snapshotPath || "未落盘"),
    });
  }

  // 抖音点发布后通常直接跳到内容管理，成功 toast 一闪而过；同时看 toast、
  // URL 去向和列表里有没有同标题，三者都没有就记「结果未知」。
  const signal = await paAwaitSignal(page, {
    title: job.title,
    managePattern: "\\\\/content\\\\/manage",
    timeoutMs: 60000,
  });
  if (signal.verdict === "published") {
    await finish({
      ok: true,
      externalUrl: null,
      publishState: "published",
      contentManagement,
      message: signal.toast
        ? "已点击发布，页面出现成功提示"
        : "已点击发布，已到内容管理并看到同标题作品",
    });
  }
  if (signal.verdict === "failed") {
    const capture = await paCapture(page, "发布失败");
    await finish({
      ok: false,
      snapshotPath: capture.snapshotPath,
      contentManagement,
      message: "抖音返回失败文案：" + (signal.text || "").slice(0, 160) + "；页面快照：" + (capture.snapshotPath || "未落盘"),
    });
  }

  const capture = await paCapture(page, "发布确认");
  await finish({
    ok: true,
    manual: true,
    publishState: "unknown",
    snapshotPath: capture.snapshotPath,
    contentManagement,
    message:
      "${PUBLISH_UNKNOWN_PREFIX}：已提交发布，但 60 秒内没看到成功提示、内容管理页或同标题作品。" +
      "下次按渠道重发会先查内容管理里是否已有同标题作品。页面摘要：" +
      (capture.pageText || "").slice(0, 160),
  });
} catch (error) {
  let capture = null;
  try {
    if (page) capture = await paCapture(page, "异常");
  } catch (inner) {}
  emit({
    ok: false,
    snapshotPath: capture ? capture.snapshotPath : null,
    message:
      "抖音发布失败（页面结构可能变了）：" + String(error).slice(0, 200) +
      (capture && capture.snapshotPath ? "；页面快照：" + capture.snapshotPath : ""),
  });
  try {
    if (task) await th.finish({ keep: "all" });
  } catch (inner) {}
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
}
`;

async function publishDouyin(job: PublishJob): Promise<PublishResult> {
  const scriptPath = writeJobScript(job, DOUYIN_SCRIPT(job));
  const result = await egoRun(scriptPath);
  recordEgoPages(parseEgoPages(result.stdout, result.stderr), "publish:douyin", {
    copyId: job.jobId,
    mode: job.mode ?? (job.autoClick ? "auto" : "draft"),
  });
  const parsed = parseEgoResult(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  // ego 或页面本身没返回结果：这条渠道记失败，不冒充成功，也不「等你点发布」。
  return {
    ok: false,
    proxy: result.proxy,
    message:
      `ego lite 没有返回结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 成片草稿箱（ADR-100） ---------------- */

/**
 * 抖音成片草稿：上传本地 mp4，填标题 / 简介 / 话题，只点「暂存离开」。
 *
 * 绝不点「发布」。如果账号里有上次未发布的草稿，先点「继续编辑」检查；
 * 已经有视频或文字就原样退回，不覆盖主人的草稿。页面结构变化 / 登录失效
 * 都返回 manual，不伪造 draftSaved。
 */
const VIDEO_DOUYIN_SCRIPT = (job: VideoDraftJob) => `
const job = ${JSON.stringify({
  jobId: job.jobId,
  videoPath: absolute(job.videoPath),
  title: job.title,
  body: job.body,
  tags: job.tags,
})};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
const finish = async (payload) => {
  emit(payload);
  try {
    if (task) await th.finish({ keep: "all" });
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
};
try {
${spaceOwnershipSource({
  space: SPACE_DOUYIN,
  emit: "emit",
  actionLabel: "传抖音草稿",
  skipKind: "manual",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_DOUYIN,
  role: "publish",
  source: "video-draft:douyin",
  registryFile: tabRegistryFor(SPACE_DOUYIN),
  maxTabs: TAB_LIMIT,
})}

  const page = (
    await th.acquire({
      url: "https://creator.douyin.com/creator-micro/content/upload",
      role: "publish",
    })
  ).page;
  await page.goto("https://creator.douyin.com/creator-micro/content/upload", { timeout: 60000 });
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(2500);

  const state = await page.evaluate(() => ({
    href: location.href,
    text: (document.body.innerText || "").slice(0, 5000),
  }));
  if (/\\/login|passport|sso/i.test(state.href) || /扫码登录|登录后发布|手机号登录|验证码登录/.test(state.text)) {
    await finish({ ok: false, manual: true, message: "抖音登录态失效了，先运行 npm run media:login 扫码，再传草稿。" });
  }

  if (/你还有上次未发布的视频/.test(state.text)) {
    const opened = await page.evaluate(() => {
      const el = [...document.querySelectorAll("button,div,span,a")].find(
        (node) => (node.innerText || "").trim() === "继续编辑" && node.getBoundingClientRect().width > 0,
      );
      if (!el) return false;
      el.click();
      return true;
    });
    if (!opened) {
      await finish({ ok: false, manual: true, message: "抖音有上次未发布的视频，没找到「继续编辑」，先人工看一眼。" });
    }
    await page.waitForTimeout(4000);
    const pending = await page.evaluate(() => ({
      href: location.href,
      title: (document.querySelector('input[placeholder*="作品标题"]') || {}).value || "",
      desc: (document.querySelector('div[contenteditable="true"]') || {}).innerText || "",
      videos: document.querySelectorAll("video").length,
    }));
    if (pending.videos > 0 || pending.title.trim() || pending.desc.trim().replace(/\\u200b/g, "")) {
      await finish({
        ok: false,
        manual: true,
        message: "抖音有上次没发完的草稿，已有视频或文字；本轮不覆盖，先人工处理那条草稿。",
      });
    }
  }

  const findVideoInput = () => page.evaluate(() => {
    const inputs = [...document.querySelectorAll("input[type=file]")];
    return inputs.findIndex((el) => /video|mp4|mov|m4v|webm/i.test(el.accept || ""));
  });
  let inputIndex = await findVideoInput();
  if (inputIndex < 0) {
    await finish({ ok: false, manual: true, message: "没找到抖音视频上传入口，页面可能改版了，请手动传。" });
  }
  await page.setInputFiles("css=input[type=file] >> nth=" + inputIndex, job.videoPath);

  const titleSelector = 'input[placeholder*="作品标题"]';
  const titleVisible = await page
    .waitForSelector(titleSelector, { state: "visible", timeout: 120000 })
    .then(() => true)
    .catch(() => false);
  if (!titleVisible) {
    const text = await page.evaluate(() => (document.body.innerText || "").slice(0, 600));
    await finish({ ok: false, manual: true, message: "视频上传后没出现标题输入框，先人工看一眼：" + text.slice(0, 160) });
  }
  await page.waitForTimeout(2000);
  await page.fill(titleSelector, job.title);

  const descText = job.tags.length > 0
    ? job.body + "\\n\\n" + job.tags.map((tag) => "#" + tag).join(" ")
    : job.body;
  const descFilled = await page.evaluate((text) => {
    const editors = [...document.querySelectorAll('div[contenteditable="true"]')].filter(
      (el) => el.getBoundingClientRect().width > 0,
    );
    const el = editors[0];
    if (!el) return false;
    el.focus();
    el.innerText = text;
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return true;
  }, descText);
  if (!descFilled) {
    await finish({ ok: false, manual: true, message: "没找到抖音作品简介输入框，视频已上传，请手动补简介。" });
  }
  await page.waitForTimeout(1200);

  const filled = await page.evaluate(() => {
    const title = document.querySelector('input[placeholder*="作品标题"]');
    const editors = [...document.querySelectorAll('div[contenteditable="true"]')].filter(
      (el) => el.getBoundingClientRect().width > 0,
    );
    return {
      title: title ? (title.value || "").trim().length : 0,
      body: editors[0] ? (editors[0].innerText || "").trim().length : 0,
    };
  });
  if (filled.title < 1 || filled.body < 3) {
    await finish({
      ok: false,
      manual: true,
      message: "标题或简介没填上（标题 " + filled.title + " 字，简介 " + filled.body + " 字），请手动补。",
    });
  }

  // 只点暂存 / 存草稿，绝不点发布。
  const saved = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")].filter(
      (el) => el.getBoundingClientRect().width > 0 && !el.disabled,
    );
    const button = buttons.find((el) => ["暂存离开", "存草稿", "保存草稿"].includes((el.innerText || "").trim()));
    if (!button) return null;
    button.click();
    return (button.innerText || "").trim();
  });
  if (!saved) {
    await finish({
      ok: true,
      manual: true,
      draftSaved: false,
      message: "已上传视频并填好标题 / 简介 / 话题，没找到存草稿按钮，停在发布前。",
    });
  }
  await page.waitForTimeout(5000);
  await finish({
    ok: true,
    manual: true,
    draftSaved: true,
    message: "已上传成片并填写标题 / 简介 / 话题，点了「" + saved + "」，没有点发布。",
  });
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, manual: true, message: "抖音草稿上传失败（页面结构可能变了）：" + String(error).slice(0, 200) });
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
}
`;

/**
 * 视频号成片草稿：只在已登录时上传并填写，停在发表前；未登录返回 skipped，
 * 不自动扫码、不尝试登录。页面改版同样 manual / skipped，不伪造成功。
 */
const VIDEO_WECHAT_SCRIPT = (job: VideoDraftJob) => `
const job = ${JSON.stringify({
  jobId: job.jobId,
  videoPath: absolute(job.videoPath),
  title: job.title,
  body: job.body,
  tags: job.tags,
})};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
const finish = async (payload) => {
  emit(payload);
  try {
    if (task) await th.finish({ keep: "all" });
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
};
try {
${spaceOwnershipSource({
  space: SPACE_WECHAT_MP,
  emit: "emit",
  actionLabel: "传视频号草稿",
  skipKind: "skipped",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_WECHAT_MP,
  role: "publish",
  source: "video-draft:wechat_channels",
  registryFile: tabRegistryFor(SPACE_WECHAT_MP),
  maxTabs: TAB_LIMIT,
})}

  const page = (
    await th.acquire({
      url: "https://channels.weixin.qq.com/platform/post/create",
      role: "publish",
    })
  ).page;
  await page.goto("https://channels.weixin.qq.com/platform/post/create", { timeout: 60000 });
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(2500);

  const state = await page.evaluate(() => ({
    href: location.href,
    text: (document.body.innerText || "").slice(0, 4000),
  }));
  if (/\\/login/i.test(state.href) || /登录视频号助手|扫码登录/.test(state.text)) {
    await finish({
      ok: false,
      skipped: true,
      message: "视频号没有登录，已跳过；本轮不自动扫码，登录视频号助手后再传。",
    });
  }

  const findVideoInput = () => page.evaluate(() => {
    const inputs = [...document.querySelectorAll("input[type=file]")];
    return inputs.findIndex((el) => /video|mp4|mov|m4v|webm/i.test(el.accept || ""));
  });
  const inputIndex = await findVideoInput();
  if (inputIndex < 0) {
    await finish({ ok: false, manual: true, message: "没找到视频号的视频上传入口，页面可能改版了，请手动传。" });
  }
  await page.setInputFiles("css=input[type=file] >> nth=" + inputIndex, job.videoPath);
  await page.waitForTimeout(6000);

  const titleSelector = 'input[placeholder*="标题"]';
  const titleVisible = await page
    .waitForSelector(titleSelector, { state: "visible", timeout: 90000 })
    .then(() => true)
    .catch(() => false);
  if (titleVisible) await page.fill(titleSelector, job.title).catch(() => {});

  const descText = job.tags.length > 0
    ? job.body + "\\n\\n" + job.tags.map((tag) => "#" + tag).join(" ")
    : job.body;
  const descFilled = await page.evaluate((text) => {
    const editors = [...document.querySelectorAll('div[contenteditable="true"]')].filter(
      (el) => el.getBoundingClientRect().width > 0,
    );
    const el = editors[0];
    if (!el) return false;
    el.focus();
    el.innerText = text;
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return true;
  }, descText);
  if (!descFilled) {
    await finish({ ok: false, manual: true, message: "视频号里没找到简介输入框，视频已上传，请手动补。" });
  }

  // 视频号草稿按钮因版本而异；只点保存草稿，绝不点发表。
  const saved = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")].filter(
      (el) => el.getBoundingClientRect().width > 0 && !el.disabled,
    );
    const button = buttons.find((el) => ["保存草稿", "存草稿", "暂存离开"].includes((el.innerText || "").trim()));
    if (!button) return null;
    button.click();
    return (button.innerText || "").trim();
  });
  if (!saved) {
    await finish({
      ok: true,
      manual: true,
      draftSaved: false,
      message: "视频号已上传成片并填写标题 / 简介 / 话题，没找到保存草稿按钮，停在发表前。",
    });
  }
  await page.waitForTimeout(4000);
  await finish({
    ok: true,
    manual: true,
    draftSaved: true,
    message: "视频号已上传成片并填写标题 / 简介 / 话题，点了「" + saved + "」，没有点发表。",
  });
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, manual: true, message: "视频号草稿上传失败（页面结构可能变了）：" + String(error).slice(0, 200) });
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
}
`;

async function uploadVideoDraft(job: VideoDraftJob): Promise<VideoDraftResult> {
  const script = job.platform === "douyin" ? VIDEO_DOUYIN_SCRIPT(job) : VIDEO_WECHAT_SCRIPT(job);
  const scriptPath = writeNamedScript(`video-draft-${job.jobId}`, script);
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<VideoDraftResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    manual: true,
    proxy: result.proxy,
    message:
      `ego lite 没有返回结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 公众号官方接口 ---------------- */

async function wechatApi<T>(path: string): Promise<T> {
  const response = await fetch(`https://api.weixin.qq.com${path}`, {
    signal: AbortSignal.timeout(30_000),
  });
  return (await response.json()) as T;
}

/* ---------------- 公众号页面填写（没有官方接口时） ---------------- */

function stripLeadingTitleHeading(markdown: string, title: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const firstIndex = lines.findIndex((line) => line.trim() !== "");
  if (firstIndex === -1) return markdown;
  const first = lines[firstIndex].trim();
  if (/^#\s+/.test(first) && first.replace(/^#\s+/, "").trim() === title.trim()) {
    lines.splice(firstIndex, 1);
    return lines.join("\n").trim();
  }
  return markdown;
}

/**
 * 没有 appid/secret 时，在已经登录的 mp.weixin.qq.com 编辑器里填写。
 *
 * 只填标题 / 正文 / 封面，并停在「发表」按钮前；这一版不替用户点发表，
 * 因为个人订阅号没有发布 API，最后一击必须由人确认。返回 manual，不伪造链接。
 */
const WECHAT_PAGE_SCRIPT = (job: PublishJob) => {
  const cover = absolute(job.coverPath);
  const coverName = cover ? cover.split("/").pop() ?? "" : "";
  const bodyText = stripLeadingTitleHeading(job.body, job.title);
  // 剪贴板里绝不放原始 Markdown：公众号编辑器会据此弹出「检测到 Markdown 语法」，
  // 使用者一点「替换格式」正文就被清空。纯文本回退也必须是干净的文字。
  // 图片按占位拆开：文本段粘贴，图片段走编辑器自身「图片 → 本地上传」，
  // 插图会落在当前光标处，所以按正文顺序逐段处理。
  const bodyBlocks = splitWechatImageBlocks(bodyText).map((block) => {
    if (block.kind === "text") {
      return {
        kind: "text" as const,
        plain: markdownToWechatPlainText(block.markdown),
        html: markdownToWechatHtml(block.markdown),
      };
    }
    const token = /^\{\{(\w+)\}\}$/.exec(block.src)?.[1];
    let path: string | null = null;
    if (token) {
      const index = token === "flow" ? 0 : token === "data" ? 1 : token === "quote" ? 2 : -1;
      if (index >= 0) path = absolute(job.images[index] ?? null);
    } else if (!/^https?:\/\//.test(block.src)) {
      path = absolute(block.src);
    }
    return { kind: "image" as const, alt: block.alt, path };
  });
  const expectedImages = bodyBlocks.filter(
    (block) => block.kind === "image" && block.path,
  ).length;
  return `
const job = ${JSON.stringify({
    title: job.title,
    blocks: bodyBlocks,
    cover,
    coverName,
    expectedImages,
    collectionName: job.collectionName,
    collectionDescription: job.collectionDescription,
    author: process.env.WECHAT_MP_AUTHOR || "",
  })};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
${wechatPageHelperSource()}
let task;
try {
${spaceOwnershipSource({
  space: SPACE_WECHAT_MP,
  emit: "emit",
  actionLabel: "发公众号",
  skipKind: "manual",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_WECHAT_MP,
  role: "publish",
  source: "publish:wechat_mp",
  registryFile: tabRegistryFor(SPACE_WECHAT_MP),
  maxTabs: TAB_LIMIT,
})}

  // 上一条还没发完时不要覆盖。只看有没有人写过的编辑页。
  if (entry && entry.ownership === "agentDelegatedToUser") {
    const tabs = await task.tabs();
    for (const tab of tabs) {
      if (!(tab.url || "").includes("appmsg_edit")) continue;
      const page = tab.label ? task.page(tab.label) : await task.adopt(tab.page);
      const busy = await page.evaluate(() => {
        const editors = [...document.querySelectorAll("div.ProseMirror")];
        if (editors.length < 2) return false;
        const title = (editors[0].innerText || "").trim();
        const body = (editors[1].innerText || "").trim();
        return title.length > 0 || body.length > 20;
      }).catch(() => false);
      if (busy) {
        await th.handOff();
        emit({ ok: false, manual: true, message: "上一次的公众号编辑页还没处理完，先发完或关掉它，再发这一条。" });
        process.exit(0);
      }
    }
  }

  const home = (
    await th.acquire({ url: "https://mp.weixin.qq.com/", role: "readonly" })
  ).page;
  await home.goto("https://mp.weixin.qq.com/", { timeout: 60000 });
  await home.waitForLoadState("load").catch(() => {});
  const homeUrl = await home.url();
  if (!/token=\\d+/.test(homeUrl)) {
    await th.handOff();
    emit({ ok: false, manual: true, message: "公众号登录态失效了，先运行 npm run media:login 扫码，再发。" });
    process.exit(0);
  }

  const popupPromise = home.waitForEvent("popup", { timeout: 20000 }).catch(() => null);
  await home.click('text="文章"', { label: "新建文章" });
  let editor = await popupPromise;
  if (!editor) {
    await home.waitForTimeout(2000);
    const tabs = await task.tabs();
    const found = tabs.find((tab) => (tab.url || "").includes("appmsg_edit"));
    if (found) editor = found.label ? task.page(found.label) : await task.adopt(found.page);
  }
  if (!editor) {
    await th.handOff();
    emit({ ok: false, manual: true, message: "没打开公众号编辑器，页面可能改版了，请手动新建一篇。" });
    process.exit(0);
  }
  th.track(editor, "publish");
  await editor.waitForLoadState("load").catch(() => {});
  await editor.waitForSelector("css=div.ProseMirror >> nth=1", { state: "visible", timeout: 30000 });

  await editor.click("css=div.ProseMirror >> nth=0", { label: "聚焦标题" });
  await editor.keyboard.insertText(job.title);
  await editor.waitForTimeout(500);

  // 每个文本段单独粘贴、每张图走编辑器自己的「图片 → 本地上传」，
  // 插图落在光标处，所以严格按正文顺序处理；不在正文里留占位文字。
  const focusBodyEnd = async () => {
    await editor.click("css=div.ProseMirror >> nth=1", { label: "聚焦正文" });
    await editor.keyboard.press("Control+End");
  };
  const countBodyImages = async () =>
    editor.evaluate(() => {
      const body = document.querySelectorAll("div.ProseMirror")[1];
      if (!body) return 0;
      return [...body.querySelectorAll("img")].filter(
        (img) => !/ProseMirror-separator/.test(String(img.className)),
      ).length;
    });

  const insertBodyImage = async (block) => {
    if (!block.path) {
      await th.handOff();
      emit({
        ok: false,
        manual: true,
        message:
          "正文里的「" + block.alt + "」没有对应的本地图片，请先给公众号文案补图再发。",
      });
      process.exit(0);
    }
    await focusBodyEnd();

    const menuVisible = await editor.evaluate(() => {
      const item = document.querySelector(".tpl_dropdown_menu_item.js_img_from_local");
      if (!item) return false;
      const rect = item.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    if (!menuVisible) {
      await editor.click("css=.jsInsertIcon.img", { label: "打开图片菜单" });
      await editor.waitForTimeout(400);
    }
    // 点「本地上传」打开的是图片库弹窗，不是系统文件选择框；
    // 直接给弹窗里的隐藏 input 塞文件，避免被 <label> 拦截。
    await editor.click("css=.js_img_from_local", { label: "本地上传图片" });
    await editor.waitForSelector(
      "css=.weui-desktop-dialog_img-picker input[type=file]",
      { state: "attached", timeout: 20000 },
    );

    const fileName = block.path.split("/").pop() || "";
    const baseName = fileName.replace(/\\.[a-zA-Z0-9]+$/, "");
    const pickUploaded = async () =>
      editor.evaluate((name) => {
        const items = [
          ...document.querySelectorAll(
            ".weui-desktop-dialog_img-picker .weui-desktop-img-picker__item",
          ),
        ];
        const item = items.find((entry) => {
          const label = entry.querySelector(".weui-desktop-img-picker__img-title");
          return (label ? label.textContent || "" : "").trim().includes(name);
        });
        if (!item) return false;
        if (!/selected/.test(String(item.className))) item.click();
        return true;
      }, baseName);

    // 图片库可能已经有同名图，先选旧的；没有才上传，避免重复占空间。
    if (!(await pickUploaded())) {
      await editor.setInputFiles(
        "css=.weui-desktop-dialog_img-picker input[type=file]",
        block.path,
      );
      await editor.waitForFunction(
        (name) => {
          const items = [
            ...document.querySelectorAll(
              ".weui-desktop-dialog_img-picker .weui-desktop-img-picker__item",
            ),
          ];
          return items.some((entry) => {
            const label = entry.querySelector(".weui-desktop-img-picker__img-title");
            return (label ? label.textContent || "" : "").trim().includes(name);
          });
        },
        baseName,
        { timeout: 60000 },
      );
      await pickUploaded();
    }

    await editor.waitForFunction(() => {
      const buttons = [
        ...document.querySelectorAll(
          ".weui-desktop-dialog_img-picker button.weui-desktop-btn_primary",
        ),
      ];
      return buttons.some((el) => {
        const rect = el.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          getComputedStyle(el).visibility !== "hidden" &&
          !/disabled/.test(String(el.className))
        );
      });
    }, undefined, { timeout: 20000 });

    // 弹窗里有两个「确定」：一个隐藏的模板按钮和一个可见按钮。
    // 选择器点不中可见的那个，直接取可见按钮中心点一下。
    const confirmPoint = await editor.evaluate(() => {
      const buttons = [
        ...document.querySelectorAll(
          ".weui-desktop-dialog_img-picker button.weui-desktop-btn_primary",
        ),
      ];
      const button = buttons.find((el) => {
        const rect = el.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          getComputedStyle(el).visibility !== "hidden" &&
          !/disabled/.test(String(el.className))
        );
      });
      if (!button) return null;
      button.scrollIntoView({ block: "center" });
      const rect = button.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    if (!confirmPoint) {
      throw new Error("图片选择框没有可点的确定按钮");
    }
    const before = await countBodyImages();
    await editor.mouse.click(confirmPoint.x, confirmPoint.y, {
      label: "确定插入图片",
    });
    await editor.waitForFunction(
      (count) => {
        const dialog = document.querySelector(".weui-desktop-dialog_img-picker");
        const open = Boolean(dialog && dialog.getBoundingClientRect().width > 0);
        const body = document.querySelectorAll("div.ProseMirror")[1];
        const images = body
          ? [...body.querySelectorAll("img")].filter(
              (img) => !/ProseMirror-separator/.test(String(img.className)),
            ).length
          : 0;
        return !open && images > count;
      },
      before,
      { timeout: 30000 },
    );
    await editor.waitForTimeout(500);
  };

  for (const block of job.blocks) {
    if (block.kind === "text") {
      await focusBodyEnd();
      await editor.keyboard.paste({ text: block.plain, html: block.html });
      await editor.waitForTimeout(900);
    } else {
      await insertBodyImage(block);
    }
  }

  // 作者：只在配置了 WECHAT_MP_AUTHOR 且页面作者框为空时填；不猜、不覆盖。
  let authorDone = false;
  if (job.author) {
    try {
      authorDone = await editor.evaluate((author) => {
        const visible = (el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
        };
        const inputs = [...document.querySelectorAll("input")].filter(visible);
        const input = inputs.find((el) => /作者/.test(el.placeholder || "") || /作者/.test(el.getAttribute("aria-label") || ""));
        if (!input) return false;
        if ((input.value || "").trim()) return true;
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
        if (descriptor && descriptor.set) descriptor.set.call(input, author);
        else input.value = author;
        try {
          input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: author }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        } catch (error) {}
        return true;
      }, job.author);
      if (authorDone) {
        authorDone = await editor.evaluate((author) => {
          const input = [...document.querySelectorAll("input")].find((el) => /作者/.test(el.placeholder || "") || /作者/.test(el.getAttribute("aria-label") || ""));
          return Boolean(input && (input.value || "").includes(author));
        }, job.author);
      }
    } catch (error) {
      authorDone = false;
    }
  }

  let coverDone = false;
  if (job.cover && job.coverName) {
    // 封面：图片库 → 选中 → 下一步 → 裁剪 → 确认。
    // 真实页面里「下一步」在未选中图片时是 disabled，点早了不生效；
    // 裁剪页的「确认」要等裁剪图加载完才可见。这里每一步都先等状态，
    // 任何一步找不到就跳过封面继续填正文，不让封面把整篇卡死。
    const readCoverPicker = () => editor.evaluate(() => {
      const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")].filter((dialog) => {
        const rect = dialog.getBoundingClientRect();
        const style = getComputedStyle(dialog);
        return (
          rect.width > 100 &&
          rect.height > 100 &&
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          (dialog.querySelector(".weui-desktop-dialog__title")?.innerText || "").trim() === "选择图片"
        );
      });
      const dialog = dialogs[dialogs.length - 1];
      if (!dialog) return { items: [], nextEnabled: false };
      const items = [...dialog.querySelectorAll(".weui-desktop-img-picker__item")].map((item) => {
        const label = item.querySelector(".weui-desktop-img-picker__img-title");
        const rect = item.getBoundingClientRect();
        return {
          title: (label ? label.textContent || "" : "").trim(),
          selected: /selected/.test(String(item.className)),
          visible: rect.width > 0 && rect.height > 0,
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
        };
      });
      const next = [...dialog.querySelectorAll("button")].find(
        (button) => (button.innerText || "").trim() === "下一步",
      );
      return {
        items,
        nextEnabled: Boolean(
          next && !next.disabled && !/disabled/.test(String(next.className)),
        ),
      };
    });

    const readCropButtons = () => editor.evaluate(() => {
      const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")].filter((dialog) => {
        const rect = dialog.getBoundingClientRect();
        const style = getComputedStyle(dialog);
        return (
          rect.width > 100 &&
          rect.height > 100 &&
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          (dialog.querySelector(".weui-desktop-dialog__title")?.innerText || "").trim() === "编辑封面"
        );
      });
      const dialog = dialogs[dialogs.length - 1];
      if (!dialog) return [];
      return [...dialog.querySelectorAll("button")].map((button) => {
        const rect = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        return {
          text: (button.innerText || "").trim(),
          visible:
            rect.width > 0 &&
            rect.height > 0 &&
            style.display !== "none" &&
            style.visibility !== "hidden",
          enabled: !button.disabled && !/disabled/.test(String(button.className)),
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
        };
      });
    });

    const setCover = async () => {
      const point = await editor.evaluate(() => {
        const el = document.querySelector(".js_cover_btn_area");
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const rect = el.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      if (!point) return false;
      await editor.mouse.click(point.x, point.y, { label: "选择封面" });

      const linkReady = await editor
        .waitForSelector('loc=role:link[name="从图片库选择"]', {
          state: "visible",
          timeout: 8000,
        })
        .then(() => true)
        .catch(() => false);
      if (!linkReady) return false;
      await editor.click('loc=role:link[name="从图片库选择"]', { label: "打开图片库" });

      const itemsReady = await editor
        .waitForFunction(
          () => {
            const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")].filter((dialog) => {
              const rect = dialog.getBoundingClientRect();
              const style = getComputedStyle(dialog);
              return (
                rect.width > 100 &&
                rect.height > 100 &&
                style.display !== "none" &&
                style.visibility !== "hidden" &&
                (dialog.querySelector(".weui-desktop-dialog__title")?.innerText || "").trim() === "选择图片"
              );
            });
            const dialog = dialogs[dialogs.length - 1];
            return Boolean(
              dialog && dialog.querySelectorAll(".weui-desktop-img-picker__item").length > 0,
            );
          },
          undefined,
          { timeout: 15000 },
        )
        .then(() => true)
        .catch(() => false);
      if (!itemsReady) return false;

      let picker = await readCoverPicker();
      let index = pickWechatImageIndex(
        picker.items.map((item) => item.title),
        job.coverName,
      );
      if (index < 0) {
        // 图片库没有同名图才上传；只给当前可见弹窗里的 input 挂唯一标记，
        // 避免点到正文图片选择框遗留的隐藏 input。
        const uploadReady = await editor.evaluate(() => {
          const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")].filter((dialog) => {
            const rect = dialog.getBoundingClientRect();
            const style = getComputedStyle(dialog);
            return (
              rect.width > 100 &&
              rect.height > 100 &&
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              (dialog.querySelector(".weui-desktop-dialog__title")?.innerText || "").trim() === "选择图片"
            );
          });
          const dialog = dialogs[dialogs.length - 1];
          const input = dialog ? dialog.querySelector("input[type=file]") : null;
          if (!input) return false;
          input.setAttribute("data-media-cover-upload", "1");
          return true;
        });
        if (!uploadReady) return false;
        await editor.setInputFiles('css=input[data-media-cover-upload="1"]', job.cover);
        const appeared = await editor
          .waitForFunction(
            (name) => {
              const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")].filter((dialog) => {
                const rect = dialog.getBoundingClientRect();
                const style = getComputedStyle(dialog);
                return (
                  rect.width > 100 &&
                  rect.height > 100 &&
                  style.display !== "none" &&
                  style.visibility !== "hidden" &&
                  (dialog.querySelector(".weui-desktop-dialog__title")?.innerText || "").trim() === "选择图片"
                );
              });
              const dialog = dialogs[dialogs.length - 1];
              return Boolean(
                dialog &&
                  [...dialog.querySelectorAll(".weui-desktop-img-picker__img-title")].some(
                    (el) => (el.textContent || "").trim() === name,
                  ),
              );
            },
            job.coverName,
            { timeout: 60000 },
          )
          .then(() => true)
          .catch(() => false);
        if (!appeared) return false;
        picker = await readCoverPicker();
        index = pickWechatImageIndex(
          picker.items.map((item) => item.title),
          job.coverName,
        );
      }
      const chosen = picker.items[index];
      if (index < 0 || !chosen || !chosen.visible) return false;
      if (!chosen.selected) {
        await editor.mouse.click(chosen.x, chosen.y, { label: "选中封面图" });
      }

      // 等选中态生效、下一步真正可点，再点，避免点 disabled 按钮空转。
      const selectedReady = await editor
        .waitForFunction(
          () => {
            const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")].filter((dialog) => {
              const rect = dialog.getBoundingClientRect();
              const style = getComputedStyle(dialog);
              return (
                rect.width > 100 &&
                rect.height > 100 &&
                style.display !== "none" &&
                style.visibility !== "hidden" &&
                (dialog.querySelector(".weui-desktop-dialog__title")?.innerText || "").trim() === "选择图片"
              );
            });
            const dialog = dialogs[dialogs.length - 1];
            if (!dialog) return false;
            const selected = [...dialog.querySelectorAll(".weui-desktop-img-picker__item")].some(
              (item) => /selected/.test(String(item.className)),
            );
            const next = [...dialog.querySelectorAll("button")].find(
              (button) => (button.innerText || "").trim() === "下一步",
            );
            return (
              selected &&
              Boolean(next) &&
              !next.disabled &&
              !/disabled/.test(String(next.className))
            );
          },
          undefined,
          { timeout: 8000 },
        )
        .then(() => true)
        .catch(() => false);
      if (!selectedReady) return false;
      await editor.click('loc=role:button[name="下一步"]', { label: "进入封面裁剪" });

      // 裁剪页的「确认」在图片加载后才可见。短轮询，找不到就跳过封面。
      let confirmButton = null;
      const confirmDeadline = Date.now() + 15000;
      while (Date.now() < confirmDeadline) {
        const buttons = await readCropButtons();
        const confirmIndex = pickWechatConfirmButton(buttons);
        if (confirmIndex !== null) {
          confirmButton = buttons[confirmIndex];
          break;
        }
        await editor.waitForTimeout(300);
      }
      if (!confirmButton) return false;
      await editor.mouse.click(confirmButton.x, confirmButton.y, { label: "确认封面" });

      return editor
        .waitForFunction(
          () => {
            const el = document.querySelector(".js_cover_preview_new");
            return Boolean(el && el.getBoundingClientRect().width > 50);
          },
          undefined,
          { timeout: 15000 },
        )
        .then(() => true)
        .catch(() => false);
    };

    try {
      coverDone = await setCover();
    } catch {
      coverDone = false;
    }
    if (!coverDone) {
      // 关掉可能还开着的封面弹窗，别挡住后面的合集和最终检查。
      await editor.evaluate(() => {
        const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")].filter((dialog) => {
          const rect = dialog.getBoundingClientRect();
          const style = getComputedStyle(dialog);
          if (
            rect.width < 100 ||
            rect.height < 100 ||
            style.display === "none" ||
            style.visibility === "hidden"
          ) {
            return false;
          }
          const title = (dialog.querySelector(".weui-desktop-dialog__title")?.innerText || "").trim();
          return title === "选择图片" || title === "编辑封面";
        });
        const target = dialogs[dialogs.length - 1];
        const close = target ? target.querySelector(".weui-desktop-dialog__close-btn") : null;
        if (close) close.click();
      }).catch(() => {});
      await editor.waitForTimeout(400);
    }
  }

  // 合集：右侧「合集」里选择同名合集；没有就新开标签页创建，再回来选中。
  // 选择框里有两个「确定」类似的按钮时，只点可见且可用的那个。
  const collectionName = job.collectionName ? String(job.collectionName).trim() : "";
  let collectionDone = collectionName.length === 0;
  if (collectionName) {
    const openTags = async () => {
      const point = await editor.evaluate(() => {
        const el = document.querySelector("#js_article_tags_area");
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const rect = el.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 10) return null;
        return { x: rect.x + Math.min(180, rect.width / 2), y: rect.y + rect.height / 2 };
      });
      if (!point) return false;
      await editor.mouse.click(point.x, point.y, { label: "打开合集选择" });
      await editor.waitForFunction(() => {
        return [...document.querySelectorAll(".weui-desktop-dialog")].some((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 100 && rect.height > 100 && style.display !== "none" && style.visibility !== "hidden" && Boolean(el.querySelector('input[placeholder="请选择合集"]'));
        });
      }, undefined, { timeout: 15000 });
      return true;
    };

    const pickCollection = async (wanted) => {
      const inputPoint = await editor.evaluate(() => {
        const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")];
        const dialog = dialogs.find((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 100 && rect.height > 100 && style.display !== "none" && style.visibility !== "hidden" && Boolean(el.querySelector('input[placeholder="请选择合集"]'));
        });
        const input = dialog ? dialog.querySelector('input[placeholder="请选择合集"]') : null;
        if (!input) return null;
        input.scrollIntoView({ block: "center" });
        const rect = input.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      if (!inputPoint) return false;
      await editor.mouse.click(inputPoint.x, inputPoint.y, { label: "展开合集选项" });
      await editor.waitForTimeout(600);
      const optionPoint = await editor.evaluate((name) => {
        const options = [...document.querySelectorAll("li.select-opt-li")].filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        const exact = options.find((el) => (el.innerText || "").trim() === name);
        const loose = options.find((el) => (el.innerText || "").trim().startsWith(name));
        const option = exact || loose;
        if (!option) return null;
        option.scrollIntoView({ block: "center" });
        const rect = option.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      }, wanted);
      if (!optionPoint) return false;
      await editor.mouse.click(optionPoint.x, optionPoint.y, { label: "选中合集" });
      await editor.waitForTimeout(600);

      const confirmButtons = await editor.evaluate(() => {
        const dialogs = [...document.querySelectorAll(".weui-desktop-dialog")];
        const dialog = dialogs.find((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 100 && rect.height > 100 && style.display !== "none" && style.visibility !== "hidden" && Boolean(el.querySelector('input[placeholder="请选择合集"]'));
        });
        if (!dialog) return [];
        return [...dialog.querySelectorAll("button.weui-desktop-btn_primary")].map((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return {
            text: (el.innerText || "").trim(),
            visible: rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden",
            enabled: !el.disabled && !/disabled/.test(String(el.className)),
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2,
          };
        });
      });
      const confirmIndex = pickWechatConfirmButton(confirmButtons);
      if (confirmIndex === null) return false;
      const confirmPoint = confirmButtons[confirmIndex];
      await editor.mouse.click(confirmPoint.x, confirmPoint.y, { label: "确认合集" });
      await editor.waitForFunction(() => {
        return ![...document.querySelectorAll(".weui-desktop-dialog")].some((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 100 && rect.height > 100 && style.display !== "none" && style.visibility !== "hidden" && Boolean(el.querySelector('input[placeholder="请选择合集"]'));
        });
      }, undefined, { timeout: 15000 }).catch(() => {});
      return true;
    };

    const rowHasCollection = async (wanted) => editor.evaluate((name) => {
      const area = document.querySelector("#js_article_tags_area");
      return Boolean(area && (area.innerText || "").includes(name));
    }, wanted);

    const openCreate = async () => {
      const point = await editor.evaluate(() => {
        const links = [...document.querySelectorAll(".weui-desktop-dialog .to-create")].filter((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
        });
        const link = links.find((el) => (el.innerText || "").trim().includes("创建新合集")) || links[0];
        if (!link) return null;
        link.scrollIntoView({ block: "center" });
        const rect = link.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      if (!point) return null;
      const popupPromise = editor.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
      await editor.mouse.click(point.x, point.y, { label: "创建新合集" });
      let createPage = await popupPromise;
      if (!createPage) {
        await editor.waitForTimeout(2000);
        const tabs = await task.tabs();
        const found = tabs.find((tab) => (tab.url || "").includes("appmsgalbummgr"));
        if (found) createPage = found.label ? task.page(found.label) : await task.adopt(found.page);
      }
      return createPage || null;
    };

    const fillCreate = async (createPage, name, description) => {
      await createPage.waitForLoadState("load").catch(() => {});
      await createPage.waitForSelector('css=input[placeholder="填写名称"]', { state: "visible", timeout: 20000 });
      await createPage.click('css=input[placeholder="填写名称"]');
      await createPage.keyboard.insertText(name);
      await createPage.waitForTimeout(400);
      if (description) {
        const hasDesc = await createPage.evaluate(() => Boolean(document.querySelector('textarea[placeholder="填写简介"]')));
        if (hasDesc) {
          await createPage.click('css=textarea[placeholder="填写简介"]');
          await createPage.keyboard.insertText(String(description).slice(0, 50));
          await createPage.waitForTimeout(300);
        }
      }
      const publishPoint = await createPage.evaluate(() => {
        const buttons = [...document.querySelectorAll("button")];
        const button = buttons.find((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return (el.innerText || "").trim() === "发布" && rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && !el.disabled;
        });
        if (!button) return null;
        button.scrollIntoView({ block: "center" });
        const rect = button.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      if (!publishPoint) return false;
      await createPage.mouse.click(publishPoint.x, publishPoint.y, { label: "创建合集" });
      await createPage.waitForTimeout(3000);
      return true;
    };

    try {
      await openTags();
      let picked = await pickCollection(collectionName);
      if (picked) {
        collectionDone = await rowHasCollection(collectionName);
      }
      if (!collectionDone) {
        // 选项里没有：关掉下拉，走「创建新合集」。
        await editor.keyboard.press("Escape").catch(() => {});
        await editor.waitForTimeout(400);
        const createPage = await openCreate();
        if (createPage) {
          const created = await fillCreate(createPage, collectionName, job.collectionDescription);
          await createPage.close().catch(() => {});
          if (created) {
            await editor.waitForTimeout(1500);
            await openTags().catch(() => {});
            picked = await pickCollection(collectionName);
            if (picked) collectionDone = await rowHasCollection(collectionName);
          }
        }
      }
    } catch (error) {
      collectionDone = false;
    }
    if (!collectionDone) {
      await editor.keyboard.press("Escape").catch(() => {});
    }
  }

  const filled = await editor.evaluate((collectionName) => {
    const editors = [...document.querySelectorAll("div.ProseMirror")];
    const title = editors[0] ? (editors[0].innerText || "").trim() : "";
    const body = editors[1] ? (editors[1].innerText || "").trim() : "";
    const cover = document.querySelector(".js_cover_preview_new");
    const chip = document.querySelector(".md-chip-wrap");
    const publish = [...document.querySelectorAll("button")].find(
      (el) => (el.innerText || "").trim() === "发表",
    );
    const publishRect = publish ? publish.getBoundingClientRect() : null;
    const editBody = editors[1];
    const tagsArea = document.querySelector("#js_article_tags_area");
    return {
      titleLength: title.length,
      bodyLength: body.length,
      cover: Boolean(cover && cover.getBoundingClientRect().width > 50),
      collection: collectionName
        ? Boolean(tagsArea && (tagsArea.innerText || "").includes(collectionName))
        : true,
      markdownResidue: /(^|\\n)\\s*#{1,6}\\s|\\*\\*|(^|\\n)\\s*[-*+]\\s+\\[[ xX]\\]|[□■▪☐☑]/.test(body),
      markdownChip: Boolean(chip && getComputedStyle(chip).display !== "none"),
      headings: editBody ? (editBody.innerHTML.match(/<h2/g) || []).length : 0,
      bodyImages: editBody
        ? [...editBody.querySelectorAll("img")].filter(
            (img) => !/ProseMirror-separator/.test(String(img.className)),
          ).length
        : 0,
      publishButton: Boolean(
        publish &&
          publishRect &&
          publishRect.width > 0 &&
          publishRect.height > 0 &&
          !publish.disabled &&
          !/disabled/.test(String(publish.className)),
      ),
    };
  }, job.collectionName);

  // 内容管理结果：合集以右侧合集的读回状态为准；作者只认实际写进页面的值。
  const collectionSelected = collectionName.length > 0 && collectionDone && filled.collection === true;
  const coverFilled = coverDone && filled.cover === true;
  const filledFields = ["标题", "正文"];
  if (job.expectedImages > 0 && filled.bodyImages > 0) filledFields.push("正文配图");
  if (coverFilled) filledFields.push("封面");
  if (collectionSelected) filledFields.push("合集");
  if (authorDone) filledFields.push("作者");
  const missingFields = [];
  if (!coverFilled) missingFields.push("封面");
  if (collectionName.length > 0 && !collectionSelected) missingFields.push("合集");
  if (!authorDone) missingFields.push("作者");
  missingFields.push("原创声明");
  const contentManagement = {
    collectionName: collectionSelected ? collectionName : job.collectionName || null,
    collectionSelected,
    filledFields,
    missingFields,
    notes: [
      collectionSelected
        ? "合集已选：" + collectionName
        : collectionName
          ? "合集未选中：" + collectionName + "（可能没有合集权限或需要先声明原创）"
          : "合集缺失：这条文案没有可用的已登记合集",
      authorDone
        ? "作者已填：" + job.author
        : job.author
          ? "作者未填：页面里没有找到可写的作者框"
          : "作者：素材 / 设置里没有作者，留空",
      "原创声明：需要你本人确认，未自动勾选",
      "摘要：由公众号平台自动生成，未手填",
    ],
    topicCount: 0,
    topics: [],
    pageConfirmation:
      "合集：" + (collectionSelected ? collectionName : "未选") +
      "；作者：" + (authorDone ? job.author : "未填") +
      "；正文配图 " + filled.bodyImages + " / " + job.expectedImages +
      "；封面：" + (coverFilled ? "已设置" : "未设置"),
  };
  const cmHint = collectionSelected
    ? "合集已选：" + collectionName + "；已补：" + filledFields.join("、")
    : collectionName
      ? "合集未选中：" + collectionName
      : "合集缺失";
  const cmNote = cmHint + (missingFields.length > 0 ? "；留空：" + missingFields.join("、") : "");

  await th.handOff();
  if (filled.titleLength < 1 || filled.bodyLength < 10) {
    emit({ ok: false, manual: true, contentManagement, message: "标题或正文没填上（标题 " + filled.titleLength + " 字，正文 " + filled.bodyLength + " 字），请手动补一下。" });
  } else if (filled.markdownResidue || filled.markdownChip) {
    emit({ ok: false, manual: true, contentManagement, message: "正文里还有 Markdown 残留或编辑器弹出了「检测到 Markdown 语法」，先别点替换格式，请手动检查这一篇。" });
  } else if (filled.bodyImages < job.expectedImages) {
    emit({ ok: false, manual: true, contentManagement, message: "正文图只插入了 " + filled.bodyImages + " / " + job.expectedImages + " 张，请手动补齐再发。" });
  } else if (!coverFilled) {
    emit({ ok: true, manual: true, externalUrl: null, contentManagement, message: "标题、正文和 " + filled.bodyImages + " 张图已填好，封面没设置成功；" + cmNote + "。请手动选封面后点发表。" });
  } else if (collectionName.length > 0 && !collectionSelected) {
    emit({ ok: true, manual: true, externalUrl: null, contentManagement, message: "标题、正文、" + filled.bodyImages + " 张图和封面已填好，但合集「" + collectionName + "」没选上（可能没有合集权限或需要先声明原创）；" + cmNote + "。请手动加入合集后再发。" });
  } else if (!filled.publishButton) {
    emit({ ok: true, manual: true, externalUrl: null, contentManagement, message: "标题、正文、" + filled.bodyImages + " 张图" + (collectionSelected ? "和合集「" + collectionName + "」" : "") + "已填好，封面已设置；" + cmNote + "。但没找到可点的「发表」按钮，请手动检查页面。" });
  } else {
    emit({ ok: true, manual: true, externalUrl: null, contentManagement, message: "已填好标题 / 正文（" + filled.bodyImages + " 张图，小标题 " + filled.headings + " 个，正文无 Markdown 残留）/ 封面" + (collectionSelected ? " / 合集「" + collectionName + "」" : "") + "；" + cmNote + "。发表按钮可点，停在「发表」按钮前，请你在页面里点发表；发完回来点「登记已发布」填链接。" });
  }
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, message: "公众号页面填写失败：" + String(error).slice(0, 240) });
  process.exit(0);
}
`;
};

async function publishWechatMpPage(job: PublishJob): Promise<PublishResult> {
  const scriptPath = writeJobScript(job, WECHAT_PAGE_SCRIPT(job));
  const result = await egoRun(scriptPath);
  const parsed = parseEgoResult(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    proxy: result.proxy,
    message:
      `ego lite 没有返回结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

async function publishWechatMp(job: PublishJob): Promise<PublishResult> {
  // 草稿模式永远只做页面填写，停在「发表」前；即使配了官方 API 凭据，
  // 也不在 draft 工单里走 freepublish（ADR-131：公众号永远人工发表）。
  if (job.mode === "draft" || job.autoClick === false) {
    return publishWechatMpPage(job);
  }
  const appid = process.env.WECHAT_MP_APPID;
  const secret = process.env.WECHAT_MP_APPSECRET;
  if (!appid || !secret) {
    return publishWechatMpPage(job);
  }
  return publishWechatMpApi(job);
}

async function publishWechatMpApi(job: PublishJob): Promise<PublishResult> {
  const appid = process.env.WECHAT_MP_APPID ?? "";
  const secret = process.env.WECHAT_MP_APPSECRET ?? "";
  const author = process.env.WECHAT_MP_AUTHOR || "";
  const cover = absolute(job.coverPath);
  if (!cover || !existsSync(cover)) {
    return { ok: false, message: "公众号需要封面图，先给这一期填 coverPath" };
  }

  const token = await wechatApi<{ access_token?: string; errmsg?: string }>(
    `/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`,
  );
  if (!token.access_token) {
    return { ok: false, message: `公众号取 token 失败：${token.errmsg ?? "未知错误"}` };
  }
  const accessToken = token.access_token;

  const image = readFileSync(cover);
  const form = new FormData();
  form.append("media", new Blob([image]), "cover.jpg");
  const uploadResponse = await fetch(
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(accessToken)}&type=image`,
    { method: "POST", body: form, signal: AbortSignal.timeout(60_000) },
  );
  const upload = (await uploadResponse.json()) as { media_id?: string; errmsg?: string };
  if (!upload.media_id) {
    return { ok: false, message: `公众号上传封面失败：${upload.errmsg ?? "未知错误"}` };
  }

  const draftResponse = await fetch(
    `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        articles: [
          {
            title: job.title,
            author,
            digest: job.body.replace(/\s+/g, " ").slice(0, 120),
            content: markdownToWechatHtml(job.body),
            thumb_media_id: upload.media_id,
            need_open_comment: 0,
            only_fans_can_comment: 0,
          },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  const draft = (await draftResponse.json()) as { media_id?: string; errmsg?: string };
  if (!draft.media_id) {
    return { ok: false, message: `公众号建草稿失败：${draft.errmsg ?? "未知错误"}` };
  }

  const publishResponse = await fetch(
    `https://api.weixin.qq.com/cgi-bin/freepublish/submit?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ media_id: draft.media_id }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  const published = (await publishResponse.json()) as {
    publish_id?: string;
    errcode?: number;
    errmsg?: string;
  };
  if (!published.publish_id) {
    return {
      ok: false,
      message: `公众号提交发布失败：${published.errmsg ?? `errcode ${published.errcode}`}`,
    };
  }
  return {
    ok: true,
    externalUrl: null,
    message: `已提交公众号发布，publish_id ${published.publish_id}`,
  };
}

/* ---------------- 只读评论采集（P0-4 / ADR-074） ---------------- */

/** 只接受小红书公开笔记链接；别的一律拒绝，避免把桥接当通用浏览器。 */
function readXhsNoteUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "www.xiaohongshu.com" && host !== "xiaohongshu.com") return null;
  if (!/^\/(explore|discovery\/item)\/[A-Za-z0-9]+/.test(url.pathname)) return null;
  url.hash = "";
  return url.toString();
}

const XHS_COMMENT_SCRIPT = (
  works: { id: string; url: string }[],
  maxComments: number,
  minGapMs: number,
) => `
const works = ${JSON.stringify(works)};
const maxComments = ${maxComments};
const minGapMs = ${minGapMs};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: SPACE_XIAOHONGSHU,
  emit: "emit",
  actionLabel: "读评论",
  skipKind: "skipped",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_XIAOHONGSHU,
  role: "readonly",
  source: "comments:xiaohongshu",
  registryFile: tabRegistryFor(SPACE_XIAOHONGSHU),
  maxTabs: TAB_LIMIT,
})}

  const page = (
    await th.acquire({ host: "www.xiaohongshu.com", role: "readonly" })
  ).page;
  const comments = [];
  const seen = new Set();
  let worksScanned = 0;
  let failedWorks = 0;
  let loginRequired = false;
  let profileUrl = null;

  const loginVisible = async () => {
    const current = await page.url();
    if (/\\/login|passport|website-login/i.test(current)) return true;
    return page.evaluate(() =>
      Boolean(document.querySelector(
        '.login-modal, [class*="login-modal"], [class*="login-container"], [class*="loginDialog"]',
      )),
    );
  };

  const findOwnProfile = async () =>
    page.evaluate(() => {
      const me = [...document.querySelectorAll("a")].find(
        (a) => (a.textContent || "").trim() === "我" && a.href.includes("/user/profile/"),
      );
      return me ? me.href : null;
    });

  for (let i = 0; i < works.length && comments.length < maxComments; i += 1) {
    const work = works[i];
    const noteId = (work.url.match(/\\/(?:explore|discovery\\/item)\\/([A-Za-z0-9]+)/) || [])[1];
    try {
      // 现在直接打开笔记链接会 404（缺 xsec_token），先从自己的主页点进去拿有效链接。
      if (!profileUrl) {
        await page.goto("https://www.xiaohongshu.com/explore", { timeout: 60000 }).catch(() => {});
        await page.waitForLoadState("load").catch(() => {});
        if (await loginVisible()) {
          loginRequired = true;
          break;
        }
        profileUrl = await findOwnProfile();
        if (!profileUrl) {
          loginRequired = true;
          break;
        }
      }
      if (!noteId) {
        failedWorks += 1;
        continue;
      }
      await page.goto(profileUrl, { timeout: 60000 });
      await page.waitForLoadState("load").catch(() => {});
      await page.waitForTimeout(1200);
      if (await loginVisible()) {
        loginRequired = true;
        break;
      }
      let box = null;
      for (let round = 0; round < 5 && !box; round += 1) {
        box = await page.evaluate((id) => {
          const anchor = [...document.querySelectorAll("a[href*='" + id + "']")].find((a) =>
            /\\/(explore|discovery\\/item)\\//.test(a.getAttribute("href") || ""),
          );
          const item = anchor ? anchor.closest("section.note-item, .note-item") || anchor : null;
          if (!item) return null;
          item.scrollIntoView({ block: "center" });
          const rect = item.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return null;
          return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }, noteId);
        if (!box) {
          await page.evaluate(() => window.scrollBy(0, Math.max(600, window.innerHeight)));
          await page.waitForTimeout(900);
        }
      }
      if (!box) {
        failedWorks += 1;
        continue;
      }
      // 从自己的主页点开笔记：只打开阅读，不点赞、不回复、不关注。
      await page.mouse.click(box.x, box.y, { label: "打开自己的笔记" });
      await page.waitForTimeout(3000);
      const current = await page.url();
      const blocked = await page.evaluate(() =>
        /当前笔记暂时无法浏览|你访问的页面不见了|笔记不存在/.test(document.body.innerText || ""),
      );
      if (blocked || /\\/404/.test(current)) {
        failedWorks += 1;
        continue;
      }
      if (await loginVisible()) {
        loginRequired = true;
        break;
      }
      // 只滚动加载，不点任何按钮。
      for (let round = 0; round < 3; round += 1) {
        await page.evaluate(() => {
          const el = document.querySelector(".note-scroller") || document.scrollingElement;
          if (el) el.scrollTo(0, el.scrollHeight);
        });
        await page.waitForTimeout(700);
      }
      const texts = await page.evaluate(() =>
        [...document.querySelectorAll(".comment-item")]
          .map((el) => {
            const content = el.querySelector(".content .note-text") || el.querySelector(".content");
            return (content?.innerText || content?.textContent || "").trim();
          })
          .filter((text) => text.length >= 2 && text.length <= 200),
      );
      worksScanned += 1;
      for (const text of texts) {
        if (comments.length >= maxComments) break;
        if (seen.has(text)) continue;
        seen.add(text);
        comments.push({ text, work: work.id });
      }
    } catch {
      failedWorks += 1;
    }
    if (i < works.length - 1 && comments.length < maxComments) {
      await page.waitForTimeout(minGapMs);
    }
  }

  await th.finish({ keep: "all" });
  if (loginRequired) {
    emit({ ok: false, skipped: true, message: "小红书登录态失效了，先运行 npm run media:login 扫码，再读评论。" });
  } else if (worksScanned === 0) {
    emit({ ok: false, skipped: true, message: "这几条作品都没能打开，先检查链接或平台改版。" });
  } else {
    emit({
      ok: true,
      comments,
      worksScanned,
      message: failedWorks > 0 ? "有 " + failedWorks + " 条作品没打开，已跳过。" : undefined,
    });
  }
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, message: "读取评论失败：" + String(error).slice(0, 240) });
  process.exit(0);
}
`;

async function collectXiaohongshuComments(job: CommentCollectJob): Promise<CommentCollectResult> {
  const scriptPath = writeNamedScript(
    `comments-${Date.now()}`,
    XHS_COMMENT_SCRIPT(job.works, job.maxComments, job.minGapMs),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<CommentCollectResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    // 代理不可用不是「读到 0 条」，按 skipped 退避，别消耗当天的读取额度。
    skipped: result.proxy === "unavailable",
    proxy: result.proxy,
    message:
      `ego lite 没有返回评论结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 只读作品数据采集（ADR-084） ---------------- */

/**
 * 只读自己已发布的小红书笔记公开页，读点赞 / 收藏 / 评论数。
 * 浏览能读到就读，读不到返回 null，不猜；分享与涨粉不在公开页读。
 * 不点赞、不收藏、不评论、不关注，只滚动与读取。
 */
const METRICS_SCRIPT = (works: { id: string; url: string }[], minGapMs: number) => `
const works = ${JSON.stringify(works)};
const minGapMs = ${minGapMs};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: SPACE_XIAOHONGSHU,
  emit: "emit",
  actionLabel: "读作品数据",
  skipKind: "skipped",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_XIAOHONGSHU,
  role: "readonly",
  source: "metrics:xiaohongshu",
  registryFile: tabRegistryFor(SPACE_XIAOHONGSHU),
  maxTabs: TAB_LIMIT,
})}

  const page = (
    await th.acquire({ host: "www.xiaohongshu.com", role: "readonly" })
  ).page;
  const results = [];
  let profileUrl = null;
  let loginRequired = false;

  const loginVisible = async () => {
    const current = await page.url();
    if (/\\/login|passport|website-login/i.test(current)) return true;
    return page.evaluate(() =>
      Boolean(document.querySelector(
        '.login-modal, [class*="login-modal"], [class*="login-container"], [class*="loginDialog"]',
      )),
    );
  };

  const findOwnProfile = async () =>
    page.evaluate(() => {
      const me = [...document.querySelectorAll("a")].find(
        (a) => (a.textContent || "").trim() === "我" && a.href.includes("/user/profile/"),
      );
      return me ? me.href : null;
    });

  for (let i = 0; i < works.length; i += 1) {
    const work = works[i];
    const noteId = (work.url.match(/\\/(?:explore|discovery\\/item)\\/([A-Za-z0-9]+)/) || [])[1];
    if (loginRequired) {
      results.push({ id: work.id, status: "skipped", reason: "小红书登录态失效了" });
      continue;
    }
    try {
      // 直接打开笔记链接缺 xsec_token 会 404，先从自己的主页点进去。
      if (!profileUrl) {
        await page.goto("https://www.xiaohongshu.com/explore", { timeout: 60000 }).catch(() => {});
        await page.waitForLoadState("load").catch(() => {});
        if (await loginVisible()) {
          loginRequired = true;
          results.push({ id: work.id, status: "skipped", reason: "小红书登录态失效了，先运行 npm run media:login 扫码" });
          continue;
        }
        profileUrl = await findOwnProfile();
        if (!profileUrl) {
          loginRequired = true;
          results.push({ id: work.id, status: "skipped", reason: "找不到自己的主页，可能登录态失效了" });
          continue;
        }
      }
      if (!noteId) {
        results.push({ id: work.id, status: "skipped", reason: "作品链接里没有笔记 ID" });
        continue;
      }
      await page.goto(profileUrl, { timeout: 60000 });
      await page.waitForLoadState("load").catch(() => {});
      await page.waitForTimeout(1200);
      if (await loginVisible()) {
        loginRequired = true;
        results.push({ id: work.id, status: "skipped", reason: "小红书登录态失效了" });
        continue;
      }
      let box = null;
      for (let round = 0; round < 5 && !box; round += 1) {
        box = await page.evaluate((id) => {
          const anchor = [...document.querySelectorAll("a[href*='" + id + "']")].find((a) =>
            /\\/(explore|discovery\\/item)\\//.test(a.getAttribute("href") || ""),
          );
          const item = anchor ? anchor.closest("section.note-item, .note-item") || anchor : null;
          if (!item) return null;
          item.scrollIntoView({ block: "center" });
          const rect = item.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return null;
          return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }, noteId);
        if (!box) {
          await page.evaluate(() => window.scrollBy(0, Math.max(600, window.innerHeight)));
          await page.waitForTimeout(900);
        }
      }
      if (!box) {
        results.push({ id: work.id, status: "skipped", reason: "自己的主页上找不到这条作品（可能改版或已删除）" });
        continue;
      }
      // 只打开阅读，不点赞、不收藏、不评论、不关注。
      await page.mouse.click(box.x, box.y, { label: "打开自己的笔记" });
      await page.waitForTimeout(3000);
      const current = await page.url();
      const blocked = await page.evaluate(() =>
        /当前笔记暂时无法浏览|你访问的页面不见了|笔记不存在/.test(document.body.innerText || ""),
      );
      if (blocked || /\\/404/.test(current)) {
        results.push({ id: work.id, status: "skipped", reason: "笔记打不开（可能已删除或需要验证）" });
        continue;
      }
      if (await loginVisible()) {
        loginRequired = true;
        results.push({ id: work.id, status: "skipped", reason: "小红书登录态失效了" });
        continue;
      }
      await page.waitForTimeout(1200);
      const counts = await page.evaluate(() => {
        const read = (selectors) => {
          for (const selector of selectors) {
            let el = null;
            try {
              el = document.querySelector(selector);
            } catch {
              el = null;
            }
            if (el) return (el.innerText || el.textContent || "").trim();
          }
          return null;
        };
        const parse = (text) => {
          if (text === null) return null;
          const cleaned = String(text).replace(/\\s+/g, "").replace(/,/g, "");
          if (!cleaned) return 0;
          if (/^(赞|点赞|收藏|评论|分享)$/.test(cleaned)) return 0;
          const match = cleaned.match(/([\\d.]+)\\s*([万亿wW])?/);
          if (!match) return null;
          let value = Number(match[1]);
          if (!Number.isFinite(value)) return null;
          if (match[2] === "万" || match[2] === "w" || match[2] === "W") value *= 10000;
          if (match[2] === "亿") value *= 100000000;
          return Math.max(0, Math.round(value));
        };

        const likes = parse(read([
          ".engage-bar .like-wrapper .count",
          ".interact-container .like-wrapper .count",
          ".like-wrapper .count",
          '[class*="like-wrapper"] .count',
          ".like-detail .count",
        ]));
        const collects = parse(read([
          ".engage-bar .collect-wrapper .count",
          ".interact-container .collect-wrapper .count",
          ".collect-wrapper .count",
          '[class*="collect-wrapper"] .count',
        ]));
        const comments = parse(read([
          ".engage-bar .chat-wrapper .count",
          ".interact-container .chat-wrapper .count",
          ".chat-wrapper .count",
          ".comment-wrapper .count",
          '[class*="chat-wrapper"] .count',
        ]));

        let views = parse(read([".view-count", '[class*="view-count"]']));
        if (views === null) {
          const text = document.body.innerText || "";
          const match = text.match(/([\\d.]+)\\s*([万亿])?\\s*(?:次)?浏览/);
          if (match) {
            let value = Number(match[1]);
            if (match[2] === "万") value *= 10000;
            if (match[2] === "亿") value *= 100000000;
            views = Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
          }
        }
        return { likes, collects, comments, views };
      });

      if (counts.likes === null && counts.collects === null && counts.comments === null) {
        results.push({ id: work.id, status: "skipped", reason: "页面没有读到点赞 / 收藏 / 评论数（可能改版）" });
      } else {
        results.push({
          id: work.id,
          status: "ok",
          likes: counts.likes,
          collects: counts.collects,
          comments: counts.comments,
          views: counts.views,
          shares: null,
        });
      }
    } catch (error) {
      results.push({
        id: work.id,
        status: "failed",
        reason: "读取作品数据失败：" + String(error).slice(0, 160),
      });
    }
    if (i < works.length - 1) await page.waitForTimeout(minGapMs);
  }

  await th.finish({ keep: "all" });
  if (results.length === 0) {
    emit({ ok: false, skipped: true, message: loginRequired ? "小红书登录态失效了" : "没有读到作品数据" });
  } else {
    emit({ ok: true, results });
  }
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, message: "读取作品数据失败：" + String(error).slice(0, 240) });
  process.exit(0);
}
`;

async function collectXiaohongshuMetrics(job: {
  works: { id: string; url: string }[];
  minGapMs: number;
}): Promise<MetricCollectResult> {
  const scriptPath = writeNamedScript(
    `metrics-${Date.now()}`,
    METRICS_SCRIPT(job.works, job.minGapMs),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<MetricCollectResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    // 代理不可用时整轮 skipped，释放 metrics:last_run，代理恢复后下一轮还能补采。
    skipped: result.proxy === "unavailable",
    proxy: result.proxy,
    message:
      `ego lite 没有返回作品数据结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 抖音创作中心作品数据采集（ADR-094） ---------------- */

/**
 * 只读抖音创作中心「内容管理」列表：标题、发布日期、播放 / 点赞 / 评论 /
 * 分享 / 收藏。只打开列表页并滚动加载，不点开作品详情、不点赞、不评论、
 * 不关注、不改设置；读不到的字段交回 null，由服务端按实际能读到的写。
 */
const DOUYIN_METRICS_SCRIPT = () => `
const cfg = ${JSON.stringify({ url: DOUYIN_MANAGE_URL })};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: SPACE_DOUYIN,
  emit: "emit",
  actionLabel: "读抖音作品数据",
  skipKind: "skipped",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_DOUYIN,
  role: "readonly",
  source: "metrics:douyin",
  registryFile: tabRegistryFor(SPACE_DOUYIN),
  maxTabs: TAB_LIMIT,
})}

  const page = (await th.acquire({ url: cfg.url, role: "readonly" })).page;
  await page.goto(cfg.url, { timeout: 60000 }).catch(() => {});
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(2500);

  const loggedOut = await page.evaluate(() => {
    if (/\\/login|passport|sso/i.test(location.href)) return true;
    return /扫码登录|登录后发布|手机号登录|验证码登录/.test(document.body.innerText || "");
  });
  if (loggedOut) {
    emit({ ok: false, skipped: true, message: "抖音创作中心登录态失效了，先运行 npm run media:login 扫码" });
    try {
      if (task) await th.finish({ keep: "all" });
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
    process.exit(0);
  }

  const ready = await page
    .waitForSelector('article[class*="creator-work-card"]', { state: "visible", timeout: 20000 })
    .then(() => true)
    .catch(() => false);

  const extract = () =>
    page.evaluate(() => {
      const clean = (value) => (value || "").replace(/\\s+/g, " ").trim();
      const out = [];
      for (const card of document.querySelectorAll('article[class*="creator-work-card"]')) {
        const titleEl = card.querySelector('[class*="creator-work-card__title"]');
        if (!titleEl) continue;
        const titleText = clean(titleEl.innerText || titleEl.textContent || "");
        if (!titleText) continue;
        const text = (card.innerText || card.textContent || "").replace(/\\r/g, "");
        const date =
          text.match(/20\\d{2}年\\d{1,2}月\\d{1,2}日\\s*\\d{1,2}:\\d{2}/) ||
          text.match(/20\\d{2}[-/.]\\d{1,2}[-/.]\\d{1,2}/);
        out.push({ titleText, text, dateText: date ? date[0] : null });
      }
      return out;
    });

  const rows = [];
  const keys = new Set();
  const pushRows = (list) => {
    for (const row of list) {
      const key = row.titleText + "|" + row.text.length;
      if (keys.has(key)) continue;
      keys.add(key);
      rows.push(row);
    }
  };

  pushRows(await extract());
  // 列表可能分批渲染：只滚到列表底部，让更多卡片出现，最多 4 轮。
  for (let round = 0; round < 4; round += 1) {
    const moved = await page.evaluate(() => {
      const card = document.querySelector('article[class*="creator-work-card"]');
      let el = card ? card.parentElement : null;
      while (el && el !== document.body) {
        if (el.scrollHeight > el.clientHeight + 100) break;
        el = el.parentElement;
      }
      const target = el || document.scrollingElement;
      if (!target) return false;
      const before = target.scrollTop;
      target.scrollTop = target.scrollHeight;
      return target.scrollTop !== before;
    });
    if (!moved) break;
    await page.waitForTimeout(900);
    pushRows(await extract());
  }

  await th.finish({ keep: "all" });
  if (!ready || rows.length === 0) {
    emit({
      ok: false,
      skipped: true,
      message: "创作中心内容管理列表没有读到作品卡片（可能改版或还没加载）",
    });
  } else {
    emit({ ok: true, rows });
  }
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  const detail = String(error);
  // 代理 / 断网属于环境不可用，记 skipped 不耗当天额度；页面改版等才记 failed。
  const unavailable = /ERR_PROXY_CONNECTION_FAILED|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_|net::/i.test(detail);
  emit({
    ok: false,
    skipped: unavailable,
    message:
      (unavailable ? "本机网络或代理不可用，先恢复网络再读抖音作品数据：" : "读取抖音作品数据失败：") +
      detail.slice(0, 220),
  });
  process.exit(0);
}
`;

interface DouyinMetricsRawResult {
  ok: boolean;
  skipped?: boolean;
  message?: string;
  rows?: DouyinManageRawRow[];
  proxy?: ProxyMode;
}

async function collectDouyinMetrics(job: {
  works: { id: string; title?: string }[];
  minGapMs: number;
}): Promise<MetricCollectResult> {
  const works = job.works
    .filter(
      (item): item is { id: string; title: string } =>
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        item.title.trim().length > 0,
    )
    .map((item) => ({ id: item.id.slice(0, 80), title: item.title.slice(0, 120) }));
  if (works.length === 0) {
    return { ok: false, skipped: true, message: "没有带标题的抖音作品可到创作中心匹配" };
  }

  const scriptPath = writeNamedScript(
    `metrics-douyin-${Date.now()}`,
    DOUYIN_METRICS_SCRIPT(),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<DouyinMetricsRawResult>(result.stdout, result.stderr);
  if (!parsed) {
    return {
      ok: false,
      skipped: result.proxy === "unavailable",
      proxy: result.proxy,
      message:
        `ego lite 没有返回抖音作品数据结果（exit ${result.code}）：` +
        `${result.stderr || result.stdout}`.slice(0, 240),
    };
  }
  if (!parsed.ok) {
    return {
      ok: false,
      skipped: Boolean(parsed.skipped),
      proxy: result.proxy,
      message: parsed.message ?? "读取抖音创作中心失败",
    };
  }

  const rows = parseDouyinManageRows(Array.isArray(parsed.rows) ? parsed.rows : []);
  if (rows.length === 0) {
    return {
      ok: false,
      skipped: true,
      proxy: result.proxy,
      message: "创作中心内容管理列表没有读到可解析的作品行（可能改版）",
    };
  }
  return { ok: true, results: matchDouyinWorks(works, rows), proxy: result.proxy };
}

/* ---------------- 模型用量页只读采集（ADR-117） ---------------- */

/**
 * 在 media-publish-wechat_mp Space 打开 DeepSeek 用量页，先抓页面自己发出的
 * 网络请求，找到真实的用量 JSON 端点，再在同一页面上下文里用已登录会话
 * fetch 三个官方只读接口：
 *
 *   GET /api/v0/users/get_user_summary
 *   GET /api/v0/usage/by_api_key/amount?start=…&end=…&tz=28800
 *   GET /api/v0/usage/by_api_key/cost?start=…&end=…&tz=28800
 *
 * 令牌只从页面 localStorage 读进内存，随请求头发送；不打印、不写入文件、
 * 不落到仓库。不点任何按钮、不改设置、不充值；未登录 / 验证码 / 过期时
 * 返回 skipped，提示主人自己登录。返回值只交给桥接调用方解析，桥接不落盘。
 */
const MODEL_COST_USAGE_SCRIPT = (config: typeof DEEPSEEK_USAGE_PAGE) => `
const cfg = ${JSON.stringify(config)};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: SPACE_WECHAT_MP,
  emit: "emit",
  actionLabel: "读取模型用量",
  skipKind: "skipped",
  field: "reason",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_WECHAT_MP,
  role: "readonly",
  source: "model-cost:deepseek",
  registryFile: tabRegistryFor(SPACE_WECHAT_MP),
  maxTabs: TAB_LIMIT,
})}

  const page = (await th.acquire({ url: cfg.url, role: "readonly" })).page;
  await page.cdp("Network.enable", {});
  await page.goto(cfg.url, { timeout: 60000 });
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(3500);

  // 页面加载时自己会请求那三个接口；抓到真实 URL 后原样复用，避免猜路径。
  const events = await page.events();
  const discovered = { summary: null, amount: null, cost: null };
  for (const ev of events) {
    if (ev.method !== "Network.responseReceived") continue;
    const url = ev.params && ev.params.response ? ev.params.response.url : null;
    if (!url || !/^https:\\/\\/platform\\.deepseek\\.com\\/api\\/v0\\//.test(url)) continue;
    if (/\\/users\\/get_user_summary/.test(url)) discovered.summary = url;
    else if (/\\/usage\\/by_api_key\\/amount/.test(url)) discovered.amount = url;
    else if (/\\/usage\\/by_api_key\\/cost/.test(url)) discovered.cost = url;
  }

  // 与用量页一致：GMT+8，近 30 天，end 取明天 00:00 以包含今天。
  const offset = 8 * 3600;
  const day = 86400;
  const nowSec = Math.floor(Date.now() / 1000);
  const todayStart = Math.floor((nowSec + offset) / day) * day - offset;
  const rangeEnd = todayStart + day;
  const rangeStart = rangeEnd - 30 * day;
  const base = "https://platform.deepseek.com";
  const urls = {
    summary: discovered.summary || base + "/api/v0/users/get_user_summary",
    amount:
      discovered.amount ||
      base + "/api/v0/usage/by_api_key/amount?start=" + rangeStart + "&end=" + rangeEnd + "&tz=28800",
    cost:
      discovered.cost ||
      base + "/api/v0/usage/by_api_key/cost?start=" + rangeStart + "&end=" + rangeEnd + "&tz=28800",
  };

  const payload = await page.evaluate(async (input) => {
    let token = "";
    try {
      const parsed = JSON.parse(localStorage.getItem("userToken") || "{}");
      token = parsed && parsed.value ? String(parsed.value) : "";
    } catch {
      token = "";
    }
    if (!token) {
      return { ok: false, skipped: true, reason: "需要主人登录 platform.deepseek.com 后再采集" };
    }

    const headers = {
      authorization: token,
      accept: "*/*",
      "x-client-locale": "zh_CN",
      "x-client-timezone-offset": "28800",
    };
    const get = async (url) => {
      try {
        const res = await fetch(url, { headers, credentials: "include" });
        const text = await res.text();
        let body = null;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        return { status: res.status, body };
      } catch (error) {
        return { status: 0, body: null, error: String(error).slice(0, 160) };
      }
    };

    const [summary, amount, cost] = await Promise.all([
      get(input.summary),
      get(input.amount),
      get(input.cost),
    ]);
    const codeOf = (item) =>
      item && item.body && typeof item.body.code === "number" ? item.body.code : null;
    const codes = [codeOf(summary), codeOf(amount), codeOf(cost)];
    if (codes.some((code) => code === 40002 || code === 40003)) {
      return {
        ok: false,
        skipped: true,
        reason: "登录信息已失效，需要主人重新登录 platform.deepseek.com。",
      };
    }
    if (!summary.body || !amount.body || !cost.body || codes.some((code) => code !== 0)) {
      return {
        ok: false,
        reason:
          "用量接口返回失败（HTTP " +
          [summary.status, amount.status, cost.status].join("/") +
          "，code " +
          codes.join("/") +
          "）",
      };
    }
    const biz = (item) =>
      item.body && item.body.data && item.body.data.biz_data ? item.body.data.biz_data : null;
    const summaryData = biz(summary);
    const amountData = biz(amount);
    const costData = biz(cost);
    if (!summaryData || !amountData || !costData) {
      return { ok: false, reason: "用量接口缺少 biz_data" };
    }
    return {
      ok: true,
      collectedAt: new Date().toISOString(),
      summary: summaryData,
      amount: amountData,
      cost: costData,
    };
  }, urls);

  await th.finish({ keep: "all" });
  emit(payload || { ok: false, skipped: true, reason: "读取模型用量失败" });
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, skipped: true, reason: "读取模型用量页失败：" + String(error).slice(0, 200) });
  process.exit(0);
}
`;

async function collectModelCostUsage(): Promise<ModelCostUsageResult> {
  const scriptPath = writeNamedScript(
    `model-cost-${Date.now()}`,
    MODEL_COST_USAGE_SCRIPT(DEEPSEEK_USAGE_PAGE),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<ModelCostUsageResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    skipped: true,
    proxy: result.proxy,
    reason:
      `ego lite 没有返回模型用量结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 选题雷达只读采集（ADR-083） ---------------- */

/**
 * 在对应平台的 Space 打开来源的公开列表 / 热点页，只读条目。
 * 不点任何按钮、不翻页、不进主页、不读正文；0 条目或登录 / 验证提示都算 skipped。
 */
const RADAR_SCRIPT = (source: RadarSourceConfig) => `
const cfg = ${JSON.stringify(source)};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: mediaSpaceFor(source.platform),
  emit: "emit",
  actionLabel: "抓选题",
  skipKind: "skipped",
  field: "reason",
  declareTask: false,
})}
${egoTabsSource({
  space: mediaSpaceFor(source.platform),
  role: "readonly",
  source: "radar:" + source.platform,
  registryFile: tabRegistryFor(mediaSpaceFor(source.platform)),
  maxTabs: TAB_LIMIT,
})}

  const page = (await th.acquire({ url: cfg.entryUrl, role: "readonly" })).page;
  await page.goto(cfg.entryUrl, { timeout: 60000 });
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(1200);

  // 只滚动当前列表，加载首屏更多条目；不点分页、不翻页。
  for (let i = 0; i < 2; i += 1) {
    await page.evaluate(() => window.scrollBy(0, Math.max(600, window.innerHeight)));
    await page.waitForTimeout(800);
  }

  const items = await page.evaluate((config) => {
    const pick = (node, selector) => {
      if (!selector) return null;
      try {
        return node.querySelector(selector);
      } catch {
        return null;
      }
    };
    const out = [];
    const seen = new Set();
    let nodes = [];
    try {
      nodes = [...document.querySelectorAll(config.selectors.item)];
    } catch {
      nodes = [];
    }
    for (const node of nodes) {
      if (out.length >= config.maxItems) break;
      const titleHit = pick(node, config.selectors.title);
      const linkHit = pick(node, config.selectors.link);
      const titleEl = titleHit || (config.strict ? null : node);
      const linkEl = linkHit || (config.strict ? null : node.querySelector("a"));
      const title = (titleEl?.textContent || "").replace(/\\s+/g, " ").trim();
      const href = linkEl ? linkEl.getAttribute("href") || linkEl.href || "" : "";
      let url = "";
      try {
        url = new URL(href, location.origin).toString();
      } catch {
        url = "";
      }
      if (title.length < 2 || title.length > 200 || !url || seen.has(url)) continue;
      seen.add(url);
      const summaryEl = pick(node, config.selectors.summary);
      const summary = (summaryEl?.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 200);
      const signals = {};
      for (const metric of config.selectors.metrics || []) {
        const el = pick(node, metric.selector);
        if (!el) continue;
        const text = (el.textContent || "").replace(/\\s+/g, " ").trim();
        if (text) signals[metric.label] = text.slice(0, 40);
      }
      out.push({ title, url, summary, signals });
    }
    return out;
  }, cfg);

  const bodyText = await page.evaluate(() => (document.body.innerText || "").slice(0, 4000));
  const loginHint = /扫码登录|请登录|请先登录|登录后|登录查看更多|安全验证|验证码|访问异常|滑动验证|人机验证/.test(bodyText);
  await th.finish({ keep: "all" });

  if (items.length === 0) {
    emit({
      ok: false,
      skipped: true,
      reason: loginHint
        ? "页面要求登录或验证，先扫码 / 完成验证后再抓"
        : "页面没有读到公开条目（可能改版或需要登录）",
    });
  } else {
    emit({ ok: true, items });
  }
} catch (error) {
  if (task && th) await th.handOff().catch(() => {});
  emit({ ok: false, skipped: true, reason: "读取公开页面失败：" + String(error).slice(0, 200) });
  process.exit(0);
}
`;

/* ---------------- 内容入库：三个 AI 源只读采集（ADR-136） ---------------- */

interface IngestSourceConfig {
  source: "github_trending" | "hf_papers";
  entryUrl: string;
}

const INGEST_SOURCES: Record<"github_trending" | "hf_papers", IngestSourceConfig> = {
  github_trending: {
    source: "github_trending",
    entryUrl: "https://github.com/trending?since=daily",
  },
  hf_papers: {
    source: "hf_papers",
    entryUrl: "https://huggingface.co/papers",
  },
};

/**
 * 在只读 Space 里打开公开页面，取回条目。
 *
 * GitHub 读 trending 列表的 article.Box-row；HF 先在同一页面里读公开
 * `/api/daily_papers` JSON（标题 / 摘要 / 点赞 / 作者），读不到再退回
 * 页面上的论文链接。不登录、不点赞、不关注、不点任何按钮。
 */
const INGEST_SCRIPT = (config: IngestSourceConfig, limit: number) => `
const cfg = ${JSON.stringify(config)};
const limit = ${JSON.stringify(limit)};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
// tsx 的 keepNames 会给序列化函数加上 __name 包装；ego 脚本里补一个空实现。
const __name = (fn) => fn;
let task;
try {
${spaceOwnershipSource({
  space: SPACE_INGEST,
  emit: "emit",
  actionLabel: "采集公开内容",
  skipKind: "skipped",
  field: "reason",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_INGEST,
  role: "readonly",
  source: "ingest:" + config.source,
  registryFile: tabRegistryFor(SPACE_INGEST),
  maxTabs: TAB_LIMIT,
})}

  const page = (await th.acquire({ url: cfg.entryUrl, role: "readonly" })).page;
  await page.goto(cfg.entryUrl, { timeout: 60000 });
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(1500);

  let items = [];
  if (cfg.source === "github_trending") {
    items = await page.evaluate((maxItems) => {
      const clean = (value) => (value || "").replace(/\\s+/g, " ").trim();
      const nodes = [...document.querySelectorAll("article.Box-row")];
      const out = [];
      // 赞助位链接是 /sponsors/xxx，不是仓库；只认 h2/h1 里的 /owner/repo，
      // 标题直接用 owner/repo，不再从链接文字取（赞助位文字就是 "Sponsor"）。
      const reservedOwners = new Set([
        "sponsors",
        "topics",
        "collections",
        "login",
        "orgs",
        "settings",
        "marketplace",
      ]);
      for (const node of nodes) {
        if (out.length >= maxItems) break;
        const link = node.querySelector("h2 a[href], h1 a[href]");
        if (!link) continue;
        const href = link.getAttribute("href") || "";
        if (!href) continue;
        let pathname = "";
        try {
          pathname = new URL(href, location.origin).pathname;
        } catch {
          continue;
        }
        const parts = pathname.split("/").filter(Boolean);
        if (parts.length !== 2) continue;
        const [owner, repo] = parts;
        if (!owner || !repo || reservedOwners.has(owner.toLowerCase())) continue;
        let title = "";
        let url = "";
        try {
          title = decodeURIComponent(owner) + "/" + decodeURIComponent(repo);
          url = new URL("/" + owner + "/" + repo, location.origin).toString();
        } catch {
          continue;
        }
        const summaryEl = node.querySelector("p");
        const summary = clean(summaryEl ? summaryEl.textContent : "").slice(0, 4000);
        const languageEl = node.querySelector('[itemprop="programmingLanguage"]');
        const starsTodayEl = node.querySelector("span.d-inline-block.float-sm-right, span[class*='float-sm-right']");
        const starLink = [...node.querySelectorAll("a")].find((a) => /\\/stargazers$/.test(a.getAttribute("href") || ""));
        const signals = {};
        const language = clean(languageEl ? languageEl.textContent : "");
        if (language) signals["语言"] = language.slice(0, 60);
        const starsToday = clean(starsTodayEl ? starsTodayEl.textContent : "");
        if (starsToday) signals["今日新增 star"] = starsToday.replace(/[^0-9]/g, "") ? Number(starsToday.replace(/[^0-9]/g, "")) : starsToday.slice(0, 40);
        const totalStars = clean(starLink ? starLink.textContent : "");
        if (totalStars) signals["总 star"] = totalStars.replace(/[^0-9]/g, "") ? Number(totalStars.replace(/[^0-9]/g, "")) : totalStars.slice(0, 40);
        out.push({ title, url, summary, author: null, publishedAt: null, signals });
      }
      return out;
    }, limit);
  } else {
    const payload = await page.evaluate(async (maxItems) => {
      try {
        const response = await fetch("/api/daily_papers?limit=" + maxItems, {
          headers: { accept: "application/json" },
        });
        if (!response.ok) return { error: "HTTP " + response.status };
        return { json: await response.json() };
      } catch (error) {
        return { error: String(error).slice(0, 200) };
      }
    }, limit);

    if (payload && Array.isArray(payload.json)) {
      for (const entry of payload.json) {
        if (items.length >= limit) break;
        const paper = entry && entry.paper ? entry.paper : entry;
        if (!paper || !paper.id || !paper.title) continue;
        const authors = Array.isArray(paper.authors)
          ? paper.authors.map((author) => (author && author.name ? author.name : "")).filter(Boolean)
          : [];
        const signals = {};
        if (typeof paper.upvotes === "number") {
          signals["点赞"] = paper.upvotes;
          signals["趋势"] = paper.upvotes;
        }
        if (typeof paper.numComments === "number") signals["评论"] = paper.numComments;
        items.push({
          title: String(paper.title),
          url: "https://huggingface.co/papers/" + encodeURIComponent(String(paper.id)),
          summary: String(paper.summary || "").slice(0, 4000),
          author: authors.slice(0, 3).join(", ") || null,
          publishedAt: paper.publishedAt || entry.publishedAt || null,
          signals,
        });
      }
    } else {
      // API 读不到时退回公开列表里的论文链接；没有摘要也不编。
      items = await page.evaluate((maxItems) => {
        const clean = (value) => (value || "").replace(/\\s+/g, " ").trim();
        const seen = new Set();
        const out = [];
        for (const link of document.querySelectorAll("a[href^='/papers/']")) {
          if (out.length >= maxItems) break;
          const href = link.getAttribute("href") || "";
          if (!/^\\/papers\\/[0-9]/.test(href)) continue;
          if (seen.has(href)) continue;
          seen.add(href);
          const title = clean(link.textContent);
          if (title.length < 4) continue;
          let url = "";
          try {
            url = new URL(href, location.origin).toString();
          } catch {
            continue;
          }
          out.push({ title, url, summary: "", author: null, publishedAt: null, signals: {} });
        }
        return out;
      }, limit);
    }
  }

  const bodyText = await page.evaluate(() => (document.body.innerText || "").slice(0, 4000));
  const loginHint = /扫码登录|请登录|请先登录|登录后|登录查看更多|安全验证|验证码|访问异常|滑动验证|人机验证/.test(bodyText);
  await th.finish({ keep: "all" });

  if (!Array.isArray(items) || items.length === 0) {
    emit({
      ok: false,
      skipped: true,
      reason: loginHint
        ? "页面要求登录或验证，先完成验证后再抓"
        : "页面没有读到公开条目（可能改版或需要登录）",
    });
  } else {
    emit({ ok: true, items });
  }
} catch (error) {
  if (task && th) await th.handOff().catch(() => {});
  emit({ ok: false, skipped: true, reason: "读取公开页面失败：" + String(error).slice(0, 200) });
  process.exit(0);
}
`;

async function collectIngestSource(
  source: "github_trending" | "hf_papers",
  limit: number,
): Promise<IngestCollectResult> {
  const config = INGEST_SOURCES[source];
  if (!config) {
    return { ok: false, skipped: true, reason: "不认识的内容源" };
  }
  const scriptPath = writeNamedScript(
    `ingest-${source}-${Date.now()}`,
    INGEST_SCRIPT(config, limit),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<IngestCollectResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    skipped: true,
    proxy: result.proxy,
    reason:
      `ego lite 没有返回入库结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 结构模板：只读样本采集（ADR-091） ---------------- */

interface StructureCollectJob {
  platform: "xiaohongshu" | "douyin" | "wechat_mp" | "bilibili";
  keyword?: string;
  maxSamples?: number;
  minLikes?: number;
  minPlays?: number;
}

interface StructureArticleJob {
  url: string;
}

/** 爆款视频结构对标采集（ADR-104）：只读公开搜索页，不打开条目页。 */
interface StructureVideoCollectJob {
  platform: "xiaohongshu" | "douyin" | "wechat_channels" | "bilibili";
  keyword?: string;
  maxSamples?: number;
  minLikes?: number;
  minPlays?: number;
}

interface StructureVideoItemOut {
  title: string;
  url: string;
  signals: Record<string, string>;
  video: {
    durationSec: number | null;
    authorFollowers: number | null;
    likeCount: number | null;
    publishedAt: string | null;
    author: string | null;
    topics: string[];
  };
  structure: Record<string, unknown>;
}

interface StructureVideoCollectResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  items?: StructureVideoItemOut[];
  proxy?: ProxyMode;
}

interface StructureItemOut {
  title: string;
  url: string;
  signals: Record<string, string>;
  structure: unknown;
}

interface StructureCollectResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  items?: StructureItemOut[];
  proxy?: ProxyMode;
}

interface WeChatCaptureItemOut {
  url: string;
  title: string;
  author: string | null;
  publishedAt: string | null;
  publishedText: string | null;
  bodyText: string;
}

interface WeChatCaptureResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  item?: WeChatCaptureItemOut;
  proxy?: ProxyMode;
}

interface StructureScriptConfig {
  platform: StructureCollectJob["platform"];
  mode: "search" | "article";
  searchUrl: string | null;
  articleUrl: string | null;
  itemSelector: string;
  titleSelector: string;
  linkSelector: string;
  summarySelector: string | null;
  metricSelectors: Array<{ label: string; selector: string }>;
  strict: boolean;
  rootSelectors: string[];
  imageRootSelectors: string[];
  articleTitleSelectors: string[];
  maxSamples: number;
  minLikes: number;
  minPlays: number;
  /** 公众号走 Bing 结果页，链接可能是跳转，落页后再校验域名。 */
  bing: boolean;
}

const STRUCTURE_ROOT_SELECTORS: Record<StructureCollectJob["platform"], string[]> = {
  wechat_mp: ["#js_content"],
  xiaohongshu: [".note-content", "#detail-desc", ".desc"],
  douyin: ["[data-e2e='video-desc']", ".video-desc", ".desc"],
  bilibili: [
    ".desc-info",
    "#v_desc",
    ".video-desc",
    ".article-content",
    "#read-article-holder",
    ".opus-module-content",
  ],
};

const STRUCTURE_TITLE_SELECTORS: Record<StructureCollectJob["platform"], string[]> = {
  wechat_mp: ["#activity-name", "h1.rich_media_title", "meta[property='og:title']"],
  xiaohongshu: ["#detail-title", "#detail-desc .title", "meta[property='og:title']"],
  douyin: ["meta[property='og:title']", "h1"],
  bilibili: [".video-title", "h1.video-title", "meta[property='og:title']"],
};

/**
 * 图片统计的容器。正文容器和图片容器通常不重合：
 * 小红书笔记的图片在 `.note-content` 外面的轮播里，公众号图文则在正文内。
 */
const STRUCTURE_IMAGE_ROOT_SELECTORS: Record<StructureCollectJob["platform"], string[]> = {
  wechat_mp: ["#js_content"],
  xiaohongshu: ["#noteContainer", ".note-container", ".media-container"],
  douyin: ["[data-e2e='video-desc']", ".video-desc", ".desc"],
  bilibili: [
    ".desc-info",
    "#v_desc",
    ".video-desc",
    ".article-content",
    "#read-article-holder",
    ".opus-module-content",
  ],
};

function structureScriptConfig(
  job: StructureCollectJob | StructureArticleJob,
): StructureScriptConfig | null {
  if ("url" in job) {
    const url = typeof job.url === "string" ? job.url.trim() : "";
    if (!url) return null;
    return {
      platform: "wechat_mp",
      mode: "article",
      searchUrl: null,
      articleUrl: url,
      itemSelector: "",
      titleSelector: "",
      linkSelector: "",
      summarySelector: null,
      metricSelectors: [],
      strict: false,
      rootSelectors: STRUCTURE_ROOT_SELECTORS.wechat_mp,
      imageRootSelectors: STRUCTURE_IMAGE_ROOT_SELECTORS.wechat_mp,
      articleTitleSelectors: STRUCTURE_TITLE_SELECTORS.wechat_mp,
      maxSamples: 1,
      minLikes: 0,
      minPlays: 0,
      bing: false,
    };
  }

  const platform = job.platform;
  const maxSamples = Math.min(Math.max(Number(job.maxSamples) || 3, 1), 3);
  const base = {
    platform,
    mode: "search" as const,
    articleUrl: null,
    rootSelectors: STRUCTURE_ROOT_SELECTORS[platform],
    imageRootSelectors: STRUCTURE_IMAGE_ROOT_SELECTORS[platform],
    articleTitleSelectors: STRUCTURE_TITLE_SELECTORS[platform],
    maxSamples,
    minLikes: Math.max(0, Number(job.minLikes) || 0),
    minPlays: Math.max(0, Number(job.minPlays) || 0),
  };

  if (platform === "wechat_mp") {
    const keyword = (job.keyword || "").trim() || "简历";
    return {
      ...base,
      searchUrl: `https://www.bing.com/search?q=${encodeURIComponent(`site:mp.weixin.qq.com ${keyword}`)}`,
      itemSelector: "li.b_algo",
      titleSelector: "h2",
      linkSelector: "h2 a",
      summarySelector: ".b_caption p, .b_snippet",
      metricSelectors: [],
      strict: true,
      bing: true,
    };
  }

  const source = getRadarSource(platform);
  const target = source ? resolveRadarTarget(source, job.keyword) : null;
  if (!source || !target) return null;
  return {
    ...base,
    searchUrl: target.entryUrl,
    itemSelector: target.selectors.item,
    titleSelector: target.selectors.title,
    linkSelector: target.selectors.link,
    summarySelector: target.selectors.summary ?? null,
    metricSelectors: (target.selectors.metrics ?? []).map((item) => ({
      label: item.label,
      selector: item.selector,
    })),
    strict: target.mode === "search",
    bing: false,
  };
}

/* ---------------- 视频结构对标：只读公开搜索页（ADR-104） ---------------- */

interface StructureVideoConfig {
  platform: StructureVideoCollectJob["platform"];
  searchUrl: string | null;
  itemSelector: string;
  titleSelectors: string[];
  linkSelector: string;
  likeSelectors: string[];
  followerSelectors: string[];
  durationSelectors: string[];
  authorSelectors: string[];
  timeSelectors: string[];
  maxSamples: number;
  threshold: number;
}

const STRUCTURE_VIDEO_CONFIGS: Record<
  StructureVideoCollectJob["platform"],
  Omit<StructureVideoConfig, "maxSamples" | "threshold"> | null
> = {
  xiaohongshu: {
    platform: "xiaohongshu",
    searchUrl: "https://www.xiaohongshu.com/search_result?keyword={keyword}&source=web_search_result_notes",
    itemSelector: "section.note-item, .note-item",
    titleSelectors: [".footer .title span", "a.title span", ".title"],
    linkSelector: "a[href*='/search_result/'], a[href*='/explore/'], a[href*='/discovery/item/']",
    likeSelectors: [".like-wrapper .count", ".like-wrapper .count", ".like-wrapper"],
    followerSelectors: ["[class*='follower']", "[class*='fans']"],
    durationSelectors: ["[class*='duration']", ".duration", ".play-icon + span"],
    authorSelectors: [".author-wrapper .name", ".author .name", ".user-name", ".name"],
    timeSelectors: [".time", "[class*='time']"],
  },
  douyin: {
    platform: "douyin",
    searchUrl: "https://www.douyin.com/search/{keyword}",
    itemSelector: "[data-e2e='search-card-item'], [data-e2e='video-item'], .search-result-card",
    titleSelectors: ["[data-e2e='video-desc']", ".title", "h3"],
    linkSelector: "a[href*='/video/']",
    likeSelectors: ["[data-e2e='video-like-count']", ".like-count"],
    followerSelectors: ["[data-e2e='video-author-fans']", "[class*='fans']", "[class*='follower']"],
    durationSelectors: ["[data-e2e='video-duration']", ".duration", "[class*='duration']"],
    authorSelectors: ["[data-e2e='video-author']", ".author", ".user-name"],
    timeSelectors: ["[data-e2e='video-publish-time']", ".publish-time", ".time"],
  },
  bilibili: {
    platform: "bilibili",
    searchUrl: "https://search.bilibili.com/all?keyword={keyword}",
    itemSelector: ".bili-video-card, .video-list-item, .video-card",
    titleSelectors: [".bili-video-card__info--tit", ".video-name", ".title"],
    linkSelector: "a[href*='/video/']",
    likeSelectors: [".bili-video-card__stats--item", "[title*='点赞']", "[class*='like']"],
    followerSelectors: ["[class*='fans']", "[class*='follower']"],
    durationSelectors: [".bili-video-card__stats__duration", ".duration", "[class*='duration']"],
    authorSelectors: [".bili-video-card__info--author", ".up-name", ".author"],
    timeSelectors: [".bili-video-card__info--date", ".time", "[class*='date']"],
  },
  // 视频号没有公开搜索页；只登记，返回 skipped，不打开私域 / 后台。
  wechat_channels: null,
};

function structureVideoConfig(job: StructureVideoCollectJob): StructureVideoConfig | null {
  const base = STRUCTURE_VIDEO_CONFIGS[job.platform];
  if (!base) return null;
  const keyword = (job.keyword || "").trim().slice(0, 40) || "简历";
  const maxSamples = Math.min(Math.max(Number(job.maxSamples) || 5, 1), 5);
  const minLikes = Math.max(0, Number(job.minLikes) || 0);
  const minPlays = Math.max(0, Number(job.minPlays) || 0);
  const threshold = job.platform === "bilibili" ? Math.max(minLikes, minPlays) : minLikes;
  return {
    ...base,
    searchUrl: base.searchUrl ? base.searchUrl.replace("{keyword}", encodeURIComponent(keyword)) : null,
    maxSamples,
    threshold,
  };
}

const STRUCTURE_VIDEO_SCRIPT = (config: StructureVideoConfig) => `
const cfg = ${JSON.stringify(config)};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: mediaSpaceFor(config.platform),
  emit: "emit",
  actionLabel: "抓视频结构样本",
  skipKind: "skipped",
  field: "reason",
  declareTask: false,
})}
${egoTabsSource({
  space: mediaSpaceFor(config.platform),
  role: "readonly",
  source: "structure-video:" + config.platform,
  registryFile: tabRegistryFor(mediaSpaceFor(config.platform)),
  maxTabs: TAB_LIMIT,
})}

  const page = (await th.acquire({ url: cfg.searchUrl, role: "readonly" })).page;
  if (!cfg.searchUrl) {
    await th.finish({ keep: "all" }).catch(() => {});
    emit({ ok: false, skipped: true, reason: "这个平台没有公开搜索页，改用手工录入样本" });
    process.exit(0);
  }
  try {
    await page.goto(cfg.searchUrl, { timeout: 60000 });
  } catch (error) {
    if (!/Timeout/i.test(String(error))) throw error;
  }
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(1500);
  const landed = await page.url();
  const hinted = await page.evaluate(() =>
    /扫码登录|请登录|请先登录|登录后|安全验证|验证码|访问异常|滑动验证|人机验证|环境异常/.test(
      (document.body.innerText || "").slice(0, 5000),
    ),
  );
  if (hinted) {
    await th.finish({ keep: "all" }).catch(() => {});
    emit({
      ok: false,
      skipped: true,
      reason: "页面要求登录或验证，先完成验证后再抓；本轮不硬闯风控：" + landed,
    });
    process.exit(0);
  }
  await page.waitForSelector(cfg.itemSelector, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
  for (let i = 0; i < 2; i += 1) {
    await page.evaluate(() => window.scrollBy(0, Math.max(700, window.innerHeight)));
    await page.waitForTimeout(900);
  }

  const rows = await page.evaluate((config) => {
    const text = (el) => (el?.textContent || "").replace(/\\s+/g, " ").trim();
    const pick = (node, selector) => {
      try {
        return node.querySelector(selector);
      } catch {
        return null;
      }
    };
    const pickText = (node, selectors) => {
      for (const selector of selectors || []) {
        const value = text(pick(node, selector));
        if (value) return value;
      }
      return "";
    };
    const parseNum = (raw) => {
      const match = /(\\d+(?:\\.\\d+)?)\\s*(万|w|k|千)?/i.exec(String(raw || "").replace(/,/g, ""));
      if (!match) return null;
      const value = Number(match[1]);
      if (!Number.isFinite(value)) return null;
      const unit = (match[2] || "").toLowerCase();
      if (unit === "万" || unit === "w") return Math.round(value * 10000);
      if (unit === "k" || unit === "千") return Math.round(value * 1000);
      return Math.round(value);
    };
    const parseDuration = (raw) => {
      const input = String(raw || "").trim();
      const match = /(\\d{1,2}):(\\d{2})(?::(\\d{2}))?/.exec(input);
      if (!match) {
        const number = Number.parseFloat(input);
        return Number.isFinite(number) && number > 0 ? Math.round(number) : null;
      }
      if (match[3]) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      return Number(match[1]) * 60 + Number(match[2]);
    };
    const out = [];
    const seen = new Set();
    let nodes = [];
    try {
      nodes = [...document.querySelectorAll(config.itemSelector)];
    } catch {
      nodes = [];
    }
    for (const node of nodes) {
      if (out.length >= 20) break;
      const title = pickText(node, config.titleSelectors);
      const link = pick(node, config.linkSelector) || node.querySelector("a");
      const href = link ? link.getAttribute("href") || link.href || "" : "";
      let url = "";
      try {
        url = new URL(href, location.origin).toString();
      } catch {
        url = "";
      }
      if (title.length < 2 || !url || seen.has(url)) continue;
      seen.add(url);
      const likeText = pickText(node, config.likeSelectors);
      const followerText = pickText(node, config.followerSelectors);
      const durationText = pickText(node, config.durationSelectors);
      const author = pickText(node, config.authorSelectors);
      const timeText = pickText(node, config.timeSelectors);
      const topics = [...title.matchAll(/#([^\\s#]{1,20})/g)].map((item) => item[1]).slice(0, 8);
      const followerCount = parseNum(followerText);
      out.push({
        title: title.slice(0, 200),
        url,
        signals: {
          ...(likeText ? { 点赞: likeText.slice(0, 40) } : {}),
          ...(durationText ? { 时长: durationText.slice(0, 40) } : {}),
        },
        video: {
          durationSec: parseDuration(durationText),
          // 列表里的 0 多是选择器抓错或平台没展示，当作读不到，不据此判定低粉。
          authorFollowers: followerCount !== null && followerCount > 0 ? followerCount : null,
          likeCount: parseNum(likeText),
          publishedAt: timeText ? timeText.slice(0, 40) : null,
          author: author ? author.slice(0, 60) : null,
          topics,
        },
      });
    }
    return out;
  }, cfg);

  if (rows.length === 0) {
    await th.finish({ keep: "all" }).catch(() => {});
    emit({
      ok: false,
      skipped: true,
      reason: "搜索页没有读到公开视频条目（可能改版、需要登录或触发验证）：" + landed,
    });
    process.exit(0);
  }

  const kept = rows.filter((row) => {
    const score = row.video.likeCount;
    return score === null || score >= cfg.threshold;
  });
  kept.sort((a, b) => {
    if (a.video.likeCount === null && b.video.likeCount === null) return 0;
    if (a.video.likeCount === null) return 1;
    if (b.video.likeCount === null) return -1;
    return b.video.likeCount - a.video.likeCount;
  });
  const items = kept.slice(0, cfg.maxSamples).map((row) => ({
    ...row,
    structure: {
      source: "public_metadata",
      durationSec: row.video.durationSec,
      topics: row.video.topics,
      note: "钩子 / 分镜 / 字幕风格需要人工补全",
    },
  }));
  await th.finish({ keep: "all" }).catch(() => {});
  if (items.length === 0) {
    emit({ ok: false, skipped: true, reason: "读到条目，但都低于点赞 / 播放阈值" });
    process.exit(0);
  }
  emit({ ok: true, items });
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, skipped: true, reason: "读取公开视频页失败：" + String(error).slice(0, 200) });
  process.exit(0);
}
`;

async function collectStructureVideoSource(
  job: StructureVideoCollectJob,
): Promise<StructureVideoCollectResult> {
  const config = structureVideoConfig(job);
  if (!config) {
    return {
      ok: false,
      skipped: true,
      reason: "视频号没有公开搜索页，改用手工录入样本",
    };
  }
  const scriptPath = writeNamedScript(
    `structure-video-${config.platform}-${Date.now()}`,
    STRUCTURE_VIDEO_SCRIPT(config),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<StructureVideoCollectResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    skipped: true,
    proxy: result.proxy,
    reason:
      `ego lite 没有返回视频结构样本（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/**
 * 打开公开搜索页 / 条目页，只读标题、URL、列表信号，并在页面内把 DOM 收敛成
 * 结构统计。正文只用于当场判断开头 / 结尾类型，不返回、不落库。
 */
const STRUCTURE_SCRIPT = (config: StructureScriptConfig) => `const cfg = ${JSON.stringify(config)};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: mediaSpaceFor(config.platform),
  emit: "emit",
  actionLabel: "抓结构样本",
  skipKind: "skipped",
  field: "reason",
  declareTask: false,
})}
${egoTabsSource({
  space: mediaSpaceFor(config.platform),
  role: "readonly",
  source: "structure:" + config.platform,
  registryFile: tabRegistryFor(mediaSpaceFor(config.platform)),
  maxTabs: TAB_LIMIT,
})}

  const page = (
    await th.acquire({ url: cfg.searchUrl || cfg.articleUrl, role: "readonly" })
  ).page;

  const readArticle = async () => page.evaluate((config) => {
${structureExtractSource()}

    let root = null;
    for (const selector of config.rootSelectors) {
      root = document.querySelector(selector);
      if (root) break;
    }
    if (!root) return null;
    let imageRoot = null;
    for (const selector of config.imageRootSelectors || []) {
      imageRoot = document.querySelector(selector);
      if (imageRoot) break;
    }
    imageRoot = imageRoot || root;

    const nodes = (selector) => {
      try {
        return [...root.querySelectorAll(selector)];
      } catch {
        return [];
      }
    };
    const headings = { h1: nodes("h1").length, h2: nodes("h2").length, h3: nodes("h3").length };
    let paragraphs = nodes("p")
      .map((node) => (node.innerText || node.textContent || "").replace(/\\s+/g, " ").trim())
      .filter((text) => text.length > 0);
    if (paragraphs.length === 0) {
      paragraphs = (root.innerText || "")
        .replace(/\\r/g, "")
        .split(/\\n+/)
        .map((text) => text.replace(/\\s+/g, " ").trim())
        .filter((text) => text.length > 0);
    }
    paragraphs = paragraphs.slice(0, 200);

    const images = [...imageRoot.querySelectorAll("img")].filter((img) => {
      const width = img.clientWidth || img.naturalWidth || Number(img.getAttribute("width")) || 0;
      const height = img.clientHeight || img.naturalHeight || Number(img.getAttribute("height")) || 0;
      return width >= 80 || height >= 80;
    });
    const rootTop = imageRoot.getBoundingClientRect().top + window.scrollY;
    const rootHeight = Math.max(imageRoot.scrollHeight || imageRoot.clientHeight || 1, 1);
    const imageRegions = { top: 0, middle: 0, bottom: 0 };
    for (const img of images) {
      const top = (img.getBoundingClientRect().top + window.scrollY - rootTop) / rootHeight;
      if (top < 1 / 3) imageRegions.top += 1;
      else if (top < 2 / 3) imageRegions.middle += 1;
      else imageRegions.bottom += 1;
    }

    const lists = nodes("ul,ol");
    return analyzeStructure({
      headingCounts: headings,
      paragraphTexts: paragraphs,
      imageCount: images.length,
      imageRegions,
      listCount: lists.length,
      listItemCount: nodes("li").length,
    });
  }, {
    rootSelectors: cfg.rootSelectors,
    imageRootSelectors: cfg.imageRootSelectors,
  });

  const readTitle = async () => page.evaluate((selectors) => {
    for (const selector of selectors) {
      let node = null;
      try {
        node = document.querySelector(selector);
      } catch {
        node = null;
      }
      if (!node) continue;
      const value = node.getAttribute("content") || node.innerText || node.textContent || "";
      const text = value.replace(/\\s+/g, " ").trim();
      if (text) return text.slice(0, 200);
    }
    return (document.title || "").replace(/\\s+/g, " ").trim().slice(0, 200);
  }, cfg.articleTitleSelectors);

  const loginHint = async () => page.evaluate(() =>
    /扫码登录|请登录|请先登录|登录后|登录查看更多|安全验证|验证码|访问异常|滑动验证|人机验证|环境异常/.test(
      (document.body.innerText || "").slice(0, 4000),
    ),
  );

  const parseNum = (raw) => {
    const match = /(\\d+(?:\\.\\d+)?)\\s*(万|w|k|千)?/i.exec(String(raw || "").replace(/,/g, ""));
    if (!match) return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value)) return null;
    const unit = (match[2] || "").toLowerCase();
    if (unit === "万" || unit === "w") return Math.round(value * 10000);
    if (unit === "k" || unit === "千") return Math.round(value * 1000);
    return Math.round(value);
  };
  const scoreOf = (signals) => {
    let best = null;
    for (const [label, value] of Object.entries(signals || {})) {
      if (!/(赞|点赞|播放|热度|观看|浏览|like|view|play)/i.test(label)) continue;
      const parsed = parseNum(value);
      if (parsed === null) continue;
      if (best === null || parsed > best) best = parsed;
    }
    return best;
  };
  const threshold = cfg.platform === "bilibili"
    ? Math.max(cfg.minLikes, cfg.minPlays)
    : cfg.minLikes;
  const urlOk = (raw) => {
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();
      const path = url.pathname;
      if (cfg.platform === "xiaohongshu") {
        return /(^|\\.)xiaohongshu\\.com$/.test(host) &&
          (path.startsWith("/explore/") || path.startsWith("/discovery/item/") || path.startsWith("/search_result/"));
      }
      if (cfg.platform === "douyin") {
        return /(^|\\.)douyin\\.com$/.test(host) && (path.startsWith("/video/") || path.startsWith("/note/"));
      }
      if (cfg.platform === "bilibili") {
        return /(^|\\.)bilibili\\.com$/.test(host) &&
          (path.startsWith("/video/") || path.startsWith("/read/cv") || path.startsWith("/opus/"));
      }
      if (cfg.platform === "wechat_mp") {
        return host === "mp.weixin.qq.com" && path.startsWith("/s");
      }
    } catch {
      return false;
    }
    return false;
  };

  if (cfg.mode === "article") {
    try {
      await page.goto(cfg.articleUrl, { timeout: 60000 });
    } catch (error) {
      await th.finish({ keep: "all" }).catch(() => {});
      emit({ ok: false, skipped: true, reason: "打不开这篇公开文章：" + String(error).slice(0, 160) });
      process.exit(0);
    }
    await page.waitForLoadState("load").catch(() => {});
    await page.waitForTimeout(1200);
    const finalUrl = await page.url();
    if (!urlOk(finalUrl)) {
      await th.finish({ keep: "all" }).catch(() => {});
      emit({ ok: false, skipped: true, reason: "打开的页面不是公开公众号文章（可能被重定向或需要登录）" });
      process.exit(0);
    }
    const title = await readTitle();
    const structure = await readArticle();
    await th.finish({ keep: "all" }).catch(() => {});
    if (!structure) {
      emit({ ok: false, skipped: true, reason: "文章正文容器没有读到，可能改版、删除或需要登录" });
      process.exit(0);
    }
    emit({ ok: true, items: [{ title, url: finalUrl, signals: {}, structure }] });
    process.exit(0);
  }

  try {
    await page.goto(cfg.searchUrl, { timeout: 60000 });
  } catch (error) {
    // 搜索页的广告 / 埋点常让 load 事件迟迟不触发；导航已提交就继续读 DOM。
    if (!/Timeout/i.test(String(error))) throw error;
  }
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(1200);
  const searchDiag = { wanted: cfg.searchUrl, landed: await page.url(), title: await page.title() };
  await page.waitForSelector(cfg.itemSelector, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
  for (let i = 0; i < 2; i += 1) {
    await page.evaluate(() => window.scrollBy(0, Math.max(600, window.innerHeight)));
    await page.waitForTimeout(800);
  }

  const candidates = await page.evaluate((config) => {
    const pick = (node, selector) => {
      if (!selector) return null;
      try {
        return node.querySelector(selector);
      } catch {
        return null;
      }
    };
    const out = [];
    const seen = new Set();
    let nodes = [];
    try {
      nodes = [...document.querySelectorAll(config.itemSelector)];
    } catch {
      nodes = [];
    }
    for (const node of nodes) {
      if (out.length >= 16) break;
      const titleHit = pick(node, config.titleSelector);
      const linkHit = pick(node, config.linkSelector);
      const titleEl = titleHit || (config.strict ? null : node);
      const linkEl = linkHit || (config.strict ? null : node.querySelector("a"));
      const title = (titleEl?.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 200);
      let href = linkEl ? linkEl.getAttribute("href") || linkEl.href || "" : "";
      // 小红书新版卡片里，隐藏的 /explore/ 链接不带 xsec_token，直接开会跳 404；
      // 带 token 的 /search_result/ 链接才和搜索页同权，优先取它。
      if (config.platform === "xiaohongshu") {
        const links = [...node.querySelectorAll(config.linkSelector)];
        const withToken = links.find((item) =>
          String(item.getAttribute("href") || "").includes("xsec_token="),
        );
        if (withToken) href = withToken.getAttribute("href") || withToken.href || href;
      }
      let url = "";
      try {
        url = new URL(href, location.origin).toString();
      } catch {
        url = "";
      }
      if (title.length < 2 || !url || seen.has(url)) continue;
      seen.add(url);
      const signals = {};
      for (const metric of config.metricSelectors || []) {
        const el = pick(node, metric.selector);
        if (!el) continue;
        const text = (el.textContent || "").replace(/\\s+/g, " ").trim();
        if (text) signals[metric.label] = text.slice(0, 40);
      }
      out.push({ title, url, signals });
    }
    return out;
  }, cfg);

  const hinted = await loginHint();
  if (candidates.length === 0) {
    await th.finish({ keep: "all" }).catch(() => {});
    emit({
      ok: false,
      skipped: true,
      reason: hinted
        ? "页面要求登录或验证，先扫码 / 完成验证后再抓"
        : "搜索页没有读到公开条目（可能改版或需要登录）：" + searchDiag.landed,
    });
    process.exit(0);
  }

  const scored = candidates
    .map((item, index) => ({ item, index, score: scoreOf(item.signals) }))
    .filter((entry) => entry.score === null || entry.score >= threshold);
  scored.sort((a, b) => {
    if (a.score === null && b.score === null) return a.index - b.index;
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return b.score - a.score;
  });

  const items = [];
  let attempts = 0;
  let lastSkip = null;
  for (const entry of scored) {
    if (items.length >= cfg.maxSamples || attempts >= 8) break;
    const candidate = entry.item;
    if (!cfg.bing && !urlOk(candidate.url)) continue;
    attempts += 1;
    if (items.length > 0) await page.waitForTimeout(1500);
    try {
      await page.goto(candidate.url, { timeout: 60000 });
    } catch {
      lastSkip = "条目页打不开";
      continue;
    }
    await page.waitForLoadState("load").catch(() => {});
    await page.waitForTimeout(1000);
    const finalUrl = await page.url();
    if (!urlOk(finalUrl)) {
      lastSkip = (cfg.bing ? "搜索结果不是公众号文章：" : "条目页跳到了非条目地址：") + finalUrl.slice(0, 120);
      continue;
    }
    const title = (await readTitle()) || candidate.title;
    const structure = await readArticle();
    if (!structure) {
      lastSkip = "条目页没有读到正文容器";
      continue;
    }
    items.push({ title, url: finalUrl, signals: candidate.signals, structure });
  }

  await th.finish({ keep: "all" }).catch(() => {});
  if (items.length === 0) {
    emit({
      ok: false,
      skipped: true,
      reason: lastSkip
        ? "没有读到可用样本：" + lastSkip
        : "搜索页有结果，但都低于信号阈值或结构读取失败",
    });
    process.exit(0);
  }
  emit({ ok: true, items });
} catch (error) {
  if (task && th) await th.handOff().catch(() => {});
  emit({ ok: false, skipped: true, reason: "读取公开页面失败：" + String(error).slice(0, 200) });
  process.exit(0);
}
`;

async function collectStructureSource(
  job: StructureCollectJob | StructureArticleJob,
): Promise<StructureCollectResult> {
  const config = structureScriptConfig(job);
  if (!config) {
    return { ok: false, skipped: true, reason: "不认识的平台或没有可读的公开页面" };
  }
  const scriptPath = writeNamedScript(
    `structure-${config.platform}-${Date.now()}`,
    STRUCTURE_SCRIPT(config),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<StructureCollectResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    skipped: true,
    proxy: result.proxy,
    reason:
      `ego lite 没有返回结构样本结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/**
 * 公众号单篇读取（ADR-108）：主人粘贴一条公开文章链接后，用 ego lite 在
 * 真实浏览器空间里正常打开，等渲染完成再读标题、作者、发布时间与正文
 * 纯文本。不做自动搜索、不做每日抓取、不伪装 UA、不绕验证码。
 */
const WECHAT_CAPTURE_SCRIPT = (url: string) => `const cfg = { url: ${JSON.stringify(url)} };
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
try {
${spaceOwnershipSource({
  space: SPACE_WECHAT_MP,
  emit: "emit",
  actionLabel: "读公众号文章",
  skipKind: "skipped",
  field: "reason",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_WECHAT_MP,
  role: "readonly",
  source: "wechat-capture",
  registryFile: tabRegistryFor(SPACE_WECHAT_MP),
  maxTabs: TAB_LIMIT,
})}

  const page = (await th.acquire({ url: cfg.url, role: "readonly" })).page;
  try {
    await page.goto(cfg.url, { timeout: 60000 });
  } catch (error) {
    emit({ ok: false, skipped: true, reason: "打不开这篇公众号文章：" + String(error).slice(0, 160) });
    await th.handOff();
    process.exit(0);
  }
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForSelector("#js_content", { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const finalUrl = await page.url();
  if (!/^https?:\\/\\/mp\\.weixin\\.qq\\.com\\/s/.test(finalUrl)) {
    emit({ ok: false, skipped: true, reason: "打开后跳到了非公众号文章页面（可能需要登录或链接失效）" });
    await th.handOff();
    process.exit(0);
  }

  const data = await page.evaluate(() => {
    const text = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return "";
      return (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
    };
    const meta = (selector) => {
      const el = document.querySelector(selector);
      return el ? (el.getAttribute("content") || "").trim() : "";
    };
    const content = document.querySelector("#js_content");
    const bodyText = content
      ? (content.innerText || content.textContent || "")
          .replace(/\\r/g, "")
          .split(/\\n+/)
          .map((line) => line.replace(/\\s+/g, " ").trim())
          .filter(Boolean)
          .join("\\n")
      : "";
    const html = document.documentElement.innerHTML;
    const ctMatch = /var\\s+ct\\s*=\\s*"(\\d{9,12})"/.exec(html);
    const createTimeMatch = /var\\s+createTime\\s*=\\s*['"]([^'"]+)['"]/.exec(html);
    const publishTime = text("#publish_time");
    return {
      title:
        text("#activity-name") ||
        text("h1.rich_media_title") ||
        meta("meta[property='og:title']") ||
        (document.title || "").trim(),
      author:
        text("#js_name") ||
        text(".rich_media_meta_nickname") ||
        meta("meta[property='og:article:author']"),
      publishedAt: ctMatch ? new Date(Number(ctMatch[1]) * 1000).toISOString() : "",
      publishedText: publishTime || (createTimeMatch ? createTimeMatch[1] : ""),
      bodyText,
      pageText: (document.body ? document.body.innerText : "").slice(0, 2000),
    };
  });

  if (!data.title || !data.bodyText) {
    const hint = String(data.pageText || "");
    let reason = "页面没有读到标题或正文，可能已删除、需要登录或改版";
    if (/环境异常|完成验证|去验证/.test(hint)) {
      reason = "页面停在验证 / 环境异常提示，已停止（不绕验证码）";
    } else if (/该内容已被发布者删除|此内容因违规无法查看/.test(hint)) {
      reason = "文章已被删除或不可见";
    } else if (/访问过于频繁|请求过于频繁/.test(hint)) {
      reason = "站点提示访问过于频繁，已停止";
    }
    emit({ ok: false, skipped: true, reason });
    await th.handOff();
    process.exit(0);
  }

  await th.finish({ keep: "all" }).catch(() => {});
  emit({
    ok: true,
    item: {
      url: finalUrl,
      title: data.title,
      author: data.author || null,
      publishedAt: data.publishedAt || null,
      publishedText: data.publishedText || null,
      bodyText: data.bodyText,
    },
  });
} catch (error) {
  if (task) await th.handOff().catch(() => {});
  emit({ ok: false, skipped: true, reason: "读取公众号文章失败：" + String(error).slice(0, 200) });
  process.exit(0);
}
`;

async function collectWeChatCapture(url: string): Promise<WeChatCaptureResult> {
  if (!/^https?:\/\/mp\.weixin\.qq\.com\/s/.test(url)) {
    return { ok: false, skipped: true, reason: "不是公众号文章链接" };
  }
  const scriptPath = writeNamedScript(
    `capture-wechat-${Date.now()}`,
    WECHAT_CAPTURE_SCRIPT(url),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<WeChatCaptureResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    skipped: true,
    proxy: result.proxy,
    reason:
      `ego lite 没有返回公众号读取结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

async function collectRadarSource(job: RadarCollectJob): Promise<RadarCollectResult> {
  const source = getRadarSource(job.platform);
  if (!source) {
    return { ok: false, skipped: true, reason: "不认识的选题来源" };
  }
  const target = resolveRadarTarget(source, job.keyword);
  if (!source.publiclyAccessible || !target) {
    return {
      ok: false,
      skipped: true,
      reason: source.unavailableReason ?? "这个来源没有可读的公开页面",
    };
  }
  // 只改入口 URL、选择器与条数上限；平台名等保持原配置。
  const config: RadarSourceConfig = {
    ...source,
    entryUrl: target.entryUrl,
    selectors: target.selectors,
    maxItems: target.maxItems,
    // 搜索页要求选择器真的命中；feed 保留 v1 的宽松兜底。
    strict: target.mode === "search",
  };
  const scriptPath = writeNamedScript(
    `radar-${source.platform}-${Date.now()}`,
    RADAR_SCRIPT(config),
  );
  const result = await egoRun(scriptPath);
  const parsed = parseEgoPayload<RadarCollectResult>(result.stdout, result.stderr);
  if (parsed) return { ...parsed, proxy: result.proxy };
  return {
    ok: false,
    skipped: true,
    proxy: result.proxy,
    reason:
      `ego lite 没有返回雷达结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- HTTP ---------------- */

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

/**
 * 登录态只读检测（ADR-109）。
 *
 * 依次打开发布页 / 后台首页，只看「是否被跳到登录页、是否弹登录框」，
 * 不扫码、不填表、不点任何发布按钮，也不读取页面正文以外的内容。
 * 判断不出来返回 loggedIn: null，交给平台记 unknown。
 */
const LOGIN_STATUS_SCRIPT = (platforms: string[], spaceName: string) => `
const platforms = ${JSON.stringify(platforms)};
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
const finish = async (payload) => {
  emit(payload);
  try {
    if (task) await th.finish({ keep: "all" });
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
};
try {
${spaceOwnershipSource({
  space: spaceName,
  emit: "emit",
  actionLabel: "检测登录态",
  skipKind: "skipped",
  declareTask: false,
})}
${egoTabsSource({
  space: spaceName,
  role: "readonly",
  source: "login-status",
  registryFile: tabRegistryFor(spaceName),
  maxTabs: TAB_LIMIT,
})}
${publishAgentSource({ errorDir: PUBLISH_ERROR_DIR, jobId: "login-status" })}

  const checks = {
    xiaohongshu: {
      url: "https://creator.xiaohongshu.com/publish/publish?source=official",
      detect: () => {
        const href = location.href;
        const text = document.body.innerText || "";
        if (/\\/login|passport|website-login/i.test(href)) {
          return { loggedIn: false, detail: "打开发布页被跳到登录页" };
        }
        const modal = document.querySelector(
          '.login-modal, [class*="login-modal"], [class*="login-container"], [class*="loginDialog"]',
        );
        if (modal && modal.getBoundingClientRect().width > 0) {
          return { loggedIn: false, detail: "发布页弹出登录框" };
        }
        if (/扫码登录|登录后发布/.test(text)) {
          return { loggedIn: false, detail: "页面提示扫码登录" };
        }
        return { loggedIn: true, detail: "发布页可正常打开" };
      },
    },
    douyin: {
      url: "https://creator.douyin.com/creator-micro/content/upload",
      detect: () => {
        const href = location.href;
        const text = document.body.innerText || "";
        if (/\\/login|passport|sso/i.test(href)) {
          return { loggedIn: false, detail: "打开发布页被跳到登录页" };
        }
        if (/扫码登录|登录后发布|手机号登录|验证码登录/.test(text)) {
          return { loggedIn: false, detail: "页面提示扫码登录" };
        }
        return { loggedIn: true, detail: "创作中心可正常打开" };
      },
    },
    wechat_mp: {
      url: "https://mp.weixin.qq.com/",
      detect: () => {
        const href = location.href;
        const text = document.body.innerText || "";
        if (/token=\\d+/.test(href)) {
          return { loggedIn: true, detail: "公众号后台首页已登录" };
        }
        if (/\\/login|cgi-bin\\/loginpage|scanlogin/i.test(href)) {
          return { loggedIn: false, detail: "被跳到公众号登录页" };
        }
        if (/扫码登录|请使用微信扫描|微信公众平台/.test(text)) {
          return { loggedIn: false, detail: "页面提示扫码登录" };
        }
        return { loggedIn: null, detail: "页面可打开，但读不到登录标志" };
      },
    },
    wechat_channels: {
      url: "https://channels.weixin.qq.com/platform/post/create",
      detect: () => {
        const href = location.href;
        const text = document.body.innerText || "";
        if (/\\/login/i.test(href) || /登录视频号助手|扫码登录/.test(text)) {
          return { loggedIn: false, detail: "视频号助手跳到扫码登录页" };
        }
        return { loggedIn: true, detail: "视频号助手可正常打开" };
      },
    },
    deepseek: {
      url: "https://platform.deepseek.com/usage",
      detect: async () => {
        const href = location.href;
        if (/\\/login|sign_in|passport/i.test(href)) {
          return { loggedIn: false, detail: "用量页跳到登录页，需要重新登录" };
        }
        let token = "";
        try {
          const parsed = JSON.parse(localStorage.getItem("userToken") || "{}");
          token = parsed && parsed.value ? String(parsed.value) : "";
        } catch {
          token = "";
        }
        if (!token) {
          return { loggedIn: false, detail: "没有登录令牌，需要重新登录 platform.deepseek.com" };
        }
        try {
          const res = await fetch("https://platform.deepseek.com/api/v0/users/get_user_summary", {
            headers: { authorization: token, accept: "*/*", "x-client-locale": "zh_CN" },
            credentials: "include",
          });
          const body = await res.json();
          if (body && body.code === 0) {
            return { loggedIn: true, detail: "用量页可读取" };
          }
          if (body && (body.code === 40002 || body.code === 40003)) {
            return { loggedIn: false, detail: "登录信息已失效，需要重新登录" };
          }
          return { loggedIn: null, detail: "用量接口返回 code " + (body && body.code) };
        } catch (error) {
          return { loggedIn: null, detail: "读取登录态失败：" + String(error).slice(0, 100) };
        }
      },
    },
  };

  const hosts = {
    xiaohongshu: "creator.xiaohongshu.com",
    douyin: "creator.douyin.com",
    wechat_mp: "mp.weixin.qq.com",
    wechat_channels: "channels.weixin.qq.com",
    deepseek: "platform.deepseek.com",
  };
  const results = {};
  const pagesUsed = [];
  for (const platform of platforms) {
    const check = checks[platform];
    if (!check) {
      results[platform] = {
        loggedIn: null,
        detail: "桥接不支持这个平台的登录检测",
      };
      continue;
    }
    if (paLeft() < 15000) {
      results[platform] = {
        loggedIn: null,
        detail: "登录检测预算快用完，这一项下轮再查",
      };
      continue;
    }
    let page = null;
    try {
      const target = await th.acquire({
        host: hosts[platform],
        role: "readonly",
        allowPublish: true,
      });
      page = target.page;
      await paDenyPermissions(page);
      const current = await page.url().catch(() => "");
      if (!current.includes(hosts[platform])) {
        await page.goto(check.url, { timeout: 45000 });
        await page.waitForLoadState("load").catch(() => {});
        await page.waitForTimeout(1500);
      }
      results[platform] = await page.evaluate(check.detect);
      pagesUsed.push({
        platform,
        url: await page.url().catch(() => check.url),
        page: page.label,
        reused: target.reused,
      });
    } catch (error) {
      results[platform] = {
        loggedIn: null,
        detail: "打开页面失败：" + String(error).slice(0, 120),
      };
      if (page) {
        pagesUsed.push({
          platform,
          url: await page.url().catch(() => ""),
          page: page.label,
          reused: true,
        });
      }
    }
  }
  await finish({ ok: true, platforms: results, pages: pagesUsed });
} catch (error) {
  try {
    if (task) await th.finish({ keep: "all" }).catch(() => {});
  } catch {}
  emit({
    ok: false,
    skipped: true,
    message: "登录态检测失败（页面可能改版）：" + String(error).slice(0, 200),
    platforms: {},
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
}
`;

interface BridgeLoginCheck {
  loggedIn?: boolean | null;
  detail?: string;
}

interface BridgeLoginResult {
  ok: boolean;
  skipped?: boolean;
  message?: string;
  platforms?: Record<string, BridgeLoginCheck>;
  /** 这次检测真正用到的页面 / 复用的标签页（ADR-123）。 */
  pages?: EgoPageRecord[];
  proxy?: ProxyMode;
}

/** 一次 ego 运行检查多个平台；桥接自身只认五个平台账号（含 DeepSeek 平台）。 */
async function checkPlatformLoginStatuses(
  platforms: string[],
): Promise<BridgeLoginResult> {
  const supported = platforms.filter((platform) =>
    ["xiaohongshu", "douyin", "wechat_mp", "wechat_channels", "deepseek"].includes(platform),
  );
  const unsupported = platforms.filter((platform) => !supported.includes(platform));
  const results: Record<string, BridgeLoginCheck> = {};
  for (const platform of unsupported) {
    results[platform] = { loggedIn: null, detail: "桥接不支持这个平台的登录检测" };
  }

  // ADR-133：每个平台在自己的 Space 里检测，避免一个 Space 同时堆五个平台页面。
  // 每个平台一次 ego 运行，串行队列会按顺序执行。
  const pages: EgoPageRecord[] = [];
  let responded = 0;
  let lastError: string | null = null;
  for (const platform of supported) {
    const spaceName = mediaSpaceFor(platform);
    const scriptPath = writeNamedScript(
      `login-status-${platform}-${Date.now()}`,
      LOGIN_STATUS_SCRIPT([platform], spaceName),
    );
    const run = await egoRun(scriptPath);
    const payload = parseEgoPayload<BridgeLoginResult>(run.stdout, run.stderr);
    if (!payload) {
      lastError = (run.stderr || "ego 没有返回登录检测结果").trim().slice(-300);
      results[platform] = { loggedIn: null, detail: lastError || "ego 没有返回登录检测结果" };
      continue;
    }
    responded += 1;
    Object.assign(results, payload.platforms ?? {});
    if (Array.isArray(payload.pages)) pages.push(...payload.pages);
  }
  if (pages.length > 0) recordEgoPages(pages, "login-status");
  if (supported.length > 0 && responded === 0) {
    return {
      ok: false,
      skipped: true,
      message: lastError || "ego 没有返回登录检测结果",
      platforms: results,
      pages,
    };
  }

  // 有官方接口凭据时不依赖浏览器登录；只说明「凭据已配置」，不冒充验证通过。
  if (
    results.wechat_mp &&
    process.env.WECHAT_MP_APPID &&
    process.env.WECHAT_MP_APPSECRET
  ) {
    results.wechat_mp = {
      loggedIn: true,
      detail: "官方 API 凭据已配置（未校验接口可用性）",
    };
  }

  return { ok: true, platforms: results, pages };
}

interface XianyuPageLoginResult {
  ok: boolean;
  skipped?: boolean;
  message?: string;
  url?: string;
  title?: string;
  proxy?: ProxyMode;
}

/**
 * 让 ego lite 里打开的闲鱼工具页面带上当前 token（ADR-114）。
 *
 * 只做一件事：在工具的 /login 同源页面把 data/xianyu-auth.json 里的
 * auth_token / refresh_token 写进 localStorage，再打开首页确认不再停在登录页。
 * 不输密码、不改工具代码、不打印 token；页面自己的登录表单一次都不用碰。
 */
const XIANYU_PAGE_LOGIN_SCRIPT = (base: string, tokenFile: string) => `
import { readFileSync } from "node:fs";
const state = JSON.parse(readFileSync(${JSON.stringify(tokenFile)}, "utf8"));
if (!state.accessToken || !state.refreshToken) {
  console.log("MEDIA_RESULT:" + JSON.stringify({ ok: false, skipped: true, message: "登录态文件缺少 access / refresh" }));
  process.exit(0);
}
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
const finish = async (payload) => {
  emit(payload);
  try {
    if (task) await th.finish({ keep: [] });
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.exit(0);
};
try {
${spaceOwnershipSource({
  space: SPACE_WECHAT_MP,
  emit: "emit",
  actionLabel: "同步闲鱼工具页面登录",
  skipKind: "skipped",
  field: "message",
  declareTask: false,
})}
${egoTabsSource({
  space: SPACE_WECHAT_MP,
  role: "readonly",
  source: "xianyu-page-login",
  registryFile: tabRegistryFor(SPACE_WECHAT_MP),
  maxTabs: TAB_LIMIT,
})}
  const page = (
    await th.acquire({ url: ${JSON.stringify(`${base}/login`)}, role: "readonly" })
  ).page;
  await page.goto(${JSON.stringify(`${base}/login`)}, { timeout: 60000 });
  await page.evaluate((s) => {
    localStorage.setItem("auth_token", s.accessToken);
    localStorage.setItem("refresh_token", s.refreshToken);
    localStorage.setItem(
      "auth-storage",
      JSON.stringify({
        state: {
          token: s.accessToken,
          refreshToken: s.refreshToken,
          isAuthenticated: true,
        },
        version: 0,
      }),
    );
    return true;
  }, { accessToken: state.accessToken, refreshToken: state.refreshToken });
  await page.goto(${JSON.stringify(`${base}/`)}, { timeout: 60000 });
  await page.waitForTimeout(3000);
  const info = await page.evaluate(() => ({
    href: location.href,
    title: document.title,
    hasToken: Boolean(localStorage.getItem("auth_token")),
    text: (document.body.innerText || "").slice(0, 200),
  }));
  let path = "";
  try {
    path = new URL(info.href, ${JSON.stringify(`${base}/`)}).pathname;
  } catch {}
  const stillLogin = /^\\/login(\\/|$)/.test(path);
  await finish({
    ok: info.hasToken && !stillLogin,
    url: info.href,
    title: info.title,
    message: stillLogin ? "页面仍停在登录页" : "工具页面已带登录态",
  });
} catch (error) {
  await finish({
    ok: false,
    skipped: true,
    message: String((error && error.message) || error).slice(-300),
  });
}
`;

async function syncXianyuToolPage(): Promise<XianyuPageLoginResult> {
  if (!existsSync(XIANYU_TOKEN_FILE)) {
    return {
      ok: false,
      skipped: true,
      message: "没有 data/xianyu-auth.json，先恢复闲鱼登录态",
    };
  }
  const scriptPath = writeNamedScript(
    `xianyu-page-login-${Date.now()}`,
    XIANYU_PAGE_LOGIN_SCRIPT(XIANYU_BASE, XIANYU_TOKEN_FILE),
  );
  const run = await egoRun(scriptPath);
  const payload = parseEgoPayload<XianyuPageLoginResult>(run.stdout, run.stderr);
  if (!payload) {
    return {
      ok: false,
      skipped: true,
      message:
        (run.stderr || "ego 没有返回工具页面登录结果").trim().slice(-300) ||
        "ego 没有返回工具页面登录结果",
      proxy: run.proxy,
    };
  }
  return { ...payload, proxy: run.proxy };
}

function authorized(req: IncomingMessage): boolean {  if (!TOKEN) return false;
  return req.headers.authorization === `Bearer ${TOKEN}`;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  return JSON.parse(text) as unknown;
}

async function handlePublish(job: PublishJob): Promise<PublishResult> {
  if (job.platform === "xiaohongshu") return publishXiaohongshu(job);
  if (job.platform === "douyin") return publishDouyin(job);
  if (job.platform === "wechat_mp") return publishWechatMp(job);
  return { ok: false, message: `${job.platform} 是视频平台，第一版还没接` };
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (arg === "--check") {
    const pause = readBridgePause();
    console.log(
      JSON.stringify(
        {
          ok: true,
          platformPaused: pause.active,
          platformPauseReason: pause.reason,
          platformPauseSince: pause.since,
          platformScopes: Object.fromEntries(
            PLATFORM_SCOPES.map((scope) => [
              scope,
              {
                active: isScopePaused(pause, scope),
                reason: pause.scopes[scope].reason,
              },
            ]),
          ),
          token: Boolean(TOKEN),
          ego: EGO,
          space: SPACE,
          jobDir: JOB_DIR,
          wechatApi: Boolean(process.env.WECHAT_MP_APPID && process.env.WECHAT_MP_APPSECRET),
          wechatMode: process.env.WECHAT_MP_APPID && process.env.WECHAT_MP_APPSECRET ? "api" : "page",
          douyinMode: "image-text",
          publishSelfHealing: true,
          publishPageReuse: true,
          publishUnknownState: true,
          publishDraftMode: true,
          publishModes: ["auto", "draft"],
          egoQueue: egoQueue.snapshot(),
          publishStepTimeoutMs: 60_000,
          publishChannelBudgetMs: 290_000,
          elementStrategies: ["text", "role", "css", "fallback"],
          videoDraftPlatforms: ["douyin", "wechat_channels"],
          commentsReadOnly: true,
          commentsMaxWorks: 5,
          commentsMaxComments: 50,
          metricsReadOnly: true,
          loginStatusReadOnly: true,
          loginStatusPlatforms: ["xiaohongshu", "douyin", "wechat_mp", "wechat_channels", "deepseek"],
          xianyuPageLogin: true,
          metricsMaxWorks: 5,
          metricsPlatforms: ["xiaohongshu", "douyin"],
          modelCostReadOnly: true,
          modelCostSource: DEEPSEEK_USAGE_PAGE.url,
          wechatArticleCapture: true,
          ingestReadOnly: true,
          ingestSources: ["github_trending", "hf_papers"],
          radarReadOnly: true,
          radarSources: RADAR_SOURCES.map((source) => ({
            platform: source.platform,
            public: source.publiclyAccessible,
            search: Boolean(source.search),
          })),
          structuresReadOnly: true,
          videoStructuresReadOnly: true,
          structureSources: ["xiaohongshu", "douyin", "wechat_mp", "bilibili"],
        },
        null,
        2,
      ),
    );
    return;
  }

  if (arg === "--dump-scripts") {
    // 回归测试用：把九类浏览器脚本按固定工单生成出来，交给 node --check 校验语法。
    // 只生成字符串，不连 ego、不打开页面。
    const fixture: PublishJob = {
      jobId: "check-scripts",
      platform: "douyin",
      title: "语法检查标题",
      body: "第一段正文。\n\n第二段正文。\n\n{{flow}}\n\n{{data}}",
      tags: ["测试"],
      images: [
        "data/ops/media-assets/episodes/check/cover.png",
        "data/ops/media-assets/episodes/check/flow.png",
        "data/ops/media-assets/episodes/check/data.png",
      ],
      coverPath: "data/ops/media-assets/episodes/check/cover.png",
      mediaPath: null,
      collectionId: null,
      collectionName: null,
      collectionDescription: null,
      autoClick: false,
    };
    const radar = getRadarSource("xiaohongshu");
    if (!radar) throw new Error("选题雷达缺少小红书来源配置");
    const works = [{ id: "note1", url: "https://www.xiaohongshu.com/explore/abc123" }];
    console.log(
      JSON.stringify({
        xiaohongshu: XHS_SCRIPT(fixture),
        douyin: DOUYIN_SCRIPT(fixture),
        wechat_mp_page: WECHAT_PAGE_SCRIPT(fixture),
        xhs_comments: XHS_COMMENT_SCRIPT(works, 5, 2500),
        metrics: METRICS_SCRIPT(works, 2500),
        metrics_douyin: DOUYIN_METRICS_SCRIPT(),
        model_cost_usage: MODEL_COST_USAGE_SCRIPT(DEEPSEEK_USAGE_PAGE),
        radar: RADAR_SCRIPT(radar),
        structure_wechat: STRUCTURE_SCRIPT(
          structureScriptConfig({
            platform: "wechat_mp",
            keyword: "简历",
            maxSamples: 3,
            minLikes: 0,
            minPlays: 0,
          }) ?? (() => {
            throw new Error("结构脚本配置生成失败");
          })(),
        ),
        structure_xhs: STRUCTURE_SCRIPT(
          structureScriptConfig({
            platform: "xiaohongshu",
            keyword: "简历",
            maxSamples: 3,
            minLikes: 0,
            minPlays: 0,
          }) ?? (() => {
            throw new Error("结构脚本配置生成失败");
          })(),
        ),
        video_douyin: VIDEO_DOUYIN_SCRIPT({
          jobId: "check-video-douyin",
          platform: "douyin",
          videoPath: "data/video-test/check.mp4",
          title: "测试草稿标题",
          body: "测试简介",
          tags: ["测试"],
          coverPath: null,
        }),
        video_wechat: VIDEO_WECHAT_SCRIPT({
          jobId: "check-video-wechat",
          platform: "wechat_channels",
          videoPath: "data/video-test/check.mp4",
          title: "测试草稿标题",
          body: "测试简介",
          tags: ["测试"],
          coverPath: null,
        }),
        login_status: LOGIN_STATUS_SCRIPT(
          ["xiaohongshu", "douyin", "wechat_mp", "wechat_channels"],
          SPACE_XIAOHONGSHU,
        ),
      }),
    );
    return;
  }

  if (arg === "--xianyu-page-login") {
    const pause = readBridgePause();
    if (isScopePaused(pause, "xianyu")) {
      console.error(scopePausedMessage(pause, "xianyu"));
      process.exit(1);
    }
    const result = await syncXianyuToolPage();
    console.log(result.message ?? (result.ok ? "工具页面已带登录态" : "工具页面同步失败"));
    if (result.url) console.log("页面：", result.url);
    process.exit(result.ok ? 0 : 1);
  }

  if (arg === "--login") {
    const pause = readBridgePause();
    if (isScopePaused(pause, "media")) {
      console.error(scopePausedMessage(pause, "media"));
      process.exit(1);
    }
    // ADR-133：每个平台在自己的 Space 里留一张登录页；不挤在同一个窗口。
    const targets = [
      {
        space: SPACE_XIAOHONGSHU,
        url: "https://creator.xiaohongshu.com/publish/publish?source=official",
        message: "已打开小红书创作中心，请扫码/登录。",
      },
      {
        space: SPACE_WECHAT_MP,
        url: "https://mp.weixin.qq.com/",
        message: "已打开公众号后台，请扫码/登录。",
      },
      {
        space: SPACE_DOUYIN,
        url: "https://creator.douyin.com/creator-micro/content/upload",
        message: "已打开抖音创作中心，请扫码/登录（只发图文）。",
      },
    ];
    mkdirSync(JOB_DIR, { recursive: true });
    for (const target of targets) {
      const script = `
const emit = (payload) => console.log("MEDIA_RESULT:" + JSON.stringify(payload));
let task;
${spaceOwnershipSource({
  space: target.space,
  emit: "emit",
  actionLabel: "打开登录页",
  skipKind: "manual",
  declareTask: false,
})}
${egoTabsSource({
  space: target.space,
  role: "publish",
  source: "login",
  registryFile: tabRegistryFor(target.space),
  maxTabs: TAB_LIMIT,
})}
const target = await th.acquire({ url: ${JSON.stringify(target.url)}, role: "publish" });
await target.page.goto(${JSON.stringify(target.url)}, { timeout: 60000 }).catch(() => {});
console.log(${JSON.stringify(target.message)});
await th.handOff();
`;
      const path = join(JOB_DIR, `login-${target.space}.mjs`);
      writeFileSync(path, script, "utf8");
      const result = await egoRun(path);
      console.log(result.stdout);
      if (result.stderr) console.error(result.stderr);
    }
    console.log("三个平台的登录页各自留在自己的 Space 里，登录完再关。");
    return;
  }

  if (!TOKEN) {
    console.error("缺少 MEDIA_BRIDGE_TOKEN。先在 .env.local 或系统环境变量里设置一个随机串。");
    process.exit(1);
  }

  const server = createServer(async (req, res) => {
    try {
      const pause = readBridgePause();

      if (req.method === "GET" && req.url === "/health") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        return sendJson(res, 200, {
          ok: true,
          platformPaused: pause.active,
          platformPauseReason: pause.reason,
          platformPauseSince: pause.since,
          platformScopes: Object.fromEntries(
            PLATFORM_SCOPES.map((scope) => [
              scope,
              {
                active: isScopePaused(pause, scope),
                reason: pause.scopes[scope].reason,
              },
            ]),
          ),
          ego: EGO,
          space: SPACE,
          spaces: [...MEDIA_SPACES],
          tabs: readTabStatus() ?? {
            available: false,
            limit: TAB_LIMIT,
            spaces: {},
          },
          wechatApi: Boolean(process.env.WECHAT_MP_APPID && process.env.WECHAT_MP_APPSECRET),
          wechatMode: process.env.WECHAT_MP_APPID && process.env.WECHAT_MP_APPSECRET ? "api" : "page",
          douyinMode: "image-text",
          publishSelfHealing: true,
          publishPageReuse: true,
          publishUnknownState: true,
          publishDraftMode: true,
          publishModes: ["auto", "draft"],
          egoQueue: egoQueue.snapshot(),
          publishStepTimeoutMs: 60_000,
          publishChannelBudgetMs: 290_000,
          elementStrategies: ["text", "role", "css", "fallback"],
          videoDraftPlatforms: ["douyin", "wechat_channels"],
          commentsReadOnly: true,
          radarReadOnly: true,
          metricsReadOnly: true,
          loginStatusReadOnly: true,
          loginStatusPlatforms: ["xiaohongshu", "douyin", "wechat_mp", "wechat_channels", "deepseek"],
          xianyuPageLogin: true,
          metricsMaxWorks: 5,
          metricsPlatforms: ["xiaohongshu", "douyin"],
          modelCostReadOnly: true,
          modelCostSource: DEEPSEEK_USAGE_PAGE.url,
          wechatArticleCapture: true,
          ingestReadOnly: true,
          ingestSources: ["github_trending", "hf_papers"],
          radarSources: RADAR_SOURCES.map((source) => ({
            platform: source.platform,
            public: source.publiclyAccessible,
            search: Boolean(source.search),
          })),
          structuresReadOnly: true,
          videoStructuresReadOnly: true,
          structureSources: ["xiaohongshu", "douyin", "wechat_mp", "bilibili"],
        });
      }

      // 平台自动化总暂停（ADR-124）：暂停时所有 POST 工单在入口拒绝，
      // 不校验工单字段、不调用 ego、不打开任何平台页面；/health 不受影响。
      const pauseDecision = bridgePauseDecision(req.method, req.url, pause);
      if (pauseDecision) {
        log("拒绝工单", req.url ?? "", "平台自动化已暂停", pause.reason ?? "");
        return sendJson(res, pauseDecision.status, {
          ...pauseDecision.body,
          since: pause.since,
          by: pause.by,
        });
      }

      if (req.method === "POST" && req.url === "/login-status") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as { platforms?: unknown };
        const platforms = Array.isArray(body.platforms)
          ? body.platforms.map(String).filter(Boolean).slice(0, 7)
          : [];
        if (platforms.length === 0) {
          return sendJson(res, 400, { ok: false, message: "缺少 platforms" });
        }
        const result = await checkPlatformLoginStatuses(platforms);
        log(
          "登录态检测",
          platforms.join(","),
          result.ok ? "ok" : result.skipped ? "skipped" : "failed",
        );
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && req.url === "/xianyu/page-login") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const result = await syncXianyuToolPage();
        log(
          "闲鱼工具页面同步",
          result.ok ? "ok" : result.skipped ? "skipped" : "failed",
          result.message ?? "",
        );
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && req.url === "/publish") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<PublishJob>;
        if (!body.jobId || !body.platform || !body.title || !body.body) {
          return sendJson(res, 400, { ok: false, message: "工单缺字段" });
        }
        const requestedMode =
          body.mode === "draft" ? "draft" : body.mode === "auto" ? "auto" : null;
        const autoClick =
          requestedMode === null ? body.autoClick !== false : requestedMode === "auto";
        const job: PublishJob = {
          jobId: String(body.jobId),
          platform: body.platform,
          title: String(body.title),
          body: String(body.body),
          tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
          images: Array.isArray(body.images) ? body.images.map(String) : [],
          coverPath: body.coverPath ?? null,
          mediaPath: body.mediaPath ?? null,
          collectionId: body.collectionId ?? null,
          collectionName: body.collectionName ?? null,
          collectionDescription: body.collectionDescription ?? null,
          autoClick,
          mode: requestedMode ?? (autoClick ? "auto" : "draft"),
          precheckExisting: body.precheckExisting === true,
        };
        log(
          "收到工单",
          job.jobId,
          job.platform,
          job.mode === "draft" ? "草稿模式·不点发布" : job.autoClick ? "自动点" : "只填写",
          job.precheckExisting ? "重发先查已发" : "",
        );
        try {
          const result = await handlePublish(job);
          log("工单结果", job.jobId, result.ok, result.publishState ?? "", result.message ?? "");
          return sendJson(res, result.ok || result.manual ? 200 : 502, result);
        } catch (error) {
          // 单个渠道异常只回失败，不拖垮桥接进程；平台侧会记 failed 并继续其他渠道。
          const message = "发布桥接异常：" + String(error instanceof Error ? error.message : error).slice(0, 240);
          log("工单异常", job.jobId, message);
          return sendJson(res, 502, { ok: false, message, snapshotPath: null });
        }
      }

      if (req.method === "POST" && req.url === "/video-draft") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<VideoDraftJob>;
        if (
          !body.jobId ||
          !body.title ||
          !body.body ||
          !body.videoPath ||
          (body.platform !== "douyin" && body.platform !== "wechat_channels")
        ) {
          return sendJson(res, 400, { ok: false, message: "草稿工单缺字段或平台不支持" });
        }
        if (!existsSync(body.videoPath)) {
          return sendJson(res, 400, { ok: false, message: "成片文件不存在" });
        }
        const job: VideoDraftJob = {
          jobId: String(body.jobId),
          platform: body.platform,
          videoPath: absolute(String(body.videoPath)) ?? String(body.videoPath),
          title: String(body.title),
          body: String(body.body),
          tags: Array.isArray(body.tags) ? body.tags.map(String).slice(0, 10) : [],
          coverPath: body.coverPath ? absolute(String(body.coverPath)) : null,
        };
        log("收到成片草稿", job.jobId, job.platform, "不点发布");
        const result = await uploadVideoDraft(job);
        log("成片草稿结果", job.jobId, result.ok, result.draftSaved ?? false, result.message ?? "");
        return sendJson(res, result.ok || result.manual || result.skipped ? 200 : 502, result);
      }

      if (req.method === "POST" && req.url === "/comments/collect") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<CommentCollectJob>;
        if (body.platform !== "xiaohongshu") {
          return sendJson(res, 400, { ok: false, message: "评论读取目前只支持小红书" });
        }
        const incoming = Array.isArray(body.works) ? body.works : [];
        if (incoming.length === 0 || incoming.length > 5) {
          return sendJson(res, 400, { ok: false, message: "一次只能读 1 到 5 条作品" });
        }
        const works: { id: string; url: string }[] = [];
        let invalid = 0;
        for (const item of incoming) {
          if (!item || typeof item.id !== "string") {
            invalid += 1;
            continue;
          }
          const url = readXhsNoteUrl(item.url);
          if (!url) {
            invalid += 1;
            continue;
          }
          works.push({ id: item.id.slice(0, 80), url });
        }
        if (works.length === 0) {
          return sendJson(res, 200, {
            ok: false,
            skipped: true,
            message: "没有可读的小红书公开笔记链接，先手动粘贴",
          });
        }
        const maxComments = Number.isInteger(body.maxComments)
          ? Math.min(50, Math.max(1, Number(body.maxComments)))
          : 50;
        const minGapMs = Number.isInteger(body.minGapMs)
          ? Math.min(10_000, Math.max(1_000, Number(body.minGapMs)))
          : 2500;
        log("收到评论采集", works.length, "条作品", invalid > 0 ? `跳过 ${invalid} 条` : "");
        const result = await collectXiaohongshuComments({
          platform: "xiaohongshu",
          works,
          maxComments,
          minGapMs,
        });
        log("评论采集结果", result.ok, result.skipped ?? false, result.comments?.length ?? 0);
        return sendJson(res, result.ok || result.skipped ? 200 : 502, result);
      }

      if (req.method === "POST" && req.url === "/metrics/collect") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<MetricCollectJob>;
        if (body.platform !== "xiaohongshu" && body.platform !== "douyin") {
          return sendJson(res, 400, { ok: false, message: "作品数据采集支持小红书和抖音" });
        }
        const incoming = Array.isArray(body.works) ? body.works : [];
        if (incoming.length === 0 || incoming.length > 5) {
          return sendJson(res, 400, { ok: false, message: "一次只能读 1 到 5 条作品" });
        }
        const minGapMs = Number.isInteger(body.minGapMs)
          ? Math.min(10_000, Math.max(1_000, Number(body.minGapMs)))
          : 2500;

        if (body.platform === "douyin") {
          const works: { id: string; title: string }[] = [];
          let invalid = 0;
          for (const item of incoming) {
            if (
              !item ||
              typeof item.id !== "string" ||
              typeof item.title !== "string" ||
              !item.title.trim()
            ) {
              invalid += 1;
              continue;
            }
            works.push({ id: item.id.slice(0, 80), title: item.title.slice(0, 120) });
          }
          if (works.length === 0) {
            return sendJson(res, 200, {
              ok: false,
              skipped: true,
              message: "没有带标题的抖音作品可到创作中心匹配",
            });
          }
          log("收到抖音作品数据采集", works.length, "条作品", invalid > 0 ? `跳过 ${invalid} 条` : "");
          const result = await collectDouyinMetrics({ works, minGapMs });
          log(
            "抖音作品数据采集结果",
            result.ok,
            result.skipped ?? false,
            result.results?.filter((item) => item.status === "ok").length ?? 0,
          );
          return sendJson(res, result.ok || result.skipped ? 200 : 502, result);
        }

        const works: { id: string; url: string }[] = [];
        let invalid = 0;
        for (const item of incoming) {
          if (!item || typeof item.id !== "string") {
            invalid += 1;
            continue;
          }
          const url = readXhsNoteUrl(item.url);
          if (!url) {
            invalid += 1;
            continue;
          }
          works.push({ id: item.id.slice(0, 80), url });
        }
        if (works.length === 0) {
          return sendJson(res, 200, {
            ok: false,
            skipped: true,
            message: "没有可读的小红书公开笔记链接",
          });
        }
        log("收到作品数据采集", works.length, "条作品", invalid > 0 ? `跳过 ${invalid} 条` : "");
        const result = await collectXiaohongshuMetrics({
          works,
          minGapMs,
        });
        log(
          "作品数据采集结果",
          result.ok,
          result.skipped ?? false,
          result.results?.filter((item) => item.status === "ok").length ?? 0,
        );
        return sendJson(res, result.ok || result.skipped ? 200 : 502, result);
      }

      if (req.method === "POST" && req.url === "/model-cost/usage") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as { provider?: string };
        if (body.provider !== undefined && body.provider !== "deepseek") {
          return sendJson(res, 400, { ok: false, message: "模型用量目前只支持 deepseek" });
        }
        log("收到模型用量读取");
        const result = await collectModelCostUsage();
        log("模型用量读取结果", result.ok, result.skipped ?? false, result.reason ?? "");
        return sendJson(res, result.ok || result.skipped ? 200 : 502, result);
      }

      if (req.method === "POST" && req.url === "/radar/collect") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<RadarCollectJob>;
        if (typeof body.platform !== "string" || !body.platform.trim()) {
          return sendJson(res, 400, { ok: false, message: "缺少来源名" });
        }
        log("收到选题雷达采集", body.platform, body.keyword ?? "(feed)");
        const result = await collectRadarSource({
          platform: body.platform.trim(),
          keyword: typeof body.keyword === "string" ? body.keyword : undefined,
        });
        log("选题雷达结果", body.platform, result.ok, result.skipped ?? false, result.items?.length ?? 0);
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && req.url === "/ingest/collect") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as { source?: unknown; limit?: unknown };
        const source = typeof body.source === "string" ? body.source.trim() : "";
        if (source !== "github_trending" && source !== "hf_papers") {
          return sendJson(res, 400, { ok: false, message: "不认识的内容源" });
        }
        const limit = Math.max(1, Math.min(30, Number(body.limit) || 10));
        log("收到内容入库采集", source, String(limit));
        const result = await collectIngestSource(source, limit);
        log("内容入库结果", source, result.ok, result.skipped ?? false, result.items?.length ?? 0);
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && req.url === "/structures/collect") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<StructureCollectJob>;
        const platform = body.platform;
        if (
          platform !== "xiaohongshu" &&
          platform !== "douyin" &&
          platform !== "wechat_mp" &&
          platform !== "bilibili"
        ) {
          return sendJson(res, 400, { ok: false, message: "不认识的平台" });
        }
        log("收到结构样本采集", platform, body.keyword ?? "(feed)");
        const result = await collectStructureSource({
          platform,
          keyword: typeof body.keyword === "string" ? body.keyword : undefined,
          maxSamples: Number(body.maxSamples) || 3,
          minLikes: Number(body.minLikes) || 0,
          minPlays: Number(body.minPlays) || 0,
        });
        log("结构样本结果", platform, result.ok, result.skipped ?? false, result.items?.length ?? 0);
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && req.url === "/structures/video-collect") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<StructureVideoCollectJob>;
        const platform = body.platform;
        if (
          platform !== "xiaohongshu" &&
          platform !== "douyin" &&
          platform !== "wechat_channels" &&
          platform !== "bilibili"
        ) {
          return sendJson(res, 400, { ok: false, message: "不认识的视频平台" });
        }
        log("收到视频结构样本采集", platform, body.keyword ?? "(keyword)");
        const result = await collectStructureVideoSource({
          platform,
          keyword: typeof body.keyword === "string" ? body.keyword : undefined,
          maxSamples: Number(body.maxSamples) || 5,
          minLikes: Number(body.minLikes) || 0,
          minPlays: Number(body.minPlays) || 0,
        });
        log("视频结构样本结果", platform, result.ok, result.skipped ?? false, result.items?.length ?? 0);
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && req.url === "/capture/wechat") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as { url?: unknown };
        const url = typeof body.url === "string" ? body.url.trim() : "";
        if (!url) return sendJson(res, 400, { ok: false, message: "缺少文章链接" });
        log("收到公众号单篇读取", url.slice(0, 120));
        const result = await collectWeChatCapture(url);
        log(
          "公众号单篇结果",
          result.ok,
          result.skipped ?? false,
          result.item ? Array.from(result.item.bodyText).length : 0,
        );
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && req.url === "/structures/article") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<StructureArticleJob>;
        const url = typeof body.url === "string" ? body.url.trim() : "";
        if (!url) return sendJson(res, 400, { ok: false, message: "缺少文章链接" });
        log("收到结构文章拆解", url.slice(0, 120));
        const result = await collectStructureSource({ url });
        log("结构文章结果", result.ok, result.skipped ?? false, result.items?.length ?? 0);
        return sendJson(res, 200, result);
      }

      sendJson(res, 404, { ok: false, message: "没有这个接口" });
    } catch (error) {
      log("请求失败", error);
      sendJson(res, 500, {
        ok: false,
        message: error instanceof Error ? error.message.slice(0, 300) : String(error),
      });
    }
  });

  server.listen(PORT, "127.0.0.1", () => {
    log(`自媒体桥接已启动：http://127.0.0.1:${PORT}`);
    log(`Space：${SPACE}；ego：${EGO}`);
  });
}

await main();
