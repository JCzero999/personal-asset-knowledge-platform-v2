/**
 * 每期配图的卡片模板（自闭环第 3 项，2026-12-11 重做）。
 *
 * 原模板只画「封面 + 超长流程图 + 数据/金句卡」，正文薄时流程图只剩标题和
 * 两个空步骤，读图的人不知道这一期在讲什么。现在改成一套能独立读懂的
 * 图卡：
 * - 每期 3–6 张，一张只讲一个点；
 * - 卡片上方主标题 ≤14 字，中间 2–4 行要点（每行 ≤20 字），底部一句收束；
 * - 理论类固定 观点 → 论据 → 应用 → 总结 四张，加封面最多 5 张；
 * - 正文可读要点少于 3 条时不出图，由调用方标 `needs-source`。
 *
 * 这里仍然只做「内容 → HTML」，不碰文件系统、不调 Chrome。渲染与落盘在
 * `visuals.ts`，保持纯函数方便单测检查：
 * - 不出现 Markdown 记号、方块字符或无意义占位；
 * - 所有正文字号 ≥ 40px（1080 宽）；
 * - 主标题在图片里只出现一次，各卡主标题不重复。
 */

export const VISUAL_TEMPLATE_VERSION = 2;

/** 每期至少要有多少条可读要点才出图。 */
export const VISUAL_MIN_POINTS = 3;

/** 正文要点每行最多多少字。 */
export const VISUAL_LINE_MAX = 20;

/** 内容卡主标题最多多少字。 */
export const VISUAL_TITLE_MAX = 14;

export type ContentVisualKind = "viewpoint" | "evidence" | "application" | "summary";

export const CONTENT_VISUAL_KINDS: readonly ContentVisualKind[] = [
  "viewpoint",
  "evidence",
  "application",
  "summary",
];

/**
 * `flow` / `data` / `quote` 是旧版清单里的图；保留类型是为了还能读旧 manifest、
 * 也避免外部调用方因为联合类型收窄而编译失败。新图不会再生成这三种。
 */
export type VisualKind =
  | "cover"
  | "cover-wechat"
  | "flow"
  | "data"
  | "quote"
  | ContentVisualKind;

export interface VisualContent {
  title: string;
  topicText: string;
  bodyMarkdown: string;
}

export interface VisualCard {
  kind: VisualKind;
  /** 卡片左上角的小标签，例如「观点」「论据」。 */
  kicker: string;
  /** 主标题，≤14 字。 */
  title: string;
  /** 正文要点，2–4 行，每行 ≤20 字。 */
  lines: string[];
  /** 底部一句收束。 */
  closing: string;
}

export interface VisualDeck {
  status: "ready" | "needs-source";
  reason: string | null;
  /** 正文里识别出的可读要点数量。 */
  pointCount: number;
  cards: VisualCard[];
}

export interface VisualSpec {
  kind: VisualKind;
  width: number;
  height: number;
  html: string;
  card: VisualCard;
}

export const VISUAL_SIZES: Record<VisualKind, { width: number; height: number }> = {
  cover: { width: 1080, height: 1440 },
  "cover-wechat": { width: 1080, height: 460 },
  viewpoint: { width: 1080, height: 1440 },
  evidence: { width: 1080, height: 1440 },
  application: { width: 1080, height: 1440 },
  summary: { width: 1080, height: 1440 },
  // 旧版尺寸只给旧清单留兼容，不再由 planVisuals 生成；1620 的超长图已废弃。
  flow: { width: 1080, height: 1440 },
  data: { width: 1080, height: 1080 },
  quote: { width: 1080, height: 1080 },
};

const ACCENT = "#ffb45f";
const GRID =
  "linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px)," +
  "linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px)";
const BACKGROUND =
  "radial-gradient(900px 700px at 82% 14%,rgba(255,176,96,.18),transparent 60%)," +
  "radial-gradient(800px 800px at 8% 92%,rgba(96,165,250,.14),transparent 62%)," +
  "linear-gradient(160deg,#0a0f1e 0%,#111a2e 52%,#0b1220 100%)";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 去掉 Markdown 记号与装饰方块，只留可以画进图里的文字。 */
export function cleanVisualText(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.、)]\s+/gm, "")
    .replace(/[□■▪☐☑]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[，。；：、,.!?！？;:]+$/g, "").trim();
}

function normalizeForCompare(text: string): string {
  return text
    .replace(
      /[\s，。；：、,.!?！？;:""''（）()【】\[\]《》<>—\-·/\\|]+/g,
      "",
    )
    .toLowerCase();
}

/** 「而是 B」「就是 B」和标题 B 是同一句，正文里不该再出现一遍。 */
function sameAsTitle(line: string, title: string): boolean {
  const key = normalizeForCompare(line).replace(/^(而是|就是|这才是|正是)/, "");
  return key === normalizeForCompare(title);
}

// ---------------------------------------------------------------------------
// 正文要点
// ---------------------------------------------------------------------------

export type VisualPointRole = "claim" | "reason" | "action" | "other";

export interface VisualPoint {
  /** 去掉 Markdown 后的完整句子。 */
  text: string;
  /** ≤20 字的短句，用来画进图卡。 */
  short: string;
  role: VisualPointRole;
}

const STEP_HEADING =
  /^#{1,6}\s*第\s*[0-9一二三四五六七八九十]+\s*步\s*[｜|:：、,，\-—]?\s*(.*)$/;
const NUMBERED_ITEM = /^\s*\d+[.、)]\s+(.+)$/;
const BULLET_ITEM = /^\s*[-*+]\s+(?:\[[ xX]\]\s*)?(.+)$/;
const IMAGE_LINE = /^\s*!\[[^\]]*\]\([^)]+\)\s*$/;
const META_LINE = /^(公开链接|生成内容|来源需求|生成时间|使用模型|生成依据)[:：]/;
/** 只当章节名用的小标题，不单独算一条要点；否则会混进图卡正文。 */
const GENERIC_HEADING = new Set([
  "一句话观点",
  "一句话结论",
  "观点",
  "论据",
  "应用",
  "总结",
  "结论",
  "为什么成立",
  "怎么用在手上",
  "一句话带走",
  "正文",
  "开头",
  "结尾",
]);

const ACTION_WORDS =
  /(先|再|然后|把|用|拆|写|跑|做|定|找|交给|留|存|建|验证|检查|开始|今天|明天|下一步|别|不要|需要|控制|压到|补|投|核对|抄|放在|拆成|落到|收口|退回|记下|存成|按顺序)/;
const REASON_WORDS =
  /(因为|所以|才能|只有|如果|就是|不是|而是|说明|意味着|靠|在于|决定|本质|核心|结果|为什么|关键|卡在|问题不在)/;
const CLAIM_WORDS = /(是|不是|要|能|会|应该|必须|目标|结论|一件事|才算|才是)/;

function classifyPoint(text: string): VisualPointRole {
  // 「不是……而是……」「因为」「只有……才」这类是论据；先判论据，
  // 否则动作词（用 / 做 / 拆）会把完整判断误分到应用卡。
  if (REASON_WORDS.test(text) && /(因为|所以|才能|只有|如果|不是.*而是|意味着|靠|在于|本质|核心|问题不在)/.test(text)) {
    return "reason";
  }
  if (ACTION_WORDS.test(text)) return "action";
  if (REASON_WORDS.test(text)) return "reason";
  if (CLAIM_WORDS.test(text)) return "claim";
  return "other";
}

function splitIntoClauses(text: string): string[] {
  return text
    .split(/[，,、；;：:。！？!?]+/)
    .map((part) => stripTrailingPunctuation(cleanVisualText(part)))
    .filter((part) => part.length > 0);
}

/** 把一句话切成 ≤max 字的短行；优先在标点 / 空格处断开，中文硬切兜底。 */
function wrapClause(clause: string, max: number): string[] {
  const clean = stripTrailingPunctuation(clause);
  if (!clean) return [];
  if (clean.length <= max) return [clean];
  const parts: string[] = [];
  let rest = clean;
  while (rest.length > max) {
    let cut = max;
    for (let index = max; index >= Math.max(4, Math.floor(max * 0.6)); index -= 1) {
      if (/[\s·/\\\-—_]/.test(rest[index - 1] ?? "")) {
        cut = index;
        break;
      }
    }
    parts.push(stripTrailingPunctuation(rest.slice(0, cut)));
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(stripTrailingPunctuation(rest));
  return parts.filter(Boolean);
}

/**
 * 太短的从句（「每加一个智能体」「边界清楚」）单独成行会像半句话。
 * 能拼进相邻从句且不超长时先拼起来；拼不进去才保留原样。
 */
function mergeShortClauses(clauses: string[], max: number): string[] {
  const merged: string[] = [];
  for (const clause of clauses) {
    const last = merged[merged.length - 1];
    const canMerge =
      last !== undefined && last.length + 1 + clause.length <= max && (last.length < 8 || clause.length < 8);
    if (canMerge) {
      merged[merged.length - 1] = `${last}，${clause}`;
    } else {
      merged.push(clause);
    }
  }
  return merged;
}

/** 一条要点 → 最多 maxLines 行、每行 ≤max 字。 */
function pointToLines(text: string, max = VISUAL_LINE_MAX, maxLines = 2): string[] {
  const lines: string[] = [];
  for (const clause of mergeShortClauses(splitIntoClauses(text), max)) {
    for (const piece of wrapClause(clause, max)) {
      if (lines.length >= maxLines) return lines;
      if (piece.length >= 4) lines.push(piece);
    }
  }
  if (lines.length === 0) {
    const fallback = stripTrailingPunctuation(cleanVisualText(text));
    if (fallback) lines.push(truncate(fallback, max));
  }
  return lines;
}

function sentenceCandidates(text: string): string[] {
  return text
    .split(/[。！？!?；;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 6);
}

/**
 * 从正文里收集可读要点。优先列表 / 编号 / 「第 N 步」，再从自然段拆句。
 *
 * 生成说明、公开链接、图片行和只剩标点的碎片都不算要点；同一句只留一次。
 */
export function collectVisualPoints(markdown: string): VisualPoint[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const candidates: string[] = [];
  let inFence = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line) continue;
    if (IMAGE_LINE.test(line)) continue;
    if (META_LINE.test(line)) continue;
    if (/^https?:\/\//.test(line)) continue;

    const step = STEP_HEADING.exec(line);
    if (step) {
      const detail = stripTrailingPunctuation(cleanVisualText(step[1] ?? ""));
      if (detail) candidates.push(detail);
      continue;
    }

    const numbered = NUMBERED_ITEM.exec(line);
    if (numbered) {
      candidates.push(numbered[1]);
      continue;
    }

    const bullet = BULLET_ITEM.exec(line);
    if (bullet) {
      candidates.push(bullet[1]);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      // H1 通常是这期标题，已经在封面出现，不再当作正文要点。
      if (heading[1].length === 1) continue;
      const text = heading[2].trim();
      const detailMatch =
        /^(第\s*[0-9一二三四五六七八九十]+\s*步)\s*[｜|:：、,，\-—]?\s*(.*)$/.exec(text);
      const detail = detailMatch ? detailMatch[2] : text;
      if (detail && !GENERIC_HEADING.has(stripTrailingPunctuation(detail))) {
        candidates.push(detail);
      }
      continue;
    }

    if (/^>\s?/.test(line)) {
      candidates.push(line.replace(/^>\s?/, ""));
      continue;
    }

    candidates.push(...sentenceCandidates(line));
  }

  const seen = new Set<string>();
  const points: VisualPoint[] = [];
  for (const raw of candidates) {
    let text = cleanVisualText(raw)
      .replace(/^(自查项|注意事项|提醒|结论|一句话结论)[:：]\s*/, "")
      .replace(/^第\s*[0-9一二三四五六七八九十]+\s*步\s*[｜|:：、,，\-—]?\s*/, "")
      .trim();
    text = stripTrailingPunctuation(text);
    if (!text) continue;
    if (text.length < 6) continue;
    if (META_LINE.test(text) || /^https?:\/\//.test(text)) continue;
    const normalizeKey = normalizeForCompare(text);
    if (normalizeKey.length < 5 || seen.has(normalizeKey)) continue;
    seen.add(normalizeKey);
    const short = pointToLines(text, VISUAL_LINE_MAX, 1)[0] ?? "";
    if (short.length < 4) continue;
    points.push({ text, short, role: classifyPoint(text) });
    if (points.length >= 24) break;
  }
  return points;
}

// ---------------------------------------------------------------------------
// 图卡规划
// ---------------------------------------------------------------------------

/** 从题目 / 主题里取一个 ≤14 字的封面主标题。 */
export function coverCardTitle(content: VisualContent): string {
  const shortFrom = (raw: string): string | null => {
    const clean = cleanVisualText(raw).replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) return null;
    if (clean.length >= 4 && clean.length <= VISUAL_TITLE_MAX) {
      return stripTrailingPunctuation(clean);
    }
    const chunks = clean
      .split(/[：:｜|_，,。.!！?？\s/–—-]+/)
      .map((chunk) => stripTrailingPunctuation(chunk))
      .filter((chunk) => chunk.length >= 4);
    const preferred =
      chunks.find((chunk) => chunk.length >= 6 && chunk.length <= VISUAL_TITLE_MAX) ??
      chunks.find((chunk) => chunk.length <= VISUAL_TITLE_MAX);
    if (preferred) return preferred;
    return truncate(clean, VISUAL_TITLE_MAX);
  };
  return shortFrom(content.topicText) ?? shortFrom(content.title) ?? "这一期";
}

function uniqueTitle(base: string, used: Set<string>, fallback: string): string {
  const clean = stripTrailingPunctuation(base);
  if (clean && !used.has(clean)) return clean;
  if (!used.has(fallback)) return fallback;
  let index = 2;
  while (used.has(`${fallback} ${index}`)) index += 1;
  return `${fallback} ${index}`;
}

interface PoolLine {
  line: string;
  role: VisualPointRole;
}

function buildLinePool(points: VisualPoint[]): PoolLine[] {
  const pool: PoolLine[] = [];
  const seen = new Set<string>();
  for (const point of points) {
    for (const line of pointToLines(point.text, VISUAL_LINE_MAX, 3)) {
      const key = normalizeForCompare(line);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      pool.push({ line, role: point.role });
    }
  }
  return pool;
}

function takeLines(
  pool: PoolLine[],
  used: Set<string>,
  preferred: VisualPointRole[],
  count: number,
  exclude: string[],
): string[] {
  const out: string[] = [];
  const banned = new Set(exclude.map(normalizeForCompare));
  if (count <= 0) return out;
  const add = (line: string): boolean => {
    const key = normalizeForCompare(line);
    if (!key || banned.has(key)) return false;
    if (exclude.some((title) => sameAsTitle(line, title))) return false;
    if (out.some((item) => normalizeForCompare(item) === key)) return false;
    out.push(line);
    return true;
  };
  for (const role of preferred) {
    for (const item of pool) {
      if (item.role !== role || used.has(item.line)) continue;
      if (add(item.line)) used.add(item.line);
      if (out.length >= count) return out;
    }
  }
  for (const item of pool) {
    if (used.has(item.line)) continue;
    if (add(item.line)) used.add(item.line);
    if (out.length >= count) return out;
  }
  // 要点确实不够时允许复用，但同一张卡里不重复同一行。
  for (const item of pool) {
    add(item.line);
    if (out.length >= count) return out;
  }
  return out;
}

function bestClosing(pool: PoolLine[], used: Set<string>, fallbackText: string): string {
  const matches = pool.filter((item) =>
    /(记住|才算|才是|本质|核心|关键|不是|闭环|从今天|一个人|最后|一句)/.test(item.line),
  );
  // 收束句通常出现在正文后半段；从后往前找，优先没用过的。
  const reversed = [...matches].reverse();
  const preferred =
    reversed.find((item) => !used.has(item.line)) ??
    reversed[0] ??
    pool.find((item) => !used.has(item.line));
  const line = stripTrailingPunctuation(preferred?.line ?? fallbackText);
  return truncate(line || "把这一条放进今天的工作里", 38);
}

function fillCardLines(
  lines: string[],
  pool: PoolLine[],
  fallbacks: string[],
  title: string,
  target = 2,
): string[] {
  const out: string[] = [];
  const banned = new Set([normalizeForCompare(title)]);
  const add = (line: string): void => {
    const clean = stripTrailingPunctuation(line);
    const key = normalizeForCompare(clean);
    if (!key || banned.has(key) || sameAsTitle(clean, title)) return;
    if (out.some((item) => normalizeForCompare(item) === key)) return;
    out.push(clean);
  };
  for (const line of lines) add(line);
  for (const line of fallbacks) {
    if (out.length >= target) break;
    add(line);
  }
  for (const item of pool) {
    if (out.length >= target) break;
    add(item.line);
  }
  return out.slice(0, 4);
}

/**
 * 规划这一期的图卡。
 *
 * 正文可读要点少于 3 条时返回 `needs-source`，不生成任何只有标题的图；
 * 够 3 条时固定输出 观点 / 论据 / 应用 / 总结 四张内容卡，再加封面。
 */
export function planVisualDeck(content: VisualContent): VisualDeck {
  const points = collectVisualPoints(content.bodyMarkdown);
  if (points.length < VISUAL_MIN_POINTS) {
    return {
      status: "needs-source",
      reason: `正文只有 ${points.length} 条可读要点，至少 ${VISUAL_MIN_POINTS} 条才能出图。先补正文要点或素材，不要生成只有标题的图。`,
      pointCount: points.length,
      cards: [],
    };
  }

  const pool = buildLinePool(points);
  const used = new Set<string>();
  const coverTitle = coverCardTitle(content);
  const topicLine = stripTrailingPunctuation(cleanVisualText(content.topicText));

  const firstPoolLine = pool[0]?.line ?? coverTitle;
  // 「不是 A，而是 B」先取 B；标题要像一句判断，而不是开场铺垫。
  const contrast = /而是(.+?)(?:[，。；;]|$)/.exec(points[0]?.text ?? "");
  const coreTitleLine = (
    contrast?.[1] ??
    firstPoolLine.replace(/^而是/, "").replace(/^不是[^，。；;]*?而是/, "")
  ).trim();
  const viewpointTitle = uniqueTitle(
    truncate(coreTitleLine || firstPoolLine, VISUAL_TITLE_MAX),
    new Set([coverTitle]),
    "这一期的判断",
  );

  const usedTitles = new Set([coverTitle, viewpointTitle]);
  const evidenceTitle = uniqueTitle(
    `为什么${viewpointTitle}`.length <= VISUAL_TITLE_MAX
      ? `为什么${viewpointTitle}`
      : "为什么成立",
    usedTitles,
    "为什么成立",
  );
  usedTitles.add(evidenceTitle);
  const applicationTitle = uniqueTitle("怎么用在手上", usedTitles, "今天先做");
  usedTitles.add(applicationTitle);
  const summaryTitle = uniqueTitle("一句话带走", usedTitles, "记住这一句");
  usedTitles.add(summaryTitle);

  // 观点卡先放「一句话观点」本身（正文第一条），再补其他判断，
  // 避免把论据 / 应用里剩下的句子硬塞进来。
  const titleKey = normalizeForCompare(viewpointTitle);
  const thesisLines = pointToLines(points[0]?.text ?? "", VISUAL_LINE_MAX, 3).filter((line) => {
    // 「而是 B」和观点卡标题是同一句，正文里再写一遍就是标题重复。
    const key = normalizeForCompare(line).replace(/^(而是|就是|这才是|正是)/, "");
    return key !== titleKey && key !== normalizeForCompare(coverTitle);
  });
  for (const line of thesisLines) used.add(line);
  const viewpointLines = fillCardLines(
    [
      ...thesisLines,
      ...takeLines(pool, used, ["claim", "other"], Math.max(0, 3 - thesisLines.length), [
        coverTitle,
        viewpointTitle,
      ]),
    ],
    pool,
    [topicLine, evidenceTitle],
    viewpointTitle,
    3,
  );
  const evidenceLines = fillCardLines(
    takeLines(pool, used, ["reason", "other"], 4, [evidenceTitle, viewpointTitle]),
    pool,
    [pool[0]?.line ?? topicLine, pool[1]?.line ?? topicLine],
    evidenceTitle,
    4,
  );
  const applicationLines = fillCardLines(
    takeLines(pool, used, ["action", "other"], 4, [applicationTitle]),
    pool,
    [pool.at(-1)?.line ?? topicLine, "从最小闭环开始"],
    applicationTitle,
    4,
  );
  // 总结卡优先取「目标 / 闭环 / 才是」这类收束句；不够时允许复述观点卡，
  // 总结本来就是复述，但同一张卡里不重复。
  const takeawayLines = pool
    .filter((item) => /(闭环|才是|才算|记住|带走|本质|核心|关键|一个人|从今天|最后|一句)/.test(item.line))
    .map((item) => item.line)
    .filter((line) => !used.has(line));
  for (const line of takeawayLines) used.add(line);
  const recapPool: PoolLine[] = [
    ...thesisLines.map((line) => ({ line, role: "claim" as VisualPointRole })),
    ...pool,
  ];
  const summaryLines = fillCardLines(
    takeawayLines,
    recapPool,
    [...thesisLines].reverse(),
    summaryTitle,
    3,
  );
  for (const line of summaryLines) used.add(line);

  const fallbackClosing = bestClosing(pool, used, topicLine || firstPoolLine);
  const punchline = stripTrailingPunctuation(
    pool.filter((item) => /(一个人|记住|才算|才是|最后|带走)/.test(item.line)).at(-1)?.line ?? "",
  );
  const viewpointClosing =
    truncate(stripTrailingPunctuation(takeawayLines[0] ?? ""), 38) || fallbackClosing;
  const summaryClosing =
    punchline && !summaryLines.includes(punchline) ? truncate(punchline, 38) : fallbackClosing;

  const contentCards: VisualCard[] = [
    {
      kind: "viewpoint",
      kicker: "观点 · 一句话核心",
      title: viewpointTitle,
      lines: viewpointLines,
      closing: viewpointClosing,
    },
    {
      kind: "evidence",
      kicker: "论据 · 为什么成立",
      title: evidenceTitle,
      lines: evidenceLines,
      // 论据卡收在观点上：先给理由，再把判断接回来。
      closing:
        viewpointTitle === "这一期的判断"
          ? "理由成立，判断才成立"
          : truncate(`所以，${viewpointTitle}`, 38),
    },
    {
      kind: "application",
      kicker: "应用 · 落到动作",
      title: applicationTitle,
      lines: applicationLines,
      closing: "从今天手上的一个任务开始。",
    },
    {
      kind: "summary",
      kicker: "总结 · 收束",
      title: summaryTitle,
      lines: summaryLines,
      closing: summaryClosing,
    },
  ];

  // 封面把三张内容卡的第一句提上来，单独看封面也知道后面讲什么。
  const coverLines = fillCardLines(
    [
      contentCards[0]!.lines[0] ?? "",
      contentCards[1]!.lines[0] ?? "",
      contentCards[2]!.lines[0] ?? "",
    ].filter(Boolean),
    pool,
    [topicLine, evidenceTitle],
    coverTitle,
  ).slice(0, 3);

  const cover: VisualCard = {
    kind: "cover",
    kicker: coverKicker(content.title),
    title: coverTitle,
    lines: coverLines,
    closing: truncate(
      stripTrailingPunctuation(
        topicLine && topicLine !== coverTitle ? topicLine : summaryClosing,
      ),
      38,
    ),
  };

  const wechatLineCandidate =
    topicLine && topicLine !== coverTitle ? topicLine : firstPoolLine;
  const wechatCover: VisualCard = {
    kind: "cover-wechat",
    kicker: coverKicker(content.title),
    title: coverTitle,
    lines: [
      truncate(
        stripTrailingPunctuation(
          wechatLineCandidate && wechatLineCandidate !== coverTitle
            ? wechatLineCandidate
            : "从最小闭环开始",
        ),
        VISUAL_LINE_MAX,
      ),
    ],
    closing: truncate(summaryClosing, 38),
  };

  const cards: VisualCard[] = [cover, wechatCover, ...contentCards];
  const problems = cards.flatMap((card) =>
    visualCardProblems(card).map((problem) => `${card.kicker}：${problem}`),
  );
  if (problems.length > 0) {
    return {
      status: "needs-source",
      reason: `要点太薄，图卡自检没通过：${problems.join("；")}`,
      pointCount: points.length,
      cards: [],
    };
  }

  return {
    status: "ready",
    reason: null,
    pointCount: points.length,
    cards,
  };
}

/**
 * 单张图卡的自检：空壳图、标题过长、要点不足、行太长、标题重复都会报出来。
 * 渲染前用它挡住空壳图，渲染后用它复核落盘结果。
 */
export function visualCardProblems(card: VisualCard): string[] {
  const problems: string[] = [];
  const isCoverBanner = card.kind === "cover-wechat";
  const isContent = CONTENT_VISUAL_KINDS.includes(card.kind as ContentVisualKind);
  const maxTitle = VISUAL_TITLE_MAX;
  const title = card.title.trim();

  if (!title) {
    problems.push("主标题为空");
  } else if (title.length > maxTitle) {
    problems.push(`主标题 ${title.length} 字，超过 ${maxTitle} 字`);
  }

  const lines = card.lines.map((line) => line.trim()).filter(Boolean);
  const minLines = isCoverBanner ? 1 : 2;
  if (lines.length < minLines) {
    problems.push(`正文要点只有 ${lines.length} 行，少于 ${minLines} 行`);
  }
  if (lines.length > 4) problems.push(`正文要点 ${lines.length} 行，超过 4 行`);
  if (isContent && lines.some((line) => line.length > VISUAL_LINE_MAX)) {
    problems.push(`正文要点有超过 ${VISUAL_LINE_MAX} 字的行`);
  }
  const lineKeys = lines.map(normalizeForCompare);
  if (new Set(lineKeys).size !== lineKeys.length) problems.push("正文要点有重复行");
  if (lineKeys.includes(normalizeForCompare(title))) problems.push("正文要点重复了主标题");

  const closing = card.closing.trim();
  if (!closing) {
    problems.push("底部收束为空");
  } else if (closing.length > 40) {
    problems.push(`底部收束 ${closing.length} 字，超过 40 字`);
  }

  const textChars =
    title.length + lines.reduce((sum, line) => sum + line.length, 0) + closing.length;
  const minChars = isCoverBanner ? 24 : isContent ? 28 : 30;
  if (textChars < minChars) {
    problems.push(`文字量只有 ${textChars} 字，可能是只有标题的空壳图`);
  }

  return problems;
}

/** 卡片正文的可读文本摘要，给报告和预览用。 */
export function visualCardSummary(card: VisualCard): string {
  return [card.title, ...card.lines, card.closing].join(" / ");
}

function coverKicker(title: string): string {
  if (/简历|求职|面试/.test(title)) return "简历与求职";
  if (/副业|变现|闲鱼/.test(title)) return "副业与变现";
  if (/小红书|公众号|运营|自媒体/.test(title)) return "自媒体运营";
  if (/AI|智能体|全栈|开发/.test(title)) return "AI-Native · 个人全栈";
  return "一期一图";
}

// ---------------------------------------------------------------------------
// 旧版抽取函数（保留给外部调用与历史测试；新图卡不再使用）
// ---------------------------------------------------------------------------

export interface FlowStep {
  title: string;
  detail: string;
}

export interface DataPoint {
  value: string;
  label: string;
}

function splitTitleDetail(text: string): FlowStep {
  const clean = cleanVisualText(text);
  if (!clean) return { title: "", detail: "" };
  const separator = clean.search(/[，。；：:]/);
  if (separator >= 4 && separator <= 22) {
    return {
      title: stripTrailingPunctuation(clean.slice(0, separator)),
      detail: truncate(stripTrailingPunctuation(clean.slice(separator + 1)), 54),
    };
  }
  if (clean.length <= 22) return { title: stripTrailingPunctuation(clean), detail: "" };
  return {
    title: truncate(stripTrailingPunctuation(clean.slice(0, 18)), 20),
    detail: truncate(stripTrailingPunctuation(clean.slice(18)), 54),
  };
}

function pushStep(steps: FlowStep[], step: FlowStep): void {
  if (!step.title) return;
  if (steps.some((item) => item.title === step.title)) return;
  steps.push(step);
}

/** 旧版流程图步骤抽取，最多 6 步。保留导出，避免外部调用方编译失败。 */
export function extractFlowSteps(markdown: string): FlowStep[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const steps: FlowStep[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const heading = STEP_HEADING.exec(lines[index].trim());
    if (!heading) continue;
    const fromHeading = splitTitleDetail(heading[1] ?? "");
    let detail = fromHeading.detail;
    if (!detail) {
      for (let next = index + 1; next < lines.length; next += 1) {
        const line = lines[next].trim();
        if (!line) continue;
        if (STEP_HEADING.test(line) || /^#{1,6}\s/.test(line)) break;
        detail = truncate(stripTrailingPunctuation(cleanVisualText(line)), 54);
        break;
      }
    }
    pushStep(steps, { title: fromHeading.title, detail });
    if (steps.length >= 6) return steps;
  }
  if (steps.length >= 2) return steps;

  for (const line of lines) {
    const item = NUMBERED_ITEM.exec(line);
    if (!item) continue;
    pushStep(steps, splitTitleDetail(item[1]));
    if (steps.length >= 6) return steps;
  }
  if (steps.length >= 2) return steps;

  for (const line of lines) {
    const item = BULLET_ITEM.exec(line);
    if (!item) continue;
    pushStep(steps, splitTitleDetail(item[1]));
    if (steps.length >= 6) return steps;
  }
  if (steps.length >= 2) return steps;

  const paragraphs = markdown
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => cleanVisualText(paragraph))
    .filter((paragraph) => paragraph.length >= 6)
    .filter((paragraph) => !/^第\s*[0-9一二三四五六七八九十]+\s*步/.test(paragraph));
  for (const paragraph of paragraphs) {
    pushStep(steps, splitTitleDetail(paragraph));
    if (steps.length >= 6) break;
  }

  if (steps.length === 0) {
    const fallback = splitTitleDetail(markdown);
    pushStep(steps, fallback.title ? fallback : { title: "从这一期开始", detail: "" });
  }
  return steps;
}

const NUMBER_UNIT =
  /(\d+(?:\.\d+)?(?:\s*[–\-~至]\s*\d+(?:\.\d+)?)?)\s*(步|个|页|项|天|分钟|小时|年|次|条|％|%|元|字|倍|张|份|篇|类|行|处|家|位|段)/g;
const CLAUSE_SPLIT = /[。；！？!?；;：:，,\n]+/;
const LEADING_FILLER = /^(用|把|再|先|又|并|且|将|让|使|从|到|为|在|有|要|可|能)+/;

/** 旧版数据点抽取。保留导出，避免外部调用方编译失败。 */
export function extractDataPoints(markdown: string): DataPoint[] {
  const points: DataPoint[] = [];
  const seen = new Set<string>();
  for (const rawClause of markdown.replace(/\r\n/g, "\n").split(CLAUSE_SPLIT)) {
    const clause = cleanVisualText(rawClause);
    if (!clause) continue;
    NUMBER_UNIT.lastIndex = 0;
    let match = NUMBER_UNIT.exec(clause);
    while (match) {
      const value = `${match[1]}${match[2]}`;
      const before = clause.slice(0, match.index).trim();
      const after = clause.slice(match.index + match[0].length).trim();
      let label = after.length >= 2 ? after : before;
      label = label.replace(LEADING_FILLER, "").replace(/^[的了和与及、｜|]+/, "").trim();
      if (label.length < 2) label = clause.replace(match[0], " ").trim();
      label = truncate(stripTrailingPunctuation(label), 24);
      const key = `${value}|${label}`;
      const duplicateLabel = points.some((point) => point.label === label);
      if (label.length >= 2 && !duplicateLabel && !seen.has(key)) {
        seen.add(key);
        points.push({ value, label });
      }
      if (points.length >= 4) return points;
      match = NUMBER_UNIT.exec(clause);
    }
  }
  return points;
}

/** 旧版金句抽取。保留导出，避免外部调用方编译失败。 */
export function extractQuote(markdown: string, fallback: string): string {
  const sentences = markdown
    .replace(/\r\n/g, "\n")
    .split(/[。！？!?；;\n]+/)
    .map((sentence) => cleanVisualText(sentence))
    .filter((sentence) => sentence.length >= 10 && sentence.length <= 48);
  const preferred = sentences.find((sentence) =>
    /先|别|不要|记住|关键|至少|只要|一定|最容易|最后/.test(sentence),
  );
  return truncate(preferred ?? sentences[0] ?? fallback, 48);
}

/** 旧版正文图选择。保留导出，避免外部调用方编译失败。 */
export function chooseSecondaryKind(content: VisualContent): "data" | "quote" {
  return extractDataPoints(content.bodyMarkdown).length >= 2 ? "data" : "quote";
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

function pageShell(options: {
  height: number;
  bodyClass: string;
  inner: string;
  css?: string;
  footerLeft: string;
  footerRight: string;
}): string {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>episode visual</title><style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:${options.height}px;overflow:hidden}
body{font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif;color:#f5f7fb;background:${BACKGROUND};padding:72px 84px 64px;display:flex;flex-direction:column;position:relative}
.grid{position:absolute;inset:0;background-image:${GRID};background-size:72px 72px;mask-image:linear-gradient(180deg,rgba(0,0,0,.9),transparent 78%)}
.top{position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;color:#9fb0cc;font-size:40px;line-height:1.2;letter-spacing:1px}
.brand{display:flex;align-items:center;gap:16px;color:#cfe0ff}
.brand b{display:inline-block;width:12px;height:12px;border-radius:50%;background:${ACCENT}}
.page{color:#9fb0cc;font-size:40px}
.kicker{position:relative;z-index:2;margin-top:44px;font-size:42px;letter-spacing:4px;color:${ACCENT};font-weight:700}
h1{position:relative;z-index:2;margin-top:16px;line-height:1.16;font-weight:900;letter-spacing:-1px}
.sub{position:relative;z-index:2;margin-top:22px;font-size:44px;line-height:1.5;color:#c3d0e4}
.foot{position:relative;z-index:2;margin-top:auto;display:flex;justify-content:space-between;border-top:1px solid rgba(255,255,255,.14);padding-top:22px;color:#9fb0cc;font-size:40px;line-height:1.3;letter-spacing:1px}
${options.css ?? ""}
</style></head><body class="${options.bodyClass}"><div class="grid"></div>
<div class="top"><div class="brand"><b></b>JCzero · 简历与求职</div><div class="page">${escapeHtml(options.footerRight)}</div></div>
${options.inner}
<div class="foot"><div>${escapeHtml(options.footerLeft)}</div><div>先做对，再做多</div></div>
</body></html>`;
}

function titleFontSize(title: string, covered: boolean): number {
  const length = title.length;
  // 1080 宽、左右各 84px 内边距，实际可用约 912px；14 字时最大只能到 64px，
  // 否则标题会折成「最后两个字单独一行」的难看样子。
  if (covered) {
    if (length <= 8) return 92;
    if (length <= 11) return 80;
    return 64;
  }
  if (length <= 5) return 96;
  if (length <= 8) return 88;
  if (length <= 11) return 78;
  return 64;
}

function lineFontSize(count: number, maxLength: number): number {
  const byCount = count <= 2 ? 60 : count === 3 ? 54 : 48;
  // 1080 宽、左右内边距 84、序号 58、间距 24，正文实际可用约 830px。
  // 20 个汉字最多只能用约 41px，否则最后几个字会被挤到下一行。
  const byWidth = Math.floor(820 / Math.max(1, maxLength));
  return Math.max(40, Math.min(byCount, byWidth));
}

function renderContentCard(card: VisualCard, index: number): string {
  const maxLineLength = card.lines.reduce((max, line) => Math.max(max, line.length), 1);
  const lines = card.lines
    .slice(0, 4)
    .map(
      (line, lineIndex) => `
  <div class="line"><span class="idx">${String(lineIndex + 1).padStart(2, "0")}</span><span class="text">${escapeHtml(line)}</span></div>`,
    )
    .join("");
  const label = card.kicker.split(" · ")[0] ?? "图卡";
  return pageShell({
    height: VISUAL_SIZES[card.kind as ContentVisualKind].height,
    bodyClass: `card card-${card.kind}`,
    footerRight: `${label}卡 · ${String(index).padStart(2, "0")}`,
    footerLeft: "一张图讲清一个点",
    css: `
      .card .kicker{margin-top:52px}
      .card h1{font-size:${titleFontSize(card.title, false)}px;max-width:900px}
      .card .lines{margin-top:26px;flex:1;display:flex;flex-direction:column;padding:0}
      .card .line{flex:1;display:flex;align-items:center;gap:24px;border-top:1px solid rgba(255,255,255,.10)}
      .card .line:first-child{border-top:none}
      .card .idx{flex:0 0 58px;font-size:44px;line-height:1.2;font-weight:900;color:${ACCENT};letter-spacing:1px}
      .card .text{font-size:${lineFontSize(card.lines.length, maxLineLength)}px;line-height:1.4;font-weight:600;color:#e8eefb;letter-spacing:.5px}
      .card .closing{margin-top:24px;border-left:8px solid ${ACCENT};padding:18px 0 18px 28px;font-size:44px;line-height:1.5;font-weight:700;color:#dce6f7;max-width:920px}
    `,
    inner: `
<div class="kicker">${escapeHtml(card.kicker)}</div>
<h1>${escapeHtml(card.title)}</h1>
<div class="lines">${lines}</div>
<div class="closing">${escapeHtml(card.closing)}</div>`,
  });
}

function renderCoverCard(card: VisualCard): string {
  const highlights = card.lines
    .slice(0, 3)
    .map(
      (line, index) => `
  <div class="highlight"><span class="num">${String(index + 1).padStart(2, "0")}</span><span class="text">${escapeHtml(line)}</span></div>`,
    )
    .join("");
  return pageShell({
    height: VISUAL_SIZES.cover.height,
    bodyClass: "cover",
    footerRight: "小红书 / 抖音 · 封面",
    footerLeft: "一次讲清一个动作",
    css: `
      .cover .kicker{margin-top:52px}
      .cover h1{font-size:${titleFontSize(card.title, true)}px;max-width:940px}
      .cover .rule{position:relative;z-index:2;margin-top:34px;width:132px;height:10px;border-radius:99px;background:${ACCENT}}
      .highlights{position:relative;z-index:2;flex:1;margin-top:28px;display:flex;flex-direction:column;max-width:920px}
      .highlight{flex:1;display:flex;align-items:center;gap:22px;border-top:1px solid rgba(255,255,255,.13);padding-top:16px}
      .highlight .num{font-size:40px;line-height:1.2;font-weight:900;color:${ACCENT};letter-spacing:1px}
      .highlight .text{font-size:46px;line-height:1.45;color:#e8eefb;font-weight:600}
      .cover .closing{margin-top:24px;padding-left:24px;border-left:8px solid ${ACCENT};font-size:44px;line-height:1.5;color:#dce6f7;font-weight:700;max-width:920px}
    `,
    inner: `
<div class="kicker">${escapeHtml(card.kicker)}</div>
<h1>${escapeHtml(card.title)}</h1>
<div class="rule"></div>
<div class="highlights">${highlights}</div>
<div class="closing">${escapeHtml(card.closing)}</div>`,
  });
}

function renderWechatCoverCard(card: VisualCard): string {
  const sub = card.lines.join(" · ");
  return pageShell({
    height: VISUAL_SIZES["cover-wechat"].height,
    bodyClass: "wechat-cover",
    footerRight: "公众号封面 · 2.35:1",
    footerLeft: "本篇重点",
    css: `
      .wechat-cover{padding-top:48px;padding-bottom:40px}
      .wechat-cover .kicker{margin-top:26px;font-size:40px}
      .wechat-cover h1{font-size:58px;max-width:900px;line-height:1.2}
      .wechat-cover .sub{margin-top:10px;font-size:40px;line-height:1.35;color:#c3d0e4}
      .wechat-cover .foot{padding-top:12px;font-size:40px}
    `,
    inner: `
<div class="kicker">${escapeHtml(card.kicker)}</div>
<h1>${escapeHtml(card.title)}</h1>
<div class="sub">${escapeHtml(sub)}</div>`,
  });
}

function legacyCard(kind: "flow" | "data" | "quote", content: VisualContent): VisualCard {
  const points = collectVisualPoints(content.bodyMarkdown);
  const lines = points.slice(0, 3).map((point) => point.short);
  return {
    kind,
    kicker: kind === "flow" ? "应用 · 步骤" : kind === "data" ? "论据 · 关键数字" : "总结 · 一句话",
    title: truncate(cleanVisualText(content.topicText || content.title), VISUAL_TITLE_MAX),
    lines: lines.length >= 2 ? lines : [lines[0] ?? "从最小闭环开始", "先跑通一条完整路径"],
    closing:
      kind === "quote"
        ? truncate(extractQuote(content.bodyMarkdown, content.title), 38)
        : "把这一条放进今天的工作里。",
  };
}

export function renderVisualHtml(kind: VisualKind, content: VisualContent): string {
  const deck = planVisualDeck(content);
  const card =
    deck.cards.find((item) => item.kind === kind) ??
    (kind === "flow" || kind === "data" || kind === "quote"
      ? legacyCard(kind, content)
      : deck.cards[0] ?? {
          kind,
          kicker: "图卡",
          title: truncate(cleanVisualText(content.topicText || content.title), VISUAL_TITLE_MAX),
          lines: ["先补正文要点", "再生成配图"],
          closing: "只有标题不出图。",
        });
  if (card.kind === "cover") return renderCoverCard(card);
  if (card.kind === "cover-wechat") return renderWechatCoverCard(card);
  const index = CONTENT_VISUAL_KINDS.indexOf(card.kind as ContentVisualKind) + 1;
  return renderContentCard(card, index);
}

/**
 * 生成这一期的全套图：封面（3:4）、公众号封面（2.35:1）与
 * 观点 / 论据 / 应用 / 总结四张内容卡。正文要点不足时返回空数组，
 * 由 `buildEpisodeVisuals` 标 `needs-source`，绝不生成只有标题的图。
 */
export function planVisuals(content: VisualContent, deck = planVisualDeck(content)): VisualSpec[] {
  if (deck.status !== "ready") return [];
  return deck.cards.map((card) => {
    const index = CONTENT_VISUAL_KINDS.indexOf(card.kind as ContentVisualKind) + 1;
    return {
      kind: card.kind,
      ...VISUAL_SIZES[card.kind],
      html:
        card.kind === "cover"
          ? renderCoverCard(card)
          : card.kind === "cover-wechat"
            ? renderWechatCoverCard(card)
            : renderContentCard(card, index),
      card,
    };
  });
}

/** 模板自检：Markdown 记号、方块字符、标题数量与字号下限。 */
export function visualHtmlProblems(html: string): string[] {
  const problems: string[] = [];
  const h2Count = (html.match(/<h2[\s>]/g) ?? []).length;
  if (h2Count > 2) problems.push(`h2 有 ${h2Count} 个，超过 2 个`);
  if (/\*\*/.test(html)) problems.push("残留 ** 加粗记号");
  if (/(^|>)\s*#{1,6}\s+/m.test(html)) problems.push("残留 # 标题记号");
  if (/!\[[^\]]*\]\([^)]*\)/.test(html)) problems.push("残留 Markdown 图片语法");
  if (/\[[ xX]\]/.test(html)) problems.push("残留复选框记号");
  if (/[□■▪☐☑]/.test(html)) problems.push("残留方框或方块字符");
  if (/\{\{/.test(html)) problems.push("残留图片占位符");
  const sizes = [...html.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((match) =>
    Number(match[1]),
  );
  const small = sizes.filter((size) => Number.isFinite(size) && size < 40);
  if (small.length > 0) {
    problems.push(`有 ${small.length} 处字号小于 40px（最小 ${Math.min(...small)}px）`);
  }
  return problems;
}
