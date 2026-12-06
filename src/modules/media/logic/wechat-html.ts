/**
 * 公众号正文的排版渲染（ADR-072）。
 *
 * 公众号编辑器会过滤 class 和外部样式表，粘贴进正文的 HTML 只有内联样式靠得住。
 * 所以这里不引入任何 CSS 文件，标题条、步骤徽标、引用框、勾选框、分隔线全部
 * 用 style 属性写死，桥接和官方 API 共用同一份输出。
 *
 * 输入是 Markdown，输出是可以直接粘进公众号编辑器的 HTML 片段。
 * 只做排版，不改文字；内容风格由 `wechat-article.ts` 的提示词负责。
 */

const ACCENT = "#d9480f";
const ACCENT_DARK = "#b23c0b";
const INK = "#33302e";
const MUTED = "#5f574f";
const SOFT_BG = "#fdf1e8";
const RULE = "#d9cfc6";

const P_STYLE = `margin:0 0 18px;font-size:16px;line-height:1.9;color:${INK};letter-spacing:0.3px;`;
const LEAD_STYLE = `margin:0 0 22px;font-size:17px;line-height:1.9;color:#4a4440;letter-spacing:0.3px;`;
const H2_STYLE = `margin:38px 0 18px;padding-left:12px;border-left:5px solid ${ACCENT};font-size:20px;line-height:1.5;font-weight:700;color:#2b2724;`;
const H3_STYLE = `margin:28px 0 12px;font-size:17px;line-height:1.7;font-weight:700;color:#2b2724;`;
const QUOTE_STYLE = `margin:22px 0;padding:14px 16px;background:${SOFT_BG};border-left:4px solid ${ACCENT};border-radius:4px;color:${MUTED};font-size:15px;line-height:1.85;`;
const LIST_STYLE = "margin:0 0 18px;padding:0;list-style:none;";
const LI_STYLE = `margin:0 0 10px;padding-left:20px;font-size:16px;line-height:1.85;color:${INK};text-indent:-20px;`;
const BULLET =
  `<span style="display:inline-block;width:20px;color:${ACCENT};font-weight:700;text-indent:0;">▪</span>`;
const DIVIDER_STYLE = `margin:30px 0;text-align:center;color:${RULE};font-size:14px;letter-spacing:8px;line-height:1;`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 行内格式：先转义，再还原加粗与行内代码，避免把标记当 HTML 执行。 */
function inline(text: string): string {
  return escapeHtml(text)
    .replace(
      /\*\*(.+?)\*\*/g,
      `<strong style="color:${ACCENT_DARK};font-weight:600;">$1</strong>`,
    )
    .replace(
      /`([^`]+)`/g,
      `<code style="padding:1px 5px;background:#f3ede7;border-radius:3px;font-size:14px;color:#9a3412;">$1</code>`,
    );
}

function stepBadge(label: string): string {
  return (
    `<span style="display:inline-block;padding:1px 10px;margin-right:8px;border-radius:20px;` +
    `background:${ACCENT};color:#ffffff;font-size:13px;font-weight:600;line-height:1.7;vertical-align:2px;">` +
    `${escapeHtml(label)}</span>`
  );
}

/** `第 1 步｜锁定目标岗位` 拆成徽标 + 标题；没有前缀时按普通小标题渲染。 */
function renderH3(text: string): string {
  const match = /^(第\s*\d+\s*步)\s*[｜|:：]\s*(.+)$/.exec(text.trim());
  if (match) {
    return `<h3 style="${H3_STYLE}">${stepBadge(match[1])}${inline(match[2])}</h3>`;
  }
  return `<h3 style="${H3_STYLE}color:${ACCENT_DARK};">${inline(text)}</h3>`;
}

function renderChecklistItem(checked: boolean, text: string): string {
  // 公众号编辑器会删掉没有文字的空 span；用字符本身当勾选框，样式才留得住。
  const box =
    `<span style="display:inline-block;width:20px;color:${ACCENT};font-weight:700;` +
    `font-size:16px;text-indent:0;">${checked ? "■" : "□"}</span>`;
  return `<li style="${LI_STYLE}">${box}${inline(text)}</li>`;
}

function renderListItem(text: string): string {
  return `<li style="${LI_STYLE}">${BULLET}${inline(text)}</li>`;
}

/**
 * Markdown → 公众号内联样式 HTML。
 *
 * 支持的记号就是生成侧会输出的那些：`#`–`###`、`>` 引用、`-` / `- [ ]` 列表、
 * `---` 分隔线、`**加粗**`、行内代码。其余内容一律按段落处理，不丢字。
 */
export function markdownToWechatHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inList = false;
  let inQuote = false;
  let quoteLines: string[] = [];
  let seenParagraph = false;
  let inFence = false;

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };
  const closeQuote = () => {
    if (!inQuote) return;
    const content = quoteLines
      .map((line) => inline(line))
      .join("<br />");
    out.push(`<blockquote style="${QUOTE_STYLE}">${content}</blockquote>`);
    inQuote = false;
    quoteLines = [];
  };
  const closeBlocks = () => {
    closeList();
    closeQuote();
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (/^```/.test(trimmed)) {
      closeBlocks();
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(`<p style="${P_STYLE}font-family:monospace;">${inline(trimmed)}</p>`);
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      closeList();
      inQuote = true;
      quoteLines.push(trimmed.replace(/^>\s?/, ""));
      continue;
    }
    closeQuote();

    if (trimmed === "") {
      closeList();
      continue;
    }

    if (trimmed === "---" || trimmed === "***") {
      closeBlocks();
      out.push(`<p style="${DIVIDER_STYLE}">· · ·</p>`);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      closeList();
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1) {
        out.push(
          `<h1 style="margin:10px 0 24px;font-size:24px;line-height:1.45;font-weight:700;color:#2b2724;">${inline(text)}</h1>`,
        );
      } else if (level === 2) {
        out.push(`<h2 style="${H2_STYLE}">${inline(text)}</h2>`);
      } else {
        out.push(renderH3(text));
      }
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      if (!inList) {
        out.push(`<ul style="${LIST_STYLE}">`);
        inList = true;
      }
      const item = trimmed.replace(/^[-*+]\s+/, "");
      const box = /^\[([ xX])\]\s*/.exec(item);
      if (box) {
        out.push(renderChecklistItem(box[1].toLowerCase() === "x", item.replace(/^\[[ xX]\]\s*/, "")));
      } else {
        out.push(renderListItem(item));
      }
      continue;
    }

    closeList();
    const style = seenParagraph ? P_STYLE : LEAD_STYLE;
    seenParagraph = true;
    out.push(`<p style="${style}">${inline(trimmed)}</p>`);
  }

  closeBlocks();
  return out.join("\n");
}
