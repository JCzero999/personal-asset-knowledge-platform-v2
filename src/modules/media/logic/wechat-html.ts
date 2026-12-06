/**
 * 公众号正文的排版渲染（ADR-072，2026-12-07 收敛）。
 *
 * 公众号编辑器会过滤 class 和外部样式表，粘贴进正文的 HTML 只有内联样式靠得住。
 * 所以这里不引入任何 CSS 文件，标题条和加粗全部用 style 属性写死，
 * 桥接和官方 API 共用同一份输出。
 *
 * 2026-12-07 的规则：
 * - 正文最多保留 2 个色条小标题；三级标题不再单独成行，改成段首粗体，
 *   让内容按自然段落往下走。
 * - 列表、自查项、引用块都不画符号和底色方框。`□` / `■` / `▪` 这类
 *   装饰方块一个都不留。
 * - 同时导出纯文本版本，给剪贴板的 text/plain 回退用。公众号编辑器看到
 *   剪贴板纯文本里有 `##` / `**` / `- [ ]` 会弹出「检测到 Markdown 语法」，
 *   使用者点「替换格式」会把正文清空，所以纯文本也必须是干净的。
 */

const ACCENT = "#d9480f";
const ACCENT_DARK = "#b23c0b";
const INK = "#33302e";
const MUTED = "#5f574f";

const P_STYLE = `margin:0 0 18px;font-size:16px;line-height:1.9;color:${INK};letter-spacing:0.3px;`;
const LEAD_STYLE = `margin:0 0 22px;font-size:17px;line-height:1.9;color:#4a4440;letter-spacing:0.3px;`;
const H2_STYLE = `margin:36px 0 16px;padding-left:12px;border-left:4px solid ${ACCENT};font-size:20px;line-height:1.5;font-weight:700;color:#2b2724;`;
const H1_STYLE = `margin:10px 0 24px;font-size:24px;line-height:1.45;font-weight:700;color:#2b2724;`;
const QUOTE_P_STYLE = `margin:0 0 18px;font-size:16px;line-height:1.9;color:${MUTED};letter-spacing:0.3px;`;
const LIST_P_STYLE = `margin:0 0 12px;font-size:16px;line-height:1.9;color:${INK};letter-spacing:0.3px;`;
const LEAD_STRONG_STYLE = `color:#2b2724;font-weight:700;`;

/** 正文最多保留 2 个小标题，超出的降为段首粗体。 */
const MAX_HEADINGS = 2;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 行内格式：先转义，再还原加粗；行内代码去掉底色方框，只留文字。 */
function inline(text: string): string {
  return escapeHtml(text)
    .replace(
      /\*\*(.+?)\*\*/g,
      `<strong style="color:${ACCENT_DARK};font-weight:600;">$1</strong>`,
    )
    .replace(/`([^`]+)`/g, "$1");
}

/** 把 `第 1 步｜锁定目标岗位` 这类短标题变成能接在段首的粗体引子。 */
function normalizeLead(text: string): string {
  let lead = text
    .replace(/\s*[｜|]\s*/g, "，")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[：:]\s*$/, "");
  if (!/[。！？!?；;，,]$/.test(lead)) {
    lead += /^第\s*[0-9一二三四五六七八九十]+\s*步/.test(lead) ? "，" : "。";
  }
  return lead;
}

/**
 * Markdown → 公众号内联样式 HTML。
 *
 * 支持的记号就是生成侧会输出的那些：`#`–`###`、`>` 引用、`-` / `- [ ]` 列表、
 * `---` 分隔线、`**加粗**`、行内代码。其余内容一律按段落处理，不丢字。
 * 只做排版，不改文字；内容风格由 `wechat-article.ts` 的提示词负责。
 */
export function markdownToWechatHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inQuote = false;
  let quoteLines: string[] = [];
  let seenParagraph = false;
  let inFence = false;
  let headings = 0;
  let pendingLead: string | null = null;

  const takeLead = (): string => {
    if (!pendingLead) return "";
    const lead = `<strong style="${LEAD_STRONG_STYLE}">${inline(pendingLead)}</strong>`;
    pendingLead = null;
    return `${lead} `;
  };

  const flushLeadAsParagraph = () => {
    if (!pendingLead) return;
    out.push(`<p style="${P_STYLE}"><strong style="${LEAD_STRONG_STYLE}">${inline(pendingLead)}</strong></p>`);
    pendingLead = null;
  };

  const closeQuote = () => {
    if (!inQuote) return;
    flushLeadAsParagraph();
    const content = quoteLines.map((line) => inline(line)).join("<br />");
    out.push(`<p style="${QUOTE_P_STYLE}">${content}</p>`);
    inQuote = false;
    quoteLines = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (/^```/.test(trimmed)) {
      closeQuote();
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      flushLeadAsParagraph();
      out.push(`<p style="${P_STYLE}">${inline(trimmed)}</p>`);
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      inQuote = true;
      quoteLines.push(trimmed.replace(/^>\s?/, ""));
      continue;
    }
    closeQuote();

    if (trimmed === "") continue;

    if (trimmed === "---" || trimmed === "***") {
      // 分隔线也是装饰，跳过，不用圆点凑版式。
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1 && headings < MAX_HEADINGS) {
        flushLeadAsParagraph();
        out.push(`<h2 style="${H1_STYLE}">${inline(text)}</h2>`);
        headings += 1;
      } else if (level === 2 && headings < MAX_HEADINGS) {
        flushLeadAsParagraph();
        out.push(`<h2 style="${H2_STYLE}">${inline(text)}</h2>`);
        headings += 1;
      } else {
        // 超出预算的二级标题和所有三级以下标题都并进下一段，作为段首粗体。
        flushLeadAsParagraph();
        pendingLead = normalizeLead(text);
      }
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      // 列表和自查项都按普通段落渲染：不画圆点，不画方框。
      const item = trimmed.replace(/^[-*+]\s+/, "");
      const text = item.replace(/^\[[ xX]\]\s*/, "");
      out.push(`<p style="${LIST_P_STYLE}">${takeLead()}${inline(text)}</p>`);
      continue;
    }

    const style = seenParagraph ? P_STYLE : LEAD_STYLE;
    seenParagraph = true;
    out.push(`<p style="${style}">${takeLead()}${inline(trimmed)}</p>`);
  }

  closeQuote();
  flushLeadAsParagraph();
  return out.join("\n");
}

/**
 * Markdown → 干净的纯文本，供剪贴板的 text/plain 回退使用。
 *
 * 公众号编辑器会从纯文本里识别 Markdown 并弹出「替换格式」，点了会清空正文；
 * 所以这里把标题号、加粗号、列表号、复选框和方块字符全部去掉。
 */
export function markdownToWechatPlainText(markdown: string): string {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/^```[a-zA-Z]*\s*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*---+\s*$/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([ xX])\]\s*/g, "")
    .replace(/[□■▪☐☑]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 正文是否还残留 Markdown 记号或装饰方块。 */
export function hasWechatMarkdownResidue(text: string): boolean {
  return /(^|\n)\s*#{1,6}\s|\*\*|(^|\n)\s*[-*+]\s+\[[ xX]\]|[□■▪☐☑]/m.test(
    text,
  );
}
