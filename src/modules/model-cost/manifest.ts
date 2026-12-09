import type { ModuleManifest } from "@/core/modules/types";

/**
 * 模型费用与花费统一出口（ADR-117）。没有独立页面：入口在「交付与经营」的
 * 「花费」区。所有数字从 DeepSeek 用量页同步；不写收入表、不写密钥。
 */
export const modelCostManifest = {
  id: "model-cost",
  title: "花费与模型成本",
  summary: "DeepSeek 用量页每 10 分钟同步一次：余额、累计消费、近 30 天消费 / 请求 / Tokens 与按模型拆分，供交付与经营页查看。",
  routes: [
    "api/admin/model-cost/settings/route.ts",
    "api/admin/model-cost/sync/route.ts",
    "api/admin/costs/route.ts",
    "api/admin/costs/summary/route.ts",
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
