/**
 * 工作台字号偏好（本机持久化）。
 *
 * 字号只改视觉：把 `--fs-scale` 写到 `<html data-font-size>`，CSS 里的
 * `--fs-*` token 乘以这个系数，布局与业务逻辑都不参与。四档对应 16px 基准
 * 的 14 / 16 / 18 / 20px；选择存在 `localStorage`，不写账户表（当前没有
 * 用户级设置表，`settings` 是加密的全局运维配置）。
 *
 * 纯函数与首帧脚本放在一起，组件、layout 与测试共用同一份白名单与键名。
 */

export const FONT_SIZES = ["sm", "md", "lg", "xl"] as const;

export type FontSizeId = (typeof FONT_SIZES)[number];

/** 默认「标准」。 */
export const DEFAULT_FONT_SIZE: FontSizeId = "md";

export const FONT_SIZE_STORAGE_KEY = "pakp.fontSize";

export interface FontSizeMeta {
  readonly id: FontSizeId;
  readonly label: string;
  /** 16px 基准下的等效字号，仅用于说明与测试。 */
  readonly basePx: number;
}

export const FONT_SIZE_META: readonly FontSizeMeta[] = [
  { id: "sm", label: "小", basePx: 14 },
  { id: "md", label: "标准", basePx: 16 },
  { id: "lg", label: "大", basePx: 18 },
  { id: "xl", label: "特大", basePx: 20 },
];

export function isFontSizeId(value: unknown): value is FontSizeId {
  return typeof value === "string" && (FONT_SIZES as readonly string[]).includes(value);
}

/** 任何读到的值先归一化：非法值回落到标准。 */
export function normalizeFontSize(value: unknown): FontSizeId {
  return isFontSizeId(value) ? value : DEFAULT_FONT_SIZE;
}

/** 只读写 `getItem`，方便在 node 测试里注入假 storage。 */
export function readStoredFontSize(
  storage: Pick<Storage, "getItem"> | null | undefined,
): FontSizeId {
  if (!storage) return DEFAULT_FONT_SIZE;
  try {
    return normalizeFontSize(storage.getItem(FONT_SIZE_STORAGE_KEY));
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

/** 把字号写到 `<html data-font-size>` 并持久化；存储不可用时只影响本次会话。 */
export function applyFontSize(id: FontSizeId): void {
  const size = normalizeFontSize(id);
  document.documentElement.setAttribute("data-font-size", size);
  try {
    localStorage.setItem(FONT_SIZE_STORAGE_KEY, size);
  } catch {
    // 隐私模式或存储被禁用：字号仍然立即生效，只是不跨刷新保留。
  }
}

/**
 * 首帧防闪脚本：CSS 生效前同步读 `pakp.fontSize`，非法值回落标准。
 * 与主题脚本分开执行，互不依赖。
 */
export const FONT_SIZE_BOOTSTRAP = `(function(){var K=${JSON.stringify(
  FONT_SIZE_STORAGE_KEY,
)},OK=${JSON.stringify(FONT_SIZES)},D=${JSON.stringify(
  DEFAULT_FONT_SIZE,
)};try{var v=localStorage.getItem(K);document.documentElement.setAttribute("data-font-size",OK.indexOf(v)>=0?v:D);}catch(e){document.documentElement.setAttribute("data-font-size",D);}})();`;
