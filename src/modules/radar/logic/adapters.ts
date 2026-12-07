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
}

export const RADAR_MAX_ITEMS = 20;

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
  },
];

export function getRadarSource(platform: string): RadarSourceConfig | null {
  return RADAR_SOURCES.find((source) => source.platform === platform) ?? null;
}

/** 页面上的每源开关字段名。设置与采集共用，避免两处写错。 */
export const RADAR_SOURCE_SETTING_KEYS: Record<RadarPlatform, string> = {
  xiaohongshu: "xiaohongshuEnabled",
  wechat_mp: "wechatMpEnabled",
  douyin: "douyinEnabled",
  bilibili: "bilibiliEnabled",
  wechat_channels: "wechatChannelsEnabled",
};
