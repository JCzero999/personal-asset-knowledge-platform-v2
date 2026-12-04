/**
 * 导入「未提炼」前端验收（ADR-040，隔离实例 + dev + 临时库）。
 *
 * 用法：
 *   node scripts/verify-import-extract.mjs
 *
 * 独立端口 3141 + 临时数据库 + AUTH_MODE=mock + NEXT_DIST_DIR=.next-import-extract，
 * 不碰 3000 与 data/app.db，也不要求先构建生产包（验收范围只到前端与接口契约）。
 *
 * 覆盖：partial 徽标、未提炼 N 指标（列表 / 头部 / 汇总）、四段进度与 caption、
 * 只看未提炼开关、四种停法文案渲染、「提炼这批」确认与飞行禁用、409 原样提示、
 * 提炼预算小卡的读 / 校验 / 保存，以及 1440 / 390 不漏横轴。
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

const APP_PORT = Number(process.env.APP_PORT || 3141);
const CDP_PORT = Number(process.env.CDP_PORT || 9361);
const BASE = `http://localhost:${APP_PORT}`;
const OWNER_SUB = "mock-local-user";
const SHOTS = process.env.SHOT_DIR || path.join(os.tmpdir(), "pakp-import-extract-shots");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const problems = [];
const facts = {};
const note = (label, value) => {
  facts[label] = value;
  console.log(`[fact] ${label}:`, typeof value === "string" ? value : JSON.stringify(value));
};

/* ------------------------------ 夹具 ------------------------------ */

const EARLIER = "2026-11-14T02:00:00.000Z";
const NOW = "2026-11-15T01:00:00.000Z";

const JOBS = [
  {
    id: "j0000000-0000-4000-8000-000000000001",
    name: "11 月课程资料",
    status: "partial",
    total: 8,
    done: 3,
    failed: 1,
    skipped: 1,
    pending: 3,
    modelCalls: 20,
    extractCalls: 4,
    summary: {
      newTags: ["课程复盘"],
      newCategories: [],
      modelCalls: 20,
      assetsCreated: 2,
      stopReason: "未开启自动提炼：本作业 3 篇草稿已停在未提炼。",
    },
  },
  {
    id: "j0000000-0000-4000-8000-000000000002",
    name: "旧资料回填",
    status: "done",
    total: 2,
    done: 2,
    failed: 0,
    skipped: 0,
    pending: 0,
    modelCalls: 8,
    extractCalls: 4,
    summary: { newTags: [], newCategories: [], modelCalls: 8, assetsCreated: 2, stopReason: null },
  },
  {
    id: "j0000000-0000-4000-8000-000000000003",
    name: "设计稿整理",
    status: "failed",
    total: 3,
    done: 1,
    failed: 1,
    skipped: 0,
    pending: 1,
    modelCalls: 6,
    extractCalls: 0,
    summary: null,
    error: "连续 5 条失败，已停止推进",
  },
];

const ITEMS = [
  ["i0000000-0000-4000-8000-000000000101", JOBS[0].id, "第一讲 定位.md", "done", null, 2],
  ["i0000000-0000-4000-8000-000000000102", JOBS[0].id, "第二讲 选题.md", "done", null, 0],
  ["i0000000-0000-4000-8000-000000000103", JOBS[0].id, "第三讲 结构.md", "done", null, 0],
  ["i0000000-0000-4000-8000-000000000104", JOBS[0].id, "第四讲 复盘.txt", "failed", "解析服务暂时不可用（第 2 次失败）", 0],
  ["i0000000-0000-4000-8000-000000000105", JOBS[0].id, "旧版讲义.md", "skipped", null, 0],
  [
    "i0000000-0000-4000-8000-000000000106",
    JOBS[0].id,
    "第五讲 案例.md",
    "pending_extract",
    "已按设置停在待提炼（未开启自动提炼）",
    0,
  ],
  ["i0000000-0000-4000-8000-000000000107", JOBS[0].id, "第六讲 作业.md", "pending_extract", null, 0],
  ["i0000000-0000-4000-8000-000000000108", JOBS[0].id, "第七讲 答疑.md", "pending_extract", null, 0],
  ["i0000000-0000-4000-8000-000000000201", JOBS[1].id, "旧笔记 A.md", "done", null, 1],
  ["i0000000-0000-4000-8000-000000000202", JOBS[1].id, "旧笔记 B.md", "done", null, 1],
  ["i0000000-0000-4000-8000-000000000301", JOBS[2].id, "封面方案.md", "done", null, 0],
  ["i0000000-0000-4000-8000-000000000302", JOBS[2].id, "内页方案.md", "failed", "模型输出不是合法 JSON", 0],
  ["i0000000-0000-4000-8000-000000000303", JOBS[2].id, "配色说明.md", "pending_extract", null, 0],
];

function objectIdOf(itemId) {
  return itemId.replace(/^i/, "d");
}

async function seedDatabase(file) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  migrate(drizzle(sqlite), { migrationsFolder: path.join(ROOT, "drizzle") });

  const insertObject = sqlite.prepare(`
    insert into objects
      (id, type, title, description, library, source, origin, category_code, priority,
       owner_sub, status, ai_status, ai_score, value_level, value_scores,
       value_assessed_at, created_at, updated_at)
    values (?, 'work', ?, '批量导入落成的外库草稿', 'external', 'imported', 'imported', ?, 'medium',
            ?, 'draft', null, null, null, null, null, ?, ?)
  `);
  const insertCategory = sqlite.prepare(`
    insert into categories (code, label, normalized, sort_order, state, is_system, created_at, updated_at)
    values (?, ?, ?, 1, 'active', 0, ?, ?)
  `);
  const insertJob = sqlite.prepare(`
    insert into import_jobs
      (id, owner_sub, name, status, auto_extract, total, done, failed, skipped, pending_extract,
       model_calls, extract_calls, extract_budget_base, summary_json, error, created_at, updated_at)
    values (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `);
  const insertItem = sqlite.prepare(`
    insert into import_items
      (id, job_id, filename, size_bytes, mime, content_hash, object_id, stage,
       resume_stage, attempts, error, ai_category, ai_tags_json, ai_confidence,
       assets_created, retry_at, created_at, updated_at)
    values (?, ?, ?, ?, null, ?, ?, ?, ?, ?, ?, null, '[]', null, ?, null, ?, ?)
  `);

  const run = sqlite.transaction(() => {
    insertCategory.run("verify-course", "验收课程", "验收课程", EARLIER, NOW);

    // 先作业后条目：import_items.job_id 有外键。
    for (const [index, job] of JOBS.entries()) {
      insertJob.run(
        job.id,
        OWNER_SUB,
        job.name,
        job.status,
        job.total,
        job.done,
        job.failed,
        job.skipped,
        job.pending,
        job.modelCalls,
        job.extractCalls,
        job.summary ? JSON.stringify(job.summary) : null,
        job.error ?? null,
        // 第一单最新，默认选中它。
        index === 0 ? NOW : `2026-11-13T0${index}:00:00.000Z`,
        NOW,
      );
    }

    for (const [id, jobId, filename, stage, error, assets] of ITEMS) {
      insertObject.run(
        objectIdOf(id),
        filename.replace(/\.[^.]+$/, ""),
        "verify-course",
        OWNER_SUB,
        EARLIER,
        NOW,
      );
      insertItem.run(
        id,
        jobId,
        filename,
        4096,
        `hash-${id}`,
        objectIdOf(id),
        stage,
        null,
        0,
        error,
        assets,
        EARLIER,
        NOW,
      );
    }
  });
  run();
  sqlite.close();
}

/* ------------------------------ 进程 ------------------------------ */

async function waitForServer(url, timeoutMs = 240000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (response.ok) return;
    } catch {
      // 还没起来
    }
    await sleep(500);
  }
  throw new Error(`等待 ${url} 超时`);
}

async function startApp({ dbFile }) {
  const child = spawn(process.execPath, [NEXT_BIN, "dev", "-p", String(APP_PORT)], {
    cwd: ROOT,
    env: {
      ...process.env,
      AUTH_MODE: "mock",
      DATABASE_PATH: dbFile,
      NEXT_DIST_DIR: ".next-import-extract",
      NEXT_TELEMETRY_DISABLED: "1",
    },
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
    throw new Error(`${error.message}\n${logs.join("").slice(-4000)}`);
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
  const userDataDir = path.join(os.tmpdir(), `pakp-import-extract-chrome-${Date.now()}`);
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
        setTimeout(resolve, 60000);
      });
      await cdp.send("Page.navigate", { url }, sessionId);
      await loaded;
    },
    async waitFor(expression, timeoutMs = 120000, intervalMs = 200) {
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

/* ------------------------------ 断言 ------------------------------ */

const snapshot = `(() => {
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
  const texts = (selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent.trim());
  const items = [...document.querySelectorAll('.import-item')].map((row) => ({
    name: row.querySelector('.import-item-name')?.textContent?.trim() ?? null,
    stage: row.querySelector('.import-stage')?.textContent?.trim() ?? null,
    stageClass: row.querySelector('.import-stage')?.className ?? null,
    rowClass: row.className,
    error: row.querySelector('.import-item-error')?.textContent?.trim() ?? null,
    errorClass: row.querySelector('.import-item-error')?.className ?? null,
    retry: Boolean(row.querySelector('.import-item-retry')),
  }));
  const seg = (cls) => {
    const el = document.querySelector('.import-progress-seg.' + cls);
    return el ? Math.round(el.getBoundingClientRect().width) : 0;
  };
  return {
    title: text('.import-job-title'),
    status: text('.import-job-status'),
    pendingBadge: text('.import-job-pending'),
    tabs: [...document.querySelectorAll('.import-job-tab')].map((tab) => ({
      name: tab.querySelector('.import-job-tab-name')?.textContent.trim() ?? null,
      meta: tab.querySelector('.import-job-tab-meta')?.textContent.trim() ?? null,
    })),
    caption: text('.import-progress-caption'),
    legend: texts('.import-legend'),
    segments: { done: seg('is-done'), pending: seg('is-pending'), failed: seg('is-failed'), skipped: seg('is-skipped') },
    stats: texts('.import-summary-stat'),
    stop: text('.import-summary-stop p'),
    summaryNotes: texts('.import-summary-note'),
    liveNote: text('.import-job-live'),
    filter: Boolean(document.querySelector('.import-filter')),
    filterCount: text('.import-filter-count'),
    items,
    budget: {
      visible: Boolean(document.querySelector('.import-budget')),
      copy: text('.import-budget-copy p'),
      label: text('.import-budget-copy strong'),
      edit: Boolean(document.querySelector('.import-budget-edit')),
      source: text('.import-budget-source'),
    },
    extractButton: text('.import-btn-extract') ?? (() => {
      const button = [...document.querySelectorAll('.import-job-actions button')].find((el) => el.textContent.includes('提炼这批'));
      return button ? button.textContent.trim() : null;
    })(),
    confirm: text('.import-extract-note'),
    confirmVisible: Boolean(document.querySelector('.import-extract')),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    gridColumns: getComputedStyle(document.querySelector('.import-grid')).gridTemplateColumns,
  };
})()`;

function setInput(selector, value) {
  return `(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`;
}

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pakp-import-extract-"));
  const dbFile = path.join(dir, "import.db");
  await seedDatabase(dbFile);
  await mkdir(SHOTS, { recursive: true });

  let app = null;
  let browser = null;

  try {
    app = await startApp({ dbFile });
    browser = await launchBrowser();
    const page = await openPage(browser.cdp);

    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(`${BASE}/import`);

    const ready = await page.waitFor("Boolean(document.querySelector('.import-job-title'))");
    if (!ready) problems.push("页面没有渲染出作业面板");
    await sleep(800);

    const wide = await page.evaluate(snapshot);
    note("1440", wide);
    await page.screenshot("import-extract-1440");

    /* 1. 状态与指标 */
    if (wide.title !== JOBS[0].name) problems.push(`作业标题不符：${wide.title}`);
    if (wide.status !== "部分完成") problems.push(`partial 徽标文案不符：${wide.status}`);
    if (wide.pendingBadge !== "未提炼 3") problems.push(`头部未提炼指标不符：${wide.pendingBadge}`);
    // 作业列表按 created_at DESC 排，按下标取会错位：按作业名找。
    const tabMeta = (name) =>
      wide.tabs.find((tab) => tab.name === name)?.meta ?? "（没有这个作业的列表行）";
    const partialMeta = tabMeta("11 月课程资料");
    const doneMeta = tabMeta("旧资料回填");
    const failedMeta = tabMeta("设计稿整理");
    if (!partialMeta.includes("未提炼 3")) problems.push(`列表行没有「未提炼 N」：${partialMeta}`);
    if (doneMeta.includes("未提炼")) problems.push(`已完成的作业不该显示未提炼：${doneMeta}`);
    if (!failedMeta.includes("未提炼 1")) problems.push(`失败作业的未提炼数不符：${failedMeta}`);

    /* 2. 进度分段与 caption */
    if (!wide.caption.includes("已收尾 8 / 8 份 · 100%")) problems.push(`caption 不符：${wide.caption}`);
    if (!wide.caption.includes("完成 3") || !wide.caption.includes("未提炼 3")) {
      problems.push(`caption 四项不全：${wide.caption}`);
    }
    if (!(wide.segments.pending > 0)) problems.push("未提炼没有独立的一段颜色");
    if (!(wide.segments.failed > 0 && wide.segments.skipped > 0 && wide.segments.done > 0)) {
      problems.push(`四段进度不全：${JSON.stringify(wide.segments)}`);
    }
    if (wide.legend.length !== 4) problems.push(`图例不是四项：${JSON.stringify(wide.legend)}`);

    /* 3. 逐条与未提炼开关 */
    const pendingRows = wide.items.filter((item) => item.stage === "未提炼");
    if (pendingRows.length !== 3) problems.push(`未提炼条目数不符：${pendingRows.length}`);
    if (pendingRows.some((item) => !item.stageClass.includes("is-warn"))) {
      problems.push("未提炼仍用了错误的颜色");
    }
    if (pendingRows.some((item) => item.retry)) problems.push("未提炼条目不该出现单条重试");
    if (!wide.items.some((item) => item.stage === "失败" && item.retry)) {
      problems.push("失败条目没有重试入口");
    }
    if (!wide.filter) problems.push("没有「只看未提炼」开关");
    if (wide.filterCount !== "3") problems.push(`只看未提炼的计数不符：${wide.filterCount}`);
    if (`${wide.items.find((item) => item.stage === "未提炼")?.errorClass ?? ""}`.includes("is-note") === false) {
      problems.push("未提炼的说明没有降级成提示色");
    }

    /* 只看未提炼：开与关 */
    await page.evaluate("document.querySelector('.import-filter input').click()");
    await sleep(300);
    const filtered = await page.evaluate(snapshot);
    note("只看未提炼", { count: filtered.items.length, stages: [...new Set(filtered.items.map((i) => i.stage))] });
    if (filtered.items.length !== 3) problems.push(`只看未提炼没有过滤：${filtered.items.length}`);
    if (filtered.items.some((item) => item.stage !== "未提炼")) problems.push("只看未提炼混进了别的阶段");
    await page.evaluate("document.querySelector('.import-filter input').click()");
    await sleep(200);

    /* 4. 停法文案 */
    if (!wide.stop?.includes("未开启自动提炼：本作业 3 篇草稿已停在未提炼。")) {
      problems.push(`停法文案不是逐字呈现：${wide.stop}`);
    }
    if (!wide.liveNote?.includes("已收尾：3 篇未提炼，可点「提炼这批」继续")) {
      problems.push(`partial 的收尾说明不符：${wide.liveNote}`);
    }

    /* 5. 提炼预算小卡 */
    if (!wide.budget.visible) problems.push("没有提炼预算小卡");
    if (!wide.budget.copy?.includes("本批上限 400")) problems.push(`默认本批上限不符：${wide.budget.copy}`);
    if (!wide.budget.copy?.includes("今日已用 0 / 1,200")) problems.push(`默认每日上限不符：${wide.budget.copy}`);
    if (!wide.budget.source?.includes("默认值")) problems.push("默认值没有标注来源");
    if (!wide.budget.edit) problems.push("所有者看不到「调整」入口");

    const badPut = await page.evaluate(`fetch('/api/settings/import', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batchLimit: 10 }),
    }).then(async (response) => ({ status: response.status, body: await response.json() }))`);
    note("PUT 越界", badPut);
    if (badPut.status !== 400) problems.push(`越界 PUT 应 400，实际 ${badPut.status}`);
    if (badPut.body?.error?.details?.field !== "batchLimit") {
      problems.push(`越界 PUT 没有指名 field：${JSON.stringify(badPut.body)}`);
    }

    await page.evaluate("document.querySelector('.import-budget-edit').click()");
    await sleep(200);
    await page.evaluate(setInput("#import-budget-batch", "10"));
    await page.evaluate("document.querySelector('.import-budget-form button[type=submit]').click()");
    await sleep(300);
    const invalid = await page.evaluate("document.querySelector('.import-budget-form .field-error')?.textContent ?? null");
    note("本地越界校验", invalid);
    if (!invalid?.includes("合法值是 0（不限）或 20–20000")) problems.push(`本地越界没有就地提示：${invalid}`);

    await page.evaluate(setInput("#import-budget-batch", "40"));
    await page.evaluate("document.querySelector('.import-budget-form button[type=submit]').click()");
    const savedOk = await page.waitFor("!document.querySelector('.import-budget-form')", 20000);
    await sleep(400);
    const afterSave = await page.evaluate("document.querySelector('.import-budget-copy p')?.textContent ?? null");
    note("保存后", afterSave);
    if (!savedOk) problems.push("保存预算后没有收起编辑区");
    if (!afterSave?.includes("本批上限 40")) problems.push(`保存后上限没更新：${afterSave}`);
    // 两项都保存过后 source 变 saved：卡片不该还挂着「含默认值」。
    if (afterSave?.includes("默认值")) problems.push(`保存后仍标注默认值：${afterSave}`);

    const savedGet = await page.evaluate("fetch('/api/settings/import').then((r) => r.json())");
    note("GET 保存值", savedGet);
    if (savedGet?.batchLimit !== 40 || savedGet?.source !== "saved") {
      problems.push(`GET 没有读到保存值：${JSON.stringify(savedGet)}`);
    }

    /* 复原成 400，后面的确认文案按默认上限核对 */
    await page.evaluate("document.querySelector('.import-budget-edit').click()");
    await sleep(200);
    await page.evaluate(setInput("#import-budget-batch", "400"));
    await page.evaluate("document.querySelector('.import-budget-form button[type=submit]').click()");
    await page.waitFor("!document.querySelector('.import-budget-form')", 20000);
    await sleep(300);

    /* 6. 提炼这批：确认文案 → 入队 → 409 */
    const extractButton = await page.evaluate(`(() => {
      const button = [...document.querySelectorAll('.import-job-actions button')]
        .find((el) => el.textContent.includes('提炼这批'));
      if (!button) return null;
      button.click();
      return button.textContent.trim();
    })()`);
    note("按钮", extractButton);
    if (!extractButton) problems.push("partial 作业没有「提炼这批」按钮");
    await page.waitFor("Boolean(document.querySelector('.import-extract'))", 8000);
    await sleep(200);
    const confirmed = await page.evaluate(snapshot);
    note("确认文案", confirmed.confirm);
    await page.screenshot("import-extract-confirm");
    const expected =
      "将重新入队 3 篇；本批上限 400 次调用，按每篇 ≈4 次估算约需 12 次，超出上限的部分会再次停在未提炼。";
    if (confirmed.confirm !== expected) problems.push(`确认文案不符：${confirmed.confirm}`);

    await page.evaluate(`[...document.querySelectorAll('.import-extract-actions button')]
      .find((el) => el.textContent.includes('确认重新入队')).click()`);
    const queued = await page.waitFor(
      "!document.querySelector('.import-extract') && /进行中|排队中/.test(document.querySelector('.import-job-status')?.textContent ?? '')",
      20000,
    );
    await sleep(600);
    const afterQueue = await page.evaluate(snapshot);
    note("入队后", {
      status: afterQueue.status,
      badge: afterQueue.pendingBadge,
      extractButton: afterQueue.extractButton,
      notice: await page.evaluate("document.querySelector('.import-notice')?.textContent.trim() ?? null"),
    });
    if (!queued) problems.push(`点确认后作业没有转进行中：${afterQueue.status}`);
    // worker 可能几秒内又把没绑模型的条目停回未提炼：按钮回来是正常的，不做断言。

    const second = await page.evaluate(
      `fetch('/api/import/jobs/${JOBS[0].id}/extract', { method: 'POST' }).then(async (r) => ({ status: r.status, body: await r.json() }))`,
    );
    note("重复触发", second);
    if (second.status !== 409) problems.push(`重复触发应 409，实际 ${second.status}`);
    if (!second.body?.error?.message?.includes("作业正在推进")) {
      problems.push(`409 文案不符：${JSON.stringify(second.body)}`);
    }

    if (wide.overflow > 1) problems.push(`1440 出现横向滚动：${wide.overflow}px`);
    if (page.consoleErrors.length > 0) problems.push(`控制台报错：${page.consoleErrors[0]}`);

    /* 7. 390 窄屏 */
    await page.setViewport({ width: 390, height: 844, dpr: 2, mobile: true });
    await page.goto(`${BASE}/import`);
    await page.waitFor("Boolean(document.querySelector('.import-job-title'))");
    await sleep(800);

    const narrow = await page.evaluate(snapshot);
    note("390", {
      status: narrow.status,
      budget: narrow.budget.copy,
      overflow: narrow.overflow,
      gridColumns: narrow.gridColumns,
      caption: narrow.caption,
    });
    await page.screenshot("import-extract-390");

    if (narrow.overflow > 1) problems.push(`390 出现横向滚动：${narrow.overflow}px`);
    if (narrow.gridColumns.split(" ").length > 1) problems.push(`390 仍是多栏：${narrow.gridColumns}`);
    if (!narrow.budget.visible) problems.push("390 预算卡不见了");
    if (narrow.items.length === 0) problems.push("390 逐条进度为空");
    if (page.consoleErrors.length > 0) problems.push(`390 控制台报错：${page.consoleErrors[0]}`);

    await page.close();
  } finally {
    if (browser) {
      spawn("taskkill", ["/pid", String(browser.child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    }
    await stopApp(app);
    await rm(dir, { recursive: true, force: true });
  }

  console.log(`\n${problems.length === 0 ? "PASS" : "FAIL"} · ${Object.keys(facts).length} 组快照`);
  for (const problem of problems) console.log(`  ✗ ${problem}`);
  console.log(`[shots] ${SHOTS}`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
