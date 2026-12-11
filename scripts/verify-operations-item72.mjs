/**
 * 条目 72：进入 / 返回手感 + 星系落点放大 + 河系构图上移验收（ADR-130）。
 *
 * 用法：
 *   NEXT_DIST_DIR=.next-item72 npm run build
 *   NEXT_DIST_DIR=.next-item72 node scripts/verify-operations-item72.mjs
 *
 * 独立端口 3174 + 临时数据库 + AUTH_MODE=mock + 独立 dist，跑完清理。
 *
 * 覆盖：
 * - 冷启动首进（刷新后 1 秒内真实 pointerdown，不走悬停预热）与冷返回的
 *   rAF 帧间隔：不允许 >33ms 的帧，不允许 >80ms 的任何帧；
 * - 星系落点恒星直径占视口高度 26%–32%，且水平 / 垂直居中；
 * - 落点覆层不再整块瞬现：返回落点后词云 opacity 有中间值（200ms 淡入）；
 * - 落点与「无动画进入」（prefers-reduced-motion）一致，减少动态时直接切层；
 * - 落点后指针未动时不残留词云 tooltip；
 * - 河系 127% 缩放下 1440×900 / 1440×1000 / 1920×1080 / 390×844 连续
 *   16s 自转扫描：底部星系与标签不出视口。
 *
 * 截图：docs/screenshots/item72-*.png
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
const APP_PORT = Number(process.env.APP_PORT || 3174);
const CDP_PORT = Number(process.env.CDP_PORT || 9394);
const BASE = `http://localhost:${APP_PORT}`;
const DIST = process.env.NEXT_DIST_DIR || ".next-item72";
const SHOTS = path.join(ROOT, "docs", "screenshots");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const failures = [];
const report = [];
function check(name, ok, detail) {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`;
  report.push(line);
  if (!ok) failures.push(line);
  console.log(line);
}

async function seedDatabase(file) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  migrate(drizzle(sqlite), { migrationsFolder: path.join(ROOT, "drizzle") });
  sqlite.close();
}

async function waitForServer(url, timeoutMs = 120000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {}
    await sleep(400);
  }
  throw new Error(`等待 ${url} 超时`);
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

async function launchBrowser(width, height) {
  const userDataDir = path.join(os.tmpdir(), `pakp-item72-chrome-${Date.now()}`);
  const child = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    `--window-size=${width},${height}`,
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  let version;
  for (let index = 0; index < 120; index += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (response.ok) { version = await response.json(); break; }
    } catch {}
    await sleep(250);
  }
  if (!version) throw new Error("等待 Chrome CDP 超时");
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
      const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "页面脚本执行失败");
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
    async waitFor(expression, timeoutMs = 20000, intervalMs = 50) {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        try { if (await page.evaluate(expression)) return true; } catch {}
        await sleep(intervalMs);
      }
      return false;
    },
    async shot(name) {
      const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, fromSurface: true });
      await mkdir(SHOTS, { recursive: true });
      const file = path.join(SHOTS, `${name}.png`);
      await writeFile(file, Buffer.from(data, "base64"));
      return file;
    },
    async close() { await cdp.send("Target.closeTarget", { targetId }).catch(() => {}); },
  };
  await page.send("Page.enable", {});
  await page.send("Runtime.enable", {});
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      window.__probe = { raf: [], longtasks: [] };
      const tick = (t) => { window.__probe.raf.push(t); if (window.__probe.raf.length < 20000) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) window.__probe.longtasks.push({ start: entry.startTime, dur: entry.duration });
        }).observe({ type: "longtask", buffered: true });
      } catch {}
    })()`,
  });
  cdp.on(`${sessionId}:Runtime.consoleAPICalled`, (params) => {
    if (params.type !== "error") return;
    page.consoleErrors.push(params.args.map((arg) => arg.description ?? arg.value ?? "").join(" ").slice(0, 300));
  });
  return page;
}

function frameStats(frames, from, to) {
  const within = frames.filter((timestamp) => timestamp >= from - 40 && timestamp <= to);
  const anchors = [from, ...within];
  const gaps = [];
  let maxGap = -1; let maxGapAt = null;
  for (let index = 1; index < anchors.length; index += 1) {
    const gap = anchors[index] - anchors[index - 1];
    if (gap > 0 && gap < 2000) {
      gaps.push(gap);
      if (gap > maxGap) { maxGap = gap; maxGapAt = +(anchors[index] - from).toFixed(1); }
    }
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  return {
    frames: within.length,
    maxGap: maxGap >= 0 ? +maxGap.toFixed(1) : null,
    maxGapAt,
    p95: sorted.length ? +sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)].toFixed(1) : null,
    over33: gaps.filter((gap) => gap > 33).length,
    over80: gaps.filter((gap) => gap > 80).length,
  };
}

function settleSamples() {
  return `(() => {
    window.__settle = { start: performance.now(), frames: [] };
    const step = () => {
      const t = performance.now() - window.__settle.start;
      const root = document.querySelector(".og-galaxy");
      const el = document.querySelector(".og-wordcloud");
      window.__settle.frames.push({
        t: +t.toFixed(0),
        level: root?.dataset.level ?? null,
        settling: root?.classList.contains("is-settling") ?? false,
        opacity: el ? +getComputedStyle(el).opacity : null,
      });
      if (t < 1200) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
  })()`;
}

async function setViewport(page, width, height, mobile = false) {
  await page.send("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 1, mobile,
    screenWidth: width, screenHeight: height,
  });
}

async function gotoRiver(page, quietMs = 500) {
  await page.goto(`${BASE}/admin/operations`);
  await page.waitFor(`window.__operationsGalaxyStats?.mode === "webgl"`, 20000);
  await page.waitFor(`document.querySelectorAll(".og-node").length === 6`, 20000);
  await sleep(quietMs);
}

async function readStar(page) {
  return page.evaluate(`(() => {
    const s = window.__operationsGalaxyStats || {};
    const canvas = document.querySelector(".og-3d").getBoundingClientRect();
    return {
      level: document.querySelector(".og-galaxy")?.dataset.level,
      star: s.systemStar,
      camera: s.camera,
      canvas: { width: canvas.width, height: canvas.height },
    };
  })()`);
}

async function main() {
  if (!CHROME) throw new Error("未找到 Chrome / Edge");
  const temp = await mkdtemp(path.join(os.tmpdir(), "pakp-item72-"));
  const dbFile = path.join(temp, "verify.db");
  await seedDatabase(dbFile);
  const logs = [];
  let app; let browser; let page;
  try {
    app = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(APP_PORT)], {
      cwd: ROOT,
      env: { ...process.env, AUTH_MODE: "mock", DATABASE_PATH: dbFile, NEXT_DIST_DIR: DIST, PORT: String(APP_PORT) },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    app.stdout.on("data", (chunk) => { logs.push(chunk.toString()); if (logs.length > 200) logs.shift(); });
    app.stderr.on("data", (chunk) => { logs.push(chunk.toString()); if (logs.length > 200) logs.shift(); });
    await waitForServer(`${BASE}/api/health`);

    browser = await launchBrowser(1440, 1000);
    page = await openPage(browser.cdp);
    await setViewport(page, 1440, 1000);

    // 用户保存的偏好：河系 127%，星系 100%。
    await page.goto(`${BASE}/admin/operations`);
    await page.waitFor(`document.querySelectorAll(".og-node").length === 6`, 20000);
    await page.evaluate(`(() => {
      localStorage.setItem("pakp.operations-view", "galaxy");
      localStorage.setItem("pakp.operations-river-view", JSON.stringify({ zoom: 1.27, rotation: true }));
      localStorage.setItem("pakp.operations-system-view", JSON.stringify({ zoom: 1, rotation: true }));
    })()`);

    /* ---------- 冷启动首进：刷新后 1 秒内真实点击 ---------- */
    await gotoRiver(page, 150);
    const coldAt = await page.evaluate(`performance.now()`);
    const target = await page.evaluate(`(() => { const r = document.querySelector('[data-node="media"]').getBoundingClientRect(); return { x: Math.round((r.left+r.right)/2), y: Math.round((r.top+r.bottom)/2) }; })()`);
    // 只移动、不悬停等待；pointerdown 的兜底预热负责冷启动。
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x, y: target.y, button: "none" });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", buttons: 1, clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(1500);
    const coldRaf = await page.evaluate(`window.__probe.raf.slice()`);
    const coldEntry = await readStar(page);
    const coldStats = frameStats(coldRaf, coldAt, coldAt + 1600);
    const coldLong = (await page.evaluate(`window.__probe.longtasks.slice()`)).filter((t) => t.start >= coldAt - 5 && t.start <= coldAt + 1600);
    check("冷启动首进帧间隔 ≤33ms", coldStats.over33 === 0, coldStats);
    check("冷启动首进无 >80ms 帧", coldStats.over80 === 0);
    check("冷启动首进点击窗口无 longtask", coldLong.length === 0, coldLong.map((t) => +t.dur.toFixed(1)));
    check("冷启动首进已进入星系", coldEntry.level === "system");
    const starRatio = coldEntry.star ? coldEntry.star.radius * 2 / coldEntry.canvas.height : null;
    check("恒星直径占视口高 26%–32%", starRatio !== null && starRatio >= 0.26 && starRatio <= 0.32, starRatio?.toFixed(4));
    const centerDx = coldEntry.star ? Math.abs(coldEntry.star.x - coldEntry.canvas.width / 2) : 999;
    const centerDy = coldEntry.star ? Math.abs(coldEntry.star.y - coldEntry.canvas.height / 2) : 999;
    check("恒星落点居中（水平/垂直偏移 <5% 视口高）", centerDx < coldEntry.canvas.height * 0.05 && centerDy < coldEntry.canvas.height * 0.05, { dx: +centerDx.toFixed(1), dy: +centerDy.toFixed(1) });
    await page.shot("item72-entry-end");

    /* ---------- 冷返回：落点覆层淡入 + 帧间隔 ---------- */
    await page.evaluate(settleSamples());
    const backAt = await page.evaluate(`(() => { const b = Array.from(document.querySelectorAll(".og-tool-button")).find((x) => (x.textContent||"").includes("返回上一层")); const t0 = performance.now(); b.click(); return t0; })()`);
    await sleep(420);
    await page.shot("item72-return-mid");
    await sleep(1000);
    const backRaf = await page.evaluate(`window.__probe.raf.slice()`);
    const backStats = frameStats(backRaf, backAt, backAt + 1400);
    const settle = await page.evaluate(`window.__settle.frames`);
    const backState = await page.evaluate(`(() => ({
      level: document.querySelector(".og-galaxy")?.dataset.level,
      tip: (document.querySelector(".og-word-tip")?.textContent ?? "").trim(),
    }))()`);
    const fade = settle.filter((f) => f.level === "river" && f.opacity !== null);
    const midFade = fade.filter((f) => f.opacity > 0.05 && f.opacity < 0.95);
    check("返回帧间隔 ≤33ms", backStats.over33 === 0, backStats);
    check("返回无 >80ms 帧", backStats.over80 === 0);
    check("返回已回到河系", backState.level === "river");
    check("落点覆层 200ms 淡入（有中间透明度）", midFade.length > 0, { mid: midFade.length, samples: fade.slice(0, 8) });
    check("落点后不残留词云 tooltip", backState.tip === "", backState.tip);
    await page.shot("item72-return-end");

    /* ---------- 无动画进入：与飞行落点一致 ---------- */
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await gotoRiver(page);
    const directAt = await page.evaluate(`(() => { const b = document.querySelector('[data-node="media"]'); const t0 = performance.now(); b.click(); return t0; })()`);
    await sleep(700);
    const directEntry = await readStar(page);
    const directFlight = await page.evaluate(`document.querySelector(".og-galaxy")?.dataset.flight ?? ""`);
    const directSettle = await page.evaluate(`document.querySelector(".og-galaxy")?.classList.contains("is-settling") ?? false`);
    check("减少动态时直接切层（无飞行）", directEntry.level === "system" && directFlight === "" && !directSettle);
    const directRatio = directEntry.star ? directEntry.star.radius * 2 / directEntry.canvas.height : null;
    const ratioDelta = starRatio !== null && directRatio !== null ? Math.abs(directRatio - starRatio) : 999;
    const distanceDelta = coldEntry.camera && directEntry.camera
      ? Math.abs(directEntry.camera.distance - coldEntry.camera.distance) / Math.max(0.0001, coldEntry.camera.distance)
      : 999;
    check("无动画落点与飞行落点一致（恒星占比 / 相机距离）", ratioDelta < 0.01 && distanceDelta < 0.01, { ratioDelta: ratioDelta.toFixed(4), distanceDelta: distanceDelta.toFixed(5) });
    await page.evaluate(`(() => { const b = Array.from(document.querySelectorAll(".og-tool-button")).find((x) => (x.textContent||"").includes("返回上一层")); b.click(); return true; })()`);
    await sleep(400);
    const directBack = await page.evaluate(`document.querySelector(".og-galaxy")?.dataset.level`);
    check("减少动态时返回直接切层", directBack === "river");
    await page.send("Emulation.setEmulatedMedia", { features: [] });

    /* ---------- 录屏里的记忆缩放 87%：落点仍在 26%–32% ---------- */
    await page.evaluate(`localStorage.setItem("pakp.operations-system-view", JSON.stringify({ zoom: 0.87, rotation: true }))`);
    await gotoRiver(page);
    await page.evaluate(`document.querySelector('[data-node="media"]').click()`);
    await sleep(1400);
    const storedEntry = await readStar(page);
    const storedRatio = storedEntry.star ? storedEntry.star.radius * 2 / storedEntry.canvas.height : null;
    check(
      "记忆缩放 87% 时恒星占比仍在 26%–32%",
      storedRatio !== null && storedRatio >= 0.26 && storedRatio <= 0.32,
      storedRatio?.toFixed(4),
    );

    /* ---------- 河系构图：四个视口 × 127% × 16s 自转 ---------- */
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1440, height: 1000 },
      { width: 1920, height: 1080 },
      { width: 390, height: 844, mobile: true },
    ]) {
      await setViewport(page, vp.width, vp.height, Boolean(vp.mobile));
      await gotoRiver(page);
      await sleep(700);
      await page.shot(`item72-river-${vp.width}x${vp.height}`);
      await page.evaluate(`(() => {
        window.__scan = { maxBottom: -9e9, maxLabelBottom: -9e9, samples: 0 };
        window.__scanTimer = setInterval(() => {
          const scan = window.__scan;
          for (const node of document.querySelectorAll(".og-node")) {
            const rect = node.getBoundingClientRect();
            const label = node.querySelector(".og-node-label").getBoundingClientRect();
            if (rect.height <= 0) continue;
            scan.samples += 1;
            scan.maxBottom = Math.max(scan.maxBottom, rect.bottom);
            scan.maxLabelBottom = Math.max(scan.maxLabelBottom, label.bottom);
          }
        }, 150);
        return true;
      })()`);
      await sleep(16000);
      const scan = await page.evaluate(`(() => { clearInterval(window.__scanTimer); return { ...window.__scan, height: innerHeight }; })()`);
      check(
        `${vp.width}×${vp.height} 127% 底部星系与标签完整可见`,
        scan.maxBottom <= vp.height && scan.maxLabelBottom <= vp.height,
        { maxBottom: +scan.maxBottom.toFixed(1), maxLabelBottom: +scan.maxLabelBottom.toFixed(1), height: vp.height, samples: scan.samples },
      );
    }

    if (page.consoleErrors.length) check("页面无 console error", false, page.consoleErrors.slice(0, 5));
    else check("页面无 console error", true);

    console.log("\n===== 汇总 =====");
    console.log(report.join("\n"));
  } catch (error) {
    console.error("[error]", error);
    console.error(logs.join("").slice(-2500));
    process.exitCode = 1;
  } finally {
    try { await page?.close(); } catch {}
    for (const child of [browser?.child, app]) {
      if (child?.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    }
    await sleep(500);
    if (browser?.userDataDir) await rm(browser.userDataDir, { recursive: true, force: true }).catch(() => {});
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
  if (failures.length) {
    console.error(`\n${failures.length} 项未通过`);
    process.exitCode = 1;
  } else {
    console.log("\n全部通过");
  }
}

main();
