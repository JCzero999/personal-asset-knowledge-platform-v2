"use client";

/**
 * 3D 舞台的平移修饰键（第十一轮；/graph 与工作台作品星系共用）。
 *
 * 口径：
 * - 右键拖拽 = 平移，这是 OrbitControls 的默认映射，只需把 `enablePan` 打开；
 * - 按住空格 + 左键拖拽 = 平移，松开空格后左键回到旋转；
 * - 空格按住期间页面不滚动，指针拾取（悬停 / 单击 / 双击）全部让位，
 *   免得「拖一下视角」变成选中节点或打开详情；
 * - 输入框、文本域、可选区、按钮这类自带空格语义的控件获得焦点时不劫持，
 *   否则会吃掉它们自己的空格行为；
 * - 窗口失焦（切标签、点别的应用）或页面隐藏时立刻清掉按压状态，
 *   不会卡在平移模式里。
 *
 * 全应用同一时刻只有一个 3D 舞台挂载，所以状态放在模块级；
 * 第一个订阅者挂上 window 监听，最后一个订阅者离开时摘掉。
 */

import type { Camera } from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

type SpacePanListener = (held: boolean) => void;

const listeners = new Set<SpacePanListener>();
let held = false;
let installed = false;

/** 这些控件里空格有它自己的含义（输入、展开下拉、按下按钮），不要抢。 */
function takesSpace(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return true;
  if (tag === "A" && target.hasAttribute("href")) return true;
  const role = target.getAttribute("role");
  return role === "button" || role === "link" || role === "switch" || role === "checkbox";
}

function setHeld(next: boolean): void {
  if (held === next) return;
  held = next;
  for (const listener of listeners) listener(next);
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.code !== "Space" || event.metaKey || event.ctrlKey || event.altKey) return;
  if (takesSpace(event.target)) return;
  // 空格在浏览器里是翻页键：按住平移期间不能让页面跟着滚。
  // 放在 window 上而不是 canvas 上，是因为拖拽时焦点常常落在 body 上。
  event.preventDefault();
  setHeld(true);
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.code !== "Space" || !held) return;
  setHeld(false);
}

function onBlur(): void {
  setHeld(false);
}

function onVisibility(): void {
  if (document.hidden) setHeld(false);
}

function install(): void {
  if (installed || typeof window === "undefined") return;
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onVisibility);
  installed = true;
}

function uninstall(): void {
  if (!installed) return;
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  window.removeEventListener("blur", onBlur);
  document.removeEventListener("visibilitychange", onVisibility);
  installed = false;
  setHeld(false);
}

/** 空格平移修饰键当前是否按住：指针拾取据此让位。 */
export function isSpacePanHeld(): boolean {
  return held;
}

/**
 * 订阅按压状态变化；返回取消订阅。
 * Controls 用它把 OrbitControls 的左键在 ROTATE / PAN 之间切换。
 */
export function subscribeSpacePan(listener: SpacePanListener): () => void {
  listeners.add(listener);
  install();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) uninstall();
  };
}

/**
 * 取景复位：相机位置、朝向和 OrbitControls 的 target 一起归零。
 *
 * 平移之后 `target` 不在原点，只把 `camera.position` 设回去的话，
 * 下一帧 `controls.update()` 仍会按旧 target 摆镜头，看起来像「复位失败」。
 * 先关掉阻尼跑一次 `update()`：把上一段拖拽残留的旋转 / 平移动量结清并清零，
 * 否则复位后又被惯性带偏几十像素。
 */
export function resetOrbitTarget(
  controls: OrbitControls,
  camera: Camera,
  position: readonly [number, number, number],
): void {
  const damping = controls.enableDamping;
  controls.enableDamping = false;
  controls.target.set(0, 0, 0);
  controls.update();
  controls.target.set(0, 0, 0);
  camera.position.set(position[0], position[1], position[2]);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  controls.enableDamping = damping;
}
