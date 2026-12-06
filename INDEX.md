# 文档索引

这里列出仓库里的文档。状态 `active` 表示现在还要用；`deprecated` 表示已过时，只留着回看，没有删除。

当前接手不要从归档文件开工。请看 `AGENTS.md`、`plan.md`、`HANDOFF_PROMPT.md` 和 `docs/20_FOLLOWUP_BLUEPRINT.md`。

文档现在的大致结构：

```text
根目录    README.md  AGENTS.md  goal.md  plan.md  HANDOFF_PROMPT.md  INDEX.md  solutions.md
docs/     现行规格、接口、手册、决策、蓝图
docs/archive/   过时草案、一次性调研、旧接手指南（不删除）
docs/modules/   各业务模块说明
docs/screenshots/  docs/mockups/  docs/reference/   截图和视觉参照，留在原处
```

| 路径 | 状态 | 为什么这样标 | 用来做什么 | 属于计划的哪一段 |
|------|------|----------------|------------|------------------|
| `AGENTS.md` | active | 给 AI 助手的当前执行约束。 | 助手开工前必读。 | 阶段 0 起，后续工作见蓝图 |
| `HANDOFF_PROMPT.md` | active | 给本地工具原样复制的开工提示。 | 让 Claude、T3 Code、OpenMouseBot 按蓝图接着做。 | 后续工作 |
| `INDEX.md` | active | 全部文档的目录。 | 找一份文档在哪、算不算过时。 | 全程 |
| `README.md` | active | 仓库入口，告诉人这是什么、先读哪。 | 第一次打开仓库时看。 | 全程 |
| `agents/README.md` | active | 文档代理的说明，不是业务功能。 | 了解 agents 目录做什么。 | 文档工具 |
| `docs/00_SCOPE.md` | active | 第一期范围记录，仍是历史锚点，不覆盖蓝图。 | 看早期范围怎么划的。 | 原产品第一期 |
| `docs/01_ARCHITECTURE.md` | active | 架构说明，含阶段 0–5 和需求主题的当前指针。 | 看系统分成哪几层。 | 阶段 3 与 ADR-054 |
| `docs/02_PHASES.md` | active | 原 Phase 0–6 的进度记录，增强轨道只在开头加指针。 | 看旧阶段做到哪。 | 原产品 Phase 0–6 |
| `docs/03_DECISIONS.md` | active | 架构决定的总账，只追加不删。 | 查某条决定为什么这样定。 | 全程，ADR-054 属于后续工作 |
| `docs/04_INTEGRATION.md` | active | 只记已经核实的集成事实；需求采集一节标明未实测。 | 查 Logto、RAGFlow、LightRAG 和采集变量名。 | 运行环境与 ADR-054 |
| `docs/05_CHANGELOG.md` | active | 有意义变更的流水账。 | 看某天改了什么。 | 全程 |
| `docs/06_API.md` | active | 当前 HTTP 接口说明。 | 查某个地址怎么调用。 | 当前接口，含需求主题 |
| `docs/07_PLAYBOOK.md` | active | 开发和排障时的操作手册。 | 照着步骤做或查以前的坑。 | 原产品开发流程 |
| `docs/08_RUN_LOG.md` | active | 真实登录和验收的操作记录。 | 看当时实际跑过什么。 | 原产品验收 |
| `docs/09_USER_GUIDE.md` | active | 给使用者的操作说明，不要求懂代码。 | 学怎么登录、建内容、审核需求题目。 | 日常使用与后续工作 |
| `docs/10_BACKLOG.md` | active | 旧待办记录，不覆盖当前蓝图。 | 查早期还剩什么。 | 原产品待办 |
| `docs/11_LEGACY_UI_AUDIT.md` | active | 历史规格/设计，部分条款已被后续 ADR 取代，为免打断链接暂不移动。 | 旧界面审计记录。 | 原产品 Phase 记录 |
| `docs/12_REQUIREMENTS_V3.md` | active | 历史规格/设计，部分条款已被后续 ADR 取代，为免打断链接暂不移动。 | v3 需求规格，部分已被首页等 ADR 取代。 | 原产品 Phase 记录 |
| `docs/13_DESIGN_V3.md` | active | v3 视觉设计，部分条款已被后来的 ADR 更新，正文仍留在原处。 | 查界面当初怎么定的。 | 原产品视觉 |
| `docs/16_GRAPH_DESIGN.md` | active | 当前图谱设计说明。 | 查图谱 2D/3D 怎么设计。 | 原产品图谱 |
| `docs/18_REQUIREMENTS_LLM_PREVIEW.md` | active | 历史规格/设计，部分条款已被后续 ADR 取代，为免打断链接暂不移动。 | 大模型预览需求稿。 | 原产品 Phase 记录 |
| `docs/19_DESIGN_LLM_PREVIEW.md` | active | 历史规格/设计，部分条款已被后续 ADR 取代，为免打断链接暂不移动。 | 大模型预览设计稿。 | 原产品 Phase 记录 |
| `docs/20_FOLLOWUP_BLUEPRINT.md` | active | 阶段 5 之后的唯一后续依据。本地工具不得加蓝图里没有的功能。 | 核对语音里说定的完整计划。 | 后续工作 |
| `docs/21_MONETIZATION_PLAYBOOK.md` | active | 卖法指引，只指导人怎么上架和复盘，不改系统功能。 | 上架文案、投放节奏、10 天复盘口径。 | 后续工作（ADR-061） |
| `docs/22_TODO.md` | active | 当前未完成事项的唯一清单；只记待办，不记历史。 | 接手时按 P0 → P1 → P2 做，先看「需要使用者参与」那张表。 | 后续工作 |
| `docs/23_WORK_SYSTEM_DIAGNOSIS.md` | active | 抗折旧工作系统的七要素诊断，只做现状对照与缺口，不开发。 | 看现状、缺口与最先补的三件事。 | 后续工作（诊断） |
| `docs/REGRESSION_CHECKLIST.md` | active | 已有功能的回归清单。 | 改完后核对旧功能没被弄坏。 | 阶段 0 起 |
| `docs/archive/01_PHASE1_DESIGN.md` | deprecated | 早期设计草案，已被后来的实现和 ADR 取代。 | 历史材料，只供回看。 | 阶段 0 之前的旧材料 |
| `docs/archive/14_REFERENCE_RESEARCH.md` | deprecated | 一次性开源调研，不是当前规格。 | 历史材料，只供回看。 | 阶段 0 之前的旧材料 |
| `docs/archive/15_GRAPH_UI_RESEARCH.md` | deprecated | 一次性图谱界面调研，不是当前规格。 | 历史材料，只供回看。 | 阶段 0 之前的旧材料 |
| `docs/archive/17_CBM_GALAXY_TECH.md` | deprecated | 一次性 3D 技术调研，不是当前规格。 | 历史材料，只供回看。 | 阶段 0 之前的旧材料 |
| `docs/archive/AI_CONTINUE_DEV_GUIDE.md` | deprecated | 早期接手指南已过时。当前交接是 AGENTS.md、plan.md、HANDOFF_PROMPT.md 和蓝图。 | 历史材料，只供回看。 | 阶段 0 之前的旧材料 |
| `docs/archive/PRODUCT_INPUT_功能盘点与验收标准_2026-11-11.md` | deprecated | 一次性产品输入。结论已折进后来的文档，不再当当前规格。 | 历史材料，只供回看。 | 阶段 0 之前的旧材料 |
| `docs/evaluation/model-calibration-v2.1.md` | active | 模型校准记录，仍是评分讨论的依据。 | 看打分样本和校准结论。 | 原产品资产评分 |
| `docs/mockups/graph-v2.html` | active | 早期视觉稿，留在原处供对照，不是当前实现规格。 | 图谱或界面的静态预览。 | 原产品图谱视觉 |
| `docs/mockups/graph-v3-galaxy.html` | active | 早期视觉稿，留在原处供对照，不是当前实现规格。 | 图谱或界面的静态预览。 | 原产品图谱视觉 |
| `docs/mockups/v3-preview.html` | active | 早期视觉稿，留在原处供对照，不是当前实现规格。 | 图谱或界面的静态预览。 | 原产品图谱视觉 |
| `docs/modules/admin.md` | active | 当前业务模块的能力说明。 | 说明这个模块做什么、不做什么。 | 阶段 3 模块边界；demand 属于后续工作 |
| `docs/modules/asset.md` | active | 当前业务模块的能力说明。 | 说明这个模块做什么、不做什么。 | 阶段 3 模块边界；demand 属于后续工作 |
| `docs/modules/content.md` | active | 当前业务模块的能力说明。 | 说明这个模块做什么、不做什么。 | 阶段 3 模块边界；demand 属于后续工作 |
| `docs/modules/demand.md` | active | 当前业务模块的能力说明。 | 说明这个模块做什么、不做什么。 | 阶段 3 模块边界；ADR-069 自动审核 |
| `docs/modules/media.md` | active | 自媒体运营模块说明。 | 看期、平台文案、发布、数据与线索的边界。 | ADR-068 / ADR-069 |
| `docs/modules/delivery.md` | active | 交付与经营模块说明。 | 看渠道登记、交付方式与本月收支的边界。 | ADR-066 |
| `docs/modules/graph.md` | active | 当前业务模块的能力说明。 | 说明这个模块做什么、不做什么。 | 阶段 3 模块边界；demand 属于后续工作 |
| `docs/modules/studio.md` | active | 生成知识包、闲鱼上架、收入与销售反馈的模块说明。 | 看生成物和销售能力的边界。 | ADR-055～ADR-058 |
| `docs/prompts/maintain-docs.md` | active | 文档维护规则，当前仍要遵守。 | 告诉助手何时改哪份文档。 | 全程 |
| `docs/reference/galaxy-reference.png` | active | 参照图，留在原处，不是当前规格正文。 | 做视觉对照。 | 原产品视觉 |
| `docs/screenshots/graph-glass-2d-1920.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-2d-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-2d-glass.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-2d-midnight.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-2d-mobile-drawer.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-2d-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-2d-pine.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-2d-sand.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-glass-3d-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-2d-1920.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-2d-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-2d-mobile-drawer.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-2d-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-3d-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-answer.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-doc-detail.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-docs.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-r3-path.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-v2-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-v2-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/graph-v3-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase4-admin-drawer-1440x900.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase4-admin-page-1440x900.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase4-home-1440x900.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase4-home-390x844.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase4-home-anonymous-1440x900.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase4-home-canvas-fallback.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase4-home-reduced-motion.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-admin-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-detail-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-drawer-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-editor-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-graph-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-graph-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-home-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-home-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-home-no-webgl.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-home-static-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-login-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-search-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-search-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-workspace-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5-workspace-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-admin-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-admin-pine-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-detail-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-detail-pine-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-drawer-galaxy-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-editor-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-graph-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-graph-galaxy-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-graph-pine-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-graph-pine-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-home-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-home-galaxy-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-home-static-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-login-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-login-pine-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-search-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-search-galaxy-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-search-pine-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-search-pine-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-theme-menu-home.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-theme-menu-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-theme-menu-rail.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-galaxy-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-midnight-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-midnight-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-pine-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-pine-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-sand-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5b-workspace-sand-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5c-home-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5c-home-galaxy-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase5c-home-static-galaxy-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6a-categories-admin.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6a-create-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6a-create-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6a-detail-category.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6a-edit-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6a-picker-custom-category.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6a-picker-custom-tag.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6b-home-no-results.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6b-home-preview-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6b-home-preview-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6b-search-results.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6b-search-syntax-error.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-2d-center-error.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-2d-desktop.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-2d-empty.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-2d-error.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-2d-list.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-2d-mobile.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-2d-status-unknown.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-decimate-prod.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-default-entry-prod.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-default-entry.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-default.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-downgrade-prod.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-low-tier.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-low.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-mobile-2d.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-overbudget.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-selection.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-worker-600-prod-switch.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-worker-600-prod.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/phase6d-3d-worker-600.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/r9-galaxy-cool-1440.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/r9-galaxy-cool-list-1440.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-glass-workspace-1440.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-menu-glass-1440.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-galaxy-panel.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-galaxy.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-midnight-panel.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-midnight.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-pine-panel.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-pine.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-sand-panel.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `docs/screenshots/theme-swatches-sand.png` | active | 验收或联调时留下的截图，不是规格正文。 | 看某次界面长什么样。 | 原产品各阶段验收 |
| `goal.md` | active | 产品愿景和成功标准，方向没变就不改写。 | 确认要达成什么、明确不做什么。 | 阶段 0 愿景 |
| `infra/logto/README.md` | active | 本机服务怎么部署的说明。 | 启动 Logto 或 RAGFlow 时看。 | 原产品运行环境 |
| `infra/ragflow/README.md` | active | 本机服务怎么部署的说明。 | 启动 Logto 或 RAGFlow 时看。 | 原产品运行环境 |
| `plan.md` | active | 阶段 0–5 的进度，以及后面「后续工作」一节。 | 看做到哪、下一步写在哪。 | 阶段 0–5 与后续工作 |
| `skills/ai-native-philosophy/SKILL.md` | active | 项目内开发约束，当前仍要遵守。 | 动手前先读的哲学 Skill。 | 全程 |
| `solutions.md` | active | 反复会遇到的坑和做法。 | 下次遇到同样的问题先看这里。 | 后续工作 |
| `src/core/README.md` | active | 代码旁边的说明，描述当前实现。 | 看这一层代码负责什么。 | 当前实现 |
| `src/modules/admin/README.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/admin/policy.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/asset/README.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/asset/policy.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/content/README.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/content/policy.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/demand/README.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/demand/policy.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；ADR-069 自动审核 |
| `src/modules/media/README.md` | active | 自媒体运营模块说明。 | 看代码分工与入口。 | ADR-068 / ADR-069 |
| `src/modules/media/policy.md` | active | 自媒体运营的适用和不适用。 | 看哪些事不做、怎么降级。 | ADR-068 / ADR-069 |
| `src/modules/delivery/README.md` | active | 交付与经营模块说明。 | 看代码分工与入口。 | ADR-066 |
| `src/modules/delivery/policy.md` | active | 交付与经营的适用和不适用。 | 看哪些事不做。 | ADR-066 |
| `src/modules/studio/README.md` | active | 生成与销售模块说明。 | 看生成物和销售能力的边界。 | ADR-055～ADR-058 |
| `src/modules/studio/policy.md` | active | 生成与销售的适用和不适用。 | 看哪些事不做。 | ADR-055～ADR-058 |
| `src/modules/graph/README.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/modules/graph/policy.md` | active | 模块自带的说明或边界，和代码放在一起。 | 看该模块的适用和不适用。 | 阶段 3；demand 属于后续工作 |
| `src/server/adapters/ragflow/README.md` | active | 代码旁边的说明，描述当前实现。 | 看这一层代码负责什么。 | 当前实现 |
| `src/server/services/README.md` | active | 代码旁边的说明，描述当前实现。 | 看这一层代码负责什么。 | 当前实现 |
