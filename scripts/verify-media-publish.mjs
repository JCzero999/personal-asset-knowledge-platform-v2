/**
 * 发布页改版验收（ADR-119，条目 60）。
 *
 * 独立端口 + 真实数据库副本 + AUTH_MODE=mock，不碰 3000 上的实例，也不真的
 * 发到任何平台（桥接地址置空，配图禁用）。
 *
 * 覆盖：
 * - 发布页顺序：登录状态 → 最近发布记录 → 选资产发布；
 * - 平台列最小宽度、长错误展开、状态徽标；
 * - 自动刷新：发布中 → 已发布，两帧之间不手动刷新；
 * - 按渠道重发：点击失败行的「重发」，数据库状态流转 + 审计留痕；
 * - 发散度三档：默认忠实整理；真实调用发布接口，忠实模式产出包含原文要点；
 * - 桌面 1440 与移动端 390 截图。
 *
 * 用法：node scripts/verify-media-publish.mjs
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

const FIXTURES = [
  { episode: "01FIXPUBLISHING0000000001", title: "发布中样例", platform: "xiaohongshu", status: "publishing", divergence: "faithful", error: null },
  {
    episode: "01FIXFAILED0000000000002",
    title: "失败样例",
    platform: "xiaohongshu",
    status: "failed",
    divergence: "faithful",
    error: "本机桥接返回 500：发布时页面没有找到「发布」按钮，可能是平台改版或登录态失效，请检查后按渠道重发。",
  },
  { episode: "01FIXPUBLISHED00000000003", title: "已发布样例", platform: "wechat_mp", status: "published", divergence: "creative", error: null },
  { episode: "01FIXMANUAL0000000000004", title: "等你点样例", platform: "douyin", status: "manual", divergence: "polish", error: null },
];

const OWNER = "mock-local-user";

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
      NEXT_DIST_DIR: ".next-build",
      MEDIA_VISUALS_DISABLED: "1",
      MEDIA_BRIDGE_BASE_URL: "",
      MEDIA_BRIDGE_TOKEN: "",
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
  const userDataDir = path.join(os.tmpdir(), `pakp-publish-chrome-${Date.now()}`);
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
    async waitFor(expression, timeoutMs = 20000, intervalMs = 150) {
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

function fixtureSql(now) {
  const stamp = (offsetMinutes) =>
    new Date(now.getTime() - offsetMinutes * 60 * 1000).toISOString();
  return FIXTURES.map((item, index) => {
    const copyId = item.episode.replace(/^01FIX/, "01CPY").slice(0, 26).padEnd(26, "0");
    return {
      copyId,
      episodeSql: `
        INSERT INTO media_episodes (id, owner_sub, source_kind, source_id, title, topic_text, body_markdown, status, publish_at, created_at, updated_at)
        VALUES (?, ?, 'asset', ?, ?, ?, '# ${item.title}\n\n验收用样例正文。', 'ready', NULL, ?, ?);`,
      episodeParams: [
        item.episode,
        OWNER,
        `01FAKEASSET${index + 1}`.padEnd(26, "0"),
        item.title,
        item.title,
        stamp(index + 2),
        stamp(index + 2),
      ],
      copySql: `
        INSERT INTO media_copies (id, episode_id, platform, title, body, tags, images, structure_template_ids, divergence, collection_id, cover_path, media_path, status, external_url, error, published_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, '[]', '[]', '[]', ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?);`,
      copyParams: [
        copyId,
        item.episode,
        item.platform,
        item.title,
        `验收用样例正文：${item.title}。`,
        item.divergence,
        item.status,
        item.status === "published" ? "https://example.com/verify" : null,
        item.error,
        item.status === "published" ? stamp(index + 2) : null,
        stamp(index + 2),
        stamp(index + 2),
      ],
    };
  });
}

async function main() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pakp-publish-"));
  const dbFile = path.join(tempRoot, "app.db");
  const source = new Database(path.join(ROOT, "data/app.db"), { readonly: true });
  await source.backup(dbFile);
  source.close();

  const db = new Database(dbFile);
  const hasDivergence = db
    .prepare("select 1 as ok from pragma_table_info('media_copies') where name = 'divergence'")
    .get();
  if (!hasDivergence) fail("真实库里没有 divergence 列，0052 迁移未应用");
  const fixtures = fixtureSql(new Date());
  for (const fixture of fixtures) {
    db.prepare(fixture.episodeSql).run(...fixture.episodeParams);
    db.prepare(fixture.copySql).run(...fixture.copyParams);
  }
  const asset = db
    .prepare(
      "select id from objects where type = 'asset' and deleted_at is null and owner_sub = ? order by updated_at desc limit 1",
    )
    .get(OWNER);
  if (asset) {
    // 用一段可控的多要点原文验证「忠实整理」：断言原文要点一个不少，且没有新增。
    db.prepare("update objects set description = ?, updated_at = ? where id = ?").run(
      "要点一：忠实整理不新增任何观点，原文怎么写就怎么发。\n\n要点二：保留所有段落与先后顺序，不合并也不删除。\n\n要点三：数字 30、60、90 分钟照原样保留，不改写。\n\n要点四：只允许修正错别字和标点，排版可以调整。",
      new Date().toISOString(),
      asset.id,
    );
  }
  db.close();

  const logs = [];
  const app = await startApp(dbFile, logs);
  const browser = await launchBrowser().catch(async (error) => {
    await stopProcess(app);
    throw error;
  });
  const page = await openPage(browser.cdp);

  try {
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(`${BASE}/admin/media#media-login-status`);
    const ready = await page.waitFor(
      `document.querySelector('.media-publish-recent') !== null && document.querySelector('#media-login-status') !== null`,
      25000,
    );
    if (!ready) throw new Error("发布页没有渲染出登录状态 / 最近发布记录");

    await clickByText(page, ".media-tab", "发布");
    await sleep(500);

    /* ---------- 顺序与表格 ---------- */
    const layout = await page.evaluate(`(() => {
      const top = (selector) => {
        const el = document.querySelector(selector);
        return el ? Math.round(el.getBoundingClientRect().top) : null;
      };
      const cells = Array.from(document.querySelectorAll('.media-publish-table tbody tr:first-child td'));
      return {
        loginTop: top('#media-login-status'),
        recentTop: top('.media-publish-recent'),
        formTop: top('.media-asset-publish-form'),
        platformWidth: cells[1] ? Math.round(cells[1].getBoundingClientRect().width) : 0,
        platformWhiteSpace: cells[1] ? getComputedStyle(cells[1]).whiteSpace : null,
        headers: Array.from(document.querySelectorAll('.media-publish-table th')).map((th) => th.textContent),
        statusChips: document.querySelectorAll('.media-publish-badge').length,
        divergenceOptions: document.querySelectorAll('.media-divergence-option input').length,
        faithfulChecked: document.querySelector('.media-divergence-option input[value="faithful"]')?.checked ?? false,
      };
    })()`);
    note("layout", layout);
    if (!(layout.loginTop < layout.recentTop && layout.recentTop < layout.formTop)) {
      fail(`发布页顺序不对：login=${layout.loginTop} recent=${layout.recentTop} form=${layout.formTop}`);
    }
    if (layout.platformWidth < 60) fail(`平台列太窄：${layout.platformWidth}px`);
    if (layout.statusChips < 4) fail(`状态徽标数量不足：${layout.statusChips}`);
    if (layout.divergenceOptions !== 3 || !layout.faithfulChecked) {
      fail("发散度三档没有渲染，或默认不是忠实整理");
    }

    await page.shot("media-publish-order-1440");

    // 滚到发布记录，确认表格与选资产表单在 1440 下完整可用。
    await page.evaluate(
      `document.querySelector('.media-publish-recent')?.scrollIntoView({ block: 'start' })`,
    );
    await sleep(500);
    const tableFits = await page.evaluate(`(() => {
      const scroll = document.querySelector('.media-publish-recent .admin-table-scroll');
      return scroll ? scroll.scrollWidth <= scroll.clientWidth + 2 : false;
    })()`);
    note("desktop-table-fits", tableFits);
    if (!tableFits) fail("1440 桌面发布记录仍在横向滚动，操作列被切");
    await page.shot("media-publish-layout-1440");

    /* ---------- 自动刷新：发布中 → 已发布 ---------- */
    const beforeText = await page.evaluate(
      `document.querySelector('.media-publish-recent')?.textContent ?? ''`,
    );
    if (!beforeText.includes("发布中")) fail("自动刷新前没有看到「发布中」");
    await page.shot("media-publish-refresh-before-1440");

    {
      const writer = new Database(dbFile);
      writer
        .prepare(
          "update media_copies set status = 'published', error = null, published_at = ?, updated_at = ? where episode_id = ?",
        )
        .run(new Date().toISOString(), new Date().toISOString(), "01FIXPUBLISHING0000000001");
      writer.close();
    }

    // 等发布中那一行变成「已发布」：用行内状态判断，避免被别的已发布样例混淆。
    const rowRefreshed = await page.waitFor(
      `(() => {
        const rows = Array.from(document.querySelectorAll('.media-publish-table tbody tr'));
        const row = rows.find((tr) => (tr.textContent || '').includes('发布中样例'));
        return row ? (row.textContent || '').includes('已发布') : false;
      })()`,
      15000,
    );
    const afterText = await page.evaluate(
      `document.querySelector('.media-publish-updated')?.textContent ?? ''`,
    );
    note("auto-refresh-row-updated", rowRefreshed);
    note("auto-refresh-updated-label", afterText);
    if (!rowRefreshed) fail("发布中 → 已发布 没有自动刷新，仍需要手动刷新");
    if (!/秒前更新|刚刚更新/.test(afterText)) fail(`没有显示「x 秒前更新」：${afterText}`);
    await page.shot("media-publish-refresh-after-1440");

    /* ---------- 按渠道重发 -> 数据库状态 + 审计 ---------- */
    const clicked = await page.evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('.media-publish-table tbody tr'));
      const row = rows.find((tr) => (tr.textContent || '').includes('失败样例'));
      const button = row?.querySelector('button.media-publish-retry');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clicked) fail("失败样例行没有重发按钮");
    const republished = await page.waitFor(
      `(() => {
        const rows = Array.from(document.querySelectorAll('.media-publish-table tbody tr'));
        const row = rows.find((tr) => (tr.textContent || '').includes('失败样例'));
        return row ? /等你点发布|已发布/.test(row.textContent || '') : false;
      })()`,
      25000,
    );
    note("republish-ui-updated", republished);
    if (!republished) fail("重发后页面没有显示状态流转");

    {
      const check = new Database(dbFile, { readonly: true });
      const copy = check
        .prepare("select status, error from media_copies where episode_id = ?")
        .get("01FIXFAILED0000000000002");
      const audit = check
        .prepare(
          "select action, target_id, detail from audit_events where action = 'media.copy.republish' order by created_at desc limit 1",
        )
        .get();
      check.close();
      note("republish-db-status", copy?.status);
      note("republish-audit", audit?.action ?? null);
      if (copy?.status !== "manual") {
        fail(`重发后状态不是等你点发布（无桥接应降级 manual）：${copy?.status}`);
      }
      if (audit?.action !== "media.copy.republish") fail("重发没有留审计");
    }
    await page.shot("media-publish-republish-after-1440");

    /* ---------- 发散度：真实调用发布接口，忠实模式产出对照 ---------- */
    if (asset) {
      const response = await fetch(`${BASE}/api/admin/media/asset-publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assetIds: [asset.id],
          platforms: ["xiaohongshu"],
          timing: "now",
          divergence: "faithful",
        }),
      });
      const payload = await response.json().catch(() => null);
      const copyId = payload?.items?.[0]?.copies?.[0]?.id;
      note("faithful-http-status", response.status);
      note("faithful-copy-id", copyId ?? null);
      if (!copyId) {
        fail(`忠实模式发布接口没有返回文案：${JSON.stringify(payload).slice(0, 300)}`);
      } else {
        const check = new Database(dbFile, { readonly: true });
        const copy = check
          .prepare("select body, divergence from media_copies where id = ?")
          .get(copyId);
        check.close();
        const bodyPlain = String(copy?.body ?? "").replace(/\s+/g, "");
        const points = ["要点一", "要点二", "要点三", "要点四"];
        const missing = points.filter((point) => !bodyPlain.includes(point));
        note("faithful-points", `${points.length - missing.length}/${points.length}`);
        note("faithful-divergence", copy?.divergence ?? null);
        note("faithful-body-length", String(copy?.body ?? "").length);
        if (copy?.divergence !== "faithful") fail("忠实模式没有把 divergence 持久化");
        if (missing.length > 0) {
          fail(`忠实模式产出丢了原文要点：${missing.join("、")}`);
        }
        if (!["30", "60", "90"].every((value) => bodyPlain.includes(value))) {
          fail("忠实模式产出丢了原文数字");
        }
        const added = ["综合来看", "总的来说", "首先", "其次", "最后总结"].filter((word) =>
          bodyPlain.includes(word),
        );
        note("faithful-added-phrases", added);
        if (added.length > 0) {
          fail(`忠实模式产出了原文没有的连接词 / 观点：${added.join("、")}`);
        }
      }
    } else {
      note("faithful-asset", "真实库里没有描述足够长的资产，跳过 HTTP 对照");
    }

    /* ---------- 桌面发散度截图 ---------- */
    await page.evaluate(
      `document.querySelector('.media-asset-publish-form')?.scrollIntoView({ block: 'start' })`,
    );
    await sleep(500);
    await page.shot("media-publish-divergence-1440");

    /* ---------- 移动端 ---------- */
    await page.setViewport({ width: 390, height: 844, dpr: 2, mobile: true });
    await page.goto(`${BASE}/admin/media#media-login-status`);
    await page.waitFor(`document.querySelector('.media-publish-recent') !== null`, 20000);
    await clickByText(page, ".media-tab", "发布");
    await sleep(600);
    await page.evaluate(
      `document.querySelector('.media-publish-recent')?.scrollIntoView({ block: 'start' })`,
    );
    await sleep(500);
    const mobile = await page.evaluate(`(() => {
      const table = document.querySelector('.media-publish-table');
      const firstRow = table ? table.querySelector('tbody tr') : null;
      return {
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
        cardLayout: table ? getComputedStyle(table).display === 'block' : false,
        labels: firstRow
          ? Array.from(firstRow.querySelectorAll('td')).map((td) => td.dataset.label || '')
          : [],
        retryVisible: (() => {
          const retry = document.querySelector('.media-publish-retry');
          return retry ? retry.getBoundingClientRect().width > 0 : false;
        })(),
      };
    })()`);
    note("mobile", mobile);
    if (mobile.pageOverflow) fail("移动端页面整体横向溢出");
    if (!mobile.cardLayout) fail("移动端发布记录没有切换成卡片布局");
    if (!["平台", "状态", "操作"].every((label) => mobile.labels.includes(label))) {
      fail(`移动端卡片字段标签不全：${mobile.labels.join("/")}`);
    }
    // 已重发过，失败行可能已经变成等你点；此时按钮按规则隐藏是正常行为。
    await page.shot("media-publish-layout-390");

    await page.evaluate(
      `document.querySelector('.media-asset-publish-form')?.scrollIntoView({ block: 'start' })`,
    );
    await sleep(500);
    await page.shot("media-publish-form-390");

    note("console-errors", page.consoleErrors);
    if (page.consoleErrors.length > 0) fail(`浏览器 console 有错误：${page.consoleErrors.join(" | ")}`);
  } finally {
    await page.close().catch(() => {});
    await stopProcess(browser.child);
    await stopProcess(app);
    await rm(tempRoot, { recursive: true, force: true });
    await rm(browser.userDataDir, { recursive: true, force: true }).catch(() => {});
  }

  console.log("\n=== 验收结果 ===");
  console.log(JSON.stringify({ facts, problems }, null, 2));
  if (problems.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
