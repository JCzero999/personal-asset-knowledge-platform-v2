import type { ModuleManifest } from "@/core/modules/types";

/**
 * 需求主题。没有首页导航：入口在「运营」目录里，不替换首页左侧四项和右侧三张卡。
 */
export const demandManifest = {
  id: "demand",
  title: "需求主题",
  summary: "记录公开渠道或手写的需求题目，等人审核。未审核的不当成确定需求。",
  routes: [
    "admin/demand-topics/page.tsx",
    "api/admin/demand-topics/route.ts",
    "api/admin/demand-topics/[id]/route.ts",
    "api/admin/demand-topics/collect/route.ts",
    "api/admin/demand-topics/auto-review/route.ts",
    "api/admin/demand-topics/[id]/revoke/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "demand.record",
      summary: "记下需求题目，并等人点通过或拒绝。",
      applies: "每天从已配置的合规渠道收集题目，或自己补一条，再在系统里审核。",
      avoids: "不把未审核题目当成确认需求，不写入知识库，不打分，不保存评论者身份。",
    },
  ],
} satisfies ModuleManifest;
