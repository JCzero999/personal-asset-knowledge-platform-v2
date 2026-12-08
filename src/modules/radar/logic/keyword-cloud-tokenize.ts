/**
 * 词云抽词与同义合并（ADR-106）。
 *
 * 输入是公开标题 / 摘要 / 需求题目，输出候选词。规则：
 * - 中文：领域词典优先做最长匹配，剩余片段用 `Intl.Segmenter` 分词；
 *   相邻单字（如「初」「筛」）合并成 2–4 字词；停用词与人名丢弃。
 * - 英文：保留 2–20 字符的工具 / 模型名（GPT-5、Claude、Sora 等），
 *   大小写变体在归一化阶段合并。
 * - 同义合并：人工智能 → AI、找工作 → 求职、chatgpt → ChatGPT 等。
 *
 * 这里不读数据库、不调模型，纯函数便于单测。
 */

const CHINESE_RUN = /[一-鿿]+/g;
const LATIN_TOKEN = /[A-Za-z][A-Za-z0-9]*(?:[.\-+][A-Za-z0-9]+)*/g;

/** 归一化后仍保留的领域词；按长度降序最长匹配。 */
const CHINESE_TERMS = [
  "生成式人工智能",
  "大型语言模型",
  "具身智能",
  "自动驾驶",
  "数据中心",
  "多模态",
  "智能体",
  "开源模型",
  "语言模型",
  "推理模型",
  "世界模型",
  "人工智能",
  "大模型",
  "算力",
  "芯片",
  "服务器",
  "论文",
  "基准",
  "评测",
  "数据集",
  "微调",
  "蒸馏",
  "简历",
  "求职",
  "转行",
  "面试",
  "应届",
  "招聘",
  "校招",
  "社招",
  "跳槽",
  "岗位",
  "薪资",
  "裁员",
  "离职",
  "入职",
  "实习",
  "试用期",
  "毕业生",
  "政策",
  "监管",
  "立法",
  "法案",
  "合规",
  "白皮书",
  "工信部",
  "网信办",
  "商务部",
  "国务院",
  "欧盟",
  "国会",
  "反垄断",
  "版权",
  "隐私",
  "备案",
  "许可证",
  "融资",
  "收购",
  "诉讼",
  "估值",
  "上市",
  "发布会",
  "事故",
  "争议",
  "初筛",
  "方法论",
  "提示词",
  "工作流",
  "教程",
  "指南",
].sort((a, b) => b.length - a.length);

const CHINESE_TERM_SET = new Set(CHINESE_TERMS);

/**
 * 同义 / 大小写归一化。键是小写形式，值是可展示的规范写法。
 * 中文同义词也在这里合并（人工智能 → AI），避免同一概念占两个词。
 */
const ALIAS_DISPLAY: Record<string, string> = {
  ai: "AI",
  agi: "AGI",
  llm: "LLM",
  genai: "AI",
  "生成式ai": "AI",
  人工智能: "AI",
  生成式人工智能: "AI",
  找工作: "求职",
  求职者: "求职",
  求职季: "求职",
  chatgpt: "ChatGPT",
  gpt: "GPT",
  "gpt-4": "GPT-4",
  gpt4: "GPT-4",
  "gpt-4o": "GPT-4o",
  gpt4o: "GPT-4o",
  "gpt-5": "GPT-5",
  gpt5: "GPT-5",
  openai: "OpenAI",
  anthropic: "Anthropic",
  claude: "Claude",
  sora: "Sora",
  deepseek: "DeepSeek",
  gemini: "Gemini",
  copilot: "Copilot",
  cursor: "Cursor",
  midjourney: "Midjourney",
  llama: "Llama",
  qwen: "Qwen",
  kimi: "Kimi",
  grok: "Grok",
  perplexity: "Perplexity",
  nvidia: "英伟达",
  英伟达: "英伟达",
  豆包: "豆包",
};

/** 中文停用词：连接词、泛化词与页面噪声。 */
const CHINESE_STOPWORDS = new Set([
  "我们",
  "你们",
  "他们",
  "它们",
  "自己",
  "大家",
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
  "据报",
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
  "就被",
  "这家",
  "那家",
  "本轮",
  "上述",
  "以下",
  "以上",
  "其中",
  "其他",
  "其它",
  "更多",
  "全部",
  "部分",
  "用户",
  "网友",
  "喜欢",
  "觉得",
  "知道",
  "看到",
  "想要",
  "分享",
  "推荐",
  "现在",
  "一样",
  "这样",
  "那样",
  "真的",
  "非常",
  "特别",
  "感觉",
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
  "手把手",
  "把手",
  "关注",
  "点赞",
  "收藏",
  "评论",
  "转发",
  "博主",
  "笔记",
  "标题",
  "封面",
  "内容",
  "视频",
  "直播",
  "平台",
  "产品",
  "功能",
  "更新",
  "发布",
  "上线",
  "工具",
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
]);

/** 常见人名：公开标题里出现很多，但对选题词云没价值。 */
const PERSON_NAMES = new Set([
  "马斯克",
  "奥特曼",
  "山姆奥特曼",
  "黄仁勋",
  "扎克伯格",
  "李飞飞",
  "吴恩达",
  "梁文锋",
  "杨植麟",
  "王小川",
  "周鸿祎",
  "雷军",
  "李彦宏",
  "任正非",
  "张一鸣",
  "王兴",
]);

/** 英文停用词：只过滤真正的语法词，保留所有工具 / 模型名。 */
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
  "top",
  "day",
  "week",
  "year",
]);

const SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });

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
  if (CHINESE_STOPWORDS.has(token) || PERSON_NAMES.has(token)) return;
  // 以单字虚词结尾的碎词（例如「的就」「而被」）不收。
  if (/[的了着吗呢吧啊呀]/.test(token)) return;
  out.push(token);
}

/** 把一段连续单字按最多 4 字合并；不足 2 字丢弃。 */
function flushSingles(out: string[], singles: string): void {
  for (let index = 0; index < singles.length; index += 4) {
    const chunk = singles.slice(index, index + 4);
    if (chunk.length >= 2) pushChineseToken(out, chunk);
  }
}

function tokenizeGap(gap: string): string[] {
  const out: string[] = [];
  let singles = "";
  for (const part of SEGMENTER.segment(gap)) {
    if (!part.isWordLike) {
      flushSingles(out, singles);
      singles = "";
      continue;
    }
    const token = part.segment;
    if (!isChinese(token)) {
      flushSingles(out, singles);
      singles = "";
      continue;
    }
    if (token.length === 1) {
      singles += token;
      continue;
    }
    flushSingles(out, singles);
    singles = "";
    if (token.length <= 4) {
      pushChineseToken(out, token);
    } else {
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

/**
 * 从一段公开文本抽词。标题与摘要都走同一套规则；调用方决定频次权重。
 * 返回的 token 未去重，保留出现次数。
 */
export function tokenizeKeywordText(text: string): string[] {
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

/** 归一化键：NFKC + 小写；同义词先映射成规范写法。 */
export function canonicalizeKeyword(raw: string): { word: string; key: string } | null {
  const text = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const display = ALIAS_DISPLAY[text.toLowerCase()] ?? text;
  const key = display.normalize("NFKC").toLowerCase();
  if (!key) return null;
  return { word: display, key };
}

/** 判断一个候选词是否值得进词云（长度、停用词、人名、纯数字）。 */
export function isUsefulKeyword(raw: string): boolean {
  const canonical = canonicalizeKeyword(raw);
  if (!canonical) return false;
  const { word, key } = canonical;
  if (/^\d+$/.test(word)) return false;
  if (isLatin(word)) {
    return word.length >= 2 && word.length <= 20 && !ENGLISH_STOPWORDS.has(key);
  }
  if (isChinese(word)) {
    if (word.length < 2 || word.length > 4) return false;
    if (CHINESE_STOPWORDS.has(word) || PERSON_NAMES.has(word)) return false;
    if (/[的了着吗呢吧啊呀]/.test(word)) return false;
    return true;
  }
  return CHINESE_TERM_SET.has(word);
}

/** 测试与规则分类共用：领域词是否在中文词典里。 */
export function isKnownChineseTerm(word: string): boolean {
  return CHINESE_TERM_SET.has(word);
}
