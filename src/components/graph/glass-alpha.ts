/**
 * 玻璃卡底色透明度（ADR-033 第 3 条）。
 *
 * 唯一真源是一个 CSS 变量 `--graph-glass-alpha`，写在 `<html>` 上：
 * `--graph-glass-bg` = `color-mix(in srgb, var(--graph-canvas) var(--graph-glass-alpha), transparent)`，
 * 所以 `/graph` 的三张玻璃卡与工作台星系的两张浮动卡同时变化，不需要各自传参。
 *
 * 偏好存 `localStorage["pakp.graph.glassAlpha"]`，是显示偏好、不进 URL、也不进数据库。
 * 首帧不写内联脚本：72% 是 `globals.css` 里 `html` 规则的默认值（必须写在 html 上，
 * 内联样式才压得住；`[data-surface="graph"]` 上的声明会挡掉 html 的内联值），
 * 滑杆挂载后（`ThemeSwitcher` 在图标栏里、每个页面都有）再把存过的值写回去，
 * 因此不会出现「脚本里再存一份颜色」的重复表达。
 */

export const GLASS_ALPHA_STORAGE_KEY = "pakp.graph.glassAlpha";
export const GLASS_ALPHA_DEFAULT = 72;
export const GLASS_ALPHA_MIN = 30;
export const GLASS_ALPHA_MAX = 100;

/** 自定义事件名：同页多个消费方（滑杆、星系卡）靠它保持同步。 */
const GLASS_ALPHA_EVENT = "pakp:graph-glass-alpha";

/** 是否已经读过存储：读一次就缓存，避免每次渲染都碰 localStorage。 */
let cached: number | null = null;

export function clampGlassAlpha(value: unknown): number {
  const parsed =
    typeof value === "number" ? value : Number.parseFloat(typeof value === "string" ? value : "");
  if (!Number.isFinite(parsed)) return GLASS_ALPHA_DEFAULT;
  return Math.min(GLASS_ALPHA_MAX, Math.max(GLASS_ALPHA_MIN, Math.round(parsed)));
}

/** 读当前偏好（浏览器侧）。只碰 `localStorage`，不写 DOM。 */
export function readGlassAlpha(): number {
  if (cached !== null) return cached;
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(GLASS_ALPHA_STORAGE_KEY);
  } catch {
    // 隐私模式或存储被禁用：用默认值，本次会话仍然可调。
  }
  cached = stored === null ? GLASS_ALPHA_DEFAULT : clampGlassAlpha(stored);
  return cached;
}

/** SSR / 首帧快照：与服务端渲染出来的默认值一致，避免水合错位。 */
export function getGlassAlphaServerSnapshot(): number {
  return GLASS_ALPHA_DEFAULT;
}

export interface ApplyGlassAlphaOptions {
  /** 是否写回 localStorage。挂载时回填用 `false`，用户拖动用 `true`。 */
  readonly persist?: boolean;
}

/**
 * 把透明度写到 `<html>` 的 `--graph-glass-alpha`（带 `%`），可选持久化。
 * 值变化时派发自定义事件，订阅方（滑杆）据此重读快照。
 */
export function applyGlassAlpha(value: unknown, options: ApplyGlassAlphaOptions = {}): number {
  const next = clampGlassAlpha(value);
  const changed = cached !== next;
  cached = next;

  document.documentElement.style.setProperty("--graph-glass-alpha", `${next}%`);

  if (options.persist) {
    try {
      window.localStorage.setItem(GLASS_ALPHA_STORAGE_KEY, String(next));
    } catch {
      // 存储不可用：本次会话内仍然生效，只是刷新后回到默认值。
    }
  }

  if (changed) window.dispatchEvent(new Event(GLASS_ALPHA_EVENT));
  return next;
}

export function subscribeGlassAlpha(onChange: () => void): () => void {
  window.addEventListener(GLASS_ALPHA_EVENT, onChange);
  return () => window.removeEventListener(GLASS_ALPHA_EVENT, onChange);
}
