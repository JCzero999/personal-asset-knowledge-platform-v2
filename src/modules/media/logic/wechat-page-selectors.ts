/**
 * 公众号编辑器弹窗里的按钮 / 图片选择判定（ADR-090）。
 *
 * 生成的浏览器脚本跑在 ego lite 的 Node 运行时里，不能 import 本模块；
 * 桥接生成脚本时用 `wechatPageHelperSource()` 把这里的函数源码注入，
 * 保证线上判定与单测用的是同一份逻辑。
 *
 * 只负责「在已提取的按钮 / 标题数据里挑一个」，不碰 DOM，方便做纯函数测试。
 */

/** 封面裁剪页的确认键文案，按优先级排列。真实页面是「确认」。 */
export const WECHAT_COVER_CONFIRM_LABELS = ["确认", "完成", "确定"] as const;

export interface WechatDialogButton {
  text: string;
  visible: boolean;
  enabled: boolean;
}

/** 按钮文案归一化：去首尾和中间空白，避免「确 认」这类排版差异。 */
export function normalizeWechatButtonText(text: string): string {
  return (text ?? "").replace(/\s+/g, "").trim();
}

/** 「发表 / 发布」永远不自动点，确认类判定里也要显式排除。 */
export function isWechatPublishText(text: string): boolean {
  return /^(发表|发布|立即发表)$/.test(normalizeWechatButtonText(text));
}

/**
 * 从弹窗按钮里挑确认键。
 *
 * 只接受「可见 + 可用 + 文案完全等于确认类标签」的按钮；先按 labels 的
 * 顺序找（确认 > 完成 > 确定），同一文案取第一个。「发表 / 发布」永远排除。
 * 找不到返回 null，由调用方决定跳过还是报 manual。
 */
export function pickWechatConfirmButton(
  buttons: readonly WechatDialogButton[],
  labels: readonly string[] = WECHAT_COVER_CONFIRM_LABELS,
): number | null {
  for (const label of labels) {
    const wanted = normalizeWechatButtonText(label);
    const index = buttons.findIndex((button) => {
      const text = normalizeWechatButtonText(button.text);
      return (
        button.visible &&
        button.enabled &&
        text === wanted &&
        !isWechatPublishText(button.text)
      );
    });
    if (index >= 0) return index;
  }
  return null;
}

/** 去掉图片文件名的扩展名，用于「同名不同扩展名」的兜底匹配。 */
export function stripImageExtension(name: string): string {
  return (name ?? "").trim().replace(/\.[a-z0-9]{1,8}$/i, "");
}

/**
 * 图片库标题匹配：先精确匹配文件名；没有再按去扩展名后的唯一匹配。
 * 多个同名不同扩展名时不猜，返回 -1。
 */
export function pickWechatImageIndex(titles: readonly string[], wanted: string): number {
  const target = (wanted ?? "").trim();
  if (!target) return -1;
  const exact = titles.findIndex((title) => (title ?? "").trim() === target);
  if (exact >= 0) return exact;
  const wantedBase = stripImageExtension(target);
  if (!wantedBase) return -1;
  const loose = titles
    .map((title, index) => ({ index, base: stripImageExtension(title ?? "") }))
    .filter((item) => item.base === wantedBase)
    .map((item) => item.index);
  return loose.length === 1 ? loose[0] : -1;
}

/**
 * 注入到 ego lite 生成脚本里的同一份函数源码。
 * 注意顺序：后面的函数依赖前面的常量和函数，注入时不要再打乱。
 */
export function wechatPageHelperSource(): string {
  return [
    `const WECHAT_COVER_CONFIRM_LABELS = ${JSON.stringify(WECHAT_COVER_CONFIRM_LABELS)};`,
    normalizeWechatButtonText.toString(),
    isWechatPublishText.toString(),
    pickWechatConfirmButton.toString(),
    stripImageExtension.toString(),
    pickWechatImageIndex.toString(),
  ].join("\n");
}
