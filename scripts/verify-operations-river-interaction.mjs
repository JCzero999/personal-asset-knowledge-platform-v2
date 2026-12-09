/**
 * 条目 64：河系交互与布局对齐星系图谱（ADR-122）。
 *
 * 用法：
 *   NEXT_DIST_DIR=.next-item64 npm run build
 *   NEXT_DIST_DIR=.next-item64 node scripts/verify-operations-river-interaction.mjs
 *
 * 独立端口 3148 + 临时数据库 + AUTH_MODE=mock + 独立 dist，跑完清理。
 *
 * 覆盖：全幅无顶部条、浮动列表 / 河系切换、滚轮缩放与上下限、旋转开关、
 * 拖拽旋转且不误触点击、双击 / 0 复位、+ / − / 空格键位、偏好持久化、
 * 移动端单指拖动与双指捏合。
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

const APP_PORT = Number(process.env.APP_PORT || 3158);
const CDP_PORT = Number(process.env.CDP_PORT || 9378);
const BASE = `http://localhost:${APP_PORT}`;
const DIST = process.env.NEXT_DIST_DIR || ".next-item64";
const SHOTS = path.resolve(ROOT, process.env.SHOT_DIR || "docs/screenshots");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const facts = {};
const problems = [];
const note = (label, value) => {
  facts[label] = value;
  console.log(`[fact] ${label}:`, typeof value === "string" ? value : JSON.stringify(value));
};
const fail = (message) => {
  problems.push(message);
  console.error(`[fail] ${message}`);
};

/* ------------------------------ 夹具 ------------------------------ */

const DEMAND = [
  ["seed-demand-1", "应届生简历如何通过 AI 初筛", "manual", "pending", 0],
  ["seed-demand-2", "转行产品经理的第一份作品集", "x", "pending", 1],
  ["seed-demand-3", "小红书图文起号的前 10 篇", "aihot", "pending", 2],
  ["seed-demand-4", "公众号合集怎么组织", "douyin", "pending", 3],
  ["seed-demand-5", "简历项目经历怎么写", "manual", "approved", 4],
  ["seed-demand-6", "面试自我介绍模板", "manual", "rejected", 5],
  ["seed-demand-7", "AI 写作工具怎么选", "manual", "pending", 6],
  ["seed-demand-8", "求职信模板整理", "x", "pending", 7],
  ["seed-demand-9", "公众号排版模板", "manual", "pending", 8],
  ["seed-demand-10", "短视频脚本结构", "douyin", "pending", 9],
  ["seed-demand-11", "面试作品集整理", "manual", "pending", 10],
  ["seed-demand-12", "转行数据分析路线", "aihot", "pending", 11],
  ["seed-demand-13", "小红书封面设计", "manual", "pending", 12],
  ["seed-demand-14", "简历项目量化", "x", "approved", 13],
  ["seed-demand-15", "产品经理简历关键词", "manual", "pending", 14],
  ["seed-demand-16", "应届生秋招时间线", "manual", "pending", 15],
  ["seed-demand-17", "AI 绘画提示词", "aihot", "pending", 16],
  ["seed-demand-18", "知识付费定价", "manual", "pending", 17],
  ["seed-demand-19", "闲鱼副业选品", "manual", "pending", 18],
  ["seed-demand-20", "视频号运营入门", "douyin", "pending", 19],
  ["seed-demand-21", "公众号涨粉方法", "manual", "pending", 20],
  ["seed-demand-22", "数据分析师面试题", "manual", "pending", 21],
  ["seed-demand-23", "求职邮件怎么写", "x", "pending", 22],
  ["seed-demand-24", "作品集网站搭建", "manual", "pending", 23],
  ["seed-demand-25", "个人知识库整理", "manual", "approved", 24],
  ["seed-demand-26", "Notion 模板推荐", "manual", "pending", 25],
  ["seed-demand-27", "AI 简历优化", "aihot", "pending", 26],
  ["seed-demand-28", "面试复盘模板", "manual", "pending", 27],
  ["seed-demand-29", "行业研究报告", "manual", "pending", 28],
  ["seed-demand-30", "副业收入记录", "manual", "pending", 29],
  ["seed-demand-31", "小红书爆款标题", "manual", "pending", 30],
  ["seed-demand-32", "公众号合集设计", "manual", "pending", 31],
  ["seed-demand-33", "抖音图文起号", "douyin", "pending", 32],
  ["seed-demand-34", "简历自我评价", "x", "pending", 33],
  ["seed-demand-35", "设计作品集排版", "manual", "pending", 34],
  ["seed-demand-36", "求职渠道对比", "manual", "pending", 35],
  ["seed-demand-37", "AI 会议纪要", "aihot", "pending", 36],
  ["seed-demand-38", "面试自我介绍", "manual", "pending", 37],
  ["seed-demand-39", "职业规划咨询", "manual", "pending", 38],
  ["seed-demand-40", "远程工作机会", "manual", "pending", 39],
];

async function seedDatabase(file) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  migrate(drizzle(sqlite), { migrationsFolder: path.join(ROOT, "drizzle") });

  const now = Date.now();
  const insert = sqlite.prepare(`
    insert into demand_topics
      (id, topic_text, channel, status, collected_at, created_at, updated_at)
    values (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const [id, text, channel, status, daysAgo] of DEMAND) {
    const at = new Date(now - (daysAgo % 7) * 86_400_000).toISOString();
    insert.run(id, text, channel, status, at, at, at);
  }
  sqlite.close();
}

/* ------------------------------ 进程 ------------------------------ */

async function waitForServer(url, timeoutMs = 90000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // 还没起来
    }
    await sleep(400);
  }
  throw new Error(`等待 ${url} 超时`);
}

async function startApp(dbFile, logs) {
  // 端口上已经有服务时 next start 会启动失败，但 /api/health 仍会回 200，
  // 后面的验收就会打到别人的旧构建上。先自己确认端口是空的。
  try {
    await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(800) });
    throw new Error(`端口 ${APP_PORT} 已被占用；换 APP_PORT 后再跑`);
  } catch (error) {
    if (error.message.includes("已被占用")) throw error;
  }

  const child = spawn(
    process.execPath,
    [NEXT_BIN, "start", "-p", String(APP_PORT)],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        AUTH_MODE: "mock",
        DATABASE_PATH: dbFile,
        NEXT_DIST_DIR: DIST,
        PORT: String(APP_PORT),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const collect = (chunk) => {
    logs.push(chunk.toString());
    if (logs.length > 300) logs.shift();
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  try {
    await waitForServer(`${BASE}/api/health`);
  } catch (error) {
    throw new Error(`${error.message}\n${logs.join("").slice(-3000)}`);
  }
  if (child.exitCode !== null) {
    throw new Error(`next start 退出（${child.exitCode}）\n${logs.join("").slice(-3000)}`);
  }
  return child;
}

async function stopProcess(child) {
  if (!child) return;
  spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
  await sleep(800);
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

async function waitForEndpoint(url, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return response.json();
    } catch {
      // Chrome 还没起来
    }
    await sleep(250);
  }
  throw new Error(`等待 ${url} 超时`);
}

async function launchBrowser() {
  if (!CHROME) throw new Error("找不到 Chrome / Edge，可设置 CHROME_PATH");
  const userDataDir = path.join(os.tmpdir(), `pakp-item64-chrome-${Date.now()}`);
  const child = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--enable-unsafe-swiftshader",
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
  return { child, cdp: new Cdp(ws), userDataDir };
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
    async waitFor(expression, timeoutMs = 20000, intervalMs = 120) {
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
    async shot(name) {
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

/* ------------------------------ 页面操作 ------------------------------ */

async function clickByText(page, selector, text) {
  const clicked = await page.evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const target = nodes.find((node) => (node.textContent || "").includes(${JSON.stringify(text)}));
    if (!target) return false;
    target.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`找不到可点击的 ${selector}：${text}`);
  await sleep(350);
}

async function openGalaxy(page, force = true) {
  if (force) {
    await page
      .evaluate(`localStorage.setItem("pakp.operations-view", "galaxy")`)
      .catch(() => {});
  }
  await page.goto(`${BASE}/admin/operations`);
  if (!(await page.waitFor(`document.querySelectorAll(".og-node").length === 6`))) {
    throw new Error("河系页没有渲染出六个节点");
  }
  await page.waitFor(`document.querySelectorAll(".og-word").length > 0`, 15000).catch(() => {});
  await page.waitFor(`window.__operationsGalaxyStats?.mode === "webgl"`, 15000).catch(() => {});
  await sleep(1200);
}

async function rectOf(page, selector) {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      left: Math.round(rect.left), top: Math.round(rect.top),
      right: Math.round(rect.right), bottom: Math.round(rect.bottom),
      width: Math.round(rect.width), height: Math.round(rect.height),
    };
  })()`);
}

function parseRects(rects) {
  let overlaps = 0;
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (width > 2 && height > 2) overlaps += 1;
    }
  }
  return overlaps;
}

async function nodeCenters(page) {
  return page.evaluate(`
    Array.from(document.querySelectorAll(".og-node")).map((node) => {
      const rect = node.getBoundingClientRect();
      return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    })
  `);
}

async function wordCenters(page) {
  return page.evaluate(`
    Array.from(document.querySelectorAll(".og-word")).map((word) => {
      const rect = word.getBoundingClientRect();
      return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    })
  `);
}

function avgDelta(before, after) {
  if (!before?.length || before.length !== after.length) return -1;
  return before.reduce((total, point, index) => {
    const next = after[index];
    return total + Math.hypot(next.x - point.x, next.y - point.y);
  }, 0) / before.length;
}

async function readZoom(page) {
  return page.evaluate(`(() => {
    const label = document.querySelector(".og-zoom-value")?.textContent ?? "";
    const value = Number.parseFloat(label);
    return {
      label: label.trim(),
      percent: Number.isFinite(value) ? value : null,
      stats: window.__operationsGalaxyStats?.zoom ?? null,
    };
  })()`);
}

async function readRotation(page) {
  return page.evaluate(`(() => {
    const button = document.querySelector(".og-control-button");
    return {
      text: (button?.textContent || "").trim(),
      pressed: button?.getAttribute("aria-pressed") ?? null,
      statsPaused: window.__operationsGalaxyStats?.rotationPaused ?? null,
    };
  })()`);
}

async function wheel(page, x, y, deltaY, times = 1) {
  for (let index = 0; index < times; index += 1) {
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY,
      button: "none",
    });
    await sleep(80);
  }
  await sleep(650);
}

async function drag(page, from, to) {
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: from.x,
    y: from.y,
    button: "none",
  });
  await page.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: from.x,
    y: from.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  const steps = 8;
  for (let index = 1; index <= steps; index += 1) {
    const x = from.x + ((to.x - from.x) * index) / steps;
    const y = from.y + ((to.y - from.y) * index) / steps;
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "left",
      buttons: 1,
    });
    await sleep(24);
  }
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: to.x,
    y: to.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await sleep(500);
}

async function doubleClickAt(page, point) {
  for (const clickCount of [1, 2]) {
    await page.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: point.x,
      y: point.y,
      button: "left",
      buttons: 1,
      clickCount,
    });
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: point.x,
      y: point.y,
      button: "left",
      buttons: 0,
      clickCount,
    });
    await sleep(60);
  }
  await sleep(600);
}

async function pressKey(page, key, code, keyCode) {
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", {
      type,
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    });
  }
  await sleep(450);
}

async function touch(page, type, points) {
  await page.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: points.map((point) => ({
      x: point.x,
      y: point.y,
      id: point.id,
      radiusX: 2,
      radiusY: 2,
      force: 1,
    })),
  });
}

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  if (!existsSync(path.join(ROOT, DIST, "BUILD_ID"))) {
    throw new Error(`找不到 ${DIST}/BUILD_ID；先运行 NEXT_DIST_DIR=${DIST} npm run build`);
  }

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pakp-item64-"));
  const dbFile = path.join(tempRoot, "app.db");
  await seedDatabase(dbFile);

  const logs = [];
  const app = await startApp(dbFile, logs);
  const browser = await launchBrowser().catch(async (error) => {
    await stopProcess(app);
    throw error;
  });
  const page = await openPage(browser.cdp);

  try {
    // 词云要有真词；旋转 / 拖拽都以词的位移做读数。
    await fetch(`${BASE}/api/admin/keyword-cloud`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    await page.setViewport({ width: 1440, height: 1000 });
    await openGalaxy(page);
    await page.evaluate(`localStorage.removeItem("pakp.operations-river-view")`);
    await page.goto(`${BASE}/admin/operations`);
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`);
    await page.waitFor(`window.__operationsGalaxyStats?.mode === "webgl"`, 15000).catch(() => {});
    await sleep(1200);

    /* ---------- 1. 全幅：没有顶部条，切换在画布内 ---------- */
    const shell = await page.evaluate(`(() => {
      const galaxy = document.querySelector(".og-galaxy")?.getBoundingClientRect();
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const toggle = document.querySelector(".og-float-switch")?.getBoundingClientRect();
      return {
        toolbar: document.querySelector(".og-toolbar") !== null,
        breadcrumb: document.querySelector(".og-breadcrumb") !== null,
        galaxy: galaxy && { left: galaxy.left, top: galaxy.top, right: galaxy.right, bottom: galaxy.bottom },
        canvas: canvas && { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom },
        toggle: toggle && { left: toggle.left, top: toggle.top, right: toggle.right, bottom: toggle.bottom },
        canvasInsideToggle: toggle && canvas
          ? toggle.left >= canvas.left && toggle.top >= canvas.top
            && toggle.right <= canvas.right && toggle.bottom <= canvas.bottom
          : false,
      };
    })()`);
    note("river-shell", shell);
    if (shell.toolbar) fail("河系仍有顶部工具栏");
    if (shell.breadcrumb) fail("河系仍显示了面包屑");
    if (!shell.toggle) fail("河系没有画布内的列表 / 河系切换");
    if (!shell.canvasInsideToggle) fail("列表 / 河系切换不在画布内");
    if (!shell.galaxy || !shell.canvas) fail("读不到河系或画布尺寸");
    else {
      const close = (a, b) => Math.abs(a - b) <= 1;
      if (!close(shell.canvas.left, shell.galaxy.left)
        || !close(shell.canvas.top, shell.galaxy.top)
        || !close(shell.canvas.right, shell.galaxy.right)
        || !close(shell.canvas.bottom, shell.galaxy.bottom)) {
        fail("河系画布没有铺满内容区");
      }
    }
    note("controls", await page.evaluate(`(() => ({
      rotation: (document.querySelector(".og-control-button")?.textContent || "").trim(),
      zoom: (document.querySelector(".og-zoom-value")?.textContent || "").trim(),
      reset: Boolean(document.querySelector(".og-zoom-reset")),
    }))()`));
    await page.shot("operations-item64-river-fullbleed-1440");

    /* ---------- 2. 滚轮缩放：有上下限，节点与标签仍在画布内 ---------- */
    const canvas = await rectOf(page, ".og-canvas");
    const center = { x: Math.round(canvas.left + canvas.width / 2), y: Math.round(canvas.top + canvas.height / 2) };
    // 每格约 1.16 倍：两格到 135% 左右，先看「放大但仍能点」的常态。
    await wheel(page, center.x, center.y, -100, 2);
    const zoomedIn = await readZoom(page);
    note("zoom-in", zoomedIn);
    if (!(zoomedIn.percent > 100)) fail(`滚轮放大没有生效：${zoomedIn.label}`);
    if (!(zoomedIn.stats > 1)) fail(`场景缩放过没有同步：${zoomedIn.stats}`);
    const zoomInBounds = await page.evaluate(`(() => {
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const outside = (selector) => Array.from(document.querySelectorAll(selector))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && (rect.left < canvas.left - 1 || rect.right > canvas.right + 1
            || rect.top < canvas.top - 1 || rect.bottom > canvas.bottom + 1);
        }).length;
      const nodes = Array.from(document.querySelectorAll(".og-node")).map((node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          inside: rect.left >= canvas.left - 1 && rect.right <= canvas.right + 1
            && rect.top >= canvas.top - 1 && rect.bottom <= canvas.bottom + 1,
          clickable: style.pointerEvents !== "none" && Number(style.opacity) > 0.1,
        };
      });
      return {
        nodesOutside: outside(".og-node"),
        labelsOutside: outside(".og-node-label"),
        visibleNodes: nodes.filter((node) => node.inside).length,
        unclickableNodes: nodes.filter((node) => node.inside && !node.clickable).length,
        labelOverlaps: 0,
      };
    })()`);
    zoomInBounds.labelOverlaps = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-node-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("zoom-in-bounds", zoomInBounds);
    // 放大后边缘节点会被画布裁掉是几何必然（上限 250% 更明显），
    // 这里要求画布内至少还有 4 个可点击节点，且标签不重叠。
    if (zoomInBounds.visibleNodes < 4) fail("放大后可见节点太少");
    if (zoomInBounds.unclickableNodes > 0) fail("放大后可见节点不可点击");
    if (zoomInBounds.labelOverlaps > 0) fail("放大后节点标签重叠");
    await page.shot("operations-item64-zoom-in-1440");

    // 上限：继续滚只停在 250%（极端放大允许裁掉边缘节点，靠拖拽找回）。
    await wheel(page, center.x, center.y, -120, 12);
    const zoomMax = await readZoom(page);
    note("zoom-max", zoomMax);
    if (zoomMax.percent !== 250) fail(`缩放上限不是 250%：${zoomMax.label}`);

    // 缩小到下限：继续滚也停在 60%，六个节点与标签都回到画布内。
    await wheel(page, center.x, center.y, 640, 8);
    const zoomedOut = await readZoom(page);
    note("zoom-out", zoomedOut);
    if (zoomedOut.percent !== 60) fail(`缩放下限不是 60%：${zoomedOut.label}`);
    const zoomOutBounds = await page.evaluate(`(() => {
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const outside = (selector) => Array.from(document.querySelectorAll(selector))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && (rect.left < canvas.left - 1 || rect.right > canvas.right + 1
            || rect.top < canvas.top - 1 || rect.bottom > canvas.bottom + 1);
        }).length;
      return { nodes: outside(".og-node"), labels: outside(".og-node-label") };
    })()`);
    const zoomOutOverlaps = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-node-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("zoom-out-bounds", { ...zoomOutBounds, labelOverlaps: zoomOutOverlaps });
    if (zoomOutBounds.nodes > 0) fail("缩小后节点被画布裁切");
    if (zoomOutOverlaps > 0) fail("缩小后节点标签重叠");
    await page.shot("operations-item64-zoom-out-1440");

    /* ---------- 3. 双击与 0 复位 ---------- */
    await doubleClickAt(page, center);
    const afterDoubleClick = await readZoom(page);
    note("reset-double-click", afterDoubleClick);
    if (afterDoubleClick.percent !== 100) fail(`双击没有复位缩放：${afterDoubleClick.label}`);

    await wheel(page, center.x, center.y, -480, 2);
    await pressKey(page, "0", "Digit0", 48);
    const afterZero = await readZoom(page);
    note("reset-key-0", afterZero);
    if (afterZero.percent !== 100) fail(`按 0 没有复位缩放：${afterZero.label}`);

    /* ---------- 4. 旋转开关：停转后词云不再移动，继续后恢复 ---------- */
    await clickByText(page, ".og-control-button", "自转");
    await sleep(700);
    const rotationOff = await readRotation(page);
    note("rotation-off", rotationOff);
    if (rotationOff.pressed !== "false") fail("旋转按钮没有切到关闭状态");
    if (rotationOff.statsPaused !== true) fail("场景没有收到暂停自转");
    const wordsPausedBefore = await wordCenters(page);
    await page.shot("operations-item64-rotation-off-1440");
    await sleep(1600);
    const wordsPausedAfter = await wordCenters(page);
    const pausedDrift = avgDelta(wordsPausedBefore, wordsPausedAfter);
    note("word-drift-paused-1.6s", Math.round(pausedDrift * 10) / 10);
    if (!(pausedDrift < 6)) fail(`暂停自转后词云仍在动：${pausedDrift}px`);

    await clickByText(page, ".og-control-button", "自转");
    await sleep(400);
    const wordsMovingBefore = await wordCenters(page);
    await sleep(1600);
    const wordsMovingAfter = await wordCenters(page);
    const movingDelta = avgDelta(wordsMovingBefore, wordsMovingAfter);
    note("word-drift-resumed-1.6s", Math.round(movingDelta * 10) / 10);
    if (!(movingDelta > 8)) fail(`继续自转后词云没有移动：${movingDelta}px`);
    const rotationOn = await readRotation(page);
    note("rotation-on", rotationOn);
    if (rotationOn.pressed !== "true") fail("旋转按钮没有回到开启状态");

    // 关掉自转，后面的拖拽 / 位置比对不受自转干扰。
    await clickByText(page, ".og-control-button", "自转");
    await sleep(500);

    /* ---------- 5. 拖拽：视角真的转了，且拖完不误触点击 ---------- */
    const dragStart = { x: Math.round(canvas.left + canvas.width * 0.34), y: Math.round(canvas.top + canvas.height * 0.64) };
    const dragEnd = { x: dragStart.x + 170, y: dragStart.y - 40 };
    const nodesBeforeDrag = await nodeCenters(page);
    await drag(page, dragStart, dragEnd);
    const nodesAfterDrag = await nodeCenters(page);
    const dragDelta = avgDelta(nodesBeforeDrag, nodesAfterDrag);
    note("node-displacement-drag", Math.round(dragDelta * 10) / 10);
    if (!(dragDelta > 12)) fail(`拖拽没有转动视角：节点平均位移 ${dragDelta}px`);
    await page.shot("operations-item64-drag-1440");

    // 从节点上拖：拖动后仍停在河系（不能把 drag 当成节点点击）。
    const nodePoint = await page.evaluate(`(() => {
      const node = document.querySelector(".og-node");
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await drag(page, nodePoint, { x: nodePoint.x + 90, y: nodePoint.y + 24 });
    await sleep(500);
    const stillRiver = await page.evaluate(
      `document.querySelectorAll(".og-node").length === 6 && document.querySelectorAll(".og-body").length === 0`,
    );
    note("drag-on-node-stays-river", stillRiver);
    if (!stillRiver) fail("从节点上拖动被误判为点击，进入了星系");

    // 普通点击仍然进星系；再从白洞回来。
    await clickByText(page, ".og-node", "需求主题");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length > 0`))) {
      fail("拖拽之后普通点击节点无法进入星系");
    }
    await clickByText(page, ".og-tool-button.is-primary", "白洞");
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`);
    await sleep(700);

    /* ---------- 6. 双击复位取景：拖拽后回到默认机位 ---------- */
    // 先把取景拖偏，再双击空白处复位。
    await drag(page, dragStart, dragEnd);
    const movedBeforeReset = await nodeCenters(page);
    await doubleClickAt(page, center);
    await sleep(900);
    const afterResetNodes = await nodeCenters(page);
    const resetDelta = avgDelta(movedBeforeReset, afterResetNodes);
    note("node-displacement-reset", Math.round(resetDelta * 10) / 10);
    if (!(resetDelta > 12)) fail(`双击没有把取景拉回默认：位移 ${resetDelta}px`);
    await page.shot("operations-item64-reset-1440");

    /* ---------- 7. 键位：+ / − / 空格 ---------- */
    await pressKey(page, "+", "Equal", 187);
    const afterPlus = await readZoom(page);
    note("key-plus", afterPlus);
    if (!(afterPlus.percent > 100)) fail(`+ 没有放大：${afterPlus.label}`);
    await pressKey(page, "-", "Minus", 189);
    const afterMinus = await readZoom(page);
    note("key-minus", afterMinus);
    if (afterMinus.percent !== 100) fail(`- 没有回到 100%：${afterMinus.label}`);
    const beforeSpace = await readRotation(page);
    note("active-element-before-space", await page.evaluate(
      `document.activeElement?.tagName + "." + (document.activeElement?.className || "")`,
    ));
    await pressKey(page, " ", "Space", 32);
    const afterSpace = await readRotation(page);
    note("key-space", { before: beforeSpace.pressed, after: afterSpace });
    if (afterSpace.pressed === beforeSpace.pressed) fail("空格没有切换自转开关");
    await pressKey(page, " ", "Space", 32);
    const restoredSpace = await readRotation(page);
    if (restoredSpace.pressed !== beforeSpace.pressed) fail("再按空格没有恢复自转状态");

    /* ---------- 8. 偏好持久化：切到列表再回河系不重置 ---------- */
    await wheel(page, center.x, center.y, -480, 2);
    await clickByText(page, ".og-control-button", "自转");
    await sleep(500);
    const beforeLeave = { zoom: await readZoom(page), rotation: await readRotation(page) };
    await clickByText(page, ".og-switch-button", "列表");
    await page.waitFor(`location.pathname !== "/admin/operations"`, 10000);
    await clickByText(page, ".og-switch-button", "河系");
    if (!(await page.waitFor(`location.pathname === "/admin/operations" && document.querySelectorAll(".og-node").length === 6`))) {
      fail("从列表回河系失败");
    }
    await sleep(1000);
    const afterReturn = { zoom: await readZoom(page), rotation: await readRotation(page) };
    note("persisted-view", { beforeLeave, afterReturn });
    if (afterReturn.zoom.percent !== beforeLeave.zoom.percent) {
      fail(`返回河系后缩放被重置：${beforeLeave.zoom.label} → ${afterReturn.zoom.label}`);
    }
    if (afterReturn.rotation.pressed !== beforeLeave.rotation.pressed) {
      fail("返回河系后自转开关被重置");
    }
    // 收尾：复位、开自转、清掉偏好。
    await pressKey(page, "0", "Digit0", 48);
    const rotationNow = await readRotation(page);
    if (rotationNow.pressed === "false") await clickByText(page, ".og-control-button", "自转");
    await page.evaluate(`localStorage.removeItem("pakp.operations-river-view")`);

    /* ---------- 9. reduced-motion：默认不自转 ---------- */
    await page.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await page.goto(`${BASE}/admin/operations`);
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`);
    await page.waitFor(`window.__operationsGalaxyStats?.mode === "webgl"`, 15000).catch(() => {});
    await sleep(900);
    const reducedRotation = await readRotation(page);
    note("reduced-motion-default-rotation", reducedRotation);
    if (reducedRotation.pressed !== "false") fail("reduced-motion 下自转默认没有关闭");
    await page.shot("operations-item64-reduced-default-1440");
    await page.send("Emulation.setEmulatedMedia", { features: [] });

    /* ---------- 10. 移动端：全幅、单指拖动、双指捏合 ---------- */
    await page.setViewport({ width: 390, height: 844, mobile: true });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.evaluate(`localStorage.setItem("pakp.operations-view", "galaxy")`);
    await page.goto(`${BASE}/admin/operations`);
    if (!(await page.waitFor(`location.pathname === "/admin/operations" && document.querySelectorAll(".og-node").length === 6`))) {
      fail("移动端没有进入河系");
    }
    await page.waitFor(`window.__operationsGalaxyStats?.mode === "webgl"`, 15000).catch(() => {});
    await sleep(1200);
    const mobileShell = await page.evaluate(`(() => {
      const galaxy = document.querySelector(".og-galaxy")?.getBoundingClientRect();
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const controls = document.querySelector(".og-river-controls")?.getBoundingClientRect();
      const toggle = document.querySelector(".og-float-switch")?.getBoundingClientRect();
      return {
        toolbar: document.querySelector(".og-toolbar") !== null,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        galaxy: galaxy && { left: galaxy.left, top: galaxy.top, right: galaxy.right, bottom: galaxy.bottom },
        canvas: canvas && { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom },
        controls: controls && { left: controls.left, top: controls.top, right: controls.right, bottom: controls.bottom },
        toggle: toggle && { left: toggle.left, top: toggle.top, right: toggle.right, bottom: toggle.bottom },
      };
    })()`);
    note("mobile-shell", mobileShell);
    if (mobileShell.toolbar) fail("移动端河系仍有顶部栏");
    if (mobileShell.overflow > 0) fail(`移动端横向溢出 ${mobileShell.overflow}px`);
    if (!mobileShell.controls) fail("移动端没有缩放 / 自转控件");
    if (!mobileShell.galaxy || !mobileShell.canvas) fail("移动端读不到画布尺寸");
    else {
      const close = (a, b) => Math.abs(a - b) <= 1;
      if (!close(mobileShell.canvas.left, mobileShell.galaxy.left)
        || !close(mobileShell.canvas.top, mobileShell.galaxy.top)
        || !close(mobileShell.canvas.right, mobileShell.galaxy.right)
        || !close(mobileShell.canvas.bottom, mobileShell.galaxy.bottom)) {
        fail("移动端河系画布没有铺满内容区");
      }
    }
    await page.shot("operations-item64-mobile-river-390");

    const mobileCanvas = await rectOf(page, ".og-canvas");
    const mobileCenter = {
      x: Math.round(mobileCanvas.left + mobileCanvas.width / 2),
      y: Math.round(mobileCanvas.top + mobileCanvas.height / 2),
    };

    // 单指拖动：节点整体位移。
    const mobileNodesBefore = await nodeCenters(page);
    await touch(page, "touchStart", [{ x: mobileCenter.x - 40, y: mobileCenter.y + 30, id: 1 }]);
    for (let step = 1; step <= 6; step += 1) {
      await touch(page, "touchMove", [{
        x: mobileCenter.x - 40 + step * 16,
        y: mobileCenter.y + 30 - step * 5,
        id: 1,
      }]);
      await sleep(30);
    }
    await touch(page, "touchEnd", []);
    await sleep(600);
    const mobileNodesAfterDrag = await nodeCenters(page);
    const mobileDragDelta = avgDelta(mobileNodesBefore, mobileNodesAfterDrag);
    note("mobile-node-displacement-drag", Math.round(mobileDragDelta * 10) / 10);
    if (!(mobileDragDelta > 8)) fail(`移动端单指拖动没有转动视角：${mobileDragDelta}px`);
    await page.shot("operations-item64-mobile-drag-390");

    // 双指捏合：两指从 80px 拉到 220px，缩放应放大。
    const beforePinch = await readZoom(page);
    await touch(page, "touchStart", [
      { x: mobileCenter.x - 40, y: mobileCenter.y, id: 1 },
      { x: mobileCenter.x + 40, y: mobileCenter.y, id: 2 },
    ]);
    for (let step = 1; step <= 6; step += 1) {
      await touch(page, "touchMove", [
        { x: mobileCenter.x - 40 - step * 12, y: mobileCenter.y, id: 1 },
        { x: mobileCenter.x + 40 + step * 12, y: mobileCenter.y, id: 2 },
      ]);
      await sleep(40);
    }
    await touch(page, "touchEnd", []);
    await sleep(700);
    const afterPinch = await readZoom(page);
    note("mobile-pinch", { before: beforePinch, after: afterPinch });
    if (!(afterPinch.percent > beforePinch.percent)) {
      fail(`移动端双指捏合没有放大：${beforePinch.label} → ${afterPinch.label}`);
    }
    await page.shot("operations-item64-mobile-pinch-390");

    if (page.consoleErrors.length > 0) {
      note("console-errors", page.consoleErrors.slice(0, 8));
    } else {
      note("console-errors", 0);
    }
    await writeFile(
      path.join(SHOTS, "operations-item64-facts.json"),
      JSON.stringify(facts, null, 2),
    );
  } finally {
    await page.close().catch(() => {});
    await stopProcess(browser.child);
    await stopProcess(app);
    await rm(browser.userDataDir, { recursive: true, force: true }).catch(() => {});
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }

  if (problems.length > 0) {
    console.error(`\n[result] FAIL\n- ${problems.join("\n- ")}`);
    process.exitCode = 1;
  } else {
    console.log("\n[result] OK");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
