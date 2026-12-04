import type { CSSProperties, ReactNode } from "react";

/**
 * 流程图的原子组件（三条流程页共用）。
 *
 * 画法刻意避开 mermaid 的方块：节点是带小标的玻璃卡，连线是细线 + 圆角箭头，
 * 分叉用「一根横杆 + 每个分支各落一条竖线」，全部由 CSS 网格对齐，
 * 不依赖 JS 量尺寸，缩到窄屏也不会错位。
 */

export type FlowTone =
  | "source"
  | "external"
  | "internal"
  | "pending"
  | "muted"
  | "level-s"
  | "level-a"
  | "level-b"
  | "level-c";

export function FlowNode({
  tone = "external",
  kicker,
  title,
  note,
  badge,
  children,
}: {
  tone?: FlowTone;
  kicker?: string;
  title: string;
  note?: string;
  /** 右侧角标（如 S / A / B / C）。 */
  badge?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flow-node" data-tone={tone}>
      <div className="flow-node-head">
        {kicker ? <span className="flow-node-kicker">{kicker}</span> : null}
        {badge ? <span className="flow-node-badge">{badge}</span> : null}
      </div>
      <p className="flow-node-title">{title}</p>
      {note ? <p className="flow-node-note">{note}</p> : null}
      {children}
    </div>
  );
}

/** 一根竖线 + 箭头，右侧挂一句「为什么会走到下一步」。 */
export function FlowArrow({
  label,
  accent = false,
  dashed = false,
  height = 56,
}: {
  label?: string;
  /** 走内库/主干的箭头用强调色，其余用灰线。 */
  accent?: boolean;
  dashed?: boolean;
  height?: number;
}) {
  return (
    <div
      className={`flow-arrow${accent ? " is-accent" : ""}${dashed ? " is-dashed" : ""}`}
      style={{ "--flow-arrow-h": `${height}px` } as CSSProperties}
    >
      <svg
        aria-hidden="true"
        className="flow-arrow-svg"
        height={height}
        viewBox={`0 0 24 ${height}`}
        width="24"
      >
        <path d={`M12 0V${height - 8}`} />
        <path d={`M6 ${height - 14}L12 ${height - 6}L18 ${height - 14}`} />
      </svg>
      {label ? <span className="flow-arrow-label">{label}</span> : null}
    </div>
  );
}

/**
 * 一排节点，节点之间是横向短箭头（窄屏自动转成竖排）。
 *
 * `tail` 是「从这一排的某个节点继续往下走」的部分：它被放进同一个网格里
 * 来源节点所在的那一列，所以竖线的起点就是那个节点的底边中点，
 * 后面的目标框也以它为轴心，不会落到整排的中线上。
 */
export function FlowChain({
  nodes = 3,
  from,
  tail,
  children,
}: {
  /** 这一排有几个节点（用来算出列宽，与 children 里的箭头交替排布）。 */
  nodes?: number;
  /** 竖线从第几个节点出发（1 起）；默认是最后一个。 */
  from?: number;
  /** 挂在来源节点正下方的内容：竖向箭头 + 目标框。 */
  tail?: ReactNode;
  children: ReactNode;
}) {
  const source = Math.min(Math.max(from ?? nodes, 1), nodes);
  const columns = Array.from({ length: nodes }, (_, index) =>
    index === 0 ? "minmax(0,1fr)" : "var(--flow-chain-gap) minmax(0,1fr)",
  ).join(" ");

  return (
    <div className="flow-chain" style={{ "--flow-chain-cols": columns } as CSSProperties}>
      {children}
      {tail ? (
        <div
          className="flow-chain-tail"
          data-side={source >= nodes ? "left" : "right"}
          style={{ gridColumn: `${source * 2 - 1} / span 1` }}
        >
          {tail}
        </div>
      ) : null}
    </div>
  );
}

export function FlowChainArrow({ label }: { label?: string }) {
  return (
    <div className="flow-chain-arrow" aria-hidden={label ? undefined : true}>
      <svg className="flow-chain-arrow-svg" height="24" viewBox="0 0 24 24" width="24">
        <path d="M2 12h18" />
        <path d="M14 6l6 6-6 6" />
      </svg>
      {label ? <span className="flow-chain-arrow-label">{label}</span> : null}
    </div>
  );
}

/**
 * 分叉/合流：一根横杆把 `count` 个分支连起来，每个分支各落一条竖线。
 *
 * `count` 必须等于 children 数量，横杆按同样的网格与间距排，所以永远与卡片中心对齐。
 */
export function FlowSplit({ count, children }: { count: number; children: ReactNode }) {
  return (
    <div className="flow-split" style={{ "--flow-cols": count } as CSSProperties}>
      <div className="flow-split-rails" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <span key={index} />
        ))}
      </div>
      <div className="flow-split-grid">{children}</div>
    </div>
  );
}

/** 画布分区（外库 / 内库 …）：左侧一条竖线 + 小标题。 */
export function FlowStage({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section className="flow-stage">
      <header className="flow-stage-head">
        <span className="flow-stage-label">{label}</span>
        {note ? <span className="flow-stage-note">{note}</span> : null}
      </header>
      <div className="flow-stage-body">{children}</div>
    </section>
  );
}

/** 一句话的强调块（作品页「已发布 ≠ 已实践」这类）。 */
export function FlowCallout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <aside className="flow-callout">
      <p className="flow-callout-title">{title}</p>
      <div className="flow-callout-body">{children}</div>
    </aside>
  );
}
