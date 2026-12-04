"use client";

/**
 * 工作台「作品星系」外壳（ADR-031）。
 *
 * 目录与图标栏留在原地，这一块只负责舞台：左上筛选卡、右上详情卡、底部图例。
 * 交互口径：单击选中，双击（或在提示条上点「打开」）打开详情卡；
 * 拖动是旋转视角，不算点击，避免转个角度就把详情弹出来。
 *
 * 视图状态仍然只有 URL：`?view=list` 回三栏，详情卡打开时地址带对象 id，
 * 收起即回到 `/workspace?…`，前进后退因此都能还原。
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import type { VocabularyCategory, VocabularyTag } from "@/domain/vocabulary";
import { normalizeTag } from "@/domain/vocabulary";
import { buildCategoryLabelMap } from "@/lib/category-labels";
import {
  buildWorkspaceHref,
  type WorkspaceFilters,
} from "@/lib/workspace-filters";
import {
  layoutObjectGalaxy,
  type GalaxyObject,
} from "@/lib/object-galaxy";
import { ObjectFilters } from "./object-filters";
import { ObjectGalaxy } from "./galaxy/object-galaxy";
import { Icon } from "./icon";
import { withLifecycleParams, type LifecycleFilters } from "./lifecycle";

const FILTERS_KEY = "pakp.galaxy.filters";
const SPIN_KEY = "pakp.galaxy.spin";
/** 本地偏好变更事件：同一标签页里 storage 事件不会触发，自己广播一次。 */
const PREF_EVENT = "pakp:galaxy-pref";

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "1" || raw === "open") return true;
    if (raw === "0" || raw === "closed") return false;
  } catch {
    // 隐私模式或存储被禁用时按「没设过」处理。
  }
  return fallback;
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // 存不下也不影响这一次的显示。
  }
  window.dispatchEvent(new Event(PREF_EVENT));
}

function subscribePref(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(PREF_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(PREF_EVENT, onChange);
  };
}

export interface WorkspaceGalaxyProps {
  readonly objects: readonly GalaxyObject[];
  readonly filters: WorkspaceFilters;
  readonly lifecycle: LifecycleFilters;
  readonly categories: readonly Pick<
    VocabularyCategory,
    "code" | "label" | "state" | "usage" | "sortOrder"
  >[];
  readonly tags: readonly VocabularyTag[];
  readonly heading: { readonly title: string; readonly note: string };
  readonly conditionChips: ReadonlyArray<{ key: string; label: string; href: string }>;
  readonly clearHref: string;
  readonly listHref: string;
  /** 当前路由里选中的对象（详情卡打开时才有）。 */
  readonly detailId: string | null;
  /** 服务端渲染好的详情内容，只在详情卡打开时传入。 */
  readonly detail: ReactNode;
  readonly createAction: ReactNode;
  /** 评分与知识包。筛选卡收起时也要能点，所以不放进展开后的正文。 */
  readonly lifecycleAction?: ReactNode;
}

export function WorkspaceGalaxy({
  objects,
  filters,
  lifecycle,
  categories,
  tags,
  heading,
  conditionChips,
  clearHref,
  listHref,
  detailId,
  detail,
  createAction,
  lifecycleAction = null,
}: WorkspaceGalaxyProps) {
  const router = useRouter();
  // 选中只记「用户点过的那一个」；地址里带 id 时以地址为准，收起卡片自然回到上次点击。
  const [pickedId, setPickedId] = useState<string | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const selectedId = pickedId ?? detailId;
  const filtersOpen = useSyncExternalStore(
    subscribePref,
    () => readBoolPref(FILTERS_KEY, false),
    () => false,
  );
  const autoRotate = useSyncExternalStore(
    subscribePref,
    () => readBoolPref(SPIN_KEY, false),
    () => false,
  );

  // 扇区角度按词表里「有对象在用」的大类固定下来，筛选变化时大类和它的小类不换位置。
  const categoryOrder = useMemo(
    () =>
      categories
        .filter((item) => item.state === "active" && item.usage > 0)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((item) => item.code),
    [categories],
  );
  const layout = useMemo(() => layoutObjectGalaxy(objects, { categoryOrder }), [objects, categoryOrder]);
  // 每颗星都要有名字：标签池给当前视图的全部对象，一屏放不下由场景去重叠收敛。
  const labels = useMemo(() => objects.map((object) => object.id), [objects]);
  const byId = useMemo(() => new Map(objects.map((object) => [object.id, object])), [objects]);
  const categoryLabels = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  const tagLabelByKey = useMemo(
    () => new Map(tags.map((tag) => [tag.normalized, tag.label] as const)),
    [tags],
  );

  const works = objects.filter((object) => object.type === "work").length;
  const assets = objects.length - works;

  // 折叠状态和自转与否跟设备走，不进 URL。
  const toggleFilters = useCallback(() => {
    writeBoolPref(FILTERS_KEY, !filtersOpen);
  }, [filtersOpen]);

  const toggleSpin = useCallback(() => {
    writeBoolPref(SPIN_KEY, !autoRotate);
  }, [autoRotate]);

  const galaxyHref = withLifecycleParams(buildWorkspaceHref(filters), lifecycle);

  const detailHref = useCallback(
    (id: string) => galaxyHref.replace("/workspace", `/workspace/${id}`),
    [galaxyHref],
  );

  const openDetail = useCallback(
    (id: string) => {
      setPickedId(id);
      router.push(detailHref(id), { scroll: false });
    },
    [detailHref, router],
  );

  const navigateFilters = useCallback(
    (patch: Partial<WorkspaceFilters>) => {
      router.push(
        withLifecycleParams(buildWorkspaceHref(filters, patch), lifecycle),
        { scroll: false },
      );
    },
    [filters, lifecycle, router],
  );

  /**
   * 单击大类 / 小类 = 把该筛选写进 URL，再点同一项取消（ADR-033 第 5 条）。
   * 分类写 code（词表标识），标签写展示写法；其余条件原样保留。
   * 「未分类」没有可用的筛选参数，场景层不会把它的点击传上来。
   */
  const toggleCategory = useCallback(
    (code: string) => {
      // 换大类时清掉标签：旧标签多半不属于新大类，留着就是一张空图。
      navigateFilters({ category: filters.category === code ? null : code, tag: null });
    },
    [filters.category, navigateFilters],
  );

  const toggleTag = useCallback(
    (label: string) => {
      // 场景里是标签的展示写法；词表里有同键项时以词表写法为准，避免大小写差异。
      const canonical = tagLabelByKey.get(normalizeTag(label)) ?? label;
      navigateFilters({ tag: filters.tag === canonical ? null : canonical });
    },
    [filters.tag, navigateFilters, tagLabelByKey],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      // 不依赖闭包里的 detailId：双击刚打开、地址还在跳的那一帧也能一次关掉。
      setPickedId(null);
      router.push(galaxyHref, { scroll: false });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [galaxyHref, router]);

  /**
   * 玻璃卡的高光跟着指针走，和 /graph 的三张大卡同一套写法：只写 CSS 变量，
   * 一帧合并一次，不动 React 状态；触屏和「减少动态效果」下不跟随。
   */
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cards = Array.from(shell.querySelectorAll<HTMLElement>(".graph-glass:not(.is-chip)"));
    const props = ["--mx", "--my", "--rx", "--ry"];

    const teardowns = cards.map((card) => {
      let frame = 0;
      let pending: { x: number; y: number } | null = null;

      const commit = (): void => {
        frame = 0;
        if (!pending) return;
        card.style.setProperty("--mx", `${pending.x.toFixed(2)}%`);
        card.style.setProperty("--my", `${pending.y.toFixed(2)}%`);
        card.style.setProperty("--ry", `${((pending.x - 50) * 0.06).toFixed(2)}deg`);
        card.style.setProperty("--rx", `${((50 - pending.y) * 0.06).toFixed(2)}deg`);
      };

      const onMove = (event: PointerEvent): void => {
        if (event.pointerType === "touch") return;
        const rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        pending = {
          x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
          y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
        };
        if (!frame) frame = requestAnimationFrame(commit);
      };

      const onLeave = (): void => {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        pending = null;
        for (const name of props) card.style.removeProperty(name);
      };

      card.addEventListener("pointermove", onMove, { passive: true });
      card.addEventListener("pointerleave", onLeave);

      return () => {
        card.removeEventListener("pointermove", onMove);
        card.removeEventListener("pointerleave", onLeave);
        if (frame) cancelAnimationFrame(frame);
        for (const name of props) card.style.removeProperty(name);
      };
    });

    return () => {
      for (const teardown of teardowns) teardown();
    };
  }, []);

  const selectedStar = selectedId ? byId.get(selectedId) ?? null : null;
  const showSelection = Boolean(selectedStar && selectedStar.id !== detailId);

  return (
    <div className="galaxy-shell" data-surface="graph" data-surface-galaxy ref={shellRef}>
      <div className="galaxy-stage-layer">
        <ObjectGalaxy
          objects={objects}
          layout={layout}
          labelIds={labels}
          selectedId={selectedId}
          autoRotate={autoRotate}
          listHref={listHref}
          categoryLabels={categoryLabels}
          onSelect={setPickedId}
          onOpen={openDetail}
          onCategory={toggleCategory}
          onTag={toggleTag}
        />
      </div>

      {/* 顶部中间的形态开关：星系 / 列表 / 自转 */}
      <div className="galaxy-toolbar graph-glass is-chip" role="group" aria-label="显示形态">
        <span className="galaxy-switch-item is-active" aria-current="page">
          星系
        </span>
        <Link className="galaxy-switch-item" href={listHref} scroll={false}>
          列表
        </Link>
        <button
          className={`galaxy-switch-item${autoRotate ? " is-active" : ""}`}
          type="button"
          aria-pressed={autoRotate}
          onClick={toggleSpin}
        >
          <Icon name="refresh" size={13} />
          自转
        </button>
      </div>

      {/* 左上：筛选卡（ADR-033 第 3 条：与 /graph 共用 .graph-glass 材质） */}
      <section
        className={`galaxy-card galaxy-filters graph-glass${filtersOpen ? " is-open" : ""}`}
        aria-label="筛选"
      >
        <header className="galaxy-card-head">
          <div className="galaxy-card-titles">
            <p className="galaxy-eyebrow">筛选</p>
            <h2 className="galaxy-card-title">{heading.title}</h2>
            {filtersOpen ? <p className="galaxy-card-note">{heading.note}</p> : null}
            <p className="galaxy-card-counts">
              {objects.length} 颗星 · 作品 {works} · 资产 {assets}
            </p>
            {lifecycleAction ? <div className="galaxy-lifecycle">{lifecycleAction}</div> : null}
          </div>
          <button
            className="galaxy-card-toggle"
            type="button"
            aria-expanded={filtersOpen}
            aria-label={filtersOpen ? "收起筛选" : "展开筛选"}
            onClick={toggleFilters}
          >
            <Icon name={filtersOpen ? "chevron-up" : "chevron-down"} size={16} />
          </button>
        </header>

        {filtersOpen ? (
          <div className="galaxy-card-body">
            {conditionChips.length > 0 ? (
              <div className="filter-chips" role="group" aria-label="当前筛选条件">
                {conditionChips.map((condition) => (
                  <Link
                    className="filter-chip"
                    href={condition.href}
                    scroll={false}
                    aria-label={`移除筛选：${condition.label}`}
                    key={condition.key}
                  >
                    {condition.label}
                    <Icon name="x" size={12} />
                  </Link>
                ))}
                <Link className="filter-chip is-clear" href={clearHref} scroll={false}>
                  清空
                </Link>
              </div>
            ) : null}
            <ObjectFilters filters={filters} lifecycle={lifecycle} tags={[...tags]} compact />
            <div className="galaxy-create">{createAction}</div>
          </div>
        ) : null}
      </section>

      {/* 右上：详情卡（默认收起） */}
      {detailId ? (
        <aside className="galaxy-card galaxy-detail graph-glass is-open" aria-label="详情">
          <header className="galaxy-card-head">
            <div className="galaxy-card-titles">
              <p className="galaxy-eyebrow">详情</p>
              <h2 className="galaxy-card-title">{byId.get(detailId)?.title ?? "已选对象"}</h2>
            </div>
            <Link
              className="galaxy-card-toggle"
              href={galaxyHref}
              scroll={false}
              aria-label="收起详情"
            >
              <Icon name="chevron-up" size={16} />
            </Link>
          </header>
          <div className="galaxy-detail-body">{detail}</div>
        </aside>
      ) : null}

      {/* 左下：图例 */}
      <div className="galaxy-legend graph-glass is-chip" aria-hidden="true">
        <span className="galaxy-legend-item">
          <i className="galaxy-key is-work" />
          作品
        </span>
        <span className="galaxy-legend-item">
          <i className="galaxy-key is-asset" />
          资产
        </span>
        <span className="galaxy-legend-note">
          星核 → 大类 → 小类 → 对象 · 点大类 / 小类筛选 · 拖动旋转 · 滚轮缩放 · 双击打开
        </span>
      </div>

      {/* 底部：选中提示，给出一键打开（触屏没有双击） */}
      {showSelection && selectedStar ? (
        <div className="galaxy-selection graph-glass" role="status">
          <span className="galaxy-selection-title">{selectedStar.title}</span>
          <button
            className="galaxy-selection-open"
            type="button"
            onClick={() => openDetail(selectedStar.id)}
          >
            打开详情
          </button>
          <button
            className="galaxy-selection-close"
            type="button"
            aria-label="取消选中"
            onClick={() => setPickedId(null)}
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default WorkspaceGalaxy;
