import type { RadarPlatform } from "@/lib/radar";

/**
 * 选题雷达的来源适配器配置（ADR-083）。
 *
 * 这里只有「打开哪个公开页面、用哪些选择器读列表」的声明；真正的浏览器
 * 操作在本机桥接 `scripts/media-bridge.mts`。页面改版时选择器读不到条目，
 * 桥接返回 skipped 并记原因，不崩溃、不点任何按钮。
 *
 * 边界：
 * - 只打开公开的列表页 / 热点页 / 搜索页，每个来源每轮只开 1 次；
 * - 只读标题、公开链接、列表里可见的热度 / 点赞 / 排名等；
 * - 不进入私信、不打开他人主页批量翻页、不点发布或互动按钮；
 * - 公众号与视频号没有公开的发现入口，适配器登记但固定跳过，文档写明。
 */

export interface RadarSignalSelector {
  /** 落库信号名，例如「点赞」「播放」「排名」。 */
  label: string;
  selector: string;
}

export interface RadarSourceSelectors {
  /** 列表中的一条。 */
  item: string;
  /** 条目里的标题节点；找不到时退回条目本身的文字。 */
  title: string;
  /** 条目的公开链接；找不到时退回条目里的第一个 a。 */
  link: string;
  /** 条目里的简介 / 摘要节点，可选。不是正文。 */
  summary?: string;
  /** 列表里可见的热度信号，可选。 */
  metrics?: RadarSignalSelector[];
}

/**
 * 搜索页配置（ADR-086）。与首页 feed 共用 `RadarSourceSelectors`，
 * 但入口 URL 带关键词。`{keyword}` 会被 `encodeURIComponent` 后的词替换。
 */
export interface RadarSearchConfig {
  urlTemplate: string;
  selectors: RadarSourceSelectors;
  maxItems: number;
  /** 搜索页的前置条件，只作说明，不改变「读不到就 skipped」的行为。 */
  note?: string;
}

export interface RadarSourceConfig {
  platform: RadarPlatform;
  label: string;
  /** 公开入口；`publiclyAccessible: false` 时不打开。 */
  entryUrl: string;
  publiclyAccessible: boolean;
  /** 不可公开访问或固定跳过时的原因，写进采集记录。 */
  unavailableReason?: string;
  selectors: RadarSourceSelectors | null;
  maxItems: number;
  /** 按领域关键词搜索的公开入口；null 表示这个来源没有公开搜索页。 */
  search?: RadarSearchConfig | null;
  /**
   * 桥接读列表时是否严格要求标题 / 链接选择器命中（搜索页用）。
   * feed 保留 v1 的「找不到就用条目本身 / 第一个 a」兜底。
   */
  strict?: boolean;
}

export const RADAR_MAX_ITEMS = 20;
export const RADAR_SEARCH_MAX_ITEMS = 12;

export const RADAR_SOURCES: readonly RadarSourceConfig[] = [
  {
    platform: "xiaohongshu",
    label: "小红书",
    // 公开发现页。未登录时页面可能弹登录框；桥接读到 0 条目会记 skipped。
    entryUrl: "https://www.xiaohongshu.com/explore",
    publiclyAccessible: true,
    selectors: {
      item: "section.note-item, .note-item",
      title: ".footer .title span, a.title span, .title",
      link: "a.cover, a[href*='/explore/'], a[href*='/discovery/item/']",
      metrics: [
        { label: "点赞", selector: ".like-wrapper .count, .like-wrapper" },
      ],
    },
    maxItems: RADAR_MAX_ITEMS,
    search: {
      urlTemplate:
        "https://www.xiaohongshu.com/search_result?keyword={keyword}&source=web_search_result_notes",
      selectors: {
        item: "section.note-item, .note-item",
        title: ".footer .title span, a.title span, .title",
        link:
          "a.cover, a[href*='/search_result/'], a[href*='/explore/'], a[href*='/discovery/item/']",
        metrics: [
          { label: "点赞", selector: ".like-wrapper .count, .like-wrapper" },
        ],
      },
      maxItems: RADAR_SEARCH_MAX_ITEMS,
      note: "搜索列表可能要求登录或触发验证；读到 0 条目按 skipped 处理",
    },
  },
  {
    platform: "wechat_mp",
    label: "公众号",
    // 公众号没有公开的列表 / 热点 / 搜索页；后台图文素材需要登录且不是公开页面。
    entryUrl: "https://mp.weixin.qq.com/",
    publiclyAccessible: false,
    unavailableReason: "公众号没有公开的列表 / 热点 / 搜索页，v1 不读登录后台",
    selectors: null,
    maxItems: 0,
    search: null,
  },
  {
    platform: "douyin",
    label: "抖音",
    // 公开热点页。需要登录或触发风控时读到 0 条目，记 skipped。
    entryUrl: "https://www.douyin.com/hot",
    publiclyAccessible: true,
    selectors: {
      item: "[data-e2e='hot-list-item'], .hot-list-item",
      title: "[data-e2e='hot-word'], .hot-word, .title",
      link: "a",
      metrics: [
        { label: "热度", selector: "[data-e2e='hot-value'], .hot-value" },
      ],
    },
    maxItems: RADAR_MAX_ITEMS,
    search: {
      urlTemplate: "https://www.douyin.com/search/{keyword}",
      selectors: {
        item:
          "[data-e2e='search-card-item'], [data-e2e='video-item'], .search-result-card",
        title: "[data-e2e='video-desc'], .title, h3",
        link: "a[href*='/video/']",
        metrics: [
          {
            label: "点赞",
            selector: "[data-e2e='video-like-count'], .like-count",
          },
        ],
      },
      maxItems: RADAR_SEARCH_MAX_ITEMS,
      note: "抖音搜索需要登录态；主人完成扫码登录前读到 0 条目则记 skipped",
    },
  },
  {
    platform: "bilibili",
    label: "B站",
    // 公开热门页，不需要登录。
    entryUrl: "https://www.bilibili.com/v/popular/all",
    publiclyAccessible: true,
    selectors: {
      item: ".video-card, .bili-video-card",
      title: ".video-name, .bili-video-card__info--tit",
      link: "a[href*='/video/']",
      summary: ".video-desc",
      metrics: [
        {
          label: "播放",
          selector:
            ".bili-video-card__stats--item, .video-card__info--bottom span",
        },
      ],
    },
    maxItems: RADAR_MAX_ITEMS,
    search: {
      urlTemplate: "https://search.bilibili.com/all?keyword={keyword}",
      selectors: {
        item: ".bili-video-card, .video-list-item, .video-card",
        title: ".bili-video-card__info--tit, .video-name, .title",
        link: "a[href*='/video/']",
        summary: ".bili-video-card__info--desc, .video-desc",
        metrics: [
          {
            label: "播放",
            selector:
              ".bili-video-card__stats--item, .video-card__info--bottom span, [title*='播放']",
          },
        ],
      },
      maxItems: RADAR_SEARCH_MAX_ITEMS,
      note: "B站搜索页通常不需要登录；页面改版或 0 条目记 skipped",
    },
  },
  {
    platform: "wechat_channels",
    label: "视频号",
    // 视频号没有公开的发现入口；只登记，不打开。
    entryUrl: "https://channels.weixin.qq.com/",
    publiclyAccessible: false,
    unavailableReason: "视频号没有公开的列表 / 热点 / 搜索页，v1 不采集",
    selectors: null,
    maxItems: 0,
    search: null,
  },
];

export function getRadarSource(platform: string): RadarSourceConfig | null {
  return RADAR_SOURCES.find((source) => source.platform === platform) ?? null;
}

export const RADAR_KEYWORD_MAX = 40;

/** 关键词先去掉首尾空白并限长，避免把整段文字塞进 URL。 */
export function normalizeRadarKeyword(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, RADAR_KEYWORD_MAX);
}

export interface RadarCollectTarget {
  mode: "feed" | "search";
  entryUrl: string;
  selectors: RadarSourceSelectors;
  maxItems: number;
}

/**
 * 决定这一轮打开哪个公开页面：
 * - 有关键词且这个来源配置了搜索页 → 搜索页；
 * - 没有关键词（或留空）→ v1 的首页 / 热点 feed；
 * - 两者都没有 → null，由调用方记 skipped。
 */
export function resolveRadarTarget(
  source: RadarSourceConfig,
  keyword?: unknown,
): RadarCollectTarget | null {
  const word = normalizeRadarKeyword(keyword);
  if (word && source.search) {
    return {
      mode: "search",
      entryUrl: source.search.urlTemplate.replace(
        "{keyword}",
        encodeURIComponent(word),
      ),
      selectors: source.search.selectors,
      maxItems: source.search.maxItems,
    };
  }
  if (source.selectors) {
    return {
      mode: "feed",
      entryUrl: source.entryUrl,
      selectors: source.selectors,
      maxItems: source.maxItems,
    };
  }
  return null;
}

/** 页面上的每源开关字段名。设置与采集共用，避免两处写错。 */
export const RADAR_SOURCE_SETTING_KEYS: Record<RadarPlatform, string> = {
  xiaohongshu: "xiaohongshuEnabled",
  wechat_mp: "wechatMpEnabled",
  douyin: "douyinEnabled",
  bilibili: "bilibiliEnabled",
  wechat_channels: "wechatChannelsEnabled",
};
