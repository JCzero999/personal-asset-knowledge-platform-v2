import { ValidationError } from "@/domain/errors";
import {
  isMediaDivergence,
  type MediaDivergence,
} from "@/lib/media";

/**
 * 内容发散度（ADR-119）。
 *
 * 三档只影响「生成 / 改写文案」这一步：
 * - faithful 不调用模型，在 copy-service 里走 verbatim 路径；
 * - polish 调用模型，但只允许轻改；
 * - creative 沿用原有平台改写提示词。
 *
 * 这里放解析与「轻润色」的共用检查，避免三个平台的生成器各写一份口径。
 */

/** 解析请求里的发散度；没传返回 undefined（沿用旧路径，不硬塞默认值）。 */
export function readDivergence(raw: unknown): MediaDivergence | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (isMediaDivergence(raw)) return raw;
  throw new ValidationError("发散度只能是忠实整理、轻度润色或发散创作", {
    field: "divergence",
  });
}

/** 轻度润色的共用要求；各平台再补自己的长度与格式。 */
export const POLISH_RULES = [
  "这是一次「轻度润色」，不是重写。",
  "必须保留原稿的全部句子、段落、顺序、观点、数字、清单和自查项；不增删段落，不合并句子，不换说法。",
  "只改错别字、标点、重复字和明显不通顺的地方；原稿通顺的句子原样保留。",
  "不要新增原稿没有的数字、案例、经历、引用或平台规则。草稿没写的，不要补。",
  "不要用“不是……而是……”“与其说……不如说……”这类对仗，不要破折号，不要总结升华。",
  "不要新增站外联系方式、二维码或网址链接，也不要引导读者去站外或私聊。",
].join("\n");

export interface PolishLimits {
  /** 允许的最短输出；通常取原稿长度的一半。 */
  minChars: number;
  /** 允许的最长输出；通常是平台正文上限。 */
  maxChars: number;
}

function twoDigitNumbers(text: string): string[] {
  return [...new Set((text.match(/\d+/g) ?? []).filter((item) => item.length >= 2))];
}

/**
 * 轻润色输出的检查：只做「有没有改坏」的底线检查，不按创作稿的排版规则卡。
 *
 * 返回问题列表，空数组表示通过；不通过时调用方退回原稿，绝不把缺要点或
 * 编造数字的稿子发出去。
 */
export function inspectPolishOutput(
  output: string,
  source: string,
  limits: PolishLimits,
): string[] {
  const issues: string[] = [];
  const body = output.trim();

  if (body.length === 0) issues.push("润色后正文为空");
  if (body.length < limits.minChars) {
    issues.push(`正文只有 ${body.length} 字，比原稿删得太多`);
  }
  if (body.length > limits.maxChars) {
    issues.push(`正文 ${body.length} 字，超过平台上限 ${limits.maxChars}`);
  }
  if (/```/.test(body)) issues.push("正文里还有代码块围栏");

  const sourceNumbers = twoDigitNumbers(source);
  const missing = sourceNumbers.filter((item) => !body.includes(item));
  if (missing.length > 0) {
    issues.push(`润色后缺了原稿的数字：${missing.slice(0, 6).join("、")}`);
  }
  const newNumbers = twoDigitNumbers(body).filter((item) => !source.includes(item));
  if (newNumbers.length > 0) {
    issues.push(`润色后出现原稿没有的数字：${newNumbers.slice(0, 6).join("、")}`);
  }

  const sourceSteps = (source.match(/第\s*[0-9一二三四五六七八九十]+\s*步/g) ?? []).length;
  const outputSteps = (body.match(/第\s*[0-9一二三四五六七八九十]+\s*步/g) ?? []).length;
  if (sourceSteps > 0 && outputSteps < sourceSteps) {
    issues.push(`原稿有 ${sourceSteps} 个步骤，润色后只提到 ${outputSteps} 个`);
  }

  return issues;
}
