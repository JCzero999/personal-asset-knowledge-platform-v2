"use client";

import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

import { OperationsGalaxy } from "@/components/operations-galaxy";
import {
  OPERATIONS_MOBILE_QUERY,
  readOperationsLastHref,
  readOperationsViewPreference,
  resolveInitialOperationsView,
  type OperationsView,
} from "@/lib/operations-galaxy";

type EntryState = "wait" | OperationsView;

/**
 * 河系首页的入口闸门（ADR-111）。
 *
 * `/admin/operations` 是「运营」的第一入口，但两个视图是两个 URL：
 * - 明确选过列表、带着旧锚点、或从没选过且是移动端 → 回列表页；
 * - 其余（桌面默认、或用户主动点过河系）→ 渲染河系。
 *
 * 判定在客户端做（偏好只在 localStorage 里），服务端与首帧都渲染等待页，
 * 避免水合不一致；等待期间不挂 3D 场景，手机上不会先跑一遍 WebGL 再跳走。
 */
const subscribeNothing = (): (() => void) => () => {};

function readEntryState(): EntryState {
  if (typeof window === "undefined") return "wait";

  return resolveInitialOperationsView({
    stored: readOperationsViewPreference(window.localStorage),
    isMobile: window.matchMedia(OPERATIONS_MOBILE_QUERY).matches,
    hash: window.location.hash,
  });
}

function readServerEntryState(): EntryState {
  return "wait";
}

export function OperationsEntry({ canWrite }: { canWrite: boolean }) {
  const router = useRouter();
  const entry = useSyncExternalStore(
    subscribeNothing,
    readEntryState,
    readServerEntryState,
  );

  useEffect(() => {
    if (entry !== "list") return;
    router.replace(readOperationsLastHref(window.localStorage));
  }, [entry, router]);

  if (entry !== "galaxy") {
    return (
      <div className="og-entry-wait" role="status">
        <span className="og-entry-wait-ring" aria-hidden="true" />
        <p>正在定位河系…</p>
      </div>
    );
  }

  return <OperationsGalaxy canWrite={canWrite} />;
}
