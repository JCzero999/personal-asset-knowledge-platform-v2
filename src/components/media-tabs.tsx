"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import {
  DEFAULT_MEDIA_GROUP,
  firstAnchorOf,
  groupForAnchor,
  normalizeHash,
  type MediaGroupDef,
  type MediaGroupId,
} from "@/lib/media-groups";

/**
 * 运营页三段 Tab（ADR-109）+ 当前组的区块卡。
 *
 * 三个分组在服务端就已经渲染好，客户端只加一组隐藏 radio + Tab 按钮：
 * CSS 用 `radio:checked ~ 面板[data-media-group]` 决定显示哪组。组内再按
 * `data-active-anchor` 只显示一个区块，其余用 display:none 收起，组件仍挂载，
 * 表单与展开状态不丢。点编号卡或目录锚点换成那一块，不把同组其它块堆在下面。
 * 旧深链（#media-structures 等）不失效。
 *
 * 没带锚点时显示该组第一块。河系抽屉不经过这里。
 */

function rememberAnchor(id: string) {
  const nextHash = `#${id}`;
  if (window.location.hash !== nextHash) {
    window.history.replaceState(null, "", nextHash);
  }
}

/** 换块后把阶段 Tab 对齐到滚动区顶部，编号卡和这一块紧跟在下面。 */
function alignDashboard(tabbar: HTMLElement | null) {
  tabbar?.scrollIntoView({ block: "start" });
  document.querySelector(".detail-scroll")?.dispatchEvent(new Event("scroll"));
}

export function MediaTabs({
  groups,
  labels,
  children,
}: {
  groups: readonly MediaGroupDef[];
  /** 锚点 id → 与页内目录相同的标题。 */
  labels: Readonly<Record<string, string>>;
  children: ReactNode;
}) {
  const [active, setActive] = useState<MediaGroupId>(DEFAULT_MEDIA_GROUP);
  const [anchor, setAnchor] = useState(firstAnchorOf(DEFAULT_MEDIA_GROUP));
  const tabbarRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    function applyHash() {
      const id = normalizeHash(window.location.hash);
      const group = groupForAnchor(id);
      if (!group) return;
      setActive(group);
      setAnchor(id);
      window.setTimeout(() => alignDashboard(tabbarRef.current), 80);
    }

    applyHash();
    const onHashChange = () => applyHash();
    window.addEventListener("hashchange", onHashChange);

    // 目录用 replaceState，不会触发 hashchange。捕获阶段先换块，并拦住目录自己的滚动，
    // 否则它会把这一块滚到顶、把编号卡推出视口。
    function onClick(event: MouseEvent) {
      const element = event.target as HTMLElement | null;
      const link = element?.closest?.('a[href^="#"]') as HTMLAnchorElement | null;
      if (!link) return;
      const id = normalizeHash(link.getAttribute("href") ?? "");
      const group = groupForAnchor(id);
      if (!group) return;
      event.preventDefault();
      event.stopPropagation();
      setActive(group);
      setAnchor(id);
      rememberAnchor(id);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => alignDashboard(tabbarRef.current));
      });
    }
    document.addEventListener("click", onClick, true);

    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  function select(group: MediaGroupDef) {
    setActive(group.id);
    const nextAnchor = firstAnchorOf(group.id);
    setAnchor(nextAnchor);
    if (nextAnchor) rememberAnchor(nextAnchor);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => alignDashboard(tabbarRef.current));
    });
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = groups[(index + step + groups.length) % groups.length];
    select(next);
    buttonRefs.current[next.id]?.focus();
  }

  const current = groups.find((group) => group.id === active) ?? groups[0];

  return (
    <div className="media-tabs">
      {groups.map((group) => (
        <input
          key={group.id}
          type="radio"
          name="media-tab"
          id={`media-tab-input-${group.id}`}
          className="media-tab-input"
          checked={active === group.id}
          onChange={() => setActive(group.id)}
          aria-hidden="true"
          tabIndex={-1}
        />
      ))}

      <div className="media-tabbar" role="tablist" aria-label="运营分区" ref={tabbarRef}>
        {groups.map((group, index) => {
          const selected = group.id === active;
          return (
            <button
              key={group.id}
              ref={(node) => {
                buttonRefs.current[group.id] = node;
              }}
              type="button"
              role="tab"
              id={`media-tab-${group.id}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className={`media-tab${selected ? " is-active" : ""}`}
              onClick={() => select(group)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              <strong>{group.label}</strong>
              <span>{group.summary}</span>
              <span className="media-tab-count">{group.anchors.length} 个区块</span>
            </button>
          );
        })}
      </div>

      {current ? (
        <nav className="media-board" aria-label={`${current.label}区块`}>
          {current.anchors.map((id, index) => {
            const currentCard = id === anchor;
            return (
              <a
                key={id}
                href={`#${id}`}
                className={`media-board-card${currentCard ? " is-current" : ""}`}
                aria-current={currentCard ? "location" : undefined}
              >
                <span className="media-board-index">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <strong>{labels[id] ?? id}</strong>
              </a>
            );
          })}
        </nav>
      ) : null}

      <div className="media-tab-panels" data-active-anchor={anchor}>
        {children}
      </div>
    </div>
  );
}
