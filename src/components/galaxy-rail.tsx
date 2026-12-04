import Link from "next/link";

import type { IconName } from "./icon";
import { GalaxyMark } from "./galaxy-mark";
import { Icon } from "./icon";

/**
 * 首页与流程页共用的常驻左侧栏（替代原来的小三角 + 抽屉）。
 *
 * 整列只是一条透明的浮动导航：没有底板、没有右边框、没有背景模糊，
 * 否则它会读成一个「目录栏」。卡片本身就浮在星空上，与首页右侧的
 * 流程入口卡同结构 —— 顶上一行小图标（占流程卡 kicker 的位置）、
 * 标题、一句说明、右上角悬停浮出的箭头，padding 与圆角也用同一组值，
 * 所以两列的节奏对得上。
 *
 * 条目作为一组在整列高度里垂直居中，品牌留在左上角。
 * 账户与退出登录统一收在右上角的账号菜单里，这里不再重复。
 *
 * 窄屏（CSS 负责）收成图标方块：标题与说明隐藏、只留图标，
 * `title` 与 `aria-label` 保留，所以这一层不需要知道断点。
 */

export interface GalaxyRailItem {
  key: string;
  label: string;
  href: string;
  icon: IconName;
  /** 卡片第二行的一句话说明；窄屏隐藏，未知条目可不传。 */
  description?: string;
}

export function GalaxyRail({
  items,
  active = null,
  backLink = null,
  label = "工作台导航",
}: {
  items: readonly GalaxyRailItem[];
  /** 当前页对应的 `key`，无则不高亮。 */
  active?: string | null;
  /** 流程页的「返回首页」。 */
  backLink?: { href: string; label: string } | null;
  label?: string;
}) {
  return (
    <aside className="galaxy-rail" aria-label={label}>
      <Link className="galaxy-brand galaxy-rail-brand" href="/" aria-label="知产工作台首页">
        <span className="galaxy-brand-badge" aria-hidden="true">
          <GalaxyMark size={24} />
        </span>
        <span className="galaxy-brand-name">知产工作台</span>
        <span className="galaxy-brand-name-short">知产</span>
      </Link>

      <nav className="galaxy-rail-nav">
        {items.map((item) => {
          const current = item.key === active;

          // 窄屏把标题与说明都藏了，链接名只能靠 aria-label；
          // 宽屏也用它，免得读屏把说明当成名字的一部分再念一遍。
          return (
            <Link
              className={`galaxy-rail-item${current ? " is-active" : ""}`}
              href={item.href}
              key={item.key}
              title={item.label}
              aria-label={item.description ? `${item.label}，${item.description}` : item.label}
              aria-current={current ? "page" : undefined}
            >
              <span className="galaxy-rail-icon" aria-hidden="true">
                <Icon name={item.icon} size={16} />
              </span>
              <span className="galaxy-rail-title">{item.label}</span>
              {item.description ? (
                <span className="galaxy-rail-desc">{item.description}</span>
              ) : null}
              <span className="galaxy-rail-go" aria-hidden="true">
                <Icon name="arrow-right" size={13} />
              </span>
            </Link>
          );
        })}
      </nav>

      {backLink ? (
        <Link className="galaxy-rail-back" href={backLink.href} title={backLink.label}>
          <Icon name="arrow-left" size={17} />
          <span className="galaxy-rail-back-label">{backLink.label}</span>
        </Link>
      ) : null}
    </aside>
  );
}
