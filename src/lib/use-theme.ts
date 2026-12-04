"use client";

/**
 * 当前主题的只读订阅（ADR-035）。
 *
 * `<html data-theme>` 是唯一的真相源：首帧内联脚本先写、`applyTheme` 后写。
 * 画布类组件（首页星系 / 图谱 / 作品星系）画完一帧就不会自己重来，
 * 必须订阅这个属性才能在切主题后重取颜色，而不是重建一套状态。
 */

import { useSyncExternalStore } from "react";

import { DEFAULT_THEME, normalizeTheme, type ThemeId } from "./theme";

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

function readSnapshot(): ThemeId {
  return normalizeTheme(document.documentElement.getAttribute("data-theme"));
}

function readServerSnapshot(): ThemeId {
  return DEFAULT_THEME;
}

export function useThemeId(): ThemeId {
  return useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
}
