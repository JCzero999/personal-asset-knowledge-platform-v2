/**
 * 运营「河系视图」实机验收（ADR-110）。
 *
 * 用法：NEXT_DIST_DIR=.next-galaxy node scripts/verify-operations-galaxy.mjs
 *
 * 独立端口 3145 + 临时数据库 + AUTH_MODE=mock + 独立 dist（默认 .next-galaxy），
 * 不碰 data/app.db，也不碰 3000 上的 dev / 生产实例。跑完自动清理。
 *
 * 覆盖：列表 / 河系切换、河系 → 星系 → 地月 → 抽屉四层、位置雷达、白洞、
 * ESC 返回、快捷审核、移动端默认列表、xl 字号节点不重叠、减弱动效。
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

const APP_PORT = Number(process.env.APP_PORT || 3145);
const CDP_PORT = Number(process.env.CDP_PORT || 9365);
const BASE = `http://localhost:${APP_PORT}`;
const DIST = process.env.NEXT_DIST_DIR || ".next-galaxy";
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
    // 词云窗口只有 7 天：把 40 条夹具压进最近一周，才能覆盖 60–80 个词。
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
  const userDataDir = path.join(os.tmpdir(), `pakp-og-chrome-${Date.now()}`);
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

async function pressEscape(page) {
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", {
      type,
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
  }
  await sleep(300);
}

async function openGalaxy(page, force = true) {
  if (force) {
    // 偏好可能已经是「列表」（比如上一节刚从河系切回列表）。先在当前同源
    // 页面上把偏好改回河系再进 `/admin/operations`；about:blank 会因同源
    // 限制抛错，忽略即可。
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
  await sleep(1400);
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

async function measureFps(page) {
  return page.evaluate(`new Promise((resolve) => {
    let frames = 0;
    const start = performance.now();
    function tick(now) {
      frames += 1;
      if (now - start < 1200) requestAnimationFrame(tick);
      else resolve(Math.round(frames * 1000 / (now - start)));
    }
    requestAnimationFrame(tick);
  })`);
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

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pakp-og-"));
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
    // 词云快照：种子需求 → 手动生成一次，河系中心有真词。
    const refresh = await fetch(`${BASE}/api/admin/keyword-cloud`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    note("keyword-refresh", refresh.status);
    const cloud = await (await fetch(`${BASE}/api/admin/keyword-cloud`)).json();
    note("keyword-words", cloud?.snapshot?.words?.length ?? 0);

    /* ---------- 1. 桌面入口：第一入口就是河系，且没有第二列 ---------- */
    await page.setViewport({ width: 1440, height: 1000 });
    await openGalaxy(page);

    note("entry-url", await page.evaluate(`location.pathname`));
    note("no-second-column", await page.evaluate(`document.querySelector(".directory") === null`));
    note("river-nodes", await page.evaluate(`document.querySelectorAll(".og-node").length`));
    note("river-words", await page.evaluate(`document.querySelectorAll(".og-word").length`));
    const riverWords = await page.evaluate(`document.querySelectorAll(".og-word").length`);
    // ADR-121：桌面目标 60–80 词，其中核心词 6–8 个、次级词至少 30 个。
    if (riverWords < 60 || riverWords > 80) fail(`桌面词云数量应在 60–80：${riverWords}`);
    const riverCoreWords = await page.evaluate(
      `document.querySelectorAll('.og-word[data-tier="core"]').length`,
    );
    note("river-core-words", riverCoreWords);
    if (riverCoreWords < 6 || riverCoreWords > 8) {
      fail(`桌面核心词应在 6–8：${riverCoreWords}`);
    }
    note("river-secondary-words", riverWords - riverCoreWords);
    if (riverWords - riverCoreWords < 30) fail(`桌面次级词少于 30：${riverWords - riverCoreWords}`);
    const captionReport = await page.evaluate(`(() => {
      const el = document.querySelector(".og-wordcloud-caption");
      if (!el) return null;
      return {
        text: (el.textContent || "").trim(),
        href: el.querySelector("a")?.getAttribute("href") ?? null,
      };
    })()`);
    note("wordcloud-caption", captionReport);
    if (!captionReport?.text?.includes("领域关键词")) fail("词云说明没有写明「领域关键词」");
    if (captionReport?.href !== "/admin/demand-topics#demand-radar") {
      fail(`词云说明的链接不是选题雷达：${captionReport?.href}`);
    }
    const wordClashReport = await page.evaluate(`(() => {
      const words = Array.from(document.querySelectorAll(".og-word")).filter((word) => {
        const style = getComputedStyle(word);
        return style.display !== "none" && Number(style.opacity) > 0.15;
      });
      const rects = words.map((word) => {
        const rect = word.getBoundingClientRect();
        return {
          left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
          tier: word.dataset.tier || "",
        };
      });
      let core = 0;
      let secondary = 0;
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          const a = rects[i];
          const b = rects[j];
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2
            && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) {
            if (a.tier === "core" && b.tier === "core") core += 1;
            else secondary += 1;
          }
        }
      }
      return { visible: rects.length, core, secondary };
    })()`);
    note("word-overlaps-1440", wordClashReport);
    if (wordClashReport.core > 0) fail(`桌面核心词互相重叠 ${wordClashReport.core} 处`);
    const sceneMode = await page.evaluate(`document.querySelector(".og-3d")?.dataset.mode`);
    note("scene-mode", sceneMode);
    if (sceneMode !== "webgl") fail("3D 河系没有进入 webgl 模式（swiftshader 下也应可用）");

    const stats = await page.evaluate(`window.__operationsGalaxyStats`);
    note("scene-stats", stats);
    if (stats?.dpr > 2) fail(`DPR 超过上限 2：${stats.dpr}`);
    if (stats?.animate === false) fail("普通桌面下场景没有开动画");

    const radar = await rectOf(page, ".og-radar");
    const canvas = await rectOf(page, ".og-canvas");
    note("radar-rect", radar);
    note("canvas-rect", canvas);
    const radarTopRight = Boolean(
      radar && canvas
      && radar.top < canvas.top + canvas.height * 0.25
      && radar.right > canvas.left + canvas.width * 0.75,
    );
    note("radar-top-right", radarTopRight);
    if (!radarTopRight) fail("雷达不在画布右上角");

    const overlaps1440 = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-node")).map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("node-overlaps-1440", overlaps1440);
    if (overlaps1440 > 0) fail("1440 下六个节点重叠");

    // ADR-116：节点标签是绑定锚点的文字，不是悬浮卡片；不出画布、不互相压。
    const nodeLabelReport = await page.evaluate(`(() => {
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const rects = Array.from(document.querySelectorAll(".og-node-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
      const nodes = Array.from(document.querySelectorAll(".og-node")).map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
      const outside = canvas
        ? rects.filter((rect) => rect.left < canvas.left - 1 || rect.right > canvas.right + 1
          || rect.top < canvas.top - 1 || rect.bottom > canvas.bottom + 1).length
        : -1;
      const nodesOutside = canvas
        ? nodes.filter((rect) => rect.left < canvas.left - 1 || rect.right > canvas.right + 1
          || rect.top < canvas.top - 1 || rect.bottom > canvas.bottom + 1).length
        : -1;
      return { rects, outside, nodesOutside, nodeCount: nodes.length };
    })()`);
    note("node-label-count", nodeLabelReport.nodeCount);
    note("node-label-outside", nodeLabelReport.outside);
    note("node-circle-outside", nodeLabelReport.nodesOutside);
    note("node-label-overlaps-1440", parseRects(nodeLabelReport.rects));
    if (nodeLabelReport.nodeCount !== 6) fail(`节点标签不是 6 个：${nodeLabelReport.nodeCount}`);
    if (nodeLabelReport.outside !== 0) fail("1440 下有节点标签被画布裁切");
    if (nodeLabelReport.nodesOutside !== 0) fail("1440 下有节点星球被画布裁切");
    if (parseRects(nodeLabelReport.rects) > 0) fail("1440 下节点标签重叠");

    // ADR-116：xl 字号下河系节点标签也不出画布、不互相压。
    await page.evaluate(`document.documentElement.dataset.fontSize = "xl"`);
    await sleep(400);
    const xlRiverLabelReport = await page.evaluate(`(() => {
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const rects = Array.from(document.querySelectorAll(".og-node-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
      const outside = canvas
        ? rects.filter((rect) => rect.left < canvas.left - 1 || rect.right > canvas.right + 1
          || rect.top < canvas.top - 1 || rect.bottom > canvas.bottom + 1).length
        : -1;
      return { rects, outside };
    })()`);
    note("river-label-outside-xl", xlRiverLabelReport.outside);
    note("river-label-overlaps-xl", parseRects(xlRiverLabelReport.rects));
    if (xlRiverLabelReport.outside !== 0) fail("xl 字号下有节点标签被画布裁切");
    if (parseRects(xlRiverLabelReport.rects) > 0) fail("xl 字号下节点标签重叠");
    await page.shot("operations-galaxy-v3-river-xl-1440");
    await page.evaluate(`document.documentElement.dataset.fontSize = "md"`);
    await sleep(300);

    // ADR-116：黑盘在视口上下居中，六个节点围绕它对称分布。
    const nodeRingCenter = await page.evaluate(`(() => {
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const wrap = document.querySelector(".og-3d")?.getBoundingClientRect();
      const stats = window.__operationsGalaxyStats;
      const centers = Array.from(document.querySelectorAll(".og-node")).map((node) => {
        const rect = node.getBoundingClientRect();
        return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
      });
      if (!canvas || !wrap || !stats?.blackHole || centers.length === 0) return null;
      return {
        avgX: centers.reduce((total, point) => total + point.x, 0) / centers.length,
        avgY: centers.reduce((total, point) => total + point.y, 0) / centers.length,
        blackHoleX: wrap.left + stats.blackHole.x,
        blackHoleY: wrap.top + stats.blackHole.y,
        blackHoleRadius: stats.blackHole.radius,
        centerX: canvas.left + canvas.width / 2,
        centerY: canvas.top + canvas.height / 2,
      };
    })()`);
    note("node-ring-center", nodeRingCenter);
    // 透视除法会让屏幕坐标的平均值略偏下，Y 容差比 X 宽；黑洞本身仍须严格居中。
    if (!nodeRingCenter
      || Math.abs(nodeRingCenter.avgX - nodeRingCenter.blackHoleX) > 24
      || Math.abs(nodeRingCenter.avgY - nodeRingCenter.blackHoleY) > 44) {
      fail("六个节点没有围绕黑洞对称分布");
    } else if (Math.abs(nodeRingCenter.blackHoleY - nodeRingCenter.centerY) > 24) {
      fail("黑洞没有在视口上下居中");
    }

    // 词云不入黑洞：没有词的中心落在黑洞本体 / 光子环 50px 内。
    const blackHoleBlock = await page.evaluate(`(() => {
      const wrap = document.querySelector(".og-3d")?.getBoundingClientRect();
      const stats = window.__operationsGalaxyStats;
      if (!wrap || !stats?.blackHole) return { blocked: -1 };
      const cx = wrap.left + stats.blackHole.x;
      const cy = wrap.top + stats.blackHole.y;
      const blocked = Array.from(document.querySelectorAll(".og-word")).filter((word) => {
        const style = getComputedStyle(word);
        if (style.display === "none" || Number(style.opacity) < 0.12) return false;
        const rect = word.getBoundingClientRect();
        return Math.hypot((rect.left + rect.right) / 2 - cx, (rect.top + rect.bottom) / 2 - cy) < 50;
      }).length;
      return { blocked };
    })()`);
    note("words-over-black-hole", blackHoleBlock.blocked);
    if (blackHoleBlock.blocked !== 0) fail(`有 ${blackHoleBlock.blocked} 个词压住黑洞中心`);

    // ADR-121：悬停核心词出真实数据提示（词 / 权重 / 来源）。
    const hoverTarget = await page.evaluate(`(() => {
      const word = document.querySelector('.og-word[data-tier="core"]');
      if (!word) return null;
      const rect = word.getBoundingClientRect();
      return {
        text: (word.textContent || "").trim(),
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    })()`);
    if (!hoverTarget) {
      fail("找不到可悬停的核心词");
    } else {
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: hoverTarget.x,
        y: hoverTarget.y,
        button: "none",
      });
      await sleep(450);
      const tooltipReport = await page.evaluate(`(() => {
        const tip = document.querySelector(".og-word-tip");
        if (!tip) return null;
        return {
          text: (tip.textContent || "").trim(),
          opacity: Number(getComputedStyle(tip).opacity),
        };
      })()`);
      note("word-tooltip", tooltipReport);
      if (!(tooltipReport?.opacity > 0.9)) fail("悬停核心词没有显示提示");
      if (!tooltipReport?.text?.includes(hoverTarget.text)) fail("提示里没有当前词");
      if (!tooltipReport?.text?.includes("权重")) fail("提示里没有权重");
      if (!tooltipReport?.text?.includes("出现")) fail("提示里没有来源出现次数");
      await page.shot("operations-galaxy-v4-word-tooltip-1440");
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: 8,
        y: 8,
        button: "none",
      });
      await sleep(250);
    }

    // 词云随盘旋转：隔 3.6 秒各取一遍可见词中心，平均位移应明显大于抖动。
    const wordPositionsBefore = await page.evaluate(`
      Array.from(document.querySelectorAll(".og-word")).map((word) => {
        const rect = word.getBoundingClientRect();
        return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
      })
    `);
    await page.shot("operations-galaxy-v4-river-1440-a");
    await sleep(3600);
    const wordPositionsAfter = await page.evaluate(`
      Array.from(document.querySelectorAll(".og-word")).map((word) => {
        const rect = word.getBoundingClientRect();
        return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
      })
    `);
    await page.shot("operations-galaxy-v4-river-1440-b");
    const wordDisplacement = wordPositionsBefore.length === wordPositionsAfter.length
      ? wordPositionsBefore.reduce((total, point, index) => {
        const next = wordPositionsAfter[index];
        return total + Math.hypot(next.x - point.x, next.y - point.y);
      }, 0) / Math.max(1, wordPositionsBefore.length)
      : -1;
    note("word-avg-displacement-3.6s", Math.round(wordDisplacement * 10) / 10);
    if (!(wordDisplacement > 8)) fail(`词云没有随盘旋转：平均位移 ${wordDisplacement}`);

    note("fps-1440", await measureFps(page));

    // ADR-121：点核心词 → 选题雷达，并把词带进关键词输入框。
    const clickTarget = await page.evaluate(`(() => {
      const word = document.querySelector('.og-word[data-tier="core"]');
      if (!word) return null;
      const rect = word.getBoundingClientRect();
      return {
        text: (word.textContent || "").trim(),
        href: word.getAttribute("href"),
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    })()`);
    if (!clickTarget) {
      fail("找不到可点击的核心词");
    } else {
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: clickTarget.x,
        y: clickTarget.y,
        button: "none",
      });
      await sleep(200);
      await page.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: clickTarget.x,
        y: clickTarget.y,
        button: "left",
        clickCount: 1,
      });
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: clickTarget.x,
        y: clickTarget.y,
        button: "left",
        clickCount: 1,
      });
      const navigated = await page.waitFor(
        `location.pathname === "/admin/demand-topics" && new URLSearchParams(location.search).get("keyword")`,
        15000,
      );
      const clickUrl = await page.evaluate(`location.pathname + location.search + location.hash`);
      note("word-click-url", clickUrl);
      if (!navigated) fail(`点词没有去选题雷达：${clickUrl}`);
      if (!decodeURIComponent(clickUrl).includes(clickTarget.text)) {
        fail(`点词后的地址没有带上「${clickTarget.text}」：${clickUrl}`);
      }
      if (!clickUrl.endsWith("#demand-radar")) fail(`点词后没有定位到选题雷达：${clickUrl}`);
      const prefilled = await page.waitFor(`(() => {
        const input = document.querySelector("#radar-keywords");
        return Boolean(input) && input.value.includes(${JSON.stringify(clickTarget.text)});
      })()`, 15000);
      note("word-click-prefill", prefilled);
      if (!prefilled) fail("选题雷达的关键词输入框没有带上点中的词");
      const radarScrolled = await page.waitFor(`(() => {
        const section = document.getElementById("demand-radar");
        if (!section) return false;
        const rect = section.getBoundingClientRect();
        return rect.top < window.innerHeight * 0.5;
      })()`, 10000);
      note("word-click-radar-visible", radarScrolled);
      if (!radarScrolled) fail("点词后页面没有滚到选题雷达");
      await page.shot("operations-galaxy-v4-word-click-1440");
      await openGalaxy(page);
    }

    // 与首页同一套星系并排对比。
    await page.goto(`${BASE}/`);
    await page.waitFor(`document.querySelector(".galaxy-canvas") !== null`);
    await sleep(1800);
    note("home-stats", await page.evaluate(`window.__galaxyStats`));
    await page.shot("home-galaxy-compare-1440");

    /* ---------- 2. 1920 宽屏 ---------- */
    await page.setViewport({ width: 1920, height: 1080 });
    await openGalaxy(page);
    const overlaps1920 = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-node")).map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("node-overlaps-1920", overlaps1920);
    if (overlaps1920 > 0) fail("1920 下六个节点重叠");

    // ADR-116：宽屏按高度约束构图后，节点星球与标签都必须完整落在画布内。
    const wideBounds = await page.evaluate(`(() => {
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const boxes = (selector) => Array.from(document.querySelectorAll(selector)).map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
      const outside = (rects) => canvas
        ? rects.filter((rect) => rect.left < canvas.left - 1 || rect.right > canvas.right + 1
          || rect.top < canvas.top - 1 || rect.bottom > canvas.bottom + 1).length
        : -1;
      const nodes = boxes(".og-node");
      const labels = boxes(".og-node-label");
      return { nodesOutside: outside(nodes), labelsOutside: outside(labels), labelsOverlap: 0 };
    })()`);
    const wideLabelRects = await page.evaluate(`
      Array.from(document.querySelectorAll(".og-node-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `);
    wideBounds.labelsOverlap = parseRects(wideLabelRects);
    note("node-bounds-1920", wideBounds);
    if (wideBounds.nodesOutside !== 0) fail("1920 下有节点星球被画布裁切");
    if (wideBounds.labelsOutside !== 0) fail("1920 下有节点标签被画布裁切");
    if (wideBounds.labelsOverlap > 0) fail("1920 下节点标签重叠");
    await page.shot("operations-galaxy-v4-river-1920");

    // 1920 宽屏也把星系 / 地月拍全。
    await clickByText(page, ".og-node", "交付与经营");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length >= 5`))) {
      fail("1920 下交付与经营没有渲染五颗 3D 行星");
    }
    await sleep(900);
    await page.shot("operations-galaxy-v2-system-1920");
    await clickByText(page, '.og-body[data-body="planet"]', "花费");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 3`))) {
      fail("1920 下花费没有渲染三颗 3D 卫星");
    }
    await sleep(700);
    await page.shot("operations-galaxy-v2-moon-1920");

    /* ---------- 2.5 高 DPR：画布上限仍锁在 2 ---------- */
    await page.setViewport({ width: 1440, height: 1000, dpr: 3 });
    await openGalaxy(page);
    const cappedDpr = await page.evaluate(`window.__operationsGalaxyStats?.dpr`);
    note("dpr-at-device-3", cappedDpr);
    if (cappedDpr !== 2) fail(`设备像素比 3 时场景 DPR 不是 2：${cappedDpr}`);
    await page.setViewport({ width: 1440, height: 1000, dpr: 1 });

    /* ---------- 3. 星系 / 地月 / 抽屉 ---------- */
    await page.setViewport({ width: 1440, height: 1000 });
    await openGalaxy(page);
    await page.evaluate(`
      window.__ogCanvas = document.querySelector(".og-3d-canvas");
      window.__ogCanvasCount = document.querySelectorAll(".og-3d-canvas").length;
    `);
    await clickByText(page, ".og-node", "交付与经营");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length >= 5`))) {
      fail("交付与经营没有渲染五颗 3D 行星");
    }
    if (!(await page.waitFor(`document.querySelector(".og-core-caption")?.textContent?.includes("交付与经营")`))) {
      fail("星系视角没有出现核心说明");
    }
    await sleep(900);
    note("delivery-planets", await page.evaluate(`document.querySelectorAll('.og-body[data-body="planet"]').length`));
    note("delivery-planet-labels", await page.evaluate(`document.querySelectorAll('.og-body[data-body="planet"] .og-body-label').length`));
    note("system-static-stage", await page.evaluate(`document.querySelector(".og-stage-system") === null`));
    note("system-label-radii", await page.evaluate(`
      Array.from(document.querySelectorAll('.og-body[data-body="planet"]'))
        .map((node) => node.style.getPropertyValue("--og-body-r"))
    `));
    note("system-fps", await measureFps(page));
    await page.shot("operations-galaxy-v2-system-1440");

    // 大字号下 3D 标签不重叠。
    await page.evaluate(`document.documentElement.dataset.fontSize = "xl"`);
    await sleep(400);
    const xlSystemOverlaps = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-body-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("system-label-overlaps-xl", xlSystemOverlaps);
    if (xlSystemOverlaps > 0) fail("xl 字号下星系 3D 标签重叠");
    await page.shot("operations-galaxy-v2-system-xl-1440");
    await page.evaluate(`document.documentElement.dataset.fontSize = "md"`);
    await sleep(300);

    await clickByText(page, '.og-body[data-body="planet"]', "花费");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 3`))) {
      fail("花费没有渲染余额 / 今日消耗 / 近 7 天三颗 3D 卫星");
    }
    if (!(await page.waitFor(`document.querySelector(".og-core-caption")?.textContent?.includes("花费")`))) {
      fail("地月视角没有出现行星说明");
    }
    await sleep(700);
    note("same-canvas-across-levels", await page.evaluate(
      `window.__ogCanvas === document.querySelector(".og-3d-canvas") && window.__ogCanvasCount === 1`,
    ));
    note("moon-camera-same-canvas", await page.evaluate(`document.querySelectorAll(".og-3d-canvas").length`));
    note("system-static-stage-after-moon", await page.evaluate(`document.querySelector(".og-stage-moon") === null`));
    await page.shot("operations-galaxy-v2-moon-1440");

    await page.evaluate(`document.documentElement.dataset.fontSize = "xl"`);
    await sleep(400);
    const xlMoonOverlaps = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-body-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("moon-label-overlaps-xl", xlMoonOverlaps);
    if (xlMoonOverlaps > 0) fail("xl 字号下地月 3D 标签重叠");
    await page.evaluate(`document.documentElement.dataset.fontSize = "md"`);
    await sleep(300);

    await clickByText(page, '.og-body[data-body="satellite"]', "余额");
    await page.waitFor(`document.querySelector(".og-drawer-summary-text") && !document.querySelector(".og-drawer-summary-text").textContent.includes("正在读取")`);
    note("drawer-title", await page.evaluate(`document.querySelector(".og-drawer-title")?.textContent`));
    note("drawer-summary", await page.evaluate(`document.querySelector(".og-drawer-summary-text")?.textContent`));
    await page.shot("operations-galaxy-v2-drawer-1440");

    await pressEscape(page);
    if (!(await page.waitFor(`document.querySelector(".og-drawer") === null`))) fail("ESC 没有关闭抽屉");
    await pressEscape(page);
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length >= 5`))) {
      fail("ESC 没有从地月返回星系");
    }
    note("back-to-system-canvas", await page.evaluate(
      `window.__ogCanvas === document.querySelector(".og-3d-canvas")`,
    ));

    // 雷达直达需求主题。
    await clickByText(page, ".og-tool-button.is-primary", "白洞");
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`);
    await page.evaluate(`document.querySelector('.og-radar-dot[aria-label="跳到需求主题"]')?.click()`);
    if (!(await page.waitFor(`document.querySelector(".og-core-caption")?.textContent?.includes("需求主题")`))) {
      fail("位置雷达没有跳到需求主题");
    }
    await sleep(800);
    await page.shot("operations-galaxy-v2-radar-1440");
    await clickByText(page, ".og-tool-button.is-primary", "白洞");
    // ADR-128 / ADR-129：飞回河系要 780ms，层级在相机到终点时才提交。
    if (!(await page.waitFor(`document.querySelector(".og-galaxy")?.getAttribute("data-level") === "river"
      && document.querySelectorAll(".og-node").length === 6`))) {
      fail("点「白洞」后没有回到河系层");
    }

    // ADR-116：星系 ↔ 河系连续往返 3 次，返回后不得残留星系层（叠影）。
    let roundTripOk = true;
    for (let round = 0; round < 3; round += 1) {
      await clickByText(page, ".og-node", "交付与经营");
      if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length >= 5`))) {
        fail(`第 ${round + 1} 次进入星系没有渲染行星`);
      }
      await sleep(500);
      await clickByText(page, ".og-tool-button.is-primary", "白洞");
      const settled = await page.waitFor(`(() => {
        const stats = window.__operationsGalaxyStats;
        return document.querySelectorAll(".og-3d-canvas").length === 1
          && stats?.debug?.systemActive === false
          && stats?.debug?.nodePlanets === 6
          && document.querySelectorAll(".og-node").length === 6;
      })()`, 8000);
      if (!settled) {
        roundTripOk = false;
        const debug = await page.evaluate(`window.__operationsGalaxyStats?.debug`);
        fail(`第 ${round + 1} 次返回河系残留星系层：${JSON.stringify(debug)}`);
      }
    }
    note("round-trip-system-layer", roundTripOk);
    await sleep(600);
    await page.shot("operations-galaxy-v4-river-roundtrip-1440");

    /* ---------- 4. 入口行为：列表 ↔ 河系，统一存储键 ---------- */
    await clickByText(page, ".og-switch-button", "列表");
    if (!(await page.waitFor(`location.pathname === "/admin/demand-topics"`))) {
      fail(`河系的「列表」没有回到默认列表页：${await page.evaluate(`location.pathname`)}`);
    }
    note("list-default-path", await page.evaluate(`location.pathname`));
    note("list-has-directory", await page.evaluate(`document.querySelector(".directory") !== null`));
    note("list-view-key", await page.evaluate(`localStorage.getItem("pakp.operations-view")`));
    await page.shot("operations-galaxy-v2-list-1440");

    await clickByText(page, ".og-switch-button", "河系");
    if (!(await page.waitFor(`location.pathname === "/admin/operations" && document.querySelectorAll(".og-node").length === 6`))) {
      fail("列表的「河系」没有回到 /admin/operations");
    }
    note("galaxy-last-href", await page.evaluate(`localStorage.getItem("pakp.operations-last-href")`));
    note("galaxy-view-key", await page.evaluate(`localStorage.getItem("pakp.operations-view")`));

    // 图标栏的「运营」也落河系。
    await page.goto(`${BASE}/admin/media`);
    await page.waitFor(`document.querySelector(".og-switch-bar") !== null`);
    await page.evaluate(`
      Array.from(document.querySelectorAll(".rail-item"))
        .find((item) => (item.textContent || "").includes("运营"))?.click()
    `);
    if (!(await page.waitFor(`location.pathname === "/admin/operations" && document.querySelectorAll(".og-node").length === 6`))) {
      fail("图标栏「运营」没有落河系");
    }
    note("rail-entry-path", await page.evaluate(`location.pathname`));

    // 旧深链仍是列表。
    await page.goto(`${BASE}/admin/media#media-data`);
    await page.waitFor(`document.querySelector(".directory") !== null`);
    note("deeplink-path", await page.evaluate(`location.pathname + location.hash`));
    note("deeplink-has-directory", await page.evaluate(`document.querySelector(".directory") !== null`));
    await sleep(300);
    await clickByText(page, ".og-switch-button", "河系");
    await page.waitFor(`location.pathname === "/admin/operations"`);
    await sleep(500);
    note("deeplink-last-href", await page.evaluate(`localStorage.getItem("pakp.operations-last-href")`));
    await clickByText(page, ".og-switch-button", "列表");
    if (!(await page.waitFor(`location.hash === "#media-data"`))) {
      fail("列表没有回到最近访问的深链锚点");
    }
    note("deeplink-return", await page.evaluate(`location.pathname + location.hash`));

    /* ---------- 5. 主题切换：3D 画布跟着重建，文字仍可读 ---------- */
    await openGalaxy(page);
    await page.evaluate(`document.documentElement.dataset.theme = "pine"`);
    await sleep(1600);
    note("pine-node-color", await page.evaluate(`getComputedStyle(document.querySelector(".og-node strong")).color`));
    note("pine-canvas-mode", await page.evaluate(`document.querySelector(".og-3d")?.dataset.mode`));
    await page.shot("operations-galaxy-v2-theme-pine-1440");
    await page.evaluate(`document.documentElement.dataset.theme = "galaxy"`);
    await sleep(800);

    /* ---------- 5.5 无 WebGL：降级为静态星河，不建场景 ---------- */
    await page.evaluate(`localStorage.setItem("pakp.operations-view", "galaxy")`);
    const { identifier: blockWebGl } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
          if (typeof type === "string" && type.toLowerCase().includes("webgl")) return null;
          return original.call(this, type, ...rest);
        };
      })();`,
    });
    await page.goto(`${BASE}/admin/operations`);
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`);
    await sleep(700);
    note("static-mode", await page.evaluate(`document.querySelector(".og-3d")?.dataset.mode`));
    note("static-bh-visible", await page.evaluate(`document.querySelector(".og-bh") !== null`));
    note("static-stats", await page.evaluate(`window.__operationsGalaxyStats ?? null`));
    if ((await page.evaluate(`document.querySelector(".og-3d")?.dataset.mode`)) !== "static") {
      fail("无 WebGL 时没有降级到静态星河");
    }
    await page.shot("operations-galaxy-v2-static-fallback-1440");
    await clickByText(page, ".og-node", "需求主题");
    if (!(await page.waitFor(`document.querySelector(".og-stage-system")?.textContent?.includes("需求主题")`))) {
      fail("无 WebGL 时星系层没有静态降级");
    }
    note("static-system", await page.evaluate(`document.querySelector(".og-stage-system")?.textContent?.includes("需求主题")`));
    note("static-system-no-3d-labels", await page.evaluate(`document.querySelectorAll(".og-body").length === 0`));
    await sleep(300);
    await page.shot("operations-galaxy-v2-static-system-1440");
    await clickByText(page, ".og-planet", "需求队列");
    if (!(await page.waitFor(`document.querySelector(".og-stage-moon")?.textContent?.includes("需求队列")`))) {
      fail("无 WebGL 时地月层没有静态降级");
    }
    await page.shot("operations-galaxy-v2-static-moon-1440");
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: blockWebGl });

    /* ---------- 6. 减弱动效：只渲染静态一帧 ---------- */
    await page.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await openGalaxy(page);
    note("reduced-stats", await page.evaluate(`window.__operationsGalaxyStats`));
    note(
      "reduced-sweep-animation",
      await page.evaluate(`getComputedStyle(document.querySelector(".og-radar-sweep")).animationName`),
    );
    await page.shot("operations-galaxy-v2-reduced-1440");
    await clickByText(page, ".og-node", "需求主题");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length > 0`);
    const reducedFramesBefore = await page.evaluate(`window.__operationsGalaxyStats?.frames ?? 0`);
    await sleep(700);
    const reducedFramesAfter = await page.evaluate(`window.__operationsGalaxyStats?.frames ?? 0`);
    note("reduced-frames-system", { before: reducedFramesBefore, after: reducedFramesAfter });
    if (reducedFramesAfter > reducedFramesBefore + 2) {
      fail("减弱动效下进入星系仍在持续渲染");
    }
    await page.shot("operations-galaxy-v2-reduced-system-1440");
    await page.send("Emulation.setEmulatedMedia", { features: [] });

    /* ---------- 7. 移动端：默认列表，主动切河系可用 ---------- */
    await page.setViewport({ width: 390, height: 844, mobile: true });
    // 真正的首次进入：在文档脚本之前清空偏好与最近地址，等价于新设备。
    const { identifier: clearStorage } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `try { localStorage.clear(); } catch {}`,
    });
    await page.goto(`${BASE}/admin/operations`);
    if (!(await page.waitFor(`location.pathname === "/admin/demand-topics"`, 15000))) {
      fail(`移动端首次进入河系页没有回列表：${await page.evaluate(`location.pathname + location.hash`)}`);
    }
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: clearStorage });
    note("mobile-default-path", await page.evaluate(`location.pathname + location.hash`));
    note("mobile-has-directory", await page.evaluate(`document.querySelector(".directory") !== null`));
    // 列表页可能还在骨架屏，等切换栏挂载后再截图 / 点击。
    await page.waitFor(`document.querySelector(".og-switch-button") !== null`, 20000);
    await sleep(600);
    await page.shot("operations-galaxy-v2-mobile-list-390");

    await clickByText(page, ".og-switch-button", "河系");
    if (!(await page.waitFor(`location.pathname === "/admin/operations" && document.querySelectorAll(".og-node").length === 6`))) {
      fail("移动端无法显式切到河系");
    }
    await sleep(1200);
    note("mobile-horizontal-overflow", await page.evaluate(`document.documentElement.scrollWidth - window.innerWidth`));
    const mobileWordReport = await page.evaluate(`(() => {
      const visible = (word) => getComputedStyle(word).display !== "none"
        && Number(getComputedStyle(word).opacity) > 0.2;
      const words = Array.from(document.querySelectorAll(".og-word")).filter(visible);
      const canvas = document.querySelector(".og-canvas")?.getBoundingClientRect();
      const allCore = Array.from(document.querySelectorAll('.og-word[data-tier="core"]')).map((word) => {
        const rect = word.getBoundingClientRect();
        const style = getComputedStyle(word);
        return {
          text: (word.textContent || "").trim(),
          display: style.display,
          opacity: Number(style.opacity),
          x: Math.round((rect.left + rect.right) / 2),
          y: Math.round((rect.top + rect.bottom) / 2),
        };
      });
      const rects = words.map((word) => {
        const rect = word.getBoundingClientRect();
        return {
          left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
          tier: word.dataset.tier || "",
        };
      });
      const core = rects.filter((rect) => rect.tier === "core");
      let coreOverlaps = 0;
      for (let i = 0; i < core.length; i += 1) {
        for (let j = i + 1; j < core.length; j += 1) {
          const a = core[i];
          const b = core[j];
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2
            && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) {
            coreOverlaps += 1;
          }
        }
      }
      const outside = canvas
        ? rects.filter((rect) => rect.left < canvas.left - 1 || rect.right > canvas.right + 1
          || rect.top < canvas.top - 1 || rect.bottom > canvas.bottom + 1).length
        : -1;
      return {
        visible: words.length,
        core: core.length,
        coreOverlaps,
        outside,
        allCore,
        rects: core.map((rect) => ({
          x: Math.round((rect.left + rect.right) / 2),
          y: Math.round((rect.top + rect.bottom) / 2),
          w: Math.round(rect.right - rect.left),
          h: Math.round(rect.bottom - rect.top),
        })),
      };
    })()`);
    note("mobile-words-visible", mobileWordReport.visible);
    note("mobile-core-words", mobileWordReport.core);
    note("mobile-core-all", mobileWordReport.allCore);
    note("mobile-core-rects", mobileWordReport.rects);
    note("mobile-core-overlaps", mobileWordReport.coreOverlaps);
    note("mobile-words-outside", mobileWordReport.outside);
    if (mobileWordReport.visible > 26) fail(`移动端词数超过 26：${mobileWordReport.visible}`);
    if (mobileWordReport.core !== 4) fail(`移动端核心词应为 4：${mobileWordReport.core}`);
    if (mobileWordReport.coreOverlaps > 0) fail(`移动端核心词重叠 ${mobileWordReport.coreOverlaps} 处`);
    if (mobileWordReport.outside !== 0) fail(`移动端有 ${mobileWordReport.outside} 个词出画布`);
    await page.shot("operations-galaxy-v4-mobile-river-390");

    // 手机上的 3D 星系 / 地月（WebGL 可用时）与标签避让。
    await clickByText(page, ".og-node", "交付与经营");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length >= 5`))) {
      fail("移动端星系层没有渲染 3D 行星");
    }
    await sleep(900);
    note("mobile-system-labels", await page.evaluate(`document.querySelectorAll(".og-body-label").length`));
    note("mobile-system-overlaps", parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-body-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `)));
    const mobileRadar = await rectOf(page, ".og-radar");
    note("mobile-radar-width", mobileRadar?.width ?? null);
    if (!mobileRadar || mobileRadar.width > 96) {
      fail(`移动端位置雷达仍然太宽：${mobileRadar?.width}`);
    }
    const mobileRadarOverlaps = await page.evaluate(`(() => {
      const radar = document.querySelector(".og-radar")?.getBoundingClientRect();
      if (!radar) return -1;
      const targets = Array.from(document.querySelectorAll(
        ".og-body-label, .og-core-caption, .og-stage-hint",
      ));
      return targets.filter((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return false;
        return Math.min(radar.right, rect.right) - Math.max(radar.left, rect.left) > 2
          && Math.min(radar.bottom, rect.bottom) - Math.max(radar.top, rect.top) > 2;
      }).length;
    })()`);
    note("mobile-radar-content-overlaps", mobileRadarOverlaps);
    if (mobileRadarOverlaps > 0) fail("移动端位置雷达压住了标签或说明");
    note("mobile-horizontal-overflow-system", await page.evaluate(`document.documentElement.scrollWidth - window.innerWidth`));
    await page.shot("operations-galaxy-v2-mobile-system-390");

    await page.evaluate(`document.documentElement.dataset.fontSize = "xl"`);
    await sleep(400);
    const mobileXlOverlaps = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-body-label")).map((label) => {
        const rect = label.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("mobile-system-label-overlaps-xl", mobileXlOverlaps);
    if (mobileXlOverlaps > 0) fail("移动端 xl 字号下星系 3D 标签重叠");
    await page.evaluate(`document.documentElement.dataset.fontSize = "md"`);
    await sleep(300);

    await clickByText(page, '.og-body[data-body="planet"]', "花费");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 3`))) {
      fail("移动端地月层没有渲染 3D 卫星");
    }
    await sleep(700);
    await page.shot("operations-galaxy-v2-mobile-moon-390");

    if (page.consoleErrors.length > 0) {
      note("console-errors", page.consoleErrors.slice(0, 8));
    } else {
      note("console-errors", 0);
    }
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
