/**
 * 出站内容体检（ADR-126）。
 *
 * 所有会离开本系统、发到第三方平台（小红书 / 抖音 / 公众号 / 闲鱼商品描述）
 * 的标题、正文、标签，在落库前与发出前都要过这一层。这是合规过滤，不是改写：
 * - 只移除站外链接、公开链接 / 下载链接整行、微信 / QQ / 二维码 / 引导私聊等
 *   引流内容；
 * - 不增删观点、步骤、数字，不调整段落顺序；
 * - 移除后用空行与标点清理保持可读，不留下空段或连续空行。
 *
 * 词表集中定义在 `DEFAULT_OUTBOUND_SANITIZER_CONFIG`，调用方可覆盖标签表与
 * 扩展联系方式正则，避免各出口各写一份规则、慢慢漂移。
 *
 * 注意：这里刻意不删单独的「公众号」「私信」「链接」这些词。平台内容本身
 * 可能就在讲公众号运营、私信话术或链接结构；只删“微信号：xxx”“公众号：
 * xxx”“私聊我”这类引流用法，避免把正文讲道理的部分误删。
 */

export type OutboundRemovalCategory = "url" | "link-line" | "contact";

export interface OutboundSanitizerConfig {
  /** 整行删除的链接 / 来源标签（后面跟冒号，或标签后直接就是网址）。 */
  linkLineLabels: readonly string[];
  /** 整行删除的联系方式标签（后面跟冒号时生效）。 */
  contactLineLabels: readonly string[];
  /** 裸域名识别用的后缀；集中在这里，避免把 `app.db`、`Node.js` 当网址。 */
  bareDomainTlds: readonly string[];
  /** 内置联系方式 / 引流短语正则（字符串形式，调用时统一加 gi）。 */
  contactPatternSources: readonly string[];
}

/** 默认词表。改这里就是改全站口径；调用方仍可追加自己的规则。 */
export const DEFAULT_OUTBOUND_SANITIZER_CONFIG: OutboundSanitizerConfig = {
  linkLineLabels: [
    "公开链接",
    "原文链接",
    "来源链接",
    "来源地址",
    "下载链接",
    "购买链接",
    "资源链接",
    "网盘链接",
    "站外链接",
    "链接地址",
    "原文地址",
    "网页链接",
    "网址",
    "URL",
    "url",
    "来源需求",
  ],
  contactLineLabels: [
    "微信号",
    "微信",
    "威信",
    "薇信",
    "V信",
    "加V",
    "加v",
    "VX",
    "vx",
    "Vx",
    "WX",
    "wx",
    "QQ号",
    "QQ群",
    "QQ",
    "qq",
    "二维码",
    "扫码",
    "私聊",
    "私信",
  ],
  bareDomainTlds: [
    "com",
    "cn",
    "net",
    "org",
    "io",
    "tv",
    "cc",
    "co",
    "me",
    "xyz",
    "top",
    "vip",
    "life",
    "site",
    "tech",
    "club",
    "shop",
    "link",
    "info",
    "pro",
    "app",
    "dev",
    "ai",
    "so",
    "fm",
    "biz",
    "online",
  ],
  contactPatternSources: [
    // 公众号后台回复「关键词」领取 / 关注公众号 / 公众号：xxx
    "公众号\\s*(?:后台)?回复\\s*[「“\"']?[^\\s」”\"']{1,20}[」”\"']?\\s*(?:获取|领取|下载|拿|得到)",
    "(?:关注|添加)(?:我的)?公众号",
    "公众号\\s*(?:[:：]\\s*[^\\s，。；、！？]{1,30}|后台回复|回复|搜索)",
    "(?:后台)?回复\\s*[「“\"']?[^\\s」”\"']{1,20}[」”\"']?\\s*(?:获取|领取|下载|拿|得到)",
    // 微信号 / 加微信 / 加 V / 加我 / 联系我
    "(?:加|添加)\\s*(?:微信|威信|薇信|V信|vx|VX|Vx|wx|WX|QQ|qq|[Vv](?![A-Za-z]))(?:\\s*[:：]?\\s*[A-Za-z0-9_-]{3,})?",
    "(?:加我|联系我)(?:\\s*(?:私聊|私信|微信|vx|VX|QQ))?",
    "(?:微信|威信|薇信|V信)(?:号|号码)?\\s*[:：]?\\s*[A-Za-z][A-Za-z0-9_-]{4,}",
    // vx / VX / wx / WX：账号；单独的引流词也一并去掉
    "(?<![A-Za-z0-9])(?:vx|VX|Vx|wx|WX)(?![A-Za-z0-9])(?:\\s*[:：]?\\s*[A-Za-z0-9_-]{3,})?",
    // QQ / QQ 号 / QQ 群（保留 QQ音乐 这类正常词）
    "(?:QQ|qq|扣扣)(?:号|群)?\\s*[:：]?\\s*\\d{5,}",
    // 二维码 / 扫码
    "扫码(?:关注|添加|领取|进群|咨询)?|扫描二维码|二维码",
    // 私聊 / 私信引导（保留“不要私信陌生人”这类正常建议）
    "(?:私聊|私信)\\s*(?:我|领取|获取|了解|咨询|回复|进群)|(?:私聊|私信)\\s*[:：]\\s*\\S+",
    // 邮箱也属于站外联系方式
    "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}",
  ],
};

export interface OutboundSanitizeOptions {
  /** 覆盖默认的链接 / 来源整行标签。 */
  linkLineLabels?: readonly string[];
  /** 覆盖默认的联系方式整行标签。 */
  contactLineLabels?: readonly string[];
  /** 覆盖默认的裸域名后缀表。 */
  bareDomainTlds?: readonly string[];
  /** 在内置规则之外追加联系方式 / 引流正则。 */
  extraContactPatterns?: readonly RegExp[];
}

export interface OutboundSanitizeResult {
  /** 过滤后的文本；被删光的行不会留下空段。 */
  text: string;
  /** 被移除的字符数（整行按整行长度计，行内按命中片段长度计）。 */
  removedChars: number;
  /** 本次命中的类别，便于审计按类排查。 */
  categories: OutboundRemovalCategory[];
  /** 被整行删除的行数。 */
  removedLines: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function labelAlternation(labels: readonly string[]): string {
  return labels
    .filter((label) => label.trim().length > 0)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
}

function inlineUrlRegex(): RegExp {
  // 只吃掉网址本体，不吞掉中文标点与右括号，避免把句子一起带走。
  return /(?:https?:\/\/|www\.)[^\s<>"'()[\]，。；、！？）】》]+/gi;
}

function bareDomainRegex(tlds: readonly string[]): RegExp {
  const tldsPattern = tlds.map(escapeRegExp).join("|");
  if (!tldsPattern) return /$^/;
  return new RegExp(
    `(?<![A-Za-z0-9@._-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+(?:${tldsPattern})(?::\\d{2,5})?(?:\\/[^\\s<>"'()[\\]，。；、！？）】》]*)?`,
    "gi",
  );
}

/** 一行去掉命中内容后只剩标点 / Markdown 记号时，视为空行。 */
const PUNCTUATION_ONLY =
  /^[\s\-*+•·>#`~|:：,，。；;、!！?？.。()（）[\]【】{}"'“”‘’…—–]+$/;

/** 这些标签本身就说明是联系方式，后面跟什么都整行删除。 */
const ALWAYS_DROP_CONTACT_LABELS = new Set([
  "微信号",
  "QQ号",
  "QQ群",
  "二维码",
  "扫码",
  "私聊",
  "私信",
]);

/**
 * 过滤一段会发到平台的文本。纯函数，可放心在生成、校验与发布前重复调用。
 */
export function sanitizeOutboundText(
  input: string,
  options: OutboundSanitizeOptions = {},
): OutboundSanitizeResult {
  if (!input) {
    return { text: "", removedChars: 0, categories: [], removedLines: 0 };
  }

  const linkLabels =
    options.linkLineLabels ?? DEFAULT_OUTBOUND_SANITIZER_CONFIG.linkLineLabels;
  const contactLabels =
    options.contactLineLabels ?? DEFAULT_OUTBOUND_SANITIZER_CONFIG.contactLineLabels;
  const tlds = options.bareDomainTlds ?? DEFAULT_OUTBOUND_SANITIZER_CONFIG.bareDomainTlds;

  const linkLabelPattern = labelAlternation(linkLabels);
  const contactLabelPattern = labelAlternation(contactLabels);
  const linkLineRegex = linkLabelPattern
    ? new RegExp(`^(?:[-*+•·]\\s*)?(?:${linkLabelPattern})\\s*[:：]`, "i")
    : null;
  const linkLineOrUrlRegex = linkLabelPattern
    ? new RegExp(
        `^(?:[-*+•·]\\s*)?(?:${linkLabelPattern})\\s+(?:https?:\\/\\/|www\\.)`,
        "i",
      )
    : null;
  const contactLineRegex = contactLabelPattern
    ? new RegExp(
        `^(?:[-*+•·]\\s*)?(${contactLabelPattern})\\s*[:：]\\s*(.*)$`,
        "i",
      )
    : null;
  const contactPatterns = [
    ...DEFAULT_OUTBOUND_SANITIZER_CONFIG.contactPatternSources.map(
      (source) => new RegExp(source, "gi"),
    ),
    ...(options.extraContactPatterns ?? []),
  ];

  let removedChars = 0;
  let removedLines = 0;
  const categories = new Set<OutboundRemovalCategory>();
  const mark = (category: OutboundRemovalCategory, count: number): void => {
    if (count <= 0) return;
    categories.add(category);
    removedChars += count;
  };

  const sourceLines = input.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];

  for (const line of sourceLines) {
    const trimmed = line.trim();

    if (trimmed) {
      if (linkLineRegex?.test(trimmed) || linkLineOrUrlRegex?.test(trimmed)) {
        mark("link-line", line.length);
        removedLines += 1;
        continue;
      }
      if (contactLineRegex) {
        const contactMatch = contactLineRegex.exec(trimmed);
        if (contactMatch) {
          const label = contactMatch[1];
          const rest = contactMatch[2].trim();
          // 「微信：先改昵称」这类正文步骤不要整行删；只有明确是联系方式的
          // 标签、空白行尾，或后面不是中文句子（账号 / 数字）时才整行去掉。
          const looksLikeProse = /[一-鿿]/.test(rest);
          if (ALWAYS_DROP_CONTACT_LABELS.has(label) || !rest || !looksLikeProse) {
            mark("contact", line.length);
            removedLines += 1;
            continue;
          }
        }
      }
    }

    let cleaned = line;

    // Markdown 链接只在指向站外网址时去掉跳转地址；本地图片路径与
    // `{{flow}}` 这类正文占位必须原样保留，否则会破坏配图。
    cleaned = cleaned.replace(
      /\[([^\]]*)\]\(([^)]*)\)/g,
      (match, label: string, target: string) => {
        if (!/^(?:https?:\/\/|\/\/|www\.)/i.test(target.trim())) return match;
        mark("url", match.length - label.length);
        return label;
      },
    );
    cleaned = cleaned.replace(inlineUrlRegex(), (match) => {
      mark("url", match.length);
      return "";
    });
    cleaned = cleaned.replace(bareDomainRegex(tlds), (match) => {
      mark("url", match.length);
      return "";
    });
    for (const pattern of contactPatterns) {
      cleaned = cleaned.replace(pattern, (match) => {
        mark("contact", match.length);
        return "";
      });
    }

    cleaned = cleaned
      .replace(/[ \t]+([，。；、！？：])/g, "$1")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+$/g, "");

    if (trimmed && !cleaned.trim()) {
      removedLines += 1;
      continue;
    }
    if (cleaned.trim() && PUNCTUATION_ONLY.test(cleaned.trim())) {
      removedChars += cleaned.trim().length;
      removedLines += 1;
      continue;
    }
    kept.push(cleaned);
  }

  const text = kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "")
    .trimEnd();

  return {
    text,
    removedChars,
    categories: [...categories],
    removedLines,
  };
}

/** 批量过滤（标签等）；空字符串直接丢弃，避免留下空标签。 */
export function sanitizeOutboundList(
  items: readonly string[],
  options: OutboundSanitizeOptions = {},
): { items: string[]; removedChars: number; categories: OutboundRemovalCategory[] } {
  const kept: string[] = [];
  let removedChars = 0;
  const categories = new Set<OutboundRemovalCategory>();
  for (const item of items) {
    const result = sanitizeOutboundText(item, options);
    removedChars += result.removedChars;
    for (const category of result.categories) categories.add(category);
    const text = result.text.trim();
    if (text) kept.push(text);
  }
  return { items: kept, removedChars, categories: [...categories] };
}
