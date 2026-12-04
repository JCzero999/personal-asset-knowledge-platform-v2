/**
 * 工作台「层级星图」实机验收（ADR-033 第 5 条，隔离实例）。
 *
 * 用法：node scripts/verify-galaxy-hierarchy.mjs
 *
 * 独立端口 3142 + 独立 dist 目录 .next-galaxy-check + 临时数据库 + AUTH_MODE=mock，
 * 不碰 data/app.db，也不碰 3000 上的实例。跑完自动清理进程与临时库。
 *
 * 覆盖：星核 / 大类 / 小类标签类名、两张卡带 .graph-glass、图例新文案、
 * 单击大类 → ?category= 筛选、再点取消、单击小类 → ?tag= 筛选、再点取消、
 * 详情卡同样是玻璃卡，以及截图留档。
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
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

const APP_PORT = Number(process.env.APP_PORT || 3142);
const CDP_PORT = Number(process.env.CDP_PORT || 9356);
const BASE = `http://localhost:${APP_PORT}`;
const DIST = ".next-galaxy-check";
const OWNER_SUB = "mock-local-user";
const SHOTS = process.env.SHOT_DIR || path.join(ROOT, ".shots", "galaxy-hierarchy");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const problems = [];
const facts = {};
const note = (label, value) => {
  facts[label] = value;
  console.log(`[fact] ${label}:`, typeof value === "string" ? value : JSON.stringify(value));
};

/* ------------------------------ 夹具 ------------------------------ */

const NOW = new Date();
const iso = (daysAgo) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();

const CATEGORIES = [
  { code: "product", label: "产品", normalized: "产品" },
  { code: "writing", label: "写作", normalized: "写作" },
  { code: "tools", label: "工具", normalized: "工具" },
];

// 标签「长期」在产品下 2 次、写作下 1 次 → 唯一归属产品；
// 「零散」只出现在未分类里 → 归属「未分类」。
const SMALL_OBJECTS = [
  { id: "c0000000-0000-4000-8000-000000000001", type: "work", title: "体验复盘", category: "product", tags: ["长期"], status: "finished", days: 1 },
  { id: "c0000000-0000-4000-8000-000000000002", type: "work", title: "路线图", category: "product", tags: ["长期"], status: "published", days: 2 },
  { id: "c0000000-0000-4000-8000-000000000003", type: "asset", title: "竞品摘录", category: "product", tags: ["复盘"], status: null, days: 3 },
  { id: "c0000000-0000-4000-8000-000000000004", type: "asset", title: "用户反馈", category: "product", tags: [], status: null, days: 4 },
  { id: "c0000000-0000-4000-8000-000000000005", type: "work", title: "写作手册", category: "writing", tags: ["随笔"], status: "practiced", days: 5 },
  { id: "c0000000-0000-4000-8000-000000000006", type: "asset", title: "素材库", category: "writing", tags: ["随笔"], status: null, days: 6 },
  { id: "c0000000-0000-4000-8000-000000000007", type: "work", title: "长文草稿", category: "writing", tags: ["长期"], status: "draft", days: 7 },
  { id: "c0000000-0000-4000-8000-000000000008", type: "asset", title: "读书笔记", category: "writing", tags: [], status: null, days: 8 },
  { id: "c0000000-0000-4000-8000-000000000009", type: "work", title: "工具评测", category: "tools", tags: ["工具"], status: "finished", days: 9 },
  { id: "c0000000-0000-4000-8000-00000000000a", type: "asset", title: "脚本片段", category: "tools", tags: ["工具"], status: null, days: 10 },
  { id: "c0000000-0000-4000-8000-00000000000b", type: "asset", title: "零散想法", category: null, tags: ["零散"], status: null, days: 11 },
  { id: "c0000000-0000-4000-8000-00000000000c", type: "asset", title: "临时剪藏", category: null, tags: [], status: null, days: 12 },
];

/** FIXTURE=big：700 个对象，用来实机走一遍 LOD 分支。 */
const BIG = process.env.FIXTURE === "big";
const BIG_CATEGORIES = [
  { code: "reading", label: "阅读", normalized: "阅读" },
  { code: "health", label: "健康", normalized: "健康" },
  { code: "finance", label: "财务", normalized: "财务" },
];
const ALL_CATEGORIES = BIG ? [...CATEGORIES, ...BIG_CATEGORIES] : CATEGORIES;
const BIG_CODES = ALL_CATEGORIES.map((item) => item.code);

function buildBigObjects() {
  return Array.from({ length: 700 }, (_, index) => {
    const category = index % 7 === 6 ? null : BIG_CODES[index % BIG_CODES.length];
    const tagCount = index % 5 === 0 ? 0 : 1 + (index % 2);
    const tags = Array.from({ length: tagCount }, (_, slot) => `标签${(index + slot * 7) % 30}`);
    return {
      id: `e0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      // 作品必须有分类（数据库 CHECK），未分类的一律做成资产。
      type: category && index % 3 === 0 ? "work" : "asset",
      title: `对象 ${index}`,
      category,
      tags,
      status: category && index % 3 === 0 ? ["draft", "finished", "published", "practiced"][index % 4] : null,
      days: index % 90,
    };
  });
}

const OBJECTS = BIG ? buildBigObjects() : SMALL_OBJECTS;

const DETAIL_ID = OBJECTS[0].id;

async function seedDatabase(file) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  migrate(drizzle(sqlite), { migrationsFolder: path.join(ROOT, "drizzle") });

  const insertCategory = sqlite.prepare(`
    insert into categories (code, label, normalized, sort_order, state, is_system, created_at, updated_at)
    values (?, ?, ?, ?, 'active', 0, ?, ?)
  `);
  const insert = sqlite.prepare(`
    insert into objects
      (id, type, title, description, library, source, origin, category_code, priority,
       owner_sub, status, ai_status, ai_score, value_level, value_scores,
       value_assessed_at, created_at, updated_at)
    values (?, ?, ?, ?, 'external', 'handwritten', 'self', ?, 'medium', ?, ?, null, null, null, null, null, ?, ?)
  `);
  const insertTags = sqlite.prepare(`
    insert into object_tags (object_id, tag_id) values (?, ?)
  `);
  const insertTag = sqlite.prepare(`
    insert into tags (id, label, normalized, sort_order, created_at, updated_at)
    values (?, ?, ?, ?, ?, ?)
  `);

  const run = sqlite.transaction(() => {
    ALL_CATEGORIES.forEach((category, index) => {
      insertCategory.run(category.code, category.label, category.normalized, index + 1, iso(30), iso(30));
    });
    const tagIds = new Map();
    for (const [index, label] of [...new Set(OBJECTS.flatMap((item) => item.tags))].entries()) {
      const id = `d0000000-0000-4000-8000-00000000000${(index + 1).toString(16)}`;
      tagIds.set(label, id);
      insertTag.run(id, label, label, index + 1, iso(30), iso(30));
    }
    for (const object of OBJECTS) {
      insert.run(
        object.id,
        object.type,
        object.title,
        `${object.title}（层级星图验收夹具）`,
        object.category,
        OWNER_SUB,
        object.status,
        iso(object.days),
        iso(object.days),
      );
      for (const label of object.tags) {
        insertTags.run(object.id, tagIds.get(label));
      }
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

async function waitForServer(url, timeoutMs = 240000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
    } catch {
      // 还在编译
    }
    await sleep(400);
  }
  throw new Error(`等待 ${url} 超时`);
}

async function startApp({ dbFile }) {
  if (await portInUse(APP_PORT)) throw new Error(`端口 ${APP_PORT} 已被占用`);
  // 默认 `next dev` 便于改完就验；`VERIFY_PROD=1` 直接起仓库里已构建好的生产包，
  // 验收口径和 3000 上跑的一致（只换端口与临时库，不碰 .next 的构建产物）。
  const useProd = process.env.VERIFY_PROD === "1";
  const args = [NEXT_BIN, useProd ? "start" : "dev", "-p", String(APP_PORT)];
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: {
      ...process.env,
      AUTH_MODE: "mock",
      DATABASE_PATH: dbFile,
      NEXT_TELEMETRY_DISABLED: "1",
      ...(useProd ? {} : { NEXT_DIST_DIR: DIST }),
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
  const userDataDir = path.join(os.tmpdir(), `pakp-galaxy-chrome-${Date.now()}`);
  const child = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--enable-unsafe-swiftshader",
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

/* ------------------------------ 输入 ------------------------------ */

async function clickAt(page, x, y) {
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseMoved", x: Math.round(x), y: Math.round(y),
    button: "none", buttons: 0, clickCount: 0, pointerType: "mouse",
  });
  await page.send("Input.dispatchMouseEvent", {
    type: "mousePressed", x: Math.round(x), y: Math.round(y),
    button: "left", buttons: 1, clickCount: 1, pointerType: "mouse",
  });
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseReleased", x: Math.round(x), y: Math.round(y),
    button: "left", buttons: 0, clickCount: 1, pointerType: "mouse",
  });
}

/** 按住某个键拖拽：CDP 的 mouseMoved 用 buttons 位掩码表示按键按下。 */
async function dragAt(page, { x, y, dx, dy, button }) {
  const buttons = button === "right" ? 2 : 1;
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseMoved", x: Math.round(x), y: Math.round(y),
    button: "none", buttons: 0, pointerType: "mouse",
  });
  await page.send("Input.dispatchMouseEvent", {
    type: "mousePressed", x: Math.round(x), y: Math.round(y),
    button, buttons, clickCount: 1, pointerType: "mouse",
  });
  for (let step = 1; step <= 8; step += 1) {
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: Math.round(x + (dx * step) / 8),
      y: Math.round(y + (dy * step) / 8),
      button: "none", buttons, pointerType: "mouse",
    });
    await sleep(25);
  }
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseReleased", x: Math.round(x + dx), y: Math.round(y + dy),
    button, buttons: 0, clickCount: 1, pointerType: "mouse",
  });
}

/** 筛选条件 chip 只在展开的卡片里渲染，读之前先展开一次。 */
async function ensureFiltersOpen(page) {
  const open = await page.evaluate(
    `document.querySelector('.galaxy-filters')?.classList.contains('is-open') ?? false`,
  );
  if (open) return;
  await page.evaluate(`document.querySelector('.galaxy-filters .galaxy-card-toggle')?.click()`);
  await sleep(350);
}

/** 展开的筛选卡会盖住左侧节点；取消筛选前先收起来。 */
async function ensureFiltersClosed(page) {
  const open = await page.evaluate(
    `document.querySelector('.galaxy-filters')?.classList.contains('is-open') ?? false`,
  );
  if (!open) return;
  await page.evaluate(`document.querySelector('.galaxy-filters .galaxy-card-toggle')?.click()`);
  await sleep(350);
}

/**
 * 标签锚点 = 节点本身：标签用 translate(-50%, -150%) 上移，所以
 * 节点中心 ≈ 标签底边 + 半个行高。只挑画布可见、没被卡片压住的那一个。
 */
async function clickNodeLabel(page, kind, text) {  const target = await page.evaluate(`(() => {
    const spans = [...document.querySelectorAll('.galaxy-label--${kind}')];
    for (const span of spans) {
      if (span.textContent.trim() !== ${JSON.stringify(text)}) continue;
      const r = span.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.bottom + r.height / 2);
      const under = document.elementFromPoint(x, y);
      if (!under || under.tagName !== 'CANVAS') continue;
      return { x, y, text: span.textContent.trim() };
    }
    return null;
  })()`);
  if (!target) return null;
  await clickAt(page, target.x, target.y);
  return target;
}

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pakp-galaxy-hierarchy-"));
  const dbFile = path.join(dir, "galaxy.db");
  await seedDatabase(dbFile);
  await mkdir(SHOTS, { recursive: true });

  let app = null;
  let browser = null;

  try {
    app = await startApp({ dbFile });
    browser = await launchBrowser();
    const page = await openPage(browser.cdp);

    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(`${BASE}/workspace`);
    const hasCanvas = await page.waitFor("Boolean(document.querySelector('.galaxy-stage canvas'))", 180000);
    note("canvas present", hasCanvas);
    if (!hasCanvas) problems.push("默认视图没有出现 3D 画布（swiftshader 下也应可用）");
    await sleep(2500);

    const stage = await page.evaluate(`(() => {
      const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
      const list = (selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent.trim());
      const classes = (selector) => {
        const el = document.querySelector(selector);
        return el ? [...el.classList] : null;
      };
      return {
        fallback: Boolean(document.querySelector('.galaxy-stage-fallback')),
        counts: text('.galaxy-card-counts'),
        hub: list('.galaxy-label--hub'),
        categories: list('.galaxy-label--category'),
        tags: list('.galaxy-label--tag'),
        objects: list('.galaxy-label--object'),
        filtersClasses: classes('.galaxy-filters'),
        legend: text('.galaxy-legend-note'),
        canvas: Boolean(document.querySelector('.galaxy-stage canvas')),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    note("层级星图", stage);
    if (stage.fallback) problems.push("星系落到了兜底文案（WebGL 没起来）");
    if (!new RegExp(`${OBJECTS.length} 颗星`).test(stage.counts ?? "")) {
      problems.push(`星数不对：${stage.counts}`);
    }
    if (stage.hub.length !== 1) problems.push(`星核标签应只有 1 个：${JSON.stringify(stage.hub)}`);
    if (stage.hub[0] !== "星核") problems.push(`星核标签文案不对：${stage.hub[0]}`);
    const expectedCategories = BIG ? ["未分类", ...BIG_CODES.map((code) => ALL_CATEGORIES.find((item) => item.code === code).label)] : ["产品", "写作", "工具", "未分类"];
    for (const label of expectedCategories) {
      if (!stage.categories.includes(label)) problems.push(`大类标签缺少「${label}」：${JSON.stringify(stage.categories)}`);
    }
    if (BIG) {
      if (stage.tags.length < 1 || stage.tags.length > 24) {
        problems.push(`LOD 小类标签应取 1–24 个：${stage.tags.length}`);
      }
      if (stage.objects.length > 16) problems.push(`对象常驻标签超过 16 个：${stage.objects.length}`);
    } else {
      for (const label of ["长期", "复盘", "随笔", "零散"]) {
        if (!stage.tags.includes(label)) problems.push(`小类标签缺少「${label}」：${JSON.stringify(stage.tags)}`);
      }
    }
    if (!stage.filtersClasses?.includes("graph-glass")) {
      problems.push(`筛选卡没带 graph-glass：${JSON.stringify(stage.filtersClasses)}`);
    }
    if (!/星核 → 大类/.test(stage.legend ?? "")) problems.push(`图例文案没更新：${stage.legend}`);
    if (/越靠核心越新/.test(stage.legend ?? "")) problems.push("图例还在说「越靠核心越新」");
    if (stage.overflow > 0) problems.push(`1440 横向溢出 ${stage.overflow}`);
    if (!stage.canvas) problems.push("没有画布");
    await page.screenshot(BIG ? "hierarchy-big" : "hierarchy-1440");

    if (!BIG) {
    /* ---------- 单击大类 → 筛选 ---------- */
    const categoryHit = await clickNodeLabel(page, "category", "产品");
    note("点大类", categoryHit);
    if (!categoryHit) {
      problems.push("找不到可点的大类标签（产品）");
    } else {
      const filtered = await page.waitFor(
        `location.search.includes('category=product') && /4 颗星/.test(document.querySelector('.galaxy-card-counts')?.textContent ?? '')`,
        30000,
      );
      note("分类筛选生效", filtered);
      if (!filtered) {
        problems.push(`点大类没有按分类筛选：${await page.evaluate("location.search")} / ${await page.evaluate("document.querySelector('.galaxy-card-counts')?.textContent")}`);
      } else {
        // 条件 chip 只在展开的筛选卡里出现，先展开再读。
        await ensureFiltersOpen(page);
        const chip = await page.evaluate(`(() => {
          const chips = [...document.querySelectorAll('.filter-chip')];
          return chips.map((el) => el.textContent.trim());
        })()`);
        note("筛选 chip", chip);
        if (!chip.some((text) => text.includes("产品"))) {
          problems.push(`筛选条件里没有分类：${JSON.stringify(chip)}`);
        }
        await page.screenshot("hierarchy-category-filtered");

        /* ---------- 再点同一项 → 取消 ---------- */
        await ensureFiltersClosed(page);
        const again = await clickNodeLabel(page, "category", "产品");
        note("再点大类", again);
        const cleared = await page.waitFor(
          `location.search === '' && /12 颗星/.test(document.querySelector('.galaxy-card-counts')?.textContent ?? '')`,
          30000,
        );
        note("分类筛选取消", cleared);
        if (!cleared) {
          problems.push(`再点同一大类没有取消筛选：${await page.evaluate("location.search")}`);
        }
      }
    }

    /* ---------- 单击小类 → 标签筛选 ---------- */
    const tagHit = await clickNodeLabel(page, "tag", "随笔");
    note("点小类", tagHit);
    if (!tagHit) {
      problems.push("找不到可点的小类标签（随笔）");
    } else {
      const tagged = await page.waitFor(
        `decodeURIComponent(location.search).includes('tag=随笔') && /2 颗星/.test(document.querySelector('.galaxy-card-counts')?.textContent ?? '')`,
        30000,
      );
      note("标签筛选生效", tagged);
      if (!tagged) {
        problems.push(`点小类没有按标签筛选：${await page.evaluate("location.search")}`);
      } else {
        await ensureFiltersOpen(page);
        const chips = await page.evaluate(
          `[...document.querySelectorAll('.filter-chip')].map((el) => el.textContent.trim())`,
        );
        note("标签 chip", chips);
        if (!chips.some((text) => text.includes("随笔"))) {
          problems.push(`筛选条件里没有标签：${JSON.stringify(chips)}`);
        }
        await ensureFiltersClosed(page);
        const again = await clickNodeLabel(page, "tag", "随笔");
        note("再点小类", again);        const cleared = await page.waitFor(
          `location.search === '' && /12 颗星/.test(document.querySelector('.galaxy-card-counts')?.textContent ?? '')`,
          30000,
        );
        note("标签筛选取消", cleared);
        if (!cleared) problems.push(`再点同一小类没有取消筛选：${await page.evaluate("location.search")}`);
      }
    }

    /* ---------- 平移：右键拖拽 / 空格 + 左键拖拽（ADR-037） ---------- */
    // 相机不暴露给页面，用「星核标签的屏幕位置」当尺子：平移会让整张图整体位移。
    await page.goto(`${BASE}/workspace`);
    await page.waitFor("Boolean(document.querySelector('.galaxy-stage canvas'))", 120000);
    await sleep(2200);
    const hubCenter = () =>
      page.evaluate(`(() => {
        const el = document.querySelector('.galaxy-label--hub');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
    // 避开左上筛选卡与右上详情卡的位置，落在画布中下部。
    const grab = await page.evaluate(`(() => {
      const c = document.querySelector('.galaxy-stage canvas');
      const r = c.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.55), y: Math.round(r.top + r.height * 0.62) };
    })()`);

    const hubBefore = await hubCenter();
    await dragAt(page, { ...grab, dx: 170, dy: -50, button: "right" });
    await sleep(500);
    const hubAfterRight = await hubCenter();
    const movedByRight =
      hubBefore && hubAfterRight
        ? Math.hypot(hubAfterRight.x - hubBefore.x, hubAfterRight.y - hubBefore.y)
        : 0;
    note("右键拖拽位移", { movedByRight, hubBefore, hubAfterRight });
    if (!(movedByRight > 30)) {
      problems.push(`右键拖拽没有平移：星核只移动 ${movedByRight}px`);
    }
    const afterRightState = await page.evaluate(`({
      detail: Boolean(document.querySelector('.galaxy-detail')),
      path: location.pathname,
    })`);
    if (afterRightState.detail || afterRightState.path.split("/").filter(Boolean).length > 1) {
      problems.push(`右键拖拽把对象选中了：${JSON.stringify(afterRightState)}`);
    }

    await page.goto(`${BASE}/workspace`);
    await page.waitFor("Boolean(document.querySelector('.galaxy-stage canvas'))", 120000);
    await sleep(2200);
    const hubBeforeSpace = await hubCenter();
    await page.send("Input.dispatchKeyEvent", {
      type: "keyDown", key: " ", code: "Space",
      windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32,
    });
    await dragAt(page, { ...grab, dx: -160, dy: 70, button: "left" });
    await page.send("Input.dispatchKeyEvent", {
      type: "keyUp", key: " ", code: "Space",
      windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32,
    });
    await sleep(500);
    const hubAfterSpace = await hubCenter();
    const movedBySpace =
      hubBeforeSpace && hubAfterSpace
        ? Math.hypot(hubAfterSpace.x - hubBeforeSpace.x, hubAfterSpace.y - hubBeforeSpace.y)
        : 0;
    note("空格+左键拖拽位移", { movedBySpace, hubBeforeSpace, hubAfterSpace });
    if (!(movedBySpace > 30)) {
      problems.push(`空格 + 左键拖拽没有平移：星核只移动 ${movedBySpace}px`);
    }
    const afterSpaceState = await page.evaluate(`({
      detail: Boolean(document.querySelector('.galaxy-detail')),
      path: location.pathname,
      scrollY: window.scrollY,
    })`);
    if (afterSpaceState.detail || afterSpaceState.path.split("/").filter(Boolean).length > 1) {
      problems.push(`空格 + 左键拖拽把对象选中了：${JSON.stringify(afterSpaceState)}`);
    }
    if (afterSpaceState.scrollY > 0) {
      problems.push(`按住空格拖拽把页面滚下去了：scrollY=${afterSpaceState.scrollY}`);
    }
    await page.screenshot("hierarchy-pan");

    /* ---------- 详情卡：同一套玻璃材质 ---------- */
    await page.goto(`${BASE}/workspace/${DETAIL_ID}`);
    const detailReady = await page.waitFor("Boolean(document.querySelector('.galaxy-detail'))", 60000);
    note("详情卡", detailReady);
    if (!detailReady) {
      problems.push("带 id 的地址没有打开详情卡");
    } else {
      const detail = await page.evaluate(`(() => {
        const card = document.querySelector('.galaxy-detail');
        const r = card.getBoundingClientRect();
        return {
          classes: [...card.classList],
          title: card.querySelector('.galaxy-card-title')?.textContent?.trim(),
          left: Math.round(r.left),
          width: Math.round(r.width),
        };
      })()`);
      note("详情卡样式", detail);
      if (!detail.classes.includes("graph-glass")) {
        problems.push(`详情卡没带 graph-glass：${JSON.stringify(detail.classes)}`);
      }
      if (detail.title !== "体验复盘") problems.push(`详情卡标题不对：${detail.title}`);
    }
    await page.screenshot("hierarchy-detail");
    }

    if (page.consoleErrors.length) {
      const noisy = page.consoleErrors.filter(
        (line) => !/favicon|Download the React DevTools|WebGL|GPU stall/.test(line),
      );
      if (noisy.length) problems.push(`控制台报错：${noisy.slice(0, 3).join(" | ")}`);
    }
  } finally {
    await stopApp(app);
    if (browser) {
      await browser.cdp.send("Browser.close").catch(() => {});
      try { browser.child.kill(); } catch { /* 已退出 */ }
    }
  }

  console.log("\n===== 结论 =====");
  if (problems.length) {
    for (const problem of problems) console.log(`FAIL ${problem}`);
    process.exitCode = 1;
  } else {
    console.log("全部断言通过");
  }
  console.log(`截图目录：${SHOTS}`);
}

await main();
