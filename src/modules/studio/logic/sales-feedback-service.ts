import { localDateKey, shiftDateKey } from "@/lib/commerce";
import { listingAgeDays, salesFeedback, type SalesFeedback } from "@/lib/sales-feedback";
import type { AppDatabase } from "@/server/db/client";

import { listGeneratedPacks } from "./pack-service";
import { listListingsForPack } from "./listing-service";
import { salesForPack } from "./revenue-service";

/**
 * 每份生成知识包的销售反馈（ADR-058）。
 *
 * 只读汇总：最近一次上架、最近 30 天归因成交、按销售维度给一个观察分。
 * 不写 objects，不改现有六维 / 五维评分，也不自动降级或归档。
 */

export interface PackSalesFeedback {
  packId: string;
  listed: boolean;
  listingAgeDays: number | null;
  soldCount: number;
  revenueFen: number;
  feedback: SalesFeedback;
}

export function salesFeedbackForPacks(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): PackSalesFeedback[] {
  const since = shiftDateKey(localDateKey(now), -29);

  return listGeneratedPacks(db, ownerSub).map((pack) => {
    const listings = listListingsForPack(db, ownerSub, pack.id);
    const listed = listings.find((item) => item.state === "listed");
    const latest = listed ?? listings.find((item) => item.state === "delisted");
    const sales = salesForPack(db, ownerSub, pack.id, since);
    const age = listingAgeDays(latest?.listedAt ?? null, now);

    const everListed = Boolean(listed ?? latest);

    return {
      packId: pack.id,
      listed: everListed,
      listingAgeDays: age,
      soldCount: sales.count,
      revenueFen: sales.amountFen,
      feedback: salesFeedback({
        listed: everListed,
        listingAgeDays: age,
        soldCount: sales.count,
        revenueFen: sales.amountFen,
      }),
    };
  });
}
