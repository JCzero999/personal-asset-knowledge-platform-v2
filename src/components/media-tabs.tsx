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
 * CSS 用 `radio:checked ~ 面板[data-media-group]` 决定显示哪组，所以首屏
 * 不闪、不丢内容，锚点 id 和表单状态也都保留。点击目录或区块卡里的跨组
 * 锚点时先切组再滚动，旧深链（#media-structures 等）不失效。
 *
 * 区块卡只是当前组锚点的另一份入口，不新增区块、不隐藏表单。
 */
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
    function scrollToAnchor(id: string) {
      const target = document.getElementById(id);
      if (target) target.scrollIntoView({ block: "start" });
    }

    function applyHash(initial: boolean) {
      const id = normalizeHash(window.location.hash);
      const group = groupForAnchor(id);
      if (!group) return;
      setActive(group);
      setAnchor(id);
      // 初次进入要等另一组解除 display:none 再滚动，否则元素没有布局框。
      window.setTimeout(() => scrollToAnchor(id), initial ? 80 : 0);
    }

    applyHash(true);
    const onHashChange = () => applyHash(false);
    window.addEventListener("hashchange", onHashChange);

    // `.admin-toc` 用 replaceState 跳转，不会触发 hashchange；
    // 在捕获阶段先切组，等状态应用后再把目标滚进视口。
    function onClick(event: MouseEvent) {
      const element = event.target as HTMLElement | null;
      const anchor = element?.closest?.('a[href^="#"]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const id = normalizeHash(anchor.getAttribute("href") ?? "");
      const group = groupForAnchor(id);
      if (!group) return;
      setActive(group);
      setAnchor(id);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => scrollToAnchor(id));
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
    if (nextAnchor) window.history.replaceState(null, "", `#${nextAnchor}`);
    tabbarRef.current?.scrollIntoView({ block: "start" });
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

      <div className="media-tab-panels">{children}</div>
    </div>
  );
}
