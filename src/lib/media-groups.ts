/**
 * 自媒体运营页的分组（ADR-109）。
 *
 * 只描述「区块属于哪一组」，页面与页内目录共用同一份，避免两处顺序漂移。
 * 分组不改变任何业务行为；锚点 id 保持原有值，旧深链不失效。
 */

export const MEDIA_GROUP_IDS = ["produce", "publish", "data"] as const;
export type MediaGroupId = (typeof MEDIA_GROUP_IDS)[number];

export interface MediaGroupDef {
  id: MediaGroupId;
  label: string;
  /** 首屏 Tab 上的一句说明。 */
  summary: string;
  /** 这一组里的区块锚点，顺序即页面顺序。 */
  anchors: readonly string[];
}

export const MEDIA_GROUPS: readonly MediaGroupDef[] = [
  {
    id: "produce",
    label: "生产",
    summary: "素材与结构、文案、视频工位",
    anchors: ["media-structures", "media-video", "media-episodes", "media-leads"],
  },
  {
    id: "publish",
    label: "发布",
    summary: "登录状态、发布记录、选资产与运营规则",
    anchors: [
      "media-login-status",
      "media-asset-publish",
      "media-health",
      "media-rules",
      "media-platforms",
    ],
  },
  {
    id: "data",
    label: "数据",
    summary: "今日概览、作品指标、数据反馈",
    anchors: ["media-overview", "media-data", "media-feedback"],
  },
];

export const DEFAULT_MEDIA_GROUP: MediaGroupId = "produce";

/** 去掉 `#`、只保留第一个片段；空值返回空串。 */
export function normalizeHash(hash: string): string {
  const raw = hash.trim().replace(/^#/, "");
  return raw.split(/[/?]/)[0] ?? "";
}

/** 锚点属于哪一组；不认识的锚点返回 null，页面不强行切 Tab。 */
export function groupForAnchor(idOrHash: string): MediaGroupId | null {
  const id = normalizeHash(idOrHash);
  if (!id) return null;
  for (const group of MEDIA_GROUPS) {
    if (group.anchors.includes(id)) return group.id;
  }
  return null;
}

/** 组内第一个锚点，用于切换 Tab 时写回地址栏。 */
export function firstAnchorOf(groupId: MediaGroupId): string {
  return MEDIA_GROUPS.find((group) => group.id === groupId)?.anchors[0] ?? "";
}
