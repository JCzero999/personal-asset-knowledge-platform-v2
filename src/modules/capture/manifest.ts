import type { ModuleManifest } from "@/core/modules/types";

/**
 * 内容抓取（ADR-107，条目 42）。
 *
 * 没有首页入口：页面在「运营 → 内容抓取」（/admin/capture）。
 * v1 只把公众号（用户主动粘贴单篇链接）与 B站（公开搜索页 + 视频 / 专栏
 * 公开元数据）跑通；小红书、抖音、视频号如实降级为 skipped。
 * 抓到即进待处理素材池，转草稿复用现有「需求主题 → 生成知识包 → 外库草稿」。
 */
export const captureManifest = {
  id: "capture",
  title: "内容抓取",
  summary: "抓公众号单篇（本机 ego 浏览器）与 B站公开视频 / 专栏元数据，进内部素材池，可一键转现有草稿链路。",
  routes: [
    "admin/capture/page.tsx",
    "api/admin/capture/route.ts",
    "api/admin/capture/fetch/route.ts",
    "api/admin/capture/items/[id]/draft/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "capture.fetch",
      summary: "按保存的关键词或粘贴的单篇链接抓公开内容，归一成待处理素材并去重。",
      applies: "想在公众号 / B站找深度文章、热点或好卖的选题，先存成内部素材时。",
      avoids: "公众号只读用户粘贴的单篇，由本机 ego 浏览器正常打开；不自动搜索、不存密码 / Cookie、不绕验证码与风控；不下载视频；不做有封号风险的整站爬虫。",
    },
    {
      id: "capture.convert",
      summary: "把一条抓取内容转成需求主题，再复用现有生成知识包与外库草稿链路。",
      applies: "看过一条素材，想把它变成可审核、可发布的知识包草稿时。",
      avoids: "不新建平行生成链路；生成物仍带「生成内容」标记，不自动打分、不自动进内库。",
    },
  ],
} satisfies ModuleManifest;
