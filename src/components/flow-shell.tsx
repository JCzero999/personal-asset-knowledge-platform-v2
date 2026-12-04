import Link from "next/link";
import type { ReactNode } from "react";

import { FLOW_ENTRIES, type FlowKey } from "@/lib/flows";

import { GalaxyRail } from "./galaxy-rail";
import { Icon } from "./icon";

/**
 * 三条流程页的共用外壳：左侧栏 + 页头 + 正文。
 *
 * 刻意不读会话、不拉数据 —— 三页都是纯静态内容，任何人打开都能看，
 * 左侧栏里的导航项就是这三条流程本身，当前页高亮。
 */
export function FlowShell({
  current,
  eyebrow,
  title,
  lead,
  children,
}: {
  current: FlowKey;
  eyebrow: string;
  title: string;
  lead: string;
  children: ReactNode;
}) {
  const items = FLOW_ENTRIES.map((entry) => ({
    key: entry.key,
    label: entry.title,
    href: entry.href,
    icon: entry.icon,
    description: entry.desc,
  }));

  return (
    <main className="galaxy-home flow-page" data-rail="true" data-surface="cosmic">
      <div className="flow-sky" aria-hidden="true" />

      <GalaxyRail
        items={items}
        active={current}
        label="流程导航"
        backLink={{ href: "/", label: "返回首页" }}
      />

      <div className="flow-scroll">
        <article className="flow-doc">
          <header className="flow-doc-head">
            <p className="flow-eyebrow">{eyebrow}</p>
            <h1 className="flow-title">{title}</h1>
            <p className="flow-lead">{lead}</p>
          </header>

          {children}

          <footer className="flow-foot">
            <p>规则只有一份，界面各处的按钮都按它走。看到对不上的地方，以这里为准。</p>
            <Link className="flow-foot-link" href="/">
              <Icon name="arrow-left" size={14} />
              回到首页
            </Link>
          </footer>
        </article>
      </div>
    </main>
  );
}
