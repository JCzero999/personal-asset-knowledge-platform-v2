/**
 * 批量导入页面实机验收（ADR-032，隔离实例 + 生产包）。
 *
 * 用法：
 *   npm run build        （生产包必须是最新）
 *   node scripts/verify-import.mjs
 *   node scripts/verify-import.mjs --prod   （同一条命令，保留位）
 *
 * 独立端口 3139 + 临时数据库 + AUTH_MODE=mock，复用当前 .next 生产包，
 * 不碰 data/app.db。夹具含一个已完成的作业：两条成功、一条失败、一条重复跳过，
 * 以及「新建标签 / 新建分类 / 停止原因」三种总结内容。
 *
 * 覆盖（ADR-046 起）：导入分区只留目录 + 选择文件 + 导入选项，右侧作业列完全不出现；
 * 表单两栏随视口伸缩（1440 两栏、1180/390 单栏），目录左缘与横向溢出都量出来；
 * 提炼分区仍能读出待提炼作业、行内没有「看进度」，底部「导入新文件」能切回导入分区。
 *
 * 覆盖（ADR-047 起）：顶部四步说明；auto_off 停止原因读成「不是失败」并给出「继续提炼」；
 * 作业行标注「导入时关了自动提炼」、按钮读作「开启提炼并入队」；「看逐条」按需拉出条目、
 * 阶段徽标与四档筛选；点「继续提炼」后库里的 auto_extract 真的变成 1。
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const ROOT = path.resolve(import.meta.dirname, "..");
const NEXT_BIN = path.join(ROOT, "node_modules/next/dist/bin/next");
const CHROME = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].find((candidate) => candidate && existsSync(candidate));

const APP_PORT = Number(process.env.APP_PORT || 3139);
const CDP_PORT = Number(process.env.CDP_PORT || 9357);
const BASE = `http://localhost:${APP_PORT}`;
const OWNER_SUB = "mock-local-user";
const SHOTS = process.env.SHOT_DIR || path.join(os.tmpdir(), "pakp-import-shots");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const problems = [];
const facts = {};
const note = (label, value) => {
  facts[label] = value;
  console.log(`[fact] ${label}:`, typeof value === "string" ? value : JSON.stringify(value));
};

/* ------------------------------ 夹具 ------------------------------ */

const NOW = "2026-11-14T10:20:00.000Z";
const CATEGORY = { code: "product", label: "产品" };
const JOB = {
  id: "j0000000-0000-4000-8000-000000000001",
  name: "批量导入 2026-11-14 18:20",
  status: "done",
  total: 4,
  done: 2,
  failed: 1,
  skipped: 1,
  modelCalls: 12,
  summary: {
    newTags: ["选题方法", "复盘"],
    newCategories: [{ code: CATEGORY.code, label: CATEGORY.label }],
    stopReason: "达到模型调用上限 200，已停止自动提炼；草稿保留在待提炼",
  },
};

const ITEMS = [
  {
    id: "i0000000-0000-4000-8000-000000000001",
    objectId: "d0000000-0000-4000-8000-000000000001",
    filename: "选题四象限法.md",
    stage: "done",
    size: 4820,
    category: "文章",
    tags: ["选题方法"],
    confidence: 0.92,
    assets: 2,
    error: null,
    attempts: 0,
  },
  {
    id: "i0000000-0000-4000-8000-000000000002",
    objectId: "d0000000-0000-4000-8000-000000000002",
    filename: "开课检查清单.txt",
    stage: "done",
    size: 2104,
    category: "课程",
    tags: ["复盘"],
    confidence: 0.86,
    assets: 1,
    error: null,
    attempts: 0,
  },
  {
    id: "i0000000-0000-4000-8000-000000000003",
    objectId: "d0000000-0000-4000-8000-000000000003",
    filename: "复盘方法速览.html",
    stage: "failed",
    size: 9310,
    category: null,
    tags: [],
    confidence: null,
    assets: 0,
    error: "解析服务暂时不可用（第 2 次失败，稍后自动重试）",
    attempts: 2,
  },
  {
    id: "i0000000-0000-4000-8000-000000000004",
    objectId: "d0000000-0000-4000-8000-000000000004",
    filename: "旧版选题笔记.md",
    stage: "skipped",
    size: 3312,
    category: null,
    tags: [],
    confidence: null,
    assets: 0,
    error: null,
    attempts: 0,
  },
];

/**
 * 第二单：停在未提炼的草稿。导入分区不显示任何作业，提炼分区才是它的唯一落点。
 */
const PENDING_JOB = {
  id: "j0000000-0000-4000-8000-000000000002",
  name: "选题库补录",
  status: "partial",
  total: 3,
  done: 1,
  pendingExtract: 2,
  failed: 0,
  skipped: 0,
  modelCalls: 2,
};

const PENDING_ITEMS = [  {
    id: "i0000000-0000-4000-8000-000000000011",
    objectId: "d0000000-0000-4000-8000-000000000011",
    filename: "选题库-A.md",
    stage: "done",
    size: 1200,
    category: "文章",
    tags: ["选题方法"],
    confidence: 0.8,
    assets: 0,
    error: null,
    attempts: 0,
  },
  {
    id: "i0000000-0000-4000-8000-000000000012",
    objectId: "d0000000-0000-4000-8000-000000000012",
    filename: "选题库-B.md",
    stage: "pending_extract",
    size: 2200,
    category: "文章",
    tags: ["选题方法"],
    confidence: 0.7,
    assets: 0,
    error: "已按设置停在待提炼（未开启自动提炼）",
    attempts: 0,
  },
  {
    id: "i0000000-0000-4000-8000-000000000013",
    objectId: "d0000000-0000-4000-8000-000000000013",
    filename: "选题库-C.md",
    stage: "pending_extract",
    size: 3200,
    category: "文章",
    tags: ["选题方法"],
    confidence: 0.7,
    assets: 0,
    error: "已按设置停在待提炼（未开启自动提炼）",
    attempts: 0,
  },
];

/**
 * 第三单：复现 ADR-047 的黑盒现场——导入时关了自动提炼，用户点过「一键提炼」，
 * 条目已带本批标记（extract_batch_at）又被 auto_off 门槛原地归位（pending_extract），
 * 顶部进度停在 0%。页面必须说出原因并给出「继续提炼」。
 */
const AUTO_OFF_JOB = {
  id: "j0000000-0000-4000-8000-000000000003",
  name: "抖音作品补录",
  status: "partial",
  autoExtract: 0,
  total: 2,
  done: 0,
  pendingExtract: 2,
  failed: 0,
  skipped: 0,
  modelCalls: 0,
  extractCalls: 0,
  extractBudgetBase: 0,
  extractStartedAt: NOW,
  summary: {
    newTags: [],
    newCategories: [],
    stopReason: "未开启自动提炼：本作业 2 篇草稿已停在未提炼。",
    stopCode: "auto_off",
  },
};

const AUTO_OFF_ITEMS = [
  {
    id: "i0000000-0000-4000-8000-000000000021",
    objectId: "d0000000-0000-4000-8000-000000000021",
    filename: "抖音合集-01.md",
    stage: "pending_extract",
    size: 1500,
    category: "文章",
    tags: ["短视频"],
    confidence: 0.8,
    assets: 0,
    error: "未开启自动提炼：草稿停在未提炼。",
    attempts: 0,
    batchAt: NOW,
  },
  {
    id: "i0000000-0000-4000-8000-000000000022",
    objectId: "d0000000-0000-4000-8000-000000000022",
    filename: "抖音合集-02.md",
    stage: "pending_extract",
    size: 1800,
    category: "文章",
    tags: ["短视频"],
    confidence: 0.8,
    assets: 0,
    error: "未开启自动提炼：草稿停在未提炼。",
    attempts: 0,
    batchAt: NOW,
  },
];

/**
 * 第四单：上线前就已经停住的旧作业——summary 里只有 stopReason、没有 stopCode。
 * 页面必须靠「自动提炼关着 + 还有未提炼」补判 auto_off，读到同一句解释。
 */
const LEGACY_AUTO_OFF_JOB = {
  id: "j0000000-0000-4000-8000-000000000004",
  name: "旧批次补录",
  status: "partial",
  autoExtract: 0,
  total: 1,
  done: 0,
  pendingExtract: 1,
  failed: 0,
  skipped: 0,
  modelCalls: 0,
  extractCalls: 0,
  extractBudgetBase: 0,
  extractStartedAt: NOW,
  summary: {
    newTags: [],
    newCategories: [],
    stopReason: "未开启自动提炼：本作业 1 篇草稿已停在未提炼。",
  },
};

const LEGACY_AUTO_OFF_ITEMS = [
  {
    id: "i0000000-0000-4000-8000-000000000031",
    objectId: "d0000000-0000-4000-8000-000000000031",
    filename: "旧批次-01.md",
    stage: "pending_extract",
    size: 1100,
    category: "文章",
    tags: ["旧批次"],
    confidence: 0.7,
    assets: 0,
    error: "未开启自动提炼：草稿停在未提炼。",
    attempts: 0,
    batchAt: NOW,
  },
];

async function seedDatabase(file) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  migrate(drizzle(sqlite), { migrationsFolder: path.join(ROOT, "drizzle") });

  const insertCategory = sqlite.prepare(`
    insert into categories (code, label, normalized, sort_order, state, is_system, created_at, updated_at)
    values (?, ?, ?, 1, 'active', 0, ?, ?)
  `);
  const insertObject = sqlite.prepare(`
    insert into objects
      (id, type, title, description, library, source, origin, category_code, priority,
       owner_sub, status, ai_status, ai_score, value_level, value_scores,
       value_assessed_at, created_at, updated_at)
    values (?, 'work', ?, ?, 'external', 'imported', 'imported', ?, 'medium',
            ?, 'draft', null, null, null, null, null, ?, ?)
  `);
  const insertJob = sqlite.prepare(`
    insert into import_jobs
      (id, owner_sub, name, status, auto_extract, total, done, pending_extract, failed, skipped,
       model_calls, summary_json, error, extract_calls, extract_budget_base, extract_started_at,
       created_at, updated_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, ?, ?, ?, ?, ?)
  `);
  const insertItem = sqlite.prepare(`
    insert into import_items
      (id, job_id, filename, size_bytes, mime, content_hash, object_id, stage,
       resume_stage, attempts, error, ai_category, ai_tags_json, ai_confidence,
       assets_created, retry_at, extract_batch_at, created_at, updated_at)
    values (?, ?, ?, ?, null, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, ?, ?, ?)
  `);

  const run = sqlite.transaction(() => {
    insertCategory.run(CATEGORY.code, CATEGORY.label, "产品", NOW, NOW);
    for (const item of [...ITEMS, ...PENDING_ITEMS, ...AUTO_OFF_ITEMS, ...LEGACY_AUTO_OFF_ITEMS]) {
      insertObject.run(
        item.objectId,
        item.filename.replace(/\.[^.]+$/, ""),
        "批量导入落成的外库草稿",
        CATEGORY.code,
        OWNER_SUB,
        NOW,
        NOW,
      );
    }
    insertJob.run(
      JOB.id,
      OWNER_SUB,
      JOB.name,
      JOB.status,
      1,
      JOB.total,
      JOB.done,
      0,
      JOB.failed,
      JOB.skipped,
      JOB.modelCalls,
      JSON.stringify(JOB.summary),
      JOB.modelCalls,
      0,
      null,
      NOW,
      NOW,
    );
    insertJob.run(
      PENDING_JOB.id,
      OWNER_SUB,
      PENDING_JOB.name,
      PENDING_JOB.status,
      1,
      PENDING_JOB.total,
      PENDING_JOB.done,
      PENDING_JOB.pendingExtract,
      PENDING_JOB.failed,
      PENDING_JOB.skipped,
      PENDING_JOB.modelCalls,
      JSON.stringify({ newTags: [], newCategories: [], stopReason: null, stopCode: null }),
      PENDING_JOB.modelCalls,
      0,
      null,
      NOW,
      NOW,
    );
    insertJob.run(
      AUTO_OFF_JOB.id,
      OWNER_SUB,
      AUTO_OFF_JOB.name,
      AUTO_OFF_JOB.status,
      AUTO_OFF_JOB.autoExtract,
      AUTO_OFF_JOB.total,
      AUTO_OFF_JOB.done,
      AUTO_OFF_JOB.pendingExtract,
      AUTO_OFF_JOB.failed,
      AUTO_OFF_JOB.skipped,
      AUTO_OFF_JOB.modelCalls,
      JSON.stringify(AUTO_OFF_JOB.summary),
      AUTO_OFF_JOB.extractCalls,
      AUTO_OFF_JOB.extractBudgetBase,
      AUTO_OFF_JOB.extractStartedAt,
      NOW,
      NOW,
    );
    insertJob.run(
      LEGACY_AUTO_OFF_JOB.id,
      OWNER_SUB,
      LEGACY_AUTO_OFF_JOB.name,
      LEGACY_AUTO_OFF_JOB.status,
      LEGACY_AUTO_OFF_JOB.autoExtract,
      LEGACY_AUTO_OFF_JOB.total,
      LEGACY_AUTO_OFF_JOB.done,
      LEGACY_AUTO_OFF_JOB.pendingExtract,
      LEGACY_AUTO_OFF_JOB.failed,
      LEGACY_AUTO_OFF_JOB.skipped,
      LEGACY_AUTO_OFF_JOB.modelCalls,
      JSON.stringify(LEGACY_AUTO_OFF_JOB.summary),
      LEGACY_AUTO_OFF_JOB.extractCalls,
      LEGACY_AUTO_OFF_JOB.extractBudgetBase,
      LEGACY_AUTO_OFF_JOB.extractStartedAt,
      NOW,
      NOW,
    );
    for (const item of ITEMS) {
      insertItem.run(
        item.id,
        JOB.id,
        item.filename,
        item.size,
        `hash-${item.id}`,
        item.objectId,
        item.stage,
        item.stage === "failed" ? "classifying" : null,
        item.attempts,
        item.error,
        item.category,
        JSON.stringify(item.tags),
        item.confidence,
        item.assets,
        null,
        NOW,
        NOW,
      );
    }
    for (const item of PENDING_ITEMS) {
      insertItem.run(
        item.id,
        PENDING_JOB.id,
        item.filename,
        item.size,
        `hash-${item.id}`,
        item.objectId,
        item.stage,
        null,
        item.attempts,
        item.error,
        item.category,
        JSON.stringify(item.tags),
        item.confidence,
        item.assets,
        null,
        NOW,
        NOW,
      );
    }
    for (const item of AUTO_OFF_ITEMS) {
      insertItem.run(
        item.id,
        AUTO_OFF_JOB.id,
        item.filename,
        item.size,
        `hash-${item.id}`,
        item.objectId,
        item.stage,
        null,
        item.attempts,
        item.error,
        item.category,
        JSON.stringify(item.tags),
        item.confidence,
        item.assets,
        item.batchAt,
        NOW,
        NOW,
      );
    }
    for (const item of LEGACY_AUTO_OFF_ITEMS) {
      insertItem.run(
        item.id,
        LEGACY_AUTO_OFF_JOB.id,
        item.filename,
        item.size,
        `hash-${item.id}`,
        item.objectId,
        item.stage,
        null,
        item.attempts,
        item.error,
        item.category,
        JSON.stringify(item.tags),
        item.confidence,
        item.assets,
        item.batchAt,
        NOW,
        NOW,
      );
    }
  });
  run();
  sqlite.close();
}

/* ------------------------------ 进程 ------------------------------ */

function portInUse(port) {
  return new Promise((resolve) => {
    fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(600) })
      .then(() => resolve(true))
      .catch(() => resolve(false));
  });
}

async function waitForServer(url, timeoutMs = 120000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
    } catch {
      // 还没起来
    }
    await sleep(400);
  }
  throw new Error(`等待 ${url} 超时`);
}

async function startApp({ dbFile }) {
  if (await portInUse(APP_PORT)) throw new Error(`端口 ${APP_PORT} 已被占用`);
  const child = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(APP_PORT)], {
    cwd: ROOT,
    env: { ...process.env, AUTH_MODE: "mock", DATABASE_PATH: dbFile, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const logs = [];
  const collect = (chunk) => {
    logs.push(chunk.toString());
    if (logs.length > 400) logs.shift();
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  try {
    await waitForServer(`${BASE}/api/health`);
  } catch (error) {
    throw new Error(`${error.message}\n${logs.join("").slice(-3000)}`);
  }
  return { child, logs };
}

async function stopApp(app) {
  if (!app) return;
  spawn("taskkill", ["/pid", String(app.child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  const started = Date.now();
  while (Date.now() - started < 20000) {
    try {
      await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(800) });
    } catch {
      return;
    }
    await sleep(250);
  }
}

/* ------------------------------ CDP ------------------------------ */

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
        else entry.resolve(message.result);
        return;
      }
      const key = `${message.sessionId ?? ""}:${message.method}`;
      for (const fn of this.listeners.get(key) ?? []) fn(message.params);
      for (const fn of this.listeners.get(message.method) ?? []) fn(message.params, message.sessionId);
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`${method}: timeout`));
        }
      }, 60000);
    });
  }
  on(event, fn) {
    const list = this.listeners.get(event) ?? [];
    list.push(fn);
    this.listeners.set(event, list);
  }
}

async function waitForEndpoint(url, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return response.json();
    } catch {
      // Chrome 还没起来
    }
    await sleep(200);
  }
  throw new Error(`等待 ${url} 超时`);
}

async function launchBrowser() {
  if (!CHROME) throw new Error("找不到 Chrome / Edge，可设置 CHROME_PATH");
  const userDataDir = path.join(os.tmpdir(), `pakp-import-chrome-${Date.now()}`);
  const child = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );
  const version = await waitForEndpoint(`http://127.0.0.1:${CDP_PORT}/json/version`);
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  return { child, cdp: new Cdp(ws) };
}

async function openPage(cdp) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const page = {
    sessionId,
    consoleErrors: [],
    send: (method, params) => cdp.send(method, params, sessionId),
    async evaluate(expression) {
      const result = await cdp.send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description ?? "页面脚本执行失败");
      }
      return result.result?.value;
    },
    async goto(url) {
      const loaded = new Promise((resolve) => {
        cdp.on(`${sessionId}:Page.loadEventFired`, resolve);
        setTimeout(resolve, 20000);
      });
      await cdp.send("Page.navigate", { url }, sessionId);
      await loaded;
    },
    async waitFor(expression, timeoutMs = 60000, intervalMs = 150) {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        try {
          if (await page.evaluate(expression)) return true;
        } catch {
          // 页面还在导航
        }
        await sleep(intervalMs);
      }
      return false;
    },
    async setViewport({ width, height, dpr = 1, mobile = false }) {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: dpr,
        mobile,
        screenWidth: width,
        screenHeight: height,
      });
    },
    async screenshot(name) {
      const { data } = await page.send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
        fromSurface: true,
      });
      await mkdir(SHOTS, { recursive: true });
      const file = path.join(SHOTS, `${name}.png`);
      await writeFile(file, Buffer.from(data, "base64"));
      console.log(`[shot] ${file}`);
      return file;
    },
    async close() {
      await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
    },
  };
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  cdp.on(`${sessionId}:Runtime.consoleAPICalled`, (params) => {
    if (params.type !== "error") return;
    page.consoleErrors.push(
      params.args.map((arg) => arg.description ?? arg.value ?? "").join(" ").slice(0, 300),
    );
  });
  return page;
}

/* ------------------------------ 主流程 ------------------------------ */

const importSnapshot = `(() => {
  const el = (selector) => document.querySelector(selector);
  const box = (selector) => {
    const node = el(selector);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { left: Math.round(rect.left), width: Math.round(rect.width), top: Math.round(rect.top) };
  };
  const grid = el('.import-form') ? getComputedStyle(el('.import-form')).gridTemplateColumns : null;
  return {
    form: Boolean(el('.import-form')),
    columns: grid,
    nav: box('.import-nav'),
    upload: box('.import-panel[aria-labelledby="import-upload-heading"]'),
    options: box('.import-panel[aria-labelledby="import-options-heading"]'),
    jobUi: document.querySelectorAll('.import-job, .import-jobs, .import-summary, .import-items, .import-progress').length,
    hasExtractCopy: document.body.innerText.includes('提炼这批'),
    dropzone: Boolean(el('.import-dropzone-hit')),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
})()`;

const extractSnapshot = `(() => {
  const rows = [...document.querySelectorAll('.import-extract-row')];
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
  return {
    rows: rows.length,
    names: rows.map((row) => row.querySelector('.import-extract-row-name')?.textContent?.trim() ?? null),
    pending: rows.map((row) => row.querySelector('.import-extract-row-pending')?.textContent?.trim() ?? null),
    rowActions: [...document.querySelectorAll('.import-extract-row-actions .text-button')].map((node) => node.textContent.trim()),
    footer: [...document.querySelectorAll('.import-extract-list-foot .text-button')].map((node) => node.textContent.trim()),
    bodyHasSeeProgress: document.body.innerText.includes('看进度'),
    jobPanel: Boolean(document.querySelector('.import-job')),
    steps: document.querySelectorAll('.import-extract-steps li').length,
    flags: [...document.querySelectorAll('.import-extract-row-flag')].map((node) => node.textContent.trim()),
    stopCopy: text('.import-batch-state'),
    nextActions: [...document.querySelectorAll('.import-batch-next')].map((node) => node.innerText.trim()),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
})()`;

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pakp-import-"));
  const dbFile = path.join(dir, "import.db");
  await seedDatabase(dbFile);
  await mkdir(SHOTS, { recursive: true });

  let app = null;
  let browser = null;

  try {
    app = await startApp({ dbFile });
    browser = await launchBrowser();
    const page = await openPage(browser.cdp);

    await page.setViewport({ width: 1440, height: 960 });
    await page.goto(`${BASE}/import`);
    const ready = await page.waitFor("Boolean(document.querySelector('.import-form'))", 60000);
    if (!ready) problems.push("导入分区没有渲染出表单");
    await sleep(600);

    const wide = await page.evaluate(importSnapshot);
    note("1440", wide);
    await page.screenshot("import-1440");

    if (!wide.dropzone) problems.push("上传区没有渲染");
    if (wide.jobUi !== 0) problems.push(`导入分区仍有作业面板：${wide.jobUi} 个`);
    if (wide.hasExtractCopy) problems.push("导入分区仍出现「提炼这批」字样");
    if (!wide.columns) problems.push("没有读到 .import-form 的列定义");
    else if (wide.columns.split(" ").length !== 2) problems.push(`1440 不是两栏：${wide.columns}`);
    if (wide.upload && wide.options && Math.abs(wide.upload.top - wide.options.top) > 4) {
      problems.push("1440 两栏没有并排");
    }
    if (wide.overflow > 1) problems.push(`1440 出现横向滚动：${wide.overflow}px`);
    if (!wide.nav || wide.nav.left < 0 || wide.nav.left > 120) problems.push(`左侧目录位置异常：${JSON.stringify(wide.nav)}`);
    if (page.consoleErrors.length > 0) problems.push(`1440 控制台报错：${page.consoleErrors[0]}`);

    await page.setViewport({ width: 1180, height: 900 });
    await page.goto(`${BASE}/import?tab=import`);
    await page.waitFor("Boolean(document.querySelector('.import-form'))", 60000);
    await sleep(400);
    const mid = await page.evaluate(importSnapshot);
    note("1180", mid);
    await page.screenshot("import-1180");
    if (mid.overflow > 1) problems.push(`1180 出现横向滚动：${mid.overflow}px`);
    if (!mid.columns) problems.push("1180 没有读到列定义");

    await page.setViewport({ width: 390, height: 844, dpr: 2, mobile: true });
    await page.goto(`${BASE}/import?tab=import`);
    await page.waitFor("Boolean(document.querySelector('.import-form'))", 60000);
    await sleep(400);
    const narrow = await page.evaluate(importSnapshot);
    note("390", narrow);
    await page.screenshot("import-390");
    if (narrow.overflow > 1) problems.push(`390 出现横向滚动：${narrow.overflow}px`);
    if (narrow.columns && narrow.columns.split(" ").length > 1) {
      problems.push(`390 仍是多栏：${narrow.columns}`);
    }
    if (narrow.jobUi !== 0) problems.push("390 导入分区仍有作业面板");
    if (page.consoleErrors.length > 0) problems.push(`390 控制台报错：${page.consoleErrors[0]}`);

    await page.setViewport({ width: 1440, height: 960 });
    await page.goto(`${BASE}/import?tab=extract`);
    const extractReady = await page.waitFor("Boolean(document.querySelector('.import-extract-row'))", 60000);
    if (!extractReady) problems.push("提炼分区没有渲染出作业行");
    await sleep(500);
    const extract = await page.evaluate(extractSnapshot);
    note("extract-1440", extract);
    await page.screenshot("import-extract-1440");

    if (!extract.names.includes(PENDING_JOB.name)) {
      problems.push(`提炼分区没有读出待提炼作业：${JSON.stringify(extract.names)}`);
    }
    if (!extract.pending.some((entry) => entry?.includes("未提炼 2 篇"))) {
      problems.push(`待提炼篇数不对：${JSON.stringify(extract.pending)}`);
    }
    if (!extract.rowActions.some((entry) => entry.includes("提炼这批"))) {
      problems.push("行内「提炼这批」不见了");
    }
    if (extract.bodyHasSeeProgress) problems.push("提炼分区仍有「看进度」");
    if (!extract.footer.some((entry) => entry.includes("导入新文件"))) {
      problems.push(`底部入口没有改成「导入新文件」：${JSON.stringify(extract.footer)}`);
    }
    if (extract.overflow > 1) problems.push(`提炼分区出现横向滚动：${extract.overflow}px`);

    // ADR-047：一屏讲清四步、停下带原因与下一步、逐条可按需展开。
    if (extract.steps !== 4) problems.push(`顶部四步说明不是 4 条：${extract.steps}`);
    if (!extract.flags.some((entry) => entry?.includes("导入时关了自动提炼"))) {
      problems.push(`作业行没有标注自动提炼已关：${JSON.stringify(extract.flags)}`);
    }
    if (extract.flags.length !== 2) {
      problems.push(`自动提炼已关的作业应标注 2 行（含旧作业）：${JSON.stringify(extract.flags)}`);
    }
    if (!extract.stopCopy || !extract.stopCopy.includes("不是失败")) {
      problems.push(`停下文案没有解释 auto_off 不是失败：${extract.stopCopy}`);
    }
    if (!extract.stopCopy || !extract.stopCopy.includes("这 2 个作业")) {
      problems.push(`停下文案没有把旧作业也算进 auto_off：${extract.stopCopy}`);
    }
    if (!extract.nextActions.some((entry) => entry.includes("继续提炼 3 篇"))) {
      problems.push(`停下后没有「继续提炼 3 篇」按钮：${JSON.stringify(extract.nextActions)}`);
    }
    if (!extract.rowActions.some((entry) => entry.includes("开启提炼并入队"))) {
      problems.push(`自动提炼关闭的作业按钮没有说明会打开开关：${JSON.stringify(extract.rowActions)}`);
    }

    const expanded = await page.evaluate(`(() => {
      const row = [...document.querySelectorAll('.import-extract-row')].find((node) =>
        (node.querySelector('.import-extract-row-name')?.textContent ?? '').includes(${JSON.stringify(AUTO_OFF_JOB.name)}));
      if (!row) return 'no-row';
      const button = [...row.querySelectorAll('.import-extract-row-actions .text-button')]
        .find((node) => node.textContent.includes('看逐条'));
      if (!button) return 'no-button';
      button.click();
      return 'clicked';
    })()`);
    if (expanded !== "clicked") {
      problems.push(`没点到自动提炼作业的「看逐条」：${expanded}`);
    } else {
      const itemsReady = await page.waitFor("Boolean(document.querySelector('.import-extract-item'))", 20000);
      const items = await page.evaluate(`(() => ({
        rows: document.querySelectorAll('.import-extract-item').length,
        names: [...document.querySelectorAll('.import-extract-item-name')].map((node) => node.textContent.trim()),
        stages: [...document.querySelectorAll('.import-extract-item .badge')].map((node) => node.textContent.trim()),
        filters: [...document.querySelectorAll('.import-extract-items-filter')].map((node) => node.textContent.trim()),
      }))()`);
      note("extract-items", items);
      await page.evaluate(
        "document.querySelector('.import-extract-items')?.scrollIntoView({ block: 'center' })",
      );
      await sleep(400);
      await page.screenshot("import-extract-items");
      if (!itemsReady) problems.push("「看逐条」展开后没有拉出条目");
      if (items.rows !== AUTO_OFF_ITEMS.length) {
        problems.push(`逐条行数不对：${items.rows}，应为 ${AUTO_OFF_ITEMS.length}`);
      }
      if (!items.names.some((entry) => entry.includes(AUTO_OFF_ITEMS[0].filename))) {
        problems.push(`逐条里没有文件名：${JSON.stringify(items.names)}`);
      }
      if (!items.stages.some((entry) => entry.includes("未提炼"))) {
        problems.push(`逐条里没有「未提炼」阶段徽标：${JSON.stringify(items.stages)}`);
      }
      if (items.filters.length !== 4) problems.push(`逐条筛选不是 4 档：${JSON.stringify(items.filters)}`);
    }

    // 点「继续提炼」应真的把 auto_extract 打开（ADR-047），作业不再卡在 auto_off。
    const continued = await page.evaluate(`(() => {
      const button = [...document.querySelectorAll('.import-batch-next button')]
        .find((node) => node.textContent.includes('继续提炼'));
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!continued) problems.push("没点到「继续提炼」按钮");
    else {
      let state = null;
      for (let attempt = 0; attempt < 10 && state === null; attempt += 1) {
        await sleep(700);
        const sqlite = new Database(dbFile, { readonly: true });
        try {
          const rows = sqlite
            .prepare("select id, auto_extract from import_jobs where id in (?, ?)")
            .all(AUTO_OFF_JOB.id, LEGACY_AUTO_OFF_JOB.id);
          if (rows.length === 2 && rows.every((row) => row.auto_extract === 1)) {
            state = rows.map((row) => row.auto_extract);
          }
        } finally {
          sqlite.close();
        }
      }
      note("continue-auto-extract", state);
      if (state === null) problems.push("「继续提炼」没有把两个作业的自动提炼都打开");
    }

    const backToImport = await page.evaluate(`(() => {
      const button = [...document.querySelectorAll('.import-extract-list-foot .text-button')]
        .find((node) => node.textContent.includes('导入新文件'));
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!backToImport) problems.push("没找到「导入新文件」按钮");
    else {
      const switched = await page.waitFor("Boolean(document.querySelector('.import-form'))", 20000);
      const after = await page.evaluate("location.search");
      note("extract->import", after);
      if (!switched) problems.push("点「导入新文件」没有回到导入分区");
      if (!after.includes("tab=import")) problems.push(`地址栏没有切回导入分区：${after}`);
    }
    if (page.consoleErrors.length > 0) problems.push(`提炼分区控制台报错：${page.consoleErrors[0]}`);

    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(`${BASE}/`);
    const homeReady = await page.waitFor("Boolean(document.querySelector('.galaxy-flow-card'))", 60000);
    if (!homeReady) problems.push("首页没有渲染出流程入口卡");
    await sleep(600);
    const home = await page.evaluate(`(() => {
      const pick = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const style = getComputedStyle(node);
        return {
          background: style.backgroundColor,
          backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none',
          radius: style.borderRadius,
          shadow: style.boxShadow,
        };
      };
      return {
        cards: document.querySelectorAll('.galaxy-flow-card').length,
        flow: pick('.galaxy-flow-card'),
        rail: pick('.galaxy-rail-item'),
        search: pick('.galaxy-search'),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    note("home-1440", home);
    await page.screenshot("home-1440");

    if (home.cards !== 3) problems.push(`首页流程卡数量不对：${home.cards}`);
    if (!home.flow || !home.rail || !home.search) problems.push("首页卡片或搜索框没有渲染");
    else {
      if (home.flow.backdrop !== "none") problems.push(`流程卡仍有背景模糊：${home.flow.backdrop}`);
      if (home.flow.background !== home.rail.background) {
        problems.push(`流程卡与左栏底色不一致：${home.flow.background} vs ${home.rail.background}`);
      }
      if (home.search.background !== home.rail.background) {
        problems.push(`搜索框与左栏底色不一致：${home.search.background} vs ${home.rail.background}`);
      }
    }
    if (home.overflow > 1) problems.push(`首页出现横向滚动：${home.overflow}px`);
    if (page.consoleErrors.length > 0) problems.push(`首页控制台报错：${page.consoleErrors[0]}`);

    await page.close();
  } finally {
    if (browser) spawn("taskkill", ["/pid", String(browser.child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    await stopApp(app);
    await rm(dir, { recursive: true, force: true });
  }

  console.log(`\n${problems.length === 0 ? "PASS" : "FAIL"} · ${Object.keys(facts).length} 组快照`);
  for (const problem of problems) console.log(`  ✗ ${problem}`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
