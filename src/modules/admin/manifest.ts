import type { ModuleManifest } from "@/core/modules/types";

/** 管理壳：总览、用户、审计、系统状态。身份与词表服务仍在平台层。 */
export const adminManifest = {
  id: "admin",
  title: "系统",
  summary: "管理员查看对象规模、账号、审计与依赖状态。",
  nav: {
    key: "admin",
    label: "系统",
    icon: "settings",
    href: "/admin",
    adminOnly: true,
  },
  routes: [
    "admin/page.tsx",
    "admin/audit/page.tsx",
    "admin/llm/page.tsx",
    "admin/objects/page.tsx",
    "admin/roles/page.tsx",
    "admin/system/page.tsx",
    "admin/users/page.tsx",
    "admin/vocabulary/categories/page.tsx",
    "admin/vocabulary/formats/page.tsx",
    "admin/vocabulary/tags/page.tsx",
    "api/admin/audit/route.ts",
    "api/admin/roles/route.ts",
    "api/admin/usage-review/route.ts",
    "api/admin/users/route.ts",
    "api/admin/users/[id]/route.ts",
    "api/admin/value-metrics/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "admin.inspect",
      summary: "查看系统规模、失败队列与价值兜底计数。",
      applies: "管理员核对存储、同步失败和今日兜底次数。",
      avoids: "不从这里登录，不改 Logto，不暴露新的写接口。",
    },
  ],
} satisfies ModuleManifest;
