import type {
  MediaContentKind,
  MediaPlatformId,
} from "@/lib/media";

/**
 * 平台登记表（ADR-068 / ADR-082）。
 *
 * 只描述「这个平台长什么样、能发什么、发布时谁负责」，不发起任何请求。
 * 小红书、公众号、抖音图文可用；视频号是视频，标 planned。
 * 新增平台先改这里，再决定要不要写桥接适配器。
 */

export type MediaPublishDriver = "bridge" | "api" | "manual";

export interface MediaPlatform {
  id: MediaPlatformId;
  name: string;
  contentKind: MediaContentKind;
  state: "active" | "planned";
  driver: MediaPublishDriver;
  titleMax: number;
  bodyMax: number;
  tagMax: number;
  /** 最多带几张图；公众号只把第一张当封面。 */
  imageMax: number;
  /** 发布时至少要有几张图；0 表示正文可以没有图（公众号缺图由正文占位检查兜底）。 */
  imageMin: number;
  coverRatio: string;
  /** 给页面和日志看的一句话。 */
  note: string;
}

export const MEDIA_PLATFORMS: readonly MediaPlatform[] = [
  {
    id: "xiaohongshu",
    name: "小红书",
    contentKind: "image-text",
    state: "active",
    driver: "bridge",
    titleMax: 20,
    bodyMax: 1000,
    tagMax: 10,
    imageMax: 18,
    imageMin: 1,
    coverRatio: "3:4",
    note: "图文；本机 ego lite 专用 Space 像人一样填写，必要时停在你点发布前。",
  },
  {
    id: "wechat_mp",
    name: "公众号",
    contentKind: "image-text",
    state: "active",
    driver: "api",
    titleMax: 64,
    bodyMax: 20000,
    tagMax: 3,
    /** 前两张是正文图（流程图 / 数据卡）；封面单独走 coverPath。 */
    imageMax: 6,
    imageMin: 0,
    coverRatio: "2.35:1",
    note: "图文；前两张正文图由桥接按占位上传，封面单独用 coverPath；有 appid/secret 时走官方接口，没有就退回本机桥接。",
  },
  {
    id: "douyin",
    name: "抖音",
    contentKind: "image-text",
    state: "active",
    driver: "bridge",
    /**
     * 抖音图文（不是视频）的限制按保守值取：
     * - 标题：图文页标题建议 20 字内，超出会折行、进信息流不完整，所以按 20 截断；
     * - 正文（作品描述）：官方上限 1000 字，含话题一起算；
     * - 话题：一次最多 5 个，文案生成 3–5 个；
     * - 图片：图文页最多支持 35 张，这里按保守值 12 张，至少 1 张；
     * - 比例：复用每期 3:4 封面（1080×1440）与正文图，抖音图文对 3:4 友好。
     * 页面改版或实际限制变化时以桥接发布时页面提示为准，不在这里猜更宽的值。
     */
    titleMax: 20,
    bodyMax: 1000,
    tagMax: 5,
    imageMax: 12,
    imageMin: 1,
    coverRatio: "3:4",
    note: "图文；复用每期 3:4 封面与正文图，标题短、正文口语化、3–5 个话题；本机 ego lite 专用 Space 填写，失败退回等你点发布。",
  },
  {
    id: "wechat_channels",
    name: "视频号",
    contentKind: "video",
    state: "planned",
    driver: "bridge",
    titleMax: 22,
    bodyMax: 1000,
    tagMax: 0,
    imageMax: 1,
    imageMin: 1,
    coverRatio: "9:16",
    note: "视频；先登记，等图文链路跑稳再接。需要成片。",
  },
] as const;

export function platformById(id: string): MediaPlatform | undefined {
  return MEDIA_PLATFORMS.find((item) => item.id === id);
}

export function activePlatforms(kind?: MediaContentKind): MediaPlatform[] {
  return MEDIA_PLATFORMS.filter(
    (item) => item.state === "active" && (kind ? item.contentKind === kind : true),
  );
}

export function plannedPlatforms(): MediaPlatform[] {
  return MEDIA_PLATFORMS.filter((item) => item.state === "planned");
}
