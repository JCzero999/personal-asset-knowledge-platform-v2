/**
 * 工作台「作品星系」实机验收（ADR-031，隔离实例）。
 *
 * 用法：node scripts/verify-galaxy.mjs
 *
 * 独立端口 3137 + 独立 dist 目录 .next-galaxy + 临时数据库 + AUTH_MODE=mock，
 * 不碰 data/app.db，也不碰 3000 上的生产包。跑完自动清理进程与临时库。
 *
 * 覆盖：默认进星系、画布与标签、筛选卡折叠与记忆、单击选中、
 * 打开详情卡、收起详情、双击打开、星系/列表往返、390 窄屏默认收起。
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

const APP_PORT = Number(process.env.APP_PORT || 3137);
const CDP_PORT = Number(process.env.CDP_PORT || 9355);
const BASE = `http://localhost:${APP_PORT}`;
const DIST = ".next-galaxy";
const OWNER_SUB = "mock-local-user";
const SHOTS = process.env.SHOT_DIR || path.join(os.tmpdir(), "pakp-galaxy-shots");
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

const OBJECTS = [
  { id: "b0000000-0000-4000-8000-000000000001", type: "work", title: "产品体验复盘", status: "draft", library: "external", days: 1 },
  { id: "b0000000-0000-4000-8000-000000000002", type: "work", title: "设计系统手册", status: "finished", library: "external", days: 3 },
  { id: "b0000000-0000-4000-8000-000000000003", type: "work", title: "增长实验日志", status: "published", library: "external", days: 7 },
  { id: "b0000000-0000-4000-8000-000000000004", type: "work", title: "知识管理方法", status: "practiced", library: "external", days: 14 },
  { id: "b0000000-0000-4000-8000-000000000005", type: "asset", title: "竞品调研笔记", status: null, library: "external", days: 2 },
  { id: "b0000000-0000-4000-8000-000000000006", type: "asset", title: "访谈原始记录", status: null, library: "external", days: 4 },
  { id: "b0000000-0000-4000-8000-000000000007", type: "asset", title: "行业数据摘录", status: null, library: "external", days: 6 },
  { id: "b0000000-0000-4000-8000-000000000008", type: "asset", title: "配色参考集", status: null, library: "external", days: 9 },
  { id: "b0000000-0000-4000-8000-000000000009", type: "asset", title: "写作素材库", status: null, library: "external", days: 12 },
  { id: "b0000000-0000-4000-8000-00000000000a", type: "asset", title: "工具清单", status: null, library: "external", days: 20 },
];

const CATEGORY = { code: "product", label: "产品", normalized: "产品" };

async function seedDatabase(file) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  migrate(drizzle(sqlite), { migrationsFolder: path.join(ROOT, "drizzle") });

  const insertCategory = sqlite.prepare(`
    insert into categories (code, label, normalized, sort_order, state, is_system, created_at, updated_at)
    values (?, ?, ?, 1, 'active', 0, ?, ?)
  `);
  const insert = sqlite.prepare(`
    insert into objects
      (id, type, title, description, library, source, origin, category_code, priority,
       owner_sub, status, ai_status, ai_score, value_level, value_scores,
       value_assessed_at, created_at, updated_at)
    values (?, ?, ?, ?, ?, 'handwritten', 'self', ?, 'medium', ?, ?, null, null, null, null, null, ?, ?)
  `);
  const run = sqlite.transaction(() => {
    insertCategory.run(CATEGORY.code, CATEGORY.label, CATEGORY.normalized, iso(30), iso(30));
    for (const object of OBJECTS) {
      insert.run(
        object.id,
        object.type,
        object.title,
        `${object.title}（星系验收夹具）`,
        object.library,
        object.type === "work" ? CATEGORY.code : null,
        OWNER_SUB,
        object.status,
        iso(object.days),
        iso(object.days),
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

async function waitForServer(url, timeoutMs = 180000) {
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
  // APP_MODE=prod 时跑生产包（先 npm run build），默认用 dev 便于单页热编译。
  const prod = process.env.APP_MODE === "prod";
  const args = prod ? [NEXT_BIN, "start", "-p", String(APP_PORT)] : [NEXT_BIN, "dev", "-p", String(APP_PORT)];
  const env = {
    ...process.env,
    AUTH_MODE: "mock",
    DATABASE_PATH: dbFile,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  if (!prod) env.NEXT_DIST_DIR = DIST;
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env,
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
  spawn("taskkill", ["/pid", String(app.child.pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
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
      // 无头下靠 SwiftShader 真的把 3D 画出来。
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

/**
 * 星点没有 DOM，只能按屏幕网格试探：先确认该点在画布上（不被卡片压住），
 * 再真点一下，看底部是否出现选中提示。命中就返回坐标与标题。
 */
async function findStar(page, rects) {
  let tried = 0;
  for (const rect of rects) {
    for (let y = rect.y0; y <= rect.y1; y += rect.step ?? 52) {
      for (let x = rect.x0; x <= rect.x1; x += rect.step ?? 52) {
        const onCanvas = await page.evaluate(
          `document.elementFromPoint(${Math.round(x)}, ${Math.round(y)})?.tagName === 'CANVAS'`,
        );
        if (!onCanvas) continue;
        tried += 1;
        await clickAt(page, x, y);
        await sleep(45);
        const title = await page.evaluate(
          `document.querySelector('.galaxy-selection-title')?.textContent?.trim() ?? null`,
        );
        if (title) return { x, y, title, tried };
      }
    }
  }
  return { x: null, y: null, title: null, tried };
}

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pakp-galaxy-"));
  const dbFile = path.join(dir, "galaxy.db");
  await seedDatabase(dbFile);
  await mkdir(SHOTS, { recursive: true });

  let app = null;
  let browser = null;

  try {
    app = await startApp({ dbFile });
    browser = await launchBrowser();
    const page = await openPage(browser.cdp);

    /* ---------- 1440：默认就是星系 ---------- */
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(`${BASE}/workspace`);
    const hasCanvas = await page.waitFor("Boolean(document.querySelector('.galaxy-stage canvas'))", 120000);
    note("canvas present", hasCanvas);
    if (!hasCanvas) problems.push("默认视图没有出现 3D 画布（swiftshader 下也应可用）");
    await sleep(2500);

    const stage = await page.evaluate(`(() => {
      const rect = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) };
      };
      return {
        frameGalaxy: Boolean(document.querySelector('.app-frame.has-galaxy')),
        frameList: Boolean(document.querySelector('.app-frame.has-list')),
        fallback: Boolean(document.querySelector('.galaxy-stage-fallback')),
        placeholder: Boolean(document.querySelector('.galaxy-stage-placeholder')),
        filtersOpen: Boolean(document.querySelector('.galaxy-filters.is-open')),
        counts: document.querySelector('.galaxy-card-counts')?.textContent?.trim() ?? null,
        heading: document.querySelector('.galaxy-filters .galaxy-card-title')?.textContent?.trim() ?? null,
        labels: document.querySelectorAll('.galaxy-label').length,
        labelOverlaps: (() => {
          const boxes = [...document.querySelectorAll('.galaxy-label')]
            .filter((el) => getComputedStyle(el).display !== 'none')
            .map((el) => el.getBoundingClientRect());
          let overlaps = 0;
          for (let i = 0; i < boxes.length; i += 1) {
            for (let j = i + 1; j < boxes.length; j += 1) {
              const a = boxes[i];
              const b = boxes[j];
              if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
                overlaps += 1;
              }
            }
          }
          return overlaps;
        })(),
        toolbar: [...document.querySelectorAll('.galaxy-toolbar .galaxy-switch-item')].map((el) => ({
          text: el.textContent.trim(),
          tag: el.tagName,
          href: el.getAttribute('href'),
        })),
        canvas: rect('.galaxy-stage canvas'),
        filters: rect('.galaxy-filters'),
        legend: rect('.galaxy-legend'),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        detail: Boolean(document.querySelector('.galaxy-detail')),
      };
    })()`);
    note("1440 星系", stage);
    if (!stage.frameGalaxy) problems.push("工作台没有用星系形态的框架");
    if (stage.frameList) problems.push("星系态还挂着列表框架类");
    if (stage.fallback) problems.push("星系落到了兜底文案（WebGL 没起来）");
    if (stage.placeholder) problems.push("一直停在「正在铺开星系」占位");
    if (stage.filtersOpen) problems.push("1440 下筛选卡默认应是小卡片（收起）");
    if (stage.filters && stage.filters.h > 140) problems.push(`默认筛选卡太高：${stage.filters.h}`);
    if (!/10 颗星/.test(stage.counts ?? "")) problems.push(`星数不对：${stage.counts}`);
    if (stage.heading !== "全部内容") problems.push(`默认标题不对：${stage.heading}`);
    if (stage.labels < 6) problems.push(`画布上的标签太少：${stage.labels}`);
    if (stage.labelOverlaps > 0) problems.push(`1440 下标签互相压住 ${stage.labelOverlaps} 对`);
    if (stage.toolbar.length !== 3) problems.push(`形态开关应有 3 项：${JSON.stringify(stage.toolbar)}`);
    if (stage.toolbar[1]?.href !== "/workspace?view=list") {
      problems.push(`「列表」链接不对：${stage.toolbar[1]?.href}`);
    }
    if (stage.overflow > 0) problems.push(`1440 横向溢出 ${stage.overflow}`);
    if (stage.detail) problems.push("默认不该有详情卡");
    if (stage.filters && stage.filters.y > 120) problems.push(`筛选卡没有贴住左上：y=${stage.filters.y}`);
    await page.screenshot("galaxy-1440");

    /* ---------- 单击选中 → 打开详情 ---------- */
    const hit = await findStar(page, [
      { x0: 620, y0: 140, x1: 1000, y1: 800 },
      { x0: 1000, y0: 220, x1: 1400, y1: 800 },
      { x0: 340, y0: 560, x1: 620, y1: 820 },
    ]);
    note("命中星点", hit);
    if (!hit.title) {
      problems.push(`网格试探 ${hit.tried} 次也没点中任何星点`);
    } else {
      const selection = await page.evaluate(`(() => {
        const chip = document.querySelector('.galaxy-selection');
        if (!chip) return null;
        const r = chip.getBoundingClientRect();
        return {
          title: chip.querySelector('.galaxy-selection-title')?.textContent?.trim(),
          open: Boolean(chip.querySelector('.galaxy-selection-open')),
          bottom: Math.round(window.innerHeight - r.bottom),
        };
      })()`);
      note("选中提示", selection);
      if (!selection) problems.push("点了星点但没出现选中提示");
      else {
        if (selection.title !== hit.title) problems.push(`选中提示标题不一致：${selection.title} vs ${hit.title}`);
        if (!selection.open) problems.push("选中提示没有「打开详情」按钮");
        if (selection.bottom < 0 || selection.bottom > 80) problems.push(`选中提示没有贴底：${selection.bottom}`);
      }
      await page.screenshot("galaxy-selected-1440");

      await page.evaluate(`document.querySelector('.galaxy-selection-open').click()`);
      const openedDetail = await page.waitFor(
        `Boolean(document.querySelector('.galaxy-detail')) && /\\/workspace\\/[0-9a-f-]{36}/.test(location.pathname)`,
        30000,
      );
      note("详情卡打开", openedDetail);
      if (!openedDetail) problems.push("点「打开详情」后详情卡没有出现或地址没带 id");
      else {
        const detail = await page.evaluate(`(() => {
          const card = document.querySelector('.galaxy-detail');
          const r = card.getBoundingClientRect();
          return {
            title: card.querySelector('.galaxy-card-title')?.textContent?.trim(),
            body: card.querySelector('.galaxy-detail-body')?.textContent?.trim().slice(0, 40) ?? "",
            left: Math.round(r.left),
            width: Math.round(r.width),
            url: location.pathname + location.search,
          };
        })()`);
        note("详情卡", detail);
        if (detail.title !== hit.title) problems.push(`详情卡标题不对：${detail.title} vs ${hit.title}`);
        if (detail.left < 900) problems.push(`详情卡没有贴在右上：left=${detail.left}`);
        if (!detail.body) problems.push("详情卡正文是空的");
      }
      await page.screenshot("galaxy-detail-1440");

      /* ---------- 收起详情 → 回到星系 ---------- */
      await page.evaluate(`document.querySelector('.galaxy-detail .galaxy-card-toggle').click()`);
      const closed = await page.waitFor(
        `!document.querySelector('.galaxy-detail') && location.pathname === '/workspace'`,
        30000,
      );
      note("详情收起", closed);
      if (!closed) problems.push("收起详情后没有回到 /workspace");

      /* ---------- 双击同一位置重新打开 ---------- */
      await sleep(800);
      await page.evaluate(`(() => {
        const canvas = document.querySelector('.galaxy-stage canvas');
        canvas.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, clientX: ${Math.round(hit.x)}, clientY: ${Math.round(hit.y)},
        }));
      })()`);
      const dblOpened = await page.waitFor(
        `/\\/workspace\\/[0-9a-f-]{36}/.test(location.pathname) && Boolean(document.querySelector('.galaxy-detail'))`,
        20000,
      );
      note("双击打开", dblOpened);
      if (!dblOpened) problems.push("双击星点没有打开详情");

      await sleep(400);

      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
      const escaped = await page.waitFor(
        `location.pathname === '/workspace' && !document.querySelector('.galaxy-detail') && Boolean(document.querySelector('.galaxy-filters'))`,
        20000,
      );
      note("Esc 关闭", escaped);
      if (!escaped) problems.push("Esc 没有关闭详情卡");
    }

    /* ---------- 筛选卡：展开 → 折叠 + 记忆 ---------- */
    const toggleReady = await page.waitFor(
      "Boolean(document.querySelector('.galaxy-filters .galaxy-card-toggle'))",
      20000,
    );
    if (!toggleReady) problems.push("Esc 之后筛选卡没回来");
    await page.evaluate(`document.querySelector('.galaxy-filters .galaxy-card-toggle').click()`);
    await sleep(300);
    const opened = await page.evaluate(`(() => {
      const card = document.querySelector('.galaxy-filters');
      return {
        open: card.classList.contains('is-open'),
        body: Boolean(card.querySelector('.galaxy-card-body')),
        stored: (() => { try { return localStorage.getItem('pakp.galaxy.filters'); } catch { return null; } })(),
        height: Math.round(card.getBoundingClientRect().height),
      };
    })()`);
    note("展开筛选", opened);
    if (!opened.open || !opened.body) problems.push("点展开后筛选卡没打开");
    if (opened.stored !== "1") problems.push(`展开状态没记住：${opened.stored}`);
    if (opened.height < 300) problems.push(`展开后卡片没有内容高度：${opened.height}`);

    await page.evaluate(`document.querySelector('.galaxy-filters .galaxy-card-toggle').click()`);
    await sleep(300);
    const afterCollapse = await page.evaluate(`(() => {
      const card = document.querySelector('.galaxy-filters');
      return {
        open: card.classList.contains('is-open'),
        body: Boolean(card.querySelector('.galaxy-card-body')),
        stored: (() => { try { return localStorage.getItem('pakp.galaxy.filters'); } catch { return null; } })(),
        height: Math.round(card.getBoundingClientRect().height),
      };
    })()`);
    note("收起筛选", afterCollapse);
    if (afterCollapse.open || afterCollapse.body) problems.push("点收起后筛选卡还开着");
    if (afterCollapse.stored !== "0") problems.push(`折叠状态没记住：${afterCollapse.stored}`);
    if (afterCollapse.height > 340) problems.push(`收起后卡片仍然很高：${afterCollapse.height}`);

    await page.goto(`${BASE}/workspace`);
    await page.waitFor("Boolean(document.querySelector('.galaxy-filters'))", 60000);
    await sleep(600);
    const remembered = await page.evaluate(
      `document.querySelector('.galaxy-filters').classList.contains('is-open')`,
    );
    note("刷新后仍收起", remembered);
    if (remembered) problems.push("刷新后筛选卡又自己展开了");

    await page.evaluate(`document.querySelector('.galaxy-filters .galaxy-card-toggle').click()`);
    await sleep(300);
    const reopened = await page.evaluate(`(() => {
      const card = document.querySelector('.galaxy-filters');
      return { open: card.classList.contains('is-open'), stored: localStorage.getItem('pakp.galaxy.filters') };
    })()`);
    note("再展开", reopened);
    if (!reopened.open || reopened.stored !== "1") problems.push("再展开没有生效或没写进本地");

    /* ---------- 星系 / 列表往返 ---------- */
    await page.evaluate(`document.querySelectorAll('.galaxy-toolbar .galaxy-switch-item')[1].click()`);
    const listView = await page.waitFor("Boolean(document.querySelector('.record-row-item'))", 30000);
    const listState = await page.evaluate(`(() => ({
      url: location.pathname + location.search,
      rows: document.querySelectorAll('.record-row-item').length,
      frameList: Boolean(document.querySelector('.app-frame.has-list')),
      galaxy: Boolean(document.querySelector('.galaxy-shell')),
      switchHref: document.querySelector('.view-switch')?.getAttribute('href'),
      canvas: Boolean(document.querySelector('.galaxy-stage canvas')),
    }))()`);
    note("列表形态", listState);
    if (!listView) problems.push("切列表后没有出现内容行");
    if (!/view=list/.test(listState.url)) problems.push(`切列表没写进 URL：${listState.url}`);
    if (listState.rows !== OBJECTS.length) problems.push(`列表应有 ${OBJECTS.length} 行，实际 ${listState.rows}`);
    if (!listState.frameList || listState.galaxy) problems.push("列表形态的框架类不对");
    if (listState.switchHref !== "/workspace") problems.push(`「星系」入口链接不对：${listState.switchHref}`);
    if (listState.canvas) problems.push("列表形态还挂着星系画布");
    await page.screenshot("galaxy-list-1440");

    await page.evaluate(`document.querySelector('.view-switch').click()`);
    const backToGalaxy = await page.waitFor(
      "Boolean(document.querySelector('.galaxy-stage canvas')) && location.search === ''",
      30000,
    );
    note("切回星系", backToGalaxy);
    if (!backToGalaxy) problems.push("切回星系没有回到默认地址或画布没回来");

    /* ---------- 390 窄屏 ---------- */
    await page.setViewport({ width: 390, height: 844, dpr: 2, mobile: true });
    await page.evaluate(`(() => { try { localStorage.removeItem('pakp.galaxy.filters'); } catch {} })()`);
    await page.goto(`${BASE}/workspace`);
    await page.waitFor("Boolean(document.querySelector('.galaxy-filters'))", 60000);
    await sleep(1500);
    const mobile = await page.evaluate(`(() => {
      const card = document.querySelector('.galaxy-filters');
      const r = card.getBoundingClientRect();
      const toolbar = document.querySelector('.galaxy-toolbar');
      const tr = toolbar.getBoundingClientRect();
      return {
        viewport: innerWidth,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        filtersOpen: card.classList.contains('is-open'),
        filters: { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) },
        toolbar: { left: Math.round(tr.left), right: Math.round(tr.right) },
        legend: (() => {
          const el = document.querySelector('.galaxy-legend');
          return el ? getComputedStyle(el).display : null;
        })(),
        labels: document.querySelectorAll('.galaxy-label').length,
        objectLabels: document.querySelectorAll('.galaxy-label--object').length,
        hierarchyLabels: document.querySelectorAll(
          '.galaxy-label--hub, .galaxy-label--category, .galaxy-label--tag',
        ).length,
        canvas: Boolean(document.querySelector('.galaxy-stage canvas')),
      };
    })()`);
    note("390 窄屏", mobile);
    if (mobile.overflow > 0) problems.push(`390 横向溢出 ${mobile.overflow}`);
    if (mobile.filtersOpen) problems.push("窄屏首次进入筛选卡应收起");
    // ADR-033 之后窄屏保留星核 / 大类 / 小类骨架标签，只收掉对象名。
    if (mobile.objectLabels > 0) problems.push(`窄屏不该常驻对象标签，实际 ${mobile.objectLabels} 个`);
    if (mobile.hierarchyLabels > 12) problems.push(`窄屏层级标签过多：${mobile.hierarchyLabels} 个`);
    if (mobile.filters.right > mobile.viewport) problems.push(`筛选卡溢出：${mobile.filters.right} > ${mobile.viewport}`);
    if (mobile.toolbar.right > mobile.viewport || mobile.toolbar.left < 0) {
      problems.push(`形态开关溢出：${JSON.stringify(mobile.toolbar)}`);
    }
    await page.screenshot("galaxy-390");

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
