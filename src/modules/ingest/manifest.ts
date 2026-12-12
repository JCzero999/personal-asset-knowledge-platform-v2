import type { ModuleManifest } from "@/core/modules/types";

/**
 * 内容获取 → 资产工作台流水线（ADR-136）。
 *
 * 没有首页入口：页面在「运营 → 内容入库」（/admin/ingest）。每天 07:00
 * （可配置）由既有 ops-loop 抓三个固定 AI 源，去重、AI 初判；新闻只进
 * 新闻池，evergreen 才转外库资产草稿并接入既有评分生命周期。分类 / 标签
 * 可新增但先复用相近词条，变更留审计。不发布、不碰闲鱼、不新增常驻进程。
 */
export const ingestManifest = {
  id: "ingest",
  title: "内容入库",
  summary: "每天从 AI Hot / GitHub Trending / HF Papers 抓公开内容，分新闻与常青内容；只有常青内容自动转资产草稿并交给既有生命周期。",
  routes: [
    "admin/ingest/page.tsx",
    "api/admin/ingest/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "ingest.daily",
      summary: "看最近一次内容入库运行：抓了多少、去重多少、新闻池多少、通过初判多少、转了多少草稿。",
      applies: "想知道资产工作台昨天 / 今天有没有自己进新内容时。",
      avoids: "只读公开页面，不登录他人账号、不互动、不发布；不把密钥 / Cookie / 账号信息写进日志。",
    },
    {
      id: "ingest.run",
      summary: "手工跑一轮入库（npm run ingest:run -- --dry-run 只抓取统计）。",
      applies: "想验证三个源是否还能取到数据，或补跑一次时。",
      avoids: "不新增常驻进程；失败只记录，不重试轰炸。",
    },
  ],
} satisfies ModuleManifest;
