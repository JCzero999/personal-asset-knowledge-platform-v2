/**
 * 运营河系 · 全节点卫星抽屉验收（ADR-120）。
 *
 * 独立端口 + VACUUM INTO 真实数据库副本 + AUTH_MODE=mock，不碰主库。
 * 覆盖：6 个节点共 38 颗卫星逐个打开抽屉并截图；待审核完整列表与滚动；
 * 审核记录、关键词云、刷新快照、关键词设置、自己补一条、每日收集有真实内容；
 * 至少一次真实操作（通过 / 拒绝需求、加关键词）并验证数据库与审计留痕；
 * 抽屉宽度、吸顶头部、ESC、移动端整屏、大字号横向溢出、console 错误。
 *
 * 用法：node scripts/verify-operation-panels.mjs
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

const APP_PORT = Number(process.env.APP_PORT || 3147);
const CDP_PORT = Number(process.env.CDP_PORT || 9367);
const BASE = `http://localhost:${APP_PORT}`;
const SHOTS = path.resolve(ROOT, process.env.SHOT_DIR || "docs/screenshots");
const SOURCE_DB =
  process.env.SOURCE_DB ||
  "D:/projects/Personal Asset & Knowledge PlatformV2/data/app.db";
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

/**
 * 六节点 → 行星 → 卫星。卫星内第一个元素是面板 id，第二个是可见标签。
 * 自媒体运营沿用 ADR-115 的 12 颗；其余五个节点来自 ADR-120 注册表。
 */
const NODES = [
  {
    label: "需求主题",
    planets: [
      {
        label: "选题雷达",
        satellites: [
          ["radar-candidates", "待审候选"],
          ["radar-keywords", "关键词设置"],
        ],
      },
      {
        label: "需求队列",
        satellites: [
          ["demand-pending", "待审核"],
          ["demand-history", "审核记录"],
        ],
      },
      {
        label: "关键词云",
        satellites: [
          ["keyword-cloud", "领域词云"],
          ["keyword-refresh", "刷新快照"],
        ],
      },
      {
        label: "收集状态",
        satellites: [
          ["demand-collect", "每日收集"],
          ["demand-manual", "自己补一条"],
        ],
      },
    ],
  },
  {
    label: "AI 热点",
    planets: [
      { label: "精选", satellites: [["ai-news-featured", "今日精选"]] },
      { label: "热榜", satellites: [["ai-news-hot", "分类热榜"]] },
      {
        label: "候选",
        satellites: [
          ["ai-news-candidates", "候选转需求"],
          ["ai-news-refresh", "立即刷新"],
        ],
      },
    ],
  },
  {
    label: "内容抓取",
    planets: [
      {
        label: "素材列表",
        satellites: [
          ["capture-items", "待处理素材"],
          ["capture-wechat", "粘贴公众号链接"],
        ],
      },
      { label: "最近运行", satellites: [["capture-runs", "抓取记录"]] },
    ],
  },
  {
    label: "生成知识包",
    planets: [
      { label: "已通过需求", satellites: [["packs-approved", "可生成题目"]] },
      { label: "生成记录", satellites: [["packs-list", "生成列表"]] },
      { label: "外库草稿", satellites: [["packs-external", "外库资产"]] },
    ],
  },
  {
    label: "交付与经营",
    planets: [
      {
        label: "本月概览",
        satellites: [
          ["delivery-overview", "收支概览"],
          ["delivery-daily", "每日收支"],
        ],
      },
      { label: "订单归因", satellites: [["delivery-orders", "订单列表"]] },
      { label: "商品 ↔ 资产", satellites: [["delivery-listing-assets", "关联关系"]] },
      { label: "经营开支", satellites: [["delivery-operating-costs", "开支记录"]] },
      {
        label: "花费",
        satellites: [
          ["cost-balance", "余额"],
          ["cost-today", "今日消耗"],
          ["cost-seven-day", "近 7 天"],
        ],
      },
    ],
  },
  {
    label: "自媒体运营",
    planets: [
      {
        label: "生产",
        satellites: [
          ["media-structures", "结构模板"],
          ["media-video", "视频工位"],
          ["media-episodes", "内容与发布"],
          ["media-leads", "线索与需求"],
        ],
      },
      {
        label: "发布",
        satellites: [
          ["media-asset-publish", "选资产发布"],
          ["media-login-status", "登录状态"],
          ["media-health", "运行状态"],
          ["media-rules", "运营规则"],
          ["media-platforms", "平台"],
        ],
      },
      {
        label: "数据",
        satellites: [
          ["media-overview", "今日概览"],
          ["media-data", "作品数据"],
          ["media-feedback", "数据反馈"],
        ],
      },
    ],
  },
];

const ALL_PANELS = NODES.flatMap((node) =>
  node.planets.flatMap((planet) =>
    planet.satellites.map(([panelId, label]) => ({
      node: node.label,
      planet: planet.label,
      panelId,
      label,
    })),
  ),
);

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
      NEXT_DIST_DIR: process.env.NEXT_DIST_DIR || ".next-item62",
      PORT: String(APP_PORT),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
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
  const userDataDir = path.join(os.tmpdir(), `pakp-op62-chrome-${Date.now()}`);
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

async function openPanel(page, panelId) {
  const opened = await page.waitFor(
    `document.querySelector('.og-panel-section[data-panel="${panelId}"]') !== null`,
    30000,
  );
  if (!opened) {
    const state = await page.evaluate(
      `document.querySelector(".og-drawer")?.textContent ?? "（没有抽屉）"`,
    );
    throw new Error(`面板 ${panelId} 没有加载：${state.slice(0, 200)}`);
  }
  await page.waitFor(`document.querySelector(".og-panel-refreshing") === null`, 20000).catch(() => {});
  return true;
}

async function closeDrawer(page) {
  const exists = await page.evaluate(`document.querySelector(".og-drawer") !== null`);
  if (!exists) return;
  await page.evaluate(`document.querySelector(".og-drawer-close")?.click()`);
  await page.waitFor(`document.querySelector(".og-drawer") === null`, 5000).catch(() => {});
}

async function backToPlanets(page) {
  await clickByText(page, ".og-tool-button", "返回上一层");
  await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length > 0`, 10000);
}

async function backToRiver(page) {
  await clickByText(page, ".og-tool-button", "返回上一层");
  await page.waitFor(`document.querySelectorAll(".og-node").length === 6`, 10000);
}

function openDb(dbFile) {
  return new Database(dbFile, { readonly: true });
}

function demandCounts(dbFile) {
  const db = openDb(dbFile);
  try {
    const rows = db
      .prepare("select status, count(*) c from demand_topics group by status")
      .all();
    const counts = { pending: 0, approved: 0, rejected: 0 };
    for (const row of rows) counts[row.status] = row.c;
    return counts;
  } finally {
    db.close();
  }
}

function radarKeywords(dbFile) {
  const db = openDb(dbFile);
  try {
    const row = db.prepare("select keywords from radar_settings").get();
    if (!row) return [];
    try {
      return JSON.parse(row.keywords);
    } catch {
      return [];
    }
  } finally {
    db.close();
  }
}

async function prepareDatabase(tempRoot) {
  if (!existsSync(SOURCE_DB)) {
    throw new Error(`找不到源数据库：${SOURCE_DB}`);
  }
  const dbFile = path.join(tempRoot, "app.db");
  const source = new Database(SOURCE_DB, { readonly: true });
  try {
    source.prepare("VACUUM INTO ?").run(dbFile);
  } finally {
    source.close();
  }

  // mock 身份固定是 mock-local-user；把真实库记录临时迁到它名下，
  // 只改副本，源库仍只读。users 里已有这个身份，不新增账号。
  const copy = new Database(dbFile);
  const tables = copy
    .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'")
    .all()
    .map((row) => row.name);
  let migrated = 0;
  for (const table of tables) {
    const columns = copy.prepare(`pragma table_info(${table})`).all();
    if (!columns.some((column) => column.name === "owner_sub")) continue;
    const result = copy
      .prepare(`update ${table} set owner_sub = ? where owner_sub is not null and owner_sub <> ?`)
      .run("mock-local-user", "mock-local-user");
    migrated += result.changes;
  }
  copy.close();
  note("db-copy", { dbFile, migratedRows: migrated });
  return dbFile;
}

/** 打开一颗卫星并做通用检查，返回抽屉宽度等信息。 */
async function checkSatellite(page, satellite) {
  const { panelId, label } = satellite;
  await clickByText(page, '.og-body[data-body="satellite"]', label);
  await openPanel(page, panelId);

  const rect = await rectOf(page, ".og-drawer");
  const info = await page.evaluate(`(() => {
    const drawer = document.querySelector(".og-drawer");
    const body = document.querySelector(".og-drawer-body");
    const section = document.querySelector('.og-panel-section[data-panel="${panelId}"]');
    const txt = (section?.textContent || "").trim();
    return {
      width: drawer ? Math.round(drawer.getBoundingClientRect().width) : 0,
      bodyHeight: body ? Math.round(body.getBoundingClientRect().height) : 0,
      bodyScrollHeight: body ? Math.round(body.scrollHeight) : 0,
      sectionHeight: section ? Math.round(section.getBoundingClientRect().height) : 0,
      controls: section?.querySelectorAll("button, a, input, select, textarea").length || 0,
      rows: section?.querySelectorAll("tbody tr").length || 0,
      textLength: txt.length,
      failed: txt.includes("面板读取失败"),
      horizontalOverflow: body ? body.scrollWidth > body.clientWidth + 2 : true,
      headPosition: drawer
        ? getComputedStyle(drawer.querySelector(".og-drawer-head")).position
        : null,
    };
  })()`);
  note(`${panelId}-drawer`, { width: rect?.width ?? 0, ...info });

  if (!rect || rect.width < 560) fail(`${panelId} 抽屉宽度小于 560：${rect?.width}`);
  if (info.headPosition !== "sticky" && info.headPosition !== "fixed") {
    fail(`${panelId} 抽屉头部不是吸顶：${info.headPosition}`);
  }
  if (info.failed) fail(`${panelId} 面板读取失败`);
  if (info.textLength < 30) fail(`${panelId} 面板内容过少（${info.textLength} 字）`);
  if (info.controls === 0) fail(`${panelId} 面板没有可操作控件`);
  if (info.horizontalOverflow) fail(`${panelId} 抽屉内容横向溢出`);

  await page.shot(`operations-item62-${panelId}-1440`);
  return info;
}

async function main() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pakp-op62-"));
  const dbFile = await prepareDatabase(tempRoot);
  const countsBefore = demandCounts(dbFile);
  note("demand-counts-before", countsBefore);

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

    /* ---------- 38 颗卫星逐个打开、截图、检查 ---------- */
    for (const node of NODES) {
      await clickByText(page, ".og-node", node.label);
      if (!(await page.waitFor(
        `document.querySelectorAll('.og-body[data-body="planet"]').length === ${node.planets.length}`,
      ))) {
        throw new Error(`${node.label} 没有渲染 ${node.planets.length} 个行星`);
      }
      note(`${node.label}-planets`, node.planets.length);

      for (const planet of node.planets) {
        await clickByText(page, '.og-body[data-body="planet"]', planet.label);
        if (!(await page.waitFor(
          `document.querySelectorAll('.og-body[data-body="satellite"]').length === ${planet.satellites.length}`,
        ))) {
          throw new Error(`${node.label}/${planet.label} 没有渲染 ${planet.satellites.length} 颗卫星`);
        }

        for (const [panelId, label] of planet.satellites) {
          await checkSatellite(page, { panelId, label });

          // 第一颗用 ESC 验证键盘路径与焦点回到卫星。
          if (panelId === "radar-candidates") {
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

        await backToPlanets(page);
      }

      await backToRiver(page);
    }

    /* ---------- 待审核：完整 8 条、可滚动、无大片空白 ---------- */
    await clickByText(page, ".og-node", "需求主题");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 4`);
    await clickByText(page, '.og-body[data-body="planet"]', "需求队列");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 2`);
    await clickByText(page, '.og-body[data-body="satellite"]', "待审核");
    await openPanel(page, "demand-pending");

    const pendingView = await page.evaluate(`(() => {
      const body = document.querySelector(".og-drawer-body");
      const rows = Array.from(document.querySelectorAll(".og-drawer-body tbody tr"));
      return {
        rows: rows.length,
        visibleRows: rows.filter((row) => row.getClientRects().length > 0).length,
        bodyClientHeight: body?.clientHeight ?? 0,
        bodyScrollHeight: body?.scrollHeight ?? 0,
        bottomGap: (() => {
          const last = rows[rows.length - 1];
          if (!last || !body) return null;
          const bodyRect = body.getBoundingClientRect();
          const lastRect = last.getBoundingClientRect();
          return Math.round(bodyRect.bottom - lastRect.bottom);
        })(),
      };
    })()`);
    note("pending-view", pendingView);
    note("pending-expected", countsBefore.pending);
    if (pendingView.rows !== countsBefore.pending) {
      fail(`待审核只显示 ${pendingView.rows} 条，数据库有 ${countsBefore.pending} 条`);
    }
    if (pendingView.visibleRows !== countsBefore.pending) {
      fail(`待审核有 ${countsBefore.pending - pendingView.visibleRows} 条不可见`);
    }
    if (pendingView.bodyScrollHeight <= pendingView.bodyClientHeight) {
      fail("待审核列表没有形成自然滚动，可能只露出几行");
    }
    await page.shot("operations-item62-demand-pending-before-1440");

    /* ---------- 真实操作 1：通过第一条待审核 ---------- */
    const approvedTopic = await page.evaluate(`(() => {
      const row = document.querySelector(".og-drawer-body tbody tr");
      if (!row) return null;
      const button = Array.from(row.querySelectorAll("button")).find(
        (item) => (item.textContent || "").trim() === "通过",
      );
      if (!button) return null;
      return { topic: row.querySelector("td")?.textContent?.trim() ?? "", ok: (button.click(), true) };
    })()`);
    if (!approvedTopic) fail("找不到待审核行的「通过」按钮");
    const approvedCount = countsBefore.pending - 1;
    const approvedLoaded = await page.waitFor(
      `document.querySelectorAll(".og-drawer-body tbody tr").length === ${approvedCount}`,
      25000,
    );
    note("approved-row-count", approvedLoaded ? approvedCount : "not-reloaded");
    if (!approvedLoaded) fail("通过后待审核列表没有即时减少");
    await page.waitFor(`document.querySelector(".og-panel-refreshing") === null`, 15000).catch(() => {});

    let countsAfterApprove = demandCounts(dbFile);
    note("demand-counts-after-approve", countsAfterApprove);
    if (countsAfterApprove.approved !== countsBefore.approved + 1) {
      fail("通过需求没有写进数据库");
    }

    const approveAudit = (() => {
      const db = openDb(dbFile);
      try {
        return db
          .prepare(
            "select actor_sub, action, target_type, detail from audit_events where action = 'demand.topic.review' order by created_at desc limit 1",
          )
          .get();
      } finally {
        db.close();
      }
    })();
    note("approve-audit", approveAudit);
    if (approveAudit?.actor_sub !== "mock-local-user") fail("通过需求没有记到当前审核人");
    if (!String(approveAudit?.detail ?? "").includes("approved")) {
      fail("通过需求的审计详情不是 approved");
    }

    /* ---------- 真实操作 2：拒绝下一条待审核，审核记录两种结果都有 ---------- */
    const rejectedTopic = await page.evaluate(`(() => {
      const row = document.querySelector(".og-drawer-body tbody tr");
      if (!row) return null;
      const button = Array.from(row.querySelectorAll("button")).find(
        (item) => (item.textContent || "").trim() === "拒绝",
      );
      if (!button) return null;
      return { topic: row.querySelector("td")?.textContent?.trim() ?? "", ok: (button.click(), true) };
    })()`);
    if (!rejectedTopic) fail("找不到待审核行的「拒绝」按钮");
    const rejectedCount = approvedCount - 1;
    const rejectedLoaded = await page.waitFor(
      `document.querySelectorAll(".og-drawer-body tbody tr").length === ${rejectedCount}`,
      25000,
    );
    note("rejected-row-count", rejectedLoaded ? rejectedCount : "not-reloaded");
    if (!rejectedLoaded) fail("拒绝后待审核列表没有即时减少");
    await page.waitFor(`document.querySelector(".og-panel-refreshing") === null`, 15000).catch(() => {});

    const countsAfterReject = demandCounts(dbFile);
    note("demand-counts-after-reject", countsAfterReject);
    if (countsAfterReject.rejected !== countsBefore.rejected + 1) {
      fail("拒绝需求没有写进数据库");
    }
    const rejectAudit = (() => {
      const db = openDb(dbFile);
      try {
        return db
          .prepare(
            "select actor_sub, action, detail from audit_events where action = 'demand.topic.review' order by created_at desc limit 1",
          )
          .get();
      } finally {
        db.close();
      }
    })();
    note("reject-audit", rejectAudit);
    if (!String(rejectAudit?.detail ?? "").includes("rejected")) {
      fail("拒绝需求的审计详情不是 rejected");
    }

    /* ---------- 审核记录：两种结果、审核人、时间 ---------- */
    await closeDrawer(page);
    await clickByText(page, '.og-body[data-body="satellite"]', "审核记录");
    await openPanel(page, "demand-history");
    const historyView = await page.evaluate(`(() => {
      const text = document.querySelector(".og-drawer-body")?.textContent ?? "";
      return {
        text,
        rows: document.querySelectorAll(".og-drawer-body tbody tr").length,
        hasApproved: text.includes("已通过"),
        hasRejected: text.includes("已拒绝"),
        hasReviewer: text.includes("mock-local-user"),
        hasEmpty: text.includes("还没有审核记录"),
      };
    })()`);
    note("history-view", {
      rows: historyView.rows,
      hasApproved: historyView.hasApproved,
      hasRejected: historyView.hasRejected,
      hasReviewer: historyView.hasReviewer,
      hasEmpty: historyView.hasEmpty,
    });
    const expectedHistory = countsAfterReject.approved + countsAfterReject.rejected;
    if (historyView.rows !== expectedHistory) {
      fail(`审核记录显示 ${historyView.rows} 条，数据库有 ${expectedHistory} 条`);
    }
    if (!historyView.hasApproved || !historyView.hasRejected) {
      fail("审核记录没有同时显示已通过与已拒绝");
    }
    if (!historyView.hasReviewer) fail("审核记录没有显示审核人");
    if (historyView.hasEmpty) fail("审核记录有数据却显示空状态");
    await page.shot("operations-item62-demand-history-after-1440");

    /* ---------- 真实操作 3：关键词设置加一个词 ---------- */
    await closeDrawer(page);
    await backToPlanets(page);
    await clickByText(page, '.og-body[data-body="planet"]', "选题雷达");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 2`);
    await clickByText(page, '.og-body[data-body="satellite"]', "关键词设置");
    await openPanel(page, "radar-keywords");

    const newKeyword = "验收关键词62";
    const beforeKeywords = radarKeywords(dbFile);
    note("keywords-before", beforeKeywords);
    if (beforeKeywords.includes(newKeyword)) {
      fail("验收关键词已经存在，无法证明新增生效");
    }
    const typed = await page.evaluate(`(() => {
      const input = document.querySelector(".og-keyword-form input");
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, ${JSON.stringify(newKeyword)});
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return input.value === ${JSON.stringify(newKeyword)};
    })()`);
    note("keyword-typed", typed);
    if (!typed) fail("关键词输入框没有接受输入");
    await clickByText(page, ".og-keyword-form button", "加入关键词");
    const keywordShown = await page.waitFor(
      `Array.from(document.querySelectorAll(".og-keyword-chip")).some((chip) => (chip.textContent || "").includes(${JSON.stringify(newKeyword)}))`,
      25000,
    );
    note("keyword-chip-shown", keywordShown);
    if (!keywordShown) fail("加关键词后抽屉里没有出现新词");

    const afterKeywords = radarKeywords(dbFile);
    note("keywords-after", afterKeywords);
    if (!afterKeywords.includes(newKeyword)) fail("关键词没有写进数据库");
    const keywordAudit = (() => {
      const db = openDb(dbFile);
      try {
        return db
          .prepare(
            "select actor_sub, action, detail from audit_events where action = 'radar.settings.update' order by created_at desc limit 1",
          )
          .get();
      } finally {
        db.close();
      }
    })();
    note("keyword-audit", keywordAudit);
    if (keywordAudit?.actor_sub !== "mock-local-user") fail("加关键词没有记到当前操作人");
    if (!String(keywordAudit?.detail ?? "").includes(newKeyword)) {
      fail("关键词审计详情里没有新词");
    }
    await page.shot("operations-item62-radar-keywords-after-1440");

    /* ---------- 移动端整屏 sheet ---------- */
    await closeDrawer(page);
    await backToPlanets(page);
    await backToRiver(page);
    await page.setViewport({ width: 390, height: 844, dpr: 2, mobile: true });
    await openGalaxy(page);
    await clickByText(page, ".og-node", "需求主题");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 4`);
    await clickByText(page, '.og-body[data-body="planet"]', "需求队列");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 2`);
    await clickByText(page, '.og-body[data-body="satellite"]', "待审核");
    await openPanel(page, "demand-pending");
    const mobileRect = await rectOf(page, ".og-drawer");
    note("mobile-drawer-rect", mobileRect);
    if (!mobileRect || mobileRect.width !== 390) fail(`移动端抽屉没有占满屏宽：${mobileRect?.width}`);
    await page.shot("operations-item62-demand-pending-390");

    /* ---------- 大字号不横向溢出 ---------- */
    await closeDrawer(page);
    await page.setViewport({ width: 1440, height: 1000 });
    await openGalaxy(page);
    await clickByText(page, ".og-node", "交付与经营");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="planet"]').length === 5`);
    await clickByText(page, '.og-body[data-body="planet"]', "本月概览");
    await page.waitFor(`document.querySelectorAll('.og-body[data-body="satellite"]').length === 2`);
    await clickByText(page, '.og-body[data-body="satellite"]', "收支概览");
    await openPanel(page, "delivery-overview");
    await page.evaluate(`document.documentElement.setAttribute("data-font-size", "xl")`);
    await sleep(400);
    const xlOverflow = await page.evaluate(`(() => {
      const drawer = document.querySelector(".og-drawer");
      return drawer ? drawer.scrollWidth > drawer.clientWidth + 2 : true;
    })()`);
    note("xl-drawer-overflow", xlOverflow);
    if (xlOverflow) fail("大字号下抽屉横向溢出");
    await page.shot("operations-item62-delivery-overview-xl-1440");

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
    path.join(SHOTS, "operations-item62-facts.json"),
    JSON.stringify({ facts, problems }, null, 2),
  );

  console.log("\n=== 结果 ===");
  console.log(JSON.stringify(facts, null, 2));
  if (problems.length > 0) {
    console.error(`\n${problems.length} 个问题`);
    for (const problem of problems) console.error(`- ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`\n全部通过（${ALL_PANELS.length} 颗卫星）`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
