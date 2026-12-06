import type { ModuleManifest } from "@/core/modules/types";

/**
 * 生成知识包。没有首页导航：入口在「系统 → 生成知识包」。
 * 产物与个人资产隔离，不写 objects，不参与现有打分。
 */
export const studioManifest = {
  id: "studio",
  title: "生成知识包",
  summary: "根据已通过的需求主题，结合内库资产生成带「生成内容」标记的知识包。",
  routes: [
    "admin/generated-packs/page.tsx",
    "admin/generated-packs/[id]/page.tsx",
    "api/admin/generated-packs/route.ts",
    "api/admin/generated-packs/[id]/export/route.ts",
    "api/admin/demand-topics/[id]/generate/route.ts",
    "api/admin/generated-packs/[id]/list/route.ts",
    "api/admin/generated-packs/[id]/promote/route.ts",
    "api/admin/commerce/listings/route.ts",
    "api/commerce/delivery/[token]/route.ts",
    "api/admin/revenue/route.ts",
    "admin/revenue/page.tsx",
  ],
  tools: [],
  skills: [
    {
      id: "studio.generate",
      summary: "把已通过的需求题目变成可用的新知识包，并标记为生成内容。",
      applies: "需求主题通过审核后，需要一份可以直接拿去用的知识包时。",
      avoids: "不从未审核题目生成；不把生成物写进知识库、不打分、不冒充用户实践过的原始知识。",
    },
    {
      id: "studio.list",
      summary: "通过闲管家官方接口把生成知识包上架，并提供稳定的交付下载链接。",
      applies: "知识包确认可用、想按低价多份卖时。",
      avoids: "不抓网页、不用个人 Cookie；官方没有无物流发货接口，发货由管家侧的自动发货消息发送下载链接。",
    },
    {
      id: "studio.revenue",
      summary: "只记闲鱼每日收入，按天汇总。",
      applies: "卖出知识包后记账。",
      avoids: "不把 AI 成本或其他开支放进这一期看板；不自动改个人资产评分。",
    },
    {
      id: "studio.sales-feedback",
      summary: "按最近 30 天成交给生成知识包一个销售反馈维度。",
      applies: "想知道哪份包卖得动、哪份该换封面或归档时。",
      avoids: "不把没卖出等同于内容不合格；不修改现有六维 / 五维评分，不自动降级。",
    },
  ],
} satisfies ModuleManifest;
