"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

import {
  buildFilterCloud,
  buildFilterKeys,
  filterTagFontSize,
  matchesFilterKeys,
  type FilterTag,
  type FilterableTextItem,
} from "@/lib/list-filter";

export interface FilterMeta {
  label?: string;
  value: ReactNode;
  /** 控制颜色：时间、状态、来源或普通标签。 */
  tone?: "time" | "status" | "source" | "tag" | "default";
}

export interface FilterableRow {
  id: string;
  /** 主标题，一行粗体；可以是链接或纯文本。 */
  title: ReactNode;
  /** 参与抽词与匹配的纯文本标题。 */
  titleText: string;
  /** 摘要 / 来源 / 说明等补充文本，参与抽词与匹配。 */
  text?: string;
  /** 数据里已有的显式标签，例如频道、平台、分类、状态。 */
  tags?: string[];
  /** 收成一行的小标签：时间 / 状态 / 来源。 */
  meta?: FilterMeta[];
  /** 长文本与低频信息；默认收起，点「展开」才显示。 */
  detail?: ReactNode;
  /** 行右侧操作；桌面悬停时提亮，移动端排在行尾。 */
  actions?: ReactNode;
  /** 分组键（状态 / 日期）；同一组会带数量组头。 */
  group?: string;
}

export interface ListFilterState<T extends FilterableTextItem> {
  selected: string[];
  toggle: (key: string) => void;
  clear: () => void;
  tags: FilterTag[];
  filtered: T[];
  labelFor: (key: string) => string;
}

/**
 * 列表筛选状态：从当前数据生成词云，按 OR 语义过滤。
 * 所有列表共用这一个 hook，保证多选规则一致。
 */
export function useListFilter<T extends FilterableTextItem>(
  items: T[],
  maxWords?: number,
): ListFilterState<T> {
  const [selected, setSelected] = useState<string[]>([]);

  const keyed = useMemo(
    () => items.map((item) => ({ item, keys: buildFilterKeys(item) })),
    [items],
  );
  const tags = useMemo(() => buildFilterCloud(items, maxWords), [items, maxWords]);
  const labelByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const tag of tags) map.set(tag.key, tag.label);
    for (const item of items) {
      for (const raw of item.tags ?? []) {
        const normalized = raw.normalize("NFKC").trim();
        if (normalized) map.set(normalized.toLowerCase(), normalized);
      }
    }
    return map;
  }, [items, tags]);

  const filtered = useMemo(
    () => keyed.filter((entry) => matchesFilterKeys(entry.keys, selected)).map((entry) => entry.item),
    [keyed, selected],
  );

  function toggle(key: string) {
    setSelected((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  }

  return {
    selected,
    toggle,
    clear: () => setSelected([]),
    tags,
    filtered,
    labelFor: (key) => labelByKey.get(key) ?? key,
  };
}

/**
 * 可点选的筛选词云。
 *
 * 字号随出现频次、颜色用同一色系的热力阶；选中态高亮并带计数。
 * 多选固定为「任一命中」(OR)，旁边写清楚并给「清空」。
 */
export function FilterCloud({
  tags,
  selected,
  total,
  shown,
  label = "词云筛选",
  hint = "点词只看相关内容；可多选，多选按「任一命中」(OR)。再点一次取消。",
  onToggle,
  onClear,
  emptyText = "当前没有足够的词可以筛选。",
}: {
  tags: FilterTag[];
  selected: string[];
  total: number;
  shown: number;
  label?: string;
  hint?: string;
  onToggle: (key: string) => void;
  onClear: () => void;
  emptyText?: string;
}) {
  const labels = useMemo(() => {
    const map = new Map<string, string>();
    for (const tag of tags) map.set(tag.key, tag.label);
    return map;
  }, [tags]);

  return (
    <div className="filter-cloud" aria-label={label}>
      <div className="filter-cloud-head">
        <strong>{label}</strong>
        <span aria-live="polite">
          {selected.length > 0
            ? `已选 ${selected.length} 个词 · 显示 ${shown} / ${total} 条`
            : `共 ${total} 条`}
        </span>
      </div>

      {tags.length === 0 ? (
        <p className="filter-cloud-empty">{emptyText}</p>
      ) : (
        <div className="filter-cloud-words" role="group" aria-label={`${label}，可多选`}>
          {tags.map((tag) => {
            const active = selected.includes(tag.key);
            const style = {
              "--fc-size": filterTagFontSize(tag.weight),
            } as CSSProperties;
            return (
              <button
                key={tag.key}
                type="button"
                className={`filter-cloud-word is-heat-${tag.heat}${active ? " is-active" : ""}`}
                style={style}
                aria-pressed={active}
                title={`${tag.label} · 出现 ${tag.count} 次`}
                onClick={() => onToggle(tag.key)}
              >
                <span className="filter-cloud-word-text">{tag.label}</span>
                <span className="filter-cloud-word-count">{tag.count}</span>
              </button>
            );
          })}
        </div>
      )}

      {selected.length > 0 ? (
        <div className="filter-cloud-selected">
          <span className="filter-cloud-selected-label">已选</span>
          {selected.map((key) => (
            <button
              key={key}
              type="button"
              className="filter-cloud-chip"
              aria-label={`取消筛选 ${labels.get(key) ?? key}`}
              onClick={() => onToggle(key)}
            >
              {labels.get(key) ?? key}
              <span aria-hidden="true">×</span>
            </button>
          ))}
          <button type="button" className="text-button filter-cloud-clear" onClick={onClear}>
            清空筛选
          </button>
        </div>
      ) : (
        <p className="filter-cloud-hint">{hint}</p>
      )}
    </div>
  );
}

function defaultFilteredEmpty(selectedCount: number, onClear: () => void) {
  return (
    <div className="empty-state filter-list-empty">
      <div className="empty-copy">
        <strong>没有符合当前词云的内容</strong>
        <p>当前选了 {selectedCount} 个词（任一命中）。换个词，或清空筛选看全部。</p>
      </div>
      <button type="button" className="btn btn-secondary" onClick={onClear}>
        清空筛选
      </button>
    </div>
  );
}

/**
 * 标题优先的列表：一行粗标题 + 一行紧凑元信息 chips + 可展开详情 + 右侧操作。
 * 桌面悬停才提亮操作；移动端自动堆叠，390 宽可用。
 */
export function FilterableList({
  rows,
  label,
  empty,
  filteredEmpty,
  footer,
  className,
}: {
  rows: FilterableRow[];
  label?: string;
  /** 数据本身为空时的提示。 */
  empty?: ReactNode;
  /** 有数据但被词云筛空时的提示；不传用默认文案。 */
  filteredEmpty?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const filter = useListFilter(
    useMemo(
      () => rows.map((row) => ({ id: row.id, title: row.titleText, text: row.text, tags: row.tags })),
      [rows],
    ),
  );
  const [expanded, setExpanded] = useState<string[]>([]);
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const visible = filter.filtered
    .map((item) => byId.get(item.id))
    .filter((row): row is FilterableRow => Boolean(row));

  const groups: { key: string; rows: FilterableRow[] }[] = [];
  for (const row of visible) {
    const key = row.group ?? "";
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else {
      const existing = groups.find((group) => group.key === key);
      if (existing) existing.rows.push(row);
      else groups.push({ key, rows: [row] });
    }
  }
  const grouped = groups.some((group) => group.key !== "");

  function toggleExpanded(id: string) {
    setExpanded((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  return (
    <div className={`filterable-list${className ? ` ${className}` : ""}`}>
      <FilterCloud
        tags={filter.tags}
        selected={filter.selected}
        total={rows.length}
        shown={visible.length}
        label={label}
        onToggle={filter.toggle}
        onClear={filter.clear}
      />

      {visible.length === 0 ? (
        rows.length === 0
          ? empty ?? null
          : filteredEmpty ?? defaultFilteredEmpty(filter.selected.length, filter.clear)
      ) : (
        <div className="filter-list-groups">
          {groups.map((group) => (
            <section className="filter-list-group" key={group.key || "_"}>
              {grouped && group.key ? (
                <h3 className="filter-list-group-head">
                  {group.key}
                  <span>{group.rows.length}</span>
                </h3>
              ) : null}
              <ul className="filter-list-rows">
                {group.rows.map((row) => {
                  const isOpen = expanded.includes(row.id);
                  return (
                    <li className="filter-list-row" key={row.id}>
                      <div className="filter-list-main">
                        <div className="filter-list-title">{row.title}</div>
                        {row.meta && row.meta.length > 0 ? (
                          <div className="filter-list-meta">
                            {row.meta.map((meta, index) => (
                              <span
                                className={`fl-chip is-${meta.tone ?? "default"}`}
                                key={`${row.id}-meta-${index}`}
                              >
                                {meta.label ? (
                                  <span className="fl-chip-label">{meta.label}</span>
                                ) : null}
                                {meta.value}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        {row.detail ? (
                          <>
                            <button
                              type="button"
                              className="filter-list-expand"
                              aria-expanded={isOpen}
                              onClick={() => toggleExpanded(row.id)}
                            >
                              {isOpen ? "收起详情" : "展开详情"}
                            </button>
                            {isOpen ? <div className="filter-list-detail">{row.detail}</div> : null}
                          </>
                        ) : null}
                      </div>
                      {row.actions ? <div className="filter-list-actions">{row.actions}</div> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {footer}
    </div>
  );
}
