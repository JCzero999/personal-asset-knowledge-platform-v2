/**
 * 每期配图的 HTML 模板（自闭环第 3 项，2026-12-07）。
 *
 * 只做「内容 → HTML」，不碰文件系统、不调 Chrome。渲染与落盘在
 * `visuals.ts`，这里保持纯函数，方便单测检查：
 * - 不出现 Markdown 记号（`#` 标题、`**`、`- [ ]`、图片语法）；
 * - 不出现 `□` / `■` / `▪` 这类无意义方框字符；
 * - `<h2>` 最多 2 个（模板实际 0 个，主标题用 h1 / div）。
 *
 * 视觉沿用公众号已有配图的深色底 + 橙色重点，不画装饰性小方框：
 * 流程图用时间线圆点，数据卡用大数字与细分隔线，金句卡用引号与色条。
 */

export const VISUAL_TEMPLATE_VERSION = 1;

export type VisualKind = "cover" | "cover-wechat" | "flow" | "data" | "quote";

export interface VisualContent {
  title: string;
  topicText: string;
  bodyMarkdown: string;
}

export interface FlowStep {
  title: string;
  detail: string;
}

export interface DataPoint {
  value: string;
  label: string;
}

export interface VisualSpec {
  kind: VisualKind;
  width: number;
  height: number;
  html: string;
}

export const VISUAL_SIZES: Record<VisualKind, { width: number; height: number }> = {
  cover: { width: 1080, height: 1440 },
  "cover-wechat": { width: 1080, height: 460 },
  flow: { width: 1080, height: 1620 },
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

const STEP_HEADING =
  /^#{1,6}\s*第\s*[0-9一二三四五六七八九十]+\s*步\s*[｜|:：、,，\-—]?\s*(.*)$/;
const NUMBERED_ITEM = /^\s*\d+[.、)]\s+(.+)$/;
const BULLET_ITEM = /^\s*[-*+]\s+(?:\[[ xX]\]\s*)?(.+)$/;

function pushStep(steps: FlowStep[], step: FlowStep): void {
  if (!step.title) return;
  if (steps.some((item) => item.title === step.title)) return;
  steps.push(step);
}

/**
 * 从正文里抽流程步骤，最多 6 步。
 *
 * 优先级：显式「第 N 步」标题 → 有序列表 → 无序列表 → 自然段。
 * 找不到步骤时用自然段兜底，保证流程图始终有内容，不编造步骤。
 */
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

/**
 * 抽正文里的「数字 + 单位」，最多 4 个；不足 2 个时改用金句卡。
 *
 * 按标点切成短句再取数字附近的文字做标签。早先按整行取标签时，
 * 一段里出现多个数字会得到四条一模一样的说明，数据卡就没有意义了。
 */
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
      label = label
        .replace(LEADING_FILLER, "")
        .replace(/^[的了和与及、｜|]+/, "")
        .trim();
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

/** 从正文里挑一句短话做金句；优先带行动提醒的句子。 */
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

/** 正文图按内容选：有 2 个以上数字就画数据卡，否则画金句卡。 */
export function chooseSecondaryKind(content: VisualContent): "data" | "quote" {
  return extractDataPoints(content.bodyMarkdown).length >= 2 ? "data" : "quote";
}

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
body{font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif;color:#f5f7fb;background:${BACKGROUND};padding:76px 80px 64px;display:flex;flex-direction:column;position:relative}
.grid{position:absolute;inset:0;background-image:${GRID};background-size:72px 72px;mask-image:linear-gradient(180deg,rgba(0,0,0,.9),transparent 78%)}
.top{position:relative;z-index:2;display:flex;align-items:center;justify-content:space-between;color:#8fa2c0;font-size:25px;letter-spacing:1px}
.brand{display:flex;align-items:center;gap:14px;color:#cfe0ff}
.brand b{display:inline-block;width:10px;height:10px;border-radius:50%;background:${ACCENT}}
.page{color:#8fa2c0}
.kicker{position:relative;z-index:2;margin-top:66px;font-size:25px;letter-spacing:5px;color:${ACCENT};font-weight:700}
h1{position:relative;z-index:2;margin-top:16px;line-height:1.18;font-weight:900;letter-spacing:-1px}
.sub{position:relative;z-index:2;margin-top:20px;font-size:29px;line-height:1.55;color:#b9c6dc}
.foot{position:relative;z-index:2;margin-top:auto;display:flex;justify-content:space-between;border-top:1px solid rgba(255,255,255,.14);padding-top:24px;color:#8fa2c0;font-size:25px;letter-spacing:1px}
${options.css ?? ""}
</style></head><body class="${options.bodyClass}"><div class="grid"></div>
<div class="top"><div class="brand"><b></b>JCzero · 简历与求职</div><div class="page">${escapeHtml(options.footerRight)}</div></div>
${options.inner}
<div class="foot"><div>${escapeHtml(options.footerLeft)}</div><div>先做对，再做多</div></div>
</body></html>`;
}

function coverTitleSize(title: string): number {
  if (title.length <= 12) return 104;
  if (title.length <= 20) return 86;
  if (title.length <= 30) return 70;
  return 58;
}

function coverKicker(title: string): string {
  if (/简历|求职|面试/.test(title)) return "简历与求职";
  if (/副业|变现|闲鱼/.test(title)) return "副业与变现";
  if (/小红书|公众号|运营/.test(title)) return "自媒体运营";
  return "一期一图";
}

function renderCover(content: VisualContent, wechat: boolean): string {
  const title = truncate(cleanVisualText(content.title), wechat ? 34 : 56);
  const subtitle = truncate(cleanVisualText(content.topicText), wechat ? 40 : 72);
  const kicker = coverKicker(cleanVisualText(content.title));
  if (wechat) {
    return pageShell({
      height: VISUAL_SIZES["cover-wechat"].height,
      bodyClass: "wechat-cover",
      footerRight: "公众号封面 · 2.35:1",
      footerLeft: "本篇重点",
      css: `
        .wechat-cover{padding-top:56px;padding-bottom:44px}
        .wechat-cover .kicker{margin-top:32px}
        .wechat-cover h1{font-size:48px;max-width:800px}
        .wechat-cover .sub{margin-top:12px;font-size:23px}
        .wechat-cover .foot{padding-top:16px;font-size:21px}
      `,
      inner: `
<div class="kicker">${escapeHtml(kicker)}</div>
<h1>${escapeHtml(title)}</h1>
<div class="sub">${escapeHtml(subtitle)}</div>`,
    });
  }

  const highlights = extractFlowSteps(content.bodyMarkdown)
    .slice(0, 3)
    .map(
      (step, index) => `
  <div class="highlight"><span class="num">${String(index + 1).padStart(2, "0")}</span><span class="text">${escapeHtml(step.title)}</span></div>`,
    )
    .join("");

  return pageShell({
    height: VISUAL_SIZES.cover.height,
    bodyClass: "cover",
    footerRight: "小红书 3:4 · 封面",
    footerLeft: "一次讲清一个动作",
    css: `
      .cover .kicker{margin-top:74px}
      .cover h1{font-size:${coverTitleSize(title)}px;max-width:900px}
      .cover .sub{max-width:820px}
      .cover .rule{position:relative;z-index:2;margin-top:44px;width:120px;height:8px;border-radius:99px;background:${ACCENT}}
      .highlights{position:relative;z-index:2;margin-top:44px;display:flex;flex-direction:column;gap:16px;max-width:860px}
      .highlight{display:flex;align-items:baseline;gap:20px;border-top:1px solid rgba(255,255,255,.13);padding-top:15px}
      .highlight .num{font-size:24px;line-height:1;font-weight:800;color:${ACCENT};letter-spacing:1px}
      .highlight .text{font-size:30px;line-height:1.35;color:#dce6f7;font-weight:600}
    `,
    inner: `
<div class="kicker">${escapeHtml(kicker)}</div>
<h1>${escapeHtml(title)}</h1>
<div class="sub">${escapeHtml(subtitle)}</div>
<div class="rule"></div>
<div class="highlights">${highlights}</div>`,
  });
}

function renderFlow(content: VisualContent): string {
  const steps = extractFlowSteps(content.bodyMarkdown).slice(0, 6);
  const rows = steps
    .map(
      (step, index) => `
  <div class="step">
    <div class="dot">${String(index + 1).padStart(2, "0")}</div>
    <div class="step-body">
      <div class="step-title">${escapeHtml(step.title)}</div>
      ${step.detail ? `<div class="step-detail">${escapeHtml(step.detail)}</div>` : ""}
    </div>
  </div>`,
    )
    .join("");
  const kicker = steps.length > 1 ? `${steps.length} 步流程` : "流程";
  return pageShell({
    height: VISUAL_SIZES.flow.height,
    bodyClass: "flow-page",
    footerRight: `流程图 · ${steps.length || 1} 步`,
    footerLeft: "顺序别乱",
    css: `
      .flow-page .kicker{margin-top:42px}
      .flow-page h1{font-size:58px;max-width:880px}
      .flow{margin-top:40px;display:flex;flex-direction:column;gap:26px}
      .step{display:flex;align-items:flex-start;gap:26px}
      .dot{flex:0 0 94px;width:94px;height:94px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:900;color:#0a0f1e;background:${ACCENT};box-shadow:0 0 0 9px rgba(255,180,95,.12)}
      .step-body{padding-top:4px;max-width:780px}
      .step-title{font-size:38px;line-height:1.25;font-weight:800;color:#f5f7fb}
      .step-detail{margin-top:8px;font-size:27px;line-height:1.5;color:#b9c6dc}
    `,
    inner: `
<div class="kicker">${escapeHtml(kicker)}</div>
<h1>${escapeHtml(truncate(cleanVisualText(content.title), 24))}</h1>
<div class="flow">${rows}</div>`,
  });
}

function renderData(content: VisualContent): string {
  const points = extractDataPoints(content.bodyMarkdown).slice(0, 4);
  const cells = points
    .map(
      (point) => `
  <div class="cell">
    <div class="big">${escapeHtml(point.value)}</div>
    <div class="label">${escapeHtml(point.label)}</div>
  </div>`,
    )
    .join("");
  return pageShell({
    height: VISUAL_SIZES.data.height,
    bodyClass: "data-page",
    footerRight: "重点 · 数字",
    footerLeft: "投之前再看一眼",
    css: `
      .data-page .kicker{margin-top:46px}
      .data-page h1{font-size:62px;max-width:900px}
      .grid4{margin-top:52px;display:grid;grid-template-columns:1fr 1fr;gap:10px 64px}
      .cell{padding:28px 0 26px;border-top:1px solid rgba(255,255,255,.16)}
      .big{font-size:96px;line-height:1;font-weight:900;color:${ACCENT};letter-spacing:-3px}
      .label{margin-top:14px;font-size:27px;line-height:1.45;color:#dce6f7;max-width:400px}
    `,
    inner: `
<div class="kicker">关键数据</div>
<h1>${escapeHtml(truncate(cleanVisualText(content.title), 20))}</h1>
<div class="grid4">${cells}</div>`,
  });
}

function renderQuote(content: VisualContent): string {
  const quote = extractQuote(content.bodyMarkdown, cleanVisualText(content.title));
  return pageShell({
    height: VISUAL_SIZES.quote.height,
    bodyClass: "quote-page",
    footerRight: "提醒 · 一句话",
    footerLeft: "先想结果，再动笔",
    css: `
      .quote-page .kicker{margin-top:46px}
      .mark{margin-top:34px;font-size:132px;line-height:.55;color:rgba(255,180,95,.55);font-family:Georgia,serif}
      .quote{margin-top:26px;font-size:66px;line-height:1.42;font-weight:900;letter-spacing:-1px;max-width:900px}
      .quote-sub{margin-top:36px;padding-left:24px;border-left:5px solid ${ACCENT};font-size:30px;line-height:1.6;color:#b9c6dc;max-width:780px}
    `,
    inner: `
<div class="kicker">这一期的提醒</div>
<div class="mark">“</div>
<div class="quote">${escapeHtml(quote)}</div>
<div class="quote-sub">${escapeHtml(truncate(cleanVisualText(content.topicText), 42))}</div>`,
  });
}

export function renderVisualHtml(kind: VisualKind, content: VisualContent): string {
  switch (kind) {
    case "cover":
      return renderCover(content, false);
    case "cover-wechat":
      return renderCover(content, true);
    case "flow":
      return renderFlow(content);
    case "data":
      return renderData(content);
    case "quote":
      return renderQuote(content);
  }
}

/**
 * 生成这一期的全套图：封面（小红书 3:4）、公众号封面（2.35:1）、
 * 流程图、以及按内容选的数据卡或金句卡。
 */
export function planVisuals(content: VisualContent): VisualSpec[] {
  const secondary = chooseSecondaryKind(content);
  const kinds: VisualKind[] = ["cover", "cover-wechat", "flow", secondary];
  return kinds.map((kind) => ({
    kind,
    ...VISUAL_SIZES[kind],
    html: renderVisualHtml(kind, content),
  }));
}

/** 模板自检：输出的 HTML 不应带 Markdown 记号、方块字符或超过 2 个 h2。 */
export function visualHtmlProblems(html: string): string[] {
  const problems: string[] = [];
  const h2Count = (html.match(/<h2[\s>]/g) ?? []).length;
  if (h2Count > 2) problems.push(`h2 有 ${h2Count} 个，超过 2 个`);
  if (/\*\*/.test(html)) problems.push("残留 ** 加粗记号");
  if (/(^|>)\s*#{1,6}\s+/m.test(html)) problems.push("残留 # 标题记号");
  if (/!\[[^\]]*\]\([^)]*\)/.test(html)) problems.push("残留 Markdown 图片语法");
  if (/\[[ xX]\]/.test(html)) problems.push("残留复选框记号");
  if (/[□■▪☐☑]/.test(html)) problems.push("残留方框或方块字符");
  return problems;
}
