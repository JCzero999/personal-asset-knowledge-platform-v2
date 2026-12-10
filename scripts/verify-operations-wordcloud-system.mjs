/**
 * 条目 67：河系词云热度色阶 + 星系视图交互对齐河系。
 *
 * 用法：
 *   NEXT_DIST_DIR=.next-item67 npm run build
 *   NEXT_DIST_DIR=.next-item67 node scripts/verify-operations-wordcloud-system.mjs
 *
 * 独立端口 3167 + 临时数据库 + AUTH_MODE=mock + 独立 dist，跑完清理。
 *
 * 覆盖：
 * - 词云颜色 = 固定热度色阶，不随主题变化；字号仍随权重；
 * - 标题行有「字号与颜色 = 热度」编码说明；
 * - 星系视图：拖动旋转、滚轮 / +− 缩放、双击或 0 复位、空格暂停公转、
 *   触屏单指拖动 / 双指捏合；
 * - 河系与星系缩放各自记忆，返回河系不受影响。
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

const APP_PORT = Number(process.env.APP_PORT || 3167);
const CDP_PORT = Number(process.env.CDP_PORT || 9387);
const BASE = `http://localhost:${APP_PORT}`;
const DIST = process.env.NEXT_DIST_DIR || ".next-item67";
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
  "Claude 与 DeepMind 的模型对比",
  "Google AI 搜索更新",
  "OpenAI 最新发布解读",
  "Claude 写代码的提示词",
  "DeepMind 论文速读",
  "Google 面试准备",
  "应届生简历如何通过 AI 初筛",
  "转行产品经理的第一份作品集",
  "小红书图文起号的前 10 篇",
  "公众号合集怎么组织",
  "简历项目经历怎么写",
  "面试自我介绍模板",
  "AI 写作工具怎么选",
  "求职信模板整理",
  "公众号排版模板",
  "短视频脚本结构",
  "面试作品集整理",
  "转行数据分析路线",
  "小红书封面设计",
  "简历项目量化",
  "产品经理简历关键词",
  "应届生秋招时间线",
  "AI 绘画提示词",
  "知识付费定价",
  "闲鱼副业选品",
  "视频号运营入门",
  "公众号涨粉方法",
  "数据分析师面试题",
  "求职邮件怎么写",
  "作品集网站搭建",
  "个人知识库整理",
  "Notion 模板推荐",
  "AI 简历优化",
  "面试复盘模板",
  "行业研究报告",
  "副业收入记录",
  "小红书爆款标题",
  "公众号合集设计",
  "抖音图文起号",
  "简历自我评价",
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
  DEMAND.forEach((text, index) => {
    const at = new Date(now - (index % 7) * 86_400_000).toISOString();
    insert.run(
      `seed-demand-${index + 1}`,
      text,
      ["manual", "x", "aihot", "douyin"][index % 4],
      index % 9 === 0 ? "approved" : "pending",
      at,
      at,
      at,
    );
  });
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
  const userDataDir = path.join(os.tmpdir(), `pakp-item67-chrome-${Date.now()}`);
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
  await sleep(500);
}

async function openGalaxy(page) {
  await page
    .evaluate(`localStorage.setItem("pakp.operations-view", "galaxy")`)
    .catch(() => {});
  await page.goto(`${BASE}/admin/operations`);
  if (!(await page.waitFor(`document.querySelectorAll(".og-node").length === 6`))) {
    throw new Error("河系页没有渲染出六个节点");
  }
  await page.waitFor(`document.querySelectorAll(".og-word").length > 0`, 15000).catch(() => {});
  await page.waitFor(`window.__operationsGalaxyStats?.mode === "webgl"`, 15000).catch(() => {});
  await sleep(1600);
}

async function setThemeAndOpen(page, theme) {
  await page.evaluate(`localStorage.setItem("pakp.theme", ${JSON.stringify(theme)})`);
  await openGalaxy(page);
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

async function wordHeat(page) {
  return page.evaluate(`
    Array.from(document.querySelectorAll(".og-word")).map((word) => {
      const style = getComputedStyle(word);
      return {
        text: (word.textContent || "").trim(),
        color: style.color,
        fontSize: Number.parseFloat(style.fontSize),
        heat: word.getAttribute("data-heat"),
        tier: word.getAttribute("data-tier"),
      };
    })
  `);
}

async function planetCenters(page) {
  return page.evaluate(`
    Array.from(document.querySelectorAll(".og-body")).map((body) => {
      const rect = body.getBoundingClientRect();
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
      riverStats: window.__operationsGalaxyStats?.zoom ?? null,
      systemStats: window.__operationsGalaxyStats?.systemZoom ?? null,
    };
  })()`);
}

async function readRotation(page) {
  return page.evaluate(`(() => {
    const button = document.querySelector(".og-control-button");
    return {
      text: (button?.textContent || "").trim(),
      pressed: button?.getAttribute("aria-pressed") ?? null,
      riverPaused: window.__operationsGalaxyStats?.rotationPaused ?? null,
      systemPaused: window.__operationsGalaxyStats?.systemRotationPaused ?? null,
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
  await sleep(700);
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
  const steps = 10;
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
  await sleep(700);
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
  await sleep(800);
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
  await sleep(550);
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

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pakp-item67-"));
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
    await fetch(`${BASE}/api/admin/keyword-cloud`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    await page.setViewport({ width: 1440, height: 1000 });
    await openGalaxy(page);

    /* ---------- 1. 词云热度色阶：字号 + 颜色双编码 ---------- */
    const wordColorByTheme = {};
    for (const [theme, label] of [["galaxy", "dark"], ["sand", "light"]]) {
      await setThemeAndOpen(page, theme);
      const words = await wordHeat(page);
      const colors = [...new Set(words.map((word) => word.color))];
      const fontSizes = [...new Set(words.map((word) => word.fontSize))];
      const caption = await page.evaluate(
        `document.querySelector(".og-wordcloud-caption")?.textContent ?? ""`,
      );
      const computedTheme = await page.evaluate(
        `document.documentElement.getAttribute("data-theme")`,
      );
      note(`wordcloud-${label}`, {
        theme: computedTheme,
        count: words.length,
        colors,
        fontSizes: fontSizes.slice(0, 8),
        caption,
      });
      wordColorByTheme[theme] = new Map(words.map((word) => [word.text, word.color]));
      if (words.length < 20) fail(`${label} 主题词云词数太少：${words.length}`);
      if (colors.length < 3) fail(`${label} 主题词云颜色档位不足：${colors.join(", ")}`);
      if (fontSizes.length < 3) fail(`${label} 主题词云字号没有随权重变化`);
      if (!caption.includes("字号与颜色 = 热度")) fail(`${label} 主题缺少热度编码说明`);
      await page.shot(`operations-item67-wordcloud-heat-1440-${label}`);
    }

    // 同一个词在两套主题下颜色必须完全一样。
    const themeWordDiffs = [];
    for (const [word, color] of wordColorByTheme.galaxy) {
      const other = wordColorByTheme.sand.get(word);
      if (other && other !== color) themeWordDiffs.push({ word, galaxy: color, sand: other });
    }
    note("word-color-theme-diffs", themeWordDiffs.slice(0, 5));
    if (themeWordDiffs.length > 0) fail(`词云颜色随主题变化：${JSON.stringify(themeWordDiffs[0])}`);

    /* ---------- 2. 手机词云：两套主题，颜色仍不变 ---------- */
    await page.setViewport({ width: 390, height: 844, mobile: true });
    const mobileWordColorByTheme = {};
    for (const [theme, label] of [["galaxy", "dark"], ["sand", "light"]]) {
      await setThemeAndOpen(page, theme);
      const words = await wordHeat(page);
      mobileWordColorByTheme[theme] = new Map(words.map((word) => [word.text, word.color]));
      note(`wordcloud-mobile-${label}`, {
        count: words.length,
        colors: [...new Set(words.map((word) => word.color))],
      });
      const overflow = await page.evaluate(
        `document.documentElement.scrollWidth - window.innerWidth`,
      );
      if (overflow > 0) fail(`手机 ${label} 主题横向溢出 ${overflow}px`);
      await page.shot(`operations-item67-wordcloud-heat-390-${label}`);
    }
    for (const [word, color] of mobileWordColorByTheme.galaxy) {
      const other = mobileWordColorByTheme.sand.get(word);
      if (other && other !== color) {
        fail(`手机词云颜色随主题变化：${word} ${color} → ${other}`);
        break;
      }
    }

    /* ---------- 3. 星系视图：拖动 / 缩放 / 复位 / 空格 ---------- */
    await page.setViewport({ width: 1440, height: 1000 });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await setThemeAndOpen(page, "galaxy");
    await clickByText(page, ".og-node", "AI 热点");
    if (!(await page.waitFor(
      `document.querySelectorAll('.og-body[data-body="planet"]').length > 0`,
      15000,
    ))) {
      fail("点节点后没有进入星系视图");
    }
    await sleep(1200);
    const systemShell = await page.evaluate(`(() => {
      const canvas = document.querySelector(".og-canvas");
      return {
        level: canvas?.className ?? "",
        planets: document.querySelectorAll('.og-body[data-body="planet"]').length,
        toolbar: Boolean(document.querySelector(".og-toolbar")),
        controls: Boolean(document.querySelector(".og-river-controls")),
        stats: window.__operationsGalaxyStats?.debug ?? null,
      };
    })()`);
    note("system-shell", systemShell);
    if (!systemShell.level.includes("is-system")) fail("没切到 is-system 画布");
    if (systemShell.planets < 2) fail(`星系行星数量异常：${systemShell.planets}`);
    if (!systemShell.controls) fail("星系视图没有缩放 / 自转控件");
    await page.shot("operations-item67-system-before-1440");

    const canvas = await rectOf(page, ".og-canvas");
    const blank = {
      x: Math.round(canvas.left + canvas.width * 0.22),
      y: Math.round(canvas.top + canvas.height * 0.72),
    };
    const center = {
      x: Math.round(canvas.left + canvas.width / 2),
      y: Math.round(canvas.top + canvas.height / 2),
    };

    // 先暂停公转，避免行星自身运动干扰位移判断。
    await clickByText(page, ".og-control-button", "自转");
    await sleep(400);
    const systemPaused = await readRotation(page);
    note("system-rotation-off", systemPaused);
    if (systemPaused.pressed !== "false") fail("星系自转按钮没有切到关闭");
    if (systemPaused.systemPaused !== true) fail("场景没有收到星系暂停");

    const planetsBeforeDrag = await planetCenters(page);
    await drag(page, blank, { x: blank.x + 190, y: blank.y - 60 });
    const planetsAfterDrag = await planetCenters(page);
    const dragDelta = avgDelta(planetsBeforeDrag, planetsAfterDrag);
    note("system-planet-displacement-drag", Math.round(dragDelta * 10) / 10);
    if (!(dragDelta > 10)) fail(`星系拖拽没有转动视角：${dragDelta}px`);
    await page.shot("operations-item67-system-rotated-1440");

    await wheel(page, center.x, center.y, -100, 3);
    const systemZoomIn = await readZoom(page);
    note("system-zoom-in", systemZoomIn);
    if (!(systemZoomIn.percent > 100)) fail(`星系滚轮放大没有生效：${systemZoomIn.label}`);
    if (!(systemZoomIn.systemStats > 1)) fail(`星系缩放没有同步到场景：${systemZoomIn.systemStats}`);
    await page.shot("operations-item67-system-zoom-1440");

    await doubleClickAt(page, center);
    const systemReset = await readZoom(page);
    note("system-reset-double-click", systemReset);
    if (systemReset.percent !== 100) fail(`星系双击没有复位缩放：${systemReset.label}`);

    await wheel(page, center.x, center.y, -480, 2);
    await pressKey(page, "0", "Digit0", 48);
    const systemResetKey = await readZoom(page);
    note("system-reset-key-0", systemResetKey);
    if (systemResetKey.percent !== 100) fail(`星系按 0 没有复位：${systemResetKey.label}`);

    await pressKey(page, "+", "Equal", 187);
    const systemPlus = await readZoom(page);
    if (!(systemPlus.percent > 100)) fail(`星系 + 没有放大：${systemPlus.label}`);
    await pressKey(page, "-", "Minus", 189);
    const systemMinus = await readZoom(page);
    if (systemMinus.percent !== 100) fail(`星系 - 没有回到 100%：${systemMinus.label}`);

    const beforeSpace = await readRotation(page);
    await page.evaluate(`document.querySelector(".og-canvas")?.focus()`);
    await pressKey(page, " ", "Space", 32);
    const afterSpace = await readRotation(page);
    note("system-key-space", { before: beforeSpace.pressed, after: afterSpace });
    if (afterSpace.pressed === beforeSpace.pressed) fail("星系空格没有切换自转");
    await pressKey(page, " ", "Space", 32);

    /* ---------- 4. 两层各自记忆：返回河系不重置 ---------- */
    // 河系先缩放到 135% 左右。
    await clickByText(page, ".og-tool-button.is-primary", "白洞");
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`);
    await sleep(900);
    const riverCanvas = await rectOf(page, ".og-canvas");
    const riverCenter = {
      x: Math.round(riverCanvas.left + riverCanvas.width / 2),
      y: Math.round(riverCanvas.top + riverCanvas.height / 2),
    };
    await wheel(page, riverCenter.x, riverCenter.y, -100, 2);
    const riverZoomed = await readZoom(page);
    note("river-zoom-before-system", riverZoomed);
    if (!(riverZoomed.percent > 100)) fail("河系预置缩放失败");

    await clickByText(page, ".og-node", "AI 热点");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length > 0`);
    await sleep(900);
    await wheel(page, riverCenter.x, riverCenter.y, 640, 6);
    const systemZoomedOut = await readZoom(page);
    note("system-zoom-before-return", systemZoomedOut);
    if (systemZoomedOut.percent !== 60) fail(`星系缩放下限不是 60%：${systemZoomedOut.label}`);

    await clickByText(page, ".og-tool-button.is-primary", "白洞");
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`);
    await sleep(900);
    const riverAfter = await readZoom(page);
    note("river-zoom-after-return", riverAfter);
    if (riverAfter.percent !== riverZoomed.percent) {
      fail(`返回河系后缩放被星系影响：${riverZoomed.label} → ${riverAfter.label}`);
    }
    const storedViews = await page.evaluate(`(() => ({
      river: localStorage.getItem("pakp.operations-river-view"),
      system: localStorage.getItem("pakp.operations-system-view"),
    }))()`);
    note("stored-views", storedViews);
    if (!storedViews.river || !storedViews.system) fail("两层偏好没有各自写入 localStorage");
    if (storedViews.river === storedViews.system) fail("河系与星系偏好写进了同一个键");

    /* ---------- 5. 手机星系：单指拖动、双指捏合 ---------- */
    await page.setViewport({ width: 390, height: 844, mobile: true });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await openGalaxy(page);
    await clickByText(page, ".og-node", "AI 热点");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length > 0`);
    await sleep(1200);
    const mobileCanvas = await rectOf(page, ".og-canvas");
    const mobileCenter = {
      x: Math.round(mobileCanvas.left + mobileCanvas.width / 2),
      y: Math.round(mobileCanvas.top + mobileCanvas.height / 2),
    };
    // 暂停公转，避免自身运动干扰。
    await clickByText(page, ".og-control-button", "自转");
    await sleep(400);
    await page.shot("operations-item67-system-mobile-before-390");

    const planetsBeforeTouch = await planetCenters(page);
    await touch(page, "touchStart", [{ x: mobileCenter.x - 30, y: mobileCenter.y + 80, id: 1 }]);
    for (let step = 1; step <= 6; step += 1) {
      await touch(page, "touchMove", [{
        x: mobileCenter.x - 30 + step * 14,
        y: mobileCenter.y + 80 - step * 6,
        id: 1,
      }]);
      await sleep(35);
    }
    await touch(page, "touchEnd", []);
    await sleep(800);
    const planetsAfterTouch = await planetCenters(page);
    const touchDelta = avgDelta(planetsBeforeTouch, planetsAfterTouch);
    note("system-mobile-touch-drag", Math.round(touchDelta * 10) / 10);
    if (!(touchDelta > 6)) fail(`手机星系单指拖动没有转动视角：${touchDelta}px`);
    await page.shot("operations-item67-system-mobile-drag-390");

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
    await sleep(800);
    const afterPinch = await readZoom(page);
    note("system-mobile-pinch", { before: beforePinch, after: afterPinch });
    if (!(afterPinch.percent > beforePinch.percent)) {
      fail(`手机星系双指捏合没有放大：${beforePinch.label} → ${afterPinch.label}`);
    }
    await page.shot("operations-item67-system-mobile-pinch-390");

    if (page.consoleErrors.length > 0) {
      note("console-errors", page.consoleErrors.slice(0, 8));
    } else {
      note("console-errors", 0);
    }
    await writeFile(
      path.join(SHOTS, "operations-item67-facts.json"),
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
