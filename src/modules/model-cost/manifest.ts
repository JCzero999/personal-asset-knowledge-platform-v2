import type { ModuleManifest } from "@/core/modules/types";

/**
 * 模型费用与花费实时看板（ADR-093 / ADR-105）。没有独立页面：入口在
 * 「交付与经营」的「花费」区。余额走官方接口；不写收入表、不写密钥。
 */
export const modelCostManifest = {
  id: "model-cost",
  title: "花费与模型成本",
  summary: "按渠道自动读取余额与消耗，DeepSeek 每 10 分钟一次，结果供交付与经营页查看。",
  routes: [
    "api/admin/model-cost/settings/route.ts",
    "api/admin/model-cost/sync/route.ts",
    "api/admin/costs/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "model-cost.summary",
      summary: "看 DeepSeek 当前余额、今日消耗、近 7 天消耗与最后采集状态。",
      applies: "想知道 AI 成本花了多少、余额还够不够时。",
      avoids: "不进收入看板，不改收入口径；不写密钥或完整接口响应。",
    },
  ],
} satisfies ModuleManifest;
