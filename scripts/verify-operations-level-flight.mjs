/**
 * 条目 71：河系 ⇄ 星系转场手感验收（ADR-129）。
 *
 * 用法：
 *   NEXT_DIST_DIR=.next-item71 npm run build
 *   NEXT_DIST_DIR=.next-item71 node scripts/verify-operations-level-flight.mjs
 *
 * 独立端口 3172 + 临时数据库 + AUTH_MODE=mock + 独立 dist，跑完清理。
 *
 * 覆盖：
 * - 进入 / 返回全程用 rAF 记录帧间隔，不允许 >100ms 的停顿；
 * - 进入终点与「无动画进入」（prefers-reduced-motion）逐项对比缩放、
 *   相机距离、恒星屏幕位置与相机相对恒星的偏移；
 * - 恒星正中心不再有白点（像素检查 + 特写截图）；
 * - 返回连续缩出，终点回到河系默认机位（与进入前的相机逐项一致）；
 * - 已记忆的星系缩放（60%）下，飞行终点仍与无动画进入一致。
 *
 * 截图：docs/screenshots/item71-*.png
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const NEXT_BIN = path.join(ROOT, "node_modules/next/dist/bin/next");
const CHROME = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].find((candidate) => candidate && existsSync(candidate));

const APP_PORT = Number(process.env.APP_PORT || 3172);
const CDP_PORT = Number(process.env.CDP_PORT || 9392);
const BASE = `http://localhost:${APP_PORT}`;
const DIST = process.env.NEXT_DIST_DIR || ".next-item71";
const SHOTS = path.resolve(ROOT, process.env.SHOT_DIR || "docs/screenshots");
const VIEWPORT = { width: 1440, height: 1000 };
const NODE_ID = "media";
const FLIGHT_MS = 780;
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
const round = (value, digits = 3) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : value);
const distanceOf = (a, b) =>
  Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0), (a?.z ?? 0) - (b?.z ?? 0));

/* ------------------------------ 夹具 ------------------------------ */

async function seedDatabase(file) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  migrate(drizzle(sqlite), { migrationsFolder: path.join(ROOT, "drizzle") });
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
  const child = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(APP_PORT)], {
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
  if (child.exitCode !== null) {
    throw new Error(`next start 退出（${child.exitCode}）\n${logs.join("").slice(-3000)}`);
  }
  return child;
}

async function stopProcess(child) {
  if (!child) return;
  spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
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

async function launchBrowser() {
  if (!CHROME) throw new Error("找不到 Chrome / Edge，可设置 CHROME_PATH");
  const userDataDir = path.join(os.tmpdir(), `pakp-item71-chrome-${Date.now()}`);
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
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );
  const version = await (async () => {
    for (let index = 0; index < 120; index += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
        if (response.ok) return response.json();
      } catch {
        // 还没起来
      }
      await sleep(250);
    }
    throw new Error("等待 Chrome CDP 超时");
  })();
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
    async waitFor(expression, timeoutMs = 20000, intervalMs = 100) {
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
    async setViewport({ width, height }) {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: width,
        screenHeight: height,
      });
    },
    async setReducedMotion(reduce) {
      await page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }],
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
  await page.send("Page.enable", {});
  await page.send("Runtime.enable", {});
  cdp.on(`${sessionId}:Runtime.consoleAPICalled`, (params) => {
    if (params.type !== "error") return;
    page.consoleErrors.push(
      params.args.map((arg) => arg.description ?? arg.value ?? "").join(" ").slice(0, 300),
    );
  });
  return page;
}

/* ------------------------------ 页面读取 ------------------------------ */

const STATE_EXPRESSION = `(() => {
  const galaxy = document.querySelector(".og-galaxy");
  const stats = window.__operationsGalaxyStats || {};
  const canvas = document.querySelector(".og-3d")?.getBoundingClientRect();
  return {
    level: galaxy?.getAttribute("data-level") ?? null,
    flight: galaxy?.getAttribute("data-flight") || null,
    busy: galaxy?.getAttribute("aria-busy") ?? null,
    zoomLabel: document.querySelector(".og-zoom-value")?.textContent?.trim() ?? null,
    mode: stats.mode ?? null,
    zoom: stats.zoom ?? null,
    systemZoom: stats.systemZoom ?? null,
    camera: stats.camera ?? null,
    systemStar: stats.systemStar ?? null,
    blackHole: stats.blackHole ?? null,
    debug: stats.debug ?? null,
    canvas: canvas
      ? { left: canvas.left, top: canvas.top, width: canvas.width, height: canvas.height }
      : null,
  };
})()`;

async function readState(page) {
  return page.evaluate(STATE_EXPRESSION);
}

async function openGalaxy(page) {
  await page.evaluate(`localStorage.setItem("pakp.operations-view", "galaxy")`).catch(() => {});
  await page.goto(`${BASE}/admin/operations`);
  if (!(await page.waitFor(`document.querySelectorAll(".og-node").length === 6`))) {
    throw new Error("河系页没有渲染出六个节点");
  }
  if (!(await page.waitFor(`window.__operationsGalaxyStats?.mode === "webgl"`, 20000))) {
    throw new Error("WebGL 场景没有启动");
  }
  await sleep(1500);
}

async function nodeRect(page, nodeId = NODE_ID) {
  return page.evaluate(`(() => {
    const node = document.querySelector('[data-node="${nodeId}"]');
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2, left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  })()`);
}

/** 真实指针先移到节点上，让悬停预热跑完；再触发点击。 */
async function hoverAndClickNode(page, nodeId = NODE_ID) {
  const rect = await nodeRect(page, nodeId);
  if (!rect) throw new Error(`找不到节点 ${nodeId}`);
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    button: "none",
  });
  await sleep(450);
  const warmed = await page.evaluate(
    `window.__operationsGalaxyStats?.debug?.systemWarmed ?? null`,
  );
  const click = await page.evaluate(`(() => {
    const node = document.querySelector('[data-node="${nodeId}"]');
    if (!node) return null;
    const started = performance.now();
    node.click();
    const ended = performance.now();
    return { at: started, clickMs: ended - started, now: ended, warmedAfter: window.__operationsGalaxyStats?.debug?.systemWarmed ?? null };
  })()`);
  return click ? { ...click, warmedBefore: warmed } : null;
}

async function clickBack(page) {
  return page.evaluate(`(() => {
    const buttons = Array.from(document.querySelectorAll(".og-tool-button"));
    const target = buttons.find((button) => (button.textContent || "").includes("返回上一层"));
    if (!target) return null;
    target.click();
    return performance.now();
  })()`);
}

async function startFrameLog(page) {
  await page.evaluate(`(() => {
    window.__item71Frames = [];
    const tick = (timestamp) => {
      window.__item71Frames.push(timestamp);
      if (window.__item71Frames.length < 1500) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  })()`);
}

async function readFrameLog(page) {
  return page.evaluate(`window.__item71Frames?.slice() ?? []`);
}

function frameStats(frames, from, to) {
  const within = frames.filter((timestamp) => timestamp >= from - 20 && timestamp <= to);
  if (within.length < 2) return { frames: within.length, maxGap: null, gaps: [] };
  const anchors = [from, ...within];
  const gaps = [];
  let maxGap = -1;
  let maxGapAt = null;
  for (let index = 1; index < anchors.length; index += 1) {
    const gap = anchors[index] - anchors[index - 1];
    if (gap > 0 && gap < 2000) {
      gaps.push(gap);
      if (gap > maxGap) {
        maxGap = gap;
        maxGapAt = round(anchors[index] - from, 1);
      }
    }
  }
  gaps.sort((a, b) => a - b);
  return {
    frames: within.length,
    maxGap: maxGap >= 0 ? maxGap : null,
    maxGapAt,
    over40: gaps.filter((gap) => gap > 40).map((gap) => round(gap, 1)),
    p95Gap: gaps.length ? gaps[Math.max(0, Math.ceil(gaps.length * 0.95) - 1)] : null,
    gaps,
  };
}

/* ------------------------------ 像素检查 ------------------------------ */

async function readPixels(file) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/**
 * 恒星中心白点：只在「屏幕上的恒星圆心」附近 7px 内找近白像素。
 * 星面贴图上的白色颗粒是散开的；残留下的节点光晕会聚成一个实心白点。
 */
async function whiteDotMetrics(file, star, canvas) {
  if (!star || !canvas) return null;
  const { data, width, height, channels } = await readPixels(file);
  const cx = Math.round(canvas.left + star.x);
  const cy = Math.round(canvas.top + star.y);
  const isWhite = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const offset = (y * width + x) * channels;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    return r >= 225 && g >= 215 && b >= 210 && Math.max(r, g, b) - Math.min(r, g, b) < 26;
  };
  let centerWhite = 0;
  let controlWhite = 0;
  for (let y = -7; y <= 7; y += 1) {
    for (let x = -7; x <= 7; x += 1) {
      if (x * x + y * y > 49) continue;
      if (isWhite(cx + x, cy + y)) centerWhite += 1;
      // 对照区：同一颗星面、偏离圆心 26px（只有当圆心在、白点才该被算到）。
      if (isWhite(cx + 26 + x, cy + y)) controlWhite += 1;
    }
  }
  const size = Math.max(48, Math.round((star.radius || 40) * 3));
  const left = Math.max(0, cx - Math.round(size / 2));
  const top = Math.max(0, cy - Math.round(size / 2));
  const widthCrop = Math.min(size, width - left);
  const heightCrop = Math.min(size, height - top);
  const cropFile = file.replace(/\.png$/, "-center.png");
  await sharp(file)
    .extract({ left, top, width: widthCrop, height: heightCrop })
    .png()
    .toFile(cropFile);
  return { centerWhite, controlWhite, cx, cy, cropFile };
}

/* ------------------------------ 录屏取帧 ------------------------------ */

/** 用 CDP screencast 贴身录一段，按时间挑帧，避免截图本身拖慢转场。 */
async function recordScreencast(page, cdp, action, durationMs) {
  const frames = [];
  cdp.on(`${page.sessionId}:Page.screencastFrame`, (params) => {
    frames.push({ t: params.metadata.timestamp, data: params.data });
    cdp.send("Page.screencastFrameAck", { sessionId: params.sessionId }, page.sessionId).catch(() => {});
  });
  await page.send("Page.startScreencast", {
    format: "png",
    maxWidth: VIEWPORT.width,
    maxHeight: VIEWPORT.height,
    everyNthFrame: 1,
  });
  const started = Date.now();
  await action();
  await sleep(Math.max(0, durationMs - (Date.now() - started)));
  await page.send("Page.stopScreencast").catch(() => {});
  // metadata.timestamp 是秒（since epoch）；统一换成相对开录的毫秒。
  return frames.map((frame) => ({ ...frame, elapsed: frame.t * 1000 - started }));
}

function nearestFrame(frames, elapsed) {
  return frames.reduce(
    (best, frame) => (
      Math.abs(frame.elapsed - elapsed) < Math.abs((best?.elapsed ?? Infinity) - elapsed)
        ? frame
        : best
    ),
    null,
  );
}

async function saveFrame(frame, name) {
  if (!frame) throw new Error(`没有录到 ${name} 对应的帧`);
  await mkdir(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${name}.png`);
  await writeFile(file, Buffer.from(frame.data, "base64"));
  console.log(`[frame] ${file} @ ${Math.round(frame.elapsed)}ms`);
  return file;
}

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const temp = await mkdtemp(path.join(os.tmpdir(), "pakp-item71-"));
  const dbFile = path.join(temp, "verify.db");
  await seedDatabase(dbFile);
  const logs = [];
  let app;
  let browser;
  let page;
  try {
    app = await startApp(dbFile, logs);
    browser = await launchBrowser();
    page = await openPage(browser.cdp);
    await page.setViewport(VIEWPORT);

    /* ---------- 1. 河系首帧 ---------- */
    await openGalaxy(page);
    const riverInitial = await readState(page);
    note("river-initial", {
      level: riverInitial.level,
      zoom: riverInitial.zoomLabel,
      camera: riverInitial.camera,
      blackHole: riverInitial.blackHole,
    });
    await page.shot("item71-river-initial");

    /* ---------- 2. 进入：帧间隔（不截图，避免干扰计时） ---------- */
    await startFrameLog(page);
    const enterClick = await hoverAndClickNode(page);
    const enterAt = enterClick.now;
    note("entry-click", {
      warmedBefore: enterClick.warmedBefore,
      warmedAfter: enterClick.warmedAfter,
      clickHandlerMs: round(enterClick.clickMs, 2),
    });
    if (!enterClick.warmedBefore) fail("悬停预热没有在点击前完成；点击会同步建场景");
    await sleep(1400);
    const enterFrames = await readFrameLog(page);
    const enterTiming = frameStats(enterFrames, enterAt, enterAt + FLIGHT_MS + 360);
    note("entry-frames", {
      frames: enterTiming.frames,
      maxGapMs: round(enterTiming.maxGap, 1),
      maxGapAtMs: enterTiming.maxGapAt,
      p95GapMs: round(enterTiming.p95Gap, 1),
      gapsOver40ms: enterTiming.over40,
    });
    if (!(enterTiming.frames >= 15)) fail(`进入期间只记录到 ${enterTiming.frames} 帧，不足以判断连续性`);
    if (!(enterTiming.maxGap <= 100)) fail(`进入有 ${round(enterTiming.maxGap, 1)}ms 的帧间隔，超过 100ms`);

    const entryEnd = await readState(page);
    note("entry-end", {
      level: entryEnd.level,
      zoom: entryEnd.zoomLabel,
      systemZoom: entryEnd.systemZoom,
      camera: entryEnd.camera,
      systemStar: entryEnd.systemStar,
      debug: entryEnd.debug,
    });
    if (entryEnd.level !== "system") fail(`进入后没有停在星系层：${entryEnd.level}`);
    if (entryEnd.flight) fail(`进入结束后 data-flight 仍为 ${entryEnd.flight}`);
    if (entryEnd.zoomLabel !== `${Math.round((entryEnd.systemZoom ?? 1) * 100)}%`) {
      fail(`缩放读数与场景不一致：${entryEnd.zoomLabel} vs systemZoom=${entryEnd.systemZoom}`);
    }
    const entryStar = entryEnd.systemStar;
    if (!entryStar) fail("进入后拿不到恒星投影");
    if (entryStar && entryEnd.canvas) {
      const offsetX = Math.abs(entryStar.x - entryEnd.canvas.width / 2);
      const offsetY = Math.abs(entryStar.y - entryEnd.canvas.height / 2);
      note("entry-star-offset", { x: round(offsetX, 1), y: round(offsetY, 1) });
      if (offsetX > entryEnd.canvas.width * 0.05) fail(`恒星横向偏离画布中心 ${round(offsetX, 1)}px`);
      if (offsetY > entryEnd.canvas.height * 0.06) fail(`恒星纵向偏离画布中心 ${round(offsetY, 1)}px`);
    }
    const entryShot = await page.shot("item71-entry-end");
    const entryDot = await whiteDotMetrics(entryShot, entryStar, entryEnd.canvas);
    note("entry-star-center-white", entryDot && {
      centerWhite: entryDot.centerWhite,
      controlWhite: entryDot.controlWhite,
      crop: path.basename(entryDot.cropFile),
    });
    if (!entryDot) fail("进入后无法做白点像素检查");
    else if (entryDot.centerWhite > 8) fail(`恒星中心仍有白点：${entryDot.centerWhite} 个近白像素`);

    /* ---------- 2b. 地月视图：恒星中心也不能有白点 ---------- */
    const planetClicked = await page.evaluate(`(() => {
      const planet = document.querySelector('.og-body[data-body="planet"]');
      if (!planet) return false;
      planet.click();
      return true;
    })()`);
    if (!planetClicked) fail("星系里找不到行星按钮，无法进地月视图");
    await sleep(800);
    const moonEnd = await readState(page);
    note("moon-end", {
      level: moonEnd.level,
      camera: moonEnd.camera,
      systemStar: moonEnd.systemStar,
    });
    if (moonEnd.level !== "moon") fail(`没有进入地月视图：${moonEnd.level}`);
    const moonShot = await page.shot("item71-moon-end");
    if (moonEnd.systemStar && moonEnd.canvas) {
      const starOnScreen = moonEnd.systemStar.x >= 0
        && moonEnd.systemStar.x <= moonEnd.canvas.width
        && moonEnd.systemStar.y >= 0
        && moonEnd.systemStar.y <= moonEnd.canvas.height;
      note("moon-star-on-screen", starOnScreen);
      if (starOnScreen) {
        const moonDot = await whiteDotMetrics(moonShot, moonEnd.systemStar, moonEnd.canvas);
        note("moon-star-center-white", moonDot && {
          centerWhite: moonDot.centerWhite,
          controlWhite: moonDot.controlWhite,
          crop: path.basename(moonDot.cropFile),
        });
        if (moonDot && moonDot.centerWhite > 8) {
          fail(`地月视图的恒星中心仍有白点：${moonDot.centerWhite} 个近白像素`);
        }
      }
    } else {
      fail("地月视图里读不到恒星投影");
    }
    // 回到星系层，再跑「星系 → 河系」的返回检查。
    if ((await clickBack(page)) === null) fail("地月视图找不到「返回上一层」按钮");
    await sleep(500);
    if ((await readState(page)).level !== "system") fail("从地月返回后没有回到星系层");

    /* ---------- 3. 返回：帧间隔 + 终点 ---------- */
    // 真实用户是点右上角的「返回上一层」，指针不该还停在河系节点上；
    // 先移开，避免终点截图被 CSS :hover 点亮而误判成残留 tooltip。
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: VIEWPORT.width - 140,
      y: 80,
      button: "none",
    });
    await sleep(80);
    await startFrameLog(page);
    const backAt = await clickBack(page);
    if (backAt === null) fail("找不到「返回上一层」按钮");
    await sleep(1300);
    const backFrames = await readFrameLog(page);
    const backTiming = frameStats(backFrames, backAt, backAt + FLIGHT_MS + 320);
    note("return-frames", {
      frames: backTiming.frames,
      maxGapMs: round(backTiming.maxGap, 1),
      maxGapAtMs: backTiming.maxGapAt,
      p95GapMs: round(backTiming.p95Gap, 1),
      gapsOver40ms: backTiming.over40,
    });
    if (!(backTiming.frames >= 15)) fail(`返回期间只记录到 ${backTiming.frames} 帧，不足以判断连续性`);
    if (!(backTiming.maxGap <= 100)) fail(`返回有 ${round(backTiming.maxGap, 1)}ms 的帧间隔，超过 100ms`);

    const backEnd = await readState(page);
    note("return-end", {
      level: backEnd.level,
      zoom: backEnd.zoomLabel,
      camera: backEnd.camera,
      blackHole: backEnd.blackHole,
      debug: backEnd.debug,
      systemStar: backEnd.systemStar,
    });
    if (backEnd.level !== "river") fail(`返回后没有回到河系：${backEnd.level}`);
    if (backEnd.debug?.systemActive) fail("返回后星系层仍然可见（叠影）");
    if (backEnd.systemStar) fail("返回后仍能读到恒星投影");
    if (backEnd.zoomLabel !== riverInitial.zoomLabel) {
      fail(`返回后缩放不是河系默认：${backEnd.zoomLabel} vs ${riverInitial.zoomLabel}`);
    }
    const returnCameraDelta = distanceOf(backEnd.camera, riverInitial.camera);
    note("return-camera-delta", round(returnCameraDelta, 3));
    if (!(returnCameraDelta <= 2)) fail(`返回终点相机与河系默认机位差 ${round(returnCameraDelta, 3)}`);
    const returnHoleDelta = Math.hypot(
      (backEnd.blackHole?.x ?? 0) - (riverInitial.blackHole?.x ?? 0),
      (backEnd.blackHole?.y ?? 0) - (riverInitial.blackHole?.y ?? 0),
    );
    note("return-blackhole-delta", round(returnHoleDelta, 2));
    if (!(returnHoleDelta <= 2)) fail(`返回终点黑洞屏幕位置偏移 ${round(returnHoleDelta, 2)}px`);
    await page.shot("item71-return-end");
    note("return-hover-debug", await page.evaluate(`(() => {
      const hovers = Array.from(document.querySelectorAll(".og-node.is-hover")).map((node) => node.getAttribute("data-node"));
      const bodies = document.querySelectorAll(".og-body.is-hover").length;
      return { hovers, bodies };
    })()`));

    /* ---------- 4. 无动画进入（prefers-reduced-motion）作为落点基准 ---------- */
    await page.setReducedMotion(true);
    await openGalaxy(page);
    const directClick = await hoverAndClickNode(page);
    note("reduced-click", {
      warmedBefore: directClick.warmedBefore,
      clickHandlerMs: round(directClick.clickMs, 2),
    });
    await sleep(700);
    const directEnd = await readState(page);
    note("reduced-entry-end", {
      level: directEnd.level,
      flight: directEnd.flight,
      zoom: directEnd.zoomLabel,
      systemZoom: directEnd.systemZoom,
      camera: directEnd.camera,
      systemStar: directEnd.systemStar,
    });
    if (directEnd.level !== "system") fail(`减少动态效果下没有直接进入星系：${directEnd.level}`);
    if (directEnd.flight) fail("减少动态效果下仍在播转场");
    const directShot = await page.shot("item71-entry-direct-reduced");
    const directDot = await whiteDotMetrics(directShot, directEnd.systemStar, directEnd.canvas);
    note("reduced-star-center-white", directDot && {
      centerWhite: directDot.centerWhite,
      controlWhite: directDot.controlWhite,
      crop: path.basename(directDot.cropFile),
    });
    if (directDot && directDot.centerWhite > 8) {
      fail(`无动画进入的恒星中心也有白点：${directDot.centerWhite} 个近白像素`);
    }
    await page.setReducedMotion(false);

    /* ---------- 5. 落点一致性：飞行终点 vs 无动画进入 ---------- */
    if (entryEnd.systemStar && directEnd.systemStar && entryEnd.canvas && directEnd.canvas) {
      const zoomSame = entryEnd.zoomLabel === directEnd.zoomLabel;
      const scaleDelta = Math.abs(entryEnd.systemZoom - directEnd.systemZoom);
      const radiusDelta = Math.abs(entryEnd.systemStar.radius - directEnd.systemStar.radius)
        / Math.max(1, directEnd.systemStar.radius);
      const screenDelta = Math.hypot(
        entryEnd.systemStar.x - directEnd.systemStar.x,
        entryEnd.systemStar.y - directEnd.systemStar.y,
      );
      const entryOffset = {
        x: entryEnd.camera.x - entryEnd.systemStar.worldX,
        y: entryEnd.camera.y - entryEnd.systemStar.worldY,
        z: entryEnd.camera.z - entryEnd.systemStar.worldZ,
      };
      const directOffset = {
        x: directEnd.camera.x - directEnd.systemStar.worldX,
        y: directEnd.camera.y - directEnd.systemStar.worldY,
        z: directEnd.camera.z - directEnd.systemStar.worldZ,
      };
      const poseDelta = distanceOf(entryOffset, directOffset);
      note("landing-match", {
        zoomSame,
        zoomLabel: entryEnd.zoomLabel,
        scaleDelta: round(scaleDelta, 4),
        starRadiusDelta: round(radiusDelta, 5),
        starScreenDeltaPx: round(screenDelta, 2),
        cameraOffsetFromStarDelta: round(poseDelta, 4),
      });
      if (!zoomSame) fail(`飞行终点缩放 ${entryEnd.zoomLabel} 与无动画进入 ${directEnd.zoomLabel} 不一致`);
      if (scaleDelta > 0.001) fail(`飞行终点 systemZoom 与无动画进入差 ${round(scaleDelta, 4)}`);
      if (radiusDelta > 0.02) fail(`恒星屏幕半径差 ${round(radiusDelta * 100, 2)}%`);
      // 银河仍在自转：阻尼跟随后会留下一个与角速度成比例的极小滞后。
      // 这里放 2% 画布宽度；暂停自转后的精确对比在 5b 里做。
      if (screenDelta > entryEnd.canvas.width * 0.02) {
        fail(`恒星屏幕位置差 ${round(screenDelta, 2)}px（超过画布宽度 2%）`);
      }
      if (poseDelta > 0.12) fail(`相机相对恒星的偏移差 ${round(poseDelta, 3)}`);
    } else {
      fail("缺少落点对比所需的相机 / 恒星数据");
    }

    /* ---------- 5b. 暂停自转后的落点精确对比 ---------- */
    async function pauseRiverRotation(targetPage) {
      const result = await targetPage.evaluate(`(() => {
        const button = document.querySelector(".og-river-controls .og-control-button");
        if (!button) return "missing";
        if ((button.textContent || "").includes("自转 开")) {
          button.click();
          return "paused";
        }
        return "already";
      })()`);
      await sleep(500);
      return result;
    }
    await openGalaxy(page);
    const pausedToggle = await pauseRiverRotation(page);
    await hoverAndClickNode(page);
    await sleep(1500);
    const pausedFlight = await readState(page);
    await page.setReducedMotion(true);
    await openGalaxy(page);
    await pauseRiverRotation(page);
    await hoverAndClickNode(page);
    await sleep(800);
    const pausedDirect = await readState(page);
    await page.setReducedMotion(false);
    note("paused-rotation", pausedToggle);
    if (pausedFlight.level !== "system" || pausedDirect.level !== "system") {
      fail("暂停自转的落点对比没有进入星系层");
    }
    if (pausedFlight.systemStar && pausedDirect.systemStar) {
      const screenDelta = Math.hypot(
        pausedFlight.systemStar.x - pausedDirect.systemStar.x,
        pausedFlight.systemStar.y - pausedDirect.systemStar.y,
      );
      const offsetDelta = distanceOf(
        {
          x: pausedFlight.camera.x - pausedFlight.systemStar.worldX,
          y: pausedFlight.camera.y - pausedFlight.systemStar.worldY,
          z: pausedFlight.camera.z - pausedFlight.systemStar.worldZ,
        },
        {
          x: pausedDirect.camera.x - pausedDirect.systemStar.worldX,
          y: pausedDirect.camera.y - pausedDirect.systemStar.worldY,
          z: pausedDirect.camera.z - pausedDirect.systemStar.worldZ,
        },
      );
      note("paused-landing-match", {
        zoomSame: pausedFlight.zoomLabel === pausedDirect.zoomLabel,
        starScreenDeltaPx: round(screenDelta, 2),
        cameraOffsetDelta: round(offsetDelta, 5),
      });
      if (pausedFlight.zoomLabel !== pausedDirect.zoomLabel) fail("暂停自转：飞行与无动画缩放不一致");
      if (screenDelta > 1.5) fail(`暂停自转：恒星屏幕位置差 ${round(screenDelta, 2)}px`);
      if (offsetDelta > 0.02) fail(`暂停自转：相机相对恒星偏移差 ${round(offsetDelta, 4)}`);
    } else {
      fail("暂停自转的落点对比缺少恒星数据");
    }

    /* ---------- 6. 视觉帧：进入中 3 张、返回中 2 张（CDP 录屏取帧） ---------- */
    await openGalaxy(page);
    const nodeCenter = await nodeRect(page);
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: Math.round(nodeCenter.x),
      y: Math.round(nodeCenter.y),
      button: "none",
    });
    await sleep(500);
    const cast = await recordScreencast(page, browser.cdp, async () => {
      await page.evaluate(`(() => {
        document.querySelector('[data-node="${NODE_ID}"]')?.click();
        return true;
      })()`);
      await sleep(1080);
      await clickBack(page);
      await sleep(1300);
    }, 2600);
    note("screencast-frames", cast.length);
    await saveFrame(nearestFrame(cast, 200), "item71-entry-mid-1");
    await saveFrame(nearestFrame(cast, 420), "item71-entry-mid-2");
    await saveFrame(nearestFrame(cast, 650), "item71-entry-mid-3");
    await saveFrame(nearestFrame(cast, 1080), "item71-entry-end");
    await saveFrame(nearestFrame(cast, 1330), "item71-return-mid-1");
    await saveFrame(nearestFrame(cast, 1580), "item71-return-mid-2");
    await saveFrame(nearestFrame(cast, 2380), "item71-return-end");
    await sleep(500);

    /* ---------- 7. 已记忆 60% 星系缩放：飞行终点仍等于无动画进入 ---------- */
    await page.evaluate(`localStorage.setItem("pakp.operations-system-view", JSON.stringify({ zoom: 0.6, rotation: true }))`);
    await openGalaxy(page);
    await hoverAndClickNode(page);
    await sleep(1400);
    const storedEnd = await readState(page);
    note("stored-60-entry-end", {
      level: storedEnd.level,
      zoom: storedEnd.zoomLabel,
      systemZoom: storedEnd.systemZoom,
      systemStar: storedEnd.systemStar,
      camera: storedEnd.camera,
    });
    if (storedEnd.zoomLabel !== "60%") fail(`记忆 60% 缩放时飞行终点不是 60%：${storedEnd.zoomLabel}`);
    if (storedEnd.systemStar && storedEnd.canvas) {
      const offsetX = Math.abs(storedEnd.systemStar.x - storedEnd.canvas.width / 2);
      const offsetY = Math.abs(storedEnd.systemStar.y - storedEnd.canvas.height / 2);
      note("stored-60-star-offset", { x: round(offsetX, 1), y: round(offsetY, 1) });
      if (offsetX > storedEnd.canvas.width * 0.05) fail("记忆 60% 时恒星横向偏离中心");
      if (offsetY > storedEnd.canvas.height * 0.06) fail("记忆 60% 时恒星纵向偏离中心");
    }
    await page.shot("item71-entry-stored-60");
    await page.setReducedMotion(true);
    await openGalaxy(page);
    await hoverAndClickNode(page);
    await sleep(700);
    const storedDirect = await readState(page);
    note("stored-60-direct-end", {
      level: storedDirect.level,
      zoom: storedDirect.zoomLabel,
      camera: storedDirect.camera,
      systemStar: storedDirect.systemStar,
    });
    await page.setReducedMotion(false);
    if (storedEnd.systemStar && storedDirect.systemStar) {
      const entryOffset = {
        x: storedEnd.camera.x - storedEnd.systemStar.worldX,
        y: storedEnd.camera.y - storedEnd.systemStar.worldY,
        z: storedEnd.camera.z - storedEnd.systemStar.worldZ,
      };
      const directOffset = {
        x: storedDirect.camera.x - storedDirect.systemStar.worldX,
        y: storedDirect.camera.y - storedDirect.systemStar.worldY,
        z: storedDirect.camera.z - storedDirect.systemStar.worldZ,
      };
      const delta = distanceOf(entryOffset, directOffset);
      note("stored-60-landing-match", {
        zoomSame: storedEnd.zoomLabel === storedDirect.zoomLabel,
        poseDelta: round(delta, 4),
        starScreenDeltaPx: round(Math.hypot(
          storedEnd.systemStar.x - storedDirect.systemStar.x,
          storedEnd.systemStar.y - storedDirect.systemStar.y,
        ), 2),
      });
      if (storedEnd.zoomLabel !== storedDirect.zoomLabel) fail("记忆 60% 时飞行与无动画缩放不一致");
      if (delta > 0.5) fail(`记忆 60% 时飞行落点与无动画进入差 ${round(delta, 3)}`);
    } else {
      fail("记忆 60% 场景缺少相机 / 恒星数据");
    }

    if (page.consoleErrors.length) {
      note("console-errors", page.consoleErrors.slice(0, 5));
      fail(`页面有 ${page.consoleErrors.length} 条 console error`);
    }

    console.log("[facts]", JSON.stringify(facts, null, 2));
    if (problems.length) {
      console.error(`[result] FAIL（${problems.length} 项）`);
      for (const problem of problems) console.error(` - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log("[result] PASS：帧连续、落点一致、星系 / 地月恒星中心无白点、返回回到河系默认机位");
    }
  } catch (error) {
    console.error("[error]", error);
    console.error(logs.join("").slice(-3000));
    process.exitCode = 1;
  } finally {
    try {
      await page?.close();
    } catch {
      // 浏览器可能已经退出
    }
    await stopProcess(browser?.child);
    await stopProcess(app);
    if (browser?.userDataDir) await rm(browser.userDataDir, { recursive: true, force: true }).catch(() => {});
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

main();
