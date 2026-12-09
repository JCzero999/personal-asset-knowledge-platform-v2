"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";

export type AdminTocItem = {
  id: string;
  label: string;
  /** 分组名；相邻条目同组时只在第一项前渲染一次小标题。 */
  group?: string;
};

/**
 * 后台页内目录（ADR-088）。
 *
 * 只做导航：锚点、平滑滚动与当前区块高亮。桌面端在内容右侧常驻，
 * 窄屏收成顶部可横向滚动的一行；不读业务数据、不改任何页面行为。
 * 滚动容器是 `.detail-scroll`，不是 window，所以监听它而不是全局。
 */
export function AdminToc({ items }: { items: readonly AdminTocItem[] }) {
  const navRef = useRef<HTMLElement | null>(null);
  const [activeId, setActiveId] = useState(items[0]?.id ?? "");

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const scroller = nav.closest(".detail-scroll");
    const root = scroller instanceof HTMLElement ? scroller : null;
    const targets = items
      .map((item) => document.getElementById(item.id))
      .filter(
        (element): element is HTMLElement =>
          // 分组 Tab 里隐藏的面板不参与高亮，否则最后一项永远被判为「当前」。
          Boolean(element) && element !== null && element.offsetParent !== null,
      );
    if (targets.length === 0) return;

    let frame = 0;
    function update() {
      frame = 0;
      const containerTop = root ? root.getBoundingClientRect().top : 0;
      // 顶部目录条本身是 sticky 的，命中线要落在它下面，否则刚跳过去就被判成上一区。
      const line = containerTop + (root ? 116 : 96);
      // 以「离命中线最近的可见区块」为准，而不是按目录顺序取最后一个；
      // 分组 Tab 的 DOM 顺序和目录顺序可能不同，按顺序取会高亮错区。
      let current = targets[0].id;
      let bestTop = Number.NEGATIVE_INFINITY;
      for (const target of targets) {
        const top = target.getBoundingClientRect().top;
        if (top <= line && top >= bestTop) {
          bestTop = top;
          current = target.id;
        }
      }
      // 页面能滚动但已到底时，最后一个区块可能永远到不了命中线；
      // 此时按「当前在最后一区」处理，否则末尾目录项永远不会高亮。
      const canScroll = root
        ? root.scrollHeight > root.clientHeight + 2
        : document.documentElement.scrollHeight > window.innerHeight + 2;
      const atBottom = canScroll && (root
        ? root.scrollTop + root.clientHeight >= root.scrollHeight - 2
        : window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2);
      if (atBottom) current = targets[targets.length - 1].id;
      setActiveId(current);
    }
    function onScroll() {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    }

    update();
    if (root) {
      root.addEventListener("scroll", onScroll, { passive: true });
    } else {
      window.addEventListener("scroll", onScroll, { passive: true });
    }
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      if (root) {
        root.removeEventListener("scroll", onScroll);
      } else {
        window.removeEventListener("scroll", onScroll);
      }
      window.removeEventListener("resize", onScroll);
    };
  }, [items]);

  function jump(event: MouseEvent<HTMLAnchorElement>, id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    // 尊重系统的「减少动态效果」设置。
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
    setActiveId(id);
    window.history.replaceState(null, "", `#${id}`);
  }

  if (items.length === 0) return null;

  return (
    <nav className="admin-toc" aria-label="本页目录" ref={navRef}>
      <p className="admin-toc-title">目录</p>
      <ol className="admin-toc-list">
        {items.map((item, index) => {
          const groupHeading =
            item.group && items[index - 1]?.group !== item.group ? item.group : null;
          return (
            <li key={item.id}>
              {groupHeading ? (
                <p className="admin-toc-group">{groupHeading}</p>
              ) : null}
              <a
                className={`admin-toc-link${item.id === activeId ? " is-active" : ""}`}
                href={`#${item.id}`}
                aria-current={item.id === activeId ? "location" : undefined}
                onClick={(event) => jump(event, item.id)}
              >
                {item.label}
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
