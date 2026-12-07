/**
 * 每期封面与正文图的生成管线（自闭环第 3 项，2026-12-07）。
 *
 * 流程：期内容 → `visual-templates.ts` 的 HTML → 本机 Chrome headless 截图 → PNG。
 * 产物落在 `data/ops/media-assets/episodes/<episodeId>/`（`data/` 已在 .gitignore）。
 *
 * 降级：
 * - 找不到 Chrome 时返回 `manual` 并说明原因，不抛异常、不阻塞页面；
 * - 截图失败返回 `failed`，同样只记录原因；
 * - 单测运行器内默认不启动 Chrome（`defaultEpisodeVisualsGenerator` 返回 skipped），
 *   需要真实渲染的测试自己注入 runner 或直接调用 `buildEpisodeVisuals`。
 *
 * 幂等：
 * - 内容 hash（标题 + 主题 + 正文 + 模板版本）写进 manifest；
 * - hash 未变且文件都在时直接返回 `unchanged`，不再启动 Chrome；
 * - hash 变了就整组重画并覆盖。
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { eq } from "drizzle-orm";

import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { mediaCopies, mediaEpisodes } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  planVisuals,
  VISUAL_TEMPLATE_VERSION,
  visualHtmlProblems,
  type VisualContent,
  type VisualKind,
  type VisualSpec,
} from "./visual-templates";
import { ensureWechatImageDirectives } from "./wechat-html";

const execFileAsync = promisify(execFile);

export type VisualStatus = "built" | "unchanged" | "manual" | "failed" | "skipped";

export interface VisualAsset {
  kind: VisualKind;
  /** 仓库相对路径（正斜杠），写进媒体文案用。 */
  path: string;
  /** 本机绝对路径，给 Chrome / 桥接用。 */
  absolutePath: string;
  width: number;
  height: number;
}

export interface VisualBuildResult {
  status: VisualStatus;
  reason: string | null;
  dir: string;
  contentHash: string;
  assets: VisualAsset[];
  coverPath: string | null;
  wechatCoverPath: string | null;
  flowPath: string | null;
  secondaryPath: string | null;
  /** 本次真正调用渲染器的图片数量；命中缓存时为 0。 */
  rendered: number;
}

interface VisualManifest {
  episodeId: string;
  contentHash: string;
  templateVersion: number;
  builtAt: string;
  chromeVersion: string | null;
  assets: VisualAsset[];
  /** 上次自动写入各平台文案的值，用来判断「这张图是不是我们放的」。 */
  applied: Record<string, { images: string[]; coverPath: string | null }>;
}

export interface VisualRendererInput {
  chromePath: string | null;
  htmlPath: string;
  pngPath: string;
  width: number;
  height: number;
}

export type VisualRenderer = (input: VisualRendererInput) => Promise<void>;

export interface VisualBuildOptions {
  outputRoot?: string;
  chromePath?: string | null;
  runner?: VisualRenderer;
  force?: boolean;
  now?: Date;
}

export type VisualGenerateOptions = VisualBuildOptions;

export type EpisodeVisualGenerator = (
  db: AppDatabase,
  actor: ActorContext,
  episodeId: string,
  options?: VisualGenerateOptions,
) => Promise<VisualBuildResult>;

function posixPath(value: string): string {
  return value.replace(/\\/g, "/");
}

function repoRoot(): string {
  return process.cwd();
}

export function defaultVisualsRoot(): string {
  return process.env.MEDIA_VISUALS_DIR?.trim()
    ? path.resolve(process.env.MEDIA_VISUALS_DIR.trim())
    : path.join(repoRoot(), "data", "ops", "media-assets", "episodes");
}

function safeEpisodeDirName(episodeId: string): string {
  return episodeId.replace(/[^A-Za-z0-9_-]/g, "_") || "episode";
}

/** 这一期图片目录的绝对路径。 */
export function episodeVisualDir(episodeId: string, outputRoot = defaultVisualsRoot()): string {
  return path.join(outputRoot, safeEpisodeDirName(episodeId));
}

/** 把文案里的相对路径还原成本机路径。 */
export function resolveVisualPath(relativePath: string): string {
  return path.isAbsolute(relativePath)
    ? relativePath
    : path.resolve(repoRoot(), relativePath);
}

export function visualFileExists(relativePath: string | null): boolean {
  if (!relativePath) return false;
  try {
    return statSync(resolveVisualPath(relativePath)).size > 0;
  } catch {
    return false;
  }
}

function relativeToRepo(absolutePath: string): string {
  return posixPath(path.relative(repoRoot(), absolutePath));
}

export function visualContentHash(content: VisualContent): string {
  return createHash("sha256")
    .update(
      [
        `template:${VISUAL_TEMPLATE_VERSION}`,
        content.title,
        content.topicText,
        content.bodyMarkdown,
      ].join("\n"),
    )
    .digest("hex")
    .slice(0, 32);
}

interface ChromeResolution {
  path: string | null;
  reason: string;
}

/**
 * 找本机 Chrome。`CHROME_PATH` 优先；没有显式配置时按系统常见安装路径找。
 * 都找不到时返回原因，由上层降级成 manual。
 */
export function resolveChromePath(
  env: Record<string, string | undefined> = process.env,
  os: NodeJS.Platform = process.platform,
): ChromeResolution {
  const explicit = env.CHROME_PATH?.trim();
  if (explicit) {
    return existsSync(explicit)
      ? { path: explicit, reason: "" }
      : { path: null, reason: `CHROME_PATH 指向的文件不存在：${explicit}` };
  }

  const candidates: string[] = [];
  if (os === "win32") {
    const programFiles = env.ProgramFiles || "C:\\Program Files";
    const programFilesX86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localAppData = env.LOCALAPPDATA || "";
    candidates.push(
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
    );
    if (localAppData) {
      candidates.push(path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"));
    }
  } else if (os === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
    );
  }

  const found = candidates.find((candidate) => existsSync(candidate));
  return found
    ? { path: found, reason: "" }
    : {
        path: null,
        reason: "没有找到本机 Chrome；可以用环境变量 CHROME_PATH 指定 chrome.exe 的完整路径",
      };
}

export function readPngSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null;
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const defaultRenderer: VisualRenderer = async (input) => {
  if (!input.chromePath) throw new Error("没有可用的 Chrome");
  await execFileAsync(
    input.chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--force-device-scale-factor=1",
      `--window-size=${input.width},${input.height}`,
      `--screenshot=${input.pngPath}`,
      pathToFileURL(input.htmlPath).href,
    ],
    { timeout: 60_000, windowsHide: true },
  );
  if (!existsSync(input.pngPath) || statSync(input.pngPath).size === 0) {
    throw new Error("Chrome 没有产出 PNG");
  }
};

function readManifest(manifestPath: string): VisualManifest | null {
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const manifest = parsed as VisualManifest;
    if (!Array.isArray(manifest.assets) || typeof manifest.contentHash !== "string") return null;
    return manifest;
  } catch {
    return null;
  }
}

function writeManifest(manifestPath: string, manifest: VisualManifest): void {
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function visualFileName(kind: VisualKind, contentHash: string): string {
  // 公众号封面在编辑器「图片库」里按文件名查找；内容变了要换名字，
  // 否则会命中同名的旧图。其它图都是按本地路径上传，不需要带 hash。
  if (kind === "cover-wechat") {
    return `cover-wechat-${contentHash.slice(0, 8)}.png`;
  }
  return `${kind}.png`;
}

function assetsFromSpecs(
  dir: string,
  specs: VisualSpec[],
  sizes: Map<string, { width: number; height: number }>,
  contentHash: string,
): VisualAsset[] {
  return specs.map((spec) => {
    const absolutePath = path.join(dir, visualFileName(spec.kind, contentHash));
    const actual = sizes.get(spec.kind);
    return {
      kind: spec.kind,
      absolutePath,
      path: relativeToRepo(absolutePath),
      width: actual?.width ?? spec.width,
      height: actual?.height ?? spec.height,
    };
  });
}

function pickAssets(assets: VisualAsset[]): Pick<
  VisualBuildResult,
  "coverPath" | "wechatCoverPath" | "flowPath" | "secondaryPath"
> {
  const find = (kind: VisualKind) => assets.find((asset) => asset.kind === kind)?.path ?? null;
  return {
    coverPath: find("cover"),
    wechatCoverPath: find("cover-wechat") ?? find("cover"),
    flowPath: find("flow"),
    secondaryPath: find("data") ?? find("quote"),
  };
}

function resultWith(
  status: VisualStatus,
  reason: string | null,
  dir: string,
  contentHash: string,
  assets: VisualAsset[],
  rendered: number,
): VisualBuildResult {
  return {
    status,
    reason,
    dir,
    contentHash,
    assets,
    rendered,
    ...pickAssets(assets),
  };
}

/**
 * 纯文件层：生成这一期的全部图并写 manifest。不读写数据库。
 *
 * `runner` 可注入（单测用它计数），不传时调用本机 Chrome。
 */
export async function buildEpisodeVisuals(
  input: { episodeId: string; content: VisualContent },
  options: VisualBuildOptions = {},
): Promise<VisualBuildResult> {
  const outputRoot = options.outputRoot ?? defaultVisualsRoot();
  const dir = episodeVisualDir(input.episodeId, outputRoot);
  const manifestPath = path.join(dir, "manifest.json");
  const contentHash = visualContentHash(input.content);
  const existing = readManifest(manifestPath);

  if (
    !options.force &&
    existing &&
    existing.contentHash === contentHash &&
    existing.templateVersion === VISUAL_TEMPLATE_VERSION &&
    existing.assets.length > 0 &&
    existing.assets.every((asset) => visualFileExists(asset.path))
  ) {
    return resultWith("unchanged", null, dir, contentHash, existing.assets, 0);
  }

  const runner = options.runner;
  let chromePath: string | null;
  if (options.chromePath !== undefined) {
    chromePath = options.chromePath;
  } else {
    const resolution = resolveChromePath();
    chromePath = resolution.path;
    if (!chromePath) {
      return resultWith("manual", resolution.reason, dir, contentHash, [], 0);
    }
  }
  if (!runner && !chromePath) {
    return resultWith(
      "manual",
      "没有找到本机 Chrome；可以用环境变量 CHROME_PATH 指定 chrome.exe 的完整路径",
      dir,
      contentHash,
      [],
      0,
    );
  }

  const specs = planVisuals(input.content);
  for (const spec of specs) {
    const problems = visualHtmlProblems(spec.html);
    if (problems.length > 0) {
      return resultWith(
        "failed",
        `模板自检没通过：${problems.join("；")}`,
        dir,
        contentHash,
        [],
        0,
      );
    }
  }

  try {
    mkdirSync(dir, { recursive: true });
    const sizes = new Map<string, { width: number; height: number }>();
    const render = runner ?? defaultRenderer;
    for (const spec of specs) {
      const fileName = visualFileName(spec.kind, contentHash);
      const stem = fileName.replace(/\.png$/, "");
      const htmlPath = path.join(dir, `${stem}.html`);
      const pngPath = path.join(dir, fileName);
      writeFileSync(htmlPath, spec.html, "utf8");
      await render({
        chromePath,
        htmlPath,
        pngPath,
        width: spec.width,
        height: spec.height,
      });
      const size = readPngSize(readFileSync(pngPath));
      if (!size) throw new Error(`${fileName} 不是有效的 PNG`);
      sizes.set(spec.kind, size);
    }

    const assets = assetsFromSpecs(dir, specs, sizes, contentHash);
    const manifest: VisualManifest = {
      episodeId: input.episodeId,
      contentHash,
      templateVersion: VISUAL_TEMPLATE_VERSION,
      builtAt: (options.now ?? new Date()).toISOString(),
      chromeVersion: process.env.CHROME_VERSION?.trim() || null,
      assets,
      applied: existing?.applied ?? {},
    };
    writeManifest(manifestPath, manifest);
    return resultWith("built", null, dir, contentHash, assets, specs.length);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return resultWith("failed", `渲染失败：${message}`.slice(0, 300), dir, contentHash, [], 0);
  }
}

function parseImages(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function tokenPath(
  token: string,
  paths: {
    flow: string | null;
    secondary: string | null;
    quote: string | null;
  },
): string | null {
  if (token === "flow") return paths.flow;
  if (token === "data") return paths.secondary;
  if (token === "quote") return paths.quote ?? paths.secondary;
  return null;
}

/** 把正文里的 `![说明]({{flow}})`、`{{visual:data}}` 换成真实本地图片路径。 */
export function replaceVisualPlaceholders(
  markdown: string,
  paths: {
    flow: string | null;
    secondary: string | null;
    quote?: string | null;
  },
): string {
  const map = {
    flow: paths.flow,
    secondary: paths.secondary,
    quote: paths.quote ?? paths.secondary,
  };
  let next = markdown.replace(
    /!\[([^\]]*)\]\(\{\{(?:visual:)?(flow|data|quote)\}\}\)/g,
    (whole, alt: string, token: string) => {
      const target = tokenPath(token, map);
      return target ? `![${alt}](${target})` : whole;
    },
  );
  next = next.replace(/\{\{(?:visual:)?(flow|data|quote)\}\}/g, (whole, token: string) => {
    const target = tokenPath(token, map);
    return target ?? whole;
  });
  return next;
}

function ownsPath(value: string, episodePrefix: string): boolean {
  return posixPath(value).startsWith(episodePrefix);
}

export interface ApplyVisualsResult {
  updated: number;
  preserved: number;
}

/**
 * 把生成结果写进各平台文案。
 *
 * - 小红书：`images = [封面, 流程图, 数据/金句]`，第一张同时做封面；
 * - 抖音图文：与小红书同一组 3:4 封面与正文图（ADR-082）；
 * - 公众号：`images = [流程图, 数据/金句]`，封面单独用 2.35:1 的 `cover-wechat.png`；
 * - 正文里的图片占位替换成真实路径，不留 `{{flow}}` / `{{data}}`；
 * - 人工换成自己图片的文案保留原来的 images / coverPath，不硬覆盖。
 */
export function applyVisualsToCopies(
  db: AppDatabase,
  episodeId: string,
  result: VisualBuildResult,
  now: Date = new Date(),
): ApplyVisualsResult {
  if (!result.coverPath && !result.wechatCoverPath) return { updated: 0, preserved: 0 };
  const relativeDir = posixPath(path.relative(repoRoot(), result.dir)).replace(/\/$/, "");
  const dirPrefix = `${relativeDir || posixPath(result.dir).replace(/\/$/, "")}/`;
  const manifestPath = path.join(result.dir, "manifest.json");
  const manifest = readManifest(manifestPath);

  const rows = db
    .select()
    .from(mediaCopies)
    .where(eq(mediaCopies.episodeId, episodeId))
    .all();

  let updated = 0;
  let preserved = 0;
  const applied = { ...(manifest?.applied ?? {}) };
  const nowIso = now.toISOString();

  for (const row of rows) {
    if (row.status === "published" || row.status === "publishing") continue;
    const previous = applied[row.id];
    const currentImages = parseImages(row.images);
    const imagesOwned =
      currentImages.length === 0 ||
      currentImages.every((item) => ownsPath(item, dirPrefix)) ||
      (previous ? JSON.stringify(currentImages) === JSON.stringify(previous.images) : false);
    const coverOwned =
      !row.coverPath ||
      ownsPath(row.coverPath, dirPrefix) ||
      (previous ? row.coverPath === previous.coverPath : false);

    let desiredImages: string[] = [];
    let desiredCover: string | null = null;
    let nextBody = row.body;

    if (row.platform === "xiaohongshu" || row.platform === "douyin") {
      // 抖音图文复用同一组 1080×1440 3:4 封面与正文图（ADR-082）。
      desiredImages = [result.coverPath, result.flowPath, result.secondaryPath].filter(
        (item): item is string => Boolean(item),
      );
      desiredCover = result.coverPath;
    } else if (row.platform === "wechat_mp") {
      desiredImages = [result.flowPath, result.secondaryPath].filter(
        (item): item is string => Boolean(item),
      );
      desiredCover = result.wechatCoverPath ?? result.coverPath;
      nextBody = replaceVisualPlaceholders(
        ensureWechatImageDirectives(row.body),
        { flow: result.flowPath, secondary: result.secondaryPath },
      );
    } else {
      continue;
    }

    if (!imagesOwned || !coverOwned) {
      preserved += 1;
      if (nextBody !== row.body) {
        db.update(mediaCopies)
          .set({ body: nextBody, updatedAt: nowIso })
          .where(eq(mediaCopies.id, row.id))
          .run();
        updated += 1;
      }
      continue;
    }

    const nextImages = JSON.stringify(desiredImages);
    if (
      row.images === nextImages &&
      row.coverPath === desiredCover &&
      row.body === nextBody
    ) {
      applied[row.id] = { images: desiredImages, coverPath: desiredCover };
      continue;
    }

    db.update(mediaCopies)
      .set({
        images: nextImages,
        coverPath: desiredCover,
        ...(nextBody !== row.body ? { body: nextBody } : {}),
        updatedAt: nowIso,
      })
      .where(eq(mediaCopies.id, row.id))
      .run();
    applied[row.id] = { images: desiredImages, coverPath: desiredCover };
    updated += 1;
  }

  if (manifest) {
    writeManifest(manifestPath, { ...manifest, applied });
  }
  return { updated, preserved };
}

/**
 * 读一期内容、生成图片、写回文案。找不到图片时只返回 manual，不抛异常。
 */
export async function generateEpisodeVisuals(
  db: AppDatabase,
  actor: ActorContext,
  episodeId: string,
  options: VisualGenerateOptions = {},
): Promise<VisualBuildResult> {
  const episode = db
    .select()
    .from(mediaEpisodes)
    .where(eq(mediaEpisodes.id, episodeId))
    .get();
  if (!episode || episode.ownerSub !== actor.sub) {
    return failureResult(episodeId, "没有这一期内容，或不属于当前使用者");
  }

  const result = await buildEpisodeVisuals(
    {
      episodeId,
      content: {
        title: episode.title,
        topicText: episode.topicText,
        bodyMarkdown: episode.bodyMarkdown,
      },
    },
    options,
  );

  if (result.status === "built" || result.status === "unchanged") {
    applyVisualsToCopies(db, episodeId, result, options.now);
  }

  if (result.status === "built" || result.status === "failed") {
    const nowIso = (options.now ?? new Date()).toISOString();
    writeAudit(db, {
      actor,
      action: "media.visuals.build",
      targetType: "media_episode",
      targetId: episodeId,
      detail: {
        status: result.status,
        rendered: result.rendered,
        reason: result.reason,
        assets: result.assets.map((asset) => asset.path),
      },
      createdAt: nowIso,
    });
  }

  return result;
}

function skippedResult(episodeId: string, reason: string): VisualBuildResult {
  return resultWith(
    "skipped",
    reason,
    episodeVisualDir(episodeId),
    "",
    [],
    0,
  );
}

function failureResult(episodeId: string, reason: string): VisualBuildResult {
  return resultWith(
    "failed",
    reason.slice(0, 300),
    episodeVisualDir(episodeId),
    "",
    [],
    0,
  );
}

/**
 * 统一入口：显式关闭（false）返回 null；生成器抛异常时转成 failed，
 * 让发布分支按「缺图」降级成 manual，而不是把异常抛给页面。
 */
export async function runEpisodeVisuals(
  generator: EpisodeVisualGenerator | false | undefined,
  db: AppDatabase,
  actor: ActorContext,
  episodeId: string,
  options: VisualGenerateOptions = {},
): Promise<VisualBuildResult | null> {
  if (generator === false) return null;
  const run = generator ?? defaultEpisodeVisualsGenerator;
  try {
    return await run(db, actor, episodeId, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[media] 自动配图失败，按缺图处理：${message}`.slice(0, 320));
    return failureResult(episodeId, `自动配图失败：${message}`);
  }
}

/**
 * 生产路径的默认生成器。
 *
 * 单测运行器（VITEST）里不启动 Chrome：现有单测调用 `prepareCopies` 时不关心图片，
 * 让它们显式注入 runner 或 `visuals: false` 才跑真实渲染。运维需要临时关掉时
 * 设 `MEDIA_VISUALS_DISABLED=1`。
 */
export const defaultEpisodeVisualsGenerator: EpisodeVisualGenerator = async (
  db,
  actor,
  episodeId,
  options = {},
) => {
  if (process.env.MEDIA_VISUALS_DISABLED === "1") {
    return skippedResult(episodeId, "MEDIA_VISUALS_DISABLED=1，已跳过自动配图");
  }
  if (process.env.VITEST && !options.runner) {
    return skippedResult(episodeId, "测试运行器内不启动 Chrome");
  }
  return generateEpisodeVisuals(db, actor, episodeId, options);
};
