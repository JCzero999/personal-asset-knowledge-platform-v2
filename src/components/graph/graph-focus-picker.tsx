"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { Icon } from "@/components/icon";

/**
 * 中心选择器（ADR-033 第 2 条）。
 *
 * 图谱每次只加载「一个中心 + 1–2 跳邻域」，中心一多，原生 `<select>` 只能
 * 靠滚动找名字。这里换成可输入过滤的组合框：
 * - 输入框即时过滤，方向键移动、Enter 选中、Esc 收起；
 * - **当前中心始终置顶**（哪怕它不匹配过滤词），一眼能看出「现在看的是谁」；
 * - 点外部收起；收起后输入框回显当前中心，不再显示过滤词。
 *
 * 状态仍以 URL 的 `?focus=` 为唯一来源：本组件完全受控，自己不记住选择。
 */

export interface GraphFocusPickerProps {
  readonly labels: readonly string[];
  readonly value: string | null;
  readonly onChange: (label: string) => void;
  readonly disabled?: boolean;
}

export function GraphFocusPicker({ labels, value, onChange, disabled = false }: GraphFocusPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const listId = useId();

  const options = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matched = needle
      ? labels.filter((labelItem) => labelItem.toLowerCase().includes(needle))
      : [...labels];
    // 当前中心置顶：先摘掉再插回，避免出现两份。
    const current = value && labels.includes(value) ? value : null;
    const rest = current ? matched.filter((item) => item !== current) : matched;
    return current && (current.toLowerCase().includes(needle) || !needle)
      ? [current, ...rest]
      : rest;
  }, [labels, query, value]);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setOpen(false);
    }

    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  // 键盘移动后把高亮项滚进可视区（列表可能长到几十项）。
  useEffect(() => {
    if (!open) return;
    const active = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    active?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  function openList() {
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
  }

  function choose(label: string) {
    onChange(label);
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      setOpen(false);
      setQuery("");
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      if (options.length === 0) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => (index + delta + options.length) % options.length);
      return;
    }

    if (event.key === "Home" || event.key === "End") {
      if (!open || options.length === 0) return;
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : options.length - 1);
      return;
    }

    if (event.key === "Enter") {
      if (!open) {
        openList();
        event.preventDefault();
        return;
      }
      const picked = options[activeIndex];
      if (picked) {
        event.preventDefault();
        choose(picked);
      }
      return;
    }

    if (event.key === "Tab") setOpen(false);
  }

  const shownValue = open ? query : (value ?? "");

  return (
    <div className="graph-focus" ref={rootRef}>
      <span className="graph-focus-icon" aria-hidden="true">
        <Icon name="search" size={13} />
      </span>
      <input
        ref={inputRef}
        className="graph-focus-input"
        type="text"
        role="combobox"
        aria-label="搜索并选择中心实体"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={
          open && options[activeIndex] ? `${listId}-${activeIndex}` : undefined
        }
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={disabled ? "暂无实体" : open ? "输入名称过滤…" : "选择中心"}
        value={shownValue}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          setOpen(true);
        }}
        onFocus={() => {
          if (!disabled) openList();
        }}
        onKeyDown={onKeyDown}
      />

      {open ? (
        <div className="graph-focus-pop">
          {options.length === 0 ? (
            <p className="graph-focus-empty">没有匹配「{query.trim()}」的中心。</p>
          ) : (
            <ul className="graph-focus-list" id={listId} role="listbox" aria-label="中心实体">
              {options.map((option, index) => {
                const active = index === activeIndex;
                const current = option === value;
                return (
                  <li
                    key={option}
                    id={`${listId}-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={current}
                    tabIndex={-1}
                    className={`graph-focus-option${active ? " is-active" : ""}${
                      current ? " is-current" : ""
                    }`}
                    // mousedown 先于 blur：选完再收，不会闪一下再弹回来。
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(option)}
                    onMouseEnter={() => setActiveIndex(index)}
                  >
                    <span className="graph-focus-label">{option}</span>
                    {current ? <Icon name="check" size={13} /> : null}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="graph-focus-meta">
            {options.length} / {labels.length} 个中心 · ↑↓ 移动 · Enter 选中 · Esc 收起
          </p>
        </div>
      ) : null}
    </div>
  );
}
