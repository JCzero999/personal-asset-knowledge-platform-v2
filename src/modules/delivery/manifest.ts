import type { ModuleManifest } from "@/core/modules/types";

/**
 * 交付与经营。没有首页导航：入口在「运营 → 交付与经营」。
 * 只登记渠道与算账，不发请求、不改收入看板口径。
 */
export const deliveryManifest = {
  id: "delivery",
  title: "交付与经营",
  summary: "登记卖货渠道与交付方式，按本月收入与开支算收支平衡和还差几单。",
  routes: [
    "admin/delivery/page.tsx",
    "api/admin/delivery/route.ts",
    "api/admin/delivery/costs/route.ts",
    "api/admin/delivery/costs/[id]/route.ts",
    "api/admin/delivery/orders/sync/route.ts",
    "api/admin/listing-assets/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "delivery.channels",
      summary: "列出当前与计划中的销售渠道，以及每个渠道用哪种交付方式。",
      applies: "想看清现在靠哪个渠道卖、下一刀接哪个渠道时。",
      avoids: "不存账号与密钥，不自动上架，不用非官方接口或 Cookie 采集。",
    },
    {
      id: "delivery.analysis",
      summary: "按本月收入与开支算净额、日均、还差几单够本、还差几单到目标。",
      applies: "每天看一眼有没有在赚钱，判断该加量还是换方向时。",
      avoids: "不把成本写进收入看板；没卖出时不把「还差几单」算成 0；不因没卖出否定内容。",
    },
    {
      id: "delivery.listing_assets",
      summary: "把闲鱼商品关联到资产，订单按商品归到资产；未关联的保持未知。",
      applies: "卖出后想知道「卖的是哪个资产、这个资产一共卖了多少」时。",
      avoids: "不新建商品主数据；不猜未关联订单；不改订单金额与收入口径。",
    },
  ],
} satisfies ModuleManifest;
