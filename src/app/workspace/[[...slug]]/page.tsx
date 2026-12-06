import { notFound } from "next/navigation";

import { WorkspaceView } from "@/components/workspace-view";
import type { WorkspaceCounts } from "@/components/directory";
import { filterByLifecycle, parseLifecycleFilters } from "@/components/lifecycle";
import { GALAXY_LIMIT, toGalaxyObjects } from "@/lib/object-galaxy";
import { countsFromSummary } from "@/lib/workspace-counts";
import {
  clampPage,
  LIST_LIMIT,
  parseWorkspaceFilters,
  toListObjectsQuery,
  type WorkspaceFilters,
  type WorkspaceSearchParams,
} from "@/lib/workspace-filters";
import { NotFoundError } from "@/domain/errors";
import type { ContentRef } from "@/domain/content-ref";
import type { BusinessObject } from "@/domain/objects";
import { getDb } from "@/server/db/client";
import { listObjectContent } from "@/server/services/content-service";
import {
  getObject,
  listObjects,
  summarizeObjects,
} from "@/server/services/object-service";
import { readLifecycleQueueStatus } from "@/server/services/lifecycle-service";
import { listVocabulary } from "@/server/services/vocabulary-service";
import { requireSession, resolveAuthMode } from "@/server/session";
import { hasPermission } from "@/server/authz";
import { defaultOpsStatusFile, metricReminder, readOpsStatus, todayOperations } from "@/modules/media";
import { localDateKey } from "@/lib/commerce";
import type { LifecycleQueueStatus } from "@/lib/lifecycle-score";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 工作台唯一入口：`/workspace` 是概览 + 列表，`/workspace/{id}` 是同一屏里
 * 选中一条内容。用可选 catch-all 把两种状态收进一个页面，列表与详情共享筛选。
 */
export default async function WorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug?: string[] }>;
  searchParams: Promise<WorkspaceSearchParams>;
}) {
  const session = await requireSession();
  const search = await searchParams;
  const filters = parseWorkspaceFilters(search);
  // 复核状态 / 价值等级与主筛选并列：既进 SQL（分页与总数才对得上），
  // 也在页面层再裁一次，兜住「仓储与展示语义不一致」的极端情况。
  const lifecycle = parseLifecycleFilters(search);
  const { slug } = await params;
  const selectedId = slug?.[0] ?? null;
  const db = getDb();

  // 词表是列表 / 详情 / 新建面板 / 筛选 / 目录的唯一来源（ADR-016 第 5 条）。
  const vocabulary = listVocabulary(db);

  const now = new Date();
  const pageSize = LIST_LIMIT;

  // 复核状态 / 价值等级交给 SQL：仍在页面层二次过滤的话，分页条数会和实际内容对不上。
  const lifecycleQuery = {
    ...(lifecycle.aiStatus ? { aiStatus: lifecycle.aiStatus } : {}),
    ...(lifecycle.valueLevel ? { valueLevel: lifecycle.valueLevel } : {}),
  };

  // 先数总数（分页参数被 summarize 忽略），夹好页码后再取当页。
  const listSummary = await summarizeObjects(db, {
    ownerSub: session.sub,
    ...toListObjectsQuery(filters, pageSize, now),
    ...lifecycleQuery,
  });

  // 星系一次看全貌、不分页；列表按 page 取，越界夹到最后一页。
  const galaxyView = filters.view === "galaxy";
  const page = galaxyView ? 1 : clampPage(filters.page, listSummary.total, pageSize);
  const pageFilters: WorkspaceFilters = { ...filters, page };

  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const [listed, baseSummary, archivedSummary, weeklySummary, reviewSummary] = await Promise.all([
    listObjects(db, {
      ownerSub: session.sub,
      ...toListObjectsQuery(pageFilters, galaxyView ? GALAXY_LIMIT : pageSize, now),
      ...lifecycleQuery,
    }),
    summarizeObjects(db, { ownerSub: session.sub }),
    summarizeObjects(db, { ownerSub: session.sub, archivedOnly: true }),
    summarizeObjects(db, { ownerSub: session.sub, createdSince: weekAgo }),
    summarizeObjects(db, { ownerSub: session.sub, aiStatus: "needs_review" }),
  ]);

  const objects = filterByLifecycle(listed, lifecycle);

  const mediaToday = hasPermission(session, "system:read")
    ? todayOperations(db, session.sub, localDateKey(now))
    : null;
  const mediaReminder = hasPermission(session, "system:read")
    ? metricReminder(db, session.sub, localDateKey(now))
    : null;
  const opsStatus = hasPermission(session, "system:read")
    ? readOpsStatus(defaultOpsStatusFile())
    : null;

  // 侧栏 / 概览 / 系统页共用同一套口径：未删除、未归档、当前 owner，按 SQL 全量计数。
  const counts: WorkspaceCounts = {
    ...countsFromSummary(baseSummary),
    archived: archivedSummary.total,
  };

  // 只把画点需要的字段送进浏览器（ADR-031 第 6 条）。
  const galaxyObjects = galaxyView ? toGalaxyObjects(objects) : [];

  let lifecycleQueue: LifecycleQueueStatus | null = null;
  try {
    lifecycleQueue = readLifecycleQueueStatus(db, session.sub);
  } catch {
    lifecycleQueue = null;
  }

  let selected: BusinessObject | null = null;
  let selectedRefs: ContentRef[] = [];

  if (selectedId) {
    try {
      selected = await getObject(db, session.sub, selectedId);
      selectedRefs = await listObjectContent(db, session.sub, selected.id);
    } catch (error) {
      if (error instanceof NotFoundError) notFound();
      throw error;
    }
  }

  return (
    <WorkspaceView
      session={session}
      objects={objects}
      counts={counts}
      weeklyCount={weeklySummary.total}
      needsReviewCount={reviewSummary.total}
      listTotal={listSummary.total}
      filters={pageFilters}
      lifecycle={lifecycle}
      galaxyObjects={galaxyObjects}
      selected={selected}
      selectedRefs={selectedRefs}
      vocabulary={vocabulary}
      lifecycleQueue={lifecycleQueue}
      mediaToday={mediaToday}
      mediaPendingMetrics={mediaReminder?.pendingCount ?? null}
      opsStatus={opsStatus}
      signOutHref={resolveAuthMode() === "logto" ? "/api/logto/sign-out" : null}
    />
  );
}
