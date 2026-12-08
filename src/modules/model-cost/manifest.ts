import type { ModuleManifest } from "@/core/modules/types";

/**
 * 模型费用自动归集（ADR-093）。没有独立页面：入口在「交付与经营」的
 * 「模型成本」区。只读 DeepSeek 余额接口与用量页；不写收入表、不写密钥。
 */
export const modelCostManifest = {
  id: "model-cost",
  title: "模型成本",
  summary: "自动读取 DeepSeek 余额与逐日用量，按日保存在独立表里，供交付与经营页查看。",
  routes: ["api/admin/model-cost/settings/route.ts", "api/admin/model-cost/sync/route.ts"],
  tools: [],
  skills: [
    {
      id: "model-cost.summary",
      summary: "看 DeepSeek 当前余额、最近 7 天费用、本月合计与最后采集状态。",
      applies: "想知道 AI 成本花了多少、余额还够不够时。",
      avoids: "不进收入看板，不改收入口径；不写密钥或完整接口响应。",
    },
  ],
} satisfies ModuleManifest;
