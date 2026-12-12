/**
 * 发布桥接的「自主找元素」层（ADR-123）。
 *
 * ego lite 的生成脚本是一段独立字符串，跑在浏览器进程里，拿不到桥接进程的
 * 模块。所以这里同时提供两份东西：
 *
 * 1. 纯函数（normalizeLabel / textMatchScore / bestMatchIndex /
 *    evaluatePublishSignals）：服务端可以直接 import 做单元测试；
 * 2. `publishAgentSource()`：把同一批纯函数序列化进生成脚本，再加一层
 *    Node 侧的「观察 → 找 → 操作 → 验证 → 重试」循环。
 *
 * 找元素顺序固定为：文案 / 语义 → role / aria → CSS 候选 → 兜底文本相似度。
 * 每步最多 3 轮；每轮先处理遮挡与权限层、滚动、等待渲染，再重新观察。
 * 页面结构变化只让这一步失败，不直接终止整条渠道。
 */

/** 发布已提交、但平台没给可判定信号时写进发布记录的固定前缀。 */
export const PUBLISH_UNKNOWN_PREFIX = "结果未知（待确认）";

export function isPublishUnknownNote(text: string | null | undefined): boolean {
  return typeof text === "string" && text.trim().startsWith(PUBLISH_UNKNOWN_PREFIX);
}

/** 文案归一化：去空白、常见标点与大小写，只留可比较的字符。 */
export function normalizeLabel(value: unknown): string {
  return String(value ?? "")
    .replace(/[\s ]+/g, "")
    .replace(/[：:，,。.、；;！!？?"'“”‘’（）()【】\[\]《》<>「」『』·\-—_/\\|]/g, "")
    .toLowerCase();
}

/**
 * 文案相似度：完全相等 1；包含关系 0.9 / 0.72；否则按二元组重合度给分。
 * 只用于排序与阈值判断，不做模糊的语义猜测。
 */
export function textMatchScore(candidate: unknown, target: unknown): number {
  const a = normalizeLabel(candidate);
  const b = normalizeLabel(target);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b)) return b.length >= 4 ? 0.9 : 0.72;
  if (b.includes(a)) return a.length >= 4 ? 0.75 : 0.55;
  if (b.length < 2 || a.length < 2) return 0;
  const grams = new Set<string>();
  for (let index = 0; index < b.length - 1; index += 1) grams.add(b.slice(index, index + 2));
  let hits = 0;
  for (const gram of grams) if (a.includes(gram)) hits += 1;
  const overlap = grams.size === 0 ? 0 : hits / grams.size;
  return Math.min(0.6, 0.3 + overlap * 0.3);
}

/** 在一组候选文案里挑最像目标的那个；低于阈值返回 null。 */
export function bestMatchIndex(
  labels: string[],
  targets: string[],
  minScore = 0.35,
): { index: number; score: number } | null {
  let best: { index: number; score: number } | null = null;
  for (let index = 0; index < labels.length; index += 1) {
    for (const target of targets) {
      const score = textMatchScore(labels[index], target);
      if (!best || score > best.score) best = { index, score };
    }
  }
  return best && best.score >= minScore ? best : null;
}

export interface PublishSignalInput {
  href: string;
  text: string;
  title: string;
  /** 内容管理 / 作品页的 URL 正则（字符串）。 */
  managePattern?: string;
}

export interface PublishSignalState {
  toast: boolean;
  urlMoved: boolean;
  listed: boolean;
  failure: boolean;
  verdict: "published" | "pending" | "none" | "failed";
}

/**
 * 发布结果的多信号判定（ADR-123）。
 *
 * 成功只认三类真实信号：成功 toast / 文案、URL 到内容管理或成功页、
 * 内容管理列表里出现同标题。失败文案单独识别。三者都没有时返回
 * pending / none，由调用方在超时后记「结果未知」，不猜成功也不猜失败。
 */
export function evaluatePublishSignals(input: PublishSignalInput): PublishSignalState {
  const href = String(input.href ?? "");
  const text = String(input.text ?? "");
  const title = String(input.title ?? "").trim();
  const failure = /发布失败|上传失败|发布不成功|投稿失败|内容违规|审核不通过|请完善|请填写作品标题/.test(
    text,
  );
  const toast =
    !failure &&
    /发布成功|作品发布成功|发布完成|提交成功|笔记发布成功/.test(text);
  let urlMoved = false;
  if (input.managePattern) {
    try {
      urlMoved = new RegExp(input.managePattern, "i").test(href);
    } catch {
      urlMoved = false;
    }
  }
  const needle = normalizeLabel(title).slice(0, 24);
  const listed =
    needle.length >= 2 && normalizeLabel(text).includes(needle);
  const verdict: PublishSignalState["verdict"] = failure
    ? "failed"
    : toast || (urlMoved && listed)
      ? "published"
      : urlMoved || listed
        ? "pending"
        : "none";
  return { toast, urlMoved, listed, failure, verdict };
}

/** 失败时写给记录 / 抛给调用方的一段可复查说明。 */
export function describeStepFailure(
  step: string,
  attempts: { round?: number; strategy?: string | null; ok?: boolean; reason?: string | null }[],
  snapshotPath?: string | null,
): string {
  const tried = attempts
    .map((item) => {
      const bits = [item.strategy ?? "未命中", item.ok ? "已操作" : item.reason ?? "失败"];
      return `第${item.round ?? "?"}轮:${bits.join("/")}`;
    })
    .join("；");
  const tail = snapshotPath ? `；页面快照：${snapshotPath}` : "";
  return `${step}失败（试过：${tried || "无可用策略"}）${tail}`;
}

/* ------------------------------------------------------------------ */
/* 生成脚本里的浏览器侧源码                                             */
/* ------------------------------------------------------------------ */

function browserFindSource(): string {
  return `(spec) => {
  const normalizeLabel = ${normalizeLabel.toString()};
  const textMatchScore = ${textMatchScore.toString()};
  const bestMatchIndex = ${bestMatchIndex.toString()};
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity || "1") > 0;
  };
  const enabled = (el) => !(el && (el.disabled === true || el.getAttribute("aria-disabled") === "true" || /disabled/.test(String(el.className || ""))));
  const rawLabel = (el) => [
    el.getAttribute && el.getAttribute("aria-label"),
    el.getAttribute && el.getAttribute("title"),
    el.getAttribute && el.getAttribute("placeholder"),
    el.getAttribute && el.getAttribute("data-placeholder"),
    el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? el.value : "",
    el.innerText,
    el.textContent && el.textContent.length < 120 ? el.textContent : "",
  ].filter(Boolean).join(" ").replace(/\\s+/g, " ").trim();
  const roleOf = (el) => {
    const explicit = el.getAttribute && el.getAttribute("role");
    if (explicit) return String(explicit).toLowerCase();
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && el.getAttribute("href")) return "link";
    if (tag === "input") return el.type === "file" ? "file" : "textbox";
    if (tag === "textarea") return "textbox";
    if (el.isContentEditable) return "textbox";
    return tag;
  };
  const kind = spec.kind || "click";
  let selector;
  if (kind === "fill") selector = 'input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=hidden]),textarea,[contenteditable="true"]';
  else if (kind === "file") selector = 'input[type=file]';
  else if (kind === "click") selector = 'a,button,[role="button"],[role="tab"],[role="link"],[role="menuitem"],li,label,div[class*="tab"],div[class*="btn"],span[class*="btn"],[class*="creator-tab"],[class*="upload"]';
  else selector = 'a,button,input,textarea,select,[role="button"],[role="tab"],[role="link"],[contenteditable="true"],label,li,div[class*="tab"],div[class*="btn"],span[class*="btn"],[class*="upload"]';
  let nodes = [];
  try { nodes = Array.from(document.querySelectorAll(selector)); } catch (error) { nodes = []; }
  // 叶子元素优先：父容器也带同一段文字时，点 / 填真正的子元素更稳。
  nodes = nodes
    .filter((el) => kind === "file" || visible(el))
    .filter((el) => spec.allowDisabled === true || kind === "file" || enabled(el))
    .sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length);
  const unique = [];
  const seen = new Set();
  for (const el of nodes) if (!seen.has(el)) { seen.add(el); unique.push(el); }
  const strategies = [];
  const hitText = (pool, targets, min, strategyName) => {
    const labels = pool.map(rawLabel);
    const hit = bestMatchIndex(labels, targets, min);
    if (!hit) { strategies.push(strategyName + ":未命中"); return null; }
    strategies.push(strategyName + ":" + labels[hit.index].slice(0, 40));
    return { el: pool[hit.index], score: hit.score, label: labels[hit.index] };
  };
  const describe = (el) => ({
    tag: el.tagName,
    role: roleOf(el),
    label: rawLabel(el).slice(0, 100),
    className: String(el.className || "").slice(0, 80),
  });
  const act = (el, strategy, score) => {
    if (!el) return { ok: false, reason: "匹配到空元素", strategies };
    if (spec.kind === "file") {
      const inputs = Array.from(document.querySelectorAll("input[type=file]"));
      const imageIndex = inputs.findIndex((item) => /image|jpg|jpeg|png|webp/i.test(item.accept || ""));
      const videoOnly = (accept) => /video|\.mp4|\.mov|\.avi|\.mkv|\.flv|\.wmv|\.webm|\.m4v/i.test(accept || "") && !/image|jpg|jpeg|png|webp/i.test(accept || "");
      const anyIndex = inputs.length === 1 && !videoOnly(inputs[0].accept) ? 0 : -1;
      return {
        ok: imageIndex >= 0 || anyIndex >= 0,
        strategy: "file-input",
        fileIndex: imageIndex >= 0 ? imageIndex : anyIndex,
        count: inputs.length,
        accepts: inputs.map((item) => item.accept || ""),
        reason: imageIndex >= 0 || anyIndex >= 0 ? null : "没有可用的 file input",
        strategies,
      };
    }
    if (kind === "fill") {
      const value = String(spec.value == null ? "" : spec.value);
      el.scrollIntoView({ block: "center", inline: "center" });
      let length = 0;
      if (el.isContentEditable || (el.getAttribute && el.getAttribute("contenteditable") === "true")) {
        el.focus();
        try {
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          selection.removeAllRanges();
          selection.addRange(range);
        } catch (error) {}
        let inserted = false;
        try { inserted = document.execCommand("insertText", false, value); } catch (error) {}
        if (!inserted) el.innerText = value;
        try {
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        } catch (error) {}
        length = (el.innerText || "").trim().length;
      } else {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
        el.focus();
        if (descriptor && descriptor.set) descriptor.set.call(el, value);
        else el.value = value;
        try {
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        } catch (error) {}
        length = String(el.value || "").length;
      }
      return { ok: length > 0, strategy, score, valueLength: length, element: describe(el), strategies };
    }
    if (kind === "find") {
      return { ok: true, strategy, score, element: describe(el), strategies };
    }
    const clickable = (el.closest && el.closest('a,button,[role="button"],[role="tab"],li')) || el;
    if (!enabled(clickable)) return { ok: false, reason: "元素不可点（disabled）", element: describe(el), strategies };
    try { clickable.scrollIntoView({ block: "center", inline: "center" }); } catch (error) {}
    try {
      clickable.click();
    } catch (error) {
      try {
        clickable.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
      } catch (inner) {
        return { ok: false, reason: "点击失败：" + String(inner).slice(0, 100), element: describe(el), strategies };
      }
    }
    return { ok: true, strategy, score, element: describe(clickable), strategies };
  };

  if (kind === "file") return act(unique[0] || document.createElement("input"), "file-input", 1);

  const exact = spec.exact === true;
  if (spec.texts && spec.texts.length) {
    const found = hitText(unique, spec.texts, exact ? 0.999 : spec.textMin || 0.6, "text");
    if (found) return act(found.el, "text", found.score);
  }
  if (spec.roles && spec.roles.length) {
    const wanted = spec.roles.map((role) => String(role).toLowerCase());
    const rolePool = unique.filter((el) => wanted.includes(roleOf(el)));
    if (rolePool.length && spec.texts && spec.texts.length) {
      const found = hitText(rolePool, spec.texts, 0.5, "role+name");
      if (found) return act(found.el, "role+name", found.score);
    } else if (rolePool.length) {
      strategies.push("role:" + roleOf(rolePool[0]));
      return act(rolePool[0], "role", 0.5);
    }
    strategies.push("role:未命中");
  }
  if (spec.css && spec.css.length) {
    for (const candidate of spec.css) {
      let matches = [];
      try { matches = Array.from(document.querySelectorAll(candidate)); } catch (error) { matches = []; }
      const el = matches.find((item) => kind === "file" || (visible(item) && enabled(item)));
      if (el) { strategies.push("css:" + candidate); return act(el, "css:" + candidate, 1); }
      strategies.push("css:" + candidate + ":未命中");
    }
  }
  if (spec.texts && spec.texts.length) {
    const found = hitText(unique, spec.texts, exact ? 0.999 : spec.fallbackMin || 0.35, "fallback");
    if (found) return act(found.el, "fallback", found.score);
  }
  return {
    ok: false,
    reason: "没有匹配的元素",
    strategies,
    poolSize: unique.length,
    sample: unique.slice(0, 8).map((el) => rawLabel(el).slice(0, 50)),
  };
}`;
}

function browserVerifySource(): string {
  return `(verify) => {
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const text = document.body ? document.body.innerText || "" : "";
  const checks = {};
  let ok = true;
  if (verify.selector) {
    let found = false;
    try { found = Array.from(document.querySelectorAll(verify.selector)).some(visible); } catch (error) {}
    checks.selector = found;
    if (!found) ok = false;
  }
  if (verify.textIncludes) {
    const found = text.includes(String(verify.textIncludes));
    checks.textIncludes = found;
    if (!found) ok = false;
  }
  if (verify.textAny) {
    const found = verify.textAny.some((item) => text.includes(String(item)));
    checks.textAny = found;
    if (!found) ok = false;
  }
  if (verify.fileInput) {
    const found = document.querySelectorAll('input[type=file]').length > 0;
    checks.fileInput = found;
    if (!found) ok = false;
  }
  if (verify.inputContains) {
    const needle = String(verify.inputContains);
    const found = Array.from(document.querySelectorAll("input,textarea")).some((el) => String(el.value || "").includes(needle));
    checks.inputContains = found;
    if (!found) ok = false;
  }
  if (verify.editableMinLen != null) {
    const min = Number(verify.editableMinLen) || 0;
    const found = Array.from(document.querySelectorAll('[contenteditable="true"]')).filter(visible).some((el) => (el.innerText || "").trim().length >= min);
    checks.editableMinLen = found;
    if (!found) ok = false;
  }
  if (verify.imageCountMin != null) {
    const min = Number(verify.imageCountMin) || 0;
    const found = Array.from(document.querySelectorAll("img")).filter((el) => visible(el) && /^(blob:|data:|https?:)/.test(el.currentSrc || el.src || "")).length >= min;
    checks.imageCountMin = found;
    if (!found) ok = false;
  }
  return { ok, checks, reason: ok ? "预期变化已出现" : "预期变化还没出现" };
}`;
}

function browserOverlaySource(): string {
  return `() => {
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const overlays = Array.from(document.querySelectorAll('[role="dialog"],[class*="modal"],[class*="dialog"],[class*="popup"],[class*="permission"],[class*="overlay"]')).filter(visible);
  const permissionWords = /位置|定位|地理位置|location|通知|摄像头|麦克风|权限/;
  const denyTexts = ["不允许", "拒绝", "禁止", "以后再说", "暂不"];
  const labels = [];
  let closed = 0;
  for (const overlay of overlays) {
    const content = overlay.innerText || "";
    if (!permissionWords.test(content)) continue;
    const candidates = Array.from(overlay.querySelectorAll("button,[role=button],span,div,a")).filter(visible);
    for (const wanted of denyTexts) {
      const el = candidates.find((item) => (item.innerText || "").trim() === wanted);
      if (el) {
        const clickable = el.closest('button,[role="button"],a') || el;
        try { clickable.click(); closed += 1; labels.push(wanted); } catch (error) {}
        break;
      }
    }
  }
  return { closed, labels };
}`;
}

function browserFileScanSource(): string {
  return `() => {
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const inputs = Array.from(document.querySelectorAll('input[type=file]'));
  const imageIndex = inputs.findIndex((el) => /image|jpg|jpeg|png|webp/i.test(el.accept || ""));
  const videoOnly = (accept) => /video|\\.mp4|\\.mov|\\.avi|\\.mkv|\\.flv|\\.wmv|\\.webm|\\.m4v/i.test(accept || "") && !/image|jpg|jpeg|png|webp/i.test(accept || "");
  return {
    count: inputs.length,
    imageIndex,
    anyIndex: inputs.length === 1 && !videoOnly(inputs[0].accept) ? 0 : -1,
    accepts: inputs.map((el) => el.accept || ""),
    visibleCount: inputs.filter(visible).length,
  };
}`;
}

function browserPublishClickSource(platform: string): string {
  if (platform === "xiaohongshu") {
    return `() => {
  const button = document.querySelector("xhs-publish-btn");
  if (!button) return { ok: false, reason: "页面上没有 xhs-publish-btn" };
  if (button.getAttribute("submit-disabled") === "true") return { ok: false, reason: "发布按钮是禁用状态" };
  if (typeof button._onPublish === "function") {
    button._onPublish();
    return { ok: true, strategy: "xhs-publish-btn._onPublish" };
  }
  button.click();
  return { ok: true, strategy: "xhs-publish-btn.click" };
}`;
  }
  return `() => {
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const buttons = Array.from(document.querySelectorAll("button")).filter(visible);
  const button = buttons.find((el) => (el.innerText || "").trim() === "发布" && !el.disabled);
  if (!button) return { ok: false, reason: "没有可点的「发布」按钮" };
  button.click();
  return { ok: true, strategy: "button:发布" };
}`;
}

function browserSignalSource(): string {
  return `(input) => {
  const normalizeLabel = ${normalizeLabel.toString()};
  const evaluatePublishSignals = ${evaluatePublishSignals.toString()};
  const text = document.body ? document.body.innerText || "" : "";
  const state = evaluatePublishSignals({ href: location.href, text, title: input.title, managePattern: input.managePattern });
  return { href: location.href, text: text.slice(0, 4000), ...state };
}`;
}

function browserPageStateSource(): string {
  return `() => {
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  return {
    href: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText || "" : "").slice(0, 1600),
    imageCount: Array.from(document.querySelectorAll("img")).filter(visible).length,
    fileInputs: Array.from(document.querySelectorAll('input[type=file]')).map((el) => el.accept || ""),
    editables: Array.from(document.querySelectorAll('[contenteditable="true"]')).filter(visible).length,
    inputs: Array.from(document.querySelectorAll("input")).filter(visible).filter((el) => !["checkbox", "radio", "file", "hidden"].includes(el.type)).map((el) => ({ type: el.type, placeholder: el.placeholder || "", value: String(el.value || "").slice(0, 30) })),
  };
}`;
}

function browserLoginSource(): string {
  return `(platform) => {
  const href = location.href;
  const text = document.body ? document.body.innerText || "" : "";
  if (platform === "xiaohongshu") {
    if (/\\/login|passport|website-login/i.test(href)) return { loggedOut: true, detail: "打开发布页被跳到登录页" };
    const modal = Array.from(document.querySelectorAll('.login-modal,[class*="login-modal"],[class*="login-container"],[class*="loginDialog"]')).find((el) => el.getBoundingClientRect().width > 0);
    if (modal) return { loggedOut: true, detail: "发布页弹出登录框" };
    if (/扫码登录|登录后发布/.test(text)) return { loggedOut: true, detail: "页面提示扫码登录" };
    return { loggedOut: false, detail: "发布页已登录" };
  }
  if (platform === "douyin") {
    if (/\\/login|passport|sso/i.test(href)) return { loggedOut: true, detail: "打开发布页被跳到登录页" };
    if (/扫码登录|登录后发布|手机号登录|验证码登录/.test(text)) return { loggedOut: true, detail: "页面提示扫码登录" };
    return { loggedOut: false, detail: "创作中心已登录" };
  }
  return { loggedOut: null, detail: "这个平台不做登录判定" };
}`;
}

function browserExistingSource(): string {
  return `(title) => {
  const text = document.body ? document.body.innerText || "" : "";
  const normalizeLabel = ${normalizeLabel.toString()};
  const needle = normalizeLabel(title).slice(0, 24);
  const found = needle.length >= 2 && normalizeLabel(text).includes(needle);
  return { found, href: location.href, excerpt: text.slice(0, 300) };
}`;
}

/* ------------------------------------------------------------------ */
/* 内容管理：合集 / 话题（ADR-135）                                      */
/* ------------------------------------------------------------------ */

/**
 * 找发布页里的「合集」入口。
 *
 * 不认死组件名：按可见文案找「合集 / 选择合集 / 添加合集」这类短标签，
 * 排除「合集管理 / 全部合集 / 帮助」等链接，返回坐标交给 Node 侧点击。
 * 平台改版后找不到就返回空列表，由调用方记「合集未选中」，不硬造。
 */
function browserCollectionTriggersSource(): string {
  return `() => {
  const normalize = (value) => String(value || "").normalize("NFKC").replace(/[\\s　：:，,。.、；;！!？?（）()【】\\[\\]「」『』·\\-—_/\\\\|]/g, "").toLowerCase();
  const textOf = (el) => String((el && (el.innerText || el.textContent)) || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity || "1") > 0;
  };
  const inPopup = (el) => Boolean(el.closest && el.closest('[role="dialog"],[role="listbox"],[role="menu"],[class*="dialog"],[class*="popover"],[class*="dropdown"]'));
  const pool = [...document.querySelectorAll("button,[role=button],a,label,span,div")].filter(visible).slice(0, 900);
  const rows = [];
  for (const el of pool) {
    const text = textOf(el);
    if (!text || text.length > 14) continue;
    if (!/合集/.test(text)) continue;
    if (/管理|全部|更多|帮助|说明|权限/.test(text)) continue;
    if (inPopup(el)) continue;
    // 只取最内层的叶子节点，避免点到整块表单。
    const children = [...el.querySelectorAll("*")];
    if (children.some((child) => visible(child) && /合集/.test(textOf(child)))) continue;
    el.scrollIntoView({ block: "center", inline: "center" });
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) continue;
    rows.push({ text, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  }
  rows.sort((a, b) => a.text.length - b.text.length);
  return { triggers: rows.slice(0, 6) };
}`;
}

/** 在已经打开的合集弹层里找与目标同名的选项，返回可点击坐标。 */
function browserCollectionOptionSource(): string {
  return `(input) => {
  const wanted = String((input && input.name) || "").normalize("NFKC").replace(/[\\s　：:，,。.、；;！!？?（）()【】\\[\\]「」『』·\\-—_/\\\\|]/g, "").toLowerCase();
  const normalize = (value) => String(value || "").normalize("NFKC").replace(/[\\s　：:，,。.、；;！!？?（）()【】\\[\\]「」『』·\\-—_/\\\\|]/g, "").toLowerCase();
  const textOf = (el) => String((el && (el.innerText || el.textContent)) || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity || "1") > 0;
  };
  const containers = [...document.querySelectorAll('[role="listbox"],[role="menu"],[role="dialog"],[class*="popover"],[class*="dropdown"],[class*="select"],[class*="modal"],[class*="popper"],[class*="picker"],[class*="option"]')].filter(visible);
  const candidates = [];
  for (const container of containers) {
    for (const el of container.querySelectorAll("li,[role=option],[role=menuitem],label,button,div,span")) {
      if (!visible(el)) continue;
      const text = textOf(el);
      if (!text || text.length > 60) continue;
      if ([...el.querySelectorAll("*")].some((child) => visible(child) && textOf(child) === text)) continue;
      const normalized = normalize(text);
      let score = 0;
      if (normalized === wanted) score = 1;
      else if (normalized.includes(wanted) && wanted.length >= 2) score = 0.95;
      else if (wanted.includes(normalized) && normalized.length >= 2) score = 0.8;
      else if (wanted.length >= 2 && normalized.length >= 2) {
        let hits = 0;
        for (let index = 0; index <= wanted.length - 2; index += 1) {
          if (normalized.includes(wanted.slice(index, index + 2))) hits += 1;
        }
        score = hits / Math.max(1, wanted.length - 1) * 0.6;
      }
      if (score <= 0) continue;
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) continue;
      candidates.push({ text, score, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  return {
    found: Boolean(best && best.score >= 0.75),
    option: best && best.score >= 0.75 ? { text: best.text, score: best.score, x: best.x, y: best.y } : null,
    options: candidates.slice(0, 8).map((item) => item.text),
  };
}`;
}

/** 弹层里可能还有「确定 / 完成」需要点，找到就返回坐标。 */
function browserCollectionConfirmSource(): string {
  return `() => {
  const textOf = (el) => String((el && (el.innerText || el.textContent)) || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const wants = ["确定", "完成", "保存", "选择", "确认"];
  const buttons = [...document.querySelectorAll("button,[role=button]")].filter(visible).filter((el) => !el.disabled);
  for (const label of wants) {
    const button = buttons.find((el) => textOf(el) === label);
    if (!button) continue;
    button.scrollIntoView({ block: "center", inline: "center" });
    const rect = button.getBoundingClientRect();
    return { found: true, text: label, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }
  return { found: false };
}`;
}

/** 把光标放到正文末尾并输入 #话题，触发平台的话题联想。 */
function browserTopicInsertSource(): string {
  return `(input) => {
  const tag = String((input && input.tag) || "").replace(/^#+/, "");
  const textOf = (el) => String((el && (el.innerText || el.textContent)) || "").trim();
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const editors = [...document.querySelectorAll('div.tiptap.ProseMirror,[contenteditable="true"]')].filter(visible);
  const editor = editors.sort((a, b) => {
    const area = (el) => { const rect = el.getBoundingClientRect(); return rect.width * rect.height; };
    return area(b) - area(a);
  })[0];
  if (!editor) return { ok: false, reason: "找不到正文编辑框" };
  editor.scrollIntoView({ block: "center" });
  editor.focus();
  try {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch (error) {}
  const text = "#" + tag + " ";
  let inserted = false;
  try { inserted = document.execCommand("insertText", false, text); } catch (error) {}
  if (!inserted) {
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
      document.execCommand("insertText", false, text);
    } catch (error) {}
  }
  try {
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
  } catch (error) {}
  return { ok: true, text: textOf(editor).slice(-80) };
}`;
}

/** 在话题联想弹层里点与 tag 同名的选项。 */
function browserTopicPickSource(): string {
  return `(input) => {
  const tag = String((input && input.tag) || "").replace(/^#+/, "");
  const wanted = tag.normalize("NFKC").replace(/[\\s　：:，,。.、；;！!？?（）()【】\\[\\]「」『』·\\-—_/\\\\|]/g, "").toLowerCase();
  const normalize = (value) => String(value || "").normalize("NFKC").replace(/[\\s　：:，,。.、；;！!？?（）()【】\\[\\]「」『』·\\-—_/\\\\|]/g, "").toLowerCase();
  const textOf = (el) => String((el && (el.innerText || el.textContent)) || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const containers = [...document.querySelectorAll('[role="listbox"],[role="menu"],[role="dialog"],[class*="popover"],[class*="dropdown"],[class*="suggest"],[class*="topic"],[class*="popper"]')].filter(visible);
  const candidates = [];
  for (const container of containers) {
    for (const el of container.querySelectorAll("li,[role=option],[role=menuitem],label,button,div,span")) {
      if (!visible(el)) continue;
      const text = textOf(el).replace(/^#/, "");
      if (!text || text.length > 40) continue;
      if ([...el.querySelectorAll("*")].some((child) => visible(child) && textOf(child).replace(/^#/, "") === text)) continue;
      const normalized = normalize(text);
      if (!normalized) continue;
      let score = 0;
      if (normalized === wanted) score = 1;
      else if (normalized.includes(wanted) && wanted.length >= 1) score = 0.92;
      else if (wanted.includes(normalized) && normalized.length >= 2) score = 0.75;
      if (score <= 0) continue;
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) continue;
      candidates.push({ text, score, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  return {
    found: Boolean(best && best.score >= 0.75),
    option: best && best.score >= 0.75 ? best : null,
    options: candidates.slice(0, 8).map((item) => item.text),
  };
}`;
}

/** 读回页面上真正选中的合集与话题，供结果确认。 */
function browserContentStateSource(): string {
  return `(input) => {
  const collectionName = String((input && input.collectionName) || "").trim();
  const tags = Array.isArray(input && input.tags) ? input.tags.map(String) : [];
  const normalize = (value) => String(value || "").normalize("NFKC").replace(/[\\s　：:，,。.、；;！!？?（）()【】\\[\\]「」『』·\\-—_/\\\\|]/g, "").toLowerCase();
  const textOf = (el) => String((el && (el.innerText || el.textContent)) || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const editors = [...document.querySelectorAll('div.tiptap.ProseMirror,[contenteditable="true"]')].filter(visible);
  const editor = editors.sort((a, b) => {
    const area = (el) => { const rect = el.getBoundingClientRect(); return rect.width * rect.height; };
    return area(b) - area(a);
  })[0];
  const text = editor ? (editor.innerText || "") : (document.body ? document.body.innerText || "" : "");
  const normalizedText = normalize(text);
  const topicNodes = editor
    ? [...editor.querySelectorAll('a,[class*="topic"],[class*="hash"],[data-topic]')].filter(visible).map(textOf)
    : [];
  const topicTexts = [...new Set(topicNodes.map((item) => item.replace(/^#/, "")).filter(Boolean))];
  const foundTags = tags.filter((tag) => normalizedText.includes(normalize("#" + tag)) || topicTexts.some((item) => normalize(item).includes(normalize(tag))));
  let collectionText = "";
  if (collectionName) {
    const normalizedName = normalize(collectionName);
    const nodes = [...document.querySelectorAll("span,div,label,a")].filter(visible).slice(0, 1200);
    const hit = nodes.find((el) => normalize(textOf(el)) === normalizedName && el.children.length === 0);
    if (hit) {
      const row = hit.closest("div,label,li,form") || hit.parentElement || hit;
      collectionText = textOf(row).slice(0, 160);
    }
  }
  return {
    collectionSelected: collectionName.length > 0 && (collectionText.length > 0 || normalizedText.includes(normalize(collectionName))),
    collectionText,
    topicCount: foundTags.length,
    topics: foundTags,
    editorExcerpt: text.slice(-240),
  };
}`;
}

/* ------------------------------------------------------------------ */
/* 生成脚本里的 Node 侧运行时                                           */
/* ------------------------------------------------------------------ */

export interface PublishAgentSourceOptions {
  /** 失败截图目录（绝对路径）。 */
  errorDir: string;
  /** 工单 id，用于截图文件名。 */
  jobId: string;
  /** 单渠道总预算，默认 290 秒，略小于桥接 spawn 的 300 秒。 */
  budgetMs?: number;
  /** 单步超时，默认 60 秒。 */
  stepMs?: number;
}

/**
 * 拼进 ego 生成脚本的运行时。依赖脚本里已有的 `task` 变量与 `emit` 函数。
 * 只做浏览器编排：不存 Cookie、不读页面以外的数据、不伪造发布结果。
 */
export function publishAgentSource(options: PublishAgentSourceOptions): string {
  const budgetMs = options.budgetMs ?? 290_000;
  const stepMs = options.stepMs ?? 60_000;
  return `const PA_JOB_ID = ${JSON.stringify(options.jobId)};
const PA_ERROR_DIR = ${JSON.stringify(options.errorDir.replace(/\\/g, "/"))};
const PA_BUDGET_MS = ${budgetMs};
const PA_STEP_MS = ${stepMs};
const PA_STARTED_AT = Date.now();
const PA_DEADLINE = PA_STARTED_AT + PA_BUDGET_MS;
const PA_FIND_SOURCE = ${JSON.stringify(browserFindSource())};
const PA_VERIFY_SOURCE = ${JSON.stringify(browserVerifySource())};
const PA_OVERLAY_SOURCE = ${JSON.stringify(browserOverlaySource())};
const PA_FILE_SCAN_SOURCE = ${JSON.stringify(browserFileScanSource())};
const PA_SIGNAL_SOURCE = ${JSON.stringify(browserSignalSource())};
const PA_STATE_SOURCE = ${JSON.stringify(browserPageStateSource())};
const PA_LOGIN_SOURCE = ${JSON.stringify(browserLoginSource())};
const PA_EXISTING_SOURCE = ${JSON.stringify(browserExistingSource())};
const PA_COLLECTION_TRIGGERS_SOURCE = ${JSON.stringify(browserCollectionTriggersSource())};
const PA_COLLECTION_OPTION_SOURCE = ${JSON.stringify(browserCollectionOptionSource())};
const PA_COLLECTION_CONFIRM_SOURCE = ${JSON.stringify(browserCollectionConfirmSource())};
const PA_TOPIC_INSERT_SOURCE = ${JSON.stringify(browserTopicInsertSource())};
const PA_TOPIC_PICK_SOURCE = ${JSON.stringify(browserTopicPickSource())};
const PA_CONTENT_STATE_SOURCE = ${JSON.stringify(browserContentStateSource())};
const PA_XHS_PUBLISH_SOURCE = ${JSON.stringify(browserPublishClickSource("xiaohongshu"))};
const PA_DOUYIN_PUBLISH_SOURCE = ${JSON.stringify(browserPublishClickSource("douyin"))};
const describeStepFailure = ${describeStepFailure.toString()};
const PA_PERMISSION_NAMES = ["geolocation", "notifications", "camera", "microphone"];
const paAllowedOrigins = new Set();
function paLeft() { return Math.max(0, PA_DEADLINE - Date.now()); }
function paTimeLeft(limitMs) { return Math.max(1000, Math.min(limitMs || PA_STEP_MS, paLeft())); }
function paSleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function paEval(page, code) {
  try {
    return await page.evaluate(code);
  } catch (error) {
    if (/dialog/i.test(String(error))) {
      try { await page.dismissDialog(); } catch (inner) {}
      return await page.evaluate(code);
    }
    throw error;
  }
}
async function paDenyPermissions(page) {
  try {
    const url = await page.url().catch(() => "");
    let origin = "";
    try { origin = new URL(url).origin; } catch (error) {}
    for (const name of PA_PERMISSION_NAMES) {
      try {
        await page.cdp("Browser.setPermission", { permission: { name }, setting: "denied" });
      } catch (error) {}
    }
    // 已打开的页面可能还挂着旧的授权状态，再显式覆盖一次。
    if (origin && origin !== "null") {
      for (const name of PA_PERMISSION_NAMES) {
        try { await page.cdp("Browser.setPermission", { permission: { name }, setting: "denied", origin }); } catch (error) {}
      }
    }
    paAllowedOrigins.add(origin || "unknown");
  } catch (error) {}
}
async function paHandleDialogs(page) {
  try {
    const info = await page.info();
    const dialog = info && (info.dialog || (Array.isArray(info.dialogs) ? info.dialogs[0] : null));
    if (dialog) await page.dismissDialog().catch(() => {});
  } catch (error) {}
}
async function paDismissOverlays(page) {
  try {
    const result = await paEval(page, "(" + PA_OVERLAY_SOURCE + ")()");
    if (result && result.closed > 0) await paSleep(300);
    return result || { closed: 0, labels: [] };
  } catch (error) {
    return { closed: 0, labels: [] };
  }
}
async function paRecover(page, round) {
  try { await paHandleDialogs(page); } catch (error) {}
  try { await paDismissOverlays(page); } catch (error) {}
  try { await page.keyboard.press("Escape"); } catch (error) {}
  try {
    await paEval(page, "(() => { window.scrollBy(0, Math.min(360, Math.max(window.innerHeight, 240))); return { y: window.scrollY }; })()");
  } catch (error) {}
  await paSleep(round <= 1 ? 700 : 1400);
}
async function paStep(page, spec, options = {}) {
  const attempts = [];
  const stepEnd = Date.now() + paTimeLeft(options.timeoutMs || spec.timeoutMs || PA_STEP_MS);
  for (let round = 1; round <= 3; round += 1) {
    if (paLeft() < 2500) {
      attempts.push({ round, ok: false, reason: "渠道预算快用完" });
      break;
    }
    try { await paHandleDialogs(page); } catch (error) {}
    try { await paDismissOverlays(page); } catch (error) {}
    let result = null;
    try {
      result = await paEval(page, "(" + PA_FIND_SOURCE + ")(" + JSON.stringify(spec) + ")");
    } catch (error) {
      result = { ok: false, reason: "页面脚本出错：" + String(error).slice(0, 140), strategies: attempts.flatMap((item) => item.strategy ? [item.strategy] : []) };
    }
    if (!result) result = { ok: false, reason: "页面脚本没有返回结果" };
    attempts.push({
      round,
      strategy: result.strategy || (result.strategies ? result.strategies.slice(-1)[0] : null),
      ok: result.ok === true,
      reason: result.ok ? null : (result.reason || "没有匹配元素"),
      labels: result.element ? result.element.label : null,
    });
    if (result.ok === true) {
      if (!spec.verify) return { ...result, round, attempts };
      const verified = await paAwaitVerify(page, spec.verify, Math.min(12_000, stepEnd - Date.now()));
      attempts[attempts.length - 1].verified = verified.ok === true;
      if (verified.ok === true) return { ...result, round, verified, attempts };
      attempts[attempts.length - 1].reason = verified.reason || "操作后页面没有出现预期变化";
    }
    if (Date.now() >= stepEnd) break;
    await paRecover(page, round);
  }
  return { ok: false, attempts, reason: attempts[attempts.length - 1].reason || "三步重试后仍未成功" };
}
async function paAwaitVerify(page, verify, timeoutMs) {
  const end = Date.now() + Math.max(1000, timeoutMs || 2000);
  let last = null;
  while (Date.now() < end) {
    try {
      last = await paEval(page, "(" + PA_VERIFY_SOURCE + ")(" + JSON.stringify(verify) + ")");
    } catch (error) {
      last = { ok: false, reason: String(error).slice(0, 120) };
    }
    if (last && last.ok === true) return last;
    await paSleep(500);
  }
  return { ok: false, reason: (last && last.reason) || "等待页面变化超时" };
}
async function paPageState(page) {
  try { return await paEval(page, "(" + PA_STATE_SOURCE + ")()"); } catch (error) { return { href: "", title: "", text: String(error).slice(0, 160) }; }
}
async function paCapture(page, step) {
  const result = { snapshotPath: null, pageText: "", pageState: null };
  try {
    result.pageState = await paPageState(page);
    result.pageText = (result.pageState.text || "").slice(0, 500);
  } catch (error) {}
  try {
    const fs = await import("node:fs");
    fs.mkdirSync(PA_ERROR_DIR, { recursive: true });
    const safe = String(step || "step").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40);
    const path = PA_ERROR_DIR + "/" + PA_JOB_ID + "-" + safe + "-" + Date.now() + ".png";
    await page.screenshot({ path });
    result.snapshotPath = path;
  } catch (error) {
    result.screenshotError = String(error).slice(0, 160);
  }
  return result;
}
async function paGetPlatformPage(task, host, th) {
  // ADR-133：优先走标签页治理。同 host 已由本 agent 打开过就 adopt 复用，
  // 用户自己的标签页（openedBy unknown）不动。
  if (th && typeof th.acquire === "function") {
    const target = await th.acquire({ host, role: "publish" });
    return { page: target.page, reused: target.reused === true, url: target.url || "" };
  }
  let managed = [];
  try { managed = await task.pages(); } catch (error) {}
  for (const page of managed) {
    const url = await page.url().catch(() => "");
    if (url.includes(host)) return { page, reused: true, url };
  }
  let tabs = [];
  try { tabs = await task.tabs(); } catch (error) {}
  const tab = tabs.find((item) => (item.url || "").includes(host) && item.openedBy !== "unknown");
  if (tab) {
    const page = tab.label ? task.page(tab.label) : await task.adopt(tab.page);
    return { page, reused: true, url: tab.url || "" };
  }
  for (const page of managed) {
    const url = await page.url().catch(() => "");
    if (!url || url === "about:blank") return { page, reused: false, fresh: true, url };
  }
  const page = await task.newPage();
  return { page, reused: false, fresh: true, url: "" };
}
async function paEnsureUrl(page, url, pattern) {
  const current = await page.url().catch(() => "");
  if (pattern.test(current)) return { navigated: false, url: current };
  try {
    await page.goto(url, { timeout: 45_000 });
    await page.waitForLoadState("load").catch(() => {});
    await page.waitForTimeout(1200);
  } catch (error) {}
  return { navigated: true, url: await page.url().catch(() => url) };
}
async function paLoginState(page, platform) {
  try {
    return await paEval(page, "(" + PA_LOGIN_SOURCE + ")(" + JSON.stringify(platform) + ")");
  } catch (error) {
    return { loggedOut: null, detail: "登录判定失败：" + String(error).slice(0, 120) };
  }
}
async function paFileScan(page) {
  try { return await paEval(page, "(" + PA_FILE_SCAN_SOURCE + ")()"); } catch (error) { return { count: 0, imageIndex: -1, anyIndex: -1, accepts: [], error: String(error).slice(0, 120) }; }
}
async function paUpload(page, options) {
  const attempts = [];
  let scan = await paFileScan(page);
  attempts.push({ strategy: "direct-file", ok: scan.imageIndex >= 0 || scan.anyIndex >= 0, scan });
  if (scan.imageIndex < 0) {
    for (const entry of options.entries || []) {
      if (paLeft() < 3000) break;
      const click = await paStep(page, { ...entry, kind: "click", step: options.label + "·入口" }, { timeoutMs: 20_000 });
      attempts.push({ strategy: "entry:" + ((entry.texts || [])[0] || "入口"), ok: click.ok, attempts: click.attempts });
      if (!click.ok) continue;
      await paSleep(1200);
      scan = await paFileScan(page);
      attempts.push({ strategy: "after-entry-file", ok: scan.imageIndex >= 0 || scan.anyIndex >= 0, scan });
      if (scan.imageIndex >= 0 || scan.anyIndex >= 0) break;
    }
  }
  const index = scan.imageIndex >= 0 ? scan.imageIndex : scan.anyIndex;
  if (index < 0) {
    return { ok: false, attempts, reason: "找不到图片上传入口（file input 与入口按钮都没命中）", scan };
  }
  try {
    await page.setInputFiles("css=input[type=file] >> nth=" + index, options.images);
  } catch (error) {
    return { ok: false, attempts, reason: "文件写入失败：" + String(error).slice(0, 140), scan };
  }
  const verified = await paAwaitVerify(
    page,
    options.verify || { imageCountMin: 1 },
    Math.min(options.verifyTimeoutMs || 25_000, paLeft() - 2000),
  );
  return { ok: verified.ok === true, attempts, scan, verify: verified, index };
}
async function paReadSignals(page, options) {
  try {
    return await paEval(page, "(" + PA_SIGNAL_SOURCE + ")(" + JSON.stringify({ title: options.title, managePattern: options.managePattern }) + ")");
  } catch (error) {
    return { verdict: "none", toast: false, urlMoved: false, listed: false, failure: false, text: "", href: "", error: String(error).slice(0, 140) };
  }
}
async function paAwaitSignal(page, options) {
  const timeoutMs = Math.min(options.timeoutMs || 60_000, Math.max(5_000, paLeft() - 3_000));
  const end = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < end) {
    last = await paReadSignals(page, options);
    if (last.failure === true) return { ...last, verdict: "failed", waitedMs: timeoutMs - (end - Date.now()) };
    if (last.verdict === "published") return { ...last, waitedMs: timeoutMs - (end - Date.now()) };
    await paSleep(2500);
  }
  return { ...(last || { toast: false, urlMoved: false, listed: false, failure: false, href: "" }), verdict: "unknown", waitedMs: timeoutMs };
}
async function paClickPublish(page, platform) {
  const source = platform === "xiaohongshu" ? PA_XHS_PUBLISH_SOURCE : PA_DOUYIN_PUBLISH_SOURCE;
  try {
    const result = await paEval(page, "(" + source + ")()");
    if (result && result.ok === true) return result;
    if (result) {
      const fallback = await paStep(page, { step: "点击发布按钮", kind: "click", texts: ["发布"], exact: true, css: ["button[class*=primary]", "button"], timeoutMs: 20_000 });
      if (fallback.ok === true) return { ...fallback, fallbackFrom: result.reason || null };
      return { ok: false, reason: (result.reason || "发布按钮不可用") + "；" + (fallback.reason || ""), attempts: fallback.attempts };
    }
    return { ok: false, reason: "发布按钮脚本没有返回结果" };
  } catch (error) {
    return { ok: false, reason: String(error).slice(0, 160) };
  }
}
async function paFindExisting(page, options) {
  const result = { found: false, skipped: false, url: "", text: "", error: null };
  try {
    await page.goto(options.url, { timeout: 45_000 });
    await page.waitForLoadState("load").catch(() => {});
    await page.waitForTimeout(2200);
  } catch (error) {
    result.skipped = true;
    result.error = String(error).slice(0, 160);
    return result;
  }
  for (let index = 0; index < 4; index += 1) {
    try {
      const state = await paEval(page, "(" + PA_EXISTING_SOURCE + ")(" + JSON.stringify(options.title) + ")");
      result.found = state.found === true;
      result.url = state.href || "";
      result.text = state.excerpt || "";
      if (result.found) return result;
    } catch (error) {
      result.error = String(error).slice(0, 160);
    }
    await paSleep(1200);
  }
  return result;
}
async function paPageLog(platform, page, reused) {
  try {
    const url = await page.url();
    console.log("MEDIA_PAGES:" + JSON.stringify([{ platform, url, page: page.label, reused: reused === true }]));
  } catch (error) {}
}
async function paReadContentState(page, options) {
  try {
    return await paEval(page, "(" + PA_CONTENT_STATE_SOURCE + ")(" + JSON.stringify(options || {}) + ")");
  } catch (error) {
    return { collectionSelected: false, collectionText: "", topicCount: 0, topics: [], editorExcerpt: "", error: String(error).slice(0, 140) };
  }
}
async function paSelectCollection(page, name) {
  const wanted = String(name || "").trim();
  if (!wanted) return { ok: false, skipped: true, reason: "没有指定合集" };
  const attempts = [];
  let triggers = { triggers: [] };
  try { triggers = await paEval(page, "(" + PA_COLLECTION_TRIGGERS_SOURCE + ")()"); } catch (error) {
    return { ok: false, reason: "找合集入口失败：" + String(error).slice(0, 120), attempts };
  }
  for (const trigger of (triggers.triggers || []).slice(0, 4)) {
    if (paLeft() < 4000) break;
    try { await page.mouse.click(trigger.x, trigger.y, { label: "打开合集选择" }); } catch (error) {
      attempts.push({ trigger: trigger.text, reason: "点不开：" + String(error).slice(0, 80) });
      continue;
    }
    await paSleep(900);
    let found = null;
    try { found = await paEval(page, "(" + PA_COLLECTION_OPTION_SOURCE + ")(" + JSON.stringify({ name: wanted }) + ")"); } catch (error) {
      found = { found: false, options: [], error: String(error).slice(0, 100) };
    }
    if (!found || found.found !== true || !found.option) {
      attempts.push({ trigger: trigger.text, reason: "弹层里没有同名合集", options: (found && found.options) || [] });
      try { await page.keyboard.press("Escape"); } catch (error) {}
      await paSleep(300);
      continue;
    }
    try { await page.mouse.click(found.option.x, found.option.y, { label: "选中合集" }); } catch (error) {
      attempts.push({ trigger: trigger.text, reason: "选项点不中：" + String(error).slice(0, 80) });
      continue;
    }
    await paSleep(700);
    try {
      const confirm = await paEval(page, "(" + PA_COLLECTION_CONFIRM_SOURCE + ")()");
      if (confirm && confirm.found) {
        await page.mouse.click(confirm.x, confirm.y, { label: "确认合集" });
        await paSleep(600);
      }
    } catch (error) {}
    let state = await paReadContentState(page, { collectionName: wanted, tags: [] });
    if (state.collectionSelected !== true) {
      try { await page.keyboard.press("Escape"); } catch (error) {}
      await paSleep(300);
      state = await paReadContentState(page, { collectionName: wanted, tags: [] });
    }
    if (state.collectionSelected === true) {
      return { ok: true, selectedText: state.collectionText || wanted, option: found.option.text, trigger: trigger.text, attempts };
    }
    attempts.push({ trigger: trigger.text, option: found.option.text, reason: "点了选项但页面没显示已选" });
    await paSleep(300);
  }
  const last = attempts[attempts.length - 1];
  return {
    ok: false,
    reason: "合集没有选上" + (last ? "：" + (last.reason || "未知原因") : "（页面上没有找到合集入口）"),
    attempts,
  };
}
async function paSelectTopics(page, tags) {
  const wanted = (Array.isArray(tags) ? tags : [])
    .map((tag) => String(tag || "").trim().replace(/^#+/, ""))
    .filter(Boolean)
    .slice(0, 10);
  if (wanted.length === 0) return { ok: true, count: 0, topics: [], inserted: [], missing: [], attempts: [] };
  const inserted = [];
  const missing = [];
  const attempts = [];
  for (const tag of wanted) {
    if (paLeft() < 5000) {
      missing.push(tag);
      attempts.push({ tag, reason: "渠道预算快用完" });
      continue;
    }
    let added = null;
    try { added = await paEval(page, "(" + PA_TOPIC_INSERT_SOURCE + ")(" + JSON.stringify({ tag }) + ")"); } catch (error) {
      added = { ok: false, reason: String(error).slice(0, 100) };
    }
    if (!added || added.ok !== true) {
      missing.push(tag);
      attempts.push({ tag, reason: (added && added.reason) || "正文里插入话题失败" });
      continue;
    }
    await paSleep(1000);
    let pick = null;
    try { pick = await paEval(page, "(" + PA_TOPIC_PICK_SOURCE + ")(" + JSON.stringify({ tag }) + ")"); } catch (error) {
      pick = { found: false, options: [], error: String(error).slice(0, 100) };
    }
    if (pick && pick.found === true && pick.option) {
      try {
        await page.mouse.click(pick.option.x, pick.option.y, { label: "选中话题" });
        await paSleep(700);
        inserted.push(tag);
      } catch (error) {
        missing.push(tag);
        attempts.push({ tag, reason: "话题选项点不中：" + String(error).slice(0, 80) });
      }
      continue;
    }
    missing.push(tag);
    attempts.push({ tag, reason: "联想里没有同名话题", options: (pick && pick.options) || [] });
    try { await page.keyboard.press("Escape"); } catch (error) {}
    await paSleep(200);
  }
  const state = await paReadContentState(page, { collectionName: "", tags: wanted });
  return {
    ok: missing.length === 0,
    count: state.topicCount || 0,
    topics: state.topics || [],
    inserted,
    missing,
    attempts,
    editorExcerpt: state.editorExcerpt || "",
  };
}`;
}
