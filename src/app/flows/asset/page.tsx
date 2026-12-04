import type { Metadata } from "next";
import Link from "next/link";

import { FlowShell } from "@/components/flow-shell";
import { FlowArrow, FlowCallout, FlowNode, FlowSplit } from "@/components/flow-diagram";
import { Icon } from "@/components/icon";

export const metadata: Metadata = {
  title: "资产怎么升级 · 知产工作台",
  description: "外库资产如何进入内库，以及内库资产的五维评估与 S / A / B / C 分级。",
};

const dimensions = [
  {
    name: "实践验证强度",
    question: "被真实结果验证过多少",
    low: "只是觉得有用",
    high: "多次跑出可复现的方法",
  },
  {
    name: "复用频率",
    question: "你多久用一次",
    low: "一次性，用完就丢",
    high: "经常调用，还能生出新资产",
  },
  {
    name: "可迁移性",
    question: "换个领域还能不能用",
    low: "只解决眼前这一件事",
    high: "能抽成通用原则",
  },
  {
    name: "独特性",
    question: "是不是只有你写得出",
    low: "公开的常识",
    high: "高度个人化，别人替代不了",
  },
  {
    name: "时效性",
    question: "会不会很快过时",
    low: "下个月就失效",
    high: "底层原理，长期有效",
  },
];

export default function FlowAssetPage() {
  return (
    <FlowShell
      current="asset"
      eyebrow="内容流转 · 资产线"
      title="资产怎么升级"
      lead="资产的一生只回答两个问题：够不够格进内库，进了内库之后值多少。第一关看分数，第二关看五个维度。"
    >
      <ol className="flow-steps">
        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">01</span>
            <h2 className="flow-step-title">第一关：够不够格进内库</h2>
          </header>
          <p className="flow-step-note">
            外库资产先让 AI 打一个综合分。分数一出来，去向就定了，不需要你猜。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowNode
                kicker="起点"
                note="AI 从草稿里提炼的，或者外部资料直接沉淀的，都从这里开始。"
                title="外库资产（未实践）"
                tone="external"
              />
            </div>
            <FlowArrow label="AI 综合分（六个维度加权）" />

            <FlowSplit count={3}>
              <FlowNode
                badge="≥ 75"
                kicker="自动通过"
                note="直接进内库，标上「AI 推荐沉淀」，你不用做任何事。"
                title="进内库"
                tone="internal"
              />
              <FlowNode
                badge="60–74"
                kicker="等你点头"
                note="进入待人工复核池：你通过就进内库，拒绝就留外库。"
                title="待人工复核"
                tone="pending"
              />
              <FlowNode
                badge="< 60"
                kicker="留校察看"
                note="标记为低价值，留在外库观察或清理。"
                title="不进内库"
                tone="muted"
              />
            </FlowSplit>
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">02</span>
            <h2 className="flow-step-title">第二关：进了内库，值多少</h2>
          </header>
          <p className="flow-step-note">
            进内库的瞬间就做五维评估，直接落到 S / A / B / C 其中一级。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowNode
                kicker="内库"
                note="刚进内库、还没分级的资产。"
                title="内库资产"
                tone="internal"
              />
            </div>
            <FlowArrow label="五维价值评估（1–5 分）" />

            <FlowSplit count={4}>
              <FlowNode
                badge="S"
                kicker="核心资产"
                note="高验证 + 高复用 + 高可迁移。你做判断时最先想到的那几条。"
                title="压箱底"
                tone="level-s"
              />
              <FlowNode
                badge="A"
                kicker="重要资产"
                note="有明确验证，复用价值清楚，但还没到通用原则。"
                title="主力"
                tone="level-a"
              />
              <FlowNode
                badge="B"
                kicker="一般资产"
                note="进得来，但价值中等，需要更多使用来证明自己。"
                title="候补"
                tone="level-b"
              />
              <FlowNode
                badge="C"
                kicker="观察资产"
                note="价值偏低，持续观察；长期没人用就会被降级或归档。"
                title="待观察"
                tone="level-c"
              />
            </FlowSplit>
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">03</span>
            <h2 className="flow-step-title">五个维度，看的是这几件事</h2>
          </header>
          <p className="flow-step-note">每项 1–5 分。左边是最低分的样子，右边是满分的样子。</p>

          <div className="flow-dims">
            {dimensions.map((dimension) => (
              <div className="flow-dim" key={dimension.name}>
                <div className="flow-dim-head">
                  <span className="flow-dim-name">{dimension.name}</span>
                  <span className="flow-dim-question">{dimension.question}</span>
                </div>
                <div className="flow-dim-scale">
                  <span className="flow-dim-end">1 分 · {dimension.low}</span>
                  <span className="flow-dim-end is-high">5 分 · {dimension.high}</span>
                </div>
              </div>
            ))}
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">04</span>
            <h2 className="flow-step-title">等级不是刻在石头上的</h2>
          </header>

          <div className="flow-defs">
            <div className="flow-def">
              <span className="flow-def-term">用得多了</span>
              <span className="flow-def-means">调用次数上来，复用频率会重算，有可能升级。</span>
              <span className="flow-def-who">自动</span>
            </div>
            <div className="flow-def">
              <span className="flow-def-term">长期不用</span>
              <span className="flow-def-means">触发降级提醒；C 级长期不动，会被归档或清理。</span>
              <span className="flow-def-who">自动 + 提醒</span>
            </div>
            <div className="flow-def">
              <span className="flow-def-term">有新的实践数据</span>
              <span className="flow-def-means">实践验证强度重新打分，等级跟着重算。</span>
              <span className="flow-def-who">自动</span>
            </div>
            <div className="flow-def">
              <span className="flow-def-term">你不想它动</span>
              <span className="flow-def-means">在资产详情里锁定等级，自动升降级就会跳过它。</span>
              <span className="flow-def-who">你点锁定</span>
            </div>
          </div>

          <FlowCallout title="为什么要有 C 级">
            <p>
              进了内库不代表一劳永逸。C 级是留给你自己的提醒：这条东西现在还有用，但已经开始贬值了，
              该整理就整理，该归档就归档。
            </p>
          </FlowCallout>
        </li>
      </ol>

      <nav className="flow-next" aria-label="继续看">
        <Link className="flow-next-card" href="/flows/main">
          <span className="flow-next-kicker">回头看</span>
          <strong>一条内容的一生</strong>
          <span>作品线和资产线是怎么汇到一起的</span>
          <Icon name="arrow-right" size={15} />
        </Link>
        <Link className="flow-next-card" href="/flows/work">
          <span className="flow-next-kicker">接着看</span>
          <strong>作品怎么推进</strong>
          <span>四个状态分别是什么意思</span>
          <Icon name="arrow-right" size={15} />
        </Link>
      </nav>
    </FlowShell>
  );
}
