# 23 · 抗折旧工作系统：七要素现状对照与缺口

> 诊断日期：2026-12-07。范围：只做现状对照，不开发、不排期、不改蓝图与 P0。
> 依据：`D:/projects/AI-Native/抗折旧工作系统方法论.md` 的七要素闭环；仓库 `AGENTS.md`、`goal.md`、`plan.md`、`docs/20_FOLLOWUP_BLUEPRINT.md`、`docs/22_TODO.md`、`docs/modules/*.md`、`skills/ai-native-philosophy/SKILL.md`。
> 本文讨论的是「人 + AI 怎么工作」，不是某个内容平台的功能清单。小红书、公众号、闲鱼、资产库只是当前实例；七要素适用于内容包、代码、方案、销售动作等任何交付物。

## 一、一句话结论

仓库已经有一套能跑的内容生产与交付系统，但还不是一套把判断外化成标准的工作系统：**代码质量有门，判断质量无门；知识很多，标准很少；边界散落，反馈靠事件。**

## 二、七要素逐项

| # | 要素 | 现状（证据路径） | 缺口 | 优先级 |
|---|------|------------------|------|--------|
| 1 | **价值与目标定义** | `goal.md` 有一句话目标、P0/P1 成功标准与「明确不做」；`docs/20_FOLLOWUP_BLUEPRINT.md` §1–2 把「收支平衡」定为最重要目标、把「内容真实有用」定为原则；`plan.md` 每个阶段有完成标准；`docs/21_MONETIZATION_PLAYBOOK.md` 第 5 步有 10 天停止规则。master bot 侧用 Items 管每件交付物。 | 缺**任务级三问模板**：为什么值得做、什么算成功、什么结果不可接受。worker 的 spec 与验收仍靠协调者临场组织。目标以收入为主，缺系统健康指标（返工率、一次验收率、人工介入时长）。 | **P0** |
| 2 | **问题定义与分解方式** | `plan.md` 阶段总览、`docs/20_FOLLOWUP_BLUEPRINT.md`「做到哪一步」给出功能顺序；`docs/03_DECISIONS.md` 的 ADR-048～ADR-072 记录单个决定的取舍；`AGENTS.md` 要求动手前先分【轻量】/【标准/复杂】；Orca dispatch 带 task id、dispatch id 与 spec。 | 拆解单位是「功能 / 页面 / 模块」，不是「问题 → 约束 → 红线 → 验收」。同一个问题（选题值不值得做、内容够不够好、价格怎么定）没有稳定陈述，换人或换模型就要重新解释。 | P1 |
| 3 | **知识与上下文管理系统** | `AGENTS.md`、`skills/ai-native-philosophy/SKILL.md`、`goal.md`、`plan.md`、`docs/03_DECISIONS.md`、`src/modules/*/policy.md` 与 `manifest.ts`、`solutions.md`、`docs/22_TODO.md` 构成仓库侧上下文；master bot 另有 `MEMORY.md` + `memory/*.md`。生成内容与个人实践知识隔离（ADR-055），不污染内库。 | 知识按「项目 / 阶段」组织，不按「判断类型」组织；同一判断散在 ADR、playbook、页面文案与 master 记忆里。没有「这条知识 / 标准被用过几次、是否仍有效」的记录；ADR 只追加，标准类文档没有失效复核机制。仓库记忆与 master 记忆没有声明权威顺序。 | P1 |
| 4 | **人机协作边界与责任划分** | `docs/20_FOLLOWUP_BLUEPRINT.md`「给本地工具的硬规矩」1–9；`src/modules/media/policy.md` 规定手动 / 自动、失败记 `failed`；`src/modules/demand/policy.md` 默认人工审核，ADR-069 才允许规则自动通过；ADR-070 把公众号「发表」最后一击留给人。master bot 侧：仓库实现交 worker，产品方向 / 定价 / 话术提建议、主人拍板，技术与风险自控，卡点集中在三个时段。 | 边界按功能散写，缺一张「决策类型 → 建议者 / 拍板者 / 执行者 / 复核者」总表。没有「主人不在时默认怎么办」的规则：哪些可以等、哪些必须停、哪些可按最低风险先做。 | P1 |
| 5 | **验证与质量标准** | 代码侧有 typecheck、lint、Vitest、build、`check:theme`、`check:contrast`（`plan.md` 阶段 0 / 阶段 5 记录）；`docs/REGRESSION_CHECKLIST.md` 管功能回归；`tests/architecture` 管模块边界。内容侧有六维 / 五维评分；`docs/evaluation/model-calibration-v2.1.md` 明确写出「85% 一致率未达成，缺人工标注集」。运营侧有 10 天四指标与销售反馈 0–5 分（ADR-058）。 | 「好内容」仍主要靠模型分数与感觉，缺人工标注集与抽样复核。验收证据没有统一格式；worker_done 的三句话不含证据 schema。质量门只管代码，不管「判断有没有写清楚」。 | **P0** |
| 6 | **输出与交付标准** | ADR 有固定结构；`docs/05_CHANGELOG.md` 与 `solutions.md` 有极简模板；worker_done 固定三句话；模块目录结构固定在 `skills/ai-native-philosophy/SKILL.md` 第八节；知识包是 Markdown + 元数据（ADR-049）；交付卡券是六段结构（ADR-063）；HTTP 契约在 `docs/06_API.md`。 | 模板都是局部的，没有「任何交付物都必须带什么」的通用契约：目标、证据、未做、风险、下一步。诊断、方案、内容包、代码改动四类交付物格式不统一，复核者每次都要重新推断。 | P1 |
| 7 | **反馈与系统进化机制** | `plan.md` 的「后续工作」、`docs/05_CHANGELOG.md`、ADR、`solutions.md` 记录变化；`docs/21_MONETIZATION_PLAYBOOK.md` 有 10 天变现复盘；`skills/ai-native-philosophy/SKILL.md` 有升维检查点与 SAVSP 审查者；`scripts/ops-loop.mts` 每天跑一轮；master bot 用长期记忆记口径与偏好。 | 反馈由「事件触发」而不是「周期触发」，没有每月系统复盘。没有度量系统本身：返工次数、一次验收通过率、人工介入次数、标准被引用次数。复盘结论没有固定回写到标准库的入口。 | P1 |

## 三、最先补齐的 2–3 个缺口

判断外化成标准，先要有三样东西：**标准本身、把标准带进每个任务的契约、让标准定期失效或更新的复盘。**

### 缺口 A（P0）· 判断标准卡

- **补什么**：新增 `docs/standards/`，先写 3–5 张卡，只覆盖当前反复出现的判断：
  1. 一个需求 / 选题值不值得做成内容或交付物；
  2. 一份生成内容能不能交付（事实、具体、可执行、不夸大）；
  3. 一个 item 算不算完成（证据、回归、未做声明）；
  4. 一个主题 10 天后加码、改角度还是停（把 `docs/21_MONETIZATION_PLAYBOOK.md` 的口径写成可检查条件）。
  每张卡固定六栏：判断问题 / 输入 / 规则或阈值 / 反例 / 谁拍板 / 多久复核。
- **验收标准**：3 张卡落地；接下来 5 个真实 item 至少各引用 1 次；worker 只读卡能做出与主人同向的判断；主人完整 review 一次并签字。
- **依赖谁**：主人（口径与拍板）、我 / master（起草与主持）、worker（整理成文档并试跑）。
- **工作量**：1–2 天，另加主人 1 小时 review。

### 缺口 B（P0）· 任务级契约与证据验收

- **补什么**：item / worker spec 模板 + worker_done 证据格式。每个任务写清：目标、约束、成功标准、不可接受结果、证据路径、责任人。证据只认四类：命令与输出、文件路径、截图、人工确认记录。
- **验收标准**：模板写进 `AGENTS.md` 或 `docs/standards/`；接下来 5 个 dispatch 使用；我 / master 只按证据验收，不再追问过程；worker_done 能机械判断 succeeded / failed。
- **依赖谁**：我 / master（定模板）、worker（试跑）。主人不需要参与。
- **工作量**：0.5–1 天。

### 缺口 C（P1）· 月度系统复盘

- **补什么**：每月一次 30 分钟，问四件事：这个月哪次用 AI 最省事、哪次结果不好、哪条标准写错了、哪条知识真被反复用到。产出 `docs/reviews/YYYY-MM.md`；至少更新一条标准或删除一条过时知识；在 `plan.md` 的「后续工作」记一笔。
- **验收标准**：完成一次真实复盘；有 1 条标准被更新；下一次任务能指出用了哪条。
- **依赖谁**：主人 30 分钟、我 / master 主持、worker 整理。
- **工作量**：首次 1 小时，之后每月 30 分钟。

## 四、明确不包含什么

- 不做功能开发；不改 `src/`、`tests/`、`drizzle/`、`scripts/`；不动 P0-1～P0-5 与 ego lite 的 p6。
- 不重做评分，不调 75 / 60 分档，不在本轮建人工标注集（只在要素 5 标为缺口）。
- 不定价、不排期、不承诺收入；不把这份诊断当成变现方案。
- 不覆盖 `goal.md`、`plan.md`、`docs/20_FOLLOWUP_BLUEPRINT.md`、`docs/22_TODO.md` 的既有结论。
- 不引入多 Agent 框架，不替换 Orca。
- 不把七要素翻译成平台功能清单；平台只是当前实例。

## 五、与 SSA 理论的关系

SSA（Self-Sovereign Agent）理论讨论的是自主智能体能否存续、如何漂移、是否可关停、责任链是否可追溯，核心是 **agent 侧护栏**，不是这套工作系统的目标。这里的目标是把人的判断外化成标准，让模型变强时系统自动放大，而不是每次重新适应；SSA 只提供约束——自动发布、自动审核、长期记忆、跨会话执行必须有留痕、可撤回、可停机、可审计。把系统做成「更自主的 agent」不是进步；把「什么算好、谁拍板、何时停」写清楚才是。

## 六、证据索引

- 目标与标准：`goal.md`、`plan.md`、`docs/20_FOLLOWUP_BLUEPRINT.md`、`docs/21_MONETIZATION_PLAYBOOK.md`
- 决策与边界：`docs/03_DECISIONS.md`（ADR-048～ADR-072）、`src/modules/*/policy.md`、`AGENTS.md`
- 质量与验收：`docs/REGRESSION_CHECKLIST.md`、`docs/evaluation/model-calibration-v2.1.md`、`tests/architecture`
- 上下文与反馈：`solutions.md`、`docs/05_CHANGELOG.md`、`docs/22_TODO.md`、`skills/ai-native-philosophy/SKILL.md`

> 验证方式：本文是诊断，不是实现；每条现状都能指到上面的路径。未改代码，不需要跑测试。
