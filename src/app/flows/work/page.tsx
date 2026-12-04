import type { Metadata } from "next";

import { FlowShell } from "@/components/flow-shell";
import {
  FlowArrow,
  FlowCallout,
  FlowChain,
  FlowChainArrow,
  FlowNode,
} from "@/components/flow-diagram";

export const metadata: Metadata = {
  title: "作品怎么推进 · 知产工作台",
  description: "草稿、已完成、已发布、已实践：作品四个状态的含义与推进方式。",
};

const states = [
  {
    state: "草稿",
    means: "刚进来，内容还没成形，怎么改都行。",
    who: "你写、你改",
  },
  {
    state: "已完成",
    means: "自己觉得写完了，但还没发出去。",
    who: "你点「完成」",
  },
  {
    state: "已发布",
    means: "已经发出去了，开始收到真实反馈。",
    who: "你点「发布」",
  },
  {
    state: "已实践",
    means: "你看过数据，确认这套东西在自己身上跑通了。",
    who: "只有你能点",
  },
];

export default function FlowWorkPage() {
  return (
    <FlowShell
      current="work"
      eyebrow="内容流转 · 作品线"
      title="作品怎么推进"
      lead="作品只有四个状态，而且它们只存在于外库。每往前走一步，都得有人推：要么是你，要么是 AI。"
    >
      <ol className="flow-steps">
        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">01</span>
            <h2 className="flow-step-title">一条直线走到底</h2>
          </header>
          <p className="flow-step-note">
            草稿 → 已完成 → 已发布 → 已实践。前两步是你自己的事，第三步是发布动作，最后一步才是判断。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowChain
                nodes={3}
                tail={
                  <>
                    <FlowArrow label="看数据之后，自己手动点一下" />
                    <div className="flow-lane">
                      <FlowNode
                        kicker="终点"
                        note="这是你的判断，不是系统的判断。点下去，作品这条线就走完了。"
                        title="已实践"
                        tone="source"
                      />
                    </div>

                    <FlowArrow accent label="系统立刻自动沉淀" />

                    <div className="flow-lane">
                      <FlowNode
                        kicker="结果"
                        note="不会多出一个「已实践作品」的中间状态，直接变成资产，并马上做五维评估。"
                        title="内库资产"
                        tone="internal"
                      />
                    </div>
                  </>
                }
              >
                <FlowNode kicker="起点" note="内容还没成形。" title="草稿" tone="external" />
                <FlowChainArrow label="编辑完成" />
                <FlowNode note="写完了，还没发。" title="已完成" tone="external" />
                <FlowChainArrow label="在平台发布" />
                <FlowNode note="发出去了，等反馈。" title="已发布" tone="source" />
              </FlowChain>
            </div>
          </div>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">02</span>
            <h2 className="flow-step-title">四个状态，分别是什么意思</h2>
          </header>

          <div className="flow-defs">
            {states.map((item) => (
              <div className="flow-def" key={item.state}>
                <span className="flow-def-term">{item.state}</span>
                <span className="flow-def-means">{item.means}</span>
                <span className="flow-def-who">{item.who}</span>
              </div>
            ))}
          </div>

          <FlowCallout title="「已发布」和「已实践」是两件事">
            <p>
              <strong>已发布</strong>只代表内容发出去了；
              <strong>已实践</strong>代表你看过真实反馈（跳出率、评论、数据），确认这套东西真能用。
              平台不会自动把「已发布」改成「已实践」——那一步必须你自己点。
            </p>
          </FlowCallout>
        </li>

        <li className="flow-step">
          <header className="flow-step-head">
            <span className="flow-step-index">03</span>
            <h2 className="flow-step-title">一条支路：草稿可以交给 AI 提炼</h2>
          </header>
          <p className="flow-step-note">
            支路只从「草稿」出发。原因很实际：草稿阶段的内容最原始，提炼出来的才是原料，
            而不是你后来修饰过的结论。
          </p>

          <div className="flow-canvas">
            <div className="flow-lane">
              <FlowNode kicker="作品" note="只有这个状态能触发自动提炼。" title="草稿" tone="external" />
            </div>
            <FlowArrow dashed label="AI 自动提炼" />
            <div className="flow-lane">
              <FlowNode
                kicker="资产"
                note="提炼出来的东西只是候选，还要过 AI 打分那一关才算数。"
                title="外库资产（未实践）"
                tone="pending"
              />
            </div>
          </div>
        </li>
      </ol>
    </FlowShell>
  );
}
