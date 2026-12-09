/**
 * 运营河系 · 自媒体卫星抽屉验收（ADR-115）。
 *
 * 独立端口 + 真实数据库副本 + AUTH_MODE=mock，不碰 3000 上的实例。
 * 覆盖：自媒体运营 12 颗卫星逐个打开抽屉并截图、抽屉宽度 / 兜底链接 /
 * 去掉两个跳转按钮、3D 场景持续运行、运营规则开关真实落库与留痕、
 * 移动端整屏 sheet。
 *
 * 用法：node scripts/verify-media-panels.mjs
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const ROOT = path.resolve(import.meta.dirname, "..");
const NEXT_BIN = path.join(ROOT, "node_modules/next/dist/bin/next");
const CHROME = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].find((candidate) => candidate && existsSync(candidate));

const APP_PORT = Number(process.env.APP_PORT || 3146);
const CDP_PORT = Number(process.env.CDP_PORT || 9366);
const BASE = `http://localhost:${APP_PORT}`;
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

const PANELS = {
  produce: [
    ["media-structures", "结构模板"],
    ["media-video", "视频工位"],
    ["media-episodes", "内容与发布"],
    ["media-leads", "线索与需求"],
  ],
  publish: [
    ["media-asset-publish", "选资产发布"],
    ["media-login-status", "登录状态"],
    ["media-health", "运行状态"],
    ["media-rules", "运营规则"],
    ["media-platforms", "平台"],
  ],
  data: [
    ["media-overview", "今日概览"],
    ["media-data", "作品数据"],
    ["media-feedback", "数据反馈"],
  ],
};
const GROUP_LABEL = { produce: "生产", publish: "发布", data: "数据" };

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
  const child = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(APP_PORT)], {
    cwd: ROOT,
    env: {
      ...process.env,
      AUTH_MODE: "mock",
      DATABASE_PATH: dbFile,
      PORT: String(APP_PORT),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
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
  const userDataDir = path.join(os.tmpdir(), `pakp-mp-chrome-${Date.now()}`);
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

async function clickByText(page, selector, text) {
  const clicked = await page.evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const target = nodes.find((node) => (node.textContent || "").includes(${JSON.stringify(text)}));
    if (!target) return false;
    if (typeof target.focus === "function") target.focus();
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
  await page
    .evaluate(`localStorage.setItem("pakp.operations-view", "galaxy")`)
    .catch(() => {});
  await page.goto(`${BASE}/admin/operations`);
  if (!(await page.waitFor(`document.querySelectorAll(".og-node").length === 6`))) {
    throw new Error("河系页没有渲染出六个节点");
  }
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

async function drawerText(page) {
  return page.evaluate(`document.querySelector(".og-drawer")?.textContent ?? ""`);
}

async function openPanel(page, panelId) {
  const opened = await page.waitFor(
    `document.querySelector('.og-panel-section[data-panel="${panelId}"]') !== null`,
    25000,
  );
  if (!opened) {
    const state = await page.evaluate(
      `document.querySelector(".og-drawer")?.textContent ?? "（没有抽屉）"`,
    );
    throw new Error(`面板 ${panelId} 没有加载：${state.slice(0, 160)}`);
  }
  await page.waitFor(`document.querySelector(".og-panel-refreshing") === null`, 15000).catch(() => {});
  return true;
}

async function closeDrawer(page) {
  const exists = await page.evaluate(`document.querySelector(".og-drawer") !== null`);
  if (!exists) return;
  await page.evaluate(`document.querySelector(".og-drawer-close")?.click()`);
  await page.waitFor(`document.querySelector(".og-drawer") === null`, 5000).catch(() => {});
}

async function measureFps(page) {
  return page.evaluate(`new Promise((resolve) => {
    let frames = 0;
    const start = performance.now();
    function tick(now) {
      frames += 1;
      if (now - start < 900) requestAnimationFrame(tick);
      else resolve(Math.round(frames * 1000 / (now - start)));
    }
    requestAnimationFrame(tick);
  })`);
}

async function main() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pakp-mp-"));
  const dbFile = path.join(tempRoot, "app.db");
  // 真实数据库副本：不读不写生产库，但保证面板拿到真实记录。
  const source = new Database(path.join(ROOT, "data/app.db"), { readonly: true });
  await source.backup(dbFile);
  source.close();

  const logs = [];
  const app = await startApp(dbFile, logs);
  const browser = await launchBrowser().catch(async (error) => {
    await stopProcess(app);
    throw error;
  });
  const page = await openPage(browser.cdp);

  try {
    await page.setViewport({ width: 1440, height: 1000 });
    await openGalaxy(page);
    const canvasBefore = await rectOf(page, ".og-canvas");
    note("canvas-before", canvasBefore);

    // 进入自媒体运营 → 三个行星
    await clickByText(page, ".og-node", "自媒体运营");
    if (!(await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 3`))) {
      throw new Error("自媒体运营没有渲染三个子区域");
    }
    note("media-planets", await page.evaluate(`document.querySelectorAll('.og-body[data-body="planet"]').length`));

    const drawerWidths = {};
    for (const [group, panels] of Object.entries(PANELS)) {
      await clickByText(page, '.og-body[data-body="planet"]', GROUP_LABEL[group]);
      if (!(await page.waitFor(
        `document.querySelectorAll('.og-body[data-body="satellite"]').length === ${panels.length}`,
      ))) {
        throw new Error(`${GROUP_LABEL[group]} 没有渲染 ${panels.length} 颗卫星`);
      }

      for (const [panelId, label] of panels) {
        await clickByText(page, '.og-body[data-body="satellite"]', label);
        await openPanel(page, panelId);
        const rect = await rectOf(page, ".og-drawer");
        drawerWidths[panelId] = rect?.width ?? 0;
        note(`${panelId}-drawer-width`, rect?.width);
        if (!rect || rect.width < 560) fail(`${panelId} 抽屉宽度小于 560：${rect?.width}`);

        const text = await drawerText(page);
        if (text.includes("进入功能")) fail(`${panelId} 仍有「进入功能」按钮`);
        if (text.includes("打开所属页面")) fail(`${panelId} 仍有「打开所属页面」按钮`);
        const fallback = await page.evaluate(
          `Array.from(document.querySelectorAll(".og-drawer a")).some((a) => (a.textContent || "").trim() === "在列表视图中打开")`,
        );
        if (!fallback) fail(`${panelId} 缺少「在列表视图中打开」兜底链接`);

        const scene = await page.evaluate(`({
          mode: window.__operationsGalaxyStats?.mode ?? null,
          canvas: document.querySelector(".og-3d") !== null,
          width: document.querySelector(".og-canvas")?.getBoundingClientRect().width ?? 0,
        })`);
        if (!scene.canvas || scene.width < 100) fail(`${panelId} 打开抽屉后 3D 画布消失`);
        if (scene.mode !== "webgl") note(`${panelId}-scene-mode`, scene.mode);

        const overflow = await page.evaluate(`(() => {
          const drawer = document.querySelector(".og-drawer-body");
          if (!drawer) return true;
          return drawer.scrollWidth > drawer.clientWidth + 2;
        })()`);
        note(`${panelId}-body-overflow`, overflow);
        if (overflow) fail(`${panelId} 抽屉内容横向溢出`);

        await page.shot(`operations-media-${panelId}-1440`);

        // ESC 关闭到下一颗：第一颗用 ESC 验证键盘路径，其余点关闭按钮。
        if (panelId === "media-structures" || panelId === "media-asset-publish") {
          await pressEscape(page);
          if (!(await page.waitFor(`document.querySelector(".og-drawer") === null`, 4000))) {
            fail(`${panelId} ESC 没有关闭抽屉`);
          }
          const focusBack = await page.evaluate(
            `document.activeElement?.closest?.('.og-body[data-body="satellite"]') !== null`,
          );
          note(`${panelId}-focus-restored`, focusBack);
          if (!focusBack) fail(`${panelId} 关闭后焦点没有回到卫星按钮`);
        } else {
          await closeDrawer(page);
        }
      }

      await clickByText(page, ".og-tool-button", "返回上一层");
      await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 3`);
    }

    /* ---------- 3D 仍在跑 ---------- */
    await clickByText(page, ".og-node", "自媒体运营").catch(() => {});
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 3`, 10000);
    note("fps-with-drawer-ready", await measureFps(page));

    /* ---------- 真实操作：运营规则开关落库 + 留痕 ---------- */
    await clickByText(page, '.og-body[data-body="planet"]', "发布");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 5`);
    await clickByText(page, '.og-body[data-body="satellite"]', "运营规则");
    await openPanel(page, "media-rules");

    const changed = await page.evaluate(`(() => {
      const labels = Array.from(document.querySelectorAll('.og-drawer-body label.field'));
      const label = labels.find((item) => (item.textContent || "").includes("作品数据自动采集"));
      const select = label?.querySelector("select");
      if (!select) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
      setter.call(select, "off");
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return select.value === "off";
    })()`);
    note("rule-select-off", changed);
    if (!changed) fail("没有找到「作品数据自动采集」开关");

    await clickByText(page, ".og-drawer-body button", "保存规则");
    const saved = await page.waitFor(
      `document.querySelector(".og-drawer-body")?.textContent?.includes("已保存。") === true`,
      20000,
    );
    note("rule-save-message", saved);
    if (!saved) fail("保存规则没有返回成功提示");

    await page.waitFor(`document.querySelector(".og-panel-refreshing") === null`, 10000).catch(() => {});
    await sleep(600);
    await page.shot("operations-media-rules-after-save-1440");

    const db = new Database(dbFile, { readonly: true });
    const row = db
      .prepare("select metrics_auto_enabled, updated_at from media_settings where owner_sub = ?")
      .get("mock-local-user");
    const audit = db
      .prepare(
        "select action, detail from audit_events where action = ? order by created_at desc limit 1",
      )
      .get("media.settings.update");
    db.close();
    note("db-metrics-auto-enabled", row?.metrics_auto_enabled);
    note("db-audit", audit?.action ?? null);
    if (row?.metrics_auto_enabled !== 0) fail("运营规则开关没有写进数据库");
    if (audit?.action !== "media.settings.update") fail("运营规则保存没有留痕");

    const refreshedPanel = await fetch(`${BASE}/api/admin/media/panel`).then((r) => r.json());
    note("api-metrics-auto-enabled", refreshedPanel?.overview?.settings?.metricsAutoEnabled);
    if (refreshedPanel?.overview?.settings?.metricsAutoEnabled !== false) {
      fail("面板接口没有即时反映新规则");
    }

    /* ---------- 移动端整屏 sheet ---------- */
    await page.setViewport({ width: 390, height: 844, dpr: 2, mobile: true });
    await openGalaxy(page);
    await clickByText(page, ".og-node", "自媒体运营");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 3`);
    await clickByText(page, '.og-body[data-body="planet"]', "发布");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 5`);
    await clickByText(page, '.og-body[data-body="satellite"]', "运营规则");
    await openPanel(page, "media-rules");
    const mobileRect = await rectOf(page, ".og-drawer");
    note("mobile-drawer-rect", mobileRect);
    if (!mobileRect || mobileRect.width !== 390) fail(`移动端抽屉没有占满屏宽：${mobileRect?.width}`);
    await page.shot("operations-media-rules-390");

    /* ---------- 大字号 ---------- */
    await page.setViewport({ width: 1440, height: 1000 });
    await openGalaxy(page);
    await clickByText(page, ".og-node", "自媒体运营");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 3`);
    await clickByText(page, '.og-body[data-body="planet"]', "数据");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 3`);
    await clickByText(page, '.og-body[data-body="satellite"]', "作品数据");
    await openPanel(page, "media-data");
    await page.evaluate(`document.documentElement.setAttribute("data-font-size", "xl")`);
    await sleep(400);
    const xlOverflow = await page.evaluate(`(() => {
      const drawer = document.querySelector(".og-drawer");
      return drawer ? drawer.scrollWidth > drawer.clientWidth + 2 : true;
    })()`);
    note("xl-drawer-overflow", xlOverflow);
    if (xlOverflow) fail("大字号下抽屉横向溢出");
    await page.shot("operations-media-data-xl-1440");

    note("console-errors", page.consoleErrors.slice(0, 5));
    if (page.consoleErrors.length > 0) fail(`console 有错误：${page.consoleErrors[0]}`);
  } finally {
    await page.close().catch(() => {});
    await browser.cdp.ws.close();
    await stopProcess(browser.child);
    await stopProcess(app);
    await sleep(600);
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }

  await writeFile(
    path.join(ROOT, "docs/screenshots", "operations-media-panels-facts.json"),
    JSON.stringify({ facts, problems }, null, 2),
  );

  console.log("\n=== 结果 ===");
  console.log(JSON.stringify(facts, null, 2));
  if (problems.length > 0) {
    console.error(`\n${problems.length} 个问题`);
    for (const problem of problems) console.error(`- ${problem}`);
    process.exitCode = 1;
  } else {
    console.log("\n全部通过");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
