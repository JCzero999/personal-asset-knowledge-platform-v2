/**
 * 本机运营循环（ADR-067 / ADR-068 / ADR-069）。
 *
 * 每 10 分钟一轮，只做五件事：
 * 1. 调用 delivery 模块的 syncOrders，把本机闲鱼工具里的成交订单记成收入；
 * 2. 到点采集需求（抖音热点词 / X 搜索，缺密钥就跳过）；
 * 3. 跑自媒体运营：需求规则自动通过、到期的期交给本机桥接发布；
 * 4. 每天第一次运行时，只读读取自己已发布小红书作品下的评论，写进线索箱；
 * 5. 每天第一次运行时，抓一次关键搜索词下自己商品的排名，写进 data/ops/snapshots.jsonl。
 *
 * 业务规则都在模块里，这个文件只负责「什么时候跑」。
 * 跑法：node node_modules/tsx/dist/cli.mjs scripts/ops-loop.mts
 */
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { syncOrders } from "../src/modules/delivery/logic/order-sync";
import { ensureXianyuTokenFresh, xianyuFetch } from "../src/modules/delivery";
import { runDemandCollectTick } from "../src/modules/demand";
import { runKeywordCloudTick, runRadarCollectTick } from "../src/modules/radar";
import { runAiNewsCollectTick } from "../src/modules/ai-news";
import { runCaptureCollectTick } from "../src/modules/capture";
import { readIngestEnabled, runIngestTick } from "../src/modules/ingest";
import {
  collectOwnComments,
  createLoginProbe,
  createOpsNotifiersFromEnv,
  DEFAULT_APP_PROBE_URL,
  LocalToastNotifier,
  readAutoReviewSettings,
  readMediaSettings,
  resolveOwnerActor,
  runDailyDemandAssembly,
  runAutoMetricCollectTick,
  runMediaTick,
  runPendingPublishReminder,
  runWeeklyFeedbackTick,
  safeRunOpsHealthCheck,
} from "../src/modules/media";
import type { ActorContext } from "../src/server/authz";
import { openDatabase } from "../src/server/db/client";
import { modelCostSummary, runModelCostUsageTick } from "../src/modules/model-cost";
import { runAutoVideoMetricCollectTick } from "../src/modules/video";
import {
  PLATFORM_SCOPES,
  XIANYU_DISABLED_MESSAGE,
  isScopePaused,
  readPlatformPause,
  type PlatformPauseState,
  type PlatformScope,
} from "../src/server/services/platform-pause-service";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走；两者都没有就整轮跳过。
}

const DB_FILE = process.env.DATABASE_PATH?.trim() || "data/app.db";
const OPS_DIR = process.env.OPS_DIR?.trim() || "data/ops";
const SNAPSHOTS = `${OPS_DIR}/snapshots.jsonl`;
const STATUS = `${OPS_DIR}/status.json`;
const ALERTS = `${OPS_DIR}/alerts.json`;
const ALERT_HISTORY = `${OPS_DIR}/alerts.jsonl`;
const PENDING_PUBLISH_STATE = `${OPS_DIR}/pending-publish.json`;
const LOOP_PID_FILE = `${OPS_DIR}/loop.pid`;
const INTERVAL_MS = 10 * 60 * 1000;
const BRIDGE_BASE = (process.env.MEDIA_BRIDGE_BASE_URL || `http://127.0.0.1:${process.env.MEDIA_BRIDGE_PORT || 9400}`).replace(/\/$/, "");
const BRIDGE_TOKEN = process.env.MEDIA_BRIDGE_TOKEN || "";
const APP_PROBE_URL = process.env.OPS_APP_PROBE_URL || DEFAULT_APP_PROBE_URL;
const LOCAL_TOAST = new LocalToastNotifier();
const NOTIFIERS = createOpsNotifiersFromEnv({ historyFile: ALERT_HISTORY, toast: LOCAL_TOAST });
const startedAt = stamp();
let tickCount = 0;

/**
 * 主人 sub 只从环境变量或上一轮 status.json 读取，不在代码里写死任何账号。
 * 两处都没有时在启动阶段停下，避免用假身份空跑。
 */
function resolveOwnerSub(): string {
  const fromEnv = process.env.OPS_OWNER_SUB?.trim();
  if (fromEnv) return fromEnv;
  try {
    const body = JSON.parse(readFileSync(STATUS, "utf8")) as { ownerSub?: unknown };
    if (typeof body.ownerSub === "string" && body.ownerSub.trim()) {
      return body.ownerSub.trim();
    }
  } catch {
    // 没有 status.json 或读不到时落到下面的明确报错。
  }
  throw new Error(
    "没有配置 OPS_OWNER_SUB，status.json 里也没有 ownerSub；请把主人的 sub 写进 .env.local 的 OPS_OWNER_SUB",
  );
}

const OWNER = resolveOwnerSub();

/** 自己在售的商品；这份清单只用于排名快照，不影响记账。 */
const ITEMS: Record<string, string> = {
  "1104700050941": "虚拟资料副业",
  "1105831869243": "小红书起号",
  "1103752319659": "虚拟资料首单",
  "1103752251919": "知识管理整理",
  "1104705330063": "简历初筛",
  "1106930888457": "Excel模板",
  "1104704890878": "副业项目筛选",
};

const KEYWORDS = ["虚拟资料 变现", "小红书 起号", "知识包", "简历 模板", "Excel 模板", "副业 项目"];

/**
 * 启动时把 OPS_OWNER_SUB 解析成主人 actor。
 * sub 不在 users 表或已停用时直接抛错，不把假身份写进审计，也不空跑。
 */
function loadOwnerActor(): ActorContext {
  const handle = openDatabase({ file: DB_FILE, migrate: false });
  try {
    return resolveOwnerActor(handle.db, OWNER);
  } finally {
    handle.close();
  }
}

function stamp(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

async function toolApi(path: string, body?: unknown): Promise<unknown> {
  const result = await xianyuFetch(`/api/v1${path}`, {
    method: body ? "POST" : "GET",
    body,
    timeoutMs: 90_000,
  });
  if (!result.ok) {
    throw new Error(
      result.kind === "missing-config" ? "没有配置本机工具地址或 token" : result.error,
    );
  }
  return result.response.json();
}

function todayKey(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function alreadySnapshotted(today: string): boolean {
  try {
    return readFileSync(SNAPSHOTS, "utf8")
      .split("\n")
      .some((line) => line.includes(`"date":"${today}"`));
  } catch {
    return false;
  }
}

async function snapshot(): Promise<void> {
  const today = todayKey();
  if (alreadySnapshotted(today)) return;

  const row: {
    date: string;
    ts: string;
    keywords: Record<string, { total?: number; hits?: Record<string, unknown>; error?: string }>;
  } = { date: today, ts: stamp(), keywords: {} };

  for (const keyword of KEYWORDS) {
    try {
      const response = (await toolApi("/search/items", {
        keyword,
        page: 1,
        page_size: 30,
      })) as { data?: { items?: { item_id?: unknown; want_count?: unknown }[] } };
      const items = response.data?.items ?? [];
      const hits: Record<string, { rank: number; want: unknown }> = {};
      items.forEach((item, index) => {
        const label = ITEMS[String(item.item_id)];
        if (label) hits[label] = { rank: index + 1, want: item.want_count };
      });
      row.keywords[keyword] = { total: items.length, hits };
    } catch (error) {
      row.keywords[keyword] = { error: String(error).slice(0, 120) };
    }
  }

  appendFileSync(SNAPSHOTS, `${JSON.stringify(row)}\n`);
  console.log(stamp(), "今日排名快照已写入");
}

function writeStatus(db: ReturnType<typeof openDatabase>["db"], extra: Record<string, unknown>): void {
  const rows = db.$client
    .prepare("select coalesce(sum(amount_fen),0) as revenue, count(*) as n from revenue_entries where owner_sub = ?")
    .get(OWNER) as { revenue: number; n: number };
  const costs = db.$client
    .prepare("select coalesce(sum(amount_fen),0) as total from operating_costs where owner_sub = ?")
    .get(OWNER) as { total: number };
  // 费用统一出口（ADR-117）：日报自动化只读这一份，和花费页 / 接口同源。
  const modelCost = modelCostSummary(db, OWNER);

  writeFileSync(
    STATUS,
    JSON.stringify(
      {
        updated_at: stamp(),
        revenue_fen: rows.revenue,
        cost_fen: costs.total,
        net_fen: rows.revenue - costs.total,
        order_count: rows.n,
        breakeven: rows.revenue >= costs.total,
        model_cost: {
          provider: modelCost.provider,
          currency: modelCost.currency,
          timezone: modelCost.timezone,
          balance_fen: modelCost.balance.normalFen,
          bonus_balance_fen: modelCost.balance.bonusFen,
          total_balance_fen: modelCost.balance.totalFen,
          cumulative_cost_fen: modelCost.cumulativeCostFen,
          period_days: modelCost.period.days,
          period_start_date: modelCost.period.startDate,
          period_end_date: modelCost.period.endDate,
          period_cost_fen: modelCost.period.costFen,
          period_requests: modelCost.period.requests,
          period_tokens: modelCost.period.tokens,
          today_cost_fen: modelCost.today?.costFen ?? null,
          models: modelCost.models,
          stale: modelCost.status.stale,
          state: modelCost.status.state,
          login: modelCost.status.login,
          reason: modelCost.status.reason,
          captured_at: modelCost.status.capturedAt,
        },
        // 兼容旧运营河系 / 日报的字段；数字全部来自上面同一份 summary。
        costChannels: {
          startedAt: modelCost.generatedAt,
          finishedAt: modelCost.generatedAt,
          results: modelCost.channels.map((channel) => ({
            code: channel.code,
            name: channel.name,
            status: channel.lastStatus === "never" ? "skipped" : channel.lastStatus,
            reason: channel.lastReason,
            balanceFen: channel.balanceFen,
            consumptionFen: channel.todayConsumptionFen,
            rechargeFen: 0,
            capturedAt: channel.lastCapturedAt,
          })),
          skipped: [],
        },
        ...extra,
      },
      null,
      2,
    ),
  );
}

/** 每个范围暂停时，本轮要跳过的平台动作（只用于 status.json 留痕）。 */
const SCOPE_SKIPPED_ITEMS: Record<PlatformScope, string[]> = {
  xianyu: ["xianyu-token-refresh", "order-sync", "rank-snapshot"],
  media: ["publish", "schedule-dispatch", "login-probe", "comments"],
  metrics: ["metrics", "video-metrics"],
  radar: ["radar", "demand-collect", "capture"],
  news: ["ai-news"],
  cost: ["model-cost-usage"],
};

function platformScopeSummary(state: PlatformPauseState): Record<string, unknown> {
  return Object.fromEntries(
    PLATFORM_SCOPES.map((scope) => [
      scope,
      {
        active: isScopePaused(state, scope),
        reason: state.scopes[scope].reason,
      },
    ]),
  );
}

function skippedItemsForScopes(state: PlatformPauseState): string[] {
  return PLATFORM_SCOPES.flatMap((scope) =>
    isScopePaused(state, scope) ? SCOPE_SKIPPED_ITEMS[scope] : [],
  );
}

function pausedScopeLabel(state: PlatformPauseState): string {
  return PLATFORM_SCOPES.filter((scope) => isScopePaused(state, scope)).join(" / ");
}

let tickRunning = false;

async function tick(): Promise<void> {
  if (tickRunning) {
    console.log(stamp(), "上一轮还没结束，跳过本次");
    return;
  }
  tickRunning = true;
  try {
    await tickOnce();
  } finally {
    tickRunning = false;
  }
}

async function tickOnce(): Promise<void> {
  const handle = openDatabase({ file: DB_FILE, migrate: false });
  try {
    // 平台自动化暂停（ADR-124 / ADR-125）：全局总开关打开时整轮停摆；
    // 否则按范围分别判断，闲鱼默认永久暂停，其余范围默认照常运行。
    const pause = readPlatformPause(handle.db);
    if (pause.active) {
      tickCount += 1;
      writeStatus(handle.db, {
        ownerSub: ownerActor.sub,
        paused: true,
        platformPause: pause,
        platformScopes: platformScopeSummary(pause),
        lastTickAt: stamp(),
        run: {
          outcome: "platform paused",
          at: stamp(),
          reason: pause.reason,
          skipped: [
            "publish",
            "schedule-dispatch",
            "login-probe",
            "comments",
            "metrics",
            "radar",
            "demand-collect",
            "ai-news",
            "capture",
            "xianyu-token-refresh",
            "order-sync",
            "model-cost-usage",
            "feedback",
            "rank-snapshot",
          ],
        },
      });
      console.log(
        stamp(),
        "platform paused — 全局总开关打开，本轮跳过所有平台相关动作",
        pause.reason ? `（${pause.reason}）` : "",
      );
      return;
    }

    const xianyuPaused = isScopePaused(pause, "xianyu");
    const mediaPaused = isScopePaused(pause, "media");
    const metricsPaused = isScopePaused(pause, "metrics");
    const radarPaused = isScopePaused(pause, "radar");
    const newsPaused = isScopePaused(pause, "news");
    const costPaused = isScopePaused(pause, "cost");
    const skippedThisTick = skippedItemsForScopes(pause);
    if (skippedThisTick.length > 0) {
      console.log(
        stamp(),
        "本轮按范围暂停：",
        pausedScopeLabel(pause),
        "— 跳过",
        skippedThisTick.join("、"),
      );
    }

    // 闲鱼登录态续期（ADR-098）：每轮检查剩余有效期，< 6 小时就换新 token。
    // 失败只记录，不拖垮订单同步与其它运营动作；订单 / 商品请求遇 401 仍会自行刷新一次。
    let xianyuAuth: unknown = null;
    if (xianyuPaused) {
      xianyuAuth = { refreshed: false, reason: XIANYU_DISABLED_MESSAGE };
      console.log(stamp(), "闲鱼已永久停用，跳过 token 续期");
    } else {
      try {
        const result = await ensureXianyuTokenFresh();
        xianyuAuth = result;
        if (result.refreshed) {
          console.log(stamp(), "闲鱼登录态已续期，新的 access 到期：", result.expiresAt);
        } else if (result.reason) {
          console.log(stamp(), "闲鱼登录态未续期：", result.reason);
        }
      } catch (error) {
        xianyuAuth = { refreshed: false, reason: String(error).slice(0, 200) };
        console.log(stamp(), "闲鱼登录态续期失败：", error);
      }
    }

    let synced: unknown = null;
    if (xianyuPaused) {
      synced = { skipped: true, reason: XIANYU_DISABLED_MESSAGE };
      console.log(stamp(), "闲鱼已永久停用，跳过订单同步");
    } else {
      try {
        const result = await syncOrders(handle.db, ownerActor, {});
        synced = result;
        if (result.skipped) {
          console.log(stamp(), "订单同步跳过：", result.reason);
        } else if (result.created > 0) {
          console.log(stamp(), "新订单入账：", result.createdOrders.join(", "));
        }
      } catch (error) {
        console.log(stamp(), "订单同步失败：", error);
      }
    }

    let demand: unknown = null;
    if (radarPaused) {
      demand = { status: "skipped", reason: "选题雷达与内容采集范围已暂停" };
      console.log(stamp(), "雷达范围已暂停，跳过需求采集");
    } else {
      try {
        demand = await runDemandCollectTick(handle.db);
        if (demand) console.log(stamp(), "需求采集完成");
      } catch (error) {
        console.log(stamp(), "需求采集失败：", error);
      }
    }

    let radar: unknown = null;
    if (radarPaused) {
      radar = { status: "skipped", reason: "选题雷达与内容采集范围已暂停" };
      console.log(stamp(), "雷达范围已暂停，跳过选题雷达");
    } else {
      try {
        const result = await runRadarCollectTick(handle.db, ownerActor);
        radar = result;
        if (result) {
          console.log(
            stamp(),
            "选题雷达完成：新增",
            result.inserted,
            "，重复",
            result.duplicates,
          );
        }
      } catch (error) {
        console.log(stamp(), "选题雷达失败：", error);
      }
    }

    // AI 热点（ADR-102）：每天本地 07:10 后从 AIHOT 公开 JSON 接口抓一次。
    // 失败只记录，不拖垮雷达、发布与其它 tick。
    let aiNews: unknown = null;
    if (newsPaused) {
      aiNews = { status: "skipped", reason: "AI 热点范围已暂停" };
      console.log(stamp(), "AI 热点范围已暂停，跳过采集");
    } else {
      try {
        const result = await runAiNewsCollectTick(handle.db, ownerActor);
        if (result) {
          aiNews = {
            status: result.status,
            itemsFetched: result.itemsFetched,
            hotFetched: result.hotFetched,
            inserted: result.inserted,
            updated: result.updated,
            reason: result.reason,
          };
          console.log(
            stamp(),
            "AI 热点采集：",
            result.status,
            `精选 ${result.itemsFetched} / 热榜 ${result.hotFetched}，新增 ${result.inserted}`,
          );
        }
      } catch (error) {
        console.log(stamp(), "AI 热点采集失败：", error);
        aiNews = { status: "failed", reason: String(error).slice(0, 200) };
      }
    }

    // 关键词词云（ADR-106）：AIHOT 采集后每天生成一次；没有新数据就沿用
    // 上一份并标注。失败只记录，不拖垮雷达、发布与其它 tick。
    let keywordCloud: unknown = null;
    try {
      const result = await runKeywordCloudTick(handle.db, ownerActor);
      if (result) {
        keywordCloud = {
          status: result.status,
          wordCount: result.wordCount,
          reason: result.reason,
        };
        console.log(
          stamp(),
          "关键词词云：",
          result.status,
          result.status === "ok" ? `${result.wordCount} 个词` : result.reason ?? "",
        );
      }
    } catch (error) {
      console.log(stamp(), "关键词词云生成失败：", error);
      keywordCloud = { status: "failed", reason: String(error).slice(0, 200) };
    }


    // 内容抓取（ADR-107）：每天本地 08:20 后用雷达关键词抓一轮 B站，
    // 公众号固定记一条 skipped 原因。失败只记录，不拖垮后续 tick。
    let capture: unknown = null;
    if (radarPaused) {
      capture = { status: "skipped", reason: "选题雷达与内容采集范围已暂停" };
      console.log(stamp(), "雷达范围已暂停，跳过内容抓取");
    } else {
      try {
        const result = await runCaptureCollectTick(handle.db, ownerActor);
        if (result) {
          capture = {
            keyword: result.keyword,
            bilibili: result.bilibili?.status ?? null,
            inserted: result.bilibili?.inserted ?? 0,
            reason: result.reason,
          };
          console.log(
            stamp(),
            "内容抓取：",
            result.keyword ?? "无关键词",
            result.bilibili ? result.bilibili.status : "skipped",
            "新增",
            result.bilibili?.inserted ?? 0,
          );
        }
      } catch (error) {
        console.log(stamp(), "内容抓取失败：", error);
        capture = { status: "failed", reason: String(error).slice(0, 200) };
      }
    }

    // 内容入库（ADR-136）：每天本地 07:00 后抓 AI Hot / GitHub Trending /
    // HF Papers 各一次，去重、AI 初判、转外库资产草稿并接入既有评分队列。
    // AI Hot 跟 news 范围，GitHub / HF 走桥接跟 radar 范围；都暂停时整轮跳过。
    let ingest: unknown = null;
    const ingestEnabled = readIngestEnabled(handle.db);
    if (!ingestEnabled) {
      ingest = { status: "skipped", reason: "内容入库每日开关关闭" };
      console.log(stamp(), "内容入库每日开关关闭，跳过");
    } else if (newsPaused && radarPaused) {
      ingest = { status: "skipped", reason: "AI 热点与内容采集范围均已暂停" };
      console.log(stamp(), "AI 热点与内容采集范围均已暂停，跳过内容入库");
    } else {
      try {
        const result = await runIngestTick(handle.db, ownerActor, {
          allowAihot: !newsPaused,
          allowBrowser: !radarPaused,
        });
        if (result) {
          ingest = {
            status: result.status,
            fetched: result.fetched,
            inserted: result.inserted,
            duplicates: result.duplicates,
            passed: result.passed,
            rejected: result.rejected,
            news: result.news,
            drafted: result.drafted,
            failed: result.failed,
            reason: result.reason,
          };
          console.log(
            stamp(),
            "内容入库：",
            result.status,
            `抓取 ${result.fetched} / 新增 ${result.inserted} / 去重 ${result.duplicates} / 通过 ${result.passed} / 新闻池 ${result.news} / 转草稿 ${result.drafted}`,
          );
        }
      } catch (error) {
        console.log(stamp(), "内容入库失败：", error);
        ingest = { status: "failed", reason: String(error).slice(0, 200) };
      }
    }

    let media: unknown = null;
    if (mediaPaused) {
      media = {
        status: "skipped",
        reason: "自媒体发布与登录检测范围已暂停",
        approved: 0,
        scheduled: 0,
        dispatched: 0,
        login: null,
        errors: [],
      };
      console.log(stamp(), "自媒体范围已暂停，跳过自动发布 / 排期 / 登录检测");
    } else {
      try {
        const result = await runMediaTick(handle.db, {
          actor: ownerActor,
          // 每日一次只读登录检测并记快照（ADR-109）；当天已有快照就不再开浏览器。
          loginProbe: createLoginProbe(),
        });
        media = {
          approved: result.autoReview.approved,
          scheduled: result.scheduling.scheduled.length,
          dispatched: result.dispatched,
          login: result.login
            ? {
                checked: result.login.checked,
                missing: result.login.results
                  .filter((item) => item.status === "missing")
                  .map((item) => item.platform),
                unknown: result.login.results
                  .filter((item) => item.status === "unknown")
                  .map((item) => item.platform),
              }
            : null,
          errors: result.errors,
        };
        if (result.autoReview.approved > 0) {
          console.log(stamp(), "自动通过需求：", result.autoReview.approved, "条");
        }
        if (result.scheduling.scheduled.length > 0) {
          console.log(
            stamp(),
            "自动排期：",
            result.scheduling.scheduled
              .map((item) => `${item.episodeId} → ${item.publishAt}`)
              .join("，"),
          );
        }
        if (result.dispatched > 0) {
          console.log(stamp(), "自动发布期数：", result.dispatched);
        }
        for (const outcome of result.outcomes) {
          if (outcome.staleRetried > 0) {
            console.log(
              stamp(),
              "发布超时重试：",
              outcome.episodeId,
              `${outcome.staleRetried} 条`,
            );
          }
        }
      } catch (error) {
        console.log(stamp(), "运营循环失败：", error);
      }
    }

    let assembly: unknown = null;
    try {
      const result = await runDailyDemandAssembly(handle.db, ownerActor);
      assembly = result;
      if (result.status === "done") {
        console.log(
          stamp(),
          "自动装配完成：",
          result.demandTopicId,
          "→",
          result.packId,
          "→",
          result.episodeId,
        );
      } else if (result.status === "failed") {
        console.log(stamp(), "自动装配失败：", result.reason);
      }
    } catch (error) {
      // 装配失败已在运行记录里留痕；这里只兜底记录本身写入失败。
      console.log(stamp(), "自动装配异常：", error);
    }

    let comments: unknown = null;
    if (mediaPaused) {
      comments = { status: "skipped", reason: "自媒体发布与登录检测范围已暂停" };
      console.log(stamp(), "自媒体范围已暂停，跳过评论收集");
    } else {
      try {
        const result = await collectOwnComments(handle.db, ownerActor);
        comments = {
          status: result.status,
          worksScanned: result.worksScanned,
          commentsFound: result.commentsFound,
          leadsCreated: result.leadsCreated,
          duplicates: result.duplicates,
          reason: result.reason,
        };
        if (result.status === "ok" && result.leadsCreated > 0) {
          console.log(stamp(), "评论入线索：", result.leadsCreated, "条");
        }
      } catch (error) {
        // collectOwnComments 自己会把桥接失败记成 failed；这里只兜底未预期错误。
        console.log(stamp(), "评论读取失败：", error);
      }
    }

    // 作品数据自动采集（ADR-084）：每天固定窗口跑一轮，最多 5 个作品；
    // 每个作品每天最多一次，已有人工登记的不覆盖。
    let metricsCollect: unknown = null;
    if (metricsPaused) {
      metricsCollect = { status: "skipped", reason: "作品数据采集范围已暂停" };
      console.log(stamp(), "指标范围已暂停，跳过图文作品数据采集");
    } else {
      try {
        const result = await runAutoMetricCollectTick(handle.db, ownerActor);
        if (result) {
          metricsCollect = {
            status: result.status,
            attempted: result.attempted,
            collected: result.collected,
            skipped: result.skipped,
            failed: result.failed,
            reason: result.reason,
            works: result.works.slice(0, 10),
          };
          if (result.collected > 0) {
            console.log(stamp(), "作品数据自动采集：", result.collected, "条");
          } else if (result.status === "skipped" && result.reason) {
            console.log(stamp(), "作品数据自动采集跳过：", result.reason);
          }
        }
      } catch (error) {
        // 自动采集失败不能拖垮主 tick；人工登记与其它运营动作照常。
        console.log(stamp(), "作品数据自动采集失败：", error);
        metricsCollect = {
          status: "failed",
          attempted: 0,
          collected: 0,
          skipped: 0,
          failed: 0,
          reason: String(error).slice(0, 200),
          works: [],
        };
      }
    }

    // 视频指标自动采集（ADR-101）：沿用同一个 05:20 窗口，独立 last_run；
    // 只读已登记发布的视频，视频号 / B站 本期如实 skipped。
    let videoMetricsCollect: unknown = null;
    if (metricsPaused) {
      videoMetricsCollect = { status: "skipped", reason: "作品数据采集范围已暂停" };
      console.log(stamp(), "指标范围已暂停，跳过视频作品数据采集");
    } else {
      try {
        const result = await runAutoVideoMetricCollectTick(handle.db, ownerActor);
        if (result) {
          videoMetricsCollect = {
            status: result.status,
            attempted: result.attempted,
            collected: result.collected,
            skipped: result.skipped,
            failed: result.failed,
            reason: result.reason,
            works: result.works.slice(0, 10),
          };
          if (result.collected > 0) {
            console.log(stamp(), "视频数据自动采集：", result.collected, "条");
          } else if (result.status === "skipped" && result.reason) {
            console.log(stamp(), "视频数据自动采集跳过：", result.reason);
          }
        }
      } catch (error) {
        // 视频采集失败不能拖垮图文采集、发布与其它运营动作。
        console.log(stamp(), "视频数据自动采集失败：", error);
        videoMetricsCollect = {
          status: "failed",
          attempted: 0,
          collected: 0,
          skipped: 0,
          failed: 0,
          reason: String(error).slice(0, 200),
          works: [],
        };
      }
    }

    // 费用统一采集（ADR-117）：每 10 分钟通过本机桥接读取 DeepSeek 用量页
    // 背后的三个官方只读接口，写逐日逐模型与汇总快照。失败保留上次数据，
    // 由读取层标 stale 与原因；不写 0 假数，不影响发布 / 装配等其它动作。
    let modelCost: unknown = null;
    if (costPaused) {
      modelCost = { status: "skipped", reason: "费用采集范围已暂停" };
      console.log(stamp(), "费用采集范围已暂停，跳过本轮");
    } else {
      try {
        const result = await runModelCostUsageTick(handle.db, ownerActor);
        modelCost = {
          status: result.status,
          reason: result.reason,
          capturedAt: result.capturedAt,
          balanceFen: result.balanceFen,
          cumulativeCostFen: result.cumulativeCostFen,
          periodCostFen: result.periodCostFen,
          periodRequests: result.periodRequests,
          periodTokens: result.periodTokens,
          snapshotCount: result.snapshotCount,
        };
        if (result.status === "ok") {
          console.log(
            stamp(),
            "费用采集：",
            `余额 ${result.balanceFen ?? "—"} 分`,
            `累计 ${result.cumulativeCostFen ?? "—"} 分`,
            `近 30 天 ${result.periodCostFen ?? "—"} 分`,
            `${result.periodRequests ?? "—"} 次请求`,
          );
        } else {
          console.log(stamp(), "费用采集跳过 / 失败：", result.reason);
        }
      } catch (error) {
        // 采集失败不能拖垮主 tick；页面会显示运行记录与上次成功数据。
        console.log(stamp(), "费用采集失败：", error);
        modelCost = {
          status: "failed",
          reason: String(error).slice(0, 200),
        };
      }
    }

    // 数据反馈（ADR-096）：每周固定窗口跑一次，默认周一 06:30；同一天只保留一份结果。
    let feedback: unknown = null;
    try {
      const result = await runWeeklyFeedbackTick(handle.db, ownerActor);
      if (result) {
        feedback = {
          status: result.status,
          reason: result.reason,
          runId: result.run?.id ?? null,
          sampleCount: result.run?.sampleCount ?? 0,
          sufficientPlatforms: result.run?.sufficientPlatforms ?? 0,
          insights: result.run?.llmStatus ?? null,
        };
        console.log(
          stamp(),
          "数据反馈分析：",
          result.status,
          result.run ? `样本 ${result.run.sampleCount} 条` : result.reason,
        );
      }
    } catch (error) {
      // 分析失败不能拖垮主 tick；页面仍能看到上一次结果。
      console.log(stamp(), "数据反馈分析失败：", error);
      feedback = { status: "failed", reason: String(error).slice(0, 200) };
    }

    // 公众号永远停在「发表」前由人点；每份文案每个本地日最多弹一次汇总。
    let pendingPublish: unknown = null;
    try {
      const result = await runPendingPublishReminder({
        db: handle.db,
        ownerSub: ownerActor.sub,
        now: new Date(),
        stateFile: PENDING_PUBLISH_STATE,
        toast: LOCAL_TOAST,
      });
      pendingPublish = {
        checkedAt: result.checkedAt,
        count: result.pending.length,
        items: result.pending.slice(0, 10),
        notified: result.notified.length,
        notifiedToday: result.state.days[result.today]?.copyIds.length ?? 0,
        lastNotifiedAt: result.state.lastNotifiedAt,
        notifyError: result.notifyError,
      };
      if (result.notified.length > 0) {
        console.log(stamp(), "待发表提醒：", result.notified.length, "篇");
      }
    } catch (error) {
      // 提醒失败不能拖垮主 tick；下一页仍能看到待发表清单。
      console.log(stamp(), "待发表提醒失败：", error);
    }

    if (xianyuPaused) {
      console.log(stamp(), "闲鱼已永久停用，跳过排名快照");
    } else {
      try {
        await snapshot();
      } catch (error) {
        console.log(stamp(), "快照失败：", error);
      }
    }

    // 保活检查放在主业务之后、写 status 之前：失败只记录，不影响上面的 tick。
    // 心跳告警由独立的 ops-watchdog 负责，这里只管桥接 / 登录态 / 应用，避免重复告警。
    const health = await safeRunOpsHealthCheck({
      now: new Date(),
      statusFile: STATUS,
      alertsFile: ALERTS,
      historyFile: ALERT_HISTORY,
      bridgeBase: BRIDGE_BASE,
      bridgeToken: BRIDGE_TOKEN,
      appUrl: APP_PROBE_URL,
      notifiers: NOTIFIERS,
      alertChecks: ["bridge", "login", "app"],
    });
    if (!health.ok) {
      console.log(stamp(), "保活检查失败：", health.error);
    } else {
      for (const alert of [...health.result.newAlerts, ...health.result.recovered]) {
        console.log(stamp(), "保活提醒：", alert.message);
      }
      if (health.result.notifierErrors.length > 0) {
        console.log(stamp(), "保活通知部分失败：", health.result.notifierErrors.join("；"));
      }
    }

    const bridgeCheck = health.ok
      ? health.result.checks.find((check) => check.id === "bridge")
      : undefined;
    const bridge = {
      up: bridgeCheck?.state === "ok",
      wechatApi: bridgeCheck?.meta?.wechatApi === true,
      checked_at: bridgeCheck?.checkedAt ?? stamp(),
      message: bridgeCheck?.detail,
    };
    const settings = readMediaSettings(handle.db, ownerActor.sub);
    const autoReviewSettings = readAutoReviewSettings(handle.db, ownerActor.sub);
    tickCount += 1;
    writeStatus(handle.db, {
      ownerSub: ownerActor.sub,
      paused: false,
      platformPause: pause,
      platformScopes: platformScopeSummary(pause),
      run: {
        outcome: skippedThisTick.length > 0 ? "ok with paused scopes" : "ok",
        at: stamp(),
        reason: null,
        skipped: skippedThisTick,
      },
      publishMode: settings.publishMode,
      autoReviewEnabled: autoReviewSettings.enabled,
      commentsEnabled: settings.commentsEnabled,
      demandDailyAssembly: settings.demandDailyAssembly,
      autoScheduleEnabled: settings.autoScheduleEnabled,
      autoScheduleTime: settings.autoScheduleTime,
      metricsAutoEnabled: settings.metricsAutoEnabled,
      lastTickAt: stamp(),
      xianyu_auth: xianyuAuth,
      last_sync: synced,
      demand,
      radar,
      aiNews,
      keywordCloud,
      capture,
      ingest,
      media,
      assembly,
      comments,
      metricsCollect,
      videoMetricsCollect,
      modelCost,
      feedback,
      pendingPublish,
      bridge,
      checks: health.ok ? health.result.checks : [],
      health: health.ok
        ? {
            checkedAt: health.result.checkedAt,
            activeFaults: health.result.activeFaults,
            newAlerts: health.result.newAlerts.length,
            recovered: health.result.recovered.length,
            notifierErrors: health.result.notifierErrors,
          }
        : { error: health.error },
      tick_count: tickCount,
      loop_started_at: startedAt,
    });
  } finally {
    handle.close();
  }
}

let ownerActor: ActorContext;
try {
  ownerActor = loadOwnerActor();
} catch (error) {
  console.error(
    stamp(),
    "运营循环启动失败：",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
}

mkdirSync(OPS_DIR, { recursive: true });
writeFileSync(LOOP_PID_FILE, String(process.pid));
process.on("exit", () => {
  try {
    if (readFileSync(LOOP_PID_FILE, "utf8").trim() === String(process.pid)) {
      rmSync(LOOP_PID_FILE, { force: true });
    }
  } catch {
    // pid 文件已经没了就不用管。
  }
});
console.log(stamp(), "运营循环启动，主人：", ownerActor.sub, "，每 10 分钟一轮");
await tick();

setInterval(() => {
  void tick().catch((error) => console.log(stamp(), "本轮失败：", error));
}, INTERVAL_MS);
