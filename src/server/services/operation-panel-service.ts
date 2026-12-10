import type { AppDatabase } from "@/server/db/client";
import type {
  AiNewsPanelData,
  CapturePanelData,
  DeliveryPanelData,
  DemandPanelData,
  PacksPanelData,
} from "@/lib/operation-panel-data";
import { CAPTURE_PLATFORM_POLICY } from "@/lib/content-capture";
import { describeDemandReport } from "@/lib/demand-topic";
import {
  demandCollectTriggerLabel,
  listDemandTopics,
  parseDemandCollectHour,
  readDemandCollectLastRun,
  readDemandCollectReport,
} from "@/modules/demand";
import {
  aiNewsCollectTriggerLabel,
  listAiNews,
  parseAiNewsCollectTime,
} from "@/modules/ai-news";
import {
  captureCollectTriggerLabel,
  contentFetchSummary,
  listContentFetchRuns,
  listContentItems,
  parseCaptureCollectTime,
} from "@/modules/capture";
import {
  listRadarCandidates,
  listRadarRuns,
  parseRadarCollectHour,
  radarCandidateCounts,
  radarCollectTriggerLabel,
  readKeywordCloudView,
  readRadarLastRun,
  readRadarSettings,
} from "@/modules/radar";
import { listGeneratedPacks, salesFeedbackForPacks } from "@/modules/studio";
import {
  deliveryOverview,
  fetchListingAssetOverview,
  orderAttributionOverview,
} from "@/modules/delivery";
import { costDashboard } from "@/modules/model-cost";

import { isScopePaused, readPlatformPause } from "./platform-pause-service";

/**
 * 组装河系抽屉需要的节点数据（ADR-120）。
 *
 * 与六个列表页使用同一批服务函数，不查询新的表、不改变任何规则；
 * 只把页面已经渲染的数据打包成 JSON。节点内一次取全，抽屉切换卫星时
 * 不再重复请求。
 */
export async function buildDemandPanelData(
  db: AppDatabase,
  ownerSub: string,
): Promise<DemandPanelData> {
  const hour = parseDemandCollectHour(process.env.DEMAND_COLLECT_HOUR);
  const radarHour = parseRadarCollectHour(process.env.RADAR_COLLECT_HOUR);

  let lastRun: string | null = null;
  let reportText: string | null = null;
  try {
    lastRun = readDemandCollectLastRun(db);
    const report = readDemandCollectReport(db);
    reportText = report ? describeDemandReport(report) : null;
  } catch {
    lastRun = null;
  }

  return {
    queue: listDemandTopics(db, "all"),
    keywordCloud: readKeywordCloudView(db, ownerSub),
    radar: {
      settings: readRadarSettings(db, ownerSub),
      counts: radarCandidateCounts(db, ownerSub),
      candidates: listRadarCandidates(db, ownerSub, "pending"),
      runs: listRadarRuns(db, ownerSub, 6),
      lastRun: readRadarLastRun(db),
      collectTrigger: radarCollectTriggerLabel(radarHour),
    },
    collect: {
      autoOn: process.env.DEMAND_COLLECT_ENABLED !== "false",
      trigger: demandCollectTriggerLabel(hour),
      lastRun,
      reportText,
    },
  };
}

export function buildAiNewsPanelData(db: AppDatabase): AiNewsPanelData {
  const trigger = aiNewsCollectTriggerLabel(
    parseAiNewsCollectTime(process.env.AI_NEWS_COLLECT_TIME),
  );
  return { list: listAiNews(db, { limit: 60 }), trigger };
}

export function buildCapturePanelData(
  db: AppDatabase,
  ownerSub: string,
): CapturePanelData {
  const trigger = captureCollectTriggerLabel(
    parseCaptureCollectTime(process.env.CAPTURE_COLLECT_TIME),
  );
  return {
    items: listContentItems(db, ownerSub, { limit: 60 }),
    summary: contentFetchSummary(db, ownerSub),
    runs: listContentFetchRuns(db, ownerSub, 20),
    platforms: CAPTURE_PLATFORM_POLICY,
    trigger,
  };
}

export function buildPacksPanelData(
  db: AppDatabase,
  ownerSub: string,
): PacksPanelData {
  return {
    approved: listDemandTopics(db, "approved"),
    packs: listGeneratedPacks(db, ownerSub),
    feedback: salesFeedbackForPacks(db, ownerSub),
  };
}

export async function buildDeliveryPanelData(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): Promise<DeliveryPanelData> {
  const pause = readPlatformPause(db);
  return {
    overview: deliveryOverview(db, ownerSub, now),
    attribution: orderAttributionOverview(db, ownerSub),
    listingAssets: await fetchListingAssetOverview(db, ownerSub, {
      skipPlatform: isScopePaused(pause, "xianyu"),
      skipPlatformReason: "闲鱼已永久停用，未读取在售列表",
    }),
    costs: costDashboard(db, ownerSub, now),
  };
}
