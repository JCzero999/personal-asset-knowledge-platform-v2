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
  planVisualDeck,
  planVisuals,
  VISUAL_SIZES,
  VISUAL_TEMPLATE_VERSION,
  visualCardProblems,
  visualHtmlProblems,
  type VisualContent,
  type VisualKind,
  type VisualSpec,
} from "./visual-templates";
import {
  createVisualDeckReviewer,
  reviewVisualDeckBlind,
  type VisualDeckReview,
  type VisualDeckReviewer,
} from "./visual-review";
import { ensureWechatImageDirectives } from "./wechat-html";

const execFileAsync = promisify(execFile);

export type VisualStatus =
  | "built"
  | "unchanged"
  | "manual"
  | "failed"
  | "skipped"
  | "needs-source"
  | "needs-review";

export interface VisualAsset {
  kind: VisualKind;
  /** 仓库相对路径（正斜杠），写进媒体文案用。 */
  path: string;
  /** 本机绝对路径，给 Chrome / 桥接用。 */
  absolutePath: string;
  width: number;
  height: number;
}

/** 一张图卡的自检报告：尺寸、标题、要点与文字量，预览和发布门都用它。 */
export interface VisualCardReport {
  kind: VisualKind;
  title: string;
  lines: string[];
  closing: string;
  textChars: number;
  lineCount: number;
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
  /** 每张卡的文字摘要与尺寸；空壳图检查与预览都读它。 */
  cards: VisualCardReport[];
  /** 正文里识别出的可读要点数量。 */
  pointCount: number;
  /** 第三者盲评结果；没有通过时发布流程会停在 needs-review。 */
  review: VisualDeckReview | null;
  /** 可以发到图文的竖图，按封面、观点、论据、应用、总结排序。 */
  contentPaths: string[];
}

interface VisualManifest {
  episodeId: string;
  contentHash: string;
  templateVersion: number;
  builtAt: string;
  chromeVersion: string | null;
  assets: VisualAsset[];
  /** 每张卡的文字摘要与尺寸；旧版清单没有这一项。 */
  cards?: VisualCardReport[];
  pointCount?: number;
  review?: VisualDeckReview;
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
  /** 第三者盲评；不传时用确定性盲评。生产路径会注入可选的模型复核。 */
  reviewer?: VisualDeckReviewer;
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

export function contentAssets(assets: VisualAsset[]): VisualAsset[] {
  return assets.filter((asset) => asset.kind !== "cover-wechat");
}

function pickAssets(assets: VisualAsset[]): Pick<
  VisualBuildResult,
  "coverPath" | "wechatCoverPath" | "flowPath" | "secondaryPath" | "contentPaths"
> {
  const find = (kind: VisualKind) => assets.find((asset) => asset.kind === kind)?.path ?? null;
  const content = contentAssets(assets).map((asset) => asset.path);
  const contentWithoutCover = content.filter((item) => item !== find("cover"));
  return {
    coverPath: find("cover"),
    wechatCoverPath: find("cover-wechat") ?? find("cover"),
    // 旧字段保留给公众号占位和外部调用：第一张内容卡当「流程图」，第二张当「数据卡」。
    flowPath: contentWithoutCover[0] ?? null,
    secondaryPath: contentWithoutCover[1] ?? null,
    contentPaths: content,
  };
}

/** 由规划好的卡片与渲染后的实际尺寸生成自检报告。 */
function cardReports(
  specs: VisualSpec[],
  sizes: Map<string, { width: number; height: number }>,
): VisualCardReport[] {
  return specs.map((spec) => {
    const actual = sizes.get(spec.kind);
    const lines = spec.card.lines.slice();
    return {
      kind: spec.kind,
      title: spec.card.title,
      lines,
      closing: spec.card.closing,
      textChars:
        spec.card.title.length +
        lines.reduce((sum, line) => sum + line.length, 0) +
        spec.card.closing.length,
      lineCount: lines.length,
      width: actual?.width ?? spec.width,
      height: actual?.height ?? spec.height,
    };
  });
}

function resultWith(
  status: VisualStatus,
  reason: string | null,
  dir: string,
  contentHash: string,
  assets: VisualAsset[],
  rendered: number,
  options: {
    cards?: VisualCardReport[];
    pointCount?: number;
    review?: VisualDeckReview | null;
  } = {},
): VisualBuildResult {
  return {
    status,
    reason,
    dir,
    contentHash,
    assets,
    rendered,
    cards: options.cards ?? [],
    pointCount: options.pointCount ?? 0,
    review: options.review ?? null,
    ...pickAssets(assets),
  };
}

/**
 * 发布前的最后一道图卡门：没有预览、空壳、没有通过第三者复核、
 * 或者文件缺失，都不允许进入发布流程。
 */
export function visualPreviewProblems(result: VisualBuildResult): string[] {
  const problems: string[] = [];
  if (result.status === "needs-source") {
    return [result.reason ?? "正文要点不足，不能出图"];
  }
  if (result.status === "needs-review") {
    return [result.reason ?? "图卡没有通过第三者复核"];
  }
  if (result.status === "manual" || result.status === "failed") {
    return [result.reason ?? "配图没有生成成功"];
  }
  if (result.status !== "built" && result.status !== "unchanged") {
    return ["配图状态不是可发布的 built / unchanged"];
  }
  if (result.cards.length === 0) {
    problems.push("配图没有预览记录，不能发布");
  }
  if (!result.review || result.review.status !== "passed") {
    problems.push("图卡没有通过第三者盲评，不能发布");
  }
  const contentCards = result.cards.filter(
    (card) => card.kind !== "cover-wechat" && card.kind !== "cover",
  );
  if (contentCards.length < 4) {
    problems.push(`内容卡只有 ${contentCards.length} 张，少于 4 张`);
  }
  for (const card of result.cards) {
    if (card.kind === "cover-wechat") continue;
    if (card.lineCount < 2) {
      problems.push(`${card.kind} 只有 ${card.lineCount} 行要点，可能是空壳图`);
    }
    if (card.textChars < 28) {
      problems.push(`${card.kind} 只有 ${card.textChars} 字，可能是空壳图`);
    }
    if (card.height > 1440) {
      problems.push(`${card.kind} 高度 ${card.height}px，超过 1440px 上限`);
    }
  }
  if (result.contentPaths.length < 5) {
    problems.push(`竖图只有 ${result.contentPaths.length} 张，封面加四张内容卡应为 5 张`);
  }
  for (const asset of result.assets) {
    if (!visualFileExists(asset.path)) {
      problems.push(`配图文件不存在：${asset.path}`);
    }
  }
  return problems;
}

export interface EpisodeVisualPreviewAsset {
  kind: VisualKind;
  /** 文件名，配合预览接口使用。 */
  name: string;
  path: string;
  url: string;
  width: number;
  height: number;
}

/**
 * 页面预览用：读这一期的 manifest，返回缩略图地址与对应要点。
 * 没有预览记录的旧图不返回 ready，发布门会拦住。
 */
export interface EpisodeVisualPreview {
  episodeId: string;
  status: "ready" | "needs-review" | "needs-source" | "none";
  reason: string | null;
  cards: VisualCardReport[];
  review: VisualDeckReview | null;
  assets: EpisodeVisualPreviewAsset[];
}

export function readEpisodeVisualPreview(
  episodeId: string,
  outputRoot = defaultVisualsRoot(),
): EpisodeVisualPreview {
  const dir = episodeVisualDir(episodeId, outputRoot);
  const manifest = readManifest(path.join(dir, "manifest.json"));
  if (!manifest || manifest.assets.length === 0) {
    return {
      episodeId,
      status: "none",
      reason: "还没有配图。生成文案或点重新生成后，这里会出现缩略图和要点。",
      cards: [],
      review: null,
      assets: [],
    };
  }
  const cards = manifest.cards ?? [];
  const review = manifest.review ?? null;
  const assets: EpisodeVisualPreviewAsset[] = manifest.assets.map((asset) => ({
    kind: asset.kind,
    name: path.basename(asset.path),
    path: asset.path,
    url: `/api/admin/media/episodes/${encodeURIComponent(episodeId)}/visuals/${encodeURIComponent(
      path.basename(asset.path),
    )}`,
    width: asset.width,
    height: asset.height,
  }));
  if (cards.length === 0 || !review) {
    return {
      episodeId,
      status: "none",
      reason: "这组图是旧版生成的，没有预览记录；重新生成后才能发布。",
      cards,
      review,
      assets,
    };
  }
  if (review.status !== "passed") {
    return {
      episodeId,
      status: "needs-review",
      reason: review.reason,
      cards,
      review,
      assets,
    };
  }
  return {
    episodeId,
    status: "ready",
    reason: null,
    cards,
    review,
    assets,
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
    existing.assets.every((asset) => visualFileExists(asset.path)) &&
    (existing.cards?.length ?? 0) > 0 &&
    existing.review?.status === "passed"
  ) {
    return resultWith("unchanged", null, dir, contentHash, existing.assets, 0, {
      cards: existing.cards,
      pointCount: existing.pointCount ?? 0,
      review: existing.review,
    });
  }

  // 先看正文够不够画图卡。要点不足时直接 needs-source，不启动 Chrome，
  // 也不写出任何只有标题的图。
  const deck = planVisualDeck(input.content);
  if (deck.status !== "ready") {
    return resultWith("needs-source", deck.reason, dir, contentHash, [], 0, {
      pointCount: deck.pointCount,
    });
  }

  const specs = planVisuals(input.content, deck);
  for (const spec of specs) {
    const problems = [
      ...visualHtmlProblems(spec.html),
      ...visualCardProblems(spec.card),
    ];
    if (problems.length > 0) {
      return resultWith(
        "failed",
        `模板自检没通过：${problems.join("；")}`,
        dir,
        contentHash,
        [],
        0,
        { pointCount: deck.pointCount },
      );
    }
  }

  const runner = options.runner;
  let chromePath: string | null;
  if (options.chromePath !== undefined) {
    chromePath = options.chromePath;
  } else {
    const resolution = resolveChromePath();
    chromePath = resolution.path;
    if (!chromePath) {
      return resultWith("manual", resolution.reason, dir, contentHash, [], 0, {
        pointCount: deck.pointCount,
      });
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
      { pointCount: deck.pointCount },
    );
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
      const allowed = VISUAL_SIZES[spec.kind];
      if (size.width !== allowed.width || size.height !== allowed.height) {
        throw new Error(
          `${fileName} 实际尺寸 ${size.width}×${size.height}，不是 ${allowed.width}×${allowed.height}`,
        );
      }
      if (spec.kind !== "cover-wechat" && size.height > 1440) {
        throw new Error(`${fileName} 高度 ${size.height}px，超过 1440px 上限`);
      }
      sizes.set(spec.kind, size);
    }

    const assets = assetsFromSpecs(dir, specs, sizes, contentHash);
    const cards = cardReports(specs, sizes);
    for (const report of cards) {
      const card = specs.find((spec) => spec.kind === report.kind)?.card;
      if (!card) continue;
      const problems = visualCardProblems(card);
      if (problems.length > 0) {
        throw new Error(`${report.kind} 自检没通过：${problems.join("；")}`);
      }
    }

    // 第三者盲评：只把最终图卡文字交给复核器，不看原正文。
    const reviewer = options.reviewer ?? reviewVisualDeckBlind;
    let review: VisualDeckReview;
    try {
      review = await reviewer(deck.cards);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      review = {
        ...reviewVisualDeckBlind(deck.cards),
        reason: `复核器异常，已退回规则盲评：${message}`.slice(0, 240),
      };
    }

    const manifest: VisualManifest = {
      episodeId: input.episodeId,
      contentHash,
      templateVersion: VISUAL_TEMPLATE_VERSION,
      builtAt: (options.now ?? new Date()).toISOString(),
      chromeVersion: process.env.CHROME_VERSION?.trim() || null,
      assets,
      cards,
      pointCount: deck.pointCount,
      review,
      applied: existing?.applied ?? {},
    };
    // 复核没过也写清单：预览里要能看到「生成了什么、为什么没过」；
    // 状态是 needs-review，发布流程不会放行。
    writeManifest(manifestPath, manifest);

    if (review.status !== "passed") {
      return resultWith(
        "needs-review",
        review.reason,
        dir,
        contentHash,
        assets,
        specs.length,
        { cards, pointCount: deck.pointCount, review },
      );
    }

    return resultWith("built", null, dir, contentHash, assets, specs.length, {
      cards,
      pointCount: deck.pointCount,
      review,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return resultWith(
      "failed",
      `渲染失败：${message}`.slice(0, 300),
      dir,
      contentHash,
      [],
      0,
      { pointCount: deck.pointCount },
    );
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
 * - 小红书 / 抖音图文：`images = [封面, 观点, 论据, 应用, 总结]`，第一张同时做封面；
 * - 公众号：`images = [观点, 论据, 应用, 总结]`，封面单独用 2.35:1 的
 *   `cover-wechat.png`；正文 `{{flow}}` / `{{data}}` 占位分别落到前两张内容卡；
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
  const postCards = result.contentPaths.filter(Boolean);
  const contentCardsWithoutCover = postCards.filter((item) => item !== result.coverPath);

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
      // 抖音图文复用同一组 1080×1440 3:4 封面与四张内容卡（ADR-082）。
      desiredImages = postCards;
      desiredCover = result.coverPath;
    } else if (row.platform === "wechat_mp") {
      desiredImages = contentCardsWithoutCover;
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
    {
      ...options,
      // 生产路径默认把最终图卡交给第三者盲评；没配模型时复核器内部退回规则盲评。
      reviewer: options.reviewer ?? createVisualDeckReviewer(db),
    },
  );

  if (result.status === "built" || result.status === "unchanged") {
    applyVisualsToCopies(db, episodeId, result, options.now);
  }

  if (
    result.status === "built" ||
    result.status === "failed" ||
    result.status === "needs-source" ||
    result.status === "needs-review"
  ) {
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
        pointCount: result.pointCount,
        cards: result.cards.map((card) => ({
          kind: card.kind,
          title: card.title,
          lineCount: card.lineCount,
          textChars: card.textChars,
          width: card.width,
          height: card.height,
        })),
        review: result.review
          ? {
              status: result.review.status,
              score: result.review.score,
              reviewer: result.review.reviewer,
              missing: result.review.missing,
            }
          : null,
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
