# plan.md · 在现有项目基础上增强的迁移计划

> 状态变了才更新本文件。进度用 `- [ ]` / `- [x]` 标记，并附一句话状态。  
> **原则：先保证原有功能不回退，再优先打通自主运转与变现，架构乐高化服务于这两个目标。**

## 当前总状态

**阶段 0 已于 2026-12-04 确认并合入。阶段 1 已落地：未打分外库资产可自动 / 半自动走现有六维打分，高价值内库资产可只读导出为知识包。阶段 2 已落地：只读 agent-tools（search、get_asset、query_graph 等，见 ADR-050）。阶段 3 已落地：`src/core/` 与 content / asset / graph / admin 的服务模块（见 ADR-051）。阶段 4 已落地：评分失败三次后仍停住，但人机按钮旁和系统总览能看见；Agent 只通过 `get_lifecycle_status` 读这个状态（见 ADR-052）。页面、Worker、导入编排与适配器仍在原路径。阶段 5 已落地：删掉确定无引用且不改变行为的残留，文档与阶段 0–4 已合入状态对齐（见 ADR-053）。需要真实 RAGFlow、LightRAG、Logto 或真实浏览器点选图谱的回归项仍未勾，不是已知失败。计划到阶段 5 为止，没有阶段 6。**

## 阶段总览（已按 P0 重新排序）

| 阶段 | 名称 | 目标 | 状态 |
|------|------|------|------|
| 0 | 准备 | 落地哲学 Skill、goal、plan、AGENTS、ADR；建立功能回归清单 | 已完成（2026-12-04 用户确认，提交 `d17ca33`） |
| 1 | 高价值增强（P0） | 优先打通内容生命周期最小自动化 + monetize-export 最小变现出口 | 已落地（见下方勾选与 ADR-049） |
| 2 | Agent 可调用 | 落地 agent-tools（先只读），支撑自主运转与变现 | 已落地（见 ADR-050） |
| 3 | 底座与乐高化 | 抽出零业务 core，把现有能力逐步拆成自包含模块 | 已落地服务边界（见 ADR-051；页面与编排未搬） |
| 4 | 闭环打磨与双交互 | 自动化 Worker 完善 + 人/Agent 双入口体验 | 已落地（见 ADR-052；失败不自动重排） |
| 5 | 清理与验收 | 删除残留、文档收敛、按验收清单 + 功能回归逐条通过 | 已落地（见 ADR-053；真实服务与浏览器点选未勾） |

## 阶段 0：准备（预计 1–2 天）

- [x] 将完整 V7.1 哲学 Skill 放入 `skills/ai-native-philosophy/SKILL.md`（原样，未改写）
- [x] 在仓库根目录创建 / 更新 `goal.md`、`plan.md`、`AGENTS.md`
- [x] 新增 ADR「在现有项目基础上采用 AI-Native 增量增强」：`docs/03_DECISIONS.md` 的 ADR-048
- [x] 建立「原有已验证功能回归清单」：`docs/REGRESSION_CHECKLIST.md`
- [x] 确认现有质量门命令可跑（2026-12-04 实跑均退出码 0：typecheck、lint 0 error / 16 条既有 warning、vitest 80 文件 1,093 条中 1,088 通过 / 5 跳过、check:theme、check:contrast。明细见回归清单「阶段 0 记录」）
- [x] 用户最终确认后进入阶段 1（2026-12-04 确认阶段 0，并授权按本文件继续）

**完成标准**：新助手只读 `AGENTS.md` + `goal.md` + `plan.md` + `skills/ai-native-philosophy/SKILL.md` 即可理解「增强而非重写」约束与校准后的阶段顺序。阶段 0 已确认完成。

## 阶段 1：高价值增强（P0，最优先）

目标：尽快让系统「自己能转一点」并且「能产出可卖的东西」。已落地，见 ADR-049。

1. **内容生命周期最小自动化**
   - [x] 在现有 asset-value / 评分逻辑上，增加自动或半自动触发路径（复用 outbox 思想）——新增 `lifecycle_jobs`，认领 / 退避与 `sync_jobs` 相同，只调用 `scoreExternalAsset`；后台每轮一条，工作台「评分未打分」一轮最多 5 条
   - [x] 保持原有 practiced 沉淀行为不变，只减少人工步骤——不入队实践，不自动通过 `needs_review`
   - [x] 每步后执行功能回归清单相关项——单测可覆盖项见 `docs/REGRESSION_CHECKLIST.md` 阶段 1 记录；需真实 RAGFlow / LightRAG / Logto 的条目未勾

2. **monetize-export 最小变现出口**
   - [x] 一键导出高价值内库资产 / 图谱子图为可售知识包（Markdown + 元数据）——`GET /api/export/knowledge-pack`，默认等级不低于 A；库内关系子图始终包含，LightRAG 邻域仅在已配置或传入 `graphLabel` 时尝试
   - [x] 先不实现计费与自动上架——元数据 `billing: false`
   - [x] 验证导出不破坏原有数据——服务只读；单测比对导出前后对象行、内容引用、同步队列与价值历史

**阶段完成标准**：能演示「内容进入 → 自动/半自动沉淀 → 导出可卖包」，且原有核心功能回归通过。自动路径覆盖的是外库未打分资产的六维打分（≥75 仍按原规则进内库）。实践结算仍须人点「已实践」。

## 阶段 2：Agent 可调用

- [x] 落地 agent-tools，先暴露只读能力（search、get_asset、query_graph 等）——`GET` / `POST /api/agent-tools`，另有 list_assets、list_asset_content、list_graph_labels、list_graph_documents、get_knowledge_pack；不写库
- [x] 定义稳定契约与错误码——成功体 `{ tool, data }`，`data` 与原接口相同；新增 `UNKNOWN_TOOL`（400）、`NOT_AN_ASSET`（422），旧接口不抛这两个码
- [x] 确认与原有 API 行为一致或明确兼容——见 `docs/06_API.md` 第 15 节。`query_graph` 是邻域而不是图问答。知识包仍要 `object:export`

## 阶段 3：底座与乐高化

- [x] 抽出 `src/core/`（布局导航组装、路由归属、事件总线、模块注册、Skills 入口）。根布局文件仍在 `src/app/layout.tsx`，因为 App Router 要求 `<html>` 与 `<body>` 写在那里
- [x] content / asset / graph / admin 的服务实现已放进 `src/modules/<id>/logic`，跨模块只走 `src/shared/contracts`。页面、图谱 Worker、导入编排、适配器与仓储仍在原路径（见 ADR-051）
- [x] 架构测试证明 core 与其它模块不 import 对方 logic；质量门与 mock 烟测见回归清单「阶段 3」

## 阶段 4：闭环打磨与双交互

- [x] 完善自动化 Worker——评分失败三次后仍停在 `failed`，不自动重排、不改 75/60、不自动实践。当前用户能在原按钮旁看到「已停止」和最近原因；系统总览的最近失败包含评分
- [x] 人为主界面保持现有体验——工作台、检索、图谱、系统、导入的布局未改。空队列不额外加字
- [x] Agent 入口全部走 agent-tools——新增只读 `get_lifecycle_status`，没有新的 Agent HTTP。阶段 2 的八个工具契约与错误码未改
- [x] 所有 bridge 降级行为验证——`tests/server/bridge-degradation.test.ts` 覆盖未配置与主动失败。未接真实 RAGFlow / LightRAG / Logto，见回归清单「阶段 4」

## 阶段 5：清理与验收

- [x] 删除旧技术层残留——删掉 `agents/backups/` 里 2026-10-27 的五份过期快照（内容仍写「所处阶段：Phase 0」）。更正仍把适配器或服务说成「占位 / 只有三个动作」的注释和说明。兼容重新导出、模块 `index.ts`、`src/core/index.ts`、CrewAI 工具与验收脚本都留着，原因见 ADR-053
- [x] 文档只保留当前可信状态——`plan.md`、`AGENTS.md`、`docs/02_PHASES.md` 的增强轨道指针、`README.md` 与 `docs/01_ARCHITECTURE.md` 的当前计数 / 指针，与阶段 0–4 已合入状态对齐。已有 ADR 只追加指针。`00_SCOPE.md`、`docs/archive/01_PHASE1_DESIGN.md`、`docs/10_BACKLOG.md` 与 Phase 0–6 历史记录未改写
- [x] 按验收标准 + `docs/REGRESSION_CHECKLIST.md` 逐条核对——单测与质量门能证明的已勾。需要真实 RAGFlow、LightRAG、Logto 登录跳转或真实浏览器点选图谱的条目保持未勾，并写明未接真实服务，不是已知失败
- [x] 质量门最终全绿——typecheck、lint、Vitest（`--maxWorkers=2`）、`check:theme`、`check:contrast`、`npm run build` 的命令与结果见回归清单「阶段 5」。没有升级 Next.js

计划到此为止。没有阶段 6。

阶段 5 之后的后续工作不是阶段 6。完整约定见 [docs/20_FOLLOWUP_BLUEPRINT.md](docs/20_FOLLOWUP_BLUEPRINT.md)，可复制的开工提示见 [HANDOFF_PROMPT.md](HANDOFF_PROMPT.md)。上面阶段 0–5 的正文不改。

## 后续工作

> 只在这一节更新阶段 5 之后的进度。不要重写上面的阶段 0–5。本地工具先读 [HANDOFF_PROMPT.md](HANDOFF_PROMPT.md)，再按 [docs/20_FOLLOWUP_BLUEPRINT.md](docs/20_FOLLOWUP_BLUEPRINT.md) 做，不要自行加功能。

### 已完成

- [x] 写明完整后续蓝图：`docs/20_FOLLOWUP_BLUEPRINT.md`。语音里说定的目标、原则、渠道、流水线、闲鱼、收入看板、销售反馈、自循环和首页，都在这一份里。
- [x] 根目录 `HANDOFF_PROMPT.md` 可原样复制给 Claude、T3 Code、OpenMouseBot。
- [x] 需求主题的最小记录框架：只存题目和来源说明，不存评论者；待审核可以点通过或拒绝；每天 04:10 之后从抖音开放平台热点词和 X 官方近期搜索收一次。没配密钥就跳过，手工补录和审核仍可用。入口在「系统 → 需求主题」，不改首页左侧四项和右侧三张卡。见 ADR-054。

### 人怎么用

1. 用管理员账号登录。
2. 左侧点「系统」，再点「需求主题」（地址 `/admin/demand-topics`）。
3. 在「自己补一条」里写题目，点「放入待审核」。不要写评论者的名字或账号。
4. 待审核那一行点「通过」或「拒绝」。没点之前，不当成确定的需求，也不会进知识库，也不会打分。
5. 若要自动收集：在本机 `.env.local` 填写抖音开放平台的应用密钥，和/或 X 的访问令牌与搜索词。这不是个人登录密码。不填也可以，每天的任务会记下「跳过」。

### 关键决定

- 这一轮只接抖音官方热点词和 X 官方近期搜索。快手、小红书、B 站、混帝网没有合规入口，先不收。小暴通不做。
- 不新开权限。查看用现有的「查看运行时信息」，补录、审核、立即收集用现有的「修改系统设置」。
- 不改个人资产打分，不把题目写成资产。

### 还没做

按蓝图和 `HANDOFF_PROMPT.md` 的顺序，不要颠倒：

1. 结果驱动的处理流水线（需求信号进入，产出真正有用的新知识包，并打上生成内容标记）。
2. 闲鱼通过官方管家工具自动上架和发货。
3. 收支看板（这一期只记闲鱼每日收入）。
4. 增加销售反馈评分维度。

首页入口仍然先不加。能力落地之后再考虑。

### 本地工具怎么接

1. 复制 `HANDOFF_PROMPT.md` 全文作为第一条指令。
2. 打开 `docs/20_FOLLOWUP_BLUEPRINT.md`，只做里面写了的事。
3. 从上面「还没做」的第 1 步继续。不要重做阶段 0–5，不要改首页。
4. 进度只改本节约定；变更写入 `docs/05_CHANGELOG.md`；新决定写入 `docs/03_DECISIONS.md`；反复遇到的坑写入 `solutions.md`。

## 变更记录

- 2026-12-04：初始盘整完成。
- 2026-12-04（校准）：按用户核心诉求（自主运转 + 收支平衡优先 + 在现有项目上增强）调整阶段顺序与 goal，明确「不推倒重来」保护条款。
- 2026-12-04（阶段 0 落地）：用户已确认。写入哲学 Skill、`goal.md`、本文件、`AGENTS.md`、ADR-048、`docs/REGRESSION_CHECKLIST.md`。阶段 1 仍未开始。质量门实跑结果回填到回归清单「阶段 0 记录」，不改 `src/`。
- 2026-12-04（阶段 1）：用户确认阶段 0 后落地生命周期评分队列与只读知识包。未开始阶段 2。
- 2026-12-04（阶段 2）：只读 agent-tools 落地。未开始阶段 3。
- 2026-12-04（阶段 3）：抽出 `src/core/`，四个业务的服务实现进入 `src/modules`。未开始阶段 4。未升级 Next.js。
- 2026-12-04（阶段 4）：评分失败可见，Agent 用 `get_lifecycle_status` 只读。未自动重排失败任务，未开始阶段 5，未升级 Next.js。
- 2026-12-04（阶段 5）：清理无引用残留，文档与阶段 0–4 对齐。未改评分、实践结算、知识包与 agent-tools 契约，未删阶段 3 兼容导出，未升级 Next.js。没有阶段 6。真实服务验收项仍未勾。
- 2026-12-04（后续工作，不是阶段 6）：写入蓝图、交接提示和需求主题最小记录框架。详见上面「后续工作」。未改阶段 0–5 正文。
