import type {
  MediaContentKind,
  MediaPlatformId,
} from "@/lib/media";

/**
 * 平台登记表（ADR-068）。
 *
 * 只描述「这个平台长什么样、能发什么、发布时谁负责」，不发起任何请求。
 * 第一版先把四个平台都登记进来；抖音和视频号是视频，标 planned，
 * 等图文链路跑稳再接。新增平台先改这里，再决定要不要写桥接适配器。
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
    coverRatio: "2.35:1",
    note: "图文；前两张正文图由桥接按占位上传，封面单独用 coverPath；有 appid/secret 时走官方接口，没有就退回本机桥接。",
  },
  {
    id: "douyin",
    name: "抖音",
    contentKind: "video",
    state: "planned",
    driver: "bridge",
    titleMax: 55,
    bodyMax: 1000,
    tagMax: 5,
    imageMax: 1,
    coverRatio: "9:16",
    note: "视频；先登记，等图文链路跑稳再接。需要成片。",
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
