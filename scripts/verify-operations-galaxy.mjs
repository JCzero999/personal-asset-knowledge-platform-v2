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
    const at = new Date(now - daysAgo * 86_400_000).toISOString();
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

async function openGalaxy(page) {
  await page.evaluate(`document.querySelectorAll(".og-switch-button")[1]?.click()`);
  if (!(await page.waitFor(`document.querySelectorAll(".og-node").length === 6`))) {
    throw new Error("河系视图没有渲染出六个节点");
  }
  await page.waitFor(`!document.querySelector(".og-blackhole-state")?.textContent?.includes("正在读取")`);
  await sleep(400);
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
    // 词云快照：种子需求 → 手动生成一次，中心黑洞里有真词。
    const refresh = await fetch(`${BASE}/api/admin/keyword-cloud`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    note("keyword-refresh", refresh.status);
    const cloud = await (await fetch(`${BASE}/api/admin/keyword-cloud`)).json();
    note("keyword-words", cloud?.snapshot?.words?.length ?? 0);

    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(`${BASE}/admin/media`);
    if (!(await page.waitFor(`document.querySelector(".og-switch-bar") !== null`))) {
      throw new Error("运营页没有渲染视图切换");
    }
    note("default-view", await page.evaluate(`document.querySelector(".og-view:not([hidden])")?.querySelector(".media-quickline") ? "list" : "other"`));

    await openGalaxy(page);
    note("river-nodes", await page.evaluate(`document.querySelectorAll(".og-node").length`));
    note("river-words", await page.evaluate(`document.querySelectorAll(".og-word").length`));
    note("node-overlaps-1440", parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-node")).map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `)));
    await page.shot("operations-galaxy-river-1440");

    // 位置雷达：直接跳到「需求主题」。
    await page.evaluate(`document.querySelector('.og-radar-dot[aria-label="跳到需求主题"]')?.click()`);
    if (!(await page.waitFor(`document.querySelector(".og-stage-system .og-core")?.textContent?.includes("需求主题")`))) {
      fail("位置雷达没有跳到需求主题");
    }
    note("radar-jump", "需求主题");
    await page.shot("operations-galaxy-radar-1440");
    await clickByText(page, ".og-tool-button.is-primary", "白洞");
    if (!(await page.waitFor(`document.querySelector(".og-stage-river") !== null`))) {
      fail("白洞没有回到河系");
    }

    // 星系：交付与经营。
    await clickByText(page, ".og-node", "交付与经营");
    if (!(await page.waitFor(`document.querySelectorAll(".og-planet").length >= 7`))) {
      fail("交付与经营没有渲染七颗行星");
    }
    note("delivery-planets", await page.evaluate(`document.querySelectorAll(".og-planet").length`));
    await page.shot("operations-galaxy-system-delivery-1440");

    // 地月：花费。
    await clickByText(page, ".og-planet", "花费");
    if (!(await page.waitFor(`document.querySelectorAll(".og-satellite").length === 3`))) {
      fail("花费没有渲染余额 / 今日消耗 / 近 7 天");
    }
    note("cost-satellites", await page.evaluate(`Array.from(document.querySelectorAll(".og-satellite strong")).map((node) => node.textContent)`));
    await page.shot("operations-galaxy-moon-cost-1440");

    // 抽屉：余额。
    await clickByText(page, ".og-satellite", "余额");
    await page.waitFor(`document.querySelector(".og-drawer-summary-text") && !document.querySelector(".og-drawer-summary-text").textContent.includes("正在读取")`);
    note("drawer-title", await page.evaluate(`document.querySelector(".og-drawer-title")?.textContent`));
    note("drawer-summary", await page.evaluate(`document.querySelector(".og-drawer-summary-text")?.textContent`));
    await page.shot("operations-galaxy-drawer-cost-1440");

    // ESC 先关抽屉，再返回上一层。
    await pressEscape(page);
    if (!(await page.waitFor(`document.querySelector(".og-drawer") === null`))) fail("ESC 没有关闭抽屉");
    await pressEscape(page);
    if (!(await page.waitFor(`document.querySelector(".og-stage-system") !== null`))) fail("ESC 没有从地月返回星系");
    note("esc-back", "抽屉 → 星系");

    // 快捷审核抽屉：需求队列 → 待审核。
    await clickByText(page, ".og-tool-button.is-primary", "白洞");
    await clickByText(page, ".og-node", "需求主题");
    await clickByText(page, ".og-planet", "需求队列");
    await clickByText(page, ".og-satellite", "待审核");
    if (!(await page.waitFor(`document.querySelectorAll(".og-review-row").length > 0`))) {
      fail("需求审核抽屉没有列出待审核条目");
    } else {
      note("review-rows", await page.evaluate(`document.querySelectorAll(".og-review-row").length`));
    }
    await page.shot("operations-galaxy-drawer-review-1440");
    await pressEscape(page);

    // 大字号下节点不重叠。
    await page.evaluate(`document.documentElement.dataset.fontSize = "xl"`);
    await sleep(300);
    const xlOverlaps = parseRects(await page.evaluate(`
      Array.from(document.querySelectorAll(".og-planet")).map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      })
    `));
    note("planet-overlaps-xl", xlOverlaps);
    if (xlOverlaps > 0) fail("xl 字号下行星标签重叠");
    await page.evaluate(`document.documentElement.dataset.fontSize = "md"`);

    // 减少动效：装饰动画应为 none。
    await page.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await page.evaluate(`document.querySelector('.og-tool-button.is-primary')?.click()`);
    await page.waitFor(`document.querySelector(".og-blackhole-ring") !== null`);
    note(
      "reduced-motion-animation",
      await page.evaluate(`getComputedStyle(document.querySelector(".og-blackhole-ring")).animationName`),
    );
    await page.send("Emulation.setEmulatedMedia", { features: [] });

    // 移动端：默认列表 + 提示 + 可切河系。
    await page.setViewport({ width: 390, height: 844, mobile: true });
    await page.goto(`${BASE}/admin/media`);
    await page.waitFor(`document.querySelector(".og-switch-bar") !== null`);
    const mobileList = await page.evaluate(`
      Boolean(document.querySelector(".og-view:not([hidden]) .media-quickline"))
    `);
    const hintDisplay = await page.evaluate(`
      getComputedStyle(document.querySelector(".og-mobile-hint")).display
    `);
    note("mobile-default-list", mobileList);
    note("mobile-hint-display", hintDisplay);
    if (!mobileList) fail("移动端没有默认列表");
    if (hintDisplay === "none") fail("移动端没有显示可切河系提示");
    await page.shot("operations-galaxy-mobile-list-390");

    await clickByText(page, ".og-mobile-hint-action", "切到河系");
    if (!(await page.waitFor(`document.querySelectorAll(".og-node").length === 6`))) {
      fail("移动端无法切到河系");
    }
    note(
      "mobile-horizontal-overflow",
      await page.evaluate(`document.documentElement.scrollWidth - window.innerWidth`),
    );
    await page.shot("operations-galaxy-mobile-river-390");

    if (page.consoleErrors.length > 0) {
      note("console-errors", page.consoleErrors.slice(0, 5));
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
