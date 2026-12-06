/**
 * 交付渠道登记表（ADR-066）。
 *
 * 这一份只描述「有哪些渠道、各自能做到什么、现在由谁执行」，
 * 不存密钥、不发请求、不写数据库。加一个新渠道 = 在这里加一条。
 */

export type ChannelState = "active" | "planned" | "paused";

/** 渠道当前具备的能力。上架与订单回写都由渠道外的积木承担，这里只声明有没有。 */
export type ChannelCapability =
  | "listing"
  | "auto-delivery"
  | "order-sync"
  | "manual-delivery";

export type DeliveryMediumId = "quark-pan" | "chat-text" | "email";

export interface DeliveryMedium {
  id: DeliveryMediumId;
  name: string;
  kind: "link" | "text" | "mail";
  state: ChannelState;
  note: string;
}

export interface DeliveryChannel {
  id: string;
  name: string;
  state: ChannelState;
  capabilities: readonly ChannelCapability[];
  /** 这个渠道当前实际在用的交付介质。 */
  mediums: readonly DeliveryMediumId[];
  /** 谁在执行：本机工具、人工、或尚未接入。不写账号与密钥。 */
  operator: string;
  note: string;
}

/** 交付介质：卖出去以后，东西以什么形式到买家手里。 */
export const DELIVERY_MEDIUMS: readonly DeliveryMedium[] = [
  {
    id: "quark-pan",
    name: "夸克网盘永久分享",
    kind: "link",
    state: "active",
    note: "付款后自动发链接与提取码；买家需登录夸克才能转存。",
  },
  {
    id: "chat-text",
    name: "聊天内全文",
    kind: "text",
    state: "active",
    note: "网盘打不开时的备用：把正文直接发在聊天里，排版会乱。",
  },
  {
    id: "email",
    name: "邮件发送",
    kind: "mail",
    state: "planned",
    note: "留给自有站点；闲鱼里发邮箱不合适。",
  },
];

export const DELIVERY_CHANNELS: readonly DeliveryChannel[] = [
  {
    id: "xianyu",
    name: "闲鱼",
    state: "active",
    capabilities: ["listing", "auto-delivery", "order-sync"],
    mediums: ["quark-pan", "chat-text"],
    operator: "本机开源工具 xianyu-auto-reply + 本机运营脚本",
    note: "目前唯一的真实成交渠道；普通卖家不能改价改标题，只能擦亮和删了重发。",
  },
  {
    id: "xiaohongshu",
    name: "小红书",
    state: "planned",
    capabilities: ["manual-delivery"],
    mediums: ["quark-pan"],
    operator: "人工",
    note: "没有合规的自动发货接口；要接先确认开放平台与店铺资质。",
  },
  {
    id: "douyin",
    name: "抖音",
    state: "planned",
    capabilities: ["manual-delivery"],
    mediums: ["quark-pan"],
    operator: "人工",
    note: "同上；不用个人 Cookie 或非官方接口。",
  },
  {
    id: "own-site",
    name: "自有站点",
    state: "planned",
    capabilities: ["listing", "auto-delivery"],
    mediums: ["quark-pan", "email"],
    operator: "未接入",
    note: "等域名与云端部署；接入后平台自己就能发货，不依赖第三方工具。",
  },
];

const BY_ID = new Map(DELIVERY_CHANNELS.map((item) => [item.id, item]));

export function channelById(id: string): DeliveryChannel | null {
  return BY_ID.get(id) ?? null;
}

export function activeChannels(): readonly DeliveryChannel[] {
  return DELIVERY_CHANNELS.filter((item) => item.state === "active");
}

export function plannedChannels(): readonly DeliveryChannel[] {
  return DELIVERY_CHANNELS.filter((item) => item.state === "planned");
}

/** 中文能力名，给界面用；不认识的 key 原样返回。 */
export function capabilityLabel(capability: ChannelCapability): string {
  switch (capability) {
    case "listing":
      return "自动上架";
    case "auto-delivery":
      return "自动发货";
    case "order-sync":
      return "订单回写";
    case "manual-delivery":
      return "人工发货";
  }
}
