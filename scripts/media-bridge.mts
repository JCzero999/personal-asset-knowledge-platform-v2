/**
 * 自媒体发布桥接（ADR-068）。
 *
 * 跑在本机 127.0.0.1，只接受带 token 的发布工单：
 * - 小红书：调用 ego lite（ego-browser）在独立 Space 里像人一样填写，必要时点发布；
 * - 公众号：有 appid/secret 时走官方草稿 + 发布接口，没有就退回 ego lite 填写；
 * - 抖音 / 视频号：视频后置，先返回未接入。
 *
 * 边界：
 * - 不存平台密码，不使用 Cookie 文件；登录态留在 ego lite 自己的 Space/配置里；
 * - 只在 127.0.0.1 监听；平台侧只发工单，不认识平台页面；
 * - 桥接没起时平台自动退回「等你点发布」，不会伪造成功。
 *
 * 跑法：
 *   node node_modules/tsx/dist/cli.mjs scripts/media-bridge.mts
 *   node node_modules/tsx/dist/cli.mjs scripts/media-bridge.mts --check
 *   node node_modules/tsx/dist/cli.mjs scripts/media-bridge.mts --login
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走。
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const JOB_DIR = join(ROOT, "data", "ops", "media-jobs");
const PORT = Number(process.env.MEDIA_BRIDGE_PORT || 9400);
const TOKEN = process.env.MEDIA_BRIDGE_TOKEN || "";
const EGO = process.env.EGO_BROWSER_BIN || "ego-browser";
const SPACE = "media-publish";

interface PublishJob {
  jobId: string;
  platform: "xiaohongshu" | "wechat_mp" | "douyin" | "wechat_channels";
  title: string;
  body: string;
  tags: string[];
  images: string[];
  coverPath: string | null;
  mediaPath: string | null;
  autoClick: boolean;
}

interface PublishResult {
  ok: boolean;
  externalUrl?: string | null;
  manual?: boolean;
  message?: string;
}

function log(...args: unknown[]): void {
  console.log(new Date().toISOString(), ...args);
}

function absolute(path: string | null): string | null {
  if (!path) return null;
  const full = path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) ? path : join(ROOT, path);
  return full.replace(/\\/g, "/");
}

function egoRun(scriptPath: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const fileUrl = `file:///${scriptPath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
  const args = ["nodejs", "-e", `await import(${JSON.stringify(fileUrl)})`];
  return new Promise((resolvePromise) => {
    const child = spawn(EGO, args, {
      cwd: ROOT,
      shell: false,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      resolvePromise({ code: -1, stdout, stderr: `${stderr}\n超时` });
    }, 300_000);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({ code: -1, stdout, stderr: String(error) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
  });
}

function parseEgoResult(stdout: string): PublishResult | null {
  const lines = stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith("MEDIA_RESULT:"))
    .map((line) => line.slice("MEDIA_RESULT:".length));
  if (lines.length === 0) return null;
  try {
    return JSON.parse(lines[lines.length - 1]) as PublishResult;
  } catch {
    return null;
  }
}

function writeJobScript(job: PublishJob, script: string): string {
  mkdirSync(JOB_DIR, { recursive: true });
  const path = join(JOB_DIR, `${job.jobId.replace(/[^A-Za-z0-9_-]/g, "_")}.mjs`);
  writeFileSync(path, script, "utf8");
  return path;
}

const XHS_SCRIPT = (job: PublishJob) => `
const images = (${JSON.stringify(job.images)}).map((item) => absolute(item)).filter(Boolean);
const job = ${JSON.stringify({
  title: job.title,
  body: job.body,
  tags: job.tags,
  coverPath: absolute(job.coverPath),
  autoClick: job.autoClick,
})};
job.images = images.length > 0 ? images : job.coverPath ? [job.coverPath] : [];

const task = await taskSpace(${JSON.stringify(SPACE)});
const page = task.page("p1");
await page.goto("https://creator.xiaohongshu.com/publish/publish?source=official", {
  timeout: 60000,
});
await page.waitForLoadState("load").catch(() => {});

if (job.images.length === 0) {
  console.log("MEDIA_RESULT:" + JSON.stringify({
    ok: false,
    message: "小红书图文至少需要一张图，先给这一期填 images 或 coverPath",
  }));
  process.exit(0);
}

await page.click('text="我知道了"', { label: "关闭图片编辑提示" }).catch(() => {});
const imageInput = await page.evaluate(() => {
  const input = [...document.querySelectorAll('input[type=file]')].find((el) => (el.accept || "").includes(".jpg"));
  return Boolean(input);
});
if (!imageInput) {
  await page.click('css=.creator-tab:has-text("上传图文") >> nth=2', { label: "切换到上传图文" });
  await page.waitForTimeout(1200);
}

await page.waitForSelector('css=input[accept*=".jpg"]', { state: "attached", timeout: 30000 });
await page.setInputFiles('css=input[accept*=".jpg"] >> nth=0', job.images);
await page.waitForTimeout(Math.min(8000, 1200 + job.images.length * 700));

// 标题
const titleSelector = 'input[placeholder*="标题"]';
await page.waitForSelector(titleSelector, { state: "visible", timeout: 30000 });
await page.fill(titleSelector, job.title);

// 正文：优先 contenteditable
const bodyText = job.tags.length > 0
  ? job.body + "\\n\\n" + job.tags.map((tag) => "#" + tag).join(" ")
  : job.body;
const editor = 'div[contenteditable="true"]';
await page.waitForSelector(editor, { state: "visible", timeout: 30000 });
await page.evaluate((text) => {
  const el = document.querySelector('div[contenteditable="true"]');
  if (!el) return false;
  el.focus();
  el.innerText = text;
  el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  return true;
}, bodyText);
await page.waitForTimeout(1000);

if (!job.autoClick) {
  console.log("MEDIA_RESULT:" + JSON.stringify({
    ok: true,
    manual: true,
    message: "已填写，停在发布按钮前，等你点发布",
  }));
  await task.finish({ keep: true });
  process.exit(0);
}

const clicked = await page.evaluate(() => {
  const el = document.querySelector("xhs-publish-btn");
  if (!el) return "no-btn";
  if (el.getAttribute("submit-disabled") === "true") return "disabled";
  if (typeof el._onPublish === "function") {
    el._onPublish();
    return "called";
  }
  return "no-handler";
});
if (clicked !== "called") {
  console.log("MEDIA_RESULT:" + JSON.stringify({
    ok: false,
    manual: true,
    message: "已填写，但发布按钮没点下去（" + clicked + "），请手点发布",
  }));
  await task.finish({ keep: true });
  process.exit(0);
}
await page.waitForTimeout(5000);

const text = await page.evaluate(() => document.body.innerText.slice(0, 2000));
const success = /发布成功|已发布|提交成功/.test(text);
console.log("MEDIA_RESULT:" + JSON.stringify(
  success
    ? { ok: true, externalUrl: null, message: "已点击发布，页面显示发布成功" }
    : { ok: false, message: "点了发布，但没有看到成功提示：" + text.slice(0, 120) }
));
await task.finish({ keep: true });
`;

async function publishXiaohongshu(job: PublishJob): Promise<PublishResult> {
  const scriptPath = writeJobScript(job, XHS_SCRIPT(job));
  const result = await egoRun(scriptPath);
  const parsed = parseEgoResult(result.stdout);
  if (parsed) return parsed;
  return {
    ok: false,
    message:
      `ego lite 没有返回结果（exit ${result.code}）：` +
      `${result.stderr || result.stdout}`.slice(0, 240),
  };
}

/* ---------------- 公众号官方接口 ---------------- */

function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inList = false;

  const inline = (text: string) =>
    text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^###\s+/.test(trimmed)) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h3>${inline(trimmed.replace(/^###\s+/, ""))}</h3>`);
    } else if (/^##\s+/.test(trimmed)) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h2>${inline(trimmed.replace(/^##\s+/, ""))}</h2>`);
    } else if (/^#\s+/.test(trimmed)) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h1>${inline(trimmed.replace(/^#\s+/, ""))}</h1>`);
    } else if (/^[-*+]\s+/.test(trimmed)) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inline(trimmed.replace(/^[-*+]\s+/, ""))}</li>`);
    } else if (trimmed === "" || trimmed === "---") {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
    } else {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<p>${inline(trimmed)}</p>`);
    }
  }
  if (inList) out.push("</ul>");
  return out.join("\n");
}

async function wechatApi<T>(path: string): Promise<T> {
  const response = await fetch(`https://api.weixin.qq.com${path}`, {
    signal: AbortSignal.timeout(30_000),
  });
  return (await response.json()) as T;
}

async function publishWechatMp(job: PublishJob): Promise<PublishResult> {
  const appid = process.env.WECHAT_MP_APPID;
  const secret = process.env.WECHAT_MP_APPSECRET;
  const author = process.env.WECHAT_MP_AUTHOR || "";
  if (!appid || !secret) {
    return {
      ok: false,
      manual: true,
      message: "没有配置 WECHAT_MP_APPID / WECHAT_MP_APPSECRET，公众号先手动发",
    };
  }
  const cover = absolute(job.coverPath);
  if (!cover || !existsSync(cover)) {
    return { ok: false, message: "公众号需要封面图，先给这一期填 coverPath" };
  }

  const token = await wechatApi<{ access_token?: string; errmsg?: string }>(
    `/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`,
  );
  if (!token.access_token) {
    return { ok: false, message: `公众号取 token 失败：${token.errmsg ?? "未知错误"}` };
  }
  const accessToken = token.access_token;

  const image = readFileSync(cover);
  const form = new FormData();
  form.append("media", new Blob([image]), "cover.jpg");
  const uploadResponse = await fetch(
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(accessToken)}&type=image`,
    { method: "POST", body: form, signal: AbortSignal.timeout(60_000) },
  );
  const upload = (await uploadResponse.json()) as { media_id?: string; errmsg?: string };
  if (!upload.media_id) {
    return { ok: false, message: `公众号上传封面失败：${upload.errmsg ?? "未知错误"}` };
  }

  const draftResponse = await fetch(
    `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        articles: [
          {
            title: job.title,
            author,
            digest: job.body.replace(/\s+/g, " ").slice(0, 120),
            content: markdownToHtml(job.body),
            thumb_media_id: upload.media_id,
            need_open_comment: 0,
            only_fans_can_comment: 0,
          },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  const draft = (await draftResponse.json()) as { media_id?: string; errmsg?: string };
  if (!draft.media_id) {
    return { ok: false, message: `公众号建草稿失败：${draft.errmsg ?? "未知错误"}` };
  }

  const publishResponse = await fetch(
    `https://api.weixin.qq.com/cgi-bin/freepublish/submit?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ media_id: draft.media_id }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  const published = (await publishResponse.json()) as {
    publish_id?: string;
    errcode?: number;
    errmsg?: string;
  };
  if (!published.publish_id) {
    return {
      ok: false,
      message: `公众号提交发布失败：${published.errmsg ?? `errcode ${published.errcode}`}`,
    };
  }
  return {
    ok: true,
    externalUrl: null,
    message: `已提交公众号发布，publish_id ${published.publish_id}`,
  };
}

/* ---------------- HTTP ---------------- */

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function authorized(req: IncomingMessage): boolean {
  if (!TOKEN) return false;
  return req.headers.authorization === `Bearer ${TOKEN}`;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  return JSON.parse(text) as unknown;
}

async function handlePublish(job: PublishJob): Promise<PublishResult> {
  if (job.platform === "xiaohongshu") return publishXiaohongshu(job);
  if (job.platform === "wechat_mp") return publishWechatMp(job);
  return { ok: false, message: `${job.platform} 是视频平台，第一版还没接` };
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (arg === "--check") {
    console.log(
      JSON.stringify(
        {
          ok: true,
          token: Boolean(TOKEN),
          ego: EGO,
          space: SPACE,
          jobDir: JOB_DIR,
          wechatApi: Boolean(process.env.WECHAT_MP_APPID && process.env.WECHAT_MP_APPSECRET),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (arg === "--login") {
    const script = `
const task = await taskSpace(${JSON.stringify(SPACE)});
const xhs = task.page("p1");
await xhs.goto("https://creator.xiaohongshu.com/publish/publish?source=official", { timeout: 60000 }).catch(() => {});
console.log("已打开小红书创作中心，请扫码/登录。");
const mp = await task.newPage();
await mp.goto("https://mp.weixin.qq.com/", { timeout: 60000 }).catch(() => {});
console.log("已打开公众号后台，请扫码/登录。两个页面都留着，登录完再关。");
await task.handOff();
`;
    mkdirSync(JOB_DIR, { recursive: true });
    const path = join(JOB_DIR, "login.mjs");
    writeFileSync(path, script, "utf8");
    const result = await egoRun(path);
    console.log(result.stdout);
    if (result.stderr) console.error(result.stderr);
    return;
  }

  if (!TOKEN) {
    console.error("缺少 MEDIA_BRIDGE_TOKEN。先在 .env.local 或系统环境变量里设置一个随机串。");
    process.exit(1);
  }

  const server = createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/health") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        return sendJson(res, 200, {
          ok: true,
          ego: EGO,
          space: SPACE,
          wechatApi: Boolean(process.env.WECHAT_MP_APPID && process.env.WECHAT_MP_APPSECRET),
        });
      }

      if (req.method === "POST" && req.url === "/publish") {
        if (!authorized(req)) return sendJson(res, 401, { ok: false, message: "没有 token" });
        const body = (await readBody(req)) as Partial<PublishJob>;
        if (!body.jobId || !body.platform || !body.title || !body.body) {
          return sendJson(res, 400, { ok: false, message: "工单缺字段" });
        }
        const job: PublishJob = {
          jobId: String(body.jobId),
          platform: body.platform,
          title: String(body.title),
          body: String(body.body),
          tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
          images: Array.isArray(body.images) ? body.images.map(String) : [],
          coverPath: body.coverPath ?? null,
          mediaPath: body.mediaPath ?? null,
          autoClick: body.autoClick !== false,
        };
        log("收到工单", job.jobId, job.platform, job.autoClick ? "自动点" : "只填写");
        const result = await handlePublish(job);
        log("工单结果", job.jobId, result.ok, result.message ?? "");
        return sendJson(res, result.ok || result.manual ? 200 : 502, result);
      }

      sendJson(res, 404, { ok: false, message: "没有这个接口" });
    } catch (error) {
      log("请求失败", error);
      sendJson(res, 500, {
        ok: false,
        message: error instanceof Error ? error.message.slice(0, 300) : String(error),
      });
    }
  });

  server.listen(PORT, "127.0.0.1", () => {
    log(`自媒体桥接已启动：http://127.0.0.1:${PORT}`);
    log(`Space：${SPACE}；ego：${EGO}`);
  });
}

await main();
