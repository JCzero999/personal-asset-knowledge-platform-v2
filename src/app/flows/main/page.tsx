import type { Metadata } from "next";
import Link from "next/link";

import { FlowShell } from "@/components/flow-shell";
import {
  FlowArrow,
  FlowCallout,
  FlowChain,
  FlowChainArrow,
  FlowNode,
  FlowSplit,
} from "@/components/flow-diagram";
import { Icon } from "@/components/icon";

export const metadata: Metadata = {
  title: "一条内容的一生 · 知产工作台",
  description: "从外部资料进入外库，到沉淀成内库资产的完整路径。",
};

export default function FlowMainPage() {
  return (
    <FlowShell
      current="main"
      eyebrow="内容流转 · 主流程"
      title="一条内容的一生"
      lead="你从外面收进来的一切，最后只有两个归宿：变成一件作品，或者变成一条可以反复调用的资产。下面这条路上只有五个岔路口，每一个都有自己的规矩。"
    >
      <ol className="flow-steps">
        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">01</span>
            <h2 className="flow-step-title">先落地：所有输入都先进外库</h2>
          </header>
          <p className="flow-step-note">
            不管是收藏的文章、自己的旧笔记，还是一次导入的一批文件，都不直接进内库。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowNode
                kicker="入口"
                note="收藏的文章、自己的旧笔记、一次性批量导入的文件，都从这里进来。"
                title="外部资料 / 批量导入"
                tone="source"
              />
            </div>
            <FlowArrow label="统一先落外库，不直接进内库" />
            <div className="flow-lane">
              <FlowNode
                kicker="外库"
                note="还没被验证的内容都住在这里。作品和资产共用这个入口，靠类型区分。"
                title="待整理的内容"
                tone="external"
              />
            </div>
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">02</span>
            <h2 className="flow-step-title">外库里先分成两条线</h2>
          </header>
          <p className="flow-step-note">
            你自己写的东西走作品线，被提炼出来的知识点走资产线。两条线最后都会汇到内库。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowChain
                nodes={3}
                from={1}
                tail={
                  <>
                    <FlowArrow dashed label="AI 自动提炼 · 只认草稿" />
                    <div className="flow-lane">
                      <FlowNode
                        kicker="资产"
                        note="AI 从草稿里提炼出来的知识点，或者外部资料直接沉淀下来的内容。它还没被验证过。"
                        title="外库资产（未实践）"
                        tone="pending"
                      />
                    </div>
                  </>
                }
              >
                <FlowNode kicker="作品" note="刚进来，内容还没成形。" title="草稿" tone="external" />
                <FlowChainArrow label="编辑完成" />
                <FlowNode note="写完了，但还没发出去。" title="已完成" tone="external" />
                <FlowChainArrow label="在平台发布" />
                <FlowNode note="已经发出去了，等真实反馈。" title="已发布" tone="external" />
              </FlowChain>
            </div>
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">03</span>
            <h2 className="flow-step-title">作品线的终点：点一下「已实践」</h2>
          </header>
          <p className="flow-step-note">
            发布不等于实践。你看过真实数据、确认这套东西在自己身上跑通了，再亲手点「已实践」——
            点下去的瞬间，平台就会把它沉淀成内库资产。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowNode kicker="作品" note="内容已经发出去，开始收到真实反馈。" title="已发布" tone="external" />
            </div>
            <FlowArrow label="看数据后，自己手动标记" />
            <div className="flow-lane">
              <FlowNode
                kicker="作品"
                note="只有你能做这个判断，平台不会替你点。"
                title="已实践"
                tone="source"
              />
            </div>
            <FlowArrow accent label="立刻自动沉淀，不经过中间状态" />
            <div className="flow-lane">
              <FlowNode
                kicker="内库"
                note="沉淀完马上做五维评估，直接给出 S / A / B / C。"
                title="内库资产"
                tone="internal"
              />
            </div>
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">04</span>
            <h2 className="flow-step-title">资产线的岔路口：AI 打一个分</h2>
          </header>
          <p className="flow-step-note">
            外库资产要先过 AI 综合分这一关，分数决定它去哪：直接被收，等人复核，还是留在外库。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowNode
                kicker="资产"
                note="还没经过任何筛选的候选内容。"
                title="外库资产（未实践）"
                tone="external"
              />
            </div>
            <FlowArrow label="AI 综合分（六个维度加权）" />

            <FlowSplit count={3}>
              <FlowNode
                badge="≥ 75"
                kicker="AI 推荐沉淀"
                note="不用你操作，直接进内库。"
                title="直接进内库"
                tone="internal"
              />
              <FlowNode
                badge="60–74"
                kicker="等你判断"
                note="你通过就进内库，拒绝就留在外库。"
                title="待人工复核"
                tone="pending"
              />
              <FlowNode
                badge="< 60"
                kicker="低价值"
                note="留在外库观察，随时可以清理。"
                title="不进内库"
                tone="muted"
              />
            </FlowSplit>
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">05</span>
            <h2 className="flow-step-title">进了内库，再分一次级</h2>
          </header>
          <p className="flow-step-note">
            内库不是终点。每条资产进来后马上按五个维度打分，落到 S / A / B / C 其中一级；
            之后用得多了会升，长期没人用会降。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowNode
                kicker="内库"
                note="已经进内库，接着做五维价值评估。"
                title="内库资产"
                tone="internal"
              />
            </div>
            <FlowArrow label="五维价值评估" />

            <FlowSplit count={4}>
              <FlowNode badge="S" note="核心资产：验证充分、反复在用、换个领域也好用。" title="压箱底" tone="level-s" />
              <FlowNode badge="A" note="重要资产：有真实验证，复用价值明确。" title="主力" tone="level-a" />
              <FlowNode badge="B" note="一般资产：进得来，但还没证明自己。" title="候补" tone="level-b" />
              <FlowNode badge="C" note="观察资产：价值偏低，可能被降级或归档。" title="待观察" tone="level-c" />
            </FlowSplit>
          </div>

          <FlowCallout title="一句话记住">
            <p>
              作品靠「你自己点已实践」进内库；资产靠「AI 高分」或「你人工通过」进内库。
              除此之外没有第三条路。
            </p>
          </FlowCallout>
        </li>
      </ol>

      <nav className="flow-next" aria-label="继续看">
        <Link className="flow-next-card" href="/flows/work">
          <span className="flow-next-kicker">往下看</span>
          <strong>作品怎么推进</strong>
          <span>四个状态分别是什么意思，谁在推它</span>
          <Icon name="arrow-right" size={15} />
        </Link>
        <Link className="flow-next-card" href="/flows/asset">
          <span className="flow-next-kicker">往下看</span>
          <strong>资产怎么升级</strong>
          <span>打分、复核、五维评估和升降级</span>
          <Icon name="arrow-right" size={15} />
        </Link>
      </nav>
    </FlowShell>
  );
}
