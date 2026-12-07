import Link from "next/link";

import { type BusinessObject, type WorkStatus } from "@/domain/objects";
import type { ContentRef } from "@/domain/content-ref";
import { buildCategoryLabelMap } from "@/lib/category-labels";
import { statusLabels } from "@/lib/object-labels";
import {
  hasLifecycleFilters,
  lifecycleChips,
  reviewStatusFilterLabels,
  withLifecycleParams,
  type LifecycleFilters,
} from "./lifecycle";
import {
  activeFilterChips,
  addedWindowLabels,
  buildWorkspaceHref,
  defaultWorkspaceFilters,
  hasActiveFilters,
  LIST_LIMIT,
  pageCountFor,
  sortLabels,
  type WorkspaceFilters,
} from "@/lib/workspace-filters";
import { hasPermission } from "@/server/authz";
import type { Session } from "@/server/ports/session";
import type { VocabularySnapshot } from "@/domain/vocabulary";
import type { GalaxyObject } from "@/lib/object-galaxy";
import { CreateObjectButton } from "./create-object-dialog";
import { WorkspaceDirectory, type WorkspaceCounts } from "./directory";
import { Icon, type IconName } from "./icon";
import { ListResizer } from "./list-resizer";
import { NavRail } from "./nav-rail";
import { ObjectDetail } from "./object-detail";
import { ObjectFilters } from "./object-filters";
import { PreviewProvider } from "./preview-provider";
import { LifecycleActions } from "./lifecycle-actions";
import type { LifecycleQueueStatus } from "@/lib/lifecycle-score";
import type { OpsStatusView, TodayOperations } from "@/modules/media";
import { RecordList } from "./record-list";
import { WorkspaceGalaxy } from "./workspace-galaxy";

/**
 * 工作台三列布局：图标栏 → 目录 → 列表，右侧是概览或选中内容的详情。
 * 列表与详情同屏，点一条看一条，不再整页跳走（对齐旧项目的工作区结构）。
 */

const stages: Array<{
  key: WorkStatus;
  title: string;
  description: string;
  icon: IconName;
}> = [
  { key: "draft", title: "草稿", description: "记下想法，随时补充", icon: "file" },
  { key: "finished", title: "已完成", description: "内容成形，可以交付", icon: "check" },
  { key: "published", title: "已发布", description: "发出去，触达读者", icon: "book" },
  { key: "practiced", title: "已实践", description: "用起来，收集反馈", icon: "sparkles" },
];

function greeting(hour: number): string {
  if (hour < 5) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function CompositionRow({
  label,
  count,
  percent,
  soft = false,
}: {
  label: string;
  count: number;
  percent: number;
  soft?: boolean;
}) {
  return (
    <div className="composition-row">
      <div className="composition-row-head">
        <span>{label}</span>
        <strong>{count}</strong>
      </div>
      <div className="composition-bar" aria-hidden="true">
        <span
          className={`composition-fill${soft ? " soft" : ""}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function Overview({
  session,
  counts,
  weeklyCount,
  needsReviewCount,
  now,
  vocabulary,
  mediaToday,
  mediaPendingMetrics,
  opsStatus,
}: {
  session: Session;
  counts: WorkspaceCounts;
  weeklyCount: number;
  needsReviewCount: number;
  now: Date;
  vocabulary: VocabularySnapshot;
  mediaToday: TodayOperations | null;
  mediaPendingMetrics: number | null;
  opsStatus: OpsStatusView | null;
}) {
  const total = counts.total;
  const percentOf = (count: number) => (total === 0 ? 0 : Math.round((count / total) * 100));

  const reviewHref = withLifecycleParams(
    buildWorkspaceHref(defaultWorkspaceFilters, { type: "asset", library: "external" }),
    { aiStatus: "needs_review", valueLevel: null },
  );

  // 五个指标都能点：整卡可点，带着对应筛选进列表（与「待人工复核」一致）。
  const overview: Array<{
    label: string;
    value: number;
    icon: IconName;
    href: string;
  }> = [
    {
      label: "全部内容",
      value: counts.total,
      icon: "inbox",
      href: buildWorkspaceHref(defaultWorkspaceFilters),
    },
    {
      label: "资产",
      value: counts.assets,
      icon: "archive",
      href: buildWorkspaceHref(defaultWorkspaceFilters, { type: "asset" }),
    },
    {
      label: "作品",
      value: counts.works,
      icon: "workflow",
      href: buildWorkspaceHref(defaultWorkspaceFilters, { type: "work" }),
    },
    {
      label: "本周新增",
      value: weeklyCount,
      icon: "clock",
      href: buildWorkspaceHref(defaultWorkspaceFilters, { added: "7d" }),
    },
    { label: "待人工复核", value: needsReviewCount, icon: "alert", href: reviewHref },
  ];

  const todayLabel = `${now.getMonth() + 1}月${now.getDate()}日 · ${now.toLocaleDateString("zh-CN", { weekday: "long" })}`;

  return (
    <div className="workspace-overview">
      <header className="workspace-header overview-header">
        <div className="workspace-greeting">
          <p className="workspace-date">{todayLabel}</p>
          <h1>{greeting(now.getHours())}，{session.name}</h1>
          <p className="workspace-subtitle">
            把收集到的资料沉淀成资产，把想法推进成作品；从左侧目录进入，或直接选一条内容。
          </p>
        </div>
        <div className="header-actions">
          <CreateObjectButton label="新建" vocabulary={vocabulary} canManageVocabulary={hasPermission(session, "vocabulary:category:write")} />
        </div>
      </header>

      <section className="overview" aria-label="内容概览">
        {overview.map((item) => {
          const body = (
            <>
              <span className="overview-icon"><Icon name={item.icon} size={19} /></span>
              <div className="overview-copy">
                <strong>{item.value}</strong>
                <span>{item.label}</span>
              </div>
            </>
          );

          return (
            <Link
              className="overview-item overview-link"
              href={item.href}
              key={item.label}
              aria-label={`${item.label} ${item.value} 条，进入列表查看`}
            >
              {body}
            </Link>
          );
        })}
      </section>

      <div className="dashboard-grid overview-grid">
        <section className="panel track-panel" id="track" aria-labelledby="track-heading">
          <div className="panel-heading">
            <div>
              <h2 id="track-heading">作品进程</h2>
              <p>每件作品从一个阶段走到下一个阶段，进度一眼可见。</p>
            </div>
            <span className="meta-chip">{counts.works} 件作品</span>
          </div>

          <div className="track-scroll">
            <ol className="track">
              {stages.map((stage) => {
                const count = counts.stages[stage.key];

                return (
                  <li className={`track-step${count > 0 ? " has-items" : ""}`} key={stage.key}>
                    <div className="track-marker">
                      <span className="track-dot"><Icon name={stage.icon} size={19} /></span>
                    </div>
                    <div className="track-title">
                      <strong>{stage.title}</strong>
                      <span className="track-count">{count} 件</span>
                    </div>
                    <p className="track-desc">{stage.description}</p>
                  </li>
                );
              })}
            </ol>
          </div>
          <p className="track-hint">左右滑动查看完整阶段</p>
        </section>

        <aside className="panel composition-panel" aria-labelledby="composition-heading">
          <div className="panel-heading">
            <div>
              <h2 id="composition-heading">内容构成</h2>
              <p>按类型与归属查看当前结构</p>
            </div>
          </div>
          <div className="composition-body">
            <div className="composition-group">
              <p className="composition-label">按类型</p>
              <CompositionRow
                label="资产"
                count={counts.assets}
                percent={percentOf(counts.assets)}
              />
              <CompositionRow
                label="作品"
                count={counts.works}
                percent={percentOf(counts.works)}
                soft
              />
            </div>
            <div className="composition-group">
              <p className="composition-label">按归属</p>
              <CompositionRow
                label="内库"
                count={counts.internal}
                percent={percentOf(counts.internal)}
              />
              <CompositionRow
                label="外库"
                count={counts.external}
                percent={percentOf(counts.external)}
                soft
              />
            </div>
          </div>
          <div className="panel-footnote">
            <span />
            内库长期复用，外库先收集整理
          </div>
        </aside>
      </div>

      {mediaToday ? (
        <section className="panel operations-panel" aria-labelledby="operations-heading">
          <div className="panel-heading">
            <div>
              <h2 id="operations-heading">今日运营</h2>
              <p>今天发了什么、有多少人看、有没有新线索。点进去看各平台明细。</p>
            </div>
            <Link className="text-button" href="/admin/media">
              进入自媒体运营
            </Link>
          </div>
          <div className="operations-stats">
            <div>
              <strong>{mediaToday.publishedToday}</strong>
              <span>今日发布</span>
            </div>
            <div>
              <strong>{mediaToday.views}</strong>
              <span>今日阅读</span>
            </div>
            <div>
              <strong>{mediaToday.likes + mediaToday.comments + mediaToday.shares}</strong>
              <span>今日互动</span>
            </div>
            <div>
              <strong>{mediaToday.pendingLeads}</strong>
              <span>待处理线索</span>
            </div>
          </div>
          {mediaPendingMetrics && mediaPendingMetrics > 0 ? (
            <p className="operations-health">
              <span className="health-warn">
                今天还有 {mediaPendingMetrics} 条作品没登记数据
              </span>
              <span className="health-sep">·</span>
              <Link className="text-button" href="/admin/media#media-data">
                去登记
              </Link>
            </p>
          ) : null}
          <p className="operations-health">
            <span className={`health-dot${opsStatus?.bridge.up ? " is-up" : ""}`} aria-hidden="true" />
            <span>本机桥接{opsStatus?.bridge.up ? "在线" : "离线"}</span>
            <span className="health-sep">·</span>
            <span>
              {opsStatus?.updatedAtLocal
                ? `上一轮 ${opsStatus.updatedAtLocal}`
                : "运营循环还没跑过"}
            </span>
            {opsStatus?.heartbeatStale ? (
              <>
                <span className="health-sep">·</span>
                <span className="health-warn">心跳不新鲜</span>
              </>
            ) : null}
            {opsStatus && opsStatus.activeFaults.length > 0 ? (
              <>
                <span className="health-sep">·</span>
                <span className="health-warn">
                  当前故障 {opsStatus.activeFaults.length} 项
                </span>
              </>
            ) : null}
            {opsStatus && opsStatus.lastErrorCount > 0 ? (
              <>
                <span className="health-sep">·</span>
                <span className="health-warn">本轮 {opsStatus.lastErrorCount} 个错误</span>
              </>
            ) : null}
          </p>
        </section>
      ) : null}
    </div>
  );
}

function listHeading(filters: WorkspaceFilters, lifecycle: LifecycleFilters): { title: string; note: string } {
  if (filters.archived === "only") {
    return { title: "已归档", note: "归档不占工作台，取消归档后回到在用" };
  }
  if (lifecycle.aiStatus === "needs_review") {
    return { title: "待人工复核", note: "AI 打分落在 60–74，等你决定去留" };
  }
  if (lifecycle.aiStatus) {
    return {
      title: reviewStatusFilterLabels[lifecycle.aiStatus],
      note: "按 AI 评分结果筛选",
    };
  }
  if (lifecycle.valueLevel) {
    return { title: `${lifecycle.valueLevel} 级资产`, note: "按五维价值评估筛选" };
  }
  if (filters.q) {
    return { title: "搜索结果", note: `关键字「${filters.q}」` };
  }
  if (filters.added && !filters.type && !filters.library && !filters.tag) {
    return { title: "最近新增", note: addedWindowLabels[filters.added] };
  }
  if (filters.tag) {
    return { title: `标签：${filters.tag}`, note: "按标签筛选" };
  }
  if (filters.type === "work" && filters.status) {
    return { title: statusLabels[filters.status], note: "作品阶段" };
  }
  if (filters.type === "work") return { title: "作品", note: "按阶段推进" };
  if (filters.type === "asset") return { title: "资产", note: "资料与参考" };
  if (filters.library === "internal") return { title: "内库", note: "长期复用" };
  if (filters.library === "external") return { title: "外库", note: "收集的输入" };
  return { title: "全部内容", note: `按${sortLabels[filters.sort]}排列` };
}

export function WorkspaceView({
  session,
  signOutHref = null,
  objects,
  counts,
  weeklyCount,
  needsReviewCount,
  listTotal,
  filters,
  lifecycle = { aiStatus: null, valueLevel: null },
  galaxyObjects = [],
  selected,
  selectedRefs,
  vocabulary,
  lifecycleQueue = null,
  mediaToday = null,
  mediaPendingMetrics = null,
  opsStatus = null,
}: {
  session: Session;
  signOutHref?: string | null;
  objects: BusinessObject[];
  /** 侧栏 / 概览计数的唯一来源：服务端 SQL 聚合，与服务端分页同口径。 */
  counts: WorkspaceCounts;
  /** 近 7 天新增（全量口径，不受当前筛选影响）。 */
  weeklyCount: number;
  /** 待人工复核（全量口径）。 */
  needsReviewCount: number;
  /** 当前筛选下的总条数，用于「共 N 条 · 第 x / y 页」。 */
  listTotal: number;
  filters: WorkspaceFilters;
  /** 复核状态 / 价值等级筛选，与主筛选共用 URL。 */
  lifecycle?: LifecycleFilters;
  /** 星系视图用的轻量投影；列表视图为空数组。 */
  galaxyObjects?: GalaxyObject[];
  selected: BusinessObject | null;
  selectedRefs: ContentRef[];
  /** 词表快照：列表、详情、新建面板、筛选与目录共用同一份（ADR-016）。 */
  vocabulary: VocabularySnapshot;
  /** 本人评分队列的只读快照。空队列不在按钮旁加字。 */
  lifecycleQueue?: LifecycleQueueStatus | null;
  /** 今日运营摘要；没有 system:read 时为 null，工作台不显示这张卡。 */
  mediaToday?: TodayOperations | null;
  /** 今天还没登记数据的已发布作品数；不展示时为空。 */
  mediaPendingMetrics?: number | null;
  /** 本机桥接 / 运营循环心跳；还没跑过时为 null。 */
  opsStatus?: OpsStatusView | null;
}) {
  const now = new Date();
  const { categories } = vocabulary;
  const categoryLabels = buildCategoryLabelMap(categories);
  const tagSuggestions = [...vocabulary.tags].sort(
    (a, b) => b.usage - a.usage || a.label.localeCompare(b.label, "zh"),
  );

  const lifecycleActive = hasLifecycleFilters(lifecycle);
  const filtersActive = hasActiveFilters(filters) || lifecycleActive;
  const heading = listHeading(filters, lifecycle);
  const conditions = [
    ...activeFilterChips(filters, categoryLabels),
    ...lifecycleChips(lifecycle),
  ];
  // 每个条件都能单独摘掉：按 key 还原成「去掉这一项」的链接，其余条件原样保留。
  function chipHref(key: string): string {
    if (key === "aiStatus") {
      return withLifecycleParams(buildWorkspaceHref(filters), { ...lifecycle, aiStatus: null });
    }
    if (key === "valueLevel") {
      return withLifecycleParams(buildWorkspaceHref(filters), { ...lifecycle, valueLevel: null });
    }

    const patch: Partial<WorkspaceFilters> =
      key === "q" ? { q: "" }
      : key === "type" ? { type: null }
      : key === "category" ? { category: null }
      : key === "library" ? { library: null }
      : key === "status" ? { status: null }
      : key === "tag" ? { tag: null }
      : key === "added" ? { added: null }
      : key === "archived" ? { archived: "active" }
      : key === "sort" ? { sort: "updated" }
      : {};

    return withLifecycleParams(buildWorkspaceHref(filters, patch), lifecycle);
  }
  const hasConditions = Boolean(
    filters.q || filters.type || filters.category || filters.library || filters.status || filters.tag || filters.added || lifecycleActive,
  );
  // 点开一条时保留当前筛选，返回列表仍是同一份结果。
  const listHref = withLifecycleParams(buildWorkspaceHref(filters), lifecycle);
  const listQuery = listHref.slice("/workspace".length);
  const galaxyHref = withLifecycleParams(buildWorkspaceHref(filters, { view: "galaxy" }), lifecycle);
  const listModeHref = withLifecycleParams(buildWorkspaceHref(filters, { view: "list" }), lifecycle);
  const galaxyChips = conditions.map((condition) => ({
    key: condition.key,
    label: condition.label,
    href: chipHref(condition.key),
  }));

  const detailPanel = selected ? (
    <ObjectDetail
      object={selected}
      refs={selectedRefs}
      categoryLabels={categoryLabels}
      categories={categories}
      canManageVocabulary={hasPermission(session, "vocabulary:category:write")}
      tagSuggestions={tagSuggestions}
    />
  ) : null;

  const emptyState = (
    <div className="record-empty">
      {filters.archived === "only" && !hasConditions ? (
        <>
          <Icon name="archive" size={22} />
          <strong>还没有归档内容</strong>
          <p>归档只改元数据、不移动内容，需要时随时可以恢复。</p>
          <Link className="btn btn-secondary" href="/workspace">回到在用</Link>
        </>
      ) : filtersActive ? (
        <>
          <Icon name="search" size={22} />
          <strong>没有匹配的内容</strong>
          <p>换个关键字，或放宽类型、库别与状态。</p>
          <div className="record-empty-chips">
            {conditions.map((condition) => (
              <span className="meta-chip" key={condition.key}>
                {condition.label}
              </span>
            ))}
          </div>
          <Link className="btn btn-secondary" href="/workspace">清空筛选</Link>
        </>
      ) : (
        <>
          <Icon name="inbox" size={22} />
          <strong>还没有内容</strong>
          <p>新建一个资产收纳资料，或新建作品开始推进四个阶段。</p>
          <CreateObjectButton
            label="新建第一条"
            vocabulary={vocabulary}
            canManageVocabulary={hasPermission(session, "vocabulary:category:write")}
          />
        </>
      )}
    </div>
  );

  // 真分页：总数来自 SQL 聚合，页码越界已在服务端夹到最后一页。
  const pageCount = pageCountFor(listTotal, LIST_LIMIT);
  const pageHref = (page: number) =>
    withLifecycleParams(buildWorkspaceHref(filters, { page }), lifecycle);
  const pagerButtonStyle = { opacity: 0.55, cursor: "not-allowed" } as const;
  const footnote = listTotal > 0 ? (
    <div className="admin-pager" style={{ gap: "var(--sp-2)" }}>
      {filters.page > 1 ? (
        <Link
          className="btn btn-secondary"
          href={pageHref(filters.page - 1)}
          rel="prev"
          aria-label="上一页"
        >
          上一页
        </Link>
      ) : (
        <span className="btn btn-secondary" style={pagerButtonStyle} aria-disabled="true">
          上一页
        </span>
      )}
      <span className="record-footnote" style={{ margin: 0 }}>
        共 {listTotal} 条 · 第 {filters.page} / {pageCount} 页
      </span>
      {filters.page < pageCount ? (
        <Link
          className="btn btn-secondary"
          href={pageHref(filters.page + 1)}
          rel="next"
          aria-label="下一页"
        >
          下一页
        </Link>
      ) : (
        <span className="btn btn-secondary" style={pagerButtonStyle} aria-disabled="true">
          下一页
        </span>
      )}
    </div>
  ) : null;

  return (
    <PreviewProvider>
      <div
        className={`app-frame ${filters.view === "galaxy" ? "has-galaxy" : "has-list"}`}
        data-selected={selected ? "true" : "false"}
      >
      <NavRail session={session} active="workspace" signOutHref={signOutHref} />
      <WorkspaceDirectory
        filters={filters}
        counts={counts}
        session={session}
        taxonomyCounts={{
          categories: categories.filter((item) => item.state === "active").length,
          tags: vocabulary.tags.length,
        }}
      />

      {filters.view === "galaxy" ? (
        <WorkspaceGalaxy
          objects={galaxyObjects}
          filters={filters}
          lifecycle={lifecycle}
          categories={vocabulary.categories}
          tags={vocabulary.tags}
          heading={heading}
          conditionChips={galaxyChips}
          clearHref="/workspace"
          listHref={listModeHref}
          detailId={selected?.id ?? null}
          detail={detailPanel}
          createAction={
            <div className="import-create-stack">
              <CreateObjectButton
                label="新建"
                vocabulary={vocabulary}
                canManageVocabulary={hasPermission(session, "vocabulary:category:write")}
              />
              <Link className="btn btn-secondary" href="/import">
                <Icon name="upload" size={16} />
                批量导入
              </Link>
            </div>
          }
          lifecycleAction={
            <LifecycleActions
              variant="stack"
              canScore={hasPermission(session, "object:write")}
              canExport={hasPermission(session, "object:export")}
              queue={lifecycleQueue}
            />
          }
        />
      ) : (
        <>
      <section className="record-list" aria-label="内容列表">
        <header className="record-list-head">
          <div>
            <h2 className="record-list-title">{heading.title}</h2>
            <p className="record-list-note">{heading.note}</p>
          </div>
          <div className="record-list-actions import-actions">
            <Link className="view-switch" href={galaxyHref} scroll={false}>
              <Icon name="galaxy" size={14} />
              星系
            </Link>
            <Link className="btn btn-secondary import-entry" href="/import">
              批量导入
            </Link>
            <CreateObjectButton label="新建" vocabulary={vocabulary} canManageVocabulary={hasPermission(session, "vocabulary:category:write")} />
            <LifecycleActions
              canScore={hasPermission(session, "object:write")}
              canExport={hasPermission(session, "object:export")}
              queue={lifecycleQueue}
            />
          </div>
        </header>

        {conditions.length > 0 ? (
          <div className="filter-chips" role="group" aria-label="当前筛选条件">
            {conditions.map((condition) => (
              <Link
                className="filter-chip"
                href={chipHref(condition.key)}
                scroll={false}
                aria-label={`移除筛选：${condition.label}`}
                key={condition.key}
              >
                {condition.label}
                <Icon name="x" size={12} />
              </Link>
            ))}
            <Link className="filter-chip is-clear" href="/workspace" scroll={false}>
              清空
            </Link>
          </div>
        ) : null}

        <RecordList
          objects={objects}
          selectedId={selected?.id ?? null}
          listQuery={listQuery}
          now={now}
          empty={emptyState}
          footnote={footnote}
          categoryLabels={categoryLabels}
        >
          <div className="record-filters">
            <ObjectFilters filters={filters} lifecycle={lifecycle} tags={vocabulary.tags} compact />
          </div>
        </RecordList>
      </section>

      <ListResizer />

      <main className="record-detail">
        <div className="detail-scroll">
          <div className="workspace detail-workspace">
            {selected ? (
              <>
                <nav className="pane-back" aria-label="返回列表">
                  <Link href={listHref}>
                    <Icon name="arrow-left" size={14} />
                    返回列表
                  </Link>
                </nav>
                {detailPanel}
              </>
            ) : (
              <Overview
                session={session}
                counts={counts}
                weeklyCount={weeklyCount}
                needsReviewCount={needsReviewCount}
                now={now}
                vocabulary={vocabulary}
                mediaToday={mediaToday}
                mediaPendingMetrics={mediaPendingMetrics}
                opsStatus={opsStatus}
              />
            )}
          </div>
        </div>
      </main>
        </>
      )}
      </div>
    </PreviewProvider>
  );
}
