"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { Icon } from "@/components/icon";

import {
  applyGlassAlpha,
  GLASS_ALPHA_DEFAULT,
  GLASS_ALPHA_MAX,
  GLASS_ALPHA_MIN,
  getGlassAlphaServerSnapshot,
  readGlassAlpha,
  subscribeGlassAlpha,
} from "./glass-alpha";

/**
 * 卡片透明度滑杆（ADR-033 第 3 条）。
 *
 * 一个按钮 + 一个小浮层：range 30–100（原生 range 天然支持方向键 / Home / End）、
 * 百分比数字、恢复默认。改的是全局变量 `--graph-glass-alpha`，
 * `/graph` 与工作台星系共用同一份玻璃底色，所以两边一起变。
 *
 * 浮层：Esc 关闭并把焦点还给按钮；点外部关闭；面板本身不做焦点陷阱
 * （只有一个滑块与一个按钮，Tab 出去就让浮层收起）。
 */
export function GlassAlphaControl() {
  const alpha = useSyncExternalStore(
    subscribeGlassAlpha,
    readGlassAlpha,
    getGlassAlphaServerSnapshot,
  );
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const rangeRef = useRef<HTMLInputElement | null>(null);
  const panelId = useId();
  const rangeId = useId();

  // 打开即聚焦滑块：方向键可以直接微调，不必先用鼠标点一下。
  useEffect(() => {
    if (!open) return;
    rangeRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }

    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  return (
    <div className="graph-alpha">
      <button
        ref={triggerRef}
        type="button"
        className="btn btn-ghost graph-alpha-trigger"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`卡片透明度 ${alpha}%，打开调整`}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="eye" size={15} />
        卡片透明度
      </button>

      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          className="graph-alpha-pop"
          role="dialog"
          aria-modal="false"
          aria-label="卡片透明度"
        >
          <div className="graph-alpha-head">
            <label className="graph-alpha-label" htmlFor={rangeId}>
              卡片透明度
            </label>
            <output className="graph-alpha-value" htmlFor={rangeId}>
              {alpha}%
            </output>
          </div>

          <input
            ref={rangeRef}
            id={rangeId}
            className="graph-alpha-range"
            type="range"
            min={GLASS_ALPHA_MIN}
            max={GLASS_ALPHA_MAX}
            step={1}
            value={alpha}
            aria-label="卡片透明度"
            aria-valuetext={`${alpha}%`}
            onChange={(event) => applyGlassAlpha(Number(event.target.value), { persist: true })}
          />

          <div className="graph-alpha-foot">
            <p className="graph-alpha-hint">
              {GLASS_ALPHA_MIN}% 最透（能看见背后的星点），{GLASS_ALPHA_MAX}% 最实。
            </p>
            <button
              type="button"
              className="text-link graph-alpha-reset"
              onClick={() => applyGlassAlpha(GLASS_ALPHA_DEFAULT, { persist: true })}
              disabled={alpha === GLASS_ALPHA_DEFAULT}
            >
              恢复默认 {GLASS_ALPHA_DEFAULT}%
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
