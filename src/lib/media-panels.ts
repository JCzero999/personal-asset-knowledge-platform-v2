/**
 * 自媒体运营「卫星 → 功能面板」注册表（ADR-115）。
 *
 * 河系 / 地月视图里，自媒体运营节点下的每颗卫星对应 `/admin/media` 的一个
 * 功能区块（锚点）。这里只放 id、标题与分组，不引用任何业务实现：
 * - 服务端用 `MEDIA_GROUPS` 生成卫星，锚点就是面板 id；
 * - 抽屉按 id 渲染同一个列表视图区块；
 * - 面板数据由 `/api/admin/media/panel` 复用现有页面服务组装，不另写业务规则。
 */
import { MEDIA_GROUPS, type MediaGroupId } from "@/lib/media-groups";

export const MEDIA_PANEL_IDS = [
  "media-structures",
  "media-video",
  "media-episodes",
  "media-leads",
  "media-asset-publish",
  "media-login-status",
  "media-health",
  "media-rules",
  "media-platforms",
  "media-overview",
  "media-data",
  "media-feedback",
] as const;

export type MediaPanelId = (typeof MEDIA_PANEL_IDS)[number];

export interface MediaPanelMeta {
  id: MediaPanelId;
  label: string;
  /** 所属列表视图分组（生产 / 发布 / 数据）。 */
  group: MediaGroupId;
  /** 列表视图里的深链，用作抽屉的兜底链接。 */
  href: string;
}

const PANEL_LABEL: Record<MediaPanelId, string> = {
  "media-structures": "结构模板",
  "media-video": "视频工位",
  "media-episodes": "内容与发布",
  "media-leads": "线索与需求",
  "media-asset-publish": "选资产发布",
  "media-login-status": "登录状态",
  "media-health": "运行状态",
  "media-rules": "运营规则",
  "media-platforms": "平台",
  "media-overview": "今日概览",
  "media-data": "作品数据",
  "media-feedback": "数据反馈",
};

export const MEDIA_PANEL_META: Record<MediaPanelId, MediaPanelMeta> = Object.fromEntries(
  MEDIA_PANEL_IDS.map((id) => {
    const group = MEDIA_GROUPS.find((item) => item.anchors.includes(id));
    if (!group) {
      throw new Error(`媒体面板 ${id} 不属于任何分组`);
    }
    return [
      id,
      { id, label: PANEL_LABEL[id], group: group.id, href: `/admin/media#${id}` },
    ];
  }),
) as Record<MediaPanelId, MediaPanelMeta>;

export function isMediaPanelId(value: string | null | undefined): value is MediaPanelId {
  return typeof value === "string" && (MEDIA_PANEL_IDS as readonly string[]).includes(value);
}

/** 卫星 id 与列表视图锚点一一对应；不认识的返回 null。 */
export function mediaPanelIdForSatellite(value: string): MediaPanelId | null {
  return isMediaPanelId(value) ? value : null;
}
