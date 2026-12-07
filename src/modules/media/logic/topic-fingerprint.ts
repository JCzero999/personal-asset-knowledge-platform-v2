/**
 * 题目指纹：NFKC、小写、去掉空白与标点。
 *
 * 自动装配（ADR-079）与线索自动转需求（ADR-080）共用同一口径，
 * 避免「同一题目」在两个入口算出不同指纹。
 */
export function demandTopicFingerprint(text: string): string {
  const normalized = text.normalize("NFKC").toLowerCase();
  const stripped = normalized.replace(/[\s\p{P}\p{S}]+/gu, "");
  const value = stripped || normalized.replace(/\s+/g, " ").trim();
  return (value || "topic").slice(0, 200);
}
