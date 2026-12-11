/**
 * ego lite 标签页治理（ADR-133）。
 *
 * 背景：桥接原先每次登录检测 / 费用采集 / 评论读取都会在同一个 media-publish Space
 * 新开页面，任务结束又用 `finish({ keep: "all" })` 把页面留着；跑几十次后
 * Edge 里堆满标签页，后台直接被卡死。
 *
 * 这里做两件事：
 * 1. 纯函数 `canonicalTabUrl` / `classifyTabUrl` / `planTabHygiene` 负责
 *    「同一个 URL 只留一个、只读页面用完就关、超过上限清最旧的非发布页」；
 * 2. `egoTabsSource()` 把同一套逻辑序列化进每段 ego 生成脚本，运行时按
 *    `task.tabs()` 查重、adopt 复用，并在任务结束 / 失败退回前关闭本次
 *    打开的只读页面。
 *
 * 安全边界：
 * - 只关闭 `openedBy === "agent"` 的标签页；`unknown` 按用户页面保护；
 * - 发布 / 草稿页（小红书发布页、抖音图文发布页、公众号编辑页、视频号
 *   发表页）永远不自动关；
 * - 不清理 cookie / 缓存 / 存储，不操作其他 Space。
 */

export type TabRole = "readonly" | "publish" | "other" | "user";

export interface EgoTabLike {
  targetId?: string | null;
  label?: string | null;
  url?: string | null;
  title?: string | null;
  active?: boolean | null;
  openedBy?: string | null;
}

export interface EgoTabEntry {
  url: string;
  role: TabRole;
  firstSeenAt: number;
  lastSeenAt: number;
}

export interface EgoTabPlan {
  /** 这次结束后仍保留的登记表；已关闭的条目会被移除。 */
  entries: Record<string, EgoTabEntry>;
  /** 本次开始前应当关闭的标签页与原因。 */
  close: { key: string; tab: EgoTabLike; reason: string }[];
}

/**
 * 标签页查重键：忽略协议后的 host 大小写、query、hash 与末尾斜杠。
 * DeepSeek 用量页、公众号首页 token 这类临时参数因此不会导致重复打开。
 */
export function canonicalTabUrl(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.protocol}//${url.host.toLowerCase()}${path}`;
  } catch {
    return text.split("#")[0].split("?")[0].replace(/\/+$/, "");
  }
}

/** 判定一个标签页属于只读采集、发布 / 草稿，还是用户自己的页面。 */
export function classifyTabUrl(
  raw: unknown,
  openedBy: unknown,
  publishPatterns: string[],
  readonlyPatterns: string[],
): TabRole {
  // 只有本 agent 打开的页面才允许被自动关闭 / 清理；其余一律按用户页面保护。
  if (openedBy !== "agent") return "user";
  const url = String(raw ?? "");
  for (const pattern of publishPatterns) {
    if (new RegExp(pattern).test(url)) return "publish";
  }
  for (const pattern of readonlyPatterns) {
    if (new RegExp(pattern).test(url)) return "readonly";
  }
  return "other";
}

function tabKey(tab: EgoTabLike, index: number): string {
  if (tab.targetId) return String(tab.targetId);
  return `${index}:${canonicalTabUrl(tab.url)}`;
}

/**
 * 计算一次任务开始前的标签页清理方案。
 *
 * 顺序：只读页超过 24 小时 → 同 URL 重复 → 超过上限时清最旧的只读 /
 * 普通 agent 页面。发布页与用户页面（openedBy 不是 agent）永不在清理范围。
 */
export function planTabHygiene(
  tabs: EgoTabLike[],
  registry: Record<string, EgoTabEntry>,
  now: number,
  maxTabs: number,
  staleMs: number,
  publishPatterns: string[],
  readonlyPatterns: string[],
): EgoTabPlan {
  const entries: Record<string, EgoTabEntry> = {};
  const items: {
    key: string;
    tab: EgoTabLike;
    role: TabRole;
    owned: boolean;
    firstSeenAt: number;
    previousLastSeenAt: number | null;
  }[] = [];

  for (let index = 0; index < tabs.length; index += 1) {
    const tab = tabs[index];
    const key = tabKey(tab, index);
    const previous = registry[key];
    const role =
      previous && previous.role
        ? previous.role
        : classifyTabUrl(tab.url, tab.openedBy, publishPatterns, readonlyPatterns);
    const firstSeenAt = previous && previous.firstSeenAt ? previous.firstSeenAt : now;
    entries[key] = {
      url: String(tab.url ?? ""),
      role,
      firstSeenAt,
      lastSeenAt: now,
    };
    items.push({
      key,
      tab,
      role,
      owned: tab.openedBy === "agent",
      firstSeenAt,
      previousLastSeenAt:
        previous && previous.lastSeenAt ? Number(previous.lastSeenAt) : null,
    });
  }

  const close: { key: string; tab: EgoTabLike; reason: string }[] = [];
  const closing = new Set<string>();
  const addClose = (item: (typeof items)[number], reason: string) => {
    if (closing.has(item.key)) return;
    closing.add(item.key);
    close.push({ key: item.key, tab: item.tab, reason });
  };

  for (const item of items) {
    if (!item.owned || item.role !== "readonly") continue;
    if (item.previousLastSeenAt == null) continue;
    if (now - item.previousLastSeenAt > staleMs) addClose(item, "readonly-stale");
  }

  // 同 URL 只留一个：优先保留 active 的；用户页面优先于 agent 页面。
  const groups = new Map<string, (typeof items)[number][]>();
  for (const item of items) {
    if (closing.has(item.key)) continue;
    const canonical = canonicalTabUrl(item.tab.url);
    if (!canonical) continue;
    const list = groups.get(canonical);
    if (list) list.push(item);
    else groups.set(canonical, [item]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const active = group.find((item) => item.tab.active === true);
    const user = group.find((item) => item.role === "user");
    const keep = active && active.role === "user" ? active : user ?? active ?? group[group.length - 1];
    for (const item of group) {
      if (item.key === keep.key) continue;
      if (!item.owned) continue;
      addClose(item, "duplicate-url");
    }
  }

  // 上限：只清非发布页，按首次出现时间从旧到新。
  let remaining = tabs.length - close.length;
  if (remaining > maxTabs) {
    const candidates = items
      .filter(
        (item) =>
          item.owned &&
          !closing.has(item.key) &&
          item.role !== "publish" &&
          item.role !== "user",
      )
      .sort((a, b) => a.firstSeenAt - b.firstSeenAt);
    for (const item of candidates) {
      if (remaining <= maxTabs) break;
      addClose(item, "over-limit");
      remaining -= 1;
    }
  }

  for (const item of close) {
    delete entries[item.key];
  }

  return { entries, close };
}

export interface EgoTabsSourceOptions {
  /** 这个任务所属的 Space，例如 media-publish-xiaohongshu。 */
  space: string;
  /** 只读任务结束时关闭本次页面；发布 / 草稿任务保留发布页。 */
  role: "readonly" | "publish";
  /** 写进日志的任务名，例如 login-status / model-cost。 */
  source: string;
  /** `data/ops/ego-tabs-<space>.json` 的绝对路径。 */
  registryFile: string;
  /** 单个 Space 的标签页上限，默认 3。 */
  maxTabs?: number;
  /** 只读页保留多久后允许清理，默认 24 小时。 */
  staleHours?: number;
}

/** 发布 / 草稿页：任何任务都不能自动关。 */
export const PUBLISH_TAB_PATTERNS: readonly string[] = [
  "creator\\.xiaohongshu\\.com/publish/publish",
  "creator\\.douyin\\.com/creator-micro/content/post",
  "mp\\.weixin\\.qq\\.com/cgi-bin/appmsg_edit",
  "channels\\.weixin\\.qq\\.com/platform/post/create",
  "channels\\.weixin\\.qq\\.com/platform/post/draft",
];

/** 只读采集页：任务结束可关，超过 24 小时可清。 */
export const READONLY_TAB_PATTERNS: readonly string[] = [
  "platform\\.deepseek\\.com/usage",
  "creator\\.xiaohongshu\\.com/new/note-manager",
  "creator\\.xiaohongshu\\.com/publish/success",
  "creator\\.douyin\\.com/creator-micro/content/manage",
  "creator\\.douyin\\.com/creator-micro/content/upload",
  "www\\.xiaohongshu\\.com/(explore|search_result|user/profile|discovery)",
  "www\\.douyin\\.com/search",
  "search\\.bilibili\\.com/",
  "mp\\.weixin\\.qq\\.com/s/",
  "mp\\.weixin\\.qq\\.com/?$",
  "mp\\.weixin\\.qq\\.com/cgi-bin/home",
  "channels\\.weixin\\.qq\\.com/login",
];

/**
 * 生成脚本里可执行的标签页治理片段。
 *
 * 注入位置固定在 `spaceOwnershipSource()` 之后：此时 `task` 已拿到，
 * 后面的页面获取与 `finish` / `handOff` 都通过 `th` 走。
 */
export function egoTabsSource(options: EgoTabsSourceOptions): string {
  const maxTabs = options.maxTabs ?? 3;
  const staleMs = Math.max(1, options.staleHours ?? 24) * 60 * 60 * 1000;
  return `const egoTabsStart = async (task, cfg) => {
  const fs = await import("node:fs");
  const nodePath = await import("node:path");
  const canonicalTabUrl = ${canonicalTabUrl.toString()};
  const classifyTabUrl = ${classifyTabUrl.toString()};
  const tabKey = ${tabKey.toString()};
  const planTabHygiene = ${planTabHygiene.toString()};
  const state = { used: [], closes: [], closedUsed: [], reused: [], before: 0, after: 0 };
  let registry = {};
  let tabs = [];
  const readRegistry = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfg.registryFile, "utf8"));
      return parsed && parsed.tabs ? parsed.tabs : {};
    } catch (error) {
      return {};
    }
  };
  const writeRegistry = (next) => {
    try {
      fs.mkdirSync(nodePath.dirname(cfg.registryFile), { recursive: true });
      fs.writeFileSync(
        cfg.registryFile,
        JSON.stringify({ updatedAt: new Date().toISOString(), space: cfg.space, tabs: next }, null, 2),
        "utf8",
      );
    } catch (error) {}
  };
  const emitTabs = (phase, extra) => {
    try {
      console.log("MEDIA_TABS:" + JSON.stringify(Object.assign({
        phase,
        space: cfg.space,
        source: cfg.source,
        role: cfg.role,
        at: new Date().toISOString(),
      }, extra)));
    } catch (error) {}
  };
  const refresh = async () => {
    try { tabs = await task.tabs(); } catch (error) {}
    return tabs;
  };
  registry = readRegistry();
  tabs = await refresh();
  state.before = tabs.length;
  const plan = planTabHygiene(
    tabs,
    registry,
    Date.now(),
    cfg.maxTabs,
    cfg.staleMs,
    cfg.publishPatterns,
    cfg.readonlyPatterns,
  );
  registry = plan.entries;
  for (const item of plan.close) {
    const label = item.tab && item.tab.label;
    try {
      const page = label ? task.page(label) : await task.adopt(item.tab.page);
      await page.close();
      state.closes.push({ url: String((item.tab && item.tab.url) || ""), reason: item.reason });
    } catch (error) {
      state.closes.push({
        url: String((item.tab && item.tab.url) || ""),
        reason: "close-failed:" + String(error).slice(0, 80),
      });
    }
  }
  writeRegistry(registry);
  const closedOk = state.closes.filter((item) => item.reason.indexOf("close-failed") !== 0).length;
  emitTabs("start", {
    count: state.before,
    afterCleanup: Math.max(0, state.before - closedOk),
    closed: state.closes,
    limit: cfg.maxTabs,
  });

  const roleOf = (tab) => {
    const key = tab.targetId ? String(tab.targetId) : "";
    const entry = key && registry[key]
      ? registry[key]
      : Object.keys(registry)
          .map((name) => registry[name])
          .find((item) => canonicalTabUrl(item.url) === canonicalTabUrl(tab.url));
    if (entry && entry.role) return entry.role;
    return classifyTabUrl(tab.url, tab.openedBy, cfg.publishPatterns, cfg.readonlyPatterns);
  };
  const remember = (key, url, role) => {
    if (!key) return;
    const previous = registry[key] || {};
    registry[key] = {
      url: String(url || previous.url || ""),
      role,
      firstSeenAt: previous.firstSeenAt || Date.now(),
      lastSeenAt: Date.now(),
    };
  };
  const acquire = async (opts) => {
    const wanted = opts && opts.role ? opts.role : cfg.role;
    const pageRole = wanted === "publish" ? "publish" : "readonly";
    const list = await refresh();
    let match = null;
    if (opts && opts.url) {
      const canonical = canonicalTabUrl(opts.url);
      match = list.find(
        (tab) =>
          tab.openedBy === "agent" &&
          canonicalTabUrl(tab.url) === canonical,
      ) || null;
    }
    if (!match && opts && opts.host) {
      const sameHost = list.filter(
        (tab) =>
          tab.openedBy === "agent" && String(tab.url || "").includes(opts.host),
      );
      if (pageRole === "publish") {
        match = sameHost.find((tab) => roleOf(tab) !== "user") || null;
      } else {
        match =
          sameHost.find((tab) => roleOf(tab) === "readonly") ||
          (opts.allowPublish === true
            ? sameHost.find((tab) => roleOf(tab) === "publish") || null
            : null);
      }
    }
    // 新 Space 自带一个空白 p1；优先导航它，避免每次任务都多一个空白标签。
    if (!match) {
      match = list.find(
        (tab) =>
          tab.openedBy === "agent" &&
          (!tab.url || tab.url === "about:blank"),
      ) || null;
    }
    if (match) {
      const page = match.label ? task.page(match.label) : await task.adopt(match.page);
      // 只读检测复用了发布页时保留它的发布身份，结束时不要关掉主人的草稿。
      const actualRole =
        opts && opts.allowPublish === true && roleOf(match) === "publish"
          ? "publish"
          : pageRole;
      remember(match.targetId, match.url, actualRole);
      writeRegistry(registry);
      state.used.push({ page, role: actualRole, reused: true, url: String(match.url || "") });
      state.reused.push(String(match.url || ""));
      return { page, reused: true, url: String(match.url || ""), role: actualRole };
    }
    const page = await task.newPage();
    state.used.push({ page, role: pageRole, reused: false, url: String((opts && opts.url) || "") });
    return { page, reused: false, url: "" };
  };
  const track = (page, role) => {
    if (!page) return page;
    state.used.push({
      page,
      role: role === "publish" ? "publish" : "readonly",
      reused: false,
      url: "",
    });
    return page;
  };
  const rememberUsed = async () => {
    for (const item of state.used) {
      try {
        const url = await item.page.url();
        const key = item.page.targetId ? String(item.page.targetId) : canonicalTabUrl(url);
        remember(key, url, item.role);
      } catch (error) {}
    }
    writeRegistry(registry);
  };
  const closeUsed = async () => {
    state.closedUsed = [];
    // 只读页一律关闭；发布 / 草稿页保留给主人。用户页面（unknown）不动。
    const remaining = [];
    for (const item of state.used) {
      if (item.role !== "readonly") {
        remaining.push(item);
        continue;
      }
      try {
        if (item.page.openedBy === "unknown") {
          remaining.push(item);
          continue;
        }
        await item.page.close();
        state.closedUsed.push(String(item.url || ""));
      } catch (error) {
        remaining.push(item);
      }
    }
    state.used = remaining;
  };
  const finish = async (opts) => {
    const keep = opts && typeof opts === "object" ? opts : { keep: "all" };
    await closeUsed();
    await rememberUsed();
    const list = await refresh();
    state.after = list.length;
    emitTabs("end", { count: state.after, closedThisRun: state.closedUsed, reused: state.reused });
    try { return await task.finish(keep); } catch (error) {}
  };
  const handOff = async () => {
    await closeUsed();
    await rememberUsed();
    const list = await refresh();
    state.after = list.length;
    emitTabs("end", { count: state.after, closedThisRun: state.closedUsed, reused: state.reused, handedOff: true });
    try { return await task.handOff(); } catch (error) {}
  };
  return { acquire, track, finish, handOff, before: state.before, tabs: () => tabs };
};
var th = await egoTabsStart(task, {
  space: ${JSON.stringify(options.space)},
  role: ${JSON.stringify(options.role)},
  source: ${JSON.stringify(options.source)},
  registryFile: ${JSON.stringify(options.registryFile.replace(/\\/g, "/"))},
  maxTabs: ${maxTabs},
  staleMs: ${staleMs},
  publishPatterns: ${JSON.stringify(PUBLISH_TAB_PATTERNS)},
  readonlyPatterns: ${JSON.stringify(READONLY_TAB_PATTERNS)},
});
`;
}
