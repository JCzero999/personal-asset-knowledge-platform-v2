/**
 * 列表与抽屉的「词云筛选」纯函数（item 68）。
 *
 * 词只来自当前列表里真实存在的字段：显式标签（来源 / 频道 / 平台 / 分类 /
 * 状态 / 资产标签等）加上标题与摘要里抽出的领域词。按出现频次决定字号，
 * 不写死词表、不访问外部数据。
 *
 * 多选语义固定为 OR：选中多个词时，条目命中任意一个词就显示。
 * 页面文案与这里保持一致，所有列表共用同一套规则。
 */

/** 列表里参与抽词的最小字段。 */
export interface FilterableTextItem {
  id: string;
  /** 标题 / 主文本；用于抽词与回退匹配。 */
  title: string;
  /** 摘要、来源、说明等补充文本；可空。 */
  text?: string;
  /** 数据里已有的显式标签，例如分类、频道、平台、状态。 */
  tags?: string[];
}

export interface FilterTag {
  /** 归一化后的匹配键（NFKC + 小写）。 */
  key: string;
  /** 展示用写法，保留英文大小写与中文原样。 */
  label: string;
  /** 当前列表里出现的次数。 */
  count: number;
  /** 0–1，用于字号与热力阶。 */
  weight: number;
  /** 1–5，颜色深浅。 */
  heat: number;
}

/** 筛选词云最多展示多少个词。 */
export const FILTER_CLOUD_MAX_WORDS = 20;
/** 列表里出现的词少于这个数时，不展示词云（避免空壳）。 */
export const FILTER_CLOUD_MIN_WORDS = 6;

const CHINESE_RUN = /[一-鿿]+/g;
const LATIN_TOKEN = /[A-Za-z][A-Za-z0-9]*(?:[.\-+][A-Za-z0-9]+)*/g;

/** 领域词优先最长匹配，避免「简历」被拆成「简」「历」。 */
const CHINESE_TERMS = [
  "生成式人工智能",
  "大型语言模型",
  "人工智能",
  "大模型",
  "语言模型",
  "推理模型",
  "多模态",
  "智能体",
  "知识库",
  "知识包",
  "工作流",
  "提示词",
  "数据集",
  "方法论",
  "应届生",
  "应届",
  "毕业生",
  "简历",
  "求职",
  "转行",
  "面试",
  "初筛",
  "招聘",
  "校招",
  "社招",
  "跳槽",
  "岗位",
  "薪资",
  "裁员",
  "实习",
  "试用期",
  "小红书",
  "公众号",
  "视频号",
  "抖音",
  "闲鱼",
  "自媒体",
  "内容",
  "素材",
  "草稿",
  "文案",
  "笔记",
  "文章",
  "视频",
  "图文",
  "模板",
  "结构",
  "线索",
  "需求",
  "订单",
  "收入",
  "成本",
  "交付",
  "客户",
  "买家",
  "商品",
  "资产",
  "评分",
  "归档",
  "热点",
  "雷达",
  "关键词",
  "标签",
  "分类",
  "教程",
  "指南",
  "工具",
  "模型",
  "开源",
  "安全",
  "政策",
  "融资",
  "收购",
].sort((a, b) => b.length - a.length);

const CHINESE_TERM_SET = new Set(CHINESE_TERMS);

const ALIAS_DISPLAY: Record<string, string> = {
  ai: "AI",
  agi: "AGI",
  llm: "LLM",
  genai: "AI",
  人工智能: "AI",
  chatgpt: "ChatGPT",
  gpt: "GPT",
  openai: "OpenAI",
  anthropic: "Anthropic",
  claude: "Claude",
  deepseek: "DeepSeek",
  gemini: "Gemini",
  cursor: "Cursor",
  sora: "Sora",
  nvidia: "英伟达",
  英伟达: "英伟达",
};

const CHINESE_STOPWORDS = new Set([
  "我们",
  "你们",
  "他们",
  "自己",
  "这个",
  "那个",
  "这些",
  "那些",
  "什么",
  "怎么",
  "如何",
  "为何",
  "可以",
  "可能",
  "已经",
  "正在",
  "还是",
  "但是",
  "因为",
  "所以",
  "如果",
  "以及",
  "或者",
  "而且",
  "然后",
  "同时",
  "此外",
  "目前",
  "今天",
  "昨天",
  "明天",
  "最近",
  "最新",
  "首次",
  "正式",
  "相关",
  "进行",
  "实现",
  "能够",
  "需要",
  "应该",
  "由于",
  "对于",
  "关于",
  "通过",
  "表示",
  "认为",
  "显示",
  "消息",
  "据悉",
  "报道",
  "宣布",
  "说明",
  "问题",
  "方式",
  "方法",
  "情况",
  "时候",
  "一个",
  "一种",
  "没有",
  "不是",
  "就是",
  "也是",
  "都是",
  "其中",
  "其他",
  "其它",
  "更多",
  "全部",
  "部分",
  "用户",
  "网友",
  "分享",
  "推荐",
  "喜欢",
  "链接",
  "通知",
  "修改",
  "制作",
  "案例",
  "把手",
  "哪些",
  "一份",
  "个人",
  "分析",
  "现在",
  "这样",
  "那样",
  "真的",
  "非常",
  "特别",
  "发现",
  "朋友",
  "事情",
  "东西",
  "时间",
  "地方",
  "开始",
  "结束",
  "准备",
  "选择",
  "要求",
  "注意",
  "重要",
  "建议",
  "关注",
  "点赞",
  "收藏",
  "评论",
  "转发",
  "博主",
  "标题",
  "封面",
  "平台",
  "产品",
  "功能",
  "更新",
  "上线",
  "应用",
  "接口",
  "市场",
  "合作",
  "竞争",
  "投资",
  "公司",
  "企业",
  "行业",
  "领域",
  "方面",
  "能力",
  "效果",
  "体验",
  "服务",
  "数据",
  "发布",
  "生成",
  "查看",
  "打开",
  "没有",
  "待审核",
  "已通过",
  "已拒绝",
]);

const ENGLISH_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "these",
  "those",
  "you",
  "your",
  "are",
  "was",
  "were",
  "has",
  "have",
  "had",
  "not",
  "but",
  "can",
  "will",
  "would",
  "could",
  "should",
  "about",
  "into",
  "over",
  "than",
  "then",
  "they",
  "them",
  "their",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "how",
  "all",
  "any",
  "new",
]);

const SEGMENTER =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("zh-CN", { granularity: "word" })
    : null;

function isChinese(text: string): boolean {
  return /^[一-鿿]+$/.test(text);
}

function isLatin(text: string): boolean {
  return /^[A-Za-z][A-Za-z0-9.+-]*$/.test(text);
}

function longestDictionaryAt(text: string, index: number): string | null {
  for (const term of CHINESE_TERMS) {
    if (text.startsWith(term, index)) return term;
  }
  return null;
}

function pushChineseToken(out: string[], token: string): void {
  if (token.length < 2 || token.length > 4) return;
  if (CHINESE_STOPWORDS.has(token)) return;
  if (/[的了着吗呢吧啊呀]/.test(token)) return;
  out.push(token);
}

function flushSingles(out: string[], singles: string): void {
  for (let index = 0; index < singles.length; index += 4) {
    const chunk = singles.slice(index, index + 4);
    if (chunk.length >= 2) pushChineseToken(out, chunk);
  }
}

function tokenizeGap(gap: string): string[] {
  const out: string[] = [];
  if (!SEGMENTER) return out;
  let singles = "";
  for (const part of SEGMENTER.segment(gap)) {
    if (!part.isWordLike || !isChinese(part.segment)) {
      flushSingles(out, singles);
      singles = "";
      continue;
    }
    const token = part.segment;
    if (token.length === 1) {
      singles += token;
      continue;
    }
    flushSingles(out, singles);
    singles = "";
    if (token.length <= 4) pushChineseToken(out, token);
    else {
      for (let index = 0; index < token.length; index += 4) {
        pushChineseToken(out, token.slice(index, index + 4));
      }
    }
  }
  flushSingles(out, singles);
  return out;
}

function tokenizeChineseRun(run: string): string[] {
  const out: string[] = [];
  let cursor = 0;
  while (cursor < run.length) {
    const term = longestDictionaryAt(run, cursor);
    if (term) {
      pushChineseToken(out, term);
      cursor += term.length;
      continue;
    }
    let next = -1;
    for (let index = cursor + 1; index < run.length; index += 1) {
      if (longestDictionaryAt(run, index)) {
        next = index;
        break;
      }
    }
    const end = next === -1 ? run.length : next;
    out.push(...tokenizeGap(run.slice(cursor, end)));
    cursor = end;
  }
  return out;
}

/** 从一段文本抽词；保留出现次数，调用方自行计数。 */
export function tokenizeFilterText(text: string): string[] {
  if (!text) return [];
  const normalized = text.normalize("NFKC");
  const out: string[] = [];
  for (const match of normalized.matchAll(LATIN_TOKEN)) {
    const token = match[0];
    if (token.length < 2 || token.length > 20) continue;
    if (ENGLISH_STOPWORDS.has(token.toLowerCase())) continue;
    out.push(token);
  }
  for (const match of normalized.matchAll(CHINESE_RUN)) {
    out.push(...tokenizeChineseRun(match[0]));
  }
  return out;
}

/** 归一化键与展示写法；同义词合并成同一个键。 */
export function canonicalFilterWord(raw: string): { key: string; label: string } | null {
  const text = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const label = ALIAS_DISPLAY[text.toLowerCase()] ?? text;
  const key = label.normalize("NFKC").toLowerCase();
  return key ? { key, label } : null;
}

/** 一个词是否值得进筛选词云。 */
export function isUsefulFilterWord(raw: string): boolean {
  const canonical = canonicalFilterWord(raw);
  if (!canonical) return false;
  const { key, label } = canonical;
  if (/^\d+$/.test(label)) return false;
  // 纯中文数字（八十、两万、三千）不是可筛选的主题词。
  if (/^[零一二三四五六七八九十百千万亿两]+$/.test(label)) return false;
  if (isLatin(label)) {
    return label.length >= 2 && label.length <= 20 && !ENGLISH_STOPWORDS.has(key);
  }
  if (isChinese(label)) {
    if (label.length < 2 || label.length > 4) return false;
    if (CHINESE_STOPWORDS.has(label)) return false;
    if (/[的了着吗呢吧啊呀]/.test(label)) return false;
    return CHINESE_TERM_SET.has(label) || label.length <= 4;
  }
  return false;
}

function bump(map: Map<string, { label: string; count: number }>, raw: string, weight = 1): void {
  if (!isUsefulFilterWord(raw)) return;
  const canonical = canonicalFilterWord(raw);
  if (!canonical) return;
  const current = map.get(canonical.key);
  if (current) {
    current.count += weight;
    return;
  }
  map.set(canonical.key, { label: canonical.label, count: weight });
}

/** 一个条目参与匹配的键集合：显式标签 + 标题 / 补充文本抽出的词。 */
export function buildFilterKeys(item: FilterableTextItem): Set<string> {
  const keys = new Set<string>();
  for (const tag of item.tags ?? []) {
    const canonical = canonicalFilterWord(tag);
    if (canonical) keys.add(canonical.key);
    // 「来源：抖音」这类组合标签也拆开，点「抖音」也能命中。
    for (const token of tokenizeFilterText(tag)) {
      const extra = canonicalFilterWord(token);
      if (extra) keys.add(extra.key);
    }
  }
  for (const token of tokenizeFilterText(item.title)) {
    const canonical = canonicalFilterWord(token);
    if (canonical) keys.add(canonical.key);
  }
  for (const token of tokenizeFilterText(item.text ?? "")) {
    const canonical = canonicalFilterWord(token);
    if (canonical) keys.add(canonical.key);
  }
  return keys;
}

/**
 * 生成筛选词云。频次高的排前面；只出现一次的词在词足够多时不展示。
 */
export function buildFilterCloud(
  items: FilterableTextItem[],
  maxWords = FILTER_CLOUD_MAX_WORDS,
): FilterTag[] {
  const counts = new Map<string, { label: string; count: number }>();

  for (const item of items) {
    // 显式标签给一点加成：分类 / 频道 / 平台 / 状态应稳定出现在词云里。
    const seen = new Set<string>();
    for (const tag of item.tags ?? []) {
      for (const part of [tag, ...tag.split(/[·/|,，、\s]+/)]) {
        const canonical = canonicalFilterWord(part);
        if (!canonical) continue;
        if (!isUsefulFilterWord(part)) continue;
        const dedupe = `${canonical.key}\u0000tag`;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        bump(counts, part, 2);
      }
    }
    for (const token of [...tokenizeFilterText(item.title), ...tokenizeFilterText(item.text ?? "")]) {
      bump(counts, token, 1);
    }
  }

  const all = [...counts.entries()]
    .map(([key, value]) => ({ key, ...value }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"));

  if (all.length === 0) return [];
  // 有足够多的重复词时，丢掉只出现一次的噪声词；否则保留全部。
  const repeated = all.filter((tag) => tag.count >= 2);
  const picked = (repeated.length >= Math.min(4, maxWords) ? repeated : all).slice(0, maxWords);
  const max = picked[0]?.count ?? 1;
  const min = picked[picked.length - 1]?.count ?? 1;
  return picked.map((tag) => {
    const weight = max === min ? 1 : (tag.count - min) / (max - min);
    return {
      ...tag,
      weight: Math.max(0, Math.min(1, weight)),
      heat: 1 + Math.round(Math.max(0, Math.min(1, weight)) * 4),
    };
  });
}

/** 词云选中项的 OR 匹配：没有选中时全部通过。 */
export function matchesFilterKeys(keys: Set<string>, selected: string[]): boolean {
  if (selected.length === 0) return true;
  return selected.some((key) => keys.has(key));
}

/** 根据出现次数给出字号；heat 只影响颜色，字号也随权重变化。 */
export function filterTagFontSize(weight: number): string {
  const safe = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  return `${(12.5 + 9 * safe).toFixed(1)}px`;
}
