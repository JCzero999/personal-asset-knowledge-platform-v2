"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

import {
  readOperationsLastHref,
  writeOperationsLastHref,
  writeStoredOperationsView,
  type OperationsView,
} from "@/lib/operations-galaxy";

import { Icon } from "./icon";

/**
 * 运营「列表 / 河系」入口切换（ADR-111）。
 *
 * 两个视图现在是两个 URL：
 * - 列表：六个运营页（`/admin/media` 等），保留第二列目录与页内目录；
 * - 河系：`/admin/operations`，全宽、没有第二列。
 *
 * 偏好只有一个存储键 `pakp.operations-view`；最近访问的列表页单独记在
 * `pakp.operations-last-href`，河系的「列表」按钮回到那里。列表页挂载时
 * 也会刷新这个地址，所以「运营 → 河系 → 列表」能回到原页面。
 */
export function OperationsViewToggle({ current }: { current: OperationsView }) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (current !== "list") return;
    const href = `${pathname}${window.location.hash}`;
    writeOperationsLastHref(window.localStorage, href);
  }, [current, pathname]);

  function select(next: OperationsView) {
    if (next === current) return;

    writeStoredOperationsView(window.localStorage, next);

    if (next === "list") {
      // 带锚点的地址交给浏览器整页跳转：Next 的 router.push 在跨路由
      // 带上已有 hash 时会重复拼接（实测 /admin/media#x → #x#x）。
      window.location.assign(readOperationsLastHref(window.localStorage));
      return;
    }

    writeOperationsLastHref(
      window.localStorage,
      `${pathname}${window.location.hash}`,
    );
    router.push("/admin/operations");
  }

  return (
    <div className="og-switch-bar" role="group" aria-label="运营视图切换">
      <button
        type="button"
        className={`og-switch-button${current === "list" ? " is-active" : ""}`}
        aria-pressed={current === "list"}
        onClick={() => select("list")}
      >
        <Icon name="grid" size={15} />
        <span>列表</span>
      </button>
      <button
        type="button"
        className={`og-switch-button${current === "galaxy" ? " is-active" : ""}`}
        aria-pressed={current === "galaxy"}
        onClick={() => select("galaxy")}
      >
        <Icon name="galaxy" size={15} />
        <span>河系</span>
      </button>
    </div>
  );
}
