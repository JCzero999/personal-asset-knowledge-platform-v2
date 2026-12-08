import type { ModuleManifest } from "@/core/modules/types";

/**
 * 自媒体运营。没有首页导航：入口在「运营 → 自媒体运营」，
 * 工作台概览里另有一张「今日运营」卡，点击进入同一页。
 *
 * 平台只做中控：期、各平台文案、数据、线索、规则；
 * 浏览器与官方接口的脏活放在本机桥接，桥接挂了平台照常可用。
 */
export const mediaManifest = {
  id: "media",
  title: "自媒体运营",
  summary: "把资产改写成各平台图文，排期、发布、登记数据，并把评论里的问题收回需求。",
  routes: [
    "admin/media/page.tsx",
    "api/admin/media/route.ts",
    "api/admin/media/asset-publish/route.ts",
    "api/admin/media/episodes/route.ts",
    "api/admin/media/episodes/[id]/route.ts",
    "api/admin/media/episodes/[id]/prepare/route.ts",
    "api/admin/media/episodes/[id]/publish/route.ts",
    "api/admin/media/copies/[id]/route.ts",
    "api/admin/media/collections/route.ts",
    "api/admin/media/collections/[id]/route.ts",
    "api/admin/media/metrics/route.ts",
    "api/admin/media/leads/route.ts",
    "api/admin/media/leads/import/route.ts",
    "api/admin/media/leads/[id]/route.ts",
    "api/admin/media/comments/route.ts",
    "api/admin/media/comments/collect/route.ts",
    "api/admin/media/settings/route.ts",
    "api/admin/media/feedback/analyze/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "media.plan",
      summary: "从生成知识包或外库资产起一期，选目标平台后按字数与标签规则一次生成文案。",
      applies: "想把一份资产做成小红书、公众号、抖音图文，先准备再发布时。",
      avoids: "不复制资产评分，不改资产本身，不调用模型硬凑文案。",
    },
    {
      id: "media.publish",
      summary: "按时把一期交给本机桥接发布，失败只记 failed，可重试、可暂停。",
      applies: "打开自动发布后，让到期的一期自己发出去时。",
      avoids: "不在平台里存账号密码或 Cookie，不伪造成功，不受限地连发。",
    },
    {
      id: "media.leads",
      summary: "把评论和私信里的问题只记题目文字，转成需求主题再进审核。",
      applies: "发布后有人问问题、想看看有没有新需求时。",
      avoids: "不保存评论者名字、账号、头像；线索不直接进知识库。",
    },
    {
      id: "media.comments",
      summary: "打开自己已发布的小红书作品，只读可见评论并去身份后进线索箱。",
      applies: "打开只读读取后，让运营循环每天读一次自己作品下的评论时。",
      avoids: "不回复、不点赞、不关注、不发私信；不读别人账号；不存 Cookie 或评论者身份。",
    },
  ],
} satisfies ModuleManifest;
