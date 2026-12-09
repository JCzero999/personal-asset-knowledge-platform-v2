"use client";

import dynamic from "next/dynamic";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  OPERATIONS_MOBILE_QUERY,
  readStoredOperationsView,
  resolveInitialOperationsView,
  writeStoredOperationsView,
  type OperationsView,
} from "@/lib/operations-galaxy";

import { Icon } from "./icon";

/** 河系组件点到才加载，首屏不为它付 JS 与接口请求。 */
const OperationsGalaxy = dynamic(
  () => import("./operations-galaxy").then((module) => module.OperationsGalaxy),
  {
    ssr: false,
    loading: () => <p className="og-galaxy-loading">正在展开河系…</p>,
  },
);

/** 同标签页内的偏好变更通知（storage 事件只在其他标签页触发）。 */
const VIEW_EVENT = "pakp:operations-view";

function viewSnapshot(): OperationsView {
  return resolveInitialOperationsView({
    stored: readStoredOperationsView(window.localStorage),
    isMobile: window.matchMedia(OPERATIONS_MOBILE_QUERY).matches,
    hash: window.location.hash,
  });
}

function subscribeView(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(VIEW_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(VIEW_EVENT, onChange);
  };
}

/** 服务端与首帧都按列表渲染，客户端挂载后再读取本地偏好。 */
function serverViewSnapshot(): OperationsView {
  return "list";
}

/**
 * 运营首页的「列表 / 河系」视图切换（ADR-110）。
 *
 * 列表视图在服务端就已经渲染好，这里只负责显隐，保证三 Tab、表单状态与
 * 旧锚点都不丢。河系视图点到才挂载，避免给首屏加不必要的请求。
 * 选择记在 localStorage；移动端首次仍落列表，并给一句可切河系的提示。
 */
export function OperationsViewSwitch({
  list,
  canWrite,
}: {
  list: ReactNode;
  canWrite: boolean;
}) {
  const stored = useSyncExternalStore(subscribeView, viewSnapshot, serverViewSnapshot);
  // 本次会话里的显式选择优先于本地存储；哈希跳转时由下面的 effect 拉回列表。
  const [override, setOverride] = useState<OperationsView | null>(null);
  const view = override ?? stored;

  function select(next: OperationsView) {
    setOverride(next);
    writeStoredOperationsView(window.localStorage, next);
    window.dispatchEvent(new Event(VIEW_EVENT));
  }

  // 在河系里点页内目录 / 旧锚点时，先切回列表，锚点才能落位。
  useEffect(() => {
    if (view !== "galaxy") return;

    function toList() {
      select("list");
    }

    function onHashChange() {
      if (window.location.hash) toList();
    }

    function onClick(event: MouseEvent) {
      const element = event.target as HTMLElement | null;
      const anchor = element?.closest?.('a[href^="#"]');
      if (!anchor) return;
      toList();
    }

    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onClick, true);
    };
  }, [view]);

  return (
    <div className="og-switch">
      <div className="og-switch-bar" role="group" aria-label="运营视图切换">
        <button
          type="button"
          className={`og-switch-button${view === "list" ? " is-active" : ""}`}
          aria-pressed={view === "list"}
          onClick={() => select("list")}
        >
          <Icon name="grid" size={15} />
          <span>列表视图</span>
        </button>
        <button
          type="button"
          className={`og-switch-button${view === "galaxy" ? " is-active" : ""}`}
          aria-pressed={view === "galaxy"}
          onClick={() => select("galaxy")}
        >
          <Icon name="galaxy" size={15} />
          <span>河系视图</span>
        </button>
      </div>

      {view === "list" ? (
        <p className="og-mobile-hint">
          移动端默认列表；也可以切到河系视图慢慢逛。
          <button type="button" className="og-mobile-hint-action" onClick={() => select("galaxy")}>
            切到河系
          </button>
        </p>
      ) : null}

      <div className="og-view" hidden={view !== "list"}>
        {list}
      </div>

      <div className="og-view" hidden={view !== "galaxy"}>
        {view === "galaxy" ? <OperationsGalaxy canWrite={canWrite} /> : null}
      </div>
    </div>
  );
}
