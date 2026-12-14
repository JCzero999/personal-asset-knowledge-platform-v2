# 架构决策记录（ADR）

> 本文件记录所有影响方向的关键决策。  
> 已采纳的决策原则上不删除，只追加或更新状态。  
> 变更已有决策时，必须新增 ADR 并说明原因，同时同步 00_SCOPE.md 与 01_ARCHITECTURE.md。

---

## ADR-001：LightRAG 与 RAGFlow 的向量存储策略

- **状态**：已采纳
- **日期**：2026-10-26
- **决策**：第一期共用 Embedding 模型，**不共用**向量库
- **原因**：
  - 降低两套系统的耦合，便于独立调试、升级和替换
  - Embedding 共用实现简单、成本低
  - 向量存储结构差异较大，强行共用容易引入一致性问题
- **后果**：
  - 存在两套向量数据，存储有一定冗余
  - 检索与图谱链路需分别维护
- **影响范围**：01_ARCHITECTURE、04_INTEGRATION、Phase 3

---

## ADR-002：第一期功能范围

- **状态**：已采纳
- **日期**：2026-10-26
- **决策**：第一期只保留并实现以下核心能力：
  - 资产（内库/外库、分类、标签、优先级等元数据）
  - 四阶段工作流（draft → finished → published → practiced）
- **明确不做**：
  - 旧知识图谱实现
  - 加密分享（AES ZIP）
  - 平台试运行评估
  - 多用户数据隔离
  - 复杂命令面板与高级批量能力
- **原因**：聚焦核心价值，控制第一期复杂度，快速跑通主路径
- **影响范围**：00_SCOPE、02_PHASES、Phase 4

---

## ADR-003：认证方案

- **状态**：已采纳
- **日期**：2026-10-26
- **决策**：
  - 使用 Logto **Docker 自托管**
  - 第一期仅实现登录 / 注册
  - 不做多用户数据隔离与复杂权限（RBAC）
- **原因**：满足基本身份需求，避免过早引入权限体系复杂度
- **状态变更（2026-11-12，ADR-019）**：第 3 条拆开处理——「不做多用户数据隔离」**继续有效**；「不做复杂权限（RBAC）」**废止**，角色与权限模型见 ADR-019。
- **后果**：所有数据按单用户处理；后续如需多用户需新增 ADR
- **影响范围**：01_ARCHITECTURE、Phase 1

---

## ADR-004：文档维护方式

- **状态**：已采纳
- **日期**：2026-10-26
- **决策**：
  - 使用固定 docs 结构（00_SCOPE ~ 05_CHANGELOG）
  - AI 必须按照 `docs/prompts/maintain-docs.md` 动态更新文档
  - 方向由 00_SCOPE.md 与本文件锚定，重大变更必须新增 ADR
- **原因**：保证重构过程中方向不跑偏，进度可追溯，文档与实现保持同步
- **影响范围**：全项目协作方式

---

## ADR-005：统一内容存储策略（核心）

- **状态**：已采纳
- **日期**：2026-10-26
- **决策**：
  - 以 **RAGFlow 作为统一内容存储与检索底座**
  - 资产与四阶段工作流作为**业务层**，建立在 RAGFlow 之上
  - **不再**以本地 Markdown 文件作为内容唯一真相源
- **原因**：
  1. 避免「本地文件 + RAGFlow」双存储导致的一致性问题
  2. 解析、分块、向量化、检索由 RAGFlow 统一负责
  3. 为知识图谱（LightRAG）和后续问答能力提供统一内容入口
- **后果**：
  - 资产 / 作品的内容主体存储在 RAGFlow
  - 业务侧只维护元数据、状态、以及与 RAGFlow 文档的映射（content_ref）
  - 本地文件系统降级为可选导入来源或临时区
  - 需要在 Phase 2 明确业务对象与 RAGFlow Document 的映射设计
- **影响范围**：
  - 00_SCOPE.md（已同步）
  - 01_ARCHITECTURE.md（已同步）
  - 02_PHASES.md（已同步）
  - 04_INTEGRATION.md
  - Phase 2 与 Phase 4 的实现方式

---

## ADR-006：代码库形态为从零新建（greenfield）

- **状态**：已采纳
- **日期**：2026-11-01
- **决策**：
  - 本仓库**当前全部交付物**为 `docs/`、`agents/`（进度 Agent）、接手指南与 agents 依赖；**不包含**既有 Next.js 业务应用或旧 vault 实现代码
  - 业务应用（Next.js 等）须在后续阶段**新建**，不得假设存在可改造的 `src/` / 旧页面
  - 产品规则（资产、四阶段工作流等）以 docs / ADR 为准实现，而非从旧仓库迁移代码
- **原因**：用户确认上传内容即为项目全部；避免执行 Agent 空等或误改不存在的路径
- **后果**：
  - Phase 1 必须包含：初始化 Next.js 工程 + Logto 集成
  - Phase 4 为新写业务，不是「重构旧模块」
- **影响范围**：00_SCOPE、02_PHASES、AI_CONTINUE_DEV_GUIDE、Phase 1~4

---

## ADR-007：内容映射契约与 Dataset 粒度

- **状态**：已采纳
- **日期**：2026-11-11
- **决策**：
  - RAGFlow 侧只使用 **单一 Dataset**
  - 内容映射放在**独立的 `content_refs` 表**，**不用** JSON 字段内嵌
- **关键结论**：
  - 业务 id（ULID）是**唯一身份**；`document_id` 只是**可变指针**
  - RAGFlow 正文更新是「删除 + 重传」，`document_id` 会变，因此不能把它当身份使用
  - 自建 `content_key` 写入 RAGFlow 的 `meta_fields`，作为**幂等键**认回文档
  - `meta_fields` 只镜像**过滤要用**的字段：`content_key`、`owner_type`、`owner_id`、`library`、`archived`、`format`、`source`
  - 镜像方向**单向**：业务库 → RAGFlow，**永不反向**
  - **不镜像 `status`**（状态只留在业务层，见 ADR-008）
  - 失败处理**不靠分布式事务回滚**，以 `content_refs` 作 **outbox** + 定时**对账**
- **原因**：
  - 分两个 Dataset 会让「迁移到内库」退化为「搬文档 + 换 `document_id`」，违反 `01_ARCHITECTURE.md` 的「状态变化只改业务元数据，内容位置稳定」
  - 单一 Dataset + 业务层过滤字段，才能让库别与状态的变更不触碰内容位置
- **后果**：
  - 所有跨库 / 归档的筛选必须依赖 `meta_fields` 的镜像字段与业务库，而非分库
  - 需要实现 outbox 写入 + 对账任务；短暂不一致可被对账修正
  - `content_refs` 需记录当前 `document_id`、`content_key` 与同步状态
- **影响范围**：01_ARCHITECTURE、04_INTEGRATION、Phase 2、Phase 4
- **变更**：如要推翻本决策，必须新增 ADR，并同步 `00_SCOPE.md` 与 `01_ARCHITECTURE.md`

---

## ADR-008：内库 / 外库的定义与字段拆分

- **状态**：已采纳
- **日期**：2026-11-11
- **决策**：
  - **外库 = 输入与待验证区**；**内库 = 已验证与可复用区**
  - 判定标准是「我现在敢不敢直接拿它去用或教别人」，**不是内容来源**
  - 拆成三个**正交**字段：
    - `library`：`internal` / `external`（**单值互斥**）
    - `source`：人写 / AI 提炼
    - `origin`：自己 / 导入
  - 资产**不设 `status`**，生命周期就是 `library` + `archived`，用数据库 **CHECK 约束**钉死
  - 外库作品**不得直接** `practiced`
  - 同一内容**不能同时属于两库**；需要两处使用就走「转资产」，并产生**两个对象**
- **原因**：
  - 旧项目里 `library=inner` 与 `status=draft` 并存的矛盾组合，说明一个字段塞了两件事
  - 来源（谁写的、从哪来）与验证程度是不同维度，混在一个字段里必然出现非法状态
- **后果**：
  - 前端与 API 需要分别暴露 `library` / `source` / `origin`，不能再用单一「类型」字段
  - 「转资产」是一次显式复制，两个对象此后各自演化
  - 数据库层必须校验 `library` 取值与 `archived` 组合，非法组合在写入时即失败
- **影响范围**：00_SCOPE、01_ARCHITECTURE、Phase 4、`content_refs` 映射字段
- **变更**：如要推翻本决策，必须新增 ADR，并同步 `00_SCOPE.md` 与 `01_ARCHITECTURE.md`

---

## ADR-009：业务元数据存储选型与分层结构

- **状态**：已采纳
- **日期**：2026-11-11
- **决策**：
  - 业务元数据使用 **SQLite + better-sqlite3 + Drizzle ORM**，**Phase 1 就落地**
  - **不用** Postgres，**不用** JSON 文件
  - 目录分层：
    - `domain`：纯类型与规则
    - `server.ports`：接口定义
    - `server.adapters.ragflow`：**唯一**外部入口
    - `server.repositories`
    - `server.db`
    - `server.services`
    - `server.http`
  - route handler **不超过 15 行**
- **原因**：
  - 单用户、单实例场景下 SQLite 足够，且无需额外服务进程
  - 分层把 RAGFlow 收敛到唯一适配器，业务逻辑不直接依赖外部服务
  - route handler 保持极薄，便于测试与替换
- **后果**：
  - Phase 1 的完成标准包含「最小持久化 CRUD」（见 `02_PHASES.md`）
  - 所有出入 RAGFlow 的调用只能经过 `server.adapters.ragflow`
  - 换库有明确触发条件，不因个人偏好提前迁移
- **换库触发条件**（三者任一成立才换 Postgres）：
  1. 出现多用户隔离
  2. 多实例部署
  3. 需要把向量放进业务库
- **影响范围**：01_ARCHITECTURE、02_PHASES、Phase 1、Phase 2、Phase 4
- **变更**：如要推翻本决策，必须新增 ADR，并同步 `00_SCOPE.md` 与 `01_ARCHITECTURE.md`

---

## ADR-010：LightRAG 部署与模型接入方式

- **状态**：已采纳
- **日期**：2026-11-11
- **状态变更（2026-11-13，ADR-025）**：LLM 从「固定 Ollama `deepseek-r1:7b`」改为**可配置的 OpenAI 兼容供应商**（未配置时默认值不变，仍指向本机 Ollama）；Embedding（bge-large-zh-v1.5 @ 9381）与文件存储两条**不变**。
- **决策**：
  - LightRAG 以 **本机 Python 进程**自托管（`lightrag-hku[api]` 1.5.7，官方 `lightrag-server`），不额外起 Docker 栈；环境与数据隔离在 `infra/lightrag/`，不进入仓库。
  - **LLM**：Ollama 本地 `deepseek-r1:7b`（实体 / 关系抽取与摘要），不需要外部 API key。
  - **Embedding**：与 RAGFlow 共用同一份 `BAAI/bge-large-zh-v1.5` 模型文件（从 RAGFlow 镜像缓存取得），通过一个本地 OpenAI 兼容 embedding 服务（`infra/lightrag/embedding_server.py`，默认 `127.0.0.1:9381`）暴露给 LightRAG，满足 ADR-001「共用 Embedding、不共用向量库」。
  - **存储**：LightRAG 默认文件存储（NetworkX 图 + NanoVectorDB 向量 + JSON KV），落在 `infra/lightrag/data/`，与业务 SQLite 完全分离。
- **原因**：
  - `lightrag-server` 不支持本地 sentence-transformers 绑定，只认 OpenAI 兼容接口；加一层极薄的 embedding 服务比魔改 LightRAG 更可控，且模型文件真正共用一份。
  - 本机无 GPU，Ollama 7B 是唯一无需外网的可用 LLM；14B 留作质量不够时的备选。
  - 文件存储在单用户、单实例场景足够，符合 ADR-009 的同一取舍。
- **后果**：
  - 图谱链路依赖三个本机进程：Ollama、embedding 服务、LightRAG 服务端；任一未启动时图谱功能不可用，业务主链路不受影响。
  - 7B 模型在 CPU 上构图较慢，大批量导入需要排队或改用更小分块；该限制写入 02_PHASES 与 07_PLAYBOOK。
  - 业务侧只通过 `server.adapters.lightrag` 访问，与 RAGFlow 适配器并列，不共享客户端。
- **影响范围**：01_ARCHITECTURE、02_PHASES、04_INTEGRATION、Phase 3

---

## ADR-011：图谱按账号归属过滤（读侧过滤）

- **状态**：已采纳
- **日期**：2026-11-11
- **背景**：接入 Logto 真登录后出现第二个账号。业务数据按 `owner_sub` 隔离，但 LightRAG 只有一个工作区：新账号在 `/graph` 能看到其他人的实体（实测新账号 0 条内容却列出 9 个实体）。
- **决策**：
  - 继续使用**单实例、单工作区**的 LightRAG（ADR-010 不变）。
  - 在服务层做**读侧归属过滤**：图文档的 `file_path` 已带 `pakp:obj:{objectId}:{hash}`，凡是节点 / 边 / 问答引用解析出的 `objectId` 不属于当前账号，一律丢弃。
  - 覆盖三个入口：实体标签列表、实体邻域、图增强问答；问答若引用不到本账号文档，直接返回空答复并提示，不返回可能混入他人内容的正文。
  - 标签过滤结果按账号缓存 60 秒，避免每次进页面都逐个实体探测。
- **原因**：
  - LightRAG 1.5.7 的 `--workspace` 是进程级存储命名空间，不能按请求切换；每账号起一个实例要再复制 LLM 连接、embedding 与存储目录，个人单机阶段成本过高。
  - 业务侧已经用 `file_path` 维护了对象溯源，读侧过滤复用这份既有契约，不需要改数据模型。
  - 写侧无法隔离：同事实体在 LightRAG 内部仍按名称全局合并，描述可能混合多个账号的原文。
- **后果 / 已知限制**：
  - 读接口不再泄露他人实体，但**实体抽取仍是全局的**：同名实体被合并后，描述里可能混入他人的话。界面文案已写「只对本账号可见」，强隔离在实现上并不成立，需在 02_PHASES 的已知限制里注明。
  - 标签列表过滤需要对候选标签逐个取一次 1 跳子图，首次进页面会多花几秒；已加缓存。
  - 真正强隔离的触发条件：多账号**同时**使用图谱，或任何一方提出强隔离要求 → 届时改为每账号独立 LightRAG 实例 / 独立工作区。
- **影响范围**：01_ARCHITECTURE、02_PHASES、04_INTEGRATION、07_PLAYBOOK、Phase 3

---

## ADR-012：管理员角色与后台入口

- **背景**：使用者提问「admin 用户该怎么登录，进去后是管理页面」。当前只有一条 Logto 登录链路，`SessionPort` 只暴露 `{sub,name,email}`，没有角色；业务数据按 `objects.owner_sub` 归属，也没有本地用户表。
- **决策**：
  - 管理员**不单独登录**：和普通用户走同一个 Logto 登录页，登录后凭身份判断是否管理员。
  - 角色来源用**环境变量白名单 `ADMIN_SUBS`**（逗号分隔的 Logto `sub`），在 `src/server/roles.ts` 里派生 `Session.isAdmin`；适配器只负责证明「你是谁」，不参与授权判断。
  - `AUTH_MODE=mock` 时本地固定身份直接视为管理员，方便开发与验收后台。
  - 后台入口 `/admin` 放在侧栏「系统管理」，只有管理员可见；已登录但不在白名单 → 渲染 403 说明页；未登录 → 沿用 `requireSession()` 回首页。
  - `POST /api/sync/run`、`POST /api/parse/run` 这类「动全库」的维护接口收紧为仅管理员可调用（新增 `FORBIDDEN: 403`）。
  - 后台 v1 只做三块只读信息 + 两个维护动作：依赖服务探测（RAGFlow / LightRAG / Logto）、存储与同步队列统计、按账号的归属统计；动作只有「立即同步队列」「推进解析状态」。
- **原因**：
  - 单机单用户部署，管理员就是使用者本人；本地 users 表会变成与 Logto 易失配的「影子用户表」，Management API + M2M 密钥对自托管是最重的方案。
  - `sub` 稳定且不可改，email 可改可空，白名单必须用 `sub`。
  - 把判断收敛在 `roles.ts` 一处：以后真要换 Logto 角色只改这里，页面与接口不用动。
- **后果 / 已知限制**：
  - 换管理员要改 `.env.local` 并重启服务；不支持多角色、细粒度权限。
  - 非管理员访问 `/admin` 渲染 403 页面但 HTTP 状态是 200（Server Component 不能直接设状态码），文案已明确说明无权限。
  - 后台不提供改角色、改业务内容、看密钥的能力：身份只来自环境变量与 Logto，避免自我提权；密钥只显示已配置 / 未配置。
  - 审计暂不入库：单用户下操作者恒等于 owner，先以应用日志记录动作。
- **状态变更（2026-11-12，ADR-019）**：第 2 条「角色来源 = `ADMIN_SUBS` 环境变量白名单」**由 ADR-019 取代**——授权改由本地 `users` / `roles` / `permissions` 表承担，`ADMIN_SUBS` 降级为「尚无 owner 时的引导通道」。其余条款（不单独登录、`/admin` 仅管理员可见、维护接口收紧、适配器不参与授权判断）**全部继续有效**。
- **影响范围**：00_SCOPE、06_API、09_USER_GUIDE、10_BACKLOG、05_CHANGELOG

---

## ADR-013：统一三栏应用框架（导航栏 + 模块目录 + 列表 / 详情）

- **背景**：V2 各页面此前各自为政：工作台在单页里先概览再列表，检索、图谱、后台只有单栏，来回切换要重扫整页。使用者明确表示喜欢 V1（`D:\projects\Personal Asset & Knowledge Platform`）的左侧三列目录，并要求参照其结构优化 V2。[11_LEGACY_UI_AUDIT.md](11_LEGACY_UI_AUDIT.md) 也把「列表 + 详情分栏」列为首批可移植项。
- **决策**：
  - 抽出统一网格 `.app-frame`：第一列固定 76px 图标导航栏（`NavRail`，工作台 / 检索 / 图谱 / 系统管理 + 账号与退出）；第二列是模块目录 `.directory`（`WorkspaceDirectory` / `SearchDirectory` / `GraphDirectory` / `AdminDirectory`）；第三列是列表 `.record-list` 或内容区 `.record-detail`。
  - 用 `:has(> .directory)` 决定出现三列，含列表时加 `.has-list` 变四列；页面只组合子元素，不传布局参数。
  - 工作台列表与详情共用同一份 URL 筛选状态（`q / type / library / status / sort / archived`）；点列表项只换详情区，不丢筛选、不整页跳走。
  - 目录项指向同页锚点（如 `/graph#graph-qa`）时用原生 `<a>`，其余用 `<Link>`。
  - ≤1100px 隐藏目录，≤900px 用 `data-selected` 让列表与详情互斥，≤560px 收起导航文字只留图标。
- **原因**：三层结构让「在哪个模块、这个模块有哪些分区、当前有哪些条目」一眼可见；单用户个人工具不需要更深的树形目录，平铺分组比折叠树更快；`:has()` + 少量根修饰类就能覆盖 2 / 3 / 4 列，不必为每个页面写布局；不用引入任何 UI 依赖。
- **后果 / 已知限制**：
  - 全局样式增加约 600 行（`.app-frame` / `.nav-rail` / `.directory` / `.record-list` / `.record-detail` 及四档响应式）。
  - 旧的 `app-sidebar.tsx` 与 `workspace-shell.tsx` 成为死代码，已删除，对应 `.app-shell` / `.sidebar` / `.nav-item` 样式一并移除。
  - ≤1100px 不显示目录，模块内分区只能靠页面内容与锚点到达。
  - `:has()` 依赖现代浏览器；本机 ego / Chrome 已支持，未给旧浏览器降级。
- **影响范围**：01_ARCHITECTURE、02_PHASES、05_CHANGELOG、07_PLAYBOOK、09_USER_GUIDE、11_LEGACY_UI_AUDIT

---

## ADR-014：正文类型（纯文本 / Markdown）与安全渲染

- **背景**：详情页正文编辑器只有带行号的纯文本模式；使用者要求在「编写正文」顶部加「类型」，新增 Markdown 类型，用于写结构化文章。
- **决策**：
  - 编辑器顶栏加「类型」分段控件：`纯文本 | Markdown`，右侧跟随一行当前类型的用法提示。
  - Markdown 模式为左右分屏：左侧书写（等宽字体、Tab 缩进、Ctrl/Cmd+S），右侧实时预览；纯文本模式保持原有行号列与不换行。
  - 预览由零依赖解析器 `src/lib/markdown.ts` + `MarkdownPreview` 渲染成 React 元素，不使用 `dangerouslySetInnerHTML`；链接只放行 `http/https/mailto` 与站内相对地址。
  - 保存仍走 `POST /api/objects/{id}/content`（role=primary）：Markdown 以 `text/markdown`、`.md` 扩展名上传，RAGFlow 仍是内容唯一真相源，不存渲染后的 HTML。
  - 打开已有正文时按 MIME 与文件名（`text/markdown` / `.md` / `.markdown`）自动选中 Markdown，否则按纯文本。
- **原因**：内容以源码形式进入检索与解析链路，比存 HTML 更利于分块与后续转换；自研解析器覆盖常用语法即可，不新增依赖、不引入 XSS 面。
- **后果 / 已知限制**：
  - 支持标题、粗体 / 斜体 / 删除线、行内代码、代码块、有序 / 无序列表、引用、链接、分隔线；不支持表格、脚注、内嵌 HTML、任务列表。
  - 类型不单独落库，由内容文件的 MIME / 文件名表达；把 Markdown 文章改名成 `.txt` 会被当作纯文本打开。
- **影响范围**：02_PHASES、05_CHANGELOG、09_USER_GUIDE、07_PLAYBOOK

---

## ADR-015：批量归档 / 导出 / 删除

- **背景**：使用者要求在第三列加批量删除、批量导出、批量归档；初版放在「列表标题与筛选框之间」，同日按反馈与筛选框互换，最终位于筛选框下方、列表上方。旧项目只有资产批量归档与草稿批量删除，没有导出。当前单条归档、删除已有独立接口。
- **决策**：
  - 列表行常驻复选框，一排批量条：`全选` + 已选计数 + `批量归档 / 批量导出 / 批量删除`；按钮在未选中或执行中禁用，位置固定在筛选框与列表之间（顺序「标题 → 筛选 → 批量 → 列表」），全站列表沿用同一顺序。
  - 归档、删除复用单条接口（`POST /api/objects/{id}/archive`、`DELETE /api/objects/{id}`），浏览器端逐项发出并用 `Promise.allSettled` 汇总，部分失败提示「已处理 N 项，M 项失败」；不新增批量路由，API 仍为 24 条。
  - 删除保留二次确认弹窗；三个动作成功后清空选择并刷新服务端数据。
  - 导出在浏览器里拼 Markdown：每项一节，带类型 / 归属 / 阶段 / 分类 / 标签 / 时间 / 描述；主内容为纯文本（`text/*` 或 `.md/.markdown/.txt/.json/.csv`）时带出正文，二进制只列文件名；最终下载 `资产与作品-YYYYMMDD.md`。
- **原因**：单条接口已经覆盖归属校验、软删除与审计，批量只做前端编排，避免再开一套批量接口与权限面；Markdown 单文件可读、可再导入，也不需要引入压缩库。
- **后果 / 已知限制**：
  - 选择状态只在当前页面内，刷新或切页后清空；导出的上限是当前列表上限（100 条）。
  - 导出不打包二进制附件，只记文件名；部分失败时不会回滚已成功的项。
  - 逐项请求在百条量级仍可接受；若将来需要事务或更大批量，再新增服务端批量接口。
- **影响范围**：02_PHASES、05_CHANGELOG、09_USER_GUIDE、10_BACKLOG

---

## ADR-016：作品形态与标签的词表化数据模型

- **背景**：使用者要求新建面板的作品形态可自定义、形态下方增加「标签」区、左侧目录增加「形态 / 标签」管理区，并强调**所有修改必须全局同步，不能某页改了某页没改**。现状：
  - `objects.format` 是 `text`，`objects_format_check` 把取值钉死在 6 个值（`drizzle/0001_objects_value_domains.sql`）；资产必须为 `NULL`（`objects_asset_has_no_work_fields`），作品必须有值（`objects_work_requires_format`）。
  - 形态列表在**7 处**硬编码：`src/domain/objects.ts:28`、`src/components/create-object-dialog.tsx:231`、`src/components/object-detail.tsx:23`、`src/components/record-list.tsx:22`、`src/app/search/page.tsx:34`、`src/lib/export-markdown.ts:21`、`src/server/services/object-service.ts:164/282`。
  - `objects.tags` 是 JSON 文本数组，无词表、无管理界面、无服务端筛选；新建面板没有标签输入，编辑面板（`src/components/object-actions.tsx:468`）只有一个逗号分隔文本框。
  - 真实数据 9 条（5 资产 + 4 作品），4 条作品的 `format` 全部是 `article`，标签只有 3 条 `["smoke"]`。
- **决策**：
  1. **形态用独立表 + 外键**：`work_formats(code TEXT PRIMARY KEY, label, sort_order, state, is_system, created_at, updated_at)`，`state ∈ {active, archived}`。`code` 一经创建不可改（改名只改 `label`），因此 `objects.format` 的**现有值天然就是合法的外键值**，迁移不需要重写任何一行业务数据。保留系统项 `uncategorized`（未分类，`is_system = 1`，不可删、不可停用）作为兜底与迁移目标。
  2. **`objects.format` 保留列名与类型**，只把 `objects_format_check` 换成 `FOREIGN KEY (format) REFERENCES work_formats(code)`。资产的两条 CHECK 不动。
  3. **标签用真多对多**：`tags(id TEXT PRIMARY KEY, label, normalized UNIQUE, sort_order, created_at, updated_at)` + `object_tags(object_id, tag_id, PRIMARY KEY (object_id, tag_id))`，两侧外键。`objects.tags` 这个 JSON 列在本次表重建中删除，JSON 不再是标签的真相源。
  4. **对外形状不变**：`BusinessObject.tags` 仍是 `string[]`（元素是标签的 `label`），`format` 仍是 code 字符串。仓储在读取时水合（一次 `SELECT object_id, tag_id FROM object_tags WHERE object_id IN (...)`，再在内存分组），**UI / 导出 / 筛选 / 既有测试的契约不变**，改的只有仓储内部。
  5. **唯一读取入口**：新增 `GET /api/vocabulary` 返回 `{ formats, tags }`（含 `label`、`sortOrder`、`state`、`usage`），前端没有浏览器端 provider：服务端组件直接调 `listVocabulary(db)` 取同步快照，把 `VocabularySnapshot` 作为 prop 传给客户端组件（`src/app/workspace/[[...slug]]/page.tsx:41`、`src/app/search/page.tsx:120`、`src/app/graph/page.tsx:31`、`src/app/admin/page.tsx:54`）；对外的读取路径只此 `GET /api/vocabulary` 一条。`src/domain/objects.ts` 的 `workFormats` 降级为 `SYSTEM_FORMAT_SEEDS`，只供迁移种子与测试 fixture 使用。用 ESLint `no-restricted-imports` 禁止业务代码导入 `SYSTEM_FORMAT_SEEDS`——规则在 `eslint.config.mjs`：`files: ["src/**/*.{ts,tsx}"]`、`ignores: ["src/domain/objects.ts"]`、`patterns: [{ group: ["**/domain/objects"], importNames: ["SYSTEM_FORMAT_SEEDS"] }]`，相对路径与 `@/` 别名都覆盖；并加一条测试断言「DB 词表包含全部种子」（`tests/server/vocabulary-service.test.ts`）。**2026-11-12 以实现为准**：原稿写「禁止其他文件从 `@/domain/objects` 导入 `workFormats`」——`workFormats` 已不存在于 `src/domain/objects.ts`（该导出改名为 `SYSTEM_FORMAT_SEEDS`），而同名 `workFormats` 现指 `src/server/db/schema.ts` 的 Drizzle 表常量，是正常用法，不在禁令范围内。
  6. **管理入口**：不放导航栏（`nav-rail` 已有「管理」一项，不必再加第二个），而是放在**第二列目录**里——`/admin` 的目录组件增加「管理」分组：「管理形态」「管理标签」两项 → `/admin/vocabulary`，仅管理员可见（权限见 ADR-019）。之所以选第二列：使用者原话是「最左侧目录也加一个管理区域」，而第一列只有 76px 图标位、文字放不下；第二列本来就是当前模块内的浏览入口，且与新增子路由（`/admin/users` 等）天然同构。路由保持 `/admin/vocabulary`。

     > **末句已被取代（2026-11-12，以实现为准）**：二级路由以 ADR-019 与本文档末尾「待对齐项裁决」第 1 条为准——已拆为 `/admin/vocabulary/formats`（形态）与 `/admin/vocabulary/tags`（标签）两页，代码在 `src/app/admin/vocabulary/{formats,tags}/`。本条其余内容（放第二列目录、不占导航栏、仅管理员可见）继续有效。
  7. **新增入口与权限（2026-11-12 以实现为准，原稿此条与实现不符）**：
     - **词表管理仅管理员**：新增独立词条、改名、停用、合并、删除形态 / 标签，分别对应 `vocabulary:format:write` / `vocabulary:tag:write`（矩阵见 ADR-019），v1 只有 owner / admin 拥有；`/api/vocabulary/formats`、`/api/vocabulary/tags` 及其子路由目前一律 `adminGuard` 拦截（`src/server/http/guard.ts`）。

       > **2026-11-13 以实现为准（ADR-023 落地后）**：本条中的键名与地址已过时——权限键是 `vocabulary:category:write`（`src/server/authz.ts:28`，旧键 `vocabulary:format:write` 已废止），真实接口是 `/api/vocabulary/categories` 与 `/api/vocabulary/categories/[code]`；`/api/vocabulary/formats*` 五个方法现为 308 跳转壳，不再提供写入能力。其余结论（词表管理仅 owner / admin、经 `adminGuard` 拦截）继续有效。
     - **形态没有「就地新增」**：新建面板只列 `state='active'` 的形态；管理员在「作品形态」标题旁看到「管理」链接（`src/components/create-object-dialog.tsx:258`）跳 `/admin/vocabulary/formats`，非管理员不渲染。与设计稿 §2.3「非管理员隐藏『管理』与『新增形态』」一致。
     - **标签不同：打标签时顺带创建，对普通用户开放**。`TagField`（`src/components/tag-field.tsx`）是自由输入 + 已有标签建议，不是「只能从词表里选」；提交后 `replaceObjectTags()`（`src/server/repositories/tag-links.ts`）先按 `normalized` 查，未命中就 `INSERT … ON CONFLICT DO NOTHING` 新建标签，然后链 `object_tags`，整个过程与对象写入同事务。因此**任何拥有 `object:write` 的角色（含 editor）都能隐式创建标签**；`vocabulary:tag:write` 管的是词表本身的维护，不是「标签能否产生」。
     - **为什么这样定（不收紧）**：标签是使用者自发的词汇。若要求「先由管理员建好才能选」，第一次打新标签就得 403 或被迫留空，标签退化成管理员预置的白名单；且标签链接与对象写入同事务，中途拒绝要么丢标签要么丢对象。污染风险由既有机制兜住：`normalizeTag` 归一化去重（全角 / 大小写 / 连续空白）、前端同名提示、单对象 ≤ 10 个、标签总数 500 软上限、管理员可合并。
     - **真要收紧，改这三处（不是只改文案）**：① `replaceObjectTags()` 增加 `actor` 参数，按 `normalized` 未命中且调用者无 `vocabulary:tag:write` 时抛 `ValidationError`（`TAG_NOT_FOUND`），而不是静默新建；② 该参数沿 `sqlite-object-repository.ts:211`（create）与 `:378`（update）透传，服务签名随之加 `ActorContext`，与 ADR-019 第 4 条第二层对齐；③ `TagField` 增加 `canCreate` 开关，非管理员只能选建议项，并补两条测试（editor 直接调接口建新标签 → 403；admin 同名操作 → 200）。代价是第一印象变差，v1 不采纳，仅登记为升级路径。
     - **按钮显隐是体验，接口仍按权限拦截**：这句话只适用于「词表管理」四个动作；「打标签时的新建」属于 `object:write`，本就不设单独拦截。
  8. **删除 / 停用语义**：
     - 形态：仍被引用时删除 → 拒绝（409，`details` 带 `usage` 与前 5 个对象），管理页提供「迁移到…」——选定目标后单事务 `UPDATE objects SET format = ?` 再删；无引用才可真删。停用（`archived`）不出现在新建面板，历史对象照常显示。
     - 标签：被引用时删除 → 拒绝，提供「合并到…」（`UPDATE object_tags SET tag_id = ?`，主键冲突用 `OR IGNORE`，再删源标签）。重命名只改 `label`，因为 `object_tags` 存的是 `tag_id`，所以**重命名是 O(1)，全站立即生效**。
     - 归一化：`trim` → 全角转半角 → 连续空白压成一个 → NFC → ASCII 小写，写入 `normalized` 并唯一；新建时按 `normalized` 命中即复用已有标签。
     - 上限：单标签 label ≤ 20 字；**每对象 ≤ 10 个标签**；标签总数软上限 500（超出只警告不拦）。
  9. **迁移方式（本次最大技术风险，已实测）**：
     - SQLite 重建 `objects` 必须先关外键；但 **`PRAGMA foreign_keys = OFF` 在事务内无效**，而 Drizzle 迁移器把整批迁移包在一个 `BEGIN` 里。实测：`objects` 被子表 `library_events.object_id` 引用（`drizzle/0003_content_refs_integrity.sql:48`），事务内 `DROP TABLE objects` 直接报 `FOREIGN KEY constraint failed`；事务外关闭外键才成功。`0001` 当初能过，是因为那时还没有这条外键。
     - 因此本次迁移**必须**把外键开关移到迁移外层：`openDatabase()` 里 `pragma('foreign_keys = OFF')` → `migrate()` → `pragma('foreign_keys = ON')` → `pragma('foreign_key_check')`，结果非空即抛错拒绝启动。迁移期无并发写（本地单机启动期），窗口安全。
     - 顺序：建 `work_formats` + 灌 7 行（6 个种子 + `uncategorized`）→ 建 `tags` / `object_tags` → 从 `objects.tags` 提取 distinct 灌入 → 重建 `objects`（加新 FK、删 `tags` 列、删 `objects_format_check`）→ 重建 `library_events`（其外键会在 `DROP` 时被连带处理）。
- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳，形态）** | 词表表 + `objects.format` 外键，对象侧只存 code | 引用完整性由数据库保证，删除有保护、改名只改一处；代价是重建 `objects` 表与启动期外键窗口 |
  | B（形态） | 只建词表表，`objects.format` 仍自由文本、无外键 | 零迁移风险；但「删除正在使用的形态」只能靠应用层检查——本项目 7 处硬编码的历史说明靠约定必漏 |
  | C（形态） | 形态列表放 JSON 配置文件 | 满足不了「管理页可增删」，否决 |
  | **D（采纳，标签）** | `tags` + `object_tags` 真多对多 | 一致性由外键保证、重命名 O(1)、合并是一条 UPDATE、使用次数是一次 `GROUP BY`；代价是读路径多一次查询（由仓储消化，对外形状不变） |
  | E（标签） | 保留 `objects.tags` JSON，另建词表仅作补全建议 | 读路径零改动；但重命名要全表重写 JSON、使用次数要 `json_each` 全表扫，JSON 与词表可能长期不一致——正是使用者抱怨的那类问题 |

- **影响**：
  - 新增 3 张表（`work_formats` / `tags` / `object_tags`），`objects` 与 `library_events` 重建；新增 6 个路由文件 / 8 个方法（`/api/vocabulary` 的 `GET`、`/api/vocabulary/formats` 的 `POST`、`/api/vocabulary/formats/[code]` 的 `PATCH`+`DELETE`、`/api/vocabulary/tags` 的 `POST`、`/api/vocabulary/tags/[id]` 的 `PATCH`+`DELETE`、`/api/vocabulary/tags/[id]/merge` 的 `POST`），对象类接口形状不变。
  - `openDatabase()` 增加迁移期外键开关与 `foreign_key_check` 断言（`src/server/db/client.ts`）。
  - `ListObjectsQuery` 增加 `tag`（按 label 解析为 tag_id 后 join 过滤）；`object-service` 的 `readEnum(format)` 改为「查词表且 `state='active'`」，错误码由 `VALIDATION_FAILED` 细化为 `NOT_FOUND`。
  - 7 处 `workFormats` 引用全部改走 `listVocabulary()`（服务端取快照、按 prop 下发）；`/workspace` 的形态筛选下拉同样改为读词表。
- **验收要点**：
  1. 在 `data/app.db` **副本**上跑迁移：对象数仍为 9、4 条作品的 `format` 仍为 `article`、`PRAGMA foreign_key_check` 为空。
  2. 先在管理页 `/admin/vocabulary/formats` 新增形态「播客」→ 回到新建面板，形态卡片里出现「播客」并选中 → 新建作品 → 刷新 / 重新登录后仍在；详情、列表、导出处显示同一个 label（新建面板已无「就地新增形态」，见第 7 条）。
  3. `grep -rn "SYSTEM_FORMAT_SEEDS" src/` 只命中 `src/domain/objects.ts` 的定义（**2026-11-12 以实现为准**：原写法 `grep -rn "workFormats" src/` 已失效——`workFormats` 现在是 `src/server/db/schema.ts` 的表常量，恒有命中，不能当判定依据）。
  4. 删除被 3 个对象使用的形态 → 409 且 `details.usage = 3`；走「迁移到未分类」后 3 个对象变为 `uncategorized`，该形态可删。
  5. 重命名标签后，详情页、列表、导出三处同时变化，不需要任何额外写入。
  6. **上限与需求文档一致**：第 11 个标签被拒绝且提示「每对象最多 10 个标签」；21 字的标签被拒绝；同一对象重复标签（含全角 / 大小写变体）被去重而不是报错。
  7. `npm test` 全绿（**当时基线 22 文件 / 231 项**——这是本批的历史门槛，保留原值；截至 2026-11-12 已增至 25 文件 / 259 项），新增词表相关测试 ≥ 6 项。
- **影响范围**：00_SCOPE、01_ARCHITECTURE、02_PHASES、05_CHANGELOG、06_API、09_USER_GUIDE、10_BACKLOG

---

## ADR-017：多主题系统

- **状态变更（2026-11-12，ADR-021 修订）**：第 2 条的语义层**部分恢复**并成为权威名——`--bg`、`--accent`、`--accent-hover`、`--accent-soft` 存活，`--accent-fg` 落地为 `--accent-contrast`、`--overlay` 落地为 `--dialog-backdrop`；冻结名单本身由 ADR-021 第 5 条的 **129 名三层契约**取代。第 1、6 条的迁移批次仍未执行（实测 `--green-*` 引用 **152 处**），继续单独立项。

- **背景**：使用者要求支持多主题，且强调登录页 / 首页 / 工作台 / 后台全站一致。现状 `src/app/globals.css` 共 4060 行，`:root` 里**已经有一层语义 token**（`--text-1/2/3`、`--paper`、`--surface`、`--surface-2`、`--line`、`--ok/warn/info/danger`，并逐条标注了对比度），同时保留了品牌色阶 `--green-*` 与旧别名 `--ink/--muted/--green`。实测分布：
  - `var()` 引用 **925** 处；其中直接引用品牌色阶 **107** 处（`--green-600` 30、`--green-700` 25、`--green-300` 19、`--green-050` 19、`--green-100` 8、`--green-800` 6）。
  - 硬编码颜色字面量 **79** 处（其中 `rgba(` 26 处，多为阴影）；TSX 组件里 **0** 处（颜色都写在 CSS 里，这是好消息）。
- **决策**：
  1. **CSS 变量 + `[data-theme]` 手写，不引第三方**。主题 = 一组语义 token 的覆盖；切换 = 设置 `document.documentElement.dataset.theme`。
  2. **主题只允许覆盖语义层**，品牌色阶属于默认主题的实现细节。语义层冻结为这批名字（现有名保留别名，避免一次性改名）：
     `--bg`（现 `--paper`）、`--surface`、`--surface-2`、`--text-1/2/3`、`--text-on-dark`、`--text-on-dark-muted`、`--line`、`--line-soft`、`--accent`（现 `--green-600`）、`--accent-hover`、`--accent-soft`、`--accent-fg`、`--ok/warn/info/danger` 成对、`--shadow-card`、`--shadow-pop`、`--overlay`、`--focus`。**新主题不得引入新 token 名**，只能重定义这组值。
  3. 默认主题 `[data-theme="light"]` 的值**逐字等于当前 `:root` 的值**，上线时视觉零变化。
  4. 持久化与防闪：`src/app/layout.tsx` 的 `<head>` 内联一段**同步**脚本（读 `localStorage.theme` → 无则跟随 `prefers-color-scheme`）在首帧前设置 `data-theme`；`<html suppressHydrationWarning>` 已存在（`layout.tsx:14`），正好覆盖属性差异。不引入 `next-themes`。
  5. **全站一致**：`/`、`/workspace`、`/search`、`/graph`、`/admin` 全部挂在同一个根 `layout.tsx` 与同一份 `globals.css` 上，变量天然一致。**首页（ADR-018）是唯一例外**：它固定使用深色星空背景，但前景控件（按钮 / 输入 / 文字）跟随主题语义 token；例外必须在样式里以 `[data-surface="cosmic"]` 显式标注，**不允许第二处例外**。
  6. **审计与分批**（避免一次动 1000+ 行）：
     - 第 0 批：只加语义 token 别名与 `[data-theme="light"]` 包裹，规则体一行不动；对 4 个页面截图，作为「默认主题基线」。
     - 第 1 批：把 107 处 `--green-*` 规则引用换成 `--accent*`，按 CSS 段落分批，每批 ≤ 30 处，每批后比对截图。
     - 第 2 批：消灭 79 处硬编码（26 处 `rgba` → `--shadow-*` / `--overlay`，其余 → 对应语义 token）。
     - 第 3 批：加第二个主题（先做 `dark`），逐页核对。
     - 审计命令（写进本文档，并作为 CI 断言）：
       `grep -nE '#[0-9a-fA-F]{3,8}\b|rgba?\(' src/app/globals.css` 只允许命中默认主题定义块里的 token 值；
       `grep -c 'var(--green-' src/app/globals.css` 在第 1 批后必须为 0。
  7. 主题选择入口：导航栏底部账号区下拉。v1 **只存 `localStorage`**，不做跨设备同步（那需要一张用户设置表，见未决项）。
- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | `[data-theme]` + 内联脚本 + 手写 20 行持久化 | 零依赖、SSR 友好、现有 token 命名可保留；代价是防闪脚本要自己写对 |
  | B | 引入 `next-themes` | 省掉防闪与持久化；但项目至今零 UI 依赖（ADR-013 / ADR-014 均以此为据），而它解决的核心就是上面那 20 行，收益不足以换依赖 |
  | C | DaisyUI / Tailwind 主题体系 | 需要引入 Tailwind 并重写 4060 行样式层，等于重做前端，否决 |
  | D | 只换品牌色阶，不补语义层 | 最省事；但深色主题需要 `--surface` 变深、文字反转，只换绿色会得到「换色」而不是「换主题」，107 处引用会散成半深半浅 |

- **影响**：
  - `globals.css` 顶部新增 `[data-theme]` 块与语义别名；`layout.tsx` 增加内联脚本与 `data-theme`；新增 `ThemeToggle` 组件与 `src/lib/theme.ts`（把「解析主题字符串」抽成纯函数，便于单测）。
  - 样式改动分 3~4 批落地，每批都是可独立回滚的提交。
  - 测试：无逻辑测试受影响；新增「无 localStorage 时回落到系统 / light」等 2~3 项纯函数测试。
- **验收要点**：
  1. 默认主题下，`/`、`/workspace`、`/search`、`/admin` 四页截图与基线一致（像素差异 0）。
  2. 切到第二主题后刷新**不闪白、不闪浅色**（首帧即目标主题），登录页同样生效。
  3. `prefers-reduced-motion` 下过渡动画降级。
  4. 上述两条 `grep` 审计达到白名单状态，且全站不存在绕过变量的硬编码颜色。
- **影响范围**：01_ARCHITECTURE、05_CHANGELOG、09_USER_GUIDE、10_BACKLOG

---

## ADR-018：银河首页与导航调整

- **状态**：首页定位、抽屉、`nav-items` 单一来源仍有效；**第 6~8 条已由 ADR-020 取代**（2026-11-12：Canvas 2D 手写星图 → three.js 3D 星系，粒子 / 降级 / DPR 口径一并更新）；**第 3 条搜索链路已由 ADR-024 取代**（2026-11-13：首页内联预览 + 词法/语义混合检索）。以下正文保留为决策历史，不再按第 3、6~8 条实现。

- **背景**：使用者要求把 `/` 做成「整体是旋转的迎银河星系、宇宙星空为背景、偶尔有流星划过」的首页，左侧放可收起的抽屉装工作台入口，并把导航栏顶部「三条竖杠」的 logo 换成银河图标。现状：
  - `/` 已是迎宾页（`src/app/page.tsx` → `src/components/welcome-page.tsx`），`force-dynamic`，按 session 在「进入工作台 / 登录」之间切换。
  - 导航栏 `src/components/nav-rail.tsx:45` 的 `rail-brand` 指向 `/workspace`，里面就是三条竖线。
  - 检索有两条链路：`GET /api/search?q=`（RAGFlow 语义检索，需登录）与 `GET /api/objects?q=`（元数据 LIKE，需登录）；两者在未登录时都返回 401。
  - 项目零 UI 依赖，图标全部是手写 SVG（`icon.tsx`），`prefers-reduced-motion` 的写法在 `globals.css:119` 已有先例。
- **决策**：
  1. `/` 保持迎宾页定位并升级为银河首页；**`/workspace` 一行不动**（ADR-013 的三栏框架不受影响）。
  2. **已登录**：中央「进入工作台」+ 搜索框 + 左侧可收起抽屉；**未登录**：品牌叙事 + 登录按钮 + **禁用态的搜索框**，占位文案「登录后可检索内容」，提交不触发任何请求。~~初版此处写的是「不渲染搜索框」~~，2026-11-12 按设计稿 §4.6 改为「渲染但禁用」：登录前后布局不跳变（避免一次明显的 CLS），也让未登录用户知道这里能搜；禁用态不产生请求，401 问题依然不存在。
  3. ~~**搜索框复用现有接口，不新建**：表单 `GET /search?q=` 直接跳语义检索页，不做即时联想、不发 XHR。理由：首页不该引入第二套检索栈，`/search` 已有完整结果页与空态。~~ **已被 ADR-024 取代**（2026-11-13）：首页增加 ≥2 字 / 200ms 的内联预览（只走词法、不碰 RAGFlow），`/search` 改为词法 + 语义混合结果页；「不引入第二套检索栈」的理由仍成立，因此预览与结果页共用同一套解析与排序。
  4. **抽屉是导航的镜像，不是第二套导航**：把 NavRail 的菜单项抽成 `src/lib/nav-items.ts` 单一来源，`NavRail` 与首页抽屉都从这里读，避免「改一处漏一处」（与 ADR-016 第 5 条同一原则）。
  5. logo 换成银河图标（`icon.tsx` 新增 `galaxy`），`rail-brand` 的 `href` 由 `/workspace` 改为 `/`，`aria-label` 改为「返回首页」。工作台内部靠目录与面包屑回到工作台，不依赖 logo。
  6. **星图用 Canvas 2D 手写，不引 three.js**：螺旋臂粒子 + 缓慢旋转 + 星点闪烁 + 偶发流星，全部画在一个 `<canvas>` 里。理由：这是背景装饰而非交互场景，three.js 会为一张背景引入约 150KB 与一个 WebGL 上下文，且首屏必须 `ssr:false`。
  7. **降级链**：`prefers-reduced-motion: reduce` → 静态星图（不旋转、无流星）；`navigator.hardwareConcurrency ≤ 2` 或 `deviceMemory ≤ 2` → 粒子减半 + 30fps 节流；`document.hidden` → 暂停 `requestAnimationFrame`；Canvas 不可用 → CSS 径向渐变 + 少量星点兜底；`devicePixelRatio` 上限取 2（避免 4K 屏上每帧画 800 万像素）。
  8. **SEO / 首屏**：本地单机应用，SEO 不构成约束，但仍保留 `<h1>` 语义与独立 `metadata`，避免将来要公开时返工。星图在 `useEffect` 里启动，不阻塞首屏文字与按钮；首帧前用 CSS 渐变占位，避免白闪。
- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳，星图）** | Canvas 2D 手写螺旋星系 | 零依赖、体积小、可控降级；代价是 3D 纵深感不如真 WebGL |
  | B（星图） | three.js 真 3D 星系 | 更像「银河」，但要 WebGL、约 150KB、首屏成本高、低端机风险大 |
  | C（星图） | 纯 CSS 动画星点 | 最轻，但做不出螺旋结构与流星轨迹，且大量元素动画会堆合成层 |
  | **A（采纳，首页位置）** | 升级 `/` | 一套页面同时服务已登录与未登录，登录回调不用改 |
  | B（首页位置） | 新开 `/home`，`/` 重定向 | 多一跳，且现有「未登录回首页」的逻辑全部要改 |
  | **A（采纳，搜索）** | 跳 `/search?q=` | 零新接口、零新状态 |
  | B（搜索） | 首页内嵌结果面板 | 要在首页复制 loading / 空态 / 401 处理，与 `/search` 重复 |

- **影响**：
  - 新增 `src/components/galaxy-home.tsx`、`src/components/galaxy-scene.tsx`（canvas），可单测的部分抽到 `src/lib/galaxy.ts`（粒子初始化、旋转、流星生成、降级阈值判定）。
  - 新增 `src/lib/nav-items.ts`，`nav-rail.tsx` 改为消费它（行为不变，属重构）。
  - `page.tsx` 从 `WelcomePage` 切到 `GalaxyHome`；`welcome-page.tsx` 合并进新组件，`signedIn` 只控制 CTA 区。
  - **行为变更**：点 logo 现在回 `/` 而不是 `/workspace`，需在 09_USER_GUIDE 注明。
  - 测试：新增 `galaxy.test.ts` 4~6 项；`nav-items` 抽离后既有测试不受影响。
- **验收要点**：
  1. 未登录访问 `/`：搜索框存在但禁用且不算作可提交控件、有登录按钮；已登录：搜索框可用、有进工作台按钮、抽屉可开合且抽屉项与导航栏完全一致。
  2. 搜索框提交 → 跳 `/search?q=xx`，结果页正常。
  3. `prefers-reduced-motion: reduce` 下无旋转、无流星，主线程占用接近静态页。
  4. 标签页切走 → rAF 暂停（帧数归零）。
  5. 点 logo 回 `/`，`aria-label` 为「返回首页」。
  6. 首屏可交互时间不差于工作台（同为本地 SSR 页面），星图启动不影响点击。
- **影响范围**：01_ARCHITECTURE、02_PHASES、05_CHANGELOG、06_API、09_USER_GUIDE

---

## ADR-019：管理后台的用户 / 角色 / 权限模型

- **状态**：已采纳，**已实施**（2026-11-12 设计，2026-11-13 按代码核实改状态）。依据：`src/server/authz.ts` 已导出 13 项 `PERMISSIONS` 常量与 `requirePermission` / `requireAnyPermission`；`src/server/http/guard.ts` 的 `adminGuard` 已收敛为薄封装（默认 key 为 `vocabulary:category:write`）；`src/server/services/audit-service.ts` 已存在；`src/app/api/admin/users`、`users/[id]`、`roles`、`audit` 四个路由文件均已上线，对应 `user:read` / `user:write` / `role:write` / `audit:read`。**两点与原文不符，已在正文就地更正**：权限矩阵里的 `vocabulary:format:write` 已由 ADR-023 改名为 `vocabulary:category:write`（第 3 条）；第 10 条的 `GET /api/admin/audit/export`（CSV）**没有实现**，只有设计稿。 **2026-11-13（ADR-025）**：权限清单由 13 项增至 **15 项**（新增 `settings:read` / `settings:write`，仅 owner / admin），矩阵其余不变。

- **背景**：使用者第 4 条需求要求把「过于简陋」的管理页细化重做，明确点名用户管理、角色管理、权限管理。现状：
  - 身份只有一个来源：Logto（`src/server/adapters/session/logto.ts`），`SessionPort` 只返回 `{ sub, name, email }`。
  - 授权只有一条规则：`ADMIN_SUBS` 环境变量白名单（`src/server/roles.ts:24` `computeIsAdmin`），在 `src/server/session.ts:51` 折成 `Session.isAdmin`，再由 `src/server/http/guard.ts:10` 的 `adminGuard` 挡在接口前。
  - 只有两个事实上的角色：管理员 / 非管理员；没有权限粒度，「改词表」和「删用户」是同一个开关。
  - 没有任何审计：`grep -rn audit src/` 命中 **0** 处；`library_events` 只记录内库 / 外库迁移，`actor_sub` 字段是现成的先例。
  - `/admin` 是一个单页（`src/app/admin/page.tsx`），第二列目录 `AdminDirectory`（`src/components/directory.tsx:212`）只有三个锚点：依赖服务 / 存储与队列 / 用户与归属。
  - 部署形态仍是本地单机 + 自托管 Logto，真实账号 1 个。

- **与 ADR-003 / ADR-012 的关系（明确结论，不留模糊）**：
  - **ADR-003 第 3 条「不做多用户数据隔离与复杂权限（RBAC）」拆成两半处理**：「不做多用户数据隔离」**继续有效**，「不做 RBAC」**废止**。本 ADR 引入的是**授权**，不是**多租户**：不做 ACL、不做对象级可见性授权，`objects.owner_sub` 仍是唯一归属键。
    - **2026-11-13 更正**：原文「所有登录用户仍然看到同一批 `objects`…不做按用户过滤」是错的，且在本 ADR 写就之前就已过时——ADR-011（2026-11-11）规定**读侧按 `owner_sub` 过滤**，`sqlite-object-repository.ts` 的列表查询在 `ownerSub` 非空时追加 `eq(objects.ownerSub, …)`，内容服务与图谱服务都按会话传入该值。正确口径：**归属过滤（谁能看见谁的数据）与 RBAC（谁能做哪个动作）是两件事**，前者由 ADR-011 管，后者由本 ADR 管；本 ADR 不做的是对象级 ACL 与跨用户的显式授权。
  - **ADR-012 第 2 条「角色来源 = 环境变量白名单」被本 ADR 取代**；ADR-012 其余条款**全部保留**——尤其是「管理员不单独登录」「后台只有管理员可见」「跨账号图谱按 `file_path` 过滤」三条。`ADMIN_SUBS` 不删除，语义降级为**引导通道**（见下）。
  - 依据不是外部压力，而是这两条 ADR 自己写的演进口：ADR-003 后果栏「后续如需多用户需新增 ADR」、ADR-012 原因栏「以后真要换 Logto 角色只改 `roles.ts`」。本 ADR 走的正是那个口子，而不是推翻它们的设计前提。
  - **ADR-019 生效后，ADR-003 与 ADR-012 的这两处条款以本 ADR 为准**；两份原文的「状态」行各加一句指向（只追加，不删原文）。

- **决策**：
  1. **身份与授权分层，各由一个组件独占**：
     - **Logto 只做身份（authentication）**：证明「你是 `sub`」。适配器仍然不参与任何授权判断（ADR-012 原则不变）。
     - **本地 SQLite 做授权（authorization）**：`users` / `roles` / `permissions` / `role_permissions` / `user_roles` 五张表是唯一真相源。
     - 之所以不直接读 Logto 的角色：那需要 Management API + M2M 应用凭据（ADR-012 已判定为最重方案）；角色改动要等 token 重签才生效，会出现「改了没生效」；Logto 停机时授权会连带失效，而单机应用不该这样；更根本的是**判定点和资源在同一个事务边界里**（词表、对象都在本地 SQLite），跨服务判定无法提供这个保证。
  2. **表结构**（六张表全部落库；`permissions` 的**内容**以代码常量为源，迁移时灌入、启动时校验一致，避免「代码加了权限、库里没有」）：
     - `users(id TEXT PK, sub TEXT UNIQUE NOT NULL, display_name, email, state ∈ {active, disabled}, created_at, last_seen_at)`。**`sub` 唯一但不作主键**：将来换 IdP 时只需改 `sub` 一处，所有外键与审计不受影响。
     - `roles(key TEXT PK, label, is_system INTEGER, sort_order)`。四个系统角色 `owner / admin / editor / viewer`。
     - `permissions(key TEXT PK, label, group_key, sort_order)`。
     - `role_permissions(role_key, permission_key, PK 联合)`、`user_roles(user_id, role_key, PK 联合)`。
     - 所有表带 `ON DELETE CASCADE`，但**审计表不级联**（见第 8 条）。
  3. **权限清单（13 项）与四个角色的矩阵**：

     | 权限 | 说明 | owner | admin | editor | viewer |
     |------|------|:-:|:-:|:-:|:-:|
     | `object:read` | 看列表 / 详情 / 正文 / 检索 | ✓ | ✓ | ✓ | ✓ |
     | `object:write` | 新建、编辑、归档、库别迁移、写正文 | ✓ | ✓ | ✓ | |
     | `object:delete` | 单条与批量删除（软删） | ✓ | ✓ | | |
     | `object:export` | 导出 Markdown | ✓ | ✓ | | |
     | `vocabulary:category:write` | 新增 / 改名 / 停用 / 删除 / 迁移分类（ADR-023 前的键名 `vocabulary:format:write` 已废止） | ✓ | ✓ | | |
     | `vocabulary:tag:write` | 词表维护：新增独立词条 / 改名 / 合并 / 删标签（**不含**对象写入时的隐式建标签，见下方约束第 5 项） | ✓ | ✓ | | |
     | `content:sync` | 手动同步队列 | ✓ | ✓ | | |
     | `content:parse` | 推进解析状态 | ✓ | ✓ | | |
     | `system:read` | 运行时只读：依赖服务、存储、归属统计 | ✓ | ✓ | | |
     | `audit:read` | 查审计日志与导出 | ✓ | ✓ | | |
     | `user:read` | 看用户列表与角色 | ✓ | ✓ | | |
     | `user:write` | 改他人角色、停用 / 恢复用户 | ✓ | | | |
     | `role:write` | 改角色定义（v1 只读，预留） | ✓ | | | |

     五条设计约束（**2026-11-13 补**：矩阵第 5 行的键名已按 ADR-023 改为 `vocabulary:category:write`，下方约束里的「形态」一词保留原文，指的就是今天的「分类」词表）：
     - **形态与标签分成两个权限，虽然 v1 授予的角色完全相同**。这不是冗余：需求文档的矩阵本来就分「管理形态词表」「管理标签词表」两行，两者变更频率与影响面差一个数量级（形态错一次全站新建面板都错，标签错了可合并）。现在合起来写，将来要放开「编辑可加标签」时就得改判定逻辑；分开写则只是改一行矩阵。
     - **批量操作不单设权限**：批量条是否出现 = 其包含动作所需权限的**交集**（归档 = `object:write`，导出 = `object:export`，删除 = `object:delete`）。editor 有 `object:write` 但缺另外两项 → 批量条不出现，单条归档照常可用。这样既没有「单条能删、批量不能删」的怪状态，也不会出现「批量删除绕过 `object:delete`」。
     - **`role:write` 存在但 v1 不开放写入**：角色是 4 个系统角色，不可自定义（理由见备选方案 D）。列出来是为了让矩阵完整、升级路径明确。
     - **编辑角色没有删除权**，尽管角色定义里写的是「内容增删改」。以需求文档的**权限矩阵**为准（更具体、更可测），该表述已在下面的差异清单里标为待 Product 修正。
     - **打标签不另设权限，只有词表维护要 `vocabulary:tag:write`**（2026-11-12，以实现为准）：`replaceObjectTags()` 在对象写入时按 `normalized` 未命中即新建标签（`src/server/repositories/tag-links.ts`），这是 `object:write` 的自然结果，editor 同样拥有，**不是权限漏洞**。若把它也纳入 `vocabulary:tag:write`，则所有「第一次出现的标签」都会挡在 editor 门外。理由与否决后的具体改动点见 ADR-016 第 7 条。
  4. **执行点：三层，但只有一层是安全边界**。
     - **第一层（唯一强制层）**：`src/server/authz.ts` 导出 `requirePermission(session, key): Response | null`，形状与现有 `adminGuard` 一致，**所有 `/api/**` 的 `GET/POST/PATCH/DELETE` 第一行必须调用**。现有 `adminGuard` 收敛为 `requirePermission(session, "vocabulary:category:write")` 的薄封装（键名随 ADR-023 更新；`src/server/http/guard.ts` 的实际默认值即此），不新增第二套判定。
     - **第二层（审计与内部调用）**：所有写服务的方法签名加 `actor: ActorContext { sub, userId, permissions }`，由 route 层传入。让「没有 actor 的写」在类型上不可能，审计因此不依赖开发者记性。
     - **第三层（UI 显隐）**：`Session.permissions: string[]` 随 session 下发，`NavRail` / `AdminDirectory` / 按钮按 `can(key)` 显隐。**明确：UI 隐藏永远不是安全边界**，因此不做「隐藏了就安全」的验收项，只做体验验收。
     - **明确否决 Next middleware 做鉴权**：middleware 拿不到 SQLite（Node 运行时限制与冷启动成本），且它按路径匹配，做不到「同一路径下 `POST` 要权限、`GET` 不要」。鉴权必须在 route 层。
  5. **「前端藏了按钮、接口仍可调」的核心防线是一个测试，不是 code review**：
     - 新增 `tests/server/route-guard.test.ts`：扫描 `src/app/api/**/route.ts` 的每个导出方法，断言其函数体首段包含 `requirePermission` 或 `adminGuard`，否则必须在该测试的 `PUBLIC_ROUTES` 白名单里显式登记（当前只有 `/api/health`、`/api/logto/*`）。
     - 同一测试扫描 `"use server"`：将来若引入 Server Action，同样要求带权限判定。
     - 这条测试是 ADR-019 唯一的「不可绕过」保证；其余都是约定。
  6. **单机阶段的生效范围（写清哪些是真的、哪些只是壳）**：
     - **真正生效**：13 项权限在接口层的判定；导航与按钮的显隐；审计落库；用户表可写（分配 / 撤销角色、停用用户）。
     - **可用但只有一行数据**：真实 Logto 账号 1 个（使用者本人 = owner）。所以「改角色」「停用用户」在界面与接口上完整，实际没有第二个用户可操作。
     - **v1 只读展示**：`/admin/roles` 只展示角色与权限矩阵，不可编辑（理由见 `role:write` 一行与备选方案 D）；权限清单不单开页面，作为代码常量随矩阵一起渲染。
     - **明确不做**：多用户数据隔离、对象级 ACL、跨用户可见性控制——这是 ADR-003 保留部分，不在本次范围内。（2026-11-13 更正：原文「所有登录用户共享同一批对象」不成立，读侧已按 `owner_sub` 过滤，见上条更正。）
  7. **首个 owner 的引导（替代 ADR-012 的白名单授权，但保留逃生舱）**：
     - 迁移**不预置** `users` 行（此时还不知道 `sub`）。
     - **引导条件**：`users` 表中 `state='active'` 且拥有 `owner` 角色的行数为 **0** 时，`ADMIN_SUBS` 白名单生效——第一次登录的命中用户被写入 `users` 并授予 `owner`，同时记一条 `audit_events`。
     - **引导关闭**：一旦存在 active owner，`ADMIN_SUBS` **不再参与任何授权判断**。否则等于保留了第二套授权源，与本 ADR 第 1 条自相矛盾。
     - **逃生舱**：owner 全部失联（被停用 / `sub` 变更）时，`ADMIN_SUBS` 重新生效（同上条件判定，不需要改代码）。另提供 `npm run admin:grant -- <sub> owner` 运维脚本，用于离线恢复；脚本必须走同一服务层并写审计。
     - `AUTH_MODE=mock` 时，mock 固定身份直接是 owner，与今天行为一致；同时 `/api/health` 返回 `authMode`，并在启动日志打印一行警告（避免把 mock 当生产部署）。
     - **换管理员从「改 `.env` 并重启」变成「在 `/admin/users` 里改」**，这是对 ADR-012 已知限制「换管理员要改环境变量并重启」的直接消除。
  8. **审计**：
     - 新表 `audit_events(id TEXT PK, actor_sub TEXT NOT NULL, actor_user_id TEXT NULL, action TEXT NOT NULL, target_type, target_id, detail TEXT /*JSON*/, result ∈ {ok, error, denied}, created_at TEXT NOT NULL)`，索引 `(created_at)`、`(actor_user_id, created_at)`、`(target_type, target_id)`。
     - `result` 取自需求文档字段表（`12_REQUIREMENTS_V3.md`）；`denied` 用来记 **403 拒绝**——「谁试图做了什么但被挡住」和「谁做了什么」同等重要，缺了它审计只能回答一半问题。
     - **`actor_user_id` 故意不加外键**，只存 `actor_sub` 快照。理由：审计必须在用户被删除或 `sub` 变更后仍可读，加外键会让「删用户」连审计一起删。
     - **必须落库的动作**：词表增删改（含合并、迁移到未分类）、对象删除（单条与批量，批量写 1 条汇总 + N 条明细）、对象归档、库别迁移（`library_events` 保留为领域记录，同时写一条 `audit_events`）、导出、手动同步 / 解析触发、用户与角色变更、引导性绑定。
     - **写入语义：与业务写在同一事务里，审计失败则业务回滚。** 这是与 ADR-012「先以应用日志记录动作」的关键差异——审计是断言，不是日志，不能用 best-effort。**唯一的例外是 `result='denied'` 的 403 记录**：它没有业务写可回滚，由 guard 独立写入，写失败只记应用日志，绝不能因为审计写不进去就放行请求。
     - **保留策略**：不自动清理。单机量级下每行都是人操作（不是请求日志），10 万行是明确阈值；超过后按 `created_at` 归档到 `data/audit-YYYY-MM.jsonl` 再删库内行。
  9. **路由与信息架构（与 `12_REQUIREMENTS_V3.md` / `13_DESIGN_V3.md` 对齐）**：
     - `/admin` 改为**总览**（对象计数、解析待完成、同步失败、依赖服务摘要、最近 5 条失败）。
     - 现有三块只读信息与两个维护动作**迁入 `/admin/system`**，行为不变；这是本 ADR 唯一改动既有后台行为的动作。
     - 页面清单：`/admin`、`/admin/objects`、`/admin/vocabulary/formats`、`/admin/vocabulary/tags`、`/admin/users`、`/admin/roles`、`/admin/system`、`/admin/audit`。
     - **`/admin/vocabulary/*` 而非设计稿的 `/admin/vocab/*`**：缩写后缀会与已实现的 `/api/vocabulary/*` 分叉，同一个概念出现两种写法正是使用者抱怨的那类问题；两页拆开则与设计稿 §2.3 一致。
     - **不单开 `/admin/permissions`**：权限清单是代码常量，作为 `/admin/roles` 的矩阵表头渲染即可，多一个页面只是多一个要同步的地方。
     - `AdminDirectory` 从「三个锚点」改为**真链接 + 四个分组**：
       - 概览：总览 / 内容
       - 词表：形态 / 标签
       - 账号：用户 / 角色
       - 系统：运行时 / 审计
     - 「词表」与「账号」两组按设计稿 §2.4 同时出现在**工作台、检索、图谱、管理四个页面**的第二列，非管理员整组不渲染——这就是使用者原话「最左侧目录加一个管理区域」的落点。
     - `NavRail` 的 `adminItem`（`src/components/nav-rail.tsx:21`）**不加第二个入口**；子页面靠第二列目录切换。
  10. **API 契约草案**（新增 3 个路由文件 / 5 个方法，其余复用现有接口）：
      - `GET /api/admin/users?query=&state=` → `{ items: [{ id, sub, displayName, email, roles: string[], state, lastSeenAt, createdAt }] }`
      - `PATCH /api/admin/users/[id]` body `{ roles?: string[], state?: "active" | "disabled", sub?: string }` → 移除或停用最后一个 active owner 时 422 `LAST_OWNER`；改 `sub` 仅 owner
      - `GET /api/admin/roles` → `{ items: [{ key, label, isSystem, permissions: string[] }] }`（权限目录随响应一起给，不单开接口）
      - `GET /api/admin/audit?from=&to=&actor=&action=&result=&cursor=` → `{ items, nextCursor }`（游标分页，不用 offset，避免边写边翻页重复）
      - **`GET /api/admin/audit/export` → CSV 流（未实现，仅设计稿）**：2026-11-13 核实，`src/app/api/admin/audit/` 下只有 `route.ts` 一个 `GET`（游标分页），没有导出路由。矩阵里 `audit:read` 的说明「查审计日志与导出」也只兑现了前半句；要做导出时按本节补路由，不要以为已有。
      - **复用**：`/admin/objects` 用现有 `GET /api/objects` 与批量动作；`/admin/system` 用现有运维数据与 `POST /api/sync/run`、`POST /api/parse/run`；词表用 ADR-016 已实现的 `/api/vocabulary/*`，只把 `adminGuard` 换成对应 `vocabulary:*:write`。
  11. **不引入 CASL 之类的判定库**（需求文档把这个问题留给架构决策）：13 项权限 × 4 个角色是一张二维常量表，`permissions.includes(key)` 已足够；CASL 的价值在「按资源属性判定」（如「只能删自己的对象」），而本项目 v1 没有条件式规则。引入依赖换来的是一个当前用不到的表达力，还要多一层与类型系统的耦合。**留出升级条件**：一旦出现字段级 / 归属级判定，再评估。

- **与 `12_REQUIREMENTS_V3.md` / `13_DESIGN_V3.md` 的对齐与差异**：
  - **已对齐**：4 角色 × 9 类能力的矩阵（本 ADR 只是把它拆成 13 个可判定的权限 key，逐格一致）；审计字段（含本 ADR 补上的 `result`）；`/admin` 页面清单与分组；`/admin/roles` v1 只读；`/admin/users` 不做邀请、不做删除；非管理员看不到第二列「管理」分组与新增入口。
  - **差异 1（路由写法）**：设计稿用 `/admin/vocab/formats`、`/admin/vocab/tags`，本 ADR 定为 `/admin/vocabulary/*`。理由是后端接口已是 `/api/vocabulary/*`，两边用同一个词；**页面拆成两页这一点与设计稿一致**。
  - **差异 2（谁来决定管理员）**：需求文档写「新增管理员 = 修改 `ADMIN_SUBS` 后重启」「真多用户属 v2，独立 ADR」。本 ADR 就是那份 ADR：管理员改由本地表 + 界面决定，`ADMIN_SUBS` 只在「一个 owner 都没有」时起作用。需求文档这两行需要 Product 回改。
  - **差异 3（需求文档内部矛盾）**：角色定义写「编辑 = 内容增删改」，权限矩阵写「删除内容 编辑 ❌」。本 ADR 以**矩阵**为准（更具体、可测），已在上面的矩阵约束里注明。
  - **CASL 问题已定**（需求文档留白）：不引入，理由见第 11 条。
  - 这三处差异**不改需求文档正文**——产品与设计文档的所有权在 Product / Designer，本 ADR 只登记分歧与结论。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | 本地五表做授权，Logto 只做身份 | 判定与资源同库同事务；Logto 停机不影响授权；改动集中在 `authz.ts`；代价是本地表可能与 Logto 失配，用 `sub` 唯一 + 引导 + `repoint` 兜底 |
  | B | 直接用 Logto 的 roles / claims（Management API + M2M） | 单一真相、无需本地表；但要 M2M 密钥、自托管配置最重、token 缓存导致改角色不即时、Logto 停机即授权失效 |
  | C | 维持 `ADMIN_SUBS` 白名单 | 零改动；但满足不了「角色管理」，且 ADR-012 自己已把「换管理员要改 env 重启」列为限制 |
  | D（角色可自定义） | `roles` 表开放写入，任意增删角色与权限 | 最灵活；但 4 角色 × 13 权限 = 52 格可穷举测试，自定义角色后无法穷举，权限矩阵会变成持续回归风险。**v1 否决**，但表结构与 `role:write` 权限已预留升级路径 |
  | E | 每次登录从 Logto 同步角色到本地 | 兼顾两者；但需要 M2M + 冲突合并规则（本地改了、Logto 也改了听谁的），复杂度不换收益 |

- **影响**：
  - **新增表 6 张**：`users` / `roles` / `permissions` / `role_permissions` / `user_roles` / `audit_events`。
  - `src/server/ports/session.ts`：`Session` 增加 `userId: string | null` 与 `permissions: string[]`；`isAdmin` 保留但**降级为 UI 便利标记**（= 拥有 owner 或 admin 角色），授权一律不看它。
  - `src/server/roles.ts`：`computeIsAdmin` 保留为纯函数，但只用于引导判定与 mock；`parseAdminSubs` 语义改为引导白名单。
  - `src/server/http/guard.ts`：`adminGuard` 改为 `requirePermission` 的薄封装，现有 8 个词表写接口与 `POST /api/sync/run`、`POST /api/parse/run` 各改一行。
  - `src/app/admin/page.tsx` 改为总览，并拆出 7 个子页面（`objects` / `vocabulary/formats` / `vocabulary/tags` / `users` / `roles` / `system` / `audit`）；`src/components/directory.tsx:212` 的 `AdminDirectory` 重写为分组链接，并按设计稿出现在四个模块的第二列。
  - 新增 `src/server/authz.ts`、`src/server/services/user-service.ts`、`src/server/services/audit-service.ts`、`src/components/admin-users.tsx`。
  - `.env.example:55` 的 `ADMIN_SUBS` 注释改写为「引导用 owner 白名单；已有 owner 后不再生效」。
  - **测试**：现有 25 文件 / 259 项不受影响（`computeIsAdmin` 的纯函数测试保留）；新增 `authz`（矩阵 52 格 + 边界）、`route-guard`（全路由覆盖）、`audit`、`user-service`（最后一个 owner 保护）约 4 个文件 / 40 项；改 `session` 相关 fixture 3 处。

- **验收要点**：
  1. 全新数据库首次登录（`sub` 在 `ADMIN_SUBS` 里）→ 自动成为 owner，`/admin/users` 能看到自己一条记录，审计里有一条 `user.bootstrap`。
  2. 把 `ADMIN_SUBS` 清空后重启 → 依然能进后台（引导已关闭，授权来自表），证明环境变量不再是授权源。
  3. 把唯一 owner 改成 admin → 422 `LAST_OWNER`，且事务回滚后仍是 owner。
  4. 以 viewer 身份调用 `POST /api/objects`、`DELETE /api/objects/{id}`、`POST /api/vocabulary/tags` → 全部 403；而 `GET /api/objects` 正常。
  5. 以 editor 身份：新建 / 编辑 / 归档对象成功；`DELETE /api/objects/{id}`、`POST /api/vocabulary/tags`、`POST /api/vocabulary/formats` 全部 403；列表页批量条**不出现**（因为缺 `object:delete` 与 `object:export`）。
  6. 非管理员访问 `/admin/objects` 直链 → 403 说明页；第二列「词表」「账号」两组不渲染。
  7. `route-guard` 测试通过：`src/app/api/**/route.ts` 全部有判定或已白名单登记。
  8. 删除一个对象 → `audit_events` 恰好新增 1 行，`actor_sub` 与操作者一致；把该用户从 `users` 删除后，这行审计仍可读。
  9. 以 editor 身份尝试删除 → `audit_events` 多一条 `result='denied'`。
  10. `npm test` 全绿（基线 25 文件 / 259 项），新增测试 ≥ 35 项。

- **风险**：

  | # | 风险 | 触发点 | 应对 |
  |---|------|--------|------|
  | A1 | **升级后没人能进后台**：表里没有用户，而 `ADMIN_SUBS` 恰好为空 | 第 7 条引导 | 启动时若 active owner 数为 0 且 `ADMIN_SUBS` 为空 → 日志与 `/api/health` 明确报错「无可用管理员」；`npm run admin:grant` 兜底 |
  | A2 | **最后一个 owner 被移除 → 死锁** | `/admin/users` 改角色 | 服务层在事务内 `count` 检查，SQLite 没有断言能力，只能靠这一处；配套 422 文案与测试 |
  | A3 | **`sub` 变更（重建 Logto / 换 IdP）→ 本地用户全部失联** | Logto 侧操作 | `users.sub` 可改，提供 `PATCH /api/admin/users/[id]` 的 `sub` 字段（仅 owner），审计保留旧 `sub` 快照 |
  | A4 | **审计写失败导致业务回滚**，用户看到「保存不了」却不知道原因 | 第 8 条同事务 | 审计失败必须是独立、可读的错误码（`AUDIT_FAILED`），不能混成 `INTERNAL`；面板上要能看出是审计表问题 |
  | A5 | **权限判定放 route 层，将来引入 Server Action 会漏** | 后续开发 | `route-guard` 测试同时扫 `"use server"`；这条测试是新权限的准入门槛 |
  | A6 | **`AUTH_MODE=mock` 被当成生产部署**，人人都是 owner | 环境配置 | `/api/health` 暴露 `authMode`；启动日志显眼警告；生产缺省已是 `disabled`（`session.ts` 已有逻辑） |
  | A7 | **角色 / 权限表与代码常量漂移**（代码加了权限，迁移没灌） | 后续加权限 | 一致性测试：`PERMISSIONS` 常量 ⊆ `permissions` 表，缺一项即失败 |

- **影响范围**：00_SCOPE、01_ARCHITECTURE、02_PHASES、05_CHANGELOG、06_API、09_USER_GUIDE、10_BACKLOG

---

## ADR-020：深空视觉主题与 Three.js 星系首页（Phase 5）

- **状态**：已实施（2026-11-12）。**取代 ADR-018 第 6~8 条**（星图技术、降级链、粒子与 DPR 上限）：ADR-018 的页面定位、抽屉、搜索链路、`nav-items` 单一来源全部作废与否之外照旧。ADR-017 的多主题机制保留，本期只改 token 取值，不新增第二套主题开关。**（2026-11-12 补注）第 8 条的「全局单一深空 token」已由 ADR-021 修订：恢复四套主题、默认 `galaxy`。**

- **背景**：使用者本轮要求「实现高质量的首页全屏背景 + 建立与首页统一的全局视觉主题」，并给出四条硬要求：深空纯黑 / 明亮黄白核心过渡到暖橙与淡金 / 旋臂用尘埃棕、灰紫、暗紫 / 安静、有科幻感、高级感、低饱和、不要霓虹。现状的问题是：
  - 首页星系是 Canvas 2D 手写（ADR-018），本质是一张点阵星图：没有盘面倾斜、没有核球体积感，旋臂靠 2D 轨迹画出，放大看是平的，撑不起「全屏背景」。
  - 主题是浅色白底 + 品牌绿（ADR-017 第 1 批）。首页深空、其余页面浅色，从首页点进工作台会有一次「从宇宙掉回白纸」的跳变，两者不是一套视觉语言。
  - 参考图 `docs/reference/galaxy-reference.png` 右下角有第三方水印，**不能进产品资源**，静态降级图必须由本项目自己的场景渲染。
  - 项目零 UI 框架、图标全手写 SVG，本期不引入任何 UI 组件库；唯一新增运行时依赖是 `three`。

- **决策**：
  1. **首页背景改为 Three.js 3D 星系**：`three@0.187.0` + 自定义 `ShaderMaterial` 点精灵（additive 混合、按距离衰减尺寸、每粒子随机相位闪烁）。五层粒子——旋臂、核球、盘面雾光、暗尘带（正常混合，压在旋臂上刻出尘带）、背景星场——外加两层 billboard 辉光与一张盘面椭圆柔光。每层的预算、颜色、透明度都在配置里，不散落在着色器里。外缘的灰紫 / 暗紫在加法混合下最易过曝成白点，按半径 `smoothstep(0.68, 1.05)` 压掉 42% 亮度，保住「尘埃」而不是「霓虹」（首版截图中外圈是一片紫白亮点，与本条要求不符）。
  2. **场景层级固定为 `pivot → root → tilt → spin`**：`pivot` 承担鼠标视差与呼吸浮动，`root` 承担屏幕倾角 / 构图偏移 / 缩放，`tilt` 负责盘面绕 X 轴倾斜（64°，近侧视），`spin` 只做自转。这样改构图不会碰到运动，改运动不会碰到构图。
  3. **参数单一来源 `src/lib/galaxy-config.ts`**：配色取样、相机、构图（桌面 / 移动两套）、亮度、视差、呼吸、闪烁、尘埃透明度、画质两档预算、DPR 上限、帧率上限、静态图路径与尺寸、统计窗口全在这里。组件、着色器、CSS 不写裸数值。
  4. **运动**：自转一周 90 秒（配置项，需求区间 60–120，`rotation.periodSeconds`）；呼吸 26 秒 ±0.32°；旋臂闪烁 0.18、背景星 0.45，速度 0.9；鼠标视差最大 1.4°、阻尼半衰期 520ms（触屏忽略 `pointermove`，不做设备方向监听）。
  5. **降级链三段**：`webgl` → `poster`（本项目自己渲染的 JPG）→ `fallback`（CSS 星点 + 单层暖金星云）。WebGL 探针失败、上下文创建抛错、`?still=1`、`prefers-reduced-motion: reduce` 全部不建场景、不启 rAF；静态图加载失败时 CSS 星点层兜底，任何一段坏掉都有画面。
  6. **静态图必须由本项目场景渲染**：新增截图路由 `/galaxy/poster` 与 `scripts/phase5-capture.mjs poster`，在无头 Chrome 里以 1920×1080 / 1170×2532 渲染同一套场景后截帧、转 JPG（≤400KB）。**禁止使用参考图**（水印）；禁用文字、水印、任何 UI 元素。
  7. **性能上限**：DPR 上限桌面 2、移动 / 低性能档 1.5；帧率上限桌面 60、受约束档 30；`document.hidden` 立即 `cancelAnimationFrame` 并置 `paused`，`visibilitychange` 恢复后重启；`prefers-reduced-motion` 下零 rAF（验收读数是 `rafCalls = 0`）。粒子预算 high 46300、balanced 17560。
  8. **全局主题重写 `:root`，但沿用旧变量名**：三档文字（`--text-1/2/3`）、五级表面（`--void-deep/--void/--paper/--surface/--surface-2/--surface-3`）、`--line*`、`--hover`；品牌绿整套换成暖金 `--gold-*`，并用 `--green-*` 保留为**别名**指向金阶，避免 107 处引用一次性全改导致半深半浅（ADR-017 R5 的教训）。映射表见本节末。
  9. **`[data-surface="cosmic"]` 重建**：从旧版青紫霓虹改为暖金 + 尘埃棕 + 灰紫，`--galaxy-from/--galaxy-to` 指向暖白金；删掉旧的星云光斑与核心辉光两层 DOM（改由 WebGL 承担），只保留 `.galaxy-poster / .galaxy-canvas / .galaxy-fallback-stars` 三层。
  10. **可访问性与克制**：正文级文字对所属表面 ≥4.5:1、大字号与图标 ≥3:1，由 `scripts/check-contrast.mjs`（`npm run check:contrast`）从 `:root` 实际取值计算，注释里的数字必须与实测一致；焦点环统一暖金 `--focus`；hover 只做描边 / 底色 / 阴影的轻微变化，不做位移与放大。
  11. **子页面只做「深空 + 微量星点」**：`body` 用固定渐变给出单层星点与一层极淡暖金 / 灰紫光晕，**不引入任何 WebGL、不放动画**（工作台、检索、图谱、后台、登录同一套）。首页之外的页面不允许再出现第二套背景语言。
  12. **纯函数层与运行时契约**：螺旋几何、配色采样、旋转角、视差阻尼、构图换算、画质分档、降级判定、首页搜索提交全在 `src/lib/galaxy.ts`，由 `tests/lib/galaxy.test.ts` 覆盖；运行时把 `mode / tier / particles / dpr / fpsCap / frames / avgFrameMs / firstFrameMs / firstFrameWallMs / rafActive / paused / rotationPeriodSeconds` 写进 `window.__galaxyStats`，验收脚本只读它，不去猜 DOM。
  13. **业务零改动**：首页的搜索提交、抽屉开合、登录态分支、`nav-items` 来源一律不动；本期只改视觉层与背景层，不碰接口、不碰数据库。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳，技术）** | three.js + 自定义点精灵着色器 | 真正有纵深、盘面倾斜与核球体积；代价是约 600KB 未压缩 / 约 160KB gzip 的依赖、必须有降级链 |
  | B（技术） | 继续 Canvas 2D，加伪 3D 投影 | 体积最小，但做不出尘埃带遮挡与核球辉光的层次，放大即露馅 |
  | C（技术） | CSS 3D / WebGL 库（babylon、regl） | 前者做不了十万级粒子，后者要自己写整套几何管线，收益不明显 |
  | **A（采纳，配置）** | 单一 `galaxy-config.ts` | 调参一处生效；代价是配置对象偏大，需靠类型约束防止漏项 |
  | **A（采纳，降级）** | WebGL → 自渲染静态图 → CSS 星点 | 三段都有画面，最差也是一张好看的静态星系 |
  | B（降级） | WebGL 失败直接 CSS 星点 | 省一张图，但用户看到的是「坏了」而不是「静止的星系」 |
  | **A（采纳，主题）** | 旧变量名 + 值替换 + 金阶别名 | 一次改完所有页面，不改 107 处引用；代价是 `--green-*` 名不副实，必须靠本条 ADR 与注释解释 |
  | B（主题） | 全量重命名为 `--gold-*` 再逐页迁移 | 名字干净，但会经历一个长期「半深半浅」的过渡态，正是 ADR-017 R5 记录过的坑 |

- **影响**：
  - 新增：`src/lib/galaxy-config.ts`、`src/lib/galaxy-three.ts`、`src/app/galaxy/poster/page.tsx`、`public/galaxy/galaxy-1920x1080.jpg`（177KB）、`public/galaxy/galaxy-1170x2532.jpg`（125KB）、`scripts/phase5-capture.mjs`、`scripts/check-contrast.mjs`、`docs/screenshots/phase5-*`。
  - 重写：`src/components/galaxy-scene.tsx`（Canvas 2D → Three.js 生命周期 + 三段降级 + `__galaxyStats`）、`src/app/globals.css` 的 `:root` 与 `[data-surface="cosmic"]` 段。
  - 小改：`src/components/galaxy-home.tsx`（只删掉三个纯视觉 div）、`src/components/content-editor.module.css`、`src/components/vocabulary-manager.module.css`（硬编码浅色描边）、`next.config.ts`（`devIndicators: false` + `distDir` 可覆盖）。
  - 依赖：`three@0.187.0` + `@types/three@0.187.0`（唯一新增运行时依赖）。
  - 测试：`tests/lib/galaxy.test.ts` 随 3D 实现重写（23 → 38 项），全量基线 31 个文件 374 项 → 392 项；`npm run check:contrast` 校验 28 组配色。
  - 文档：本 ADR、`02_PHASES.md` Phase 5、`05_CHANGELOG.md`、`09_USER_GUIDE.md`（视觉说明）。

- **`--green-*` → 暖金映射**：

  | 旧变量 | 新值 | 语义 |
  |--------|------|------|
  | `--green-900` | `#08070d` | 品牌最暗面（原深绿） |
  | `--green-800` | `#0b0912` | 侧栏底 / 深底块 |
  | `--green-700` | `#f0d0a2`（= `--gold-600`） | 旧 hover / 深底上的强调文字 |
  | `--green-600` | `#e9c08a`（= `--gold-500`） | 品牌主色 |
  | `--green-300` | `#c79e68`（= `--gold-300`） | 深底图标 / 指示条 |
  | `--green-100` | `#201a12`（= `--gold-100`） | 浅底块（现在是深底上的金调块） |
  | `--green-050` | `#16110b`（= `--gold-050`） | 更浅的块底 |
  | `--green` / `--green-dark` / `--green-soft` | 分别指向 600 / 700 / 100 | 兼容别名 |

- **验收要点**：
  1. `npm run lint`、`npm run typecheck`、`npm test`、`npm run check:contrast` 全绿；既有 374 项不回归（现 392 项）。
  2. 首页 1440×900 / 390×844 首帧 <150ms（软件渲染下实测 29.9ms / 18.9ms），平均帧耗时 <3ms，无横向溢出、无滚动条。
  3. `prefers-reduced-motion: reduce`：`mode = poster`、`rafCalls = 0`、静态图可见。
  4. 切走标签页 700ms 内帧数不增长、`rafActive = false`、`paused = true`。
  5. 禁用 WebGL：`mode = fallback`、1920×1080 静态图可见、canvas 透明度 0。
  6. 首页以外的页面（工作台 / 详情 / 编辑 / 检索 / 图谱 / 后台 / 登录）同属深空主题，5 页抽查无 console 错误。

- **风险**：
  | # | 风险 | 触发点 | 应对 |
  |---|------|--------|------|
  | A1 | **`three` 让首包变大**，弱网首屏变慢 | 第 1 条 | 动态 `import()` + 静态图先上屏；主包不含 three，首屏文字与搜索框不等它 |
  | A2 | **软件渲染 / 远程桌面下帧耗时暴涨** | 第 7 条 | 两档预算 + 帧率上限 + DPR 上限；验收在 SwiftShader 下跑，读数留档 |
  | A3 | **静态图与实时画面构图不一致**（改了配置忘了重出图） | 第 6 条 | 出图与截图共用同一脚本，改完构图必须重跑 `poster`；两张图尺寸固定 1920×1080 / 1170×2532 |
  | A4 | **误用参考图**（含第三方水印） | 第 6 条 | `public/galaxy` 只放本脚本产物；参考图留在 `docs/reference/` 且不被打包 |
  | A5 | **`--green-*` 名不副实**，后来者以为它真是绿色 | 第 8 条 | 本 ADR 的映射表 + `:root` 注释；新代码一律用 `--gold-*` |
  | A6 | **子页面偷偷加了 WebGL / 动画**，把首页的重量摊到全站 | 第 11 条 | 除 `/` 与 `/galaxy/poster` 外不 import `galaxy-three`；验收脚本按页面统计 canvas 数量与 rAF |

- **影响范围**：01_ARCHITECTURE、02_PHASES、05_CHANGELOG、09_USER_GUIDE

- **状态变更**：全局单主题部分由 ADR-021 修订（2026-11-12）。
- **状态变更（2026-11-12，ADR-022）**：第 11 条「子页面零 WebGL」修订为「除 `/graph` 外零 WebGL」；风险 A6 的验收口径同步放宽到允许 `/graph` 一个 canvas 与按需 rAF。

---

## ADR-021：多主题恢复与默认主题决策（Phase 5 返工）

- **状态**：已采纳；**下列各件均已实施并通过**：token 层、切换器、首帧内联脚本、`scripts/check-theme.mjs`（E1–E8，`npm run check:theme` 绿）、旧键 `theme` → `pakp.theme` 防御式兼容（仓库历史中旧键从未被写入，无数据要迁移）、`THEME_META.swatch` 去色值（2026-11-13 复核）。修订 ADR-020 第 8 条（全局单主题 token）；恢复 ADR-017 的 `[data-theme]` 机制并改写其 token 名单口径。首页星系部分（ADR-020 第 1~7、9~13 条）不受影响。
- **修订记录（2026-11-12，实施后对表）**：第 3、4、5、7 条按 `src/app/globals.css` 实测重写——契约由「85 名」更正为「**129 名 = 98 主题 + 31 几何**」，**撤销「不再引入 `--bg` / `--accent*`」「ADR-017 语义层作废」**，并补入 `scripts/check-theme.mjs` 的可实施规范。触发原因：实现落地的四个主题块与本节旧文本直接冲突，且旧数字是人工统计的漏计。

- **背景**：使用者对 Phase 5 提出返工，原话是「我没有看到可以切换主题的地方，我之前的主题也被删掉了」。事实核对后，这不是一次视觉偏好调整，而是**两件事叠加**：
  1. **多主题机制从未落地，不是被实现后又删掉**。全仓 `data-theme` 命中 **0**；`src/app/layout.tsx` 没有首帧内联脚本；`src/components/` 下没有 `ThemeToggle` / `theme-menu`，`src/lib/` 下没有 `theme.ts`；`tests/lib/` 里没有任何主题测试。ADR-017 只留下了名字，机制一行没写。设计稿 §3 定义的 4 套主题（`pine` 松林绿 / `galaxy` 深空银河 / `sand` 暖沙 / `midnight` 午夜蓝）也从未进入代码。**（2026-11-12 复核：以上是返工前的状态；机制现已由 `theme.ts` + `theme-switcher.tsx` + `layout.tsx` 内联脚本落地，本段保留为历史背景。）**
  2. **唯一存在的主题被换掉了**。Phase 5 把 `:root` 整体重写为深空暖金（ADR-020 第 8 条），`--green-*` 降为金阶别名。改版前的观感（`#eef1ec` 纸底 + `#2f7657` 品牌绿）在代码里已无对应，所以用户说「我之前的主题被删掉了」是准确的。
  3. **更棘手的是：三套 token 词汇同时存在，而且没有一套是完整的。** 这是本次返工最大的隐性成本：
     - ADR-017 第 2 条冻结的语义层（`--bg`、`--accent`、`--accent-hover`、`--accent-soft`、`--accent-fg`、`--overlay`）：实测 `var(--accent` 命中 **0**，第 1 批迁移（118 处 `--green-*` → `--accent*`）从未执行。**（2026-11-12：这批名字已落地并成为 L2 权威名，`--accent-fg` → `--accent-contrast`、`--overlay` → `--dialog-backdrop`；`--green-*` 引用现为 152 处。）**
     - 设计稿 §3.1/§3.2 的 token 表（`--nav`、`--accent-text`、`--accent-strong`、`--accent-contrast`、`--accent-050`、`--accent-soft`）：名字与上一条**不同**，也从未落地。
     - Phase 5 实际写进 `:root` 的一套：`--gold-*`（7）、`--void*`（2）、`--surface-3`、`--line-strong`、`--hairline`、`--hover`、`--glass*`（2）、`--on-gold`、`--danger-solid*`（2）、`--on-danger`。
     若只写一句「恢复四套主题」，实现者按哪一份名单写都会漏；漏掉的名字在切换后要么继承上一主题的值，要么落成 `unset`——这就是「半深半浅」的来源，而且它是逐页出现的，验收时不看那一页就发现不了。
  4. 设计稿有两处与 Phase 5 现状直接冲突，必须一并裁决：§3.2 的「深空银河」列是 `#070b14` 底 + `#22b8d9` 青色强调，与已上线的**暖金深空**不是同一套视觉；§3.5「首次访问默认 `pine`」写于 Phase 5 之前，与本次返工口径相反。

- **决策**：
  1. **四套主题，id 固定为 `pine | galaxy | sand | midnight`**，切换 = `document.documentElement.dataset.theme = <id>`，与 ADR-017 同机制。取值来源按主题分别钉死（见下表），不允许「大概照着设计稿调」。
  2. **默认主题 `galaxy`**。无 `localStorage`、读到非法值、脚本未执行（无 JS）时一律 galaxy，**不跟随 `prefers-color-scheme`**。理由见备选方案 A/B/C。
  3. **`galaxy` 与 Phase 5 的视觉逐字相等**：把 Phase 5 的 `:root` 里那批随主题变化的变量原样搬进 `:root, [data-theme="galaxy"]` 块（实测 **98 个**），上线时视觉零变化。这与 ADR-017 第 3 条是同一手法，只是这次「零变化」的对象是深空，而不是松林绿。
  4. **`pine` 与 Phase 5 之前的 `:root` 逐字相等**。精确口径（2026-11-12 实测；数字由 `npm run check:theme` 打印，文档不手抄）：
     - 旧 `:root`（`git show HEAD:src/app/globals.css`）**64 个**名字；现契约 **129 个 = 31 几何 + 98 主题**。98 个主题名里 **36 个与旧 `:root` 同名**（pine 逐条回填旧值），**62 个是 Phase 5 起新增**（pine 必须补浅色值，不回填就是「半深半浅」）。
     - **31 个几何档位**（字号 9、行高 3、字重 3、间距 12、圆角 4）不随主题变，只留在 `:root` 基础层，四套主题天然一致。**设计稿 §3.2 让 `--r-md/--r-lg` 随主题变化的做法本期不采纳**：换肤只换颜色与 `color-scheme`，不动几何档位，否则每个组件要在 4 套圆角下各验一遍，收益远小于成本。
     - 下方补值表只列 62 个新名里**最易漏、漏了立刻穿帮**的 19 个颜色与状态色；其余 43 个（玻璃、阴影、滚动条、头像、徽标、轨道线、页面底渐变等）的浅色值同样必须在 pine 块内给出，以 `globals.css` 的 pine 块为现状基准、以第 5 条「四块集合相等」为硬约束。
     - **旧表述作废**：本节早先写「现 `:root` 有 85 个、共有 63、新增 22、删去 `--sidebar`」，是人工统计的漏计——`--ok-bg: …; --ok-fg: …` 这类**一行两声明只算了一个**，且未计入把规则区字面量提成 token 的那批名字；`--sidebar` 实际保留为别名（实测 0 引用）。
  5. **token 契约 = 三层、共 129 名，冻结**（2026-11-12 按实现实测重写。**旧表述「85 名」「不再引入 `--bg` / `--accent*`」「ADR-017 语义层作废」全部撤销**，理由见下方四条）：

     | 层 | 数量 | 内容 | 位置与约束 |
     |---|------|------|-----------|
     | **L1 几何** | 31 | `--fs-*` 9、`--lh-*` 3、`--fw-*` 3、`--sp-*` 12、`--r-*` 4 | 只在 `:root`；**不得出现在主题块** |
     | **L2 主题语义** | 91 | 表面栈（`--bg`、`--void-deep`、`--void`、`--paper`、`--surface`、`--surface-1..3`、`--nav`、`--glass`、`--glass-blur`）、文字（`--text-*` 5）、描边（`--line`、`--line-soft`、`--line-strong`、`--hairline`、`--hover`）、强调（`--accent`、`--accent-text`、`--accent-strong`、`--accent-contrast`、`--accent-hover`、`--accent-soft`、`--accent-050`）、色阶（`--green-*` 7、`--gold-*` 6、`--on-gold`）、状态色 12、阴影 5、页面底 4、其余语义件 | 四个主题块；**每块 98 个，集合严格相等** |
     | **L3 兼容别名** | 7 | `--ink`、`--muted`、`--white`、`--green`、`--green-dark`、`--green-soft`、`--sidebar` | 主题块末尾，只允许 `var()` 指回 L2，不得写色值 |
     | **主题层合计** | **98** | L2 91 + L3 7，即四个主题块各 98 个名字；再加 L1 31 = **129** | 集合相等以 98 为准（L3 也算在内，否则 `check-theme` 的差分口径会和总数对不上） |

     **为什么把 `--accent*` 纳入契约（撤销旧结论，四条理由全部来自实测）**：
     1. **它们与 `--gold-*` / `--green-*` 不是同一批色的两套名字**。galaxy 与 pine 下 `--accent` 与 `--gold-500` 恰好同值，但 **sand 的 `--accent-text`（#8a4a22）比 `--accent`（#a45a2a）深一档**；**midnight 三档分离**：`--accent` #2563eb（填充）、`--accent-text` #7cb6ff（深底上的强调文字）、`--accent-hover` #1d4ed8（压暗）。压成一个名字等于抹掉「填充色」与「填充上的文字」的区别，`check:contrast` 里 `--accent-contrast on --accent` / `--accent-contrast on --accent-hover` 两组会同步失真。
     2. **依赖方向与旧结论相反**。实现里是 `--green-600: var(--accent-text)`、`--green-700: var(--accent-strong)`——`--accent*` 才是值源，`--green-*` 是别名。按旧结论让 `--green-*` 当权威名，要把四个块的依赖全部反转，且在 galaxy 下得到「金值挂在绿名下」，正是风险 B9。
     3. **代价不对等**。改回旧口径需动 4 块 × 11 个声明 + 89 处 `var()` 引用，并重跑刚通过的 4 × 23 组对比度；收益为零（渲染结果一个字节都不变）。
     4. **与设计稿本来一致**。`13_DESIGN_V3.md` §3.3 第 1 条把 `--bg`、`--accent-text`、`--accent-strong`、`--accent-contrast`、`--accent-050` 直接列为「语义层（新增）」——分叉的是旧 ADR 文本，不是实现。

     **权威名与迁移边界**：新代码只写 L2。`--green-*`（实测 152 处引用）与 `--gold-*`（9 处）**冻结、不再新增**，重命名仍归 ADR-017 第 1 批单独立项（目标名改为「L2 语义名」）。`--gold-*` 是历史名，**midnight 下它取蓝值**，任何人不得据名取义。

     **唯一真相源规则（可机检）**：四套主题下取值完全相等的两个名字视为重复表达，只允许出现在登记表。当前登记 **2 组**：`--surface-1 ≡ --white`（都是 `var(--surface)`）、`--on-gold ≡ --accent-contrast`。出现第三组即 `check:theme` 失败，必须先裁定谁是权威名、另一个改成 `var(...)`。
  6. **`color-scheme` 进主题层**。现在 `html { color-scheme: dark }` 是写死的（`globals.css:114`），pine 下原生 `<select>`、滚动条、自动填充、日期选择器会全部保持深色——这是「半深半浅」里最难查的一类。改为每个主题块声明自己的 `color-scheme: light | dark`。
  7. **子页面底色进主题层**。子页面的星尘底原先硬编码在 `body` 的 `background-image`（5 层渐变 + 字面量色值），实现时拆成 **4 个 token**：`--app-bg-color` / `--app-bg-image` / `--app-bg-repeat` / `--app-bg-size`。分写不是啰嗦：pine / sand 要同时满足 `background-image: none` 与 `background-color: var(--bg)`，合成一个 `background` 简写就做不到。`body` 规则本身只剩 `var()`。**ADR 原文写的单个 `--page-backdrop` 未采用**，以这四个名字为准。
  8. **首页固定深空银河，不随 `[data-theme]` 变**。`<main class="galaxy-home" data-surface="cosmic">` + `--cosmic-*` 已在位，实测星系段（`globals.css:4839` 起）对主题 token 的引用为 **0**，继续守住这条边界。首页上的**主题切换按钮本身**归 cosmic 块（用 `--cosmic-glass*` 样式），切换结果作用于离开首页后的页面与切换器的选中态；首页背景、文字、搜索框一律不变。这条与设计稿 §5「首页固定深空银河，不随工作台主题切换」一致。
  9. **切换入口两处、组件唯一**：`src/components/theme-switcher.tsx`（实现名；本文早先写的 `theme-menu.tsx` 未采用）同时被左侧图标栏的账号区菜单（`nav-rail.tsx`）与首页头像菜单（`galaxy-home.tsx`）消费；选项来源 `src/lib/theme.ts`（id、中文名、顺序），**色点颜色只来自 CSS**（`.theme-swatch[data-theme-id="pine"]`），不在 TS 里写第二份色值——两份色值就是两份真值。（**2026-11-13 复核：已满足**——`theme.ts` 零 `#hex`，色点改由 `.theme-option-dots` 的 `data-theme` 子树取色，见风险 B11 与规范 E8。）菜单项必须是用户菜单的**一级可见项**并显示当前主题名，不塞进二级「设置」：用户这次的问题就是「找不到入口」。
  10. **持久化 `localStorage["pakp.theme"]` + 首帧内联脚本**（键名与值域按设计稿 §3.5）。读取顺序：`pakp.theme` → 旧键 `theme`（ADR-017 文本口径）→ 默认 `galaxy`；命中旧键时写回新键并删除旧键，避免出现「明明设置过却没生效」的第二轮困惑（**2026-11-13 复核：已按防御式兼容实现**——`LEGACY_THEME_STORAGE_KEY` 与首帧脚本由同一份常量生成，命中旧键时写回新键并删除旧键。注意：`git rev-list --all` 的 39 个提交里旧键从未被写入过，**没有真实数据要迁移**，这段兼容只是防止别的分支或早期手工设置留下残值）。脚本同步执行、放在 `<head>` 里 CSS 之前、`try/catch` + 白名单校验（非法值回落 `galaxy`），`<html suppressHydrationWarning>` 已存在可容纳属性差异。不做 cookie、不做服务端读取（沿用「待对齐项」第 6 条的裁决）。
  11. **切换纯前端、不刷新**：`setTheme(id)` 只改 `data-theme` 与 `localStorage`；监听 `storage` 事件做跨标签页同步（双开工作台时不会一边深一边浅）。内联脚本是字符串，必须与 `src/lib/theme.ts` 共用同一份白名单常量（生成或断言），否则会出现「脚本认 pine、运行时认 galaxy」这类无法靠肉眼发现的漂移。
  12. **未登录访客没有切换入口**（首页未登录态与登录页只有品牌叙事与登录按钮）。默认即品牌观感，属可接受留白；若后续要补，只在登录页右下角加一个无文字的紧凑切换器，不进登录表单。

- **四套主题的取值来源（唯一口径）**：

  | 主题 | 取值来源 | 验收口径 |
  |------|----------|----------|
  | `pine` | `git show HEAD:src/app/globals.css` 的 `:root`：**36 个同名逐条回填旧值 + 62 个新名补浅色值**（下方补值表只列其中最易漏的 19 个） | 与 Phase 5 之前的截图基线**逐像素一致** |
  | `galaxy` | Phase 5 的 `:root` 原样搬入（**98 个主题变量**） | 与已上线版本**逐像素一致** |
  | `sand` | 设计稿 §3.2「暖沙」列的颜色值，落到现有变量名上；圆角列不采用 | 4 × 23 组对比度达标 |
  | `midnight` | 设计稿 §3.2「午夜蓝」列，同上 | 同上 |

  > 设计稿 §3.2 的「深空银河」列（`#070b14` / `#22b8d9`）**作废**，以 Phase 5 已上线的暖金深空为准；该列与 §3.5「首次访问默认 pine」两处由 Designer 同步改写 `13_DESIGN_V3.md`，结论以本 ADR 为准。

- **`pine` 必须补齐的 19 个 Phase 5 新增名字**（不回填即「半深半浅」）：

  | 变量 | pine 取值 | 理由 |
  |------|-----------|------|
  | `--void-deep` | `#eef1ec` | 浅色没有「更深的一层」，最底层就是页面底 |
  | `--void` | `#eef1ec` | 同上 |
  | `--surface-1` | `var(--surface)` | 兼容别名 |
  | `--surface-3` | `#edf1ed` | 悬浮 / 选中块；浅色语境下用「更深」表示抬起 |
  | `--line-strong` | `#b9c6be` | 设计稿 §3.1 已给定，用于需要 3:1 的控件边界 |
  | `--hairline` | `rgba(23, 37, 31, .10)` | 与旧阴影同色相的低透明度描边 |
  | `--hover` | `rgba(23, 37, 31, .05)` | 浅底悬浮 |
  | `--glass` | `rgba(255, 255, 255, .72)` | 旧体系无毛玻璃；浅色取白 |
  | `--glass-blur` | `14px` | 只影响模糊强度，与深色一致 |
  | `--gold-050` | `var(--green-050)` | 浅色下没有金阶，指回绿阶以防误用露金 |
  | `--gold-100` | `var(--green-100)` | 同上 |
  | `--gold-300` | `var(--green-300)` | 同上 |
  | `--gold-500` | `var(--green-600)` | 同上（品牌主色） |
  | `--gold-600` | `var(--green-700)` | 同上（hover 一档） |
  | `--gold-700` | `var(--green-700)` | 同上（旧体系无更亮一档，取 700） |
  | `--on-gold` | `#ffffff` | 品牌底上的文字色（对应旧注释「白字 5.45:1」） |
  | `--danger-solid` | `#a13d30` | = pine 的 `--danger-fg` |
  | `--danger-solid-hover` | `#8a3227` | = pine 的 `--danger-hover` |
  | `--on-danger` | `#ffffff` | 白字 6.5:1，与原注释一致 |

  > `--sp-14 / --sp-16 / --sp-20` 也是 Phase 5 新增，但属几何档位，留在 `:root` 基础层，四套主题共用。pine 下的 `--gold-* → var(--green-*)` 不会成环，因为 pine 块同时给出 `--green-*` 的旧字面值。

- **与 ADR-017 / ADR-020 的关系**：

  | 对象 | 处置 |
  |------|------|
  | ADR-017 第 2 条（语义层冻结为 `--bg` / `--accent*` / `--overlay`） | **部分恢复**：`--bg`、`--accent`、`--accent-hover`、`--accent-soft` 存活并成为 L2 权威名；`--accent-fg` 落地为 `--accent-contrast`，`--overlay` 落地为 `--dialog-backdrop`；冻结名单本身由本 ADR 第 5 条的 **129 名三层契约**取代 |
  | ADR-017 第 3 条（默认主题逐字等于旧 `:root`） | 机制保留，对象换成 `pine`；默认主题改为 `galaxy` |
  | ADR-017 第 4 条（内联脚本防闪 + `localStorage`） | **恢复生效**，键名改 `pakp.theme` |
  | ADR-017 第 5 条（全站一致 + 首页唯一例外） | 保留；例外仅限 `[data-surface="cosmic"]` |
  | ADR-017 第 6 条（分批 + `grep` 审计） | 审计保留；第 1 批（实测 **152 处** `--green-*`）与第 2 批（主题块与首页之外的规则区字面量，实测 **26 处** = 18 处真实颜色 + 8 处 `.galaxy-scene` 遮罩停靠点，全部在 `.galaxy-*` / `.theme-switch--home` 首页规则里）仍未执行，本期不做，单独立项 |
  | ADR-017 第 7 条（入口在导航栏账号区） | 保留并扩展到首页头像菜单（本 ADR 第 9 条） |
  | ADR-020 第 8 条（全局 `:root` 重写为深空 + `--green-*` 降为金阶别名） | **修订**：`:root` 只保留 31 个不变档位与 galaxy 值；`--green-*` 在 galaxy 下仍是金阶别名，但不再「全局」 |
  | ADR-020 第 1~7、9~13 条（Three.js 星系、构图、降级链、性能、可访问性、纯函数层、业务零改动） | **不受影响**，继续有效 |
  | ADR-018 第 6~8 条 | 仍由 ADR-020 取代，本 ADR 不改变 |

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | 恢复四套，默认 `galaxy` | 升级后看到的仍是深空暖金，想回浅色自己切；不制造「界面又变一次」的二次惊吓。代价是与设计稿 §3.5 相反，需 Designer 改稿 |
  | B | 默认 `pine`（设计稿原意） | 用户刚经历「主题被删」，再变一次浅色更像 bug；且 Phase 5 的首页与子页面视觉语言按深空调过，浅色默认会让首页与工作台的割裂更明显 |
  | C | 跟随 `prefers-color-scheme` | 看似最智能，但同一台机器会因系统设置突然变色，与「主题是用户选择」的语义冲突；且首帧脚本要读两个来源，防闪逻辑复杂一档 |
  | D | 只恢复 `pine` / `galaxy` 两套 | 少做两套验收。但设计稿与 mockup 已是四套，砍掉要改稿；更重要的是只有两套时很容易靠特例糊过去，四套才能把硬编码逼出来 |
  | E | 引入 `next-themes` | 仍否（ADR-017 备选 B）：20 行脚本能解决的事，换 1.5KB 依赖 + 一个状态库，收益不足 |

- **影响**：
  - 新增：`src/lib/theme.ts`（**已存在**：白名单、中文名、顺序、`pakp.theme`、`DEFAULT_THEME`、`normalizeTheme` / `readStoredTheme` / `applyTheme`；原计划的 `themes.ts` 与 `theme.ts` 合为一个文件，名字以 `theme.ts` 为准）、`src/components/theme-switcher.tsx`（**已存在**；替代原计划的 `theme-menu.tsx`）、`tests/lib/theme.test.ts`（**已存在**，10 项：默认值、非法值回落、白名单与内联脚本一致等）。
  - 修改：`src/app/globals.css`（**已完成**：`:root` 留 31 个几何档、`:root, [data-theme="galaxy"]` 与 `[data-theme="pine"|"sand"|"midnight"]` 各 98 个主题变量、`color-scheme` 进主题块、`body` 背景走 `--app-bg-*` 四个 token）、`src/app/layout.tsx`（**已完成**：`<head>` 内联 `THEME_BOOTSTRAP`，与 `src/lib/theme.ts` 共用常量）、`nav-rail.tsx` 与 `galaxy-home.tsx`（**已完成**：挂载同一 `theme-switcher.tsx`）。
  - 脚本：`scripts/check-contrast.mjs` 已从「`:root` 28 组」扩到「**4 主题 × 23 组 = 92 组**」（2026-11-12 实测 4 × 23/23 全绿）；`scripts/check-theme.mjs` **尚未创建**，规范见下一条。
  - 不改：数据模型、API、Three.js 星系与降级链、性能参数、首页业务逻辑。
  - 测试基线：ADR-020 记录为 31 文件 / 392 项；Phase 5b 后为 **32 文件 / 403 项**（含 `tests/lib/theme.test.ts` 10 项）；2026-11-13 现测 **38 文件 / 507 项**（Phase 6B 检索、Phase 6C `check-theme` 与旧键用例之后）。主题层本期是**从零新建**，没有既有测试可回归——这也是它当初能悄悄不落地的原因。

- **`scripts/check-theme.mjs` 实现规范（照此实现即可，无需再确认）**：

  1. **输入**：只读 `src/app/globals.css`；用 `path.resolve(import.meta.dirname, "..")` 定位（与 `check-contrast.mjs` 同款）。不读 TS，不读其它样式文件。
  2. **切块**：先 `replace(/\/\*[\s\S]*?\*\//g, "")` 去注释，再按「行首选择器 … `{` … 行首 `}`」切块。**必须同时认两种块头**：`^:root {`（基础层，31 个）与 `^:root,$` + 下一行 `^\[data-theme="galaxy"\] {`（主题层）。只按单选择器写正则会把 galaxy 块整块漏掉——`check-contrast.mjs` 的 `/:root,\s*\n\[data-theme="galaxy"\]\s*\{/` 就是正确写法，直接复用。
  3. **抓声明**：在整块文本上用 `/(--[\w-]+)\s*:\s*([^;]+);/g`，**允许一行多个声明**（`--ok-bg: …; --ok-fg: …` 这种成对写法是上一版数字数错的直接原因）。
  4. **判定，全部为硬失败**：
     - **E1 缺块**：四个主题块任一不存在 → 报「缺少 `[data-theme="<id>"]` 块」。
     - **E2 集合不等**：以 `galaxy` 的名字集合为基准，其余三块的 `missing` / `extra` 必须为空。**不做子集容忍**，不做「反正有兜底」的例外。
     - **E3 空值 / 非法值**：`--x:` 后为空，或值为 `unset` / `initial` / `inherit` → 失败。
     - **E4 层位错误**：L1 几何名（`--fs-` / `--lh-` / `--fw-` / `--sp-` / `--r-` 前缀）出现在主题块 → 失败；反之，非几何名出现在基础层（指**独立的** `^:root {` 块，不是 `:root, [data-theme="galaxy"]` 那个）→ 失败。
     - **E5 别名悬空**：块内 `var(--X)` 的 `X` 必须在本块可解析（本块定义，或 L1 几何名）→ 否则失败（典型：`--gold-500: var(--green-600)` 而该块没有 `--green-600`）。
     - **E6 重复表达**：四块取值完全相等的两个名字，只允许出现在登记表 `ALLOWED_DUPLICATES = [["--surface-1", "--white"], ["--on-gold", "--accent-contrast"]]`；出现第三组即失败（第 5 条的唯一真相源规则）。
     - **E7 字面量白名单**：`globals.css` 里**除四个主题块与 `[data-surface="cosmic"]` 块之外**的 `#[0-9a-fA-F]{3,8}` / `rgba?(` / `hsla?(` 命中数不得增加。当前实测 **26 处，全部在 `.galaxy-*` 与 `.theme-switch--home` 首页规则里，记为 `BASELINE = 26`，只允许减少**（2026-11-13 按 `npm run check:theme` 输出重算）。白名单按**选择器**给，不按行号（行号会漂）。
       - **26 的来历（可复核）**：`26 = 18 + 8`。其中 **8 处是 Phase 5c 边缘柔化的遮罩停靠点**——`globals.css:5330-5337` 给 `.galaxy-scene > .galaxy-poster` / `.galaxy-canvas` / `.galaxy-fallback-stars` 三层加同一条四周羽化遮罩，`-webkit-mask-image` 与 `mask-image` 各含 4 个 `#000`；**另有 2 处在 Phase 6C 被清掉**（`.theme-option-dots i` 的描边改 `color-mix(in srgb, var(--text-3) 45%, transparent)`，`.theme-switch-layer` 的移动端遮罩改 `color-mix(in srgb, var(--dialog-backdrop) 42%, transparent)`），所以非遮罩部分由 20 降到 **18**。ADR 初版的 20 测于柔化与这两处修复之前，**两个数字不能并存**。旁证：Phase 6C 迁移前的实测值是 **28 = 20 + 8**，清掉那两处后正好 26，与 ADR 的 20 相互印证。
       - **这 8 处不是颜色，是遮罩的 alpha 停靠点**：`mask-image` 只取 alpha 通道，`#000` 是「完全不透明」的惯用写法；换成主题令牌反而会让遮罩随主题变淡（浅色主题下蒙版直接失效）。所以**不许把这 8 个 `#000` 改成 `var(--…)`**，计入基线是度量口径的约定，不是配色债。守住基线的机制也不靠这个数字：E7 对**非白名单选择器**是无条件失败（不看数量），基线只约束 `.galaxy-*` 内部的新增，而这条遮罩规则是静态的、多一处就变 27 并失败。若将来 E7 改为跳过 `mask` / `-webkit-mask` / `mask-image` 声明，**同一次提交里基线必须降到 18**，不允许两套口径并存。
     - **E8 TS 侧零色值**：`src/lib/theme.ts` 不得出现 `#hex`（ADR 初版实测 16 处，即 `THEME_META.swatch` 的四主题色点；**2026-11-13 复核已归零**，色点改为 `.theme-option-dots` 的 `data-theme` 子树取色）。E8 已由 `main()` 读入 `theme.ts` 文本并断言，`npm run check:theme` 通过。
  5. **alias 怎么算**：E5 只判「名字能否在本块解析」，**不递归求值、不查环**——求值与环比对由 `check-contrast.mjs` 的 resolver（6 层上限）负责。两个脚本各管一件事，不重叠。
  6. **输出**：每块一行 `galaxy  98 tokens  PASS`；末行汇总 `129 名（31 几何 + 98 主题）· 4 块集合一致 · 0 失败`。**文档里的契约数字只从这里读**，不手抄。
  7. **退出码**：全通过 `0`；E1~E8 任一失败 `1`（与 `check-contrast.mjs` 一致）；脚本自身异常（文件读不到、一块都解析不出）`2`，把「校验不通过」与「脚本坏了」分开。
  8. **npm script**：`"check:theme": "node scripts/check-theme.mjs"`，与 `"check:contrast"` 并列。
  9. **接入位置**：本仓没有 `.github/workflows`，所以接入点是 `docs/07_PLAYBOOK.md` §5.1「提交前四条」扩为五条，`npm run check:theme` 放在 `npm test` 之前；并建议加一个 `"verify": "npm run check:theme && npm run check:contrast && npm run typecheck"` 供交付前一条命令跑完。**不把两个 check 塞进 `npm test`**：它们验的是 CSS 契约，不是单元行为，混进 vitest 会让「测试红」指向错误的地方。

- **验收要点**：
  1. `npm run check:theme` 绿：四个主题块的变量名集合与 `:root, [data-theme="galaxy"]` 块**严格相等（各 98 个）**；几何层 31 个只在 `:root`、不进主题块；别名无悬空；重复表达只有登记的 2 组。契约总数由脚本打印为 **129**，文档不另写一份。
  2. `npm run check:contrast` 覆盖 4 × 23 = 92 组全部达标；其中 **pine 的 23 组读数必须逐条等于**改版前的历史读数（这证明「逐字相等」不是口号）。
  3. 清空 `localStorage`、以及脚本不执行（无 JS）两种条件下，看到的都是 `galaxy`，且与已上线版本**像素一致**。
  4. 切到 `pine`，与 Phase 5 之前的截图基线**像素一致**（基线用 git 历史版本跑一次截图标定，不靠肉眼回忆）。
  5. 四主题 × 五页（`/`、`/workspace`、`/search`、`/admin`、`/login`）截图，任何一页不允许「一屏两套底色」；**`/` 在四主题下的截图像素完全一致**。
  6. 首屏无闪烁：四主题各强刷 10 次，首帧即目标色；`document.documentElement.dataset.theme` 在首次绘制前已设置。
  7. 主题菜单键盘可完整操作（Tab / 方向键 / Esc 回焦到头像），当前项有 `aria-checked`，刷新后保持。
  8. 双标签页切换后，另一页在一个 `storage` 事件内同步。
  9. `color-scheme` 正确：`pine` 下原生 `<select>`、滚动条、日期选择器为浅色。
  10. 字面量不增加：`grep -nE '#[0-9a-fA-F]{3,8}\b|rgba?\('` 的命中只允许出现在四个主题块、`[data-surface="cosmic"]` 块，以及首页组件规则 `.galaxy-*` / `.theme-switch--home`（实测基线：主题块外 **26 处**——其中 8 处是 `.galaxy-scene` 的遮罩停靠点、18 处是真实颜色；cosmic 块内 **28 处**。两者只允许减少，数字取自 `npm run check:theme` 末行，不手抄）；`src/lib/theme.ts` 的 `#hex` 归零（见规范 E8）。

- **风险**：
  | # | 风险 | 触发点 | 应对 |
  |---|------|--------|------|
  | B1 | **半深半浅**：漏定义一个主题变量，浅色页里出现深色卡片 | 第 5 条 | `check-theme.mjs` 集合差分，缺名即失败；验收 5 要求逐页截图 |
  | B2 | **「逐字等于旧 `:root`」被理解成只需 36 个同名回填**，62 个新名不补浅色值 | 第 4 条 | 补值表（19 个高风险名）+ 集合相等硬断言（98 个一个不能少）+ 验收 4（与历史版本对比截图） |
  | B3 | **浅色主题下对比度失守**：`--text-on-dark` 等深底文字被用到浅底 | 第 5 条 | 4 × 23 组跑分；pine 列必须等于历史读数 |
  | B4 | **首屏闪烁**：脚本读晚了，或内联位置被挪到 CSS 之后 | 第 10 条 | 脚本置 `<head>` 最前、同步执行；验收 6 强刷 10 次 |
  | B5 | **白名单漂移**：内联脚本与 TS 各写一份 | 第 11 条 | 由同一常量生成，测试断言两处一致 |
  | B6 | **首页被主题污染**：有人给 cosmic 子元素用了 `--text-1` | 第 8 条 | 验收 5 要求四主题下首页像素一致；`grep` 断言星系段不出现主题 token |
  | B7 | **入口不可发现**——本次返工的直接起因 | 第 9 条 | 菜单一级可见 + 显示当前主题名；`09_USER_GUIDE` 写明操作路径与位置 |
  | B8 | **设计稿与实现再次分叉**（§3.2 银河列、§3.5 默认 pine） | 背景 4 | 本 ADR 生效后由 Designer 同步 `13_DESIGN_V3.md`，两处以本 ADR 为准 |
  | B9 | **色阶名不副实**：`--green-*` 在 galaxy 下是金；`--gold-*` 在 midnight 下是蓝 | 第 5 条 | 只在注释与本 ADR 说明；重命名走 ADR-017 第 1 批，单独立项，不与本次返工混做 |
  | B10 | **契约数字靠手抄**：本次已发生一次（85 / 54 / 35 三个数字全是错的） | 第 4、5 条 | 数字由 `check:theme` 打印并作为唯一口径；文档只保留「由脚本得出」这句话 |
  | B11 | **第二份色值**：`src/lib/theme.ts` 的 `THEME_META.swatch` 在 TS 里写死四套主题色点 | 第 9 条 | **已关闭（2026-11-13）**：色点改为 `.theme-option-dots` 的 `data-theme` 子树取色，`theme.ts` 零 `#hex`，E8 已由 `main()` 断言并通过 |

- **影响范围**：01_ARCHITECTURE、02_PHASES、05_CHANGELOG、09_USER_GUIDE、13_DESIGN_V3（Designer 同步）

---

## ADR-022：知识图谱 3D 渲染与 2D 降级（Phase 6）

- **状态**：已采纳，**已实施**（2026-11-12 开工，2026-11-13 **生产运行时四项复验通过**；附录 A 于 2026-11-13 升至 **v1.6**：v1.2 补 `onStats` 回报回路、`SIZE_WORLD_RADIUS`、`dimmedEdges`；v1.3 把 A3 的 anchor / 星核 / 不可达抖动 / 两条时钟 / cancel 五处按已落地实现写死，并把正文 §5 与 A6 测试基线一并回写；v1.4 补 A3.2 机位与节点视觉尺寸、A3 `cancelled` 回执、A7 的 dev-only 标签框例外、A9 的 B2 实测读数与 §8/§9 运行时契约，测试基线更新为 46 文件 / 675 项；v1.5 按本轮实现核对补四项——`?maxNodes` 已接线（A9.4）、自适应降档的空闲清零规则（A9.2）、相机 `minDistance` 回到 260（A3.2）、Worker 373 节点端到端读数（A9.1），另记色调映射为 `NoToneMapping` 而非设计稿 §4.7 的 ACES（A8）；v1.6 新增 **A9.6 生产运行时（`next start`）复验**——默认入口 / `?maxNodes=600` 真 Worker / low 档抽稀 / 自适应降档四项读数、隔离方式、DOM-only 断言口径与构建隔离，并把 A9.3「抽稀未跑」、A9.4「抽稀分支仍未跑到」两处按复验结果改写。**状态不再写「实施中」，但也不写「验收完成」**（一行理由）：A/B 两线代码已全部落地、生产运行时已复验，而验收要点 2/3（硬件 GPU 帧时序、2000 节点）、7（上下文丢失）、15（内存）与真实 LightRAG / Logto 会话仍未实测，改口径抹不平。`layoutGalaxy3d` 签名未变，冻结继续有效）。**修订 ADR-020 第 11 条**（「子页面零 WebGL」）与**其风险 A6 的验收口径**：WebGL 例外扩到 `/graph` 一个页面，其余子页面不变。与 ADR-021 第 5 条（token 契约：**129 名 = 98 主题 + 31 几何**）做边界切分，不改主题机制。ADR-011 的读侧过滤、ADR-019 的权限、ADR-001 的图谱分层全部不动。
- **排期**：Phase 5 首页与主题（ADR-020 / ADR-021）验收收尾后开工；本 ADR 只定架构，不含代码。
- **实现契约**：见本文档末「附录 A：实现契约」（三个共享件 + 分线表）。分线开工前两条线都要先读完；附录里的类型与签名是冻结件。

- **背景**：
  1. 使用者看到开源项目 `DeusData/codebase-memory-mcp` 的前端 CBM Lens（React 19 + three.js + @react-three/fiber 的 3D「Galaxy」图），要求「把它的前端预览效果放到我们项目里，或直接结合那个项目」，原话是「现在的知识图谱那一块太 low 了」。排期要求：**先把首页和主题做完**再开工。
  2. 调研报告 `docs/archive/15_GRAPH_UI_RESEARCH.md`（2026-11-12）已核验：项目真实存在、MIT、Galaxy 场景可借鉴；**不建议 iframe 嵌入**（其数据模型是代码符号 + C 守护进程，读不了我们的资产实体）；**不建议移植组件**（深度绑定其数据模型，移植≈重写）；推荐用 three.js + @react-three/fiber 重做，8–12 人日。本 ADR 采纳该路线，不再重复论证。
  3. 现状（`docs/16_GRAPH_DESIGN.md` §1 已逐条核对）：`/graph` 是「实体列表 + 640×420 两层径向 SVG + 下方问答卡片」，没有缩放、没有类型编码、没有边语义、150 节点即成毛线球；`status.failed` 后端已返回但界面从不渲染。设计稿正在按「全幅舞台 + 浮动分析层」的 2D 方案返工，但其 §2 写着「不做 3D 旋转图谱」、§14 C1 写着「不引入 WebGL」——**这两处与本 ADR 冲突，按本 ADR 改写**。
  4. 主题侧刚落下 ADR-021：token 契约是 **129 名**（98 个主题变量，四个主题块全量且集合相等；31 个几何档只在 `:root`）。因此图谱若要新增 `--graph-*`，**不能塞进主题块**，否则每加一个色号都要在四套主题里各验一遍，`check-theme.mjs` 的集合差分立刻变红。

- **决策**：

  1. **`/graph` 变成三个可切换的视图形态：3D 是默认概览，2D 是默认阅读**：
     - `3D`（Galaxy 概览）：全幅 WebGL 银河，相机可环绕，一眼看结构、枢纽、聚类；
     - `2D`（聚焦阅读）：设计稿 §3~§9 的全幅舞台 + 力导向，标签、边语义、详情栏、小地图都在这层；
     - `列表`：按类型分组的关系列表，键盘与读屏的等价信息通道。
     - 视图状态是 **URL 单一来源**（沿用 ADR-013 的同一原则）：`/graph?mode=3d|2d|list&focus=<实体>&depth=1|2|3`。刷新、分享、后退都还原同一画面；服务端仍做首屏数据预取，`mode` 只影响渲染层。
     - **选中不等于切换**：3D 里点节点只做「高亮 + 打开详情栏」，不自动跳 2D（每点一下就换页面会像重载）；工具条上的「聚焦」（快捷键 `2`）才切到 2D 并以该节点为中心。移动端、`prefers-reduced-motion`、WebGL 不可用时**默认进 2D**，3D 入口隐藏而不是置灰。

  2. **技术栈：three.js 沿用 `0.187.0`，新增 `@react-three/fiber@^9.8.2`，不引 `@react-three/drei`，不引 postprocessing**：
     - `three` 从 `^0.187.0` **改为精确 `0.187.0`**。首页星系（ADR-020）与图谱共用同一份 three；`^` 允许一次 minor 升级改掉 shader chunk / 色彩管理语义，届时两页会以不同方式坏掉，而验收脚本只盯首页。
     - `@react-three/fiber@9.8.2`：182.9 KB min / **57.7 KB gzip**，10 个运行时依赖（react-reconciler、zustand、its-fine 等），peer `react >=19 <19.4`、`three >=0.156`，与本项目 React `^19.2.0` 相容。
     - **`@react-three/drei` 不进 v1**：整包 1.68 MB min / **521.5 KB gzip**、21 个依赖（含 `@mediapipe/tasks-vision`、`hls.js`、`stats-gl`、`troika-three-text`）。我们只需要 `OrbitControls` 与标签两件事——前者用 `three/examples/jsm/controls/OrbitControls.js`（tree-shaken 后只带这一个类），后者用自建纹理图集（第 6 条）。为两件事背 21 个传递依赖与一份 CJK 字体，收益不成立。若原型验证后确实还缺 drei 的某个能力，**另开 ADR**，不在本期顺手加。
     - **不用 `@react-three/postprocessing`**：全屏 bloom 在 1440p 上是每帧一次额外 RT + 模糊链，与「静止画面」的成本完全不匹配；且泛光会把中文小字与暗节点糊成一片，正好违反 ADR-020「不霓虹、低饱和」。辉光用第 6 条的加法混合光环实现。

  3. **与 CBM 的边界：只借视觉与交互，不借代码与模型**：
     - **不引入** CBM 的 MCP 服务、C 守护进程、代码符号模型（文件 / 函数 / 调用链）、`graph.db.zst`。我们的节点是资产文本里抽出的实体（`entity_type` 自由文本），不是代码符号。
     - **数据只走现有链路**：`graph-service` → `/api/graph/*` → LightRAG 1.5.7。前端不直连 LightRAG，不新增数据副本。
     - **默认不复制源码**（0 行复制）：其 `GraphScene / NodeCloud / EdgeLines / NodeLabels / HaloLayer` 都把「代码实体」写进了类型与交互，抄过来等于把两套模型焊死。若后续确有一段通用代码值得复制，必须保留 MIT 版权头、在仓库根新增 `THIRD_PARTY_NOTICES.md` 记录出处与修改，并走一次 ADR 评审。

  4. **两个渲染器共用一个 `GraphViewModel`（本 ADR 的核心架构约束）**：
     - 新增 `src/lib/graph-model.ts`（纯函数）：`LightragNode/Edge` → `{ nodes: [{ id, label, shortLabel, type, rawType, shape, colorToken, degree, hop, size, flags }], edges: [{ id, source, target, type, description, weight, direction, hop, strong, colorToken }] }`（**以附录 A2 为准**：node 没有 `radius`——半径是 3D 布局的产物（A3.1）；字段名是 `colorToken`，不是 `colorVar`；边没有 `relation`，关系名是 `type`）。类型 → 形状 / 颜色、度数计算、标签截断、抽稀、连通分量全部在这里，**2D 与 3D 都只读它，不允许各自再写一份映射**（两份映射就是两份真值，正是 ADR-021 背景里「三套 token 词汇」的同一类病）。
     - 类型映射沿用设计稿 §4.2 的 6 类 × 颜色 + 形状双编码；未知类型落 `other`。`entity_type` 是 LightRAG 的自由文本，**只做小写关键词匹配，不猜语义**。
     - 度数由边集合在前端算（`LightragNode` 没有 weight / degree 字段），**不拿 description 长度冒充重要性**。
     - 若后续要区分内库 / 外库（ADR-008），在 view-model 加一维，不改渲染器契约。

  5. **3D 布局是纯函数：确定性、可缓存、换中心不炸图**：
     - 新增 `src/lib/graph-layout-3d.ts`：`layoutGalaxy3d(view, { seedKey, anchors, maxTicks, deadlineMs })` 返回 `Float32Array` 位置 + 半径 + 包围球（精确签名见附录 A3）。
     - 初始落点：中心在原点；1/2/3 跳三层盘 `r = 85 / 150 / 210`（世界单位），垂向抖动 `±10 / ±22 / ±32`，不可达节点外环 `r = 340`（垂向 `±32`）；角度按 `360°/n` 均分 + `hash(id)` 抖动，**同一实体每次落点一致**（截图基线与单测才能稳定）。
     - 松弛：边弹簧 + 节点斥力（≤300 节点 O(n²)，>300 用网格空间哈希）+ 径向约束 + 碰撞；固定步长、按 id 排序迭代，**不读时钟、不读 rAF**，结果只由输入决定。
     - **换中心不重排**：新旧图共有的节点保留相对位置（`anchors`，锚点完全钉住、不参与松弛），新节点在 anchor 邻居质心外 46 世界单位播种后松弛。禁止整图重新随机——每点一次就炸开重排，是最容易把「高级感」做成「廉价特效」的地方。
     - 规模分档：≤300 节点同步算（≤16ms 预算）；301–2000 进 Web Worker（生产 Worker 默认 `deadlineMs = 400`，调用方不传也生效；到点返回当前解并标记 `truncated`）；>2000 不布局，直接提示「仅展开最近 N 个」并抽稀（第 9 条）。
     - 缓存键：`centerId + depth + 节点 id 集合哈希 + 画布尺寸档 + 布局版本号`。

  6. **渲染分层固定，draw call 有上限**：

     | 层 | 实现 | draw call | 说明 |
     |---|---|---|---|
     | 星场 | `THREE.Points`，≤1200 点，固定种子 | 1 | 随相机产生视差；**不在 CSS 里再叠一层星空**，两层会过密 |
     | 光晕 | instanced 面片 + 加法混合，半径 3.2× 节点 | 1 | 只用中心衰减，不用 `filter: blur` / bloom |
     | 节点 | 单个 instanced 面片 + SDF 着色器（圆 / 双环 / 圆角方 / 菱形 / 六边形 / 小圆由逐实例属性选） | 1 | 六种形状一个 draw call；**无光照、纯色 / 自发光**，保证与 `:root` 对比度读数一致（PBR 会让颜色随光照漂移，contrast 脚本就失去意义） |
     | 边 | `LineSegments2` + `LineMaterial`（`three/examples/jsm/lines/*`，不是新依赖）单几何（2 顶点 / 边；曲线按 8 段折线，>600 边自动切直线）；按默认 / 结构 / 选中分 **3 组** | 3 | 关系语义在详情栏，不靠线型。**合计因此正好 8，零余量**；超预算先把「结构」并入「默认」（边 2 组），见 A8 |
     | 标签 | 单纹理图集 + instanced 面片（逐实例 UV 偏移） | 1 | Canvas2D 绘制文字入图集，**不用 troika、不加载字体文件**：CJK 走系统字体栈，DPR 下重绘一次即可；LRU 上限 128 张（每张 ≤256×64），命中率不足时先减标签数量 |
     | 选中环 / 高亮 | 1 个小 mesh | 1 | |
     | **合计** | | **≤8** | 任何一层超预算，先降标签预算，不许加 pass |

     - 标签只在**屏幕空间**判定：投影后字号 <11px 不画；与已放置标签矩形相交不画（宁缺勿挤）；预算 `high` 40 / `balanced` 24 / `low` 12，中心、选中、hover 永远优先。

  7. **静止优先：`frameloop="demand"`，空闲零帧**：
     - r3f 的 `frameloop="demand"` + 交互时 `invalidate()`：不拖、不滚、不悬停时**完全不渲染**。这比「稳态 60fps」更强，也是 ADR-020「静谧」在 3D 里的落点。
     - 「自动旋转」默认**关**，是显式开关；`prefers-reduced-motion: reduce` 下开关隐藏并强制关。
     - `visibilitychange` 隐藏 → `frameloop="never"`，并停掉 15s / 5s 轮询；恢复后只 invalidate 一次，不补帧。

  8. **性能预算与自适应降档**：

     | 档位 | 触发条件 | 节点上限 | 边上限 | 标签上限 | DPR 上限 | 目标 |
     |---|---|---|---|---|---|---|
     | `high` | 桌面、`hardwareConcurrency ≥ 8`、非 reduced-motion | 600 | 1200 | 40 | 2 | 150 节点 ≥60fps（avgFrame ≤8ms） |
     | `balanced` | 默认 | 300 | 600 | 24 | 1.5 | 150 节点 ≥50fps |
     | `low` | `hardwareConcurrency ≤ 4` / 移动 / 软件渲染（SwiftShader）/ 连续掉帧 | 150 | 300 | 12 | 1 | ≥30fps |

     - 自适应：连续 60 帧 `avgFrame > 20ms` → 降一档；**只降不升**，两次降档间隔 ≥3s，一页最多降两次（防止来回抖）。
     - 另设硬预算：单帧 JS ≤6ms、GPU ≤8ms（1440×900 / DPR 2）。超了先砍标签，再切直线边，再降 DPR，最后由 `mode` 回落 2D。
     - **上下文丢失**：监听 `webglcontextlost`（`preventDefault`）→ 显示「正在恢复渲染」→ 只用 view-model 重建场景（不重新请求）；同一 session 丢失两次或恢复超时 1.5s → 本页永久回落 2D 并给一句说明，不再重试。
     - 卸载时显式 `dispose()` 几何、材质、图集纹理、`ResizeObserver`、rAF；进出 `/graph` 3 次 GPU 内存不增长是验收项。

  9. **抽稀与规模**：
     - 输入上限由接口决定（`maxNodes` 默认 150）。**150 以内全部渲染**，只做标签 LOD。
     - 151–600：保留中心、选中、1 跳全部；2 跳按度数降序取到预算，其余汇总为「+N 个实体未显示」提示条（不造假节点、不随机丢弃）。
     - 601–2000：默认只渲染 1 跳；用户显式点「展开更多」才请求 `maxNodes=600`（第 12 条），并强制 `balanced` 档。
     - >2000：不做前端聚合（要后端社区聚类接口），提示「当前视图只显示最近 N 个实体」，给「以某节点为中心深入」。
     - 抽稀是纯函数 `decimate(view, budget)`，**保留集合确定、可单测**；筛类型不触发重布局，只改可见性。

  10. **降级链与首帧（同时解决 SSR）**：
      - 判定是纯函数 `selectGraphMode({ webgl, reducedMotion, nodeCount, tier, urlMode })`，结果 `3d | 2d | list`，可单测。
      - **首帧永远是 DOM**：服务端渲染骨架 / 2D 结构，客户端 `useEffect` 里做 WebGL 探测（`canvas.getContext('webgl2')`），通过后才 `next/dynamic(..., { ssr: false })` 拉 3D chunk，200ms 交叉淡入接管。理由有三：SSR 下 `THREE` 不能进服务端包；探测失败时用户已经看到内容；首屏文字与实体列表不等 3D chunk。
      - 探针失败 / chunk 加载失败 / 上下文两次丢失 → 静默留在 2D，不抛未捕获错误，只在工具条给一个「3D 不可用」小标记（点开说明原因）。
      - `prefers-reduced-motion` 不是「动画变慢」，是**不进 3D**：2D 里相机瞬移、无 shimmer、无脉冲。

  11. **交互与可访问性**：
      - 3D：左键拖拽环绕（极角 25°–155°）、滚轮 / 双指缩放、右键或双指平移、单击选中、双击以它为中心重新取景（400ms，reduced-motion 下瞬移）。相机缓动用 `ease-out-expo`，不做自动漫游、不做惯性甩尾。
      - 2D：沿用设计稿 §5 的指针与触控规范（单指平移、双指捏合、长按 400ms 预览关系）。
      - 键盘：`Canvas` 外层 `tabIndex=0`，`role="img"` + `aria-label="知识图谱，共 N 个实体，中心 X"`；方向键环绕、`+/-` 缩放、`Enter` 选中、`2` 切 2D、`/` 聚焦搜索。**3D 内不做逐节点空间导航**（读屏用户在三维点阵里逐点 Tab 只是折磨），而是提供常驻的「切换到 2D / 列表」入口，切换时 `aria-live` 播报。
      - 颜色 + 形状双编码（设计稿 §4.2），3D 与 2D 同表。
      - 触控命中：3D 用屏幕空间距离取最近节点（≥44px 移动 / ≥24px 桌面），不要求射线真的打中网格。

  12. **数据契约：只补两处必做 + 一处缓议，其余不动**：
      - **（必做）`GET /api/graph` 透传 `maxNodes`**：当前路由只读 `label` 与 `depth`，`maxNodes` 在服务层硬编码为 150（`graph-service.ts:399`）。改为可选查询参数，整数 **50–600**，默认 150，越界按 `ValidationError` 处理（与 `depth` 同风格）。只改路由与一处校验，`GraphGateway` 不动。
      - **（必做）`status.failed` 上界面**：接口早已返回 `failed: [{ objectId, error }]`，界面从未渲染。工具条 chip 变警示色 + 「N 个对象抽取失败」，点开列对象与错误原文（LightRAG 的英文错误原样显示，外面包中文标签）。3D 与 2D 共用这一个状态条。
      - **（缓议）按对象重试**：本期**不做**。契约先钉住，免得前端自造：`POST /api/graph/sync` 增加可选 body `{ objectIds?: string[] }`（≤50、必须属于当前账号、`content:sync` 权限、幂等）。**注意** `syncGraph` 现在是一次全量扫并统计 `removed`，加过滤会改变「旧版本清理」的语义，必须连带补测试。触发条件：`failed` 列表上线后仍无人能自助处理，再立项。
      - **截断信号是推断，不是事实**：LightRAG `/graphs` 不返回 `truncated`。前端只能以 `nodes.length >= 请求的 maxNodes` 推断「已展开最近 N 个实体」。这句要写进代码注释与文案，不要让人以为后端保证了完整性。
      - **ADR-011 的过滤发生在截断之后**：先取 `maxNodes` 再按账号过滤，返回节点数可能远小于请求值，图也可能不连通。3D 布局与抽稀必须容忍「碎图」，不能假设中心连通所有节点。
      - **边没有方向语义**：`LightragEdge` 只有 `source/target`（抽取方向），3D 与 2D 默认都不画箭头；只有选中单条关系时在详情栏给 `A —关系→ B` 原文。
      - 接口错误沿用 `respond.ts` 现有 `{ error: { code, message } }`，不新增字段。

  13. **视觉 token 的边界（与 ADR-021 切分）**：
      - `/graph` 的舞台是**固定深空、不随主题变**的第二种 surface，与首页 cosmic 同级待遇：`[data-surface="graph"]` 块内定义 `--graph-*`（设计稿 §4.6 那组 + 舞台底色），**不进主题块、不进 ADR-021 的 129 名契约**。
      - 理由：四套主题 × 一张图 = 4 套节点色 / 边色 / 对比度验收；而浅色底的「图谱纸张」是另一个设计命题，不该由本次改版顺手捏一个。浅色主题下用 1px 边界 + 内阴影把深色舞台与浅色页面隔开，像编辑器里的深色终端，不违和。
      - 边界规则可 grep 断言：`.graph-stage` 子树内**不允许出现** `var(--text-*|--surface*|--green-*|--gold-*|--paper)`；工具条、详情栏、列表在舞台外，照常用主题 token。
      - `scripts/check-theme.mjs` 的字面量白名单从「cosmic 块」扩到「cosmic + graph 两个块」；`check-contrast.mjs` 新增 graph 块 6 组节点色对 `--graph-canvas` 的读数（设计稿已给：12.0 / 7.9 / 6.5 / 8.1 / 9.1 / 4.5）。

  14. **测试策略：纯函数为主，不引 jsdom、不测 WebGL**：
      - 新增纯函数文件与对应测试（沿用 node 环境与 `tests/lib/*.test.ts`）：
        - `graph-model.test.ts`：类型 → 形状 / 颜色（含未知类型、大小写、中文类型名）、度数与 hop、标签截断（中文 / 英文 / 超长）、`decimate` 的保留集合与预算、碎图不报错。
        - `graph-layout-3d.test.ts`：同输入同输出（两次调用逐字节相等）、中心在原点、hop 半径单调、无 `NaN`、最小间距、换中心时 anchor 保持、tick 预算触发 `truncated`、空图与单节点。
        - `graph-layout-2d.test.ts`：设计稿 §6.1 的力导向，同样的确定性与预算断言；`layoutRadial` 保留为降级基线，旧测试不动。
        - `graph-quality.test.ts`：`selectGraphMode` 全分支（webgl × reducedMotion × 规模 × urlMode）、档位选择、只降不升、DPR 上限。
        - `graph-contract.test.ts`：`maxNodes` 解析与越界、`nodes.length >= maxNodes` 的截断推断、`failed` → 状态条模型。
      - **组件层不引 jsdom**：状态分支收敛到 `selectGraphMode` / `deriveGraphUiState` 这类纯函数，组件只渲染；渲染结果由浏览器验收脚本按 `window.__graphStats` 与截图覆盖。为几个分支给全仓引一套 DOM 环境不划算。
      - **不写 WebGL 单测**：headless GL 的结论与真实 GPU 无关，只会给出「测试通过但线上掉帧」的假安全感。
      - 预计新增 **6** 个文件约 60–70 项（以 A6 的单测清单为准）。**基线不写死数字**：以冻结当天 `npm test` 的输出为准（2026-11-13 现测 **46 个测试文件 / 675 项：672 过、3 跳过**，其中 1 个文件整体跳过；初版写的「31 文件 / 392 项 → 36 文件 / 450–460」是手抄推算，已过期）。

  15. **验收读数**：扩展 `window.__graphStats = { mode, tier, webgl, nodes, edges, labels, drawCalls, dpr, frames, avgFrameMs, layoutMs, layoutTicks, truncated, rafActive }`，验收脚本只读它，不去猜 DOM。与首页 `__galaxyStats` 同风格但**互不复用**（两个页面各自的生命周期，混用会互相污染读数）。

  16. **不动的东西**：权限（`object:read` / `content:sync`）、账号过滤（ADR-011）、同步与问答的业务语义、`/api/graph/query`、`/api/graph/labels`、`/api/graph/sync` 的请求形状、首页星系与降级链、四套主题机制。**不新增数据库字段、不新增表。**

- **备选方案与取舍**：

  | 决策点 | 方案 | 取舍 |
  |---|---|---|
  | 3D 与 2D 的关系 | **A（采纳）3D 概览 + 2D 阅读，可切换** | 3D 负责「一眼看结构」，2D 负责「读得清」；代价是两套渲染器，靠共享 view-model 压住漂移 |
  | | B：只做 3D | 少一半工作量，但 150 节点下的中文标签、边语义、无障碍都要在 3D 里重新发明，移动端基本不可用 |
  | | C：维持 2D 只做视觉升级 | 成本最低，但使用者要的就是「那个效果」，等于不回答需求 |
  | | D：3D 里内嵌 2D 详情卡，不做整页 2D | 读图时视野被卡片压死；关系列表与路径无从呈现 |
  | 依赖 | **A（采纳）fiber + three 自带 OrbitControls + 自建标签图集** | 增量 57.7KB gzip、10 个传递依赖，可控 |
  | | B：fiber + drei | 拿到现成 `OrbitControls / Html / Line`，代价是 521.5KB 整包、21 个依赖（含 mediapipe、hls.js）、troika 的 CJK 字体问题 |
  | | C：弃 fiber，命令式 three | 少 57.7KB，但要自己写 React 生命周期、resize、dispose、状态同步，约 +1.5 人日且更容易泄漏 |
  | 辉光 | **A（采纳）加法混合光环面片** | 零额外 pass，成本随节点数线性；够「高级」且不会过曝 |
  | | B：postprocessing bloom | 观感最接近 CBM，但每帧一次全屏 RT + 模糊链，中文小字会被糊；多一个依赖与 Zlib 许可 |
  | | C：CSS 光斑叠在 canvas 上 | 相机一动就对不上，直接排除 |
  | 舞台主题 | **A（采纳）固定深空，不随主题** | 一张图四套验收变一套；浅色主题下是「深色终端」观感，边界清楚 |
  | | B：随主题给浅色图谱 | 视觉更统一，但要重定 6 类节点色 × 4 主题 = 24 组对比度，且力导向图在浅底上天然发灰 |
  | 布局 | **A（采纳）确定性 3D 力导向 + anchor 保持** | 可测、可复现、换中心不炸图 |
  | | B：每帧持续模拟（d3-force 式） | 有「活着」的感觉，但 CPU 常驻、与「静谧」和按需渲染冲突，截图基线不稳 |
  | | C：固定球面、不做力导向 | 最稳，但 150 节点均匀铺球面，看不出任何结构 |

- **影响**：
  - 新增：`src/lib/graph-model.ts`、`graph-layout-3d.ts`、`graph-layout-2d.ts`、`graph-quality.ts`、`src/components/graph/graph-scene-3d.tsx`（dynamic、client-only）、`src/components/graph/{node-field,edge-field,label-layer,starfield}.tsx`、`src/workers/graph-layout.worker.ts`、`src/components/graph/graph-stage-2d.tsx`、`scripts/graph-perf.mjs`、6 个测试文件。
  - 重写 / 拆分：`src/components/graph-explorer.tsx`（508 行 → 容器：数据、模式、状态条、详情栏、问答，渲染下沉到两个渲染器）、`src/app/graph/page.tsx`（读 URL `mode / focus / depth`）。
  - 小改：`src/app/api/graph/route.ts`（`maxNodes` 透传 + 校验）、`src/app/globals.css`（`[data-surface="graph"]` 块 + 舞台与浮层）、`scripts/check-theme.mjs`、`scripts/check-contrast.mjs`。
  - 依赖：`+@react-three/fiber@^9.8.2`；`three` 由 `^0.187.0` 改精确 `0.187.0`；不新增其他运行时依赖。
  - 文档：本 ADR、`16_GRAPH_DESIGN.md`（§2「不做 3D」、§14 C1、§6 规模表、§8 性能与降级按本 ADR 改写）、`02_PHASES.md` 新增 Phase 6、`05_CHANGELOG.md`、`06_API.md`（`maxNodes`）、`09_USER_GUIDE.md`（三种视图与切换）。
  - 工期：8–12 人日（调研结论）。拆分建议：view-model + 2D 约 4 人日、3D 场景约 4 人日、联调与验收 2 人日；可并行，但**必须先冻结 `GraphViewModel` 与 `layoutGalaxy3d` 两个接口**（风险 G10）。

- **验收要点**：
  1. `npm run lint` / `typecheck` / `test` / `check:contrast` / `check:theme` 全绿；既有 392 项不回归。
  2. 150 节点 / 450 边、1440×900、`high` 档：`avgFrameMs ≤ 8`（硬件 GPU），`balanced` ≤14；拖拽与缩放无 >100ms 的单帧。
  3. 2000 节点：抽稀到档位预算后静态 ≥30fps、拖拽 ≥20fps、布局 ≤1200ms（Worker）、标签 ≤12、`drawCalls ≤ 8`。
  4. 空闲：停手 2s 后 3 秒内 `frames` 增量为 **0**（`frameloop="demand"` 生效）；切走标签页后同样为 0。
  5. `prefers-reduced-motion: reduce`：`mode="2d"`、页面 canvas 数 0、`rafActive=false`。
  6. 禁用 WebGL：`mode="2d"`、`__graphStats.webgl=false`、控制台无未捕获错误。
  7. 注入 `WEBGL_lose_context` 一次：≤1.5s 恢复且画面与丢失前一致；连续两次：本页回落 2D 并有一句说明。
  8. SSR / 首帧：`/graph` 直出 HTML 不含 `THREE`、不含服务端 canvas；3D chunk 到达前文字与实体列表可读；hydration 无 mismatch。
  9. URL：`?mode=2d&focus=<实体>&depth=2` 刷新后画面一致；浏览器后退回到上一视图；非法 `mode` 回落默认。
  10. 键盘：Tab 可达「切换到 2D / 列表」；2D 内方向键移动焦点、Enter 选中；`aria-live` 播报切换与选中；3D canvas 有 `aria-label`。
  11. 主题：四主题下 `/graph` 舞台截图逐像素一致；`.graph-stage` 子树无主题 token（grep）；`check-contrast` 新增 6 组读数全达标。
  12. 包体：`/graph` 路由首载 JS 增量 ≤120KB gzip（相对当前路由）；`/` 首载增量 ≤2KB（fiber 不进口）；`next build` 产物中 `THREE` 不出现在任何 server chunk。
  13. canvas 审计：全站除 `/`、`/galaxy/poster` 外，只有 `/graph` 允许 1 个 canvas；`/graph` 在 2D 模式下为 0。
  14. 状态：`failed` 非空时工具条可见警示与列表；零内容 / 有对象零实体 / 抽取中 / 图请求失败 / 服务未连接 / 无权限六态各有画面与主行动（设计稿 §7.1）。
  15. 内存：进出 `/graph` 3 次，JS 堆不单调增长；卸载后无残留 rAF 与 `ResizeObserver`。

- **风险**：
  | # | 风险 | 触发点 | 应对 |
  |---|---|---|---|
  | G1 | **体积与首屏**：three 让直接进 `/graph` 的冷启动多 ~265KB gzip | 第 2、10 条 | 3D 全在懒加载 chunk，首帧 DOM 先上；主包不含 fiber；首载 JS 增量设 120KB 硬上限 |
  | G2 | **移动端 GPU 撑不住**，发烫掉电 | 第 8 条 | `low` 档 + 默认 2D + 按需渲染（空闲 0 帧）+ 移动端不提供 3D 入口 |
  | G3 | **标签遮挡**：3D 里实体名互相压住，等于没有标签 | 第 6 条 | 屏幕空间预算 + 矩形碰撞 + 中心 / 选中优先；3D 只保证「看清结构」，读名字是 2D 的职责 |
  | G4 | **布局不稳定**：换中心整图重排，用户失去空间记忆 | 第 5 条 | anchor 保持 + 确定性种子；验收用同一中心连点 5 次，位置集合不变 |
  | G5 | **SSR / hydration**：r3f 不能在服务端渲染 | 第 10 条 | 首帧 DOM + 客户端动态加载；验收 8 检查 server chunk |
  | G6 | **three 版本漂移**：首页与图谱共用一份，minor 升级改 shader 语义 | 第 2 条 | 精确锁 `0.187.0`；升级单独 ADR，两页一起验 |
  | G7 | **fiber 的 peer 上限 `react <19.4`** | 升级 React 时 | 升 React 前先确认 fiber 已支持；`npm ls react` 作为验收项 |
  | G8 | **两套渲染器漂移**：2D 改了形状映射，3D 没改 | 第 4 条 | 映射只在 `graph-model.ts`；渲染器内禁止出现类型字面量（grep 断言）；截图基线成对更新 |
  | G9 | **自建 SDF 着色器与纹理图集是长期负担**，作者离开后没人敢改 | 第 6 条 | 参数全进配置对象、着色器集中一个文件、留对照截图；不追求与 CBM 同款，够用即止 |
  | G10 | **工期 8–12 人日与并行人手**：使用者已提出「工程师不够就再建一个 coder 并行」 | 影响章节 | 按 view-model / 2D 与 3D 场景两条线切分，**接口先冻结**（`GraphViewModel`、`layoutGalaxy3d`）；否则并行只会产出两套映射 |
  | G11 | **「借鉴」滑向「复制」**，把 CBM 的代码符号概念带进来 | 第 3 条 | 复制零行；若必须复制，MIT 头 + `THIRD_PARTY_NOTICES.md` + ADR 评审 |
  | G12 | **`/graph` 目前没有错误边界**（ADR-016 风险 R10 遗留） | 页面改版时 | 本次一并补 `src/app/graph/error.tsx`；否则词表读失败仍是 Next 默认错误页 |

- **影响范围**：01_ARCHITECTURE、02_PHASES（新增 Phase 6）、05_CHANGELOG、06_API（`maxNodes`）、09_USER_GUIDE、13_DESIGN_V3（Designer 同步）、16_GRAPH_DESIGN（按本 ADR 改写 §2 / §6 / §8 / §14）

### 附录 A：实现契约（2026-11-12，双线并行冻结件）

> 目的：第 4 条只说了「共用一个 view-model」，不足以让两个人同时开工。本附录把三个共享件（`GraphViewModel`、`layoutGalaxy3d`、高亮 selector）的形状钉成可编译的契约，A/B 两线的文件边界钉成可 review 的清单。
>
> **冻结语义**：本附录里的类型、函数签名、字段名、排序规则、文件归属，**从分线那一刻起视为已冻结**。任何一条要改，必须两线双方 review、同一天由同一个提交完成，并在文末「变更记录」加一行。新增可选字段也算变更（它会让另一线漏读），不许「反正可选，我先加」。
>
> 与任务书的一处偏离：任务书要求 view-model 的 node 带 `x / y / z`，本附录**把坐标移出 view-model**。理由见 A1，这不是省略，是修正。

#### A1. 分层：view-model 不带坐标，坐标属于各自布局的产物

1. **两个渲染器有两份坐标，只有一份数据。** 3D 用 `layoutGalaxy3d` 的产物，2D 用 `graph-layout-2d.ts` 的产物。坐标若写进 `GraphNode`，两个布局函数就要往同一个共享对象里写，谁后写谁生效——切一次视图就互相覆盖，且「2D 降级」反而依赖 3D 布局跑过。
2. **传输形态是 `Float32Array`。** Worker 结构化克隆一条连续的二进制、`BufferAttribute` 直接零拷贝接管；写进对象属性就要在两边各做一次「对象 ↔ 数组」转换，2000 节点上是白送的 GC 压力与错位 bug。
3. **缓存语义不同。** view-model 的缓存键是节点 id 集合哈希，布局的缓存键还带画布尺寸与布局版本号。拆开后 view-model 能跨布局版本复用，布局能单独重算。

坐标的等价物：`GalaxyLayoutResult.positions`（xyz 交错）+ `indexById`（id → 顶点序号）。**渲染器不构造「带坐标的节点对象数组」**，按索引读。

#### A2. `GraphViewModel` 精确形状

```ts
// src/lib/graph-model.ts —— 只有这个文件认识 LightRAG 的字段名
import type { LightragEdge, LightragNode, LightragSubgraph } from "@/server/adapters/lightrag/client";

export type GraphEntityType = "concept" | "person" | "org" | "work" | "method" | "other";
export type GraphNodeShape =
  | "circle" | "double-ring" | "round-square" | "diamond" | "hexagon" | "dot";
export type GraphColorToken =
  | "--graph-node-concept" | "--graph-node-person" | "--graph-node-org"
  | "--graph-node-work" | "--graph-node-method" | "--graph-node-other";
export type NodeSizeTier = "s" | "m" | "l" | "xl";
export type GraphHop = 1 | 2 | 3;

export interface GraphNode {
  /** LightRAG 的 node.id。LightRAG 用实体名作 id，所以它同时是稳定键与展示名。 */
  readonly id: string;
  /** 完整名，= id.trim()，不截断；详情栏、列表、aria-label 用这个。 */
  readonly label: string;
  /** 屏幕标签用，按码点截断：中心 12 字 / 其余 10 字，超出加「…」。 */
  readonly shortLabel: string;
  /** 映射后的六大类，认不出落 other。 */
  readonly type: GraphEntityType;
  /** LightRAG 原始 entity_type 文本：只在详情栏展示，不参与任何逻辑与样式。 */
  readonly rawType: string;
  readonly shape: GraphNodeShape;
  /** 只给 token 名，不给色值：2D 与 3D 各自读同一个 CSS 变量。 */
  readonly colorToken: GraphColorToken;
  /** 去重后的边条数（自环与悬空边不计）。 */
  readonly degree: number;
  readonly hop: GraphHop;
  readonly size: NodeSizeTier;
  readonly flags: {
    /** 本次请求的中心实体：每张图恰好 1 个；中心不在返回集合里时为 0 个。 */
    readonly isCenter: boolean;
    /** degree === 0，ADR-011 过滤后的孤立点。 */
    readonly isOrphan: boolean;
    /** BFS 从中心到不了（碎图）。这类节点 hop 记 3，布局放最外环。 */
    readonly isUnreachable: boolean;
    /** description 为空，详情栏要出空态文案。 */
    readonly hasDescription: boolean;
  };
}

export interface GraphEdge {
  /** 稳定键：排序后的端点对 + 关系名，见 A2 规则 9。抽稀、单测、React key 都用它。 */
  readonly id: string;
  readonly source: string;
  readonly target: string;
  /** 关系名（派生，见 A2 规则 5）。 */
  readonly type: string;
  /** 关系原文，详情栏显示，不截断。 */
  readonly description: string;
  /** 平行关系条数（≥1）。**不是语义强度**，只用于排序与线宽分档。 */
  readonly weight: number;
  /** v1 恒为 "none"：LightRAG 的 source/target 是抽取方向，不是语义方向。 */
  readonly direction: "none";
  readonly hop: 1 | 2;
  /** hop === 1 或 weight >= 2。 */
  readonly strong: boolean;
  readonly colorToken: "--graph-edge" | "--graph-edge-strong";
}

export interface GraphFailure {
  readonly objectId: string;
  readonly error: string;
}

export interface GraphMeta {
  readonly center: string;
  readonly depth: GraphHop;
  /** 过滤后的节点数（= nodes.length，冗余一份给状态条）。 */
  readonly total: number;
  /** 本次请求的 maxNodes；截断推断要用它，所以必须留在 meta 里。 */
  readonly requestMaxNodes: number;
  /** 推断值，见 A5.3。 */
  readonly truncated: boolean;
  readonly truncatedSource: "inferred" | "server";
  /** 来自 /api/graph/status；未请求或请求失败时为空数组。 */
  readonly failed: readonly GraphFailure[];
  /** 状态接口没有时间戳，v1 恒为 null；有值才显示。 */
  readonly lastSync: string | null;
  /** 丢掉的边，只用于调试与单测，界面上不显示。 */
  readonly dropped: { readonly selfLoops: number; readonly danglingEdges: number; readonly nameless: number };
  /** 两个请求各自的成败，状态条据此区分「图失败」与「状态失败」。 */
  readonly sources: { readonly graph: "ok" | "error"; readonly status: "ok" | "error" | "skipped" };
}

export interface GraphViewModel {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  /** id → nodes 下标，build 时建好一次，渲染器不许自己再建。 */
  readonly nodeIndex: ReadonlyMap<string, number>;
  readonly meta: GraphMeta;
  /** 布局缓存键与截图基线都带它。 */
  readonly modelVersion: number; // v1 = 1
}

export interface GraphBuildInput {
  subgraph: LightragSubgraph;
  /** 状态接口的结果；没拿到就传 null，meta.sources.status 记 skipped。 */
  status: GraphStatus | null;
  center: string;
  depth: GraphHop;
  maxNodes: number;
}

export function buildGraphViewModel(input: GraphBuildInput): GraphViewModel;
```

**生成规则（`buildGraphViewModel` 内部，不许挪到渲染器）：**

| # | 规则 |
|---|---|
| 1 | 纯函数：无 IO、无 `Date`、无 `Math.random`、无 `performance`。同输入 → 输出逐字段相等（`nodeIndex` 用 `Object.fromEntries` 比对）。不修改入参。 |
| 2 | 节点：`id = node.id`，`label = id.trim()`；trim 后为空的丢弃并计入 `dropped.nameless`。同 id 只保留首个（按输入顺序）。 |
| 3 | 类型映射：**只做小写关键词匹配，不猜语义**。`person\|人物\|人` → person；`organi[sz]ation\|org\|组织\|机构\|公司` → org；`work\|作品\|资产\|asset\|content` → work；`method\|process\|方法\|流程\|步骤\|技术` → method；`concept\|概念\|理论\|主题\|topic` → concept；其余（含空、中文不认识、`geo\|location\|place` 暂无对应）→ other。表放常量 `ENTITY_RULES`，顺序敏感（先匹配先赢）。 |
| 4 | 形状与颜色：常量表 `ENTITY_STYLE: Record<GraphEntityType, { shape; colorToken; labelZh }>`，颜色值在设计稿 §4.4（概念 `#E9C08A`／人物 `#A99BC1`／组织 `#B08A6A`／作品·资产 `#8FA6B8`／方法·流程 `#9DB39A`／其他 `#7C7385`，对 `--graph-canvas` ≥4.5:1）。**组件里出现任何类型名或色值字面量都算违约**（grep 断言）。 |
| 5 | 关系名 `edge.type`：`LightragEdge` 只有 `description`，没有关系字段。派生规则按序取第一个命中的：`description` 里 `<SEP>` 分隔段的第一个词 → 首行前 12 个字符（去掉首尾引号）→ `"相关"`。规则集中在 `deriveRelationLabel()`，单测按真实样本校准；校准只改函数体，不改契约。 |
| 6 | 去重：同一排序后端点对 + 同一 `type` 合并为一条边，`weight` 累加（1 + 平行条数）。`source === target` 丢弃计入 `dropped.selfLoops`；端点不在 `nodeIndex` 里丢弃计入 `dropped.danglingEdges`（碎图常态，不许抛错）。 |
| 7 | `degree`：去重后边集合的两端各 +1。**不用 description 长度、不用文件数冒充重要性。** |
| 8 | `size`：固定分档，闭合区间：`0–1 → s`、`2–4 → m`、`5–9 → l`、`10+ → xl`（设计稿 §4.4 已定，与分位数无关，所以同一节点在不同视图里档位稳定）。 |
| 9 | 边 id：`${[source, target].sort().join("\u0001")}${"\u0001"}${type}`。用不可打印分隔符（U+0001），避免实体名里出现竖线造成键碰撞。 |
| 10 | **排序是契约的一部分**：`nodes` 按 `(hop 升序, degree 降序, id 升序)`；`edges` 按 `(weight 降序, id 升序)`。抽稀保留顺序、draw 顺序、截图基线、单测逐字节比对全都依赖它，A/B 都不许自行重排。 |
| 11 | `hop`：从 `center` 做 BFS（只走 `hop ≤ depth`），不可达节点记 `hop = 3` 且 `flags.isUnreachable = true`；`center` 不在集合里时所有 `isCenter = false`，不抛错。 |

**A2.1 舞台颜色 token（v1 冻结 12 名）**

只在 `[data-surface="graph"]` 块内定义，**不进主题块、不进 ADR-021 的 129 名契约**。值为设计稿现值，12 名已全部定稿（2026-11-12）：

| token | 用途 | 值 |
|---|---|---|
| `--graph-canvas` | 舞台底色 / 雾色 | `#050408` |
| `--graph-node-concept` | 概念 | `#E9C08A` |
| `--graph-node-person` | 人物 | `#A99BC1` |
| `--graph-node-org` | 组织 | `#B08A6A` |
| `--graph-node-work` | 作品 / 资产 | `#8FA6B8` |
| `--graph-node-method` | 方法 / 流程 | `#9DB39A` |
| `--graph-node-other` | 其他 | `#7C7385` |
| `--graph-node-disk` | 节点底盘 | `#0E0C13` |
| `--graph-core` | 星核 / 选中暖白光 | `#F6E3C6` |
| `--graph-edge` | 默认边 | `rgb(243 239 231 / 14%)` |
| `--graph-edge-strong` | 结构边 | 同上，不透明度 20%（v1 与 `--graph-edge` 同色，只差不透明度） |
| `--graph-accent` | 选中环 / 路径 / 键盘焦点 / 高亮 | `#F6E3C6`（已定稿，见 A8；与 `--graph-core` 同值但语义不同——core 是星核自发光，accent 是选中态，两处由一个来源定值） |

光晕色由 `--graph-accent` 派生，不单独定义；`check-theme.mjs` 的字面量白名单加 graph 块，`check-contrast.mjs` 新增 6 组节点色对 `--graph-canvas`。

2D 子树若要不同的底色或更强的边（设计稿 §5.2 沿用的是 v1 数值），在 `[data-surface="graph"][data-mode="2d"]` 上**覆盖同名 token**（如 `--graph-canvas`、`--graph-edge`），不新增第 13 个名字、更不在组件里写字面量——A7 禁止条款 4 对两线都生效。

#### A3. `layoutGalaxy3d`：签名与约束

```ts
// src/lib/graph-layout-3d.ts —— 纯数学，不 import three、不 import React
export interface GalaxyLayoutOptions {
  /** 只用于缓存与基线命名，**不作随机源**：随机源只有 hash(id)，否则换中心全图重排。 */
  seedKey: string;
  /** 上一版布局里仍存在的节点 ⇒ 坐标；换中心时优先保持。 */
  anchors?: Readonly<Record<string, readonly [number, number, number]>>;
  /** 松弛步数上限。整数、固定 → 结果与机器快慢无关。默认按节点数分档（见下表）。 */
  maxTicks?: number;
  /** 安全阀：仅 Worker 包装层用；超时返回当前解并置 truncated。 */
  deadlineMs?: number;
}

export interface GalaxyLayoutResult {
  /** 长度 = nodes.length × 3，xyz 交错。 */
  readonly positions: Float32Array;
  /** id → 顶点序号。 */
  readonly indexById: ReadonlyMap<string, number>;
  /** 序号 → id，Worker 传输用（Map 虽可克隆，仍保留一份便于序列化与调试）。 */
  readonly ids: readonly string[];
  /** 每节点包围半径，视锥/标签剔除用。 */
  readonly radius: Float32Array;
  readonly bounds: { readonly center: readonly [number, number, number]; readonly radius: number };
  readonly ticks: number;
  /** 安全阀触发（deadline 到）或 >2000 节点降级布局时为 true。 */
  readonly truncated: boolean;
  readonly layoutMs: number;
}

export function layoutGalaxy3d(
  view: GraphViewModel,
  options: GalaxyLayoutOptions,
): GalaxyLayoutResult;
```

| 约束 | 口径 |
|---|---|
| 确定性 | 固定 `maxTicks`、**不传 `deadlineMs`** 时，同 `view` + 同 `anchors` → `positions` 逐字节相等（单测断言）。不读时钟、不读 rAF、不读 `devicePixelRatio`；`layoutMs` 与 deadline 判断只决定 `truncated` 和 `layoutMs`，不进坐标。**截图基线 / 确定性单测必须走这条路径**（见「两个时钟」）。 |
| 播种 | 设计稿 §4.3 的三层盘（世界单位，与相机 260–1100 同一坐标空间）：星核原点，1/2/3 跳 `r = 85 / 150 / 210`，垂向抖动 `±10 / ±22 / ±32`，角度按 `360°/n` 均分 + `hash(id)` 抖动 `±0.06rad`。**不可达节点（BFS 到不了）放 `r = 340` 外环，垂向抖动沿用第三层的 `±32`**，角度仍按 `360°/n` 均分 + 同一 `hash(id)` 抖动。**盘面是播种，不是最终解。** |
| 松弛 | ADR-022 第 5 条：边弹簧 + 节点斥力（≤300 节点 O(n²)，>300 网格哈希）+ 径向约束 + 碰撞；固定步长、按 id 排序迭代。**只播种不松弛 = 150 节点也看不出结构；只松弛不盘面 = 每次形状都漂。** |
| 星核 | 星核**固定在原点**（`pinned = 1`），弹簧、斥力、径向约束都不移动它；`anchors` **不覆盖星核**（`centerIndex` 跳过 anchor 读取）。换中心时旧星核让位：它回到普通节点，按自己的 hop 层重新播种，新中心占原点。星核的位置不因是否传了 `anchors` 而变。 |
| anchor | 语义是「上一版布局里仍存在的节点坐标」。**anchor 节点完全钉住（`pinned = 2`）**：首步落在 anchor 坐标，此后每个 tick 都不更新其位置——**不是「锚点以半力参与松弛」**。只有完全固定才能满足验收第 4 条「同一中心连点 5 次、位置集合不变」：锚点一旦参与移动，每次调用都从同一点再漂一点，第二次起就对不上。为减轻自由端点被硬锚点拽出的抖动，与 pinned 端点相连的弹簧对**自由端**施加的力减半，锚点自身不动。新节点（自己没有 anchor、有 anchor 邻居）在邻居质心外 `46` 世界单位播种（垂向 `±12`），再交给松弛。**如实记录两个副作用**：① 共有节点被冻结在上一版，图结构变化后这一片不再松弛，局部可能显得过挤或过疏；② 新节点从 anchor 邻居质心外 46 单位起步，锚点密集处会聚在锚点附近，靠碰撞项推开，必要时才由调用方调整 anchor 集合。 |
| 预算与停止 | Worker 内每个 tick 间隙检查 `deadlineMs`；到点即以当前解返回、`truncated = true`。默认 `maxTicks` 按节点数分档：≤150 → 80、151–600 → 150、601–2000 → 220。 |
| 取消 | **队列丢弃语义**：布局是同步循环，Worker 的事件循环在整段布局期间不派发新消息，`{ type: "cancel" }` **物理上不可能落在布局进行中**，只可能在两次 `layout` 之间被读到。落地口径：请求先进 **one-slot 队列**，由一次宏任务 flush；flush 之前到达的 `cancel`（或更新的 `layout`）丢弃**尚未开始**的那条，并回一条 `{ type: "cancelled" }`（v1.4 补，见「Worker 协议」）。**运行中的任务由 Worker 自带的 400ms `deadlineMs` 兜底**（到点以当前解返回并置 `truncated`）。**不承诺 cancel 能中断运行中的布局**——旧表述「cancel 可中断运行中布局」作废。库函数的 `shouldStop` 选项保留（`layoutGalaxy3dControlled` 在 deadline 让出的 tick 间隙读一次），**Worker 包装层不接线它**（同步循环里读不到消息，接了也没有效果）；两处都不得据此对外声称具备真中断。 |
| 两个时钟 | **生产口径**：Worker 自己默认 `deadlineMs = 400`，**不依赖调用方传参**（调用方漏传也必须受 400ms 约束）；库函数 `layoutGalaxy3d` 本身不设默认 deadline，`deadlineMs` 只由 Worker 包装层给。ADR-022 第 5 条的「≤400ms」是 Worker 内 tick 预算（超了即 `truncated`）；验收第 3 条的「≤1200ms」是端到端（含序列化、调度、首帧）。**两者不可互校**：400ms 是内部安全阀，1200ms 是用户可感时延。**确定性与截图基线走另一条路**：固定 `maxTicks`、**不传 `deadlineMs`**；否则同输入在不同机器 / 不同负载下会在不同 tick 被截断，`positions` 不可能逐字节相等。 |
| 规模 | ≤300 同步算（≤16ms）；301–2000 进 `src/workers/graph-layout.worker.ts`；>2000 不布局，抽稀到档位上限后再算，并 `truncated = true`。 |
| 缓存键 | `centerId + depth + 节点 id 集合哈希 + 画布尺寸档 + layoutVersion`（`layoutVersion` 只在算法改动时 bump，bump 必须同时更新截图基线）。 |
| Worker 协议 | 入站 `postMessage({ type: "layout", view, options })`（进 one-slot 队列，一次宏任务后 flush）/ `{ type: "cancel" }`（丢弃尚未开始的那条）。出站**每条请求最多一条终态回复**：`{ type: "done", result }` / `{ type: "error", message }` / `{ type: "cancelled" }`——`cancelled` 表示该请求在开始前被 `cancel` 或更新的 `layout` 顶掉（v1.4 补）。**客户端收到 `cancelled` 直接忽略、不重试、不当作失败**，只采纳最后一条 `done`；400ms tick 预算仍由 Worker 自己注入与兜底，不因多这一条回执而改变。Worker 不许 import React / three / 任何 `@/components`。 |

**v1.3 措辞对齐（2026-11-13）**：上面 anchor / 星核 / 不可达抖动 / 预算与停止 / 取消 / 两个时钟六行按**已落地实现**写死，`layoutGalaxy3d` 的签名与返回值不变，冻结继续有效。若以后要让 anchor 参与松弛，必须先有满足「连点 5 次位置集合不变」的验收用例，再改本节——不允许先改代码后补 ADR。

**A3.1 `SIZE_WORLD_RADIUS`：节点四档世界半径（2026-11-13 冻结，v1.2 补）**

```ts
// src/lib/graph-layout-3d.ts 导出；layoutGalaxy3d 内部即用它填充 result.radius
export const SIZE_WORLD_RADIUS: Readonly<Record<NodeSizeTier, number>> = {
  s: 1.9,
  m: 2.5,
  l: 3.3,
  xl: 4.4,
};
```

| 项 | 口径 |
|---|---|
| 值 | `s / m / l / xl → 1.9 / 2.5 / 3.3 / 4.4`（设计稿 §4.4，**世界单位**；与三层盘的 85 / 150 / 210、相机 260–1100 同一坐标空间） |
| 谁算 | **只有 `layoutGalaxy3d`**：`result.radius[i] = SIZE_WORLD_RADIUS[node.size]`，序号由 `indexById` 给。星核 `r = 5.4`、选中 `×1.15`、光晕 `3.2×` 是纯视觉，留在 B 的渲染层，不进布局 |
| 谁读 | 3D 渲染层只读 `result.radius`，**不许自己再拿 `node.size` 查一次表**——两处查表就是两份真值，改一档必然漏一处 |
| 2D 不共用 | 2D 半径是 `clamp(5 + 3.1 × √degree, 5, 20)`（设计稿 §5.2，屏幕像素，随度数连续），与本表**不是一套**。并存是有意的：3D 要稳定的四档世界半径（透视与相机距离再缩放），2D 要随度数连续。**不许「顺手统一」**——统一任何一边，另一边的截图基线全部作废 |
| 变化来源 | `size` 只在 `graph-model.ts` 由 `degree` 分档（0–1 / 2–4 / 5–9 / 10+，A2 规则 8）；布局与渲染都不许重新分档 |

**A3.2 相机机位与节点视觉尺寸（2026-11-13 B2 实测，v1.4 补）**

| 项 | 口径 |
|---|---|
| 机位 | `CAMERA_POSITION = [0, 142, 550]`（世界单位），`fov 45 / near 1 / far 4000`。B2 原实现为 `[0, 160, 620]`——v1.3 附录并没有钉过机位，那个值只存在于 B 线实现与 §14 运行日志里；实测星群亮部包围盒只占画面 **~66% × 70%**，低于验收要点 2 的 75–85%，于是沿同一条视线方向推近 **1.13 倍**（620 → 550，仰角不变）。现测 **76.0% × 80.8%** |
| 不动的部分 | **相机目标仍是原点**（`controls.target = (0,0,0)`），自转组的旋转中心也在原点。三层盘 `r = 85 / 150 / 210`、垂向抖动 `±10 / ±22 / ±32`、不可达 `r = 340`、`SIZE_WORLD_RADIUS` 的 1.9–4.4 **全是世界单位，一个都没改**。机位是渲染层常数：不进布局、不进 view-model、不影响 2D、不影响缓存键与 `layoutVersion` |
| 控制器边界（v1.5 核对） | `controls.minDistance = 260`、`controls.maxDistance = 1100`，与 A3.1 的「相机 260–1100」同一口径，代码一致。**`minDistance` 中途曾被改成 120，v1.5 已改回 260**：120 小于三层盘外圈半径 210，相机推近到该距离就已落进盘面内部，节点投影会随距离急剧放大、失去星群构图；260 与 A3.1 的「260–1100」是同一个数，改这个值时请连同本行与 A3.1 一起改，不要只动代码 |
| 节点视觉尺寸 | `NODE_SIZE_SCALE = 1.6`：渲染半径 = `visualRadius(result.radius[i]) = result.radius[i] × 1.6`（星核先取 `max(base, 5.4)`，选中再 `×1.15`）。理由：布局给的 1.9–4.4 在 1440×900 下投影只有 1.7–3.9px，SDF 六种形状分不出来；×1.6 后普通节点约 2.7–4.6px、星核约 7.5px |
| 选中环 / 光晕 / 边 | 选中环 quad = 视觉半径 **×1.7**，环带画在 quad 的 `0.84` 半径处，宽度按屏幕导数抗锯齿（约 1–2px，不随节点缩放变粗）；光晕 quad = 节点半径 **×3.2**，不透明度选中 / 中心 **0.22**、枢纽 0.08；边三组：accent **2.2px / 0.92**、strong **1.25px / `--graph-edge-strong` 的不透明度**、默认 1px / `--graph-edge` |
| 归属 | 以上全是 B 线渲染常数（`src/lib/graph-render.ts` 导出的 `NODE_SIZE_SCALE / CORE_WORLD_RADIUS / SELECTED_SCALE / HALO_SCALE`，加 `node-field.tsx` / `edge-field.tsx` 里的局部常量），**不是模型数据、也不是布局参数**：`graph-model.ts` 不出现任何像素值，`layoutGalaxy3d` 的 `radius` 保持世界单位。改这些值**不需要动三个冻结件**，但会让 3D 截图基线过期，必须与基线成对更新（A7「合并与回滚」） |
| 2D 不适用 | 2D 半径仍是 `clamp(5 + 3.1 × √degree, 5, 20)` 屏幕像素；`NODE_SIZE_SCALE` 只在 3D 渲染层生效，与 A3.1 的「不许顺手统一」同一口径 |

#### A4. 2D 与 3D 的共享边界：选中、邻域、路径只算一次

```ts
// src/lib/graph-selectors.ts
export interface GraphSelection {
  /** URL ?focus=，2D 的圆心、3D 的取景中心；与「选中」是两件事。 */
  readonly focusId: string | null;
  readonly selectedId: string | null;
  readonly hoverId: string | null;
  /** 「查看路径」的目标端点；null 表示不显示路径。 */
  readonly pathTo: string | null;
}

export interface GraphHighlight {
  /** 需要点亮的节点（选中 + 1 跳邻域 + 路径）。 */
  readonly nodes: ReadonlySet<string>;
  readonly edges: ReadonlySet<string>;
  /** 其余节点降不透明度；空集表示不降（无选中时）。 */
  readonly dimmed: ReadonlySet<string>;
  /** 需要压暗的**边**（= 全部边 − `edges`）；同样只在选中时非空。 */
  readonly dimmedEdges: ReadonlySet<string>;
  /** 路径的节点序列，含两端；无路径为 null。 */
  readonly path: readonly string[] | null;
}

export function selectGraphHighlight(view: GraphViewModel, sel: GraphSelection): GraphHighlight;
export function findShortestPath(view: GraphViewModel, fromId: string, toId: string): string[] | null;
```

- 三个渲染器（3D / 2D / 列表）**只消费 `GraphHighlight`**，不许自己算邻域、不许自己算路径。两边各写一遍 BFS，就是两份真值——这是本附录要防的第一件事。压暗同理：节点的 `dimmed` 与边的 `dimmedEdges` 都在这里算好，渲染器**不许自己求「全部边 − 高亮边」的补集**——补集看着只有一行，但 2D 与 3D 各写一遍，就会在平行边合并、悬空边、`weight > 1` 的边上分叉。
- `GraphSelection` **不进 view-model**：选中是视图态，写进模型会让「点一下」变成模型失效、布局缓存 miss、整图重排。
- 数据流单向：组件只往上抛意图（`GraphIntent = "select" | "focus" | "hover" | "toggle-mode" | "change-depth"`），状态由容器改写 URL，再作为 props 下来。渲染器不持有模型之外的图状态。
- 性能：`selectGraphHighlight` 在 ≤600 节点上是一条 BFS + 一次集合构造，登录后每帧调用也够用；**不要顺手加 memo 依赖整张 view 对象**（引用稳定性不保证），要 memo 就 memo 在 `view.modelVersion + sel` 上。

#### A5. 数据契约

**A5.1 `GET /api/graph` 增加 `maxNodes`**

| 项 | 规格 |
|---|---|
| 参数 | `maxNodes`，可选，整数 **50–600**，缺省 150 |
| 校验 | 非整数 / 越界 → `ValidationError`，与 `depth` 同风格（`{ field: "maxNodes" }`），走 `respond.ts` 既有 `{ error: { code, message } }` |
| 实现位置 | 只改 `src/app/api/graph/route.ts` 的解析与服务层一处校验；`GraphGateway`（`graph-service.ts:399` 的 `options.maxNodes ?? 150`）不动 |
| 副作用 | 无。`depth` 与 `label` 的既有语义不变 |

**A5.2 两个请求、一个模型**

`/api/graph` 返回的是裸 `{ nodes, edges }`，**没有任何 meta**；`failed` 与 `lastSync` 来自 `/api/graph/status`。所以 `buildGraphViewModel` 的输入是 `(subgraph, status | null)`，容器负责并发取两个接口，任一个失败都仍要能构图：

| 情况 | 行为 |
|---|---|
| graph ok + status ok | 正常；`sources = { graph: "ok", status: "ok" }` |
| graph ok + status 失败 | 图照常显示；状态条只显示「构图进度暂不可用」，**不阻塞**；`sources.status = "error"` |
| graph 失败 | 整页错误态（走 `error.tsx` / 页内错误分支），不构造空图 |
| `status.failed` 非空 | 工具条警示 chip + 可展开列表，2D / 3D / 列表三视图共用同一个状态条组件 |

`GraphFailure` 只有 `{ objectId, error }`，**没有 title**。v1 显示 `objectId` 前 8 位 + 错误原文；加 title 需要后端 join 对象表，属于 06_API 的独立待办，本期不做、不许前端自己发 N 个请求去凑。

**A5.3 截断推断（单向，只能漏报不能误报）**

```ts
truncated = receivedNodeCount >= requestMaxNodes;   // received = 服务端过滤后返回的 nodes.length
truncatedSource = "inferred";
```

- 必须写成**反向不成立**：`nodes.length < maxNodes` **不代表没截断**——ADR-011 的账号过滤发生在截断之后，先取 150 再按归属筛，返回 40 个也可能是被截断的。
- 因此这句只用于文案「可能只显示了最近 N 个实体」，不能用于按钮禁用、不能用于「已全部加载」的断言。
- 唯一正确解是后端返回 `truncated: boolean`；届时只改 `truncatedSource = "server"`，界面不动。这条写进 06_API 待办。

**A5.4 不变的部分**：`depth` 1–3、`label` ≤100、错误体形状、`/api/graph/sync` 与 `/api/graph/query` 的请求形状全部不动；按对象重试（`{ objectIds? }`）仍是**缓议**，不进本期。

#### A6. 单测清单（node 环境，纯函数；不引 jsdom、不测 WebGL）

| 文件 | 必测项 |
|---|---|
| `tests/lib/graph-model.test.ts` | 六类映射 + 未知类型 + 大小写 + 中文类型名 + 空 `entity_type`；`entity_type` 里带空格/全角；`shortLabel` 中文 12/10 字、英文、超长、纯 emoji；`degree` 与自环/悬空边的 `dropped` 计数；`size` 三个档界的节点（1/2/4/5/9/10）；排序（hop/degree/id）逐项；同 id 去重；`center` 不在集合里不抛错；纯函数不 mutate 入参（`Object.freeze` 断言）；`meta.total / requestMaxNodes / sources` 组合 |
| `tests/lib/graph-contract.test.ts` | `maxNodes` 解析：缺省 150、边界 50/600、49/601、`"abc"`、`"2.5"`、空串；`nodes.length >= maxNodes` 的截断推断（含「小于也不代表未截断」的反证用例）；`failed` → 状态条模型（0 / 1 / 多条、错误原文保留）；status 为 null 时的降级 |
| `tests/lib/graph-layout-3d.test.ts` | 同输入同输出（两次调用 `positions` 逐字节相等）；中心在原点；1/2/3 跳半径单调；无 `NaN` / `Infinity`；最小间距；`anchors` 保持（同一中心连算 5 次位置集合不变；换中心时共有节点位移 < 阈值）；`maxTicks` 上限触发 `ticks` 截断；空图 / 单节点 / 全不可达碎图；`indexById` 与 `ids` 互逆 |
| `tests/lib/graph-layout-2d.test.ts` | 设计稿 §6 的力导向：确定性、预算、边界钳制；`layoutRadial` 既有用例不动 |
| `tests/lib/graph-render.test.ts`（B 线，v1.4 补登记） | 渲染层里那批**不碰 WebGL** 的纯函数：色值解析与 sRGB → 线性、六种形状的 SDF 序号、边三组拆分（accent / strong / base，组内保 view 顺序）、锚点推断、标签优先级与档位上限（12 / 24 / 40）、屏幕空间避让（高优先占位、forced 夹回视口、普通标签内移或丢弃）、布局缓存键（顺序无关 / 换中心换键 / 带算法版本）与 Worker 阈值、`anchors` 透传、视觉半径缩放（星核抬到 5.4 再 ×1.6、选中 ×1.15）、星场确定性、图集打包 |
| `tests/lib/graph-quality.test.ts` | `selectGraphMode` 全组合（webgl × reducedMotion × nodeCount × urlMode）；档位选择；只降不升；DPR 上限 |
| `tests/lib/graph-selectors.test.ts` | 邻域集合（0/1/2 跳）、`dimmed` / `dimmedEdges` 与空集（含「全部边 − 高亮边」的补集断言，平行边与悬空边各一例）、`findShortestPath` 命中/无路径/自反/端点不存在、选中不进模型 |

- 组件层只测**降级分支**：`selectGraphMode` 与 `deriveGraphUiState` 是纯函数，分支在单测里覆盖；组件本身的可见结果由浏览器验收脚本按 `window.__graphStats` 与截图覆盖。为几个分支给全仓引一套 DOM 环境不划算。
- **不写 WebGL 单测**：headless GL 的结论与真实 GPU 无关，只会给出「测试通过但线上掉帧」的假安全感。
- 预计新增 6 个纯函数文件约 60–70 项（B 线渲染层的 `graph-render.test.ts` 另计，v1.4 登记）。**基线以冻结当天现测为准**（2026-11-13 实测 **46 个测试文件 / 675 项：672 过、3 跳过**；`vitest` 的 `Test Files 45 passed | 1 skipped (46)` 与 `Tests 672 passed | 3 skipped (675)`）。**本机必须 `vitest run --maxWorkers=2`**：默认 worker 池在这台机器上会起 5 个测试进程并报 JS heap OOM，降到 2 worker 全绿——这是机器内存压力，不是用例问题，但写进基线口径，免得下一个人以为测试自己不稳。附录早稿的「31 文件 / 392 项 → 37 文件 / 455–465 项」是手抄推算，不再引用。A 线冻结提交时把当次 `npm test` 的文件数 / 用例数写进 `05_CHANGELOG`，不写进本附录。

#### A7. 并行分线与文件边界

**分线顺序**：A 线第 1 天先单独落三个冻结件（`graph-model.ts`、`graph-quality.ts`、`graph-selectors.ts`）+ 对应单测，`npm test` 绿后**接口冻结**（本附录即在此时生效），之后 A/B 并行。

| 归属 | 文件 | 说明 |
|---|---|---|
| **冻结件**（先落，之后只读） | `src/lib/graph-model.ts`、`src/lib/graph-quality.ts`、`src/lib/graph-selectors.ts` | 三个文件的类型与签名 = 本附录 A2 / A4；改动走冻结规则 |
| **A 线**：view-model + 2D + 容器 | `src/lib/graph-layout-2d.ts`、`src/components/graph/graph-stage-2d.tsx`、`src/components/graph-explorer.tsx`、`src/app/graph/page.tsx`、`src/app/graph/error.tsx`、`src/app/globals.css`（`[data-surface="graph"]` 块）、`src/app/api/graph/route.ts`（`maxNodes`）、`scripts/check-theme.mjs`、`scripts/check-contrast.mjs` | A 独占 `globals.css`；A 负责 `package.json`（加 fiber、`three` 锁精确版本） |
| **B 线**：3D 场景 | `src/lib/graph-layout-3d.ts`、`src/workers/graph-layout.worker.ts`、`src/components/graph/graph-scene-3d.tsx`、`src/components/graph/{node-field,edge-field,label-layer,starfield}.tsx`、`scripts/graph-perf.mjs` | **B 不写任何 CSS**（3D 的视觉全在 WebGL 里，舞台外框归 A） |
| 共用只读 | `package.json` / lockfile、`src/components/graph/types.ts`（若需要，只有类型再导出） | B 不跑 `npm install`；要新依赖先提 A，由 A 加 |

**禁止条款（review 时逐条核）**

1. **B 线不得修改** `graph-model.ts`、`graph-quality.ts`、`graph-selectors.ts`、`graph-explorer.tsx`、`globals.css`、`src/app/graph/*`、`src/app/api/graph/*`。
2. **A 线不得修改** `graph-layout-3d.ts`、`src/workers/*`、`src/components/graph/graph-scene-3d.tsx` 与三个 field/layer 组件。
3. 两条线都不得新增 `src/lib/graph-*.ts` 之外的共享文件；需要新共享件，先在本附录登记归属。
4. 两条线都不许在组件里出现类型名 / 色值 / 形状字面量（渲染器只读 `node.type / shape / colorToken`）。
5. 测试文件不共享：A 写 `graph-model / graph-layout-2d / graph-quality / graph-selectors / graph-contract`，B 写 `graph-layout-3d / graph-render`（后者 v1.4 按实际落地补登记）；谁都不改对方的测试。

**A7 唯一的 `window` 例外：`window.__graphLabelBoxes`（v1.4 补，dev-only）**

前文「B 线不碰 `window`」补一处**明确例外**，范围只到这一行，不构成「B 线可以随便写 `window`」：

- **写什么**：`src/components/graph/label-layer.tsx` 在 `process.env.NODE_ENV !== "production"` 时，把当帧**实际绘制**的标签框写成 `window.__graphLabelBoxes = [{ id, x, y, w, h }]`（屏幕像素，保留 1 位小数）；这些框就是 `layoutLabels` 的输出、也是顶点着色器用的同一个矩形。
- **为什么**：验收要断言「屏幕上真实标签框两两相交 = 0」。只读 `__graphStats.labels` 只能证明「画了几个」，证明不了「没压住」；而让验收脚本自己重算框，等于在脚本里再实现一遍避让——两份真值，动画和脚本会各说各话（§14 第 5 条修的就是这种错位）。
- **边界（四条）**：① **只在非生产构建写入**，生产构建不写、不留任何全局；② 命名空间**只此一个**，不许再开第二个 `__graph*` 诊断口；③ 读方只有 `scripts/graph-perf.mjs`，组件、容器与产品代码都不读它；④ 它**不豁免其他条款**——B 线仍不得为功能写 `window`（`__graphStats` 仍由 A 线写），A 线仍不得读 canvas。

**B 线对外只暴露一个组件**（A 的容器按此调用，props 即契约）：

```tsx
// src/components/graph/graph-scene-3d.tsx —— 只被 dynamic(..., { ssr: false }) 引入
export interface GraphScene3DProps {
  view: GraphViewModel;
  highlight: GraphHighlight;
  tier: QualityTier;
  autoRotate: boolean;
  onIntent: (intent: GraphIntent, id?: string) => void;
  /** 布局完成并画出首帧时调用一次（含布局读数，A 线据此填 `__graphStats` 的首帧部分）。 */
  onReady: (stats: {
    layoutMs: number;
    layoutTicks: number;
    truncated: boolean;
    drawCalls: number;
  }) => void;
  /**
   * 运行时读数，**每 30 帧发布一次**（`frameloop="demand"` 下按每 30 次 `invalidate` 计；
   * `visibilitychange` 隐藏后停止发布，恢复时补发一次）。
   * **只上报、不改档位**：档位由 A 线按 `selectGraphMode` 与「只降不升」规则决定，
   * 再作为只读 `tier` 传回本组件。B 线不得据此自行降档、改标签预算或写 `window`。
   */
  onStats: (stats: {
    frames: number;
    avgFrameMs: number;
    labels: number;
    drawCalls: number;
    dpr: number;
    rafActive: boolean;
    layoutTicks: number;
    truncated: boolean;
  }) => void;
  onError: (reason: "context-lost" | "chunk-failed" | "webgl-unavailable") => void;
}
```

> **`onStats` 是 2026-11-13 补的回路（v1.2）**：没有它，ADR-022 第 15 条要的 `frames / avgFrameMs / labels / dpr / rafActive` 无处产出，第 8 条的自适应降档也没有输入。分工写死：**B 测量并上报，A 汇总进 `window.__graphStats` 并决定档位**（口径与首页 `__galaxyStats` 同风格、互不复用）；`tier` 始终由 A 只读传入。B 线不碰 `window`，A 线不碰 canvas。

`QualityTier` 不是本附录新造的类型：它由冻结件 `src/lib/graph-quality.ts` 定义并导出，取值为 `"low" | "balanced" | "high"`，三档对应的节点 / 边 / 标签 / DPR 上限见 ADR-022 正文第 8 条的档位表，与设计稿 §8.2 一致。B 线只 import 该类型，不自行声明。

**合并与回滚**

- 合并顺序：冻结件 → A（2D 全流程可用、`test` 绿、截图基线成对更新）→ B（`mode=3d` 成为默认）。B 后合并是因为 A 的容器是宿主。
- B 的提交必须能单独回滚：关掉 3D 入口只改 `selectGraphMode` 一处（`webgl: false` 或删掉 3D 分支），其余代码不动。
- 每线的独立验收：A 通过 `?mode=2d` 走完设计稿 §5 全流程 + `npm test`；B 通过 `graph-layout-3d.test.ts` + `/graph?mode=3d` 手动核对 `__graphStats`（`drawCalls ≤ 8`、空闲 `frames` 不再增长）。

#### A8. 与设计稿的口径统一（`docs/16_GRAPH_DESIGN.md`）

| 处 | 统一后的口径 |
|---|---|
| §4.3 三层盘 | 那是**播种**，不是最终布局；松弛在 `layoutGalaxy3d` 内完成（A3）。设计稿的数值原样进 `DISK_SEED` 常量。 |
| §4.4 度数分档 0–1 / 2–4 / 5–9 / 10+ | 已采纳为 `size` 档 `s/m/l/xl` 的定义（A2 规则 8），不再另算分位数。 |
| §10 改造映射里的 `computeDegrees` / `layoutForce` / `bfsPath` / `placeLabels` | 度数归 `graph-model.ts`（`computeDegrees` 不再单独存在）；2D 力导向与标签放置归 `graph-layout-2d.ts`；`bfsPath` 归 `graph-selectors.ts`（只有一份）。`src/lib/graph-layout.ts` **只保留 `layoutRadial` 作为降级基线与旧测试**，不再加新函数。 |
| §4.7「后处理：可选 UnrealBloom」 | v1 **关闭**，与 ADR-022 第 2 条一致（它会多一个 pass 与 draw call 预算）。要开另开 ADR。 |
| §4.7 DPR `min(dpr,2)` / 移动 1.5 | 与 ADR 三档 `2 / 1.5 / 1` 不冲突：`1` 是给软件渲染与连续掉帧的兜底档。 |
| §4.7 色调映射 `ACESFilmicToneMapping` / exposure 1.0 | **不采纳，实现用 `NoToneMapping`**（`starfield.tsx` 的 `handleCreated` 里显式 `gl.toneMapping = NoToneMapping`，`outputColorSpace = SRGBColorSpace`）。理由：ACES 会压高光、整体提亮中段，节点色就不再等于 token 里的 hex，`scripts/check-contrast.mjs` 的对比度读数与截图基线对不上；舞台靠「淡出 + 雾」控制亮度，不需要胶片曲线。**后来者不要「按设计稿修回去」**——真要开 ACES，得连 token、对比度脚本、全部 3D 截图基线一起重做，那是新 ADR。设计稿 §4.7 与 §4.7 末段「效果上限靠色调映射控制」这两处的这一行随之作废，其余行（antialias、雾、后处理、阴影、帧循环）仍然有效 |
| §4.2 自转 `0.55°/s`（默认开） | **与 ADR-022 第 7 条冲突，采纳 ADR：默认关**。理由：常驻自转 = 永远不空闲，验收第 4 条（空闲 `frames` 增量 0）直接失败。改为工具条上的显式开关「缓慢自转」；开启时 `rafActive = true`、验收第 4 条只在该开关关闭时评估。`prefers-reduced-motion` 下开关不出现。 |
| §4.5 「方向脉冲：朝 target 移动的微光」 | **与 ADR-022 第 12 条冲突，取消方向表达**：`source/target` 是抽取方向，不是语义方向，画成"流"等于替数据编造因果。3D 不画箭头、不加移动光点；2D 只在选中单条关系时于详情栏写 `A —关系→ B` 原文。`GraphEdge.direction` 恒为 `"none"`。 |
| §4.5 边宽 0.5–1px（`LineBasicMaterial` 的 `linewidth` 在多数平台被忽略） | 这条是对的，实现必须用 three 自带的 `LineSegments2` + `LineMaterial`（`three/examples/jsm/lines/*`，**不是新依赖**）。按「默认 / 结构 / 选中」分 3 组，draw call 3：星场 1 + 光晕 1 + 节点 1 + 边 3 + 标签 1 + 选中环 1 = 8，正好到顶。超预算时先把「结构」并入「默认」（边 2 组）。 |
| §4.4 选中环 `#E9C08A` | **与「概念」类型色完全同值**：概念节点被选中时环与描边同色，等于没有选中态。`--graph-accent` 改用暖白 `#F6E3C6`（**已定稿，2026-11-12**，Designer 设计稿 §4.7 按本行授权取值，同时用作键盘焦点色）；**命名先冻结**，A/B 都读 `--graph-accent`，不再各自挑色。 |
| ADR-022 第 13 条「设计稿 §4.6 那组 token」 | 设计稿重写后 §4.6 已是「背景与运镜」，那组 token 不存在了。v1 名单以附录 **A2.1 的 12 名**为准。 |
| ADR-022 第 5 条的跳半径 `1.0 / 1.9 / 2.7` | 那是**归一化比例**（1 : 1.9 : 2.7），只用来校验三层盘的半径关系；**世界单位以 §4.3 的 `85 / 150 / 210` 为准**（与相机 260–1100 同空间）。两张表同时存在时容易照错的正是这一层。 |
| §5.2 2D 仍写 v1 字面量：画布 `#06050a`、边 `rgba(243,239,231,.18)` | 与 token（`--graph-canvas #050408`、`--graph-edge 14%`）差 1–2/255 与 4 个百分点。**不改数值、也不新增第 13 个 token**：在 `[data-surface="graph"][data-mode="2d"]` 覆盖同名 token（A2.1 末段），组件照旧只读 token，否则就撞上 A7 禁止条款 4。 |
| §8.2「自适应：稳定 10s 后才允许回升」 | **与 ADR-022 第 8 条冲突，采纳 ADR：只降不升**。回升会让同一页出现画质反复跳动，`__graphStats.tier` 的验收基线也不可复现；降档只在掉帧窗口内发生，一页最多两次、间隔 ≥3s。 |
| §8.2 降档触发「连续 2s 低于 50fps」 | 阈值等价（50fps ≈ 20ms/帧），**窗口以 ADR 为准：连续 60 帧 `avgFrame > 20ms`**（≈1s@60fps）。50fps 只是 high 档的验收目标，不作触发条件。 |
| §8.2「手动『低画质』优先」 | ADR 未定义手动档位。保留为 A 线工具条的画质菜单，**只允许向低档**，自动档仍只降不升；不扩 `GraphIntent`（B 线不感知，`GraphScene3DProps.tier` 照旧只读最终档）。 |

#### A9. 验收读数与运行时契约（2026-11-13，v1.4 补读数与契约、v1.5 补端到端与现状核对、v1.6 补生产运行时复验）

**A9.1 B2 实测读数：参考值，不是硬指标**

测试条件：无头 Chrome、真实 WebGL 但走 SwiftShader 软件渲染、`1440×900`、`dpr = 1`、150 节点 / 157 边、`high` 档（除非另注）。读数由 `window.__graphStats`（A 线写）与 `window.__graphLabelBoxes`（A7 唯一例外）产出，脚本 `scripts/graph-perf.mjs`；同脚本每次重跑覆盖 `docs/screenshots/phase6d-*.png`。

| 场景 | tier | drawCalls | labels | frames | 布局 |
|---|---|---|---|---|---|
| 默认视角 | high | **6** | 28（预算 40） | 2（发布节拍） | 6.9 ms / 80 ticks |
| 选中 + 路径 | high | **8** | 28 | 2 | 6.9 ms / 80 ticks |
| 低档窄屏 `390×844` | low | 6 | **8**（预算 12） | 2 | 6.7 ms / 80 ticks |
| 自转开 2 s | high | 6 | 27 | 2 s 内 240 帧（计数器 120 → 360） | 同上，`avgFrameMs ≈ 8.3` |
| 静止 2 s | high | — | — | **增量 0**（`rafActive = false`） | — |

口径三条：

1. **这些数字是参考读数，不写进验收判定。** 正文验收要点 2 的「high 档 `avgFrameMs ≤ 8`（硬件 GPU）」没有被它们满足也没有被它们否定——软件渲染的帧时序不代表真机，6.9 ms 是**布局**耗时不是帧耗时。
2. `drawCalls 6 / 8` 是本层的**实测上限**，与正文第 6 条的 ≤8 预算一致。分解：**6 = 星场 1 + 光晕 1 + 节点 1 + 边 2（base / strong；accent 组为空时不挂载）+ 标签 1**；选中态再多 **边 accent 1 + 选中环 1 = 8**。任何一次改动把默认视角推到 7，都说明多挂了一个 pass 或一组几何，按违约处理。
3. 「帧增量 0」的评估前提是自转开关**关闭**且标签页可见，与验收要点 4、A8 的自转裁决同一口径。

**A9.1b 真实 Worker 端到端读数（2026-11-13，v1.5 补；同样是参考值）**

条件同 A9.1，`GRAPH_PERF_NODES=600` 的宽夹具（两个互不相连的枢纽，各自深度 3 可达 **373 个实体 / 372 条边**），`?maxNodes=600`，`high` 档，同一脚本 `scripts/graph-perf.mjs`。

| 项 | 读数 | 说明 |
|---|---|---|
| Worker 内布局 | `layoutMs` **56.2–59.6 ms / 150 ticks** | 对比 150 节点基线 7.1 ms / 80 ticks：节点 2.5×、tick 1.9×，耗时却约 8×。两组的度数分布与边数都不同，本轮没有逐项拆解来源，但**结论够用：布局耗时不可按节点数线性外推，600 档的预算按这条实测曲线估** |
| Worker 回包 | 约 **85 ms** | 含序列化与调度 |
| 端到端 | 约 **795 ms** | 首帧到图出现，低于验收要点 3 的 1200 ms（150 基线没有同口径的端到端读数，不做对比，避免拿两个夹具互相校） |
| 渲染 | `drawCalls 6`、`labels 21`、`dpr 1`、`truncated = false` | 请求的 600 已到 A5.1 上限；`truncated=false` 说明夹具本身没被截断 |
| 通道证据 | 页面探针看到 `new Worker(...)` 实参含 `src_workers_graph-layout_worker_ts`；CDP 有 1 个 `type:"worker"` 目标；Worker 实际回 `done`；无 `Module not found` / `chunk-failed` / `g3-stub` | 「用了真 Worker」以这四条为准，不看耗时推断 |
| 150 基线复测 | `layoutMs 7.1 ms / 80 ticks`、`drawCalls 6`、`labels 28`、标签重叠 **0** | 与 A9.1 表里的 6.9 ms 是同一测量在噪声内（±0.5 ms），两者都作参考值，不取其一作硬指标 |

换中心路径的实测结论（v1.5 补）：旧中心的 `done` 可能在新 `layout` **之后**返回，被客户端丢弃，最终采纳新中心的布局——结果正确，但**这条路径上 `cancelled` 回执出现 0 次**：旧请求已经开始执行，按 A3「队列丢弃」语义只有尚未开始的排队请求才会被 cancel。因此**端到端从未收到过 `cancelled`**，该回执只有单测口径，不能在验收记录里写成「实测到取消」。

**生产构建（v1.5 补，v1.6 更新）**：`NEXT_DIST_DIR=.next-build npm run build` 退出 0，产物里全部路由为动态渲染、构建期不连库。**生产运行时已复验**（`next start`，见 A9.6）：默认入口、`?maxNodes=600` 真 Worker、low 档抽稀、自适应降档四项全部通过，`next dev` 与生产构建之间没有观察到行为差异。仍未验证的只剩真实 Logto 会话、真实 LightRAG 下游与硬件 GPU 帧时序（A9.6 末段三条）。

**A9.2 §8 自适应降档的实现契约（代码已接线，2026-11-13 实跑降档路径；真机 GPU 验收未做）**

正文第 8 条只给了阈值与次数；落进容器需要更死的口径，否则两个人会写出两套窗口。以下与容器现实现（`graph-explorer.tsx` 的 `handleSceneStats`）逐条一致：

- **只看 3D 且在看帧时**：`mode === "3d"` 且 `rafActive === true` 才推进窗口。`rafActive === false`（空闲、页面隐藏、`frameloop="never"`）的发布**直接跳过**：不累积、不判定，绝不把「没有帧」当成低帧耗时。
- **空闲会打断连续性（v1.5 补）**：以下四条都会把 `slowWindows` **清零**，并从当前 `frames` 重新起算，绝不跨空闲把两次慢窗口拼起来——
  1. `mode !== "3d"`（切到 2D / list）；
  2. `rafActive === false`（无帧发布：静止、后台标签页）；
  3. `frames` 与上次记录**相同**（同一窗口的重复发布，没有新帧）；
  4. `frames` **小于**上次记录（帧计数器回绕 / 换布局归零）。

  只有「`frames` 有增长、且本窗口 `avgFrameMs > 20ms`」才累加。等价说法：**连续性只认「真有新帧的相邻窗口」，「连续两个发布窗口」的定义不变，仍 ≈ 60 帧**（B 每 30 帧发布一次）。这条比 v1.4 的措辞更严：原稿只写了「任一次低于阈值即归零」，够不到「空闲之后不清零」这种误判——空闲 10 秒再回来，旧实现会把空闲前那一次慢窗口当成第一次，第二个慢窗口就误降一档。
- **窗口单位是发布次数，不是帧**：B 每 30 帧发布一次 `onStats`，容器按「连续 2 次发布都 `avgFrameMs > 20ms`」计数。这与正文的「连续 60 帧平均 > 20ms」等价，但**实现里只有 `SLOW_FRAME_MS = 20` 与 `SLOW_WINDOWS = 2` 两个常量**，不许再按帧数另算一遍。任一次发布低于阈值即把窗口计数归零。
- **`frames` 回绕**：B 的帧计数器在布局更换后归零。新值小于上次记录时**只重新起算窗口**（即上条第 4 项），不判降档（否则每次换中心都可能误降一档）。
- **动作**：降一档（high → balanced → low），**只降不升**；`MAX_TIER_DROPS = 2`（一页最多两次）、两次之间 `TIER_DROP_COOLDOWN_MS = 3000`。已在 `low` 时不再降。
- **档位只有一个来源**：降档时用 `TIER_ORDER` 取「比当前低一档」写进 `tierCeiling`，再由 `selectGraphMode({ ..., previousTier: tierCeiling })` 参与决策——容器**不另造档位表或档位序**。`previousTier` 是上限：它只能把档位压低，不能抬高。
- 降档后 DPR 上限、标签预算、节点上限随正文第 8 条的档位表生效；节点数超出新档上限时才触发 A9.3 的抽稀。
- **实跑记录（2026-11-13，参考值）**：`PHASE6D_STEPS=downgrade` + DevTools 24× CPU 降速，档位由 `high` 掉到 `balanced`（掉档窗口 `avgFrameMs 54.38`），页面出现播报「已自动降低画质以保持流畅」；**撤销 CPU 降速后仍是 `balanced`**——这正是「只降不升」的预期表现，不是没恢复。真机 GPU（非软件渲染）下的掉帧阈值仍未验证。

**A9.3 §9 抽稀的施加范围（A 线代码已接线，v1.6 已跑生产运行时验收）**

- `next dev` 下 373 节点的 Worker 实测**没有触发抽稀**：373 < `high` 档的 600 节点预算，`overBudget` 为假。抽稀的真实验收要一个「返回节点数超过当前档位预算」的组合，例如 `?maxNodes=600` 配 `balanced`（300）或 `low`（150）档。**v1.6 已跑到该组合**：390 宽 + `?mode=3d` 落在 `low` 档，373 > 150 触发抽稀，页面渲染 **133 个实体 / 132 条关系**并播报「另有 240 个实体未显示」（读数见 A9.6 第 3 项）。A9.3 由「代码已接线、未跑」改为**已跑（生产运行时）**；仍缺的是**真机 GPU 下抽稀后的帧率**，本轮只验了「抽到多少、播报对不对」，没验「抽完以后多快」。
- **只有 3D 吃抽稀**：容器在 `selectGraphMode(...).overBudget === true` 时，对 **3D 渲染视图**调 `decimate(view, { budget, keepIds })`；`mode !== "3d"`（2D / list）直接返回**原 view**，不抽稀。理由：列表是等价信息通道（正文第 1、10 条），抽稀会让读屏与键盘用户少数据；2D 有自己的布局预算。
- `keepIds` = **当前中心**（`displayCenter`）+ **选中** + **hover** + **路径端点**（`pathTo`，存在时）。`decimate` 内部已保留全部 1 跳，容器不重复保留。
- 2D 超预算（>600）由 2D 布局自己的预算处理，**不共用** 3D 的 `decimate` 结果——两个渲染器两套坐标，共用一份可见集合迟早漂。
- `decimate` 是纯函数、保留集合确定可单测（`graph-quality.test.ts` 已覆盖）；容器只负责「选哪份 view 交出去」。

**A9.4 `?maxNodes`：验收诊断参数（2026-11-13 已接线，v1.5 改写）**

- 形态：`/graph?maxNodes=<50–600 整数>`，缺省 150；**仅 URL 诊断，无 UI 控件**，不进工具条、不进 `GraphIntent`。
- 性质：它只是把 A5.1 已经有的 `maxNodes` API 参数暴露到页面上，**不是新产品行为**；服务层校验仍沿用 A5.1（非整数 / 越界 → `ValidationError`），页面这一层遇到非法值**回落 150** 而不是整页报错——页面是 SSR，脏参数不该把整页打成错误页。
- 实现（`src/app/graph/page.tsx` 的 `parseMaxNodes`）：只接受 50–600 的整数，`null` / 空串 / 小数 / 越界 / 非数字一律回到 `GRAPH_MAX_NODES_DEFAULT`（150）。解析出的同一个值**同时**给 SSR 的 `getGraphNeighborhood` 首屏预取和 `GraphExplorer` 的 `maxNodes` 属性，客户端换中心时才和首屏同规模；两处取不同值就是「首屏与点选后是两个规模的图」。
- 用途：`GRAPH_MAX_NODES_DEFAULT = 150` 时 UI 永远走不到 301+ 的 Worker 分支与「2 跳按度数补齐」的抽稀路径，这两段在验收里原本不可达（§14 记为未验证项）。**Worker 分支已用 `?maxNodes=600` 补上读数（A9.1b，373 节点 / 372 边）；它的生产验收同样是这个参数——v1.6 的 `next start` 复验就是靠 `?maxNodes=600` 把真 Worker 拉起来的（A9.6 第 2 项），抽稀分支也在同一参数落到 `low` 档时跑到（A9.3、A9.6 第 3 项）**。这个参数是把大图路径测起来的**唯一入口**，不是给用户用的开关。
- 边界：它只改「请求多少」，不改档位、不改抽稀预算、不改缓存键的构成；档位仍由 `selectGraphMode` 与 `tierCeiling` 决定。600 是 A5.1 的上限，**不要为了压测在页面上放开到 2000**——正文第 12 条的 601–2000 是另一条产品路径（默认只渲染 1 跳 + 显式「展开更多」），不走这个参数。

**A9.6 生产运行时（`next start`）复验（2026-11-13，v1.6 补）**

v1.5 记的是「生产构建通过、运行时未实测」。本节把那条「未验证③」补上：四项在**真实生产构建 + `next start`** 下跑通。读数来自 `scripts/phase6d-capture.mjs` 的 `PHASE6D_PROD=1` 分支，截图五张：`docs/screenshots/phase6d-3d-default-entry-prod.png`、`-worker-600-prod.png`、`-worker-600-prod-switch.png`、`-decimate-prod.png`、`-downgrade-prod.png`。

| # | 场景 | 生产运行时读数 | 判定 |
|---|---|---|---|
| 1 | 默认入口（不带 `?mode`） | `data-mode="3d"`、画布存在、`.g3-stub` 计数 **0**、工具条「星系」`aria-pressed="true"`、提示条「40 个实体 · 49 条关系」、`window.__graphStats === undefined` | 通过：生产态默认 3D 入口成立，且 dev 钩子确实没有泄漏到线上 |
| 2 | `?maxNodes=600` + 宽夹具（373 实体 / 372 边） | CDP `Target` 域有 **1 个 `type:"worker"` 目标**；换中心到「宽图枢纽二」后仍 **373**、worker 目标仍在、无 `chunk-failed` / `Module not found` | 通过：生产构建下 Worker 真的跑起来了，换中心不会悄悄回落到主线程布局 |
| 3 | 低档抽稀（视口 390 宽 + `?mode=3d`） | 档位「星系 · low」；提示条「373 个实体 · 372 条关系 · 另有 240 个实体未显示」；画布 `aria-label`「133 个实体、132 条关系」 | 通过：**373 − 240 = 133，≤ low 档预算 150**；A9.3 的抽稀分支首次跑到 |
| 4 | 自适应降档（自动旋转 + 24× CPU 降速） | 12.2 s 后 `high` → `balanced`，播报「已自动降低画质以保持流畅」；撤速 3 s 后仍是 `balanced` | 通过：只降不升在生产态同样成立，降档不是 dev 专有行为 |

**隔离方式（可复现）**：真实库只读备份到 `%TEMP%`，在副本上播夹具对象；`NEXT_DIST_DIR=.next-build` 构建 + `next start -p 3134` + `AUTH_MODE=mock`；用后删除构建目录与临时库。**有一条容易踩空**：夹具对象的 `filePath` 必须命中副本里真实存在的对象 id，否则 ADR-011 的归属过滤会把它们整批滤掉——页面呈现出来的是「没有实体」，不是「权限失败」，很容易被误读成「生产构建读不到数据」。本轮先踩过一次再改对。

**生产态只能断言 DOM（口径，重要）**：`__graphStats` 与 `__graphLabelBoxes` 都带 `process.env.NODE_ENV !== "production"` 守卫（`src/components/graph-explorer.tsx` 的读数 `useEffect`、`src/components/graph/label-layer.tsx` 的写入点），生产构建里**不写全局**。由此三条：

- 生产验收的断言集合只有：`data-mode`、画布 `aria-label`、工具条 `aria-pressed`、提示条文本、`.meta-chip` 档位、`.g3-stub` 数量、`.sr-only` 播报，加截图像素统计。这些是用户真能看见的东西，比 dev 全局读数更接近验收本意。
- A9.1 / A9.1b 的 `drawCalls` / `layoutMs` / `avgFrameMs` **在生产构建下无法复现**，要这几个数只能回 `next dev`。不要把「dev 读数」和「prod DOM」当成同一份证据的两个视图——它们读的是两条不同的通道。
- 将来若长期需要生产态性能读数，**加显式 opt-in**（如 `?debug=stats` 时才写同一个全局），**不要去掉 `NODE_ENV` 守卫**：那是「生产不写全局」唯一的执行点，拆掉等于把 A7 的例外扩到线上。

**构建隔离**：`NEXT_DIST_DIR` 由 `next.config.ts` 的 `distDir: process.env.NEXT_DIST_DIR || ".next"` 支持，`.next-build` 已进 `.gitignore` 与 `eslint.config.mjs` 的 `globalIgnores`（注释指向本脚本）。**`.next-build` 存在时跑 `eslint .` 会连带扫描产物、报出大量假错误**；取 lint 基线前先删该目录，否则看到的不是仓库的真实问题。

**仍未验证（三条，不随本节升级为「已验证」）**：

1. 全部跑在 **mock LightRAG 夹具 + 无头 SwiftShader** 上：真实 LightRAG 下游与真实 Logto 会话未在 `next start` 下复测。生产构建里跑通的是「页面 + Worker」，不是「真实鉴权 + 真实抽取链路」。
2. 生产构建下**页面内 Worker 消息流量没有埋点**：只验到「CDP 有 worker 目标、无 chunk 加载失败、换中心后节点数不变」，看不到消息条数、回包时序与 `cancelled` 计数。要那层证据得给 Worker 加一条生产可用的计数通道。
3. **硬件 GPU 帧时序**（验收要点 2 的 `avgFrameMs ≤ 8`）仍未测；第 4 项降档是在 24× CPU 降速下人为触发的，能证明「机制在工作」，不能证明「真机上何时会掉到该档」。

**结论**：Phase 6D 的生产运行时风险由「未验证」降为「已复验，受上述三条限制」。这三条属于环境与埋点，不是代码缺口；它们不该继续挡着 6D 收口，但也不该被写成「全部验收完成」。

#### 变更记录

| 日期 | 版本 | 变更 | 提出 / review |
|---|---|---|---|
| 2026-11-12 | v1 | 初版冻结：`GraphViewModel`、`layoutGalaxy3d`、`GraphHighlight`、12 名舞台 token、数据契约、单测清单、分线表，以及与设计稿的 11 处口径统一（A8） | 审查 Architect；待 A/B 两线确认后生效 |
| 2026-11-12 | v1.1 | 回写 `--graph-accent = #F6E3C6`（A2.1 + A8，Designer 设计稿 §4.7 按 A8 授权定稿）；A7 补 `QualityTier` 来源；token 表 hex 大小写归一；A8 增补设计稿 v2.2 收尾后仍残留的三处（2D 字面量改子树覆盖、档位只降不升、手动低画质入口的归属）。签名与分线边界不变，冻结继续有效 | 审查 Architect |
| 2026-11-13 | v1.2 | 补三处开工前缺口：A7 加 `onStats` 回报回路（B 测 A 决、`tier` 只读传入）、A3.1 冻结 `SIZE_WORLD_RADIUS`（s/m/l/xl → 1.9/2.5/3.3/4.4，布局返回、渲染只读，**不与 2D 的 `clamp(5+3.1√degree)` 统一**）、A4 的 `GraphHighlight` 加必填 `dimmedEdges`（边压暗不再由各渲染器求补集）；A6 补该用例并把用例计数改为「冻结当天现测」。同时把正文 §4 字段名与坐标归属、§6 边 draw call 3 组、§14 计数三处按附录回写。`buildGraphViewModel` / `layoutGalaxy3d` 签名未变；两线尚未开工，`dimmedEdges` 是必填字段但无兼容负担，开工后加必填字段仍须走冻结规则 | 审查 Architect |
| 2026-11-13 | v1.3 | A3 措辞与**已落地实现**对齐（不改签名、不改冻结边界）：anchor 写死为「完全钉住」，**不是**「以半力参与松弛」——只有完全固定才能满足连点 5 次位置集合不变，并如实记录副作用（共有节点不再松弛、新节点从 anchor 邻居质心外 46 单位起步）；新增「星核」行（固定原点、anchor 不覆盖、换中心时旧星核让位）；「播种」补不可达节点 `r=340` 沿用 `±32` 垂向抖动；「可中断」拆为「预算与停止」+「取消」，cancel 定为**队列丢弃**（运行中任务由 400ms deadline 兜底），删除「cancel 可中断运行中布局」；「两个时钟」写明生产 Worker 默认 `deadlineMs=400`、不依赖调用方传参，截图 / 确定性基线固定 `maxTicks` 且**不传 deadline**，400ms 与 1200ms 不可互校。正文第 5 条（`tickBudget` → `maxTicks`、球面半径 / 黄金角 → 三层盘 / hash、Worker 预算）、第 14 条与 A6 的测试基线同步回写为 **45 文件 / 628 项（625 过、3 跳过）** | 审查 Architect |
| 2026-11-13 | v1.4 | 按 B2 已落地渲染层与验收实测补齐（不改冻结签名、不改世界单位、不改分线边界）：**A3.2** 新增机位 `[0,142,550]`（原 `[0,160,620]`，为构图推近 1.13×，现测占画面 76.0%×80.8%；相机目标与旋转组中心仍在原点）与节点视觉尺寸常数（`NODE_SIZE_SCALE=1.6`、选中环 ×1.7、光晕 ×3.2 / 0.22、accent 边 2.2px/0.92、strong 1.25px），写明它们是渲染层常数、不进模型与布局；**A3** 的「取消」与「Worker 协议」两行补 `{ type: "cancelled" }` 回执（队列被顶掉时回一条，客户端忽略、只认最后一条 `done`），并修正原文「不回消息」与「Worker 保留 `shouldStop`」两处与实现对不上的措辞；**A7** 补唯一一处 `window` 例外 `__graphLabelBoxes`（dev-only、单命名空间、只给验收脚本读），并补登记 B 线 `graph-render.test.ts` 的归属与必测项；**A9** 新增 B2 实测读数（参考值非硬指标）、§8 自适应降档实现契约（仅 3D + `rafActive`；窗口按 B 每 30 帧一次的发布计，连续 2 次 >20ms 等价于正文的连续 60 帧；`frames` 回绕只重新起算；只降不升、最多 2 次、间隔 ≥3s；降档经 `TIER_ORDER` 写入 `tierCeiling`，再由 `selectGraphMode` 的 `previousTier` 生效）、§9 抽稀施加范围（仅 3D 视图，2D/list 用原 view，`keepIds` 含中心/选中/hover/路径端点）与 `?maxNodes` 诊断参数契约（未接线）——A9.2 / A9.3 代码已接线，**验收尚未跑**，不按「已验证」记；A6 与正文第 14 条测试基线更新为 **46 文件 / 675 项（672 过、3 跳过）**，注明本机须 `--maxWorkers=2` | 审查 Architect |
| 2026-11-13 | v1.5 | 按本轮实现复核把附录 A 从「契约」改成「已验证的现状」（仍不改冻结签名、不改世界单位、不改分线边界）：**A9.4** `?maxNodes` 由「尚未接线」改为**已接线**，保留 50–600 / 缺省 150 / 非法回落 150 / 无 UI / 只是 A5.1 API 参数暴露这五条性质，补「同一个值同给 SSR 预取与客户端」「它是 373 节点 Worker 验收的唯一入口」「不放开到 2000」；**A9.2** 补「空闲打断连续性」四条清零规则（非 3D、`rafActive=false`、`frames` 不增长、`frames` 回绕），写明只有真有新帧的窗口才累计、连续两个发布窗口仍 ≈60 帧，并记 `PHASE6D_STEPS=downgrade` 在 24× CPU 降速下 high → balanced（54.38ms）的实跑；**A9.1** 新增 A9.1b 真实 Worker 端到端读数（373 节点 / 372 边、Worker 内 56.2–59.6ms / 150 ticks、回包 ~85ms、端到端 ~795ms、drawCalls 6、labels 21、`truncated=false`、真 Worker 的四条通道证据）、150 基线复测 7.1ms / 80 ticks、换中心 `cancelled` 回执 0 次的口径、生产构建通过的边界；**A9.3** 记明本轮 373 < 600 未触发抽稀，仍属未跑；**A3.2** 补控制器边界 `minDistance 260 / maxDistance 1100`，并把中途出现的 120 正式写回 260；**A8** 新增 §4.7 色调映射实际为 `NoToneMapping`（不是 `ACESFilmicToneMapping`），给出理由并禁止「按设计稿修回去」；状态行由「待实施」改为「实施中」（A/B 两线均已落地，验收未完成，不再是零代码状态）。测试基线保持 **46 文件 / 675 项（672 过、3 跳过）** | 审查 Architect |
| 2026-11-13 | v1.6 | 补生产运行时（`next start`）复验，收口 6D 的最后一条「未验证」（不改冻结签名、不改世界单位、不改分线边界、不动代码）：新增 **A9.6**——默认入口（`data-mode=3d`、`.g3-stub` 0、`aria-pressed` 为真、提示条 40 实体 / 49 关系、`__graphStats` 为 `undefined`）、`?maxNodes=600` 真 Worker（CDP 1 个 worker 目标、换中心后仍 373、无 `chunk-failed`）、low 档抽稀（373 → 渲染 133 ≤ 预算 150，播报「另有 240 个实体未显示」）、自适应降档（12.2 s high → balanced、撤速后不回升）四项读数，连同隔离方式（只读库副本 + `filePath` 必须命中副本对象 id 才过 ADR-011 过滤）、**DOM-only 断言口径**（两个调试全局带 `NODE_ENV` 守卫，生产不写；A9.1/A9.1b 的 drawCalls / layoutMs 在生产构建下不可复现，要读性能只能回 `next dev`；将来加 `?debug=stats` opt-in，不许拆守卫）与构建隔离（`.next-build` 已进 `.gitignore` 与 `globalIgnores`，该目录存在时跑 `eslint .` 会出假错误）；**A9.3** 由「代码已接线、未跑」改为**已跑生产运行时**，只保留「真机 GPU 抽稀后帧率未测」；**A9.4** 补「生产验收同样以 `?maxNodes=600` 为唯一入口」；A9.1b 末段「生产运行时未实测」改为「已复验」并指向 A9.6；**状态行由「实施中」改为「已实施」，但明确不写「验收完成」**（验收要点 2/3、7、15 与真实 LightRAG / Logto 仍未实测）。测试基线本轮实跑复核：`node node_modules/vitest/vitest.mjs run --maxWorkers=2` → **46 文件 / 675 项（672 过、3 跳过）**，与 v1.4/v1.5 一致 | 审查 Architect |

---

## ADR-023：分类词表统一与迁移（废止「作品形态 / 分类」双轨）

- **状态**：已采纳，**已实施**（2026-11-12 设计，2026-11-13 按代码核实改状态）。依据：`drizzle/0007_categories.sql` 已建 `categories` 表并把 `objects.format` 迁到 `objects.category_code`（含自由值折叠进词表）；`/api/vocabulary/categories` 与 `/api/vocabulary/categories/[code]` 已上线，旧地址 `/api/vocabulary/formats*` 保留为 308 跳转壳（`src/app/api/vocabulary/formats/route.ts` 的 `GET/POST/PATCH/DELETE/PUT` 全部 `redirectToCategories`）；权限键已改为 `vocabulary:category:write`（`src/server/authz.ts`，13 行不变）。**取代** ADR-016 第 1、2 条与第 7 条中「形态」的命名、作用域与写入权限；ADR-016 的「词表 + 外键」「标签真多对多」「启动期外键窗口」三条工程结论继续有效。**修订** ADR-019 权限清单（`vocabulary:format:write` → `vocabulary:category:write`）。
- **背景**（以 2026-11-12 代码与数据为准）：

  1. **同一个概念有两套数据，互不相干**：
     - `objects.primary_category`（text）+ `objects.categories`（JSON 数组）：编辑弹窗里是一个「逗号分隔」的自由文本框（`src/components/object-actions.tsx:463`，`splitList` 按 `,，、` 切分），可随便写、无词表、无校验。
     - `work_formats` 词表（`code/label/sort_order/state/is_system`）+ `objects.format` 外键：6 个内置项 + 兜底「未分类」，只在作品上使用，新建弹窗是单选 chip。
  2. **同一个概念有两个用户可见名称**：编辑里叫「分类」，系统页叫「管理形态」，新建弹窗叫「作品形态」，详情页同时显示「作品形态」与「分类」两行（`object-detail.tsx:101` 与 `:109`）。使用者第 2 条要求就是消灭这种双口径。
  3. **新建弹窗没有分类区**：资产 / 作品二选一；只有作品出现「作品形态」；标签在作品时位于形态之后、资产时位于「放在哪里」之后；**两类都没有分类区域**（`create-object-dialog.tsx:230-350`）。
  4. **数据实测**（`data/app.db`）：对象 3 条 = 1 资产 + 2 作品（`format` 均为 `article`）；`categories` 非空的只有 1 条（`["学习"]`，`primary_category = "学习"`）；`tags` 0 条；`work_formats` 7 行。`data/dev.db`：3 条 = 1 资产 + 2 作品（`course`），`categories` 全空。多值分类在生产数据里**从未真正出现**，但 schema 允许。
  5. **为什么现在必须合并**：使用者已明确「同一个功能不要叫两个名称」；继续保留两套数据，就会在筛选、导出、图谱、检索、管理页各出现一次「哪个才是我说的分类」的二次解释。本轮一次性收口，代价是 `objects` 表再重建一次。
  6. **现状里还有一处文档与代码不一致**：`docs/12_REQUIREMENTS_V3.md` 写「列表筛选新增形态下拉」，但 `ObjectFilters` 实际只有关键字 / 类型 / 库别 / 状态 / 标签 / 排序，没有形态筛选。本 ADR 不扩这个范围，只把文档口径改对（见命名矩阵）。

- **决策**：

  1. **一个概念只保留一个名字：分类（Category）**。`作品形态` 从产品词汇、代码标识、路由、权限键、审计动作里全部删除，**不保留 `format` 作为别名**。理由：本轮问题就是「一处改了另一处没改」；留一个兼容别名，下一次改动必然继续漂移。内部表 `categories`、对象列 `objects.category_code`、领域 / API 字段 `category`、权限 `vocabulary:category:write`、路由 `/admin/vocabulary/categories` 与 `/api/vocabulary/categories`。
  2. **分类单选，标签多选**：
     - 依据一：使用者原话是「只能单选或多选已有的分类和标签」——允许单选；依据二：分类是结构字段（作品的生产方式），参与状态流、列表副标题、导出与图谱元数据，多选会让「一个作品同时是文章和课程」成立，现有语义与筛选都会失效；依据三：现有 `format` 是单值，自由文本 `categories` 在生产库里只有 1 个值，多选能力从未被使用。
     - 作品**必须有且只有一个**分类（沿用「作品必须有形态」的不变式）；资产**可以有 0 或 1 个**（资产是输入，不承担生产方式）。
     - 「未分类」（`uncategorized`）继续作为系统兜底项：不可删除、不可停用、不可改名（沿用 ADR-016 第 8 条），作品默认选中排序第一的启用分类；它不作为筛选下拉项（沿用「待对齐项裁决」第 7 条）。
     - **升级路径**：若将来确实需要多分类，新增 `object_categories` 关联表并另开 ADR；本 ADR 不预留半套多值结构。
  3. **最终表结构**（`0007_categories.sql`）：

     ```sql
     CREATE TABLE `categories` (
       `code` text PRIMARY KEY NOT NULL,
       `label` text NOT NULL,
       `normalized` text NOT NULL,
       `sort_order` integer DEFAULT 0 NOT NULL,
       `state` text DEFAULT 'active' NOT NULL,
       `is_system` integer DEFAULT false NOT NULL,
       `created_at` text NOT NULL,
       `updated_at` text NOT NULL,
       CONSTRAINT "categories_state_check" CHECK(state in ('active', 'archived'))
     );
     CREATE UNIQUE INDEX `categories_normalized_uq` ON `categories` (`normalized`);
     CREATE INDEX `categories_sort_idx` ON `categories` (`sort_order`);
     ```

     - `normalized` 是新增的查重键：`displayLabel`（NFKC、连续空白压成一个、trim）后小写；重命名只改 `label`，同时重算 `normalized`，冲突 → 409。
     - `objects.category_code text NULL REFERENCES categories(code)`；`objects.categories`、`objects.primary_category`、`objects.format` 三列删除。
     - CHECK 改写：`objects_work_requires_category CHECK(type = 'asset' OR category_code IS NOT NULL)`；原 `objects_asset_has_no_work_fields` 里的 format 分支删除，改名为 `objects_asset_has_no_source_note CHECK(type = 'work' OR source_note IS NULL)`。
     - 索引：`objects_category_code_idx (category_code)`；词表使用数统计改为 `GROUP BY category_code`，且**统计全部未删除对象**（资产也计入），不再只数作品。
  4. **迁移规则（不丢数据，逐条可验证）**：

     | # | 规则 | 说明 |
     |---|------|------|
     | M1 | 作品的分类 = 原 `format` 的 code | 7 个内置 code 原样保留，`objects.category_code` 直接取值，零改写 |
     | M2 | 资产的分类 = `categories[0]` 在词表中的 code；无值则 `NULL` | 自由值先在词表里按 `normalized` 查重，命中即复用，未命中则新建（`code` 规则见 M5） |
     | M3 | 未成为该对象分类的自由值，逐条转为**标签** | 作品的全部 `categories` 值（除与所选分类同名的）、资产第 1 项之后的全部值。归一化键与已有标签相同则复用，链接写入 `object_tags`。这是「不丢数据」的落点：分类从多值收敛为单值，多余维度由标签承接 |
     | M4 | `primary_category` 直接删除 | 它恒等于 `categories[0]`，没有独立信息（`sqlite-object-repository.ts:194` 写入时派生） |
     | M5 | 新分类 code = `'c-' + lower(hex(randomblob(4)))` | 8 位十六进制、满足 `^[a-z0-9][a-z0-9_-]{1,31}$`；迁移只对「词表里不存在的 label」插入，重跑时靠 `WHERE NOT EXISTS` 跳过，已生成 code 不再变化。中文 label 不参与 code 生成 |
     | M6 | 归一化碰撞 | 两个不同写法（全角 / 大小写 / 连续空白）映射到同一 `normalized` 时只建一个词条，展示名取迁移查询里 `min(trim(value))` 的结果，并在迁移报告中列出被合并的原始写法 |
     | M7 | 原值等于某个内置分类的 label（如「文章」） | 复用内置词条，不新建 |
     | M8 | 原值等于「未分类」 | 映射到 `uncategorized` |

  5. **迁移步骤（单事务，每步可核验；失败恢复备份）**：

     - **第 0 步 · 备份与外键**：迁移前复制 `data/app.db` → `data/app.db.bak-<时间戳>`；沿用 ADR-016 的结论，`PRAGMA foreign_keys = OFF` 必须在 `migrate()` 外层（`src/server/db/client.ts`），迁移后 `PRAGMA foreign_key_check` 非空即拒绝启动。
     - **第 1 步 · 建词表并灌入**：建 `categories`，从 `work_formats` 原样复制 7 行（`normalized = lower(trim(label))`），再把自由文本值去重灌入。
     - **第 2 步 · 留档**：把即将删除的三列写入 `objects_category_legacy_backup`（`object_id, categories, primary_category, format`），保留一个版本，供回滚与迁移报告；后续迁移再删。
     - **第 3 步 · 自由值转标签**：补建缺失的 `tags`，再用 `INSERT OR IGNORE` 建 `object_tags` 链接。
     - **第 4 步 · 重建 objects**：新表含 `category_code` 外键、新的两条 CHECK、`objects_category_code_idx`；`INSERT … SELECT` 时按 M1/M2 计算取值。
     - **第 5 步 · 删旧词表**：确认 `objects` 已无 `format` 引用后 `DROP TABLE work_formats`。
     - **第 6 步 · 权限键改名**：见第 8 条。
     - **第 7 步 · 校验**：跑第 5 条末尾的验证查询；任一不符即整体回滚。

     SQL 骨架（Drizzle 每条以 `--> statement-breakpoint` 分隔；`strftime(...)` 简写为 `:now`）：

     ```sql
     -- 1) 词表
     CREATE TABLE `categories` ( /* 见第 3 条 */ );
     CREATE UNIQUE INDEX `categories_normalized_uq` ON `categories` (`normalized`);
     CREATE INDEX `categories_sort_idx` ON `categories` (`sort_order`);

     INSERT INTO `categories` (`code`,`label`,`normalized`,`sort_order`,`state`,`is_system`,`created_at`,`updated_at`)
     SELECT w.`code`, w.`label`, lower(trim(w.`label`)), w.`sort_order`, w.`state`, w.`is_system`, w.`created_at`, w.`updated_at`
     FROM `work_formats` w
     WHERE NOT EXISTS (SELECT 1 FROM `categories` c WHERE c.`code` = w.`code`);

     -- 自由文本：按 lower(trim()) 去重，只为不存在的键建词条（NFKC 由迁移脚本先做，见风险 A1）
     INSERT INTO `categories` (`code`,`label`,`normalized`,`sort_order`,`state`,`is_system`,`created_at`,`updated_at`)
     SELECT 'c-' || lower(hex(randomblob(4))), v.`label`, v.`norm`, 500, 'active', 0, :now, :now
     FROM (
       SELECT lower(trim(j.value)) AS norm, min(trim(j.value)) AS label
       FROM `objects` o, json_each(o.`categories`) j
       WHERE trim(j.value) <> ''
       GROUP BY lower(trim(j.value))
     ) v
     WHERE NOT EXISTS (SELECT 1 FROM `categories` c WHERE c.`normalized` = v.`norm`);

     -- 2) 留档
     CREATE TABLE `objects_category_legacy_backup` AS
     SELECT `id` AS object_id, `categories`, `primary_category`, `format` FROM `objects`;

     -- 3) 每个对象的分类码（作品看 format，资产看 categories[0]）
     CREATE TEMP TABLE `_object_category` AS
     SELECT o.`id` AS object_id,
            CASE
              WHEN o.`type` = 'work' THEN o.`format`
              ELSE (SELECT c.`code` FROM `categories` c
                    WHERE c.`normalized` = lower(trim(json_extract(o.`categories`, '$[0]')))
                    LIMIT 1)
            END AS category_code
     FROM `objects` o;

     -- 3b) 其余自由值 → 标签（复用已有 normalized）
     INSERT INTO `tags` (`id`,`label`,`normalized`,`sort_order`,`created_at`,`updated_at`)
     SELECT 'tag_' || lower(hex(randomblob(8))), v.`label`, v.`norm`, 0, :now, :now
     FROM (
       SELECT lower(trim(j.value)) AS norm, min(trim(j.value)) AS label
       FROM `objects` o, json_each(o.`categories`) j
       LEFT JOIN `categories` c ON c.`code` = (
         CASE WHEN o.`type` = 'work' THEN o.`format`
              ELSE (SELECT `code` FROM `categories`
                    WHERE `normalized` = lower(trim(json_extract(o.`categories`, '$[0]'))) LIMIT 1)
         END)
       WHERE trim(j.value) <> ''
         AND (c.`normalized` IS NULL OR lower(trim(j.value)) <> c.`normalized`)
       GROUP BY lower(trim(j.value))
     ) v
     WHERE NOT EXISTS (SELECT 1 FROM `tags` t WHERE t.`normalized` = v.`norm`);

     INSERT OR IGNORE INTO `object_tags` (`object_id`,`tag_id`)
     SELECT DISTINCT o.`id`, t.`id`
     FROM `objects` o, json_each(o.`categories`) j
     JOIN `tags` t ON t.`normalized` = lower(trim(j.value))
     JOIN `_object_category` oc ON oc.`object_id` = o.`id`
     LEFT JOIN `categories` c ON c.`code` = oc.`category_code`
     WHERE trim(j.value) <> ''
       AND (c.`normalized` IS NULL OR lower(trim(j.value)) <> c.`normalized`);

     -- 4) 重建 objects（外键已在事务外关闭）
     CREATE TABLE `__new_objects` (
       /* 其余列不变；新增： */
       `category_code` text,
       FOREIGN KEY (`category_code`) REFERENCES `categories`(`code`),
       CONSTRAINT "objects_work_requires_category" CHECK(type = 'asset' OR category_code IS NOT NULL),
       CONSTRAINT "objects_asset_has_no_source_note" CHECK(type = 'work' OR source_note IS NULL)
       /* 不再有 format / categories / primary_category 列 */
     );
     INSERT INTO `__new_objects` (/* 列清单 */)
     SELECT o.`id`, o.`type`, o.`title`, o.`description`, o.`library`, o.`source`, o.`origin`,
            o.`priority`, o.`archived_at`, o.`library_changed_at`, o.`owner_sub`, o.`revision`,
            o.`created_at`, o.`updated_at`, o.`deleted_at`, o.`status`, o.`source_note`,
            oc.`category_code`
     FROM `objects` o JOIN `_object_category` oc ON oc.`object_id` = o.`id`;
     DROP TABLE `objects`;
     ALTER TABLE `__new_objects` RENAME TO `objects`;
     CREATE INDEX `objects_category_code_idx` ON `objects` (`category_code`);
     CREATE INDEX `objects_type_status_idx` ON `objects` (`type`,`status`);
     CREATE INDEX `objects_library_idx` ON `objects` (`library`);
     CREATE INDEX `objects_updated_at_idx` ON `objects` (`updated_at`);

     -- 5) 旧词表退场
     DROP TABLE `work_formats`;
     ```

     **验证查询**（全部必须满足）：

     ```sql
     SELECT count(*) FROM objects;                                                  -- = 3（迁移前实测）
     SELECT count(*) FROM objects WHERE type='work' AND category_code IS NULL;      -- = 0
     SELECT count(*) FROM objects o LEFT JOIN categories c ON c.code=o.category_code
       WHERE o.category_code IS NOT NULL AND c.code IS NULL;                        -- = 0
     SELECT normalized, count(*) FROM categories GROUP BY normalized HAVING count(*)>1; -- 空
     SELECT count(*) FROM work_formats;                                             -- 第 5 步前 = 7
     -- 每个遗留自由值都必须有归宿（分类或标签）
     SELECT j.value FROM objects_category_legacy_backup b, json_each(b.categories) j
     WHERE trim(j.value) <> ''
       AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.normalized = lower(trim(j.value)))
       AND NOT EXISTS (SELECT 1 FROM tags t WHERE t.normalized = lower(trim(j.value))); -- 空
     PRAGMA foreign_key_check;                                                      -- 空
     ```

     **回滚**：整个迁移是一个事务，失败即回滚；成功后要回滚只能恢复备份文件（`app.db.bak-*`）。`objects_category_legacy_backup` 保留原始三列，保证「迁后仍能人工重建旧视图」，下一个版本再删。

  6. **命名矩阵（全仓用户可见位置）**：

     | # | 位置 | 现在 | 改成 |
     |---|------|------|------|
     | 1 | 管理页标题 `vocabulary-page.tsx:78` | 管理形态 | **管理分类** |
     | 2 | 管理页副标题 `:81` | 作品形态决定内容的生产方式… | 分类决定内容的归属。改动会立刻同步到新建弹窗、编辑弹窗、详情与导出 |
     | 3 | 目录入口 `directory.tsx:107` | 管理形态 | **管理分类** |
     | 4 | 目录分组 `directory.tsx` | 词表 | **分类与标签** |
     | 5 | 新建弹窗字段 `create-object-dialog.tsx:254` | 作品形态（单选 · 决定内容的生产方式） | **分类**（单选 · 只能选已有分类） |
     | 6 | 新建弹窗空态 `:274` | 还没有可用形态，请管理员先添加一个 | 还没有可用分类，请先添加一个 |
     | 7 | 新建弹窗管理链接 `:259` | 管理 | 管理（文案不变，指向 `/admin/vocabulary/categories`） |
     | 8 | 编辑弹窗 `object-actions.tsx:463` | 分类（逗号分隔，自由文本） | **分类**（单选 chips + 右侧「＋ 自定义」） |
     | 9 | 详情页 `object-detail.tsx:101` | 作品形态 | **分类** |
     | 10 | 详情页 `object-detail.tsx:109` | 分类（自由文本） | **删除该行**（与第 9 行合并为唯一一行） |
     | 11 | 列表副标题 `record-list.tsx:297` | 形态名 · 状态 | 分类名 · 状态（数据源改 `object.category`） |
     | 12 | 检索结果徽标 `search/page.tsx:66` | `object.format` 的形态名 | `object.category` 的分类名 |
     | 13 | 后台对象表 `admin/objects/page.tsx:135,160` | 表头「形态」 | 表头「**分类**」；资产显示「—」 |
     | 14 | 词表管理页 `vocabulary-manager.tsx`（20+ 处） | 形态 / 新增形态 / 全部形态 / 新形态名称 / 形态列表 / 内置形态 / 停用形态 / 删除形态 / 目标形态 | 对应全部改为「分类」；「作品数」改「**对象数**」（资产也计入） |
     | 15 | 删除迁移提示 `vocabulary-manager.tsx:943` | 该形态下还有 N 个作品 | 该分类下还有 N 个对象 |
     | 16 | 错误字段名 `api-error.ts:22` | `format: 作品形态` | `category: 分类` |
     | 17 | 权限标签 `authz.ts:28` | 管理形态词表 | 管理分类词表 |
     | 18 | 权限键 | `vocabulary:format:write` | `vocabulary:category:write` |
     | 19 | 审计动作 `audit-service.ts:165-167` | `vocabulary.format.*` | `vocabulary.category.*`（历史行不改，见风险 A5） |
     | 20 | 导出 `export-markdown.ts:29,52` | `作品 · 形态名`；`分类：<自由文本数组>` | `作品 · 分类名`；`分类：<分类名>`（只一行） |
     | 21 | 图谱抽取文本 `graph-service.ts:141` | `分类：<自由文本数组>` | `分类：<分类名>` |
     | 22 | RAGFlow 文档元数据 `content-service.ts:235` | `meta.format = code` | **键名 `format` 保留**（外部索引契约，避免全量重同步），值改取 `category`；旧文档在下次同步前仍是旧值，不影响检索（该字段当前不参与过滤） |
     | 23 | 管理页路由 | `/admin/vocabulary/formats` | `/admin/vocabulary/categories`（旧路由 308 一年） |
     | 24 | 词表 API 路由 | `/api/vocabulary/formats` | `/api/vocabulary/categories`（旧路由 308 一个版本） |
     | 25 | 词表响应键 | `formats[]` | `categories[]` |
     | 26 | 对象 API 字段 | `format` / `categories` / `primaryCategory` | `category`（code，可 null） |
     | 27 | 列表查询参数 | `category=`（自由文本 JSON 匹配） | `category=`（按 code 匹配；传入中文 label 时服务端按 `normalized` 解析，兼容旧书签） |
     | 28 | 测试夹具 / 断言 | `format: "article"`、`work.format` | `category: "article"`、`work.category` |
     | 29 | `docs/06_API.md` §6 及全文 34 处 | 形态 / format | 分类 / category（本 ADR 实施时同步） |
     | 30 | `docs/09_USER_GUIDE.md` 16 处 | 形态 | 分类（本 ADR 实施时同步） |
     | 31 | `docs/01_ARCHITECTURE.md` §5.9 与表 | 形态 / `work_formats` | 分类 / `categories` |
     | 32 | `docs/12_REQUIREMENTS_V3.md`、`13_DESIGN_V3.md` | 形态（47 / 62 处） | Product / Designer 按本 ADR 同步；**同时修正**「列表有形态筛选」这一与代码不符的描述 |
     | 33 | `docs/15`、`16`、`17` | 历史调研快照 | **不改**。`16_GRAPH_DESIGN.md` 无「形态」字样，唯一「分类」是颜色编码描述，与本 ADR 无关 |

     **判定口径**：实施完成后 `grep -rn "作品形态\|管理形态\|新增形态\|形态列表" src/ tests/` 必须为 0；`grep -rn "\.format\b" src/` 只允许 `content-format.ts`、`formatDateTime`、`Intl.*format` 等无关同名。
  7. **API 契约**：

     | 方法 | 路径 | 权限 | 说明 |
     |------|------|------|------|
     | GET | `/api/vocabulary` | `object:read` | `{ categories: VocabularyCategory[], tags: VocabularyTag[] }`；`VocabularyCategory = { code, label, normalized, sortOrder, state, isSystem, usage }` |
     | POST | `/api/vocabulary/categories` | `object:write`（内联）或 `vocabulary:category:write` | `{ label, code?, reuseExisting? }`；成功 201；`reuseExisting: true` 且命中同名 → 200 返回已有项；否则 409 `CATEGORY_EXISTS` |
     | PATCH | `/api/vocabulary/categories/{code}` | `vocabulary:category:write` | `{ label?, sortOrder?, state? }`；改名重算 `normalized`，冲突 409 |
     | DELETE | `/api/vocabulary/categories/{code}` | `vocabulary:category:write` | `?migrateTo=`；被引用时先迁移再删（事务内改写 `category_code`） |

     - 对象接口：`POST/PATCH /api/objects*` 接受 `category`；作品必填、资产可空；不存在或已停用 → 404（错误 `details.category`）。
     - 对象响应：`category`（code 字符串或 `null`）取代 `format` / `categories` / `primaryCategory`；这是**破坏性字段变更**，仓库内全部调用点同批改完，`docs/06_API.md` 记录迁移说明。
     - `/api/search` 的 `hit.object` 同样把 `format` 换成 `category`（与 ADR-024 同批）。
  8. **自定义新增流（使用者第 1 条）**：
     - **控件**：新增 `CategoryPicker`（单选 chip 网格，启用项按 `sortOrder`；超过 12 项时顶部出现过滤框）与改造后的 `TagField`（多选 chip 网格 + 过滤框）。两者右侧固定一个「＋ 自定义」按钮，打开共用的 `VocabularyQuickCreate` 小弹窗（只填名称）。
     - **不允许自由输入**：输入框只用于过滤，回车只选中已有项；没有精确匹配时提示「没有这个分类/标签，点右侧『自定义』新建」。保存时服务端不再「遇到未知标签就静默建」——`replaceObjectTags()` 改为未知 `normalized` 直接 `ValidationError`（`TAG_NOT_FOUND`），堵住绕过自定义弹窗的入口。这是对 ADR-016 第 7 条「标签可隐式创建」的**收紧**，原升级路径从此生效。
     - **权限与边界**：内联创建向 `object:write` 开放（使用者要求普通编辑者也能新增）。边界四条：① 名称 1–12 字（分类）/ 1–20 字（标签），NFKC 归一后唯一；② 启用分类总数 ≤ 30（沿用 `MAX_ACTIVE_FORMATS`，改名 `MAX_ACTIVE_CATEGORIES`）；③ 标签总数软上限 500，超出只警告；④ 新建项一律 `state=active`、`is_system=false`、`sort_order = max+10`，并写审计 `vocabulary.category.create` / `vocabulary.tag.create`（`details.source = "inline"`、actor）。**不做审核**：单工作区、可随时改名/停用/合并，审核只会让第一次录入卡住。
     - **重名**：前端实时按 `normalized` 查重并提示；服务端对同名但已停用的分类返回 409 `CATEGORY_ARCHIVED`，提示「已停用，请联系管理员启用」，**不自动复活**（避免普通编辑者绕过管理动作）。
  9. **权限迁移**：`permissions` 主键改名不能用 `UPDATE`（`role_permissions.permission_key` 外键 `ON UPDATE NO ACTION`），按「插入新键 → 复制授权 → 删旧链接 → 删旧键」四步：

     ```sql
     INSERT INTO `permissions` (`key`,`label`,`group_key`,`sort_order`)
     SELECT 'vocabulary:category:write','管理分类词表',`group_key`,`sort_order`
     FROM `permissions` WHERE `key` = 'vocabulary:format:write';
     INSERT INTO `role_permissions` (`role_key`,`permission_key`)
     SELECT `role_key`, 'vocabulary:category:write' FROM `role_permissions`
     WHERE `permission_key` = 'vocabulary:format:write';
     DELETE FROM `role_permissions` WHERE `permission_key` = 'vocabulary:format:write';
     DELETE FROM `permissions` WHERE `key` = 'vocabulary:format:write';
     ```

     迁移后断言：`permissions` 仍为 13 行、`vocabulary:category:write` 的授权角色集合与迁移前 `vocabulary:format:write` 完全一致（owner / admin）。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | `work_formats` 升级为 `categories`、`objects.format` → `category_code`、自由文本值并入同一词表；单选 | 一个词表、一条外键、筛选与状态流不变；数据库层就能保证「作品必有分类」。代价是自由多值收敛为单值，多余值转标签（规则 M3），并再重建一次 `objects` |
  | B | 新建 `categories` + `object_categories` 多对多，分类多选 | 不丢任何多值语义；但「作品必须有分类」无法用 CHECK 表达（要触发器）、读路径多一次水合、分类与标签的边界被打散，且与使用者「结构 / 属性」的心智不符。约 2.5 倍改动面 |
  | C | 保留两套数据，只把「形态」文案改成「分类」 | 改动最小；但编辑弹窗的「分类」仍是自由文本，使用者第 1 条（只能选已有 + 自定义）无法实现，等于没解决 |
  | D | 保留 `work_formats` 表名与 `format` 字段，只改 UI 文案 | 内部两套词汇继续存在；下一个开发者仍要猜「format 和 categories 哪个是分类」，正是本轮要消灭的技术债 |

- **影响**：
  - 新增迁移 `drizzle/0007_categories.sql`；`objects` 与 `work_formats` 重建 / 退场；新增 `objects_category_code_idx`、`categories_normalized_uq`；新增留档表 `objects_category_legacy_backup`。
  - 领域层：`BusinessObject.format` / `categories` / `primaryCategory` → `category: string | null`；`WorkObject.category: string`、`AssetObject.category: string | null`；`WorkFormat` 类型改名 `Category`。
  - 服务 / 仓储：`object-service` 的 `format` 校验改 `category`（作品必填、资产可空、停用项不允许新选）；`sqlite-object-repository` 写入 / 筛选 / 水合全部改列；`vocabulary-service` 的 6 个函数改 `category`（`listCategories`、`createCategory`、`updateCategory`、`deleteCategory`、`listActiveCategoryCodes`、`categoryUsage`）；`listVocabulary` 返回 `categories`。
  - UI：`create-object-dialog` 新增分类区（资产 / 作品都有，位于标签上方），作品不再有独立「作品形态」区；`object-actions` 的分类自由文本框替换为 `CategoryPicker`；`TagField` 改为选择优先 + 自定义按钮；`object-detail` 合并两行；`record-list` / `search` / `admin/objects` / `vocabulary-manager` / `directory` 文案与数据源同步。
  - 路由：`/admin/vocabulary/categories`、`/api/vocabulary/categories*`；旧路由 308。
  - 权限：13 项不变，1 项改名；`object:write` 增加「内联创建分类 / 标签」一条能力，不新增权限键。
  - 测试：基线 **32 文件 / 405 项**（2026-11-12 实测全绿），预计改动 12 个文件、新增 `categories-migration.test.ts`、`category-picker` 纯逻辑测试。

- **实施顺序（主程照此执行，不需再问）**：
  1. **迁移与领域类型**：`0007` + `schema.ts` + `domain/objects.ts` + `domain/vocabulary.ts`；先在 `data/app.db` 副本上跑通验证查询，再进测试库。
  2. **仓储与服务**：对象 CRUD、筛选、水合；词表服务六个函数改名；`replaceObjectTags` 收紧未知标签。此步结束跑 `npm test`，只允许预期内的断言改动。
  3. **API 与权限**：新路由 + 308 旧路由；权限键迁移；审计动作改名；`toActor` 透传到内联创建。
  4. **UI 文案与控件**：`CategoryPicker`、`TagField` 改造、`VocabularyQuickCreate`；新建 / 编辑 / 详情 / 列表 / 检索 / 后台 / 管理页；按命名矩阵逐条核。
  5. **文档**：`06_API`、`09_USER_GUIDE`、`01_ARCHITECTURE`；12/13 交由 Product / Designer。
  6. **收尾**：`grep` 断言、全量测试、迁移演练报告。

- **验收标准**：
  1. 在 `data/app.db` **副本**上跑迁移：对象数 3、2 条作品 `category_code = 'article'`、1 条资产若有「学习」则 `category_code` 指向新建的「学习」词条、`foreign_key_check` 为空、无孤儿 code、无重复 `normalized`、遗留值查询为空。
  2. 新建作品：分类区位于标签上方，默认选中第一个启用分类；不选不能提交；点「＋ 自定义」输入「播客」→ 立即出现在 chips 并选中 → 保存 → 刷新后仍在。新建资产：分类区同样存在，可不选。
  3. 编辑内容：分类是单选 chips，不能输入任意文本；标签是多选 chips，回车不会创建新标签；两者都能通过「自定义」新建并自动选中。
  4. 全站文案：任务栏目录、管理页、新建 / 编辑 / 详情 / 列表 / 检索 / 导出 / 后台对象表只出现「分类」，`grep` 断言为 0；详情页只有一行「分类」。
  5. 权限：`editor` 可内联创建并保存，不能改名 / 停用 / 删除（403）；`viewer` 只能看；`owner/admin` 管理动作正常；迁移后 13 项权限与授权角色数不变。
  6. 旧地址：`/admin/vocabulary/formats` 与 `/api/vocabulary/formats` 308 到新地址；`/api/vocabulary` 不含 `formats` 键。
  7. `npm test` 全绿（新基线在实施时更新），新增迁移 / 词表 / 仓储测试 ≥ 10 项。
  8. 回滚演练：恢复 `app.db.bak-*` 后旧版本应用可正常启动、旧编辑弹窗能读出原 `categories` 与 `format`。

- **影响范围**：ADR-016（命名与权限条款）、ADR-019（权限键）、06_API、09_USER_GUIDE、01_ARCHITECTURE、05_CHANGELOG、12 / 13（Product / Designer 同步）

---

## ADR-024：检索的模糊查询与语义混合

- **状态**：已采纳，**已实施**（2026-11-12 设计，2026-11-13 按代码核实改状态）。依据：`/api/search` 已支持 `mode=hybrid|lexical|semantic`（`src/lib/search-query.ts` 的 `searchModes` / `DEFAULT_SEARCH_MODE`，非法值 400）；对象级六级权重排序已在 `src/server/services/search-service.ts` 落地；语法错误走 `QUERY_SYNTAX`（`src/domain/errors.ts` → `respond.ts` 映 400）；首页内联预览由 `src/components/galaxy-home.tsx` + `src/hooks/use-search-preview.ts` 实现（≥2 字、200ms 防抖、`mode=lexical&limit=8`）；`docs/06_API.md` 第 5 节已按本 ADR 写全参数与响应。依赖 ADR-023 的字段改名（`hit.object.category`）；**取代** ADR-018 第 3 条「表单跳 `/search?q=`，不做即时联想、不发 XHR」的结论——首页改为输入即内联预览（≥ 2 字、200ms 防抖、8 条、`mode=lexical`、不碰 RAGFlow），`/search` 保留为完整结果页；不改变 ADR-001 的分层（RAGFlow 仍是正文语义的唯一来源），不引入新服务或新依赖。
- **背景**：
  1. **现状只有语义召回**：`GET /api/search` → `searchContent()`（`search-service.ts`）把 `q` 原样交给 RAGFlow `retrieve`，只做归属、归档、库别过滤；SQLite 侧没有任何关键词匹配。RAGFlow 不可用或未建 dataset 时，搜索直接返回空 / 报错。
  2. **首页搜索框只是跳转**：`galaxy-home.tsx` 提交后 `router.push('/search?q=')`，没有预览、没有防抖、没有键盘选择；`/search` 页只有语义结果与阈值下拉。
  3. **正文不在 SQLite**：正文存 RAGFlow，业务库只有 `title` / `description` / 分类 / 标签。因此词法层只能覆盖**元数据**，正文关键词仍由语义层承担——这个边界必须写进产品文案，不能假装词法搜得到正文。
  4. **旧项目可借鉴的能力**（`D:\projects\Personal Asset & Knowledge Platform`）：`src/lib/search-query.ts` 支持 `title/content/tags/categories/description` 字段前缀、引号短语、`AND/OR/NOT`、`-` 排除、`~` 编辑距离；`command-palette.tsx` 是 **180ms 防抖、最少 2 字、约 12 条结果、↑↓/Enter/Esc** 的顶栏搜索。使用者要求「参考上一版并优化」。
  5. **规模目标**：1 万对象、约 5 万条 `object_tags` 链接，单用户单工作区。
  6. **技术事实**：本机 SQLite 3.53.4，`ENABLE_FTS5 = 1`（已实测）。

- **决策**：

  1. **词法层用 SQLite `instr()` 子串匹配，不用 FTS5**：
     - 中文没有空格分词；FTS5 默认 `unicode61` 把连续汉字当一个 token，`MATCH '知识'` 匹配不到「个人知识系统」；`trigram` 分词器要求查询 ≥ 3 字符，2 字中文词（「写作」「复盘」）直接失效——而 2 字正是中文最常用的查询粒度。
     - 自建分词 / 外部分词器意味着新增依赖与一份索引副本；`categories` / `tags` 改名后还要靠触发器同步，正是「两套真相」的复发点。
     - `instr(lower(col), ?) > 0` 天然支持任意长度子串、无需转义 `%` / `_`、不会因用户输入拼出非法 SQL；1 万行 × 4 个字段的全表扫描在毫秒级，远低于语义调用的网络开销。
     - **预留切换点**：对象数超过 10 万或词法 p95 超过 150ms 时，另开 ADR 评估 FTS5 `trigram` + 2 字查询回退 `instr` 的双路径；本期不做。
  2. **归一化：写入时落「搜索影子列」，查询时同一函数**：
     - 新增纯函数 `normalizeSearchText()`：NFKC（全角转半角）→ 小写 → 连续空白压成一个空格 → trim。
     - `objects` 增加 `title_norm`、`description_norm` 两列（`TEXT NULL`），由 `sqlite-object-repository` 在 create / update 时写入；迁移 `0008` 回填存量。这样全半角、英文大小写都能命中，且不依赖 SQLite 做不到的 NFKC。
     - 分类与标签不建影子列：`categories.normalized`（ADR-023 新增）与 `tags.normalized` 本身就是归一化键，改名时同步更新，天然单一真相。
     - 查询串先经同一函数归一化再进 SQL；`q` 的原始文本只用于展示与 `question` 回显。
  3. **查询语法：小而确定的子集**（明确不追求旧项目的完整布尔表达式）：

     | 语法 | 行为 | 示例 |
     |------|------|------|
     | 空格分隔 | 全部满足（隐式 AND） | `写作 复盘` |
     | `"…"` | 短语，整段子串匹配 | `"个人知识系统"` |
     | `title:` / `标题:` | 只匹配标题 | `title:复盘` |
     | `desc:` / `描述:` | 只匹配描述 | `desc:模板` |
     | `category:` / `分类:` | 只匹配分类名 | `分类:课程` |
     | `tag:` / `标签:` | 只匹配标签名 | `标签:工具类` |
     | `-词` | 排除（对上述任一字段命中即排除） | `复盘 -草稿` |
     | `AND` | 与空格等价，兼容旧习惯 | `写作 AND 复盘` |
     | `OR` / `NOT` / 括号 | **不支持**：`OR` 与括号返回 400 `QUERY_SYNTAX` 并给可操作提示；`NOT` 与 `-` 等价 | — |
     | `~` | **不支持**：子串匹配已经是「模糊」，编辑距离在 1 万对象上要全量算 Levenshtein，收益不成立。输入 `~` 按普通字符处理并在结果页给一次提示 | — |
     | 未知 `x:` | 按普通文本处理（与旧项目一致，避免把 `http://` 之类误判为字段） | — |

     - 语法错误（未闭合引号、只有 `-`、`OR`、括号）→ 400 `QUERY_SYNTAX`，`details.position` 给出出错位置；`/search` 页在输入框下方显示原文与该位置，不发请求。
     - 少于 2 个字符（归一化后）→ 200 + 空结果 + `hint: "至少输入 2 个字"`；首页预览直接不发请求。中文单字歧义太大，旧项目同样以 2 字为门槛。
  4. **匹配与排序（对象级，确定性）**：

     | 层级 | 命中 | 分值 |
     |------|------|------|
     | T1 | 标题与查询（单词查询）完全相等 | 100 |
     | T2 | 标题包含任一词 / 短语 | 80（前缀命中 +10） |
     | T3 | 分类名精确相等 70；标签名精确相等 65 | 70 / 65 |
     | T4 | 分类名或标签名包含 | 50 |
     | T5 | RAGFlow 正文片段命中 | `30 + 15 × similarity`（30–45） |
     | T6 | 描述包含 | 20 |

     - 同一对象多条证据取**最高层**计分，`matchedFields` 取并集；同层按 `updatedAt` 倒序，再按 `id` 升序保证稳定。
     - **对象级去重**：一个对象只出一条结果；语义层同对象的多个 chunk 只保留相似度最高的一条，其余 chunk 数记入 `chunkCount`。
     - 为什么元数据排在正文之前：用户输入短词时，标题 / 分类命中几乎总是「我要找的那条」；把语义片段排前面会让搜索结果看起来「答非所问」。描述放最后，因为它常是套话。
  5. **摘要与高亮**：词法命中用 `description` 生成摘要（命中词附近截 300 字），复用 `buildHighlightSnippet()`（纯文本 + `<mark>`，不把 HTML 交给浏览器）；无描述时摘要为「分类：X · 标签：Y」。语义命中沿用 RAGFlow 的 `highlight`。摘要只用于展示，不参与排序。
  6. **混合策略：始终并行，语义失败只降级不报错**：
     - `mode = hybrid | lexical | semantic`（API 参数，默认 `hybrid`）；`lexical` 完全不调用 RAGFlow，`semantic` 完全不查 SQLite。
     - 词法查询与 RAGFlow 召回并行；RAGFlow 设 **3 秒超时**，超时 / 网络错 / 未建 dataset 都记 `semantic.status = "timeout" | "unavailable" | "no_dataset"`，词法结果照常返回；页面上给一条中性提示「语义检索暂不可用，当前只显示关键词匹配结果」，不出错误页。
     - `threshold` 只作用于语义层（原样透传 RAGFlow），对词法结果**不生效**；响应里用 `semantic.thresholdApplied: true` 说明，`/search` 页在阈值下拉旁标注「仅影响语义结果」。`mode=lexical` 时该参数被忽略且不报错。
  7. **`/api/search` 响应（增量扩展，不删旧字段）**：

     ```jsonc
     {
       "question": "写作 复盘",
       "mode": "hybrid",
       "hits": [ /* 合并后的对象级结果，见下 */ ],
       "total": 7,
       "counts": { "lexical": 5, "semantic": 4, "merged": 7 },
       "lexical": { "total": 5, "truncated": false, "hint": null },
       "semantic": { "total": 4, "status": "ok", "thresholdApplied": true },
       "library": null
     }
     ```

     - `hits[]` 保留现有全部键（`chunkId` / `content` / `highlight` / `similarity` / `documentId` / `documentName` / `refId` / `role` / `object`），词法独有项这些键为 `null`，**不删键**；新增 `source: "lexical" | "semantic" | "both"`、`score`、`matchedFields: ("title"|"description"|"category"|"tag")[]`、`chunkCount`。
     - `object` 里的 `format` 按 ADR-023 换成 `category`。
     - `total` 从「语义命中数」改为「合并去重后的对象数」；旧消费者若只关心语义，读 `semantic.total`。这是一次**语义变化**，在 `06_API.md` 与变更记录里写明。
     - 兼容：新增字段全部可选；`mode=semantic` 时 `hits` 与今天的语义结果逐字段一致（除 `object.format → category`）。
  8. **首页搜索框（使用者第 4 条）**：
     - **输入即预览**：≥ 2 字、**200ms 防抖**（旧项目 180ms；取 200 减少请求）、`AbortController` 取消在途请求、序号比对丢弃过期响应；只调 `mode=lexical&limit=8`，**不碰 RAGFlow**，保证输入不掉帧。
     - **中文输入法**：`compositionstart` / `compositionend` 期间不触发查询，结束后再防抖，避免拼音中间态打出无意义请求。
     - **键盘**：↑ / ↓ 移动、`Enter` 打开选中项（无选中则进 `/search?q=`）、`Esc` 先关面板再清空、`⌘K` / `/` 聚焦（沿用现有）；`aria-combobox` + `aria-activedescendant` + `role=listbox/option`。
     - **结果项**：标题（命中词高亮）+ 类型 / 分类 / 标签一行 + 「N 条 · 回车查看全部」页脚；面板最大高 `50dvh`，移动端全宽；点击外部关闭。
     - 未登录：沿用现状——输入框渲染但禁用，提示「登录后可检索内容」，不发请求。
     - `/search` 页：结果改为**一个对象级列表**，每条带来源徽标「标题/分类命中」或「正文片段」；顶部保留阈值、库别与示例；语义不可用时显示中性提示而不是空状态。
  9. **性能与上限**：
     - 目标：1 万对象、5 万标签链接下，词法 p95 ≤ **60ms**（服务端，不含网络）、首页预览 p95 ≤ **30ms**；合并 + 摘要 ≤ 10ms。
     - SQL 只跑一条候选查询：`WHERE owner_sub = ? AND deleted_at IS NULL AND archived_at IS NULL` + 每个词一个 `instr(...)` 条件；`LIMIT 501`，取到 501 条即 `truncated = true` 并只取前 500（在响应里明示「结果过多，请加关键词」）。
     - 索引：新增 `objects_owner_scope_idx (owner_sub, deleted_at, archived_at)`、`objects_category_code_idx (category_code)`；标签过滤走 `object_tags` 主键与 `tags_normalized_uq`。`instr` 本身不走索引，靠 owner 索引把扫描面收敛到当前用户。
     - 不 N+1：候选对象一次取回，标签按 `object_id IN (...)` 一次水合（沿用仓储现有批量水合）。
  10. **安全**：只返回 `owner_sub = 当前会话`、`deleted_at IS NULL`、默认 `archived_at IS NULL` 的对象（与现有语义检索一致）；`object:read` 必需；`q` ≤ 200 字；所有值参数化绑定；高亮只经 `buildHighlightSnippet` 输出纯文本片段，不 `dangerouslySetInnerHTML`；错误信息不回显数据库原文。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | `instr` 子串 + 影子归一列 + 对象级排序，语义并行 | 中文 2 字可用、零新依赖、改名即时生效；代价是每次全表扫（1 万级可接受），正文搜不到（交给语义层） |
  | B | FTS5 `trigram` + 外部内容表 | 有索引、可扩展；但 2 字查询失效、触发器同步与改名耦合、多一套影子表，本期收益为负 |
  | C | FTS5 `unicode61` + 自建中文分词 | 分词质量不可控、新增词典与依赖，且分词边界与用户预期不一致 |
  | D | 只扩 RAGFlow 的关键词召回 | 不改库；但 RAGFlow 不可用时搜索完全失效，且中文关键词召回不可控，正是使用者要修的问题 |
  | E | 词法优先、语义只在词法为空时兜底 | 请求少；但「词法命中 30 条就完全不看语义」会漏掉正文相关，用户体验不可预期 |

- **影响**：
  - 新增 `src/lib/search-query.ts`（解析 + 归一化 + 评分纯函数，名字沿用旧项目但实现更小）、`src/server/repositories/sqlite-object-repository.ts` 的 `lexicalSearch()`、`src/server/services/lexical-search-service.ts`；`search-service.ts` 变为编排层（词法 + 语义 + 合并），现有 RAGFlow 调用抽成内部函数，行为不变。
  - 迁移 `0008_search_norm.sql`：`title_norm` / `description_norm` 两列 + 回填 + `objects_owner_scope_idx`；`schema.ts` 同步。
  - `galaxy-home.tsx` 从「纯表单」升级为 combobox（约 150 行客户端逻辑，抽 `use-search-preview.ts` 便于单测）。
  - `/search` 页结果组件从 `HitCard` 拆成「对象级卡片 + 来源徽标」；阈值旁加「仅影响语义结果」说明。
  - 测试：新增 `tests/lib/search-query.test.ts`、`tests/lib/search-rank.test.ts`、`tests/server/lexical-search.test.ts`、`tests/server/search-service-hybrid.test.ts`；改 `search-service.test.ts` 与 `search-params.test.ts`。

- **实施顺序**：
  1. 纯函数：`normalizeSearchText`、解析器、评分器、摘要（全部无 IO，先写测试）。
  2. 影子列迁移 + 仓储 `lexicalSearch`（含归档 / 软删 / 归属 / 库别过滤）。
  3. `search-service` 编排 + `/api/search` 响应扩展 + `mode` 参数 + 3s 超时降级。
  4. `/search` 页合并列表与状态提示。
  5. 首页 combobox 预览 + 键盘 / IME / 移动端。
  6. 文档（06_API 检索一节、09_USER_GUIDE 检索一节）与性能实测。

- **验收标准**：
  1. 中文子串：标题含「个人知识系统」，输入 `知识` 命中；输入 `知识 系统` 仍命中（AND）；`title:知识` 命中，`tag:知识` 不命中。
  2. 归一化：全角 `ＡＢＣ` 与半角 `abc` 都能命中同一标题；连续空格不影响；分类 / 标签改名后立即按新名命中（无需重建索引）。
  3. 排序：标题完全相等 > 标题包含 > 分类/标签 > 正文片段 > 描述；同层按更新时间倒序；结果按对象去重，一个对象只出现一次。
  4. 语义降级：停掉 RAGFlow 后搜索 200、词法结果完整、页面显示「语义检索暂不可用」；`mode=lexical` 不产生任何 RAGFlow 请求；3 秒超时生效。
  5. 首页：输入 1 字不发请求；2 字后 200ms 内出预览；快速连打只保留最后一次；中文输入法拼写过程不发请求；↑↓/Enter/Esc/⌘K 全部可用；移动端不遮挡输入框。
  6. 安全：`viewer` 可搜；未登录 401；他人对象、已删除、已归档对象不出现；`q` 超 200 字 400；`OR` / 未闭合引号 400 且带位置。
  7. 性能：1 万对象夹具下词法 p95 ≤ 60ms、预览 p95 ≤ 30ms（本地实测记录进 `08_RUN_LOG`）；`EXPLAIN QUERY PLAN` 显示使用 `objects_owner_scope_idx`。
  8. 对照旧项目 3 条用例（标题前缀 + 引号短语 + `-` 排除）结果一致；`npm test` 全绿。

- **风险**：
  | # | 风险 | 应对 |
  |---|------|------|
  | S1 | 影子列 `title_norm` / `description_norm` 与主列漂移（绕过仓储写入） | 所有写入只经 `sqlite-object-repository`；create / update 同一函数生成；迁移回填；测试断言「写入后 norm 等于 normalize(title)」 |
  | S2 | 1 万级全表 `instr` 随数据增长退化 | 先实测再上线；超过 10 万或 p95 > 150ms 时按第 1 条的切换点另开 ADR |
  | S3 | 用户按旧项目习惯输入 `OR` / `~` 被拒或降级 | 错误信息给替代写法（`OR` → 分两次搜索 / 标签筛选；`~` → 已默认模糊）；`/search` 页帮助文字列出支持语法 |
  | S4 | 中文子串误命中（「学习」命中「学习资料」） | 词越多越精确；提供字段前缀与短语；不做分词是明确取舍，写进用户指南 |
  | S5 | 语义超时让搜索「感觉变慢」 | 3 秒硬超时、词法先行返回、页面中性提示；首页预览完全不依赖语义 |
  | S6 | 合并后 `total` 语义变化影响旧调用方 | `semantic.total` 保留原义；`06_API.md` 变更记录标注；仓库内调用点同批改 |
  | S7 | 高亮与归一化后的匹配位置不一致（全角 / 大小写） | 高亮是对原文本的 best-effort 大小写不敏感匹配，不承诺逐字符精确；断言只验证包含关系 |
  | S8 | 拼音 / 首字母搜索缺失 | 明确不在本期；记为 v1.5 候选（需拼音词典与额外列） |

- **影响范围**：06_API、09_USER_GUIDE、01_ARCHITECTURE（检索链路）、05_CHANGELOG、08_RUN_LOG（性能实测）、10_BACKLOG（拼音 / 多值分类）

---

## ADR-025：大模型供应商配置与凭据存储

- **状态**：已采纳·已实施（2026-11-13）
- **日期**：2026-11-13
- **实施说明（2026-11-13）**：表名最终定为 **`settings`**（列 `key` / `value_encrypted` / `updated_at` / `updated_by`，`updated_by` 非空、存操作者 sub 快照）；下文 `app_settings(value_enc …)` 是最初草稿的形状。其余决策（AES-256-GCM + HKDF、独立 `SETTINGS_ENC_KEY`、权限 13 → 15、`test` / `apply` 分离、60 秒健康检查与回滚）均按原文落地。
- **背景**：图谱页 0 实体，实测根因在模型侧太慢，不是链路接错：
  - `infra/lightrag/.env` 当前是 `LLM_BINDING=ollama`、`LLM_MODEL=deepseek-r1:7b`、`LLM_BINDING_HOST=http://127.0.0.1:11434`、`LLM_TIMEOUT=300`；本机无 GPU，实测生成约 **7 tokens/s**，一篇中等长度内容的分块实体抽取远超 300 秒。
  - `infra/lightrag/lightrag.err.log` 里 `ReadTimeout` 命中 **16 次**，4 篇内容全部抽取失败；报错串只剩 `C[1/4]: doc-…-chunk-000:`，页面的失败卡片因此没有可读原因（该问题由图谱线另行修复，本 ADR 不重复设计）。
  - 改模型要手改 `infra/lightrag/.env` 再手动重启进程：没有审计，没有校验，也没有任何地方能回答「现在保存的配置到底生效了没有」。
  - **三处与任务书不一致的现状（已实测，必须先裁决）**：

    | 任务书假设 | 仓库实际 | 本 ADR 的裁决 |
    |---|---|---|
    | 有 `AUTH_SECRET` | `grep -rn "AUTH_SECRET" src/ scripts/` 命中 **0**；`.env.local` 只有 `LOGTO_COOKIE_SECRET` / `LOGTO_APP_SECRET` | 新增专用变量 **`SETTINGS_ENC_KEY`**，不复用 Logto 的 cookie secret（理由见第 2 条） |
    | 迁移编号 `0008_settings.sql` | `drizzle/0008_search_norm.sql` 已占用（ADR-024） | 改用 **`drizzle/0009_settings.sql`** |
    | `.env.example` 里有 `OPENAI_API_KEY` 等可作回退 | `src/`、`scripts/` 对该组变量**零读取**，是历史遗留 | 不把它当回退来源；DB 是唯一真相源，`.env.example` 只保留说明 |

- **决策**：
  1. **配置落库，DB 是唯一真相源**：新表 `app_settings(key TEXT PK, value_enc TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NULL)`，本次只有一行 `key = "llm"`，值是一整组配置的**加密 JSON**（`provider / baseUrl / model / apiKey / timeoutMs`）。
     - 一 key 存一整组，而不是一字段一行：`test` 与 `apply` 天然需要一组彼此一致的值，按行拆开会出现「`provider` 已改成 openai、`apiKey` 还是 ollama 的默认占位」这种半更新态，而它只能靠额外的事务约束来防。
     - 迁移 **`drizzle/0009_settings.sql`**（编号理由见背景表）。
  2. **密钥加密：AES-256-GCM，密钥来自专用环境变量 `SETTINGS_ENC_KEY`**（32 字节随机值，base64 或 hex 写进 `.env.local`；生成命令 `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`）。
     - 派生：`HKDF-SHA256(SETTINGS_ENC_KEY, salt="pakp.settings.salt.v1", info="pakp.settings.aes-256-gcm")` → 32 字节密钥；IV 每次随机 12 字节，存储格式 `v1.<iv-b64url>.<tag-b64url>.<ciphertext-b64url>`。**没有 AAD**：草稿设想的「AAD 绑定 key 名」未实现，防串行的责任因此落在调用侧（`key` 与密文一起读出，不允许跨 key 复用）；将来真出现多 key 时再升 `v2` 补 AAD，版本前缀已留出升级位。
     - **不沿用任务书的 `AUTH_SECRET`**：这个变量在本仓库不存在。**也不复用 `LOGTO_COOKIE_SECRET`**：轮换 Logto cookie secret 会让库里所有已存 API key 当场解不开（密文还在、解密密钥变了），而且 cookie secret 的暴露面比一个只用于设置的密钥大得多。轮换 `SETTINGS_ENC_KEY` 同理：解不开时 `SecretBoxError` 给固定文案「应用密钥已更换或密文被篡改，请重新录入 API Key」，**解密失败不得自动清空该行**，步骤写进 `07_PLAYBOOK`。
     - `SETTINGS_ENC_KEY` 缺失或格式错误时：**读接口返回 `hasKey=false` 并带 `keyError: "未配置加密密钥"`，写接口 503 `SETTINGS_KEY_MISSING`**。绝不静默回落到默认密钥——默认密钥等于明文。
     - **诚实边界（必须写进文档，防止误解）**：`apply` 之后明文 API key 仍会落在 `infra/lightrag/.env`，因为 LightRAG 只从环境变量读模型配置。这层加密保护的是**业务库、数据库备份、导出产物、接口与日志**，不是「本机磁盘上的全部副本」。该文件已在 `.gitignore`（`/infra/lightrag/.env`）里，不入库。
  3. **权限：新增 `settings:read` / `settings:write`，权限清单由 13 项变为 15 项**（修订 ADR-019 第 3 条）：owner / admin 全有，editor / viewer 皆无。`requirePermission` 仍是唯一强制层；`authz.ts` 的 `PERMISSIONS`、`ROLE_PERMISSIONS` 与 `permissions` 表随迁移同批更新，ADR-019 第 2 条的启动一致性校验会守住「代码加了、库里没有」。
     - 只授管理员：这份配置是**全局**的——同一个 LightRAG 实例、同一个图库（ADR-011），editor 改它等于改所有人的抽取行为。
  4. **接口四件套**（`src/app/api/settings/llm/**`），任何响应都不含明文：
     - `GET /api/settings/llm` → `{ provider, baseUrl, model, timeoutMs, hasKey, keyMasked, appliedToLightrag, updatedAt }`（实现未返回 `updatedBy`；操作者信息只在审计里，符合「接口不回多余凭据线索」）。
       - `keyMasked` 取前 4 + 后 4（`sk-…abcd`），短于 12 位只给 `••••`，空则 `null`。
       - `appliedToLightrag` 是**现算的布尔**，不是存下来的标记：把 DB 配置与 `infra/lightrag/.env` 的 `LLM_BINDING / LLM_MODEL / LLM_BINDING_HOST / LLM_TIMEOUT` 逐项比对，全等为 `true`；读不到 `.env` 或任一项不同为 `false`。页面只呈现「已生效 / 未生效（需应用）」两态，不编第三态。
     - `PUT /api/settings/llm` → 校验：`provider ∈ {openai, deepseek, qwen, custom, ollama}`；`baseUrl` 必须 `https://`，或 `http://` 且主机为 `localhost / 127.0.0.1 / ::1 / RFC1918`；`model` 非空、≤ 100 字符；`timeoutMs ∈ [30000, 1800000]`。**`apiKey` 省略 = 保持原值，显式空串 = 清除**——否则「只想改超时」的请求会把密钥抹掉，这是这类表单最常见的坑。保存**不重启、不自动 apply**，返回与 GET 同形。
     - `POST /api/settings/llm/test` → 向 `{baseUrl}/chat/completions` 发最小请求（`max_tokens: 8`、内容 `ping`、客户端超时 10s），返回 `{ ok, latencyMs, model, error? }`。错误只归四类：`401 密钥无效` / `404 路径或模型不存在` / `超时` / `网络不可达`，**不透传上游响应体**（它可能回显请求头）。
     - `POST /api/settings/llm/apply` → 写 `infra/lightrag/.env` 并重启 `lightrag-server`，六步：
       1. 备份：`.env` → `.env.bak-<UTC 时间戳>`（同一目录）。
       2. **逐键替换，不整文件重写**：只改 `LLM_BINDING / LLM_MODEL / LLM_BINDING_HOST / LLM_BINDING_API_KEY / LLM_TIMEOUT`，保留注释、`EMBEDDING_*`、`LIGHTRAG_API_KEY` 等全部其余行；缺失键追加到 `# LLM` 段尾。写入前**拒绝任何含 `\n` / `\r` 的值**（否则一个换行就能注入出新的 env 行）。落盘用临时文件 + rename，避免半写。
       3. 结束 `lightrag-server` 进程：**只按 `lightrag-server` 匹配并只杀它**，绝不碰 9381 的 embedding 服务、Ollama 与任何容器；匹配不到就报错退出，不猜 PID。
       4. 用 `infra/lightrag/start.ps1` 里那条启动命令（同一工作目录）重新拉起。
       5. 轮询 `GET /health` 最多 60s。
       6. 任一步失败 → 用备份覆盖 `.env`、按原配置重启、返回 502，并说明「已回滚到 `<备份时间戳>` 的配置」。
     - 审计：`apply` 写 `settings.llm.apply`、`PUT` 写 `settings.llm.update`，`detail` 只记 `provider / baseUrl / model / 掩码 / 备份文件名`。**审计、日志、错误响应、异常栈一律不含明文 key**；实现上 key 只出现在「加解密函数」与「上游请求头」两处。
  5. **provider 与 LightRAG 环境变量的映射（唯一的写入口径）**：

     | provider | `LLM_BINDING` | `LLM_BINDING_HOST` | `LLM_BINDING_API_KEY` |
     |---|---|---|---|
     | `openai` / `deepseek` / `qwen` / `custom` | `openai` | 用户填的 `baseUrl`（不带 `/chat/completions`） | 用户填的 key |
     | `ollama` | `ollama` | `http://127.0.0.1:11434`（固定，忽略 `baseUrl`） | 占位 `ollama`，不写用户 key |

     `LLM_TIMEOUT` 取 `timeoutMs / 1000` 的整数秒。`EMBEDDING_*` 一行都不动（ADR-001：共用 bge，不共用向量库）。
  6. **可测性**：`src/server/services/llm-settings-service.ts` 收 `env`、`spawn`、`envPath` 等依赖，单测用临时目录 + 假 spawn，**测试里绝不启动真实进程**。
  7. **生效语义**：保存 ≠ 生效。页面必须同时显示「已保存」与「生效中（`appliedToLightrag`）」两件事；`apply` 是唯一让配置落到 LightRAG 的动作，且必须提示「重启会打断正在进行的抽取」。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | DB + AES-256-GCM（`SETTINGS_ENC_KEY`）+ 掩码接口 + 显式 apply | 有审计、有校验、有「是否生效」的答案；代价是多一个环境变量与一次显式重启 |
  | B | 维持手改 `infra/lightrag/.env` + 手动重启 | 零代码；但没有界面（正是使用者要的）、没有审计、没有校验，改错一个键只能靠日志发现 |
  | C | 明文存 DB | 实现最省事；但数据库备份、`data/app.db` 拷走、导出、错误日志任意一处泄漏就是终局泄漏 |
  | D | 不落库，页面每次输入、直接转发或只写 `.env` | 免存储；但无人值守的抽取任务没有 key 可用，每次重抽都要人重填，且仍要写 `.env`，等于用一个更差的入口换掉更好的入口 |
  | E | 用 Windows 凭据管理器 / OS keyring | 本机更安全；但 LightRAG 仍只认环境变量，明文最终还是要落到 `.env`，多一层依赖却没消除主要暴露面 |

- **对 ADR-010 的修订**：LLM 从「固定 Ollama `deepseek-r1:7b`」改为**可配置的 OpenAI 兼容供应商**，默认值不变（仍指向本机 Ollama，未配置时行为与今天一致）。Embedding（bge-large-zh-v1.5 @ 9381）与文件存储两条**不变**。ADR-010 的「本机无 GPU，7B 是唯一可用 LLM」作为事实保留，不再作为约束。

- **影响**：
  - 新增迁移 `drizzle/0009_settings.sql` 与 `settings` 表（列名见「实施说明」）；`src/server/db/schema.ts` 加定义。
  - `src/server/authz.ts`：`PERMISSIONS` 13 → 15，矩阵随之更新；迁移灌入两个新 key。
  - 新增 `src/server/security/secret-box.ts`（加解密 / 掩码 / 取密钥）、`src/server/services/llm-settings-service.ts`（读写 / test / apply）、`src/app/api/settings/llm/{route.ts,test/route.ts,apply/route.ts}`、`src/app/admin/settings/llm/page.tsx`。
  - 导航：第一列「系统」（`NavRail` 的 `adminItem`）进入后，第二列 `AdminDirectory` 的**「系统」分组**新增「大模型」，与「系统状态 / 审计日志」同级；非管理员整项不渲染（与 ADR-019 第 9 条同一做法）。
  - 设计稿：`docs/19_DESIGN_LLM_PREVIEW.md` 的 A 部分；本 ADR 只定契约，不定视觉。

- **风险**：

  | # | 风险 | 应对 |
  |---|------|------|
  | K1 | 密钥从日志 / 审计 / 错误串泄漏 | 审计 detail 只存掩码；上游错误按四类归一，不透传响应体；单测断言「序列化后的响应与审计行不含 key 子串」 |
  | K2 | `apply` 重启打断在途抽取，正在跑的文档丢失进度 | 重启前查 LightRAG 是否有处理中的文档，有则要求二次确认（30 秒内可取消）；被打断的文档需要重新抽取（与图谱线的「重新抽取」同批） |
  | K3 | 配置是全局的，多账号共用同一个 LightRAG 图库 | 本 ADR 明确：设置不按账号区分（ADR-011 的单实例前提）。单机单 owner 下无实际冲突；将来多账号同时使用需按 ADR-011 的强隔离条件重估 |
  | K4 | `.env` 写到一半、或键替换吃掉注释与其他配置 | 临时文件 + rename 原子落盘；逐键替换；apply 后 `git diff --no-index` 式比对，断言只有 5 个 `LLM_*` 行变化（单测用临时目录验证） |
  | K5 | Windows 进程重启不可靠（同名进程、被其他终端拉起） | 只匹配 `lightrag-server`，找不到就报错不猜；失败一律回滚并保留备份文件 |
  | K6 | 轮换 / 丢失 `SETTINGS_ENC_KEY` → 已存密钥全部解不开 | 格式带 `v1.` 版本前缀，轮换需重录一次 key；恢复与轮换步骤写进 `07_PLAYBOOK`，并明确「换密钥不等于换 API key」 |
  | K7 | 「测试连接通过」被误解为「抽取会变快」 | `test` 只证明连通与鉴权，不证明吞吐；页面文案分两行写清，验收项里也分开 |
  | K8 | `baseUrl` 被填成任意内网地址或 `file:` 之类协议 | 白名单 scheme + 私网限制；写入 `.env` 前再次校验（防止绕过 UI 直接调接口） |

- **验收要点**：
  1. `curl` 实测四个接口：`GET` 只返回掩码与 `hasKey`；`PUT` 后 `GET` 立即反映；`POST /test` 对错误 key 返回 401 类原因、对正确 key 返回延迟；`POST /apply` 后 `GET` 的 `appliedToLightrag` 变 `in-sync`。
  2. editor / viewer 调用四个接口全部 403，且 `audit_events` 有 `denied` 记录。
  3. `.env` 前后 diff 只有 5 个 `LLM_*` 行变化，`EMBEDDING_*`、`LIGHTRAG_API_KEY` 与注释逐字不变；备份文件存在。
  4. 故意把 `baseUrl` 写成不可达地址后 `apply`：服务回滚，`.env` 与重启前逐字一致，LightRAG 仍可用。
  5. 单测：加密往返、AAD 不匹配时解密失败、掩码长度边界、`apiKey` 省略与空串两种语义、403、校验边界、`.env` 生成与回滚（临时目录 + 假 spawn）。
  6. 门禁：`npm run typecheck`、`npm run lint`、`vitest run --maxWorkers=2` 全绿。

- **影响范围**：01_ARCHITECTURE（模型接入层）、04_INTEGRATION、06_API、07_PLAYBOOK（密钥轮换与回滚）、09_USER_GUIDE、05_CHANGELOG

---

## ADR-026：知识内容预览（作品 / 资产内容弹窗）

- **状态**：已采纳·已实施（2026-11-13，工作台与详情两入口；检索与图谱入口待接）
- **日期**：2026-11-13
- **实施说明（2026-11-13）**：本轮先接工作台列表标题与详情页「预览」两处，检索与图谱入口留到下一轮（图谱侧同期在改）；列表普通单击改为就地预览，⌘ / Ctrl / Shift 单击仍保持原详情页链接。`?inline=1` 由服务端切换 `Content-Disposition`，`Content-Type` 优先本地 `content_refs.mime`（RAGFlow 对 PDF 常回 `application/octet-stream`）。
- **背景**：正文与元数据早已分离——内容在 RAGFlow，`content_refs` 只存引用（ADR-005 / 007 / 014）。今天唯一能看到内容的入口是工作台右栏的 `ObjectContent`：列出引用、编辑纯文本 / Markdown 正文、下载。它有三处不够：
  - 列表标题点击进的是**详情**，不是「看一眼」；检索结果、图谱节点、首页预览根本没有正文入口。
  - 浏览器默认行为是**下载**（`Content-Disposition: attachment`），想看一眼 PDF 或 Markdown 也要先落盘。
  - 使用者的原话是「解析完不知道内容在哪里看」，本质是缺少一个**读完即关**的预览面，而不是缺编辑面。
- **决策**：
  1. **一个统一组件 `ContentPreviewDialog`**，用原生 `<dialog>` + `showModal()`（与 `record-list` 的删除确认框同一原语，`.dialog` 样式已存在）。四个入口共用：工作台列表标题、检索结果、图谱节点、首页预览。**入口只传 `objectId`，不传内容**——内容一律由弹窗自己按需取。
  2. **打开状态进 URL：`?preview=<objectId>`**，沿用 ADR-013「URL 是选中 / 筛选状态的唯一来源」。刷新、浏览器返回、从检索跳到工作台都能复现；关闭时 `router.replace` 去掉该参数（不新增历史项）。Esc、焦点圈定、`::backdrop` 交给浏览器，不自绘遮罩。
  3. **只用现有接口，不新增预览专用接口**：
     - `GET /api/objects/{id}` → 标题、分类、标签、时间、`parseStatus` 等元数据；
     - `GET /api/objects/{id}/content` → 引用列表（`role` / `mime` / `documentName` / `sizeBytes` / `parseStatus` / `parseError`）；
     - `GET /api/objects/{id}/content/{refId}?inline=1` → 文件流。
     - **`inline=1` 是本 ADR 唯一新增的参数**：置位时 `Content-Disposition: inline`，其余不变（仍 `private, no-store`，仍透传 RAGFlow 的 `Content-Type` / `Content-Length` / 文件流）。不置位时保持今天的「下载」语义，现有调用点（`object-content.tsx` 的下载链接、`record-list.tsx` 的导出）零改动。
  4. **渲染矩阵**（判定收在一处 `contentPreviewKind(ref)`，与 `content-format.ts` 的 `isEditableTextContent` 同一口径）：

     | 内容类型 | 渲染方式 | 边界 |
     |---|---|---|
     | `text/markdown`、`.md` / `.markdown` | 取文本 → `MarkdownPreview`（ADR-014 的零依赖解析器） | 单文件 > 512 KB 只渲染前 2000 行 + 「下载全文」 |
     | 其它 `text/*`、`.txt` / `.json` / `.csv` | `<pre>` 等宽、可滚动、长行横向滚 | 同上 |
     | `application/pdf` | `<iframe title="…">` 同源内嵌 | 打开即加载；> 20 MB 或 iframe 触发下载时降级为「下载后打开」 |
     | `image/*` | `<img>`，容器内 `object-fit: contain` | 不预解码、不做缩略图缓存 |
     | 其余（office / zip / 未知） | 不预览，显示元信息 + 下载按钮 | 文案固定「该类型暂不支持预览」 |

  5. **文本怎么取**：`fetch(url)` 读 `text()`，**先看 `Content-Length`，超过 512 KB 直接降级**；长度未知时流式读取并截断。取回后按 MIME 与扩展名决定 Markdown 还是纯文本——与 ADR-014「类型不落库，由 MIME / 文件名表达」完全一致，不引入第二个类型来源。
  6. **附件切换**：`refs` 中 `role=primary` 默认选中，其余作为附件列在顶部；**主内容缺失时选第一个附件并明确标注「这是附件，不是主内容」**，避免把附件当正文误读。
  7. **解析状态**：显示 `parseStatusLabels` 与 `parseError`，`pending / running` 时沿用 5 秒刷新节奏（与 `ObjectContent` 同一常量，不另写一套）。**解析中也能预览**：预览读的是 RAGFlow 里的原始文件，不依赖抽取结果——这条必须写在界面上，否则会被理解成「解析完才能看」。`failed` 时给「到图谱页重新抽取」的链接（重抽能力由图谱线提供，本 ADR 不实现）。
  8. **权限与归属**：全程 `object:read`；归属校验沿用 `downloadObjectContent` 里的 `getObject(ownerSub)`，**不开第二条读文件路径**；无权限或不属于本账号一律 404，不泄露存在性。
  9. **安全**：不渲染原始 HTML（沿用 ADR-014）；链接仍走 `safeHref`；PDF / 图片与页面同源，不为预览放宽任何响应头。**当前仓库没有 CSP**；将来加 CSP 时必须补 `frame-src 'self'`，已列入验收清单，避免上线后 PDF 全白。
  10. **主题**：只用现有 token（`--surface-*` / `--border-*` / `--text-*`），明暗两套逐一核对。**PDF 内嵌容器固定浅色底**——浏览器内置阅读器不跟随主题，套深色会让纸面变成一块发光的白方块；这是与「全站随主题」刻意不同的一处，设计稿需单独标注。
  11. **性能**：弹窗挂载才发请求，关闭即 `AbortController.abort()`；列表不预取正文；同一对象重复打开用组件内内存缓存（刷新即失效，不做持久化）。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | `<dialog>` 弹窗 + `?preview=` 参数 + 复用现有接口 | 读完即关、可分享可刷新、零新接口；代价是一个新组件与一处 `inline` 参数 |
  | B | 独立路由 `/preview/[id]` | 可深链、可打印；但离开当前上下文，返回会丢滚动与筛选，且与使用者要的「弹窗」不符 |
  | C | 复用工作台右栏详情 | 零新组件；但检索 / 图谱 / 首页没有右栏，四个入口里三个用不了 |
  | D | 引入 `pdf.js` / `react-pdf` | 渲染可控、可做页码与文本层；但多出数百 KB 依赖与 worker，v1 用浏览器内嵌足够，大文件已在矩阵里降级 |
  | E | `<object type="application/pdf">` / 浏览器插件 | 省事；但各浏览器行为不一致，移动端基本不支持，排障成本高于收益 |

- **与既有 ADR 的冲突核对（结论：不冲突）**：
  - **ADR-011**：预览只读，归属过滤照旧走 `owner_sub`。
  - **ADR-019**：仍只需 `object:read`，**不新增权限**；弹窗不是安全边界，真正的挡板仍在 route 的 `requirePermission`。
  - **ADR-022**：图谱节点打开的是同一个弹窗，3D 行为不变；只传 `objectId`，不碰 `GraphSelection` 与两个时钟。
  - **ADR-014**：Markdown 复用同一解析器与 `safeHref`，不新增 XSS 面。
  - **ADR-013**：打开状态进 URL，与「URL 单一状态」一致；不新增第四列。

- **影响**：
  - 新增 `src/components/content-preview-dialog.tsx`、`src/components/content-preview-body.tsx`（按类型分支）、`src/lib/content-preview.ts`（`contentPreviewKind` 纯函数，可单测）。
  - 改动 `src/app/api/objects/[id]/content/[refId]/route.ts`：读 `?inline=1`，只在 `contentDisposition()` 里切换 `inline` / `attachment`；下载路径行为不变。
  - 四个入口各加一行「打开预览」（列表标题按钮、检索结果标题、图谱节点操作、首页预览条目）。
  - 设计稿：`docs/19_DESIGN_LLM_PREVIEW.md` 的 B 部分；本 ADR 只定边界与契约。

- **风险**：

  | # | 风险 | 应对 |
  |---|------|------|
  | P1 | RAGFlow 是否支持 Range 未验证，大 PDF 在 iframe 里整包下载、首屏慢 | 以实测为准：`curl -H "Range: bytes=0-1023"` 看是否 206。不支持就按矩阵的 20 MB 上限降级为下载；**不伪造进度条** |
  | P2 | iOS Safari 内嵌 PDF 只显示首页或直接下载 | 移动端改为「在新标签打开」按钮，文案写清；不承诺内嵌 |
  | P3 | 大文件把页面内存撑爆 | 文本 512 KB 上限、PDF 20 MB 上限、图片走浏览器解码；超限一律降级而不是加载后截断 |
  | P4 | `Content-Disposition` 仍是 `attachment`，iframe 直接触发下载 | `inline=1` 是硬前提；验收用 `curl -I` 断言响应头，并加一条单测 |
  | P5 | 三种「空白」被混为一谈：无内容、解析失败、类型不支持 | 三种空态文案分开写，各自给下一步动作（上传 / 重新抽取 / 下载） |
  | P6 | 深色主题下 PDF 白块刺眼 | 容器固定浅色 + 细边框；设计稿明暗两套都标 |
  | P7 | RAGFlow 回传的文件名可能只剩扩展名 | 一律显示 `ref.documentName`（本地记录的上传名），与下载路由 `route.ts` 的取值口径一致 |

- **验收要点**：
  1. 四个入口都能打开同一弹窗，URL 出现 `?preview=<id>`，Esc / 点遮罩关闭后参数被移除，焦点回到触发元素。
  2. Markdown、纯文本、PDF、图片、未知类型五条分支各有一个真实对象走通；PDF 用 `curl -I "...?inline=1"` 断言 `Content-Disposition: inline`，不带参数时仍是 `attachment`。
  3. 解析中（`running`）的对象能正常预览原文；解析失败的对象显示 `parseError` 与重抽入口。
  4. 他人对象（`owner_sub` 不同）打开返回 404；`viewer` 角色可预览、不可编辑（编辑入口按 `object:write` 显隐）。
  5. 明暗两主题逐项核对：背景、边框、文字、PDF 容器、空态、加载态无一处裸色值（新增样式只引用 token，`npm run check:theme` 不因本次新增字面量而变红）。
  6. 门禁：`npm run typecheck`、`npm run lint`、`vitest run --maxWorkers=2` 全绿；新增 `content-preview` 纯函数单测覆盖类型判定与大小边界。

- **影响范围**：02_PHASES、06_API（`?inline=1`）、09_USER_GUIDE、05_CHANGELOG

---

## ADR-027：/graph 全屏星图画布 + 液态玻璃浮层

- **状态**：已采纳·已实施（2026-11-13）
- **日期**：2026-11-13（v1.1 修订：2026-11-13，见文末修订行）
- **背景**：ADR-022 落地后图谱功能可用，但使用者反馈「布局别扭，星图太小」。根因是**布局层把画布当成了一个卡片**：
  - `.graph-page` 固定 `max-width: 1180px`，内容区再扣掉目录栏与内边距，画布实际只有约 1100×800 中的一部分。
  - `.graph-toolbar` 是普通主题面板，`.graph-layout` 是 `1fr + 336px` 的网格，详情栏**参与布局**——选中实体后画布从 1108 缩到 756（`16_GRAPH_DESIGN.md` §3.2 原设计如此）。星图作为「看整体结构」的视图，反而被面板挤到最小。
  - 结果是：功能都在，但星空没有成为页面的主角；使用者要的是「这一整页的背景都做成星图，玻璃板不挡着星图」。
- **决策**：把 `/graph` 内容区从「卡片里的画布」改为「**画布即背景，控件浮在上面**」。
  1. **范围**：只覆盖内容区（右侧主区域，含页头），**不含**最左侧导航栏与第二列模块目录（ADR-013 的三栏结构不变）。列表模式例外，见第 6 条。
  2. **坐标与尺寸**：`.graph-page` 取消 `max-width: 1180px`，改为填满内容区；`.graph-workspace` 成为定位容器——`position: relative`，高度 `calc(100dvh - <页头>)`，最小 560px。画布层 `position: absolute; inset: 0; z-index: 0`，铺满且不参与文档流；浮层全部 `z-index: 1` 以上。
  3. **控制区（左上角紧凑玻璃卡，v1.1 改写）**：原 `.graph-toolbar` 面板（标题、实体计数、同步状态、中心/邻域、深度、2D 聚焦、星系、列表、自动旋转、刷新、同步内容）改为**贴左上角的紧凑玻璃卡**：`position: absolute; top: 16px; left: 16px`，宽度按内容自适应，**上限 `min(880px, calc(100% - var(--graph-rail-w) - 48px))`**。其中 `--graph-rail-w` 就是右栏宽度（默认 `356px`，`max-width: 1000px` 断点内为 `300px`——按实现取 1000：更宽时 356 的右栏仍放得下，1024 宽下再扩到 356 会把控制卡压到 320px 以内），`48px` = 左 16 + 两卡间距 16 + 右 16。标题、状态、原有一排控件全部在卡内，**允许控件折成两行排列**（宽度更窄时可再增行），**不压缩控件命中区、不删功能**；原 `.graph-page-header` 的标题与说明并入这张卡，不再单独占一块。收起态只保留**标题 + 状态 + 展开按钮**。
     - **理由（实机反馈）**：横贯整条在 1440×900 上压掉了星图顶部约 230px，而且与右侧详情卡形成**两条互不相干、顶边还不对齐**的横带——视觉上像两排工具栏而不是两个浮件。收到左上角后，星图中上部完整露出，两张卡在同一水平线上成对出现（一左一右各守一个角）。
     - **定位基准**：绝对定位的包含块是 `.graph-workspace` 的 **padding box**；浮层模式下 `.graph-workspace` 的内边距必须归零，否则现有的 `padding: 10px` 会让视觉边距变成 26px。
     - **顶部标签胶囊**：`.graph-stage-head`（「…的邻域 / N 个实体 · M 条关系 / 星系 · high」）原本就在左上角，控制条脱离文档流后它会与控制卡重叠。**首选并入控制卡**（成为标题行下方的元信息行，不再单独一个药丸）；若保留独立胶囊，其 `top` 必须由控制卡实测高度驱动（`top: calc(16px + var(--graph-bar-h) + 8px)`，变量由组件写入），不允许写死。
     - 原表述「`top/left/right` 各 16px 的**顶部一整条**、宽度不足时换行而不是压缩控件」**作废**，由本条取代。
  4. **实体详情（右上角玻璃卡，v1.1 改写）**：`.graph-inspector` 从网格列改为**贴右上角的玻璃浮层**：`position: absolute; top: 16px; right: 16px`，宽 `var(--graph-rail-w)`（默认 **356px**，`max-width: 1000px` 为 300px），最高 `60%`（相对 `.graph-workspace` 高度）、内部独立滚动 + `overscroll-behavior: contain`。**顶边与左上控制卡是同一条水平线**（实测差 ≤1px），**不再从控制条底部起算**，也不再 `bottom: 16px` 拉满整列。未选中时显示引导文案（「点击星图里的实体查看详情」），选中后切换为详情。**画布尺寸与相机不因详情打开而改变**——这与设计稿 §3.2「详情栏参与布局、选中时画布 1108→756」**相反**，本条取代该行。
     - **横向关系**：两卡之间至少 **16px**，1440 与 1920 下均不得重叠；间距由第 3 条的上限公式保证（上限里已经扣掉 48px，见验收第 8 条）。
     - **右栏剩下的位置**：`.graph-workspace` 的第二列网格行继续留给「问图谱」卡（贴右下、同宽 `var(--graph-rail-w)`、`align-self: end`）；详情卡浮在它上方，两者不互相挤压，画布中心不被覆盖。
     - 原表述「宽 336px、`top: calc(控制条实际高度 + 12px)`、`bottom: 16px`」**作废**——336 是浮层模式之前的旧网格值，实际令牌已是 356。
  5. **2D 聚焦模式同样全幅**：`.graph-stage-wrap` 去掉边框与圆角，SVG 铺满画布层，浮层位置与控制区一致；`[data-surface="graph"][data-mode="2d"]` 的边对比度令牌不变。
  6. **列表模式保持常规文档流**：`mode=list` 不挂载画布、不使用玻璃，回到主题面板与普通排版；这样既不浪费一个 WebGL context，也保证长列表的可读性与无障碍语义。
  7. **指针分层（硬约束）**：浮层的**容器** `pointer-events: none`，每个玻璃板自身 `pointer-events: auto`；画布接收其余全部指针事件。**禁止**用全屏透明遮罩承载点击或滚动——那会吞掉星图的拖拽、滚轮与双击。
  8. **浮层可折叠但不可消失**：控制条可收到「摘要行」（标题 + 计数 + 展开按钮），详情可收到右侧把手；折叠状态不进 URL（属纯视觉偏好，与 ADR-022「URL 是视图状态源」不冲突，因为 `mode / focus / depth` 仍只在 URL 里）。
  9. **液态玻璃配方（唯一实现，v1.1 扩写）**：在既有固定深色面 `[data-surface="graph"]` 里新增令牌，规则体一律引用令牌，**不写裸色值**：

     | 令牌 | 值 | 用途 |
     |---|---|---|
     | `--graph-glass-bg` | `color-mix(in srgb, var(--graph-canvas) 72%, transparent)` | 玻璃底色（72% 是文字可读与「看得见星」的折中点） |
     | `--graph-glass-border` | `color-mix(in srgb, var(--graph-accent) 22%, transparent)` | 1px 外框 |
     | `--graph-glass-highlight` | `rgb(255 255 255 / 6%)` | `inset 0 1px 0` 内高光 |
     | `--graph-glass-pointer-core` | `rgb(255 255 255 / 30%)` | `::before` 指针径向高光的最亮色 |
     | `--graph-glass-pointer-mid` | `rgb(255 255 255 / 12%)` | 同上，中段衰减色 |
     | `--graph-glass-sheen-1` | `rgb(255 255 255 / 18%)` | `::after` 斜向反光的 0% 停止点 |
     | `--graph-glass-sheen-2` | `rgb(255 255 255 / 3%)` | 22% 停止点（最暗） |
     | `--graph-glass-sheen-3` | `rgb(255 255 255 / 8%)` | 55% 停止点 |
     | `--graph-glass-sheen-4` | `rgb(255 255 255 / 14%)` | 100% 停止点（另一侧亮边） |

     > 以上九项全部写在 `[data-surface="graph"]` 令牌块内（含白 30% / 12% / 18% / 3% / 8% / 14% 六个字面量）。E7 只统计「主题块与 cosmic / graph 块之外」的字面量，因此基线仍是 26；规则体（含伪元素）只写 `var(--graph-glass-*)`。

     **基础层（不变）**：`background: var(--graph-glass-bg)`、`backdrop-filter: blur(14px) saturate(130%)`（`-webkit-` 前缀同写）、`border: 1px solid var(--graph-glass-border)`、`border-radius: var(--r-md)`、`box-shadow: inset 0 1px 0 var(--graph-glass-highlight)`。模糊半径上限 **18px**：再大只是 GPU 开销，视觉上已无差别。

     **三层质感（v1.1 新增，这是「塑料感」与「液态玻璃」的分界）**——`backdrop-filter` 只负责「糊」，**厚度与湿度来自这三层**：
     - **① 跟随指针的径向高光**（`::before`）：`position: absolute; inset: 0; border-radius: inherit; pointer-events: none; z-index: -1;`，`background: radial-gradient(circle at var(--mx, 50%) var(--my, 50%), var(--graph-glass-pointer-core) 0%, var(--graph-glass-pointer-mid) 16%, transparent 42%)`——即中心 30% 白、16% 处 12%、**42% 处收敛为透明**，再往外只剩底与星空；指针离开即删掉 `--mx/--my`，回到 50% / 50%。
     - **② 160° 斜向反光**（`::after`）：同上定位与 `pointer-events: none`，`background: linear-gradient(160deg, --graph-glass-sheen-1 0%, -2 22%, -3 55%, -4 100%)`，`mix-blend-mode: screen`（白 18% → 3% → 8% → 14%，两边亮中间暗，模拟一块玻璃的斜面厚度）。卡片自身加 `isolation: isolate`，让 `screen` 只与玻璃底混合、**不与背后的星图混合**。
     - **③ 轻微厚度倾斜**：卡片 `transform: perspective(1200px) rotateX(var(--rx, 0deg)) rotateY(var(--ry, 0deg))`，**最大 3°**（系数 0.06：`(x% − 50) × 0.06`，超过就变成「会动的卡片」，不再像玻璃）。倾斜只在指针位于卡内时生效，离开即删变量回零，`transition: transform 220ms ease-out`。
     - **实现约束（硬性）**：
       - 两层伪元素必须 `pointer-events: none`；实现用 `z-index: -1` 把光层放在卡片自身底色之上、内容之下，子元素因此不必逐个加定位（细节卡的折叠把手仍按普通子元素排版）。
       - `--mx / --my / --rx / --ry` 用 **ref + `style.setProperty`** 写到卡片元素上（不走 React state，避免每帧重渲染），`pointermove` 监听挂在**卡片自身**、`{ passive: true }`，并用 **`requestAnimationFrame` 合并**一帧内多次事件；`pointerleave` 删除变量复位；卸载时移除监听与 rAF。**不在 `workspace` / `document` / `window` 上挂指针监听。**
       - **`prefers-reduced-motion: reduce`**：`transform: none`（不倾斜）、`::before` 设 `opacity: 0`（不跟随），保留 `::after` 静态斜向反光。
       - `data-glass="solid"`（`low` 档 / 运行时降档）与 `prefers-reduced-transparency: reduce` 下：底色提高到 92%、关掉 `backdrop-filter`；倾斜与两层光仍按上一档规则运行（它们不产生背景采样开销）。
       - 触屏：`pointerType === "touch"` 的移动直接忽略；宽度 < 768px 时整段跟随/倾斜逻辑不挂载，只渲染静态两层。
     - **统一材质**：控制卡、详情卡、问图谱卡，以及左上角标题胶囊（`.graph-stage-head.is-chip`）用的是**同一套** `.graph-glass` 规则；不允许某一块单独调底或单独加边框色。
     - **字面量基线仍是 26**：新增的高光 / 反光写成白 30% / 12% / 18% / 3% / 8% / 14% 六个字面量，且**只出现在 `[data-surface="graph"]` 令牌块内**（该块不在 E7 的统计范围内），规则体与伪元素不新增裸色值。
  10. **玻璃内的文字与控件一律用** **graph 面令牌**（`--graph-core` / `--graph-accent` / `--graph-edge-strong`），**禁止使用主题的 `--text-*` / `--surface-*`**。原因很具体：舞台固定深色，而 `pine` / `sand` 是浅色主题，`--text-1` 在浅色主题下是深色——照搬会得到「深字压深玻璃」，四个主题里有两个直接不可读。这条同时意味着：**玻璃浮层里不要再出现 `.panel` 这类主题面板类**。
     - **实施说明（2026-11-13，按实现修正）**：落地手法是**作用域内重映射**——在 `.graph-workspace.is-float` 上把 `--text-*` / `--surface-*` / `--line*` / `--danger-*` / `--warn-*` 等主题变量重新定义为 graph 面令牌的取值，共用规则里仍写 `var(--text-1)`，但解析出来就是星图色。四主题实测标题计算色相同（`rgb(246 227 198)`），对玻璃底 16.17:1，条款目的已达成，因此不要求逐条改写选择器。判定口径不变：**只要在玻璃里出现主题的浅色/深色实际取值就算违规**，以四主题计算色一致为验收。
  11. **对比度**：扩展 `scripts/check-contrast.mjs` 增加 `graph.glass` 组——正文/正文级文字对**玻璃底与最亮画布合成后的等效色** ≥ 4.5:1，图标与链接 ≥ 3:1；**1px 玻璃描边按装饰性边界 ≥ 1.5:1**。`npm run check:contrast` 与 `npm run check:theme` 都必须继续绿；后者 E7 的**字面量基线仍是 26**（新令牌写在 `[data-surface="graph"]` 块内，规则体不新增字面量，所以基线不动；若将来在别处写裸色值，照旧按「只允许减少」失败）。
     - **描边为何不按 3:1（2026-11-13 裁决）**：22% 强调色的描边对玻璃底实测 1.73:1，要够 3:1 需提到约 48%，观感会从「细边框」变成「亮圈」，与液态玻璃的目标相反。面板的辨认并不依赖这条描边——72% 的玻璃底本身与星图有明确亮度差，描边只是层次提示；因此按 WCAG 1.4.11「非必需的装饰性边界」处理，门禁按 1.5:1。文字与可交互控件不受此豁免。
  12. **降级链（按顺序短路）**：
      - `@supports not (backdrop-filter: blur(1px))` → 玻璃底色提高到 `color-mix(in srgb, var(--graph-canvas) 92%, transparent)`，仍是深色面板；
      - `prefers-reduced-transparency: reduce` → 同上（92%）；
      - 档位为 `low`，或运行时连续掉帧触发降档 → **关闭 `backdrop-filter`**，只留 92% 底；
      - 无 WebGL → 既有 2D 回落不变（ADR-022），2D 玻璃同规则；
      - `prefers-reduced-motion` → 既有约定不变：星图不自动旋转，玻璃不加入场动画。
  13. **性能边界（不新增数字，沿用 ADR-022）**：画布变大只增加填充率，**不改**节点 / 边 / 标签 / DPR 预算（150 / 300 / 600 与 DPR 2 / 1.5 / 1），也不改 2000 节点输入抽稀与 Worker 的验收口径。`backdrop-filter` 只作用于**尺寸固定的浮层**，不得挂在随帧变化或随滚动重排的元素上；画布尺寸变化按既有路径处理——2D 用 `graph-stage-2d.tsx` 已有的 `ResizeObserver`（已按 32px 分档防抖），3D 用 `@react-three/fiber` 的画布尺寸与相机 aspect 自动更新；**不在每帧改 canvas 尺寸**，也不为改布局新增第二套尺寸监听。
  14. **移动端（≤ 767px，v1.1 按实现校准）**：3D 入口本就隐藏（ADR-022），2D 全幅铺满；**控制条仍为单行**（标题 + 状态点 + `⋯` 展开按钮，展开后才出控件），**实体详情仍为底部抽屉玻璃板**（`max-height: 55dvh`、内容超出时内部滚动，未选中实体时整块不出现；收起走抽屉上的「收起」把手，**本轮没有实现上下滑动手势**），「问图谱」在文档流最底部。
      - **抽屉打开时的画布语义（原条款没写清，此处钉死）**：**画布层 `.graph-stage-layer` 仍 `inset: 0` 全幅**（背景/星点铺满到抽屉底下，不出白边）；**只把 2D 舞台盒子 `.g2-stage` 缩进安全区**——`top: var(--graph-stage-top)`、`height: var(--graph-stage-h)`，两个变量由组件按「栏底 / 抽屉顶」实测写入，舞台按新尺寸重排。
      - **可读性底线**：选中实体与它的 1 跳邻居，**底边必须高于抽屉顶边至少 8px**（`--graph-stage-h` 就按「抽屉 `getBoundingClientRect().top - 8 - 舞台起点`」计算）；抽屉不得盖住星核与 1 跳环。
      - 桌面宽度下的鼠标跟随高光与倾斜在触摸端不启用（`pointer: coarse`），只保留静态两层。
      - 原表述「画布上半（≥ 45dvh）必须始终可拖拽」保留，但**以本条的安全区缩放为准**：拖拽区域是缩进后的舞台，不是被抽屉压着的整层画布。
  15. **空态与错误态**：沿用现有 `graph-state-card` 文案与分支（加载中 / 加载失败 / 状态读不到 / 图谱为空 / 无邻居 / 抽取失败列表），只把它们放进玻璃浮层并居中；**不新增状态**，也不因为改布局重写文案。

- **与既有 ADR 的关系（结论：只改容器层，不动渲染层）**：
  - **ADR-022**：3D 渲染、档位（`low / balanced / high`）、`frameloop="demand"`、8 个 draw call、Worker、两个时钟、`onStats` 契约**全部不变**。本 ADR 只改「舞台放在哪、多大、上面盖什么」。
  - **ADR-021**：`[data-surface="graph"]` 是既有固定面，新增 6 个玻璃令牌（底 / 边 / 内高光 / 指针高光两段 / 斜向反光）写在同一个块里，**不新增第四个主题块、不改 129 名契约**；`check-theme` 的 E1–E8 不受影响。
  - **ADR-013**：三栏结构、URL 单一状态不变；第二列目录仍是普通主题面板，不玻璃化。
  - **ADR-026**：实体详情里的「打开内容预览」入口位置不变，预览弹窗层级高于玻璃浮层。
  - **16_GRAPH_DESIGN.md**：§3.2 / §3.3 中与「详情栏参与布局、画布 1108→756」「按视口分档改浮层位置」相关的条款由本 ADR 取代，统一为「画布恒定全幅 + 左上角控制卡 + 右上角详情卡（顶边同线）」；相机、避让中心 40% 圆区、问答 dock、小地图等其余条款不变。设计稿由 Designer 按本条修订。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | 画布铺满内容区，控制条与详情做成玻璃浮层 | 星图真正成为页面主体，功能不丢；代价是浮层对比度与指针层级要单独验收 |
  | B | 保留卡片，只把卡片与画布放大到 1440 | 改动最小；但达不到「整页背景」，只是把同一块画布放大一点 |
  | C | 全屏半透明暗色遮罩（不做模糊） | 便宜、稳；但「玻璃」的层次感没有，且遮罩一厚就挡住星图，与需求相反 |
  | D | 用磨砂 PNG / SVG 纹理贴图模拟玻璃 | 不依赖 `backdrop-filter`；但每种尺寸与 DPR 都要多套资源，且背景是动态星图，贴图无法跟随 |
  | E | 画布全幅、浮层保持普通主题面板 | 实现最省；但浅色主题下会在星空上出现亮色面板，割裂感比现在更强，且主题文本令牌在固定深色面上本就不可读 |

- **影响**：
  - `src/app/globals.css`：`.graph-page` 去掉 `max-width`；`.graph-toolbar` / `.graph-inspector` 改为浮层；**v1.1：两张卡从网格列改为绝对定位（`top: 16px` + 左/右 16），`padding` 归零，控制卡宽度上限改为 `min(880px, 100% - var(--graph-rail-w) - 48px)`，详情卡顶边与它同线、去掉 `bottom: 16px`**；新增 6 个高光 / 反光令牌（`--graph-glass-pointer-core` / `-mid`、`--graph-glass-sheen-1..4`）与 `@supports` / `prefers-reduced-transparency` / `data-glass="solid"` 分支；触屏与 <768px 由组件不挂跟随逻辑。
  - `src/components/graph-explorer.tsx`：DOM 层级从「工具条 → 网格（主 + 详情）」改为「canvas 层 → 浮层（控制条 / 详情）」，`data-surface="graph"` 保持在最外层容器上；`pointer-events` 分层。**v1.1 追加**：玻璃统一由 `.graph-glass` 承担；新增指针跟随与倾斜——`ref` + 每张卡自身的 `pointermove`（`passive`）+ `requestAnimationFrame` 合并写 `--mx/--my/--rx/--ry`，`pointerleave` 复位，卸载清理；`prefers-reduced-motion` 与触屏 / 窄屏下不挂监听。左上角标题胶囊按第 3 条并入控制卡（或由 `--graph-bar-h` 驱动下移）。
  - `src/components/graph/graph-scene-3d.tsx` 与 2D 舞台：容器从卡片改为 `inset: 0`，尺寸变化交给 `ResizeObserver`。
  - `scripts/check-contrast.mjs`：新增 `graph.glass` 组。
  - `docs/16_GRAPH_DESIGN.md`：§3.2 / §3.3 两处由 Designer 回改（本 ADR 登记分歧，不代改设计稿）。

- **风险**：

  | # | 风险 | 应对 |
  |---|------|------|
  | G1 | 画布面积变大后填充率上升，1440 或 1920 下掉帧 | 预算与档位不变，先按 ADR-022 的次序砍标签 → 降 DPR → 回落 2D；验收在 1440×900 与 1920×1080 各采一次 `__graphStats`，读数不设新阈值 |
  | G2 | `backdrop-filter` 在弱 GPU / 远程桌面下很贵 | 模糊半径 ≤18px、只作用于固定尺寸浮层；`low` 档与 reduced-transparency 下直接关闭，退到 92% 实色 |
  | G3 | 玻璃里误用主题文本令牌，浅色主题下深字压深底 | 第 10 条写成硬规则；`grep -n "text-1\|text-2\|text-3\|surface-" src/components/graph-explorer.tsx` 作为提交前自检；四主题逐一截图 |
  | G4 | 玻璃上的文字对比度随星点亮度波动 | 玻璃底不透明度 ≥72% + 模糊把星点摊平；对比度按「玻璃底与最亮画布合成」计算并按 WCAG 2.1 判定，读数进 `check:contrast` |
  | G5 | 浮层吞掉画布交互（拖拽、滚轮、双击聚焦） | 容器 `pointer-events: none` + 面板 `auto`；用真实指针 e2e 验收，不只看截图 |
  | G6 | 详情浮层盖住星核或 1 跳环 | 沿用设计稿的「中心 40% 圆区不被覆盖」避让规则；1920 宽下浮层只占右 356px，仍满足 |
  | G7 | 列表模式误挂 WebGL，或退出列表后 context 泄漏 | `mode=list` 条件挂载画布；切回时新建、切走时卸载，沿用 ADR-022 的上下文生命周期 |
  | G8 | 窗口缩放或浮层折叠时布局抖动、画布反复重排 | 沿用两条既有路径（2D 的 `ResizeObserver` 32px 分档、3D 的 fiber 画布尺寸），浮层折叠用固定宽高过渡，不触发每帧尺寸变化 |
  | G9 | **v1.1 新增**：控制卡与详情卡在窄内容区相撞（`≤1000px` 时内容区约 700px，右栏 300、控制卡上限约 352） | 上限公式统一用 `var(--graph-rail-w)` 表达而不是写死 356；公式里扣的 48px 就是三段间距，按验收第 8 条在 1440 / 1920 各测一次 `getBoundingClientRect`；`≤1000px` 断点（详情卡退为 300px 宽）同样适用 |
  | G10 | **v1.1 新增**：控制卡收窄后控件折行，卡片变高，重新压住星图顶部 | 允许折行但**不许压缩命中区**；确认两行内的排布（1440 下预期两行）；卡片加 `max-height` 与内部滚动兜底，折叠入口保留在卡头 |
  | G11 | **v1.1 新增**：`transform` 倾斜 + `backdrop-filter` 叠加导致玻璃内文字发虚、或引入新的合成层吃显存 | 倾斜上限 3°、`perspective(1200px)`；只在指针位于卡内时才写 `--rx/--ry`（静止时变量被删除，回 0deg，不创建持久合成层）；不用 `will-change` 常驻；验收时逐卡检查文字清晰度（1440 与 2×DPR 各一次） |

- **验收要点**：
  1. 1440×900 与 1920×1080：画布铺满内容区（不再有 1180 上限与卡片边框），**控制卡贴左上、详情卡贴右上，均为玻璃浮层**；`document.querySelector(".graph-page").scrollWidth` 不超出内容区。
  2. 四套主题（`galaxy / pine / sand / midnight`）逐一切换：玻璃内文字、图标、边框全部可读，无深字压深底；玻璃浮层里不再出现 `.panel` 类。
  3. `node scripts/check-theme.mjs`：129 名契约通过、字面量仍为 **26**；`node scripts/check-contrast.mjs`：新增 `graph.glass` 组通过，其余组读数不回退。
  4. 关闭 `backdrop-filter` 支持（或强制 `low` 档）时，玻璃退为 92% 实色板，文字仍达标，星图仍可见。
  5. 指针与键盘：星图拖拽 / 滚轮缩放 / 双击聚焦在浮层之外全部可用；Tab 顺序为「控制条 → 画布 → 详情」；控制条可折叠并用键盘展开。
  6. 390×844：控制条一行、详情为底部抽屉、画布上半仍可拖拽；列表模式无画布、无玻璃。
  7. `__graphStats` 在 150 / 300 / 600 三档下读数与 ADR-022 一致（`drawCalls ≤ 8`、`dpr ≤ 档位上限`、空闲 `frames` 不增长）。
  8. **两卡几何（v1.1）**：1440×900 与 1920×1080 下，控制卡与详情卡 `getBoundingClientRect().top` **差 ≤1px**；控制卡 `right` 与详情卡 `left` 的**间距 ≥16px**；两卡均不越出 `.graph-workspace`，页面无横向滚动；`≤1000px` 断点（右栏 300）下同样成立。
  9. **指针高光与画布手势（v1.1）**：鼠标移过任一玻璃卡，`--mx / --my` 连续变化、`::before` 高光跟着走，移出后平滑复位；倾斜角始终 ≤3° 且文字不发虚；在卡片之间的空隙、卡片上方的星图区域，**拖拽 / 滚轮缩放 / 双击设为中心照常**；`prefers-reduced-motion: reduce` 下无倾斜、`::before` 隐藏（`opacity: 0`），`::after` 静态反光保留。
  10. **主题与对比度门禁（v1.1）**：`node scripts/check-theme.mjs` 129 名契约通过、字面量仍 **26**；`node scripts/check-contrast.mjs` **41/41 通过**，四主题（`galaxy / pine / sand / midnight`）读数均**不回退**（`--graph-core` 对玻璃底 ≥15.92:1、`--graph-glass-border` 1.73:1）。

- **影响范围**：01_ARCHITECTURE（图谱容器层）、13_DESIGN_V3、16_GRAPH_DESIGN（§3.2 / §3.3 由 Designer 回改）、globals.css、check-contrast.mjs、05_CHANGELOG

> **v1.1 修订（2026-11-13）：按实机反馈调整几何与材质。** 第 3、4 条由「横贯顶部一条 + 从条底起算的右侧栏」改为「左上角紧凑控制卡 + 右上角同线详情卡」；第 9 条在原有 72% 底 + 模糊 + 22% 描边 + 1px 内高光之上，补指针径向高光、160° 斜向反光与 ≤3° 倾斜三层质感，令牌由 3 个增至 9 个（新增的 6 个是白 30/12/18/3/8/14% 字面量，全部写在 `[data-surface="graph"]` 块内，字面量基线仍 26）；第 14 条按实现补写「画布层 `inset: 0`、只缩进 2D 舞台盒子、选中实体与 1 跳邻居底边高于抽屉 ≥8px」；验收补第 8、9、10 条。第 10、11 条的既有裁决（玻璃作用域内重映射主题变量、描边按装饰性边界 1.5:1）不变。

---

## ADR-028：图谱问答改用绑定模型 + 点选语义统一 + 页底搜索卡 + 相关文档入口

- **状态**：已采纳·实施中（2026-11-14）
- **日期**：2026-11-14
- **背景**：ADR-027 落地后，使用者实测反馈三处问题，根因各不相同：
  1. **「Shift + 单击看路径」在 3D 里点不动**。详情卡与图例都写着这条提示，2D 可用、3D 无反应。根因不在渲染，而在**意图层绕过了动作层**：`starfield.tsx` 的 `PointerBridge` 只发 `onIntent("select", id)`，不携带修饰键；`graph-explorer.tsx` 的 `handleIntent` 收到后直接 `setSelectedId`，而 2D 舞台走的是 `handleSelect(id, { shiftKey })`——路径选择（`pathPick`）只在后者里发生。两套选中逻辑并存，所以文档能写、3D 不能跑。
  2. **问答不是使用者绑定的模型在答**。`queryGraph` 把问题整段交给 LightRAG 的 `POST /query`，回答由 LightRAG 侧配置的生成模型（本机 Ollama，ADR-010）产出，界面也如实写着「本机模型逐字生成答案」。ADR-025 的「设置 → 大模型」只是把配置 `apply` 进 `infra/lightrag/.env` 并重启服务，问答链路里没有任何一步真正使用「当前绑定的模型」这一事实；使用者在另一台机器上绑定云端模型时，答案仍出自 LightRAG 那一侧。此外问答面板固定右下，与 ADR-027 建立的全屏星图语言不在同一个体系里。
  3. **选中实体后没有通往原文的路**。LightRAG 节点的 `file_path` 里已经带着对象 id（ADR-011 的 `pakp:obj:` 前缀 + 内容哈希），前端只把它用于引用过滤，没有回出一个「这篇实体出自哪篇文档」的入口。
- **决策**：

  1. **点选语义只有一个入口**：所有点选入口——2D SVG 舞台、3D 星图画布、关系列表、路径按钮、答案里的实体胶囊——必须走同一个 `handleSelect(id, options)`。3D 的意图通道改为 `onIntent("select", id, { shiftKey })`，修饰键由指针桥接层在 `pointerup` 时从原生事件捕获并随意图回传；`handleIntent` 只做「意图 → 动作」的分派，**禁止在意图层直接写 `setSelectedId`**。
     - **契约**：`SceneIntentOptions = { shiftKey?: boolean }` 由 `starfield.tsx` 导出，`handleSelect` 是唯一写 `selectedId` / `pathPick` 的地方。
     - **理由**：3D 没有 DOM 节点，拿不到 React 事件的修饰键，只能在指针层捕获；只要保留第二条写选中状态的路径，2D / 3D 的语义就会再次漂移——这次的「文档说能用、3D 点不动」正是这么来的。今后新增任何入口（例如移动端手势、键盘方向键）都只调用 `handleSelect`，不改它的上游。
  2. **检索与生成分离**：LightRAG 只负责检索与上下文，最终答案由「设置 → 大模型」里绑定的模型生成。
     - **检索**：`POST /query` 增加 `only_need_context: true`，从响应的 `response` 字段取回上下文文本（LightRAG 在该模式下把 context 放回 `response`）。若该版本不支持、字段缺失或请求被拒，**退回原来的 `response` 作为检索摘要**，只记 warning（不带内容），不阻断问答。
     - **生成**：用 `llm-settings-service` 解析出的配置（`provider` / `baseUrl` / `model` / `apiKey` / `timeoutMs`）走 OpenAI 兼容的 `POST {baseUrl}/chat/completions`。system prompt 固定三条：只依据给定上下文回答；提到来源时用上下文里的对象标题；上下文不足以回答时明确说「图谱里没有相关信息」，不得自行补充常识。
     - **配置读取分两层**：新增**仅服务端可用**的 `resolveLlmRuntimeConfig(db)`，返回含 `apiKey` 的完整 `LlmConfig`；对外的 `getLlmSettings()` 保持 ADR-025 的「只回掩码 + `hasKey`」，两者不得合并，也不得让 `resolveLlmRuntimeConfig` 被任何 route 直接返回。
     - **响应扩展**：`{ question, response, references, model, provider }`；界面标注「由 <model> 生成」，全仓不再出现「本机模型」字样。
     - **引用与账号边界不变**（ADR-011）：`references` 仍只保留本账号对象；**没有引用时 `response` 返回空串**——生成模型即使给出了答案也不展示，因为那段答案的依据可能是他人的抽取内容。
     - **密钥边界**：密钥只在服务端内存中随请求使用；不进响应体、不进日志、不进前端 bundle；错误信息只描述类别（未配置 / 鉴权失败 / 连接不上 / 超时），不回显 `baseUrl` 的凭据部分或任何 header。
     - **超时**：沿用配置里的 `timeoutMs`（默认 300s，ADR-025 的 30s–1800s 区间），不另立常量。
     - **不做**：不把绑定模型写回 LightRAG 的抽取链路（抽取模型仍由 ADR-010 / ADR-025 的 `apply` 决定）；不做流式输出；不做多轮对话与历史；不改 LightRAG 的 `mode`（仍是 `mix`）；前端不直连供应商；不做答案缓存。
  3. **问答区改为页底居中搜索卡**：删除右下 `#graph-qa` 面板，改为贴 `.graph-workspace` **最下方居中**的搜索卡，交互语言与 `/search` 的 `search-field` 一致（单行输入 + 提交按钮，Enter 提交、Esc 收起结果并把焦点还给输入框）；材质沿用 ADR-027 第 9 条的 `.graph-glass` 与第 10 条的 graph 面令牌，不新增材质。结果显示为其**上方**同宽玻璃卡（含加载、失败、空态与来源对象胶囊）。
     - **几何**：`position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%)`；宽 `min(720px, calc(100% - var(--graph-rail-w) - 48px))`，`≤1000px` 断点用 `var(--graph-rail-w)` = 300 的同一公式。若答案卡与右上详情卡在垂直方向相交（矮视口），答案卡高度上限 `min(40dvh, …)` 并内部滚动，**不允许把搜索卡推离底边**。
     - **移动端（≤767px）**：搜索卡回到文档流最底部（ADR-027 第 14 条的既有约定不变）；**详情抽屉打开时搜索卡隐藏**（`hidden`，不占位），关闭抽屉即恢复——抽屉与搜索卡同在底部，叠放必然互相遮挡，隐藏比让位更能保证「抽屉不被压住」这条既有底线。
     - **相关文档**：实体详情新增「相关文档」区块，数据来自该实体节点的 `file_path`：`parseGraphFileSource` 解析 → 按账号过滤（沿用 `isOwnedPath`）→ 按 `objectId` 去重 → 最多 10 条；点击跳 `/workspace/<objectId>`。无文档时显示「该实体暂无可定位的原文」，不报错、不按实体名去猜。
  4. **接口契约（本轮新增与扩展）**：
     - `POST /api/graph/query`，body `{ q: string, mode?: LightragQueryMode }`，响应 `{ question, response, references, model, provider }`；`references` 元素保持 `{ objectId, title, type, library }` 不变（ADR-011 既有形状）。
     - `GET /api/graph/entity/documents?label=<实体名>`，响应 `{ documents: Array<{ objectId, title, type, library }>, truncated: boolean }`。`truncated = true` 表示命中超过 10 条被截断；实体不存在、不属于本账号、或无任何可定位文档时，一律返回 `{ documents: [], truncated: false }`，**不用 404 区分「不存在」与「无权」**——否则该接口就成了他人图谱的探测口。
     - 两个接口都要求 `object:read`；**响应体不得包含 `file_path`、`docId`、`hash`** 等 LightRAG 内部标识。

- **与既有 ADR 的关系（结论：改问答链路与入口层，不改渲染与账号边界）**：
  - **ADR-010**：修订其隐含口径「问答由 LightRAG 生成」——检索仍由 LightRAG（`mix`、同一实例、同一份抽取结果），生成改由绑定模型；抽取模型与 LightRAG 进程的配置方式不变。
  - **ADR-011**：读侧过滤与「无引用不出答案」的原判不变；新增的 `entity/documents` 复用同一条 `parseGraphFileSource` + `isOwnedPath` 判定，不新增第二套归属规则。
  - **ADR-025**：不新增设置项、不改 `apply` 语义（仍写 `.env` + 只重启 `lightrag-server`）；本 ADR 只是**真正消费**这份配置。对外视图仍是掩码 + `hasKey`。
  - **ADR-027**：材质、令牌、指针分层、浮层折叠、移动端抽屉条款全部不变；**第 4 条末段「`.graph-workspace` 第二列网格行继续留给问图谱卡（贴右下、`var(--graph-rail-w)`）」作废**，由本 ADR 第 3 条取代。第 9 条「统一材质」的适用对象清单里，「问图谱卡」改称「问答搜索卡 + 答案卡」。
  - **ADR-024**：`/search` 的 `search-field` 是交互语言的参照，但**不共用查询状态、不共用接口**（图谱问答带上下文与账号过滤，检索页不带）。
  - **16_GRAPH_DESIGN.md**：问答 dock 的位置与形态由 Designer 按本 ADR 第 3 条回改；相机、避让区、小地图等其余条款不变。

- **备选方案与取舍**：

  | 方案 | 做法 | 取舍 |
  |------|------|------|
  | **A（采纳）** | 点选统一走 `handleSelect` 并回传修饰键；LightRAG 只出上下文，答案由绑定模型生成；问答卡改为页底居中搜索卡；相关文档走 `file_path` 反查 | 三条诉求一次解决，答案口径与设置页一致；代价是多一次服务端调用、生成延迟上升，且答案与抽取模型不同源（见 K1） |
  | B | 把绑定模型 `apply` 成 LightRAG 的生成模型，问答仍走 `/query` | 只改一处、少一次往返；但每次换模型都要重启 `lightrag-server`，正在抽取的任务被打断，且「问答用的模型」仍由服务端 env 决定，设置页与问答链路依然脱钩 |
  | C | 前端直连模型供应商 | 省一跳；但密钥进浏览器、CORS 与审计全丢，且无法在服务端统一做账号过滤 —— 否决 |
  | D | 检索与生成都自建（不用 LightRAG 上下文） | 完全可控；但要重建图谱遍历、排序与上下文拼装，等于绕开 ADR-022 的 Worker 与 ADR-011 的过滤，成本远超收益 |
  | E | 3D 另写一套 shift 判定 | 改动最小；两套选中逻辑必然再次漂移 —— 否决（本条正是问题 1 的成因） |
  | F | 保留右下问答卡，只改生成方 | 改动小；但右下是星域，卡片长期占位，与「统一成搜索语言」的诉求相反 |
  | G | 相关文档按实体名模糊匹配对象标题 | 不依赖 `file_path`；但会把「名字像」的文档错挂到实体上，破坏 ADR-011 的归属判定 —— 否决 |

- **影响**：
  - `src/components/graph/starfield.tsx`：导出 `SceneIntentOptions`，`PointerBridge` 的单击分支改为 `onIntent("select", id, { shiftKey: event.shiftKey })`。
  - `src/components/graph-explorer.tsx`：`handleIntent` 去掉直写 `setSelectedId`，改为分派到 `handleSelect`；`#graph-qa` 面板改为页底搜索卡 + 上方答案卡；详情卡新增「相关文档」区块（加载 / 空 / 失败三态）；文案去掉「本机模型」，改为「由 <model> 生成」。
  - `src/server/services/graph-service.ts`：`queryGraph` 拆成「检索（LightRAG 上下文）」与「生成（绑定模型）」两步；`GraphAnswer` 增加 `model` / `provider`；新增 `listEntityDocuments(db, ownerSub, label)`（复用 `parseGraphFileSource` / `isOwnedPath`，上限 10 条）。
  - `src/server/adapters/lightrag/client.ts`：`query()` 支持 `only_need_context`，返回 `context` 字段；不支持时回落 `response`。
  - `src/server/services/llm-settings-service.ts`：新增 `resolveLlmRuntimeConfig(db)`（含密钥，仅服务端）；`getLlmSettings` 不变。
  - `src/app/api/graph/query/route.ts`：响应透传 `model` / `provider`。
  - `src/app/api/graph/entity/documents/route.ts`：**新建**，`object:read` + 参数校验。
  - `src/app/globals.css`：新增 `.graph-askbar` / `.graph-answer-card`，沿用 `.graph-glass` 与 `--graph-glass-*` 令牌，**不新增裸色值**（字面量基线仍 26）。
  - `docs/16_GRAPH_DESIGN.md`：问答 dock 条款由 Designer 回改。

- **风险**：

  | # | 风险 | 应对 |
  |---|------|------|
  | K1 | **绑定模型与 LightRAG 抽取模型不同源**：实体名、关系描述是抽取模型的产物（可能夹英文 canonical name），生成模型按自己的语言习惯转述，答案与图谱里看到的命名对不上 | system prompt 明确「以上下文中的实体名与原话为准，不要换名、不要补写」；界面标注生成模型名，让使用者知道答案出自谁；不承诺「答案覆盖图谱全部关系」——问答是上下文问答，不是图谱查询 |
  | K2 | 实体节点的 `file_path` 为空或不是 `pakp:obj:` 前缀（LightRAG 全局抽取可能产生无来源节点）→ 相关文档为空 | 接口返回空数组 + 界面显示「该实体暂无可定位的原文」；不退回按名模糊匹配（见方案 G）；`truncated` 只在确有截断时为 true |
  | K3 | 目标 LightRAG 版本不支持 `only_need_context`，或字段名不同 → 上下文为空 / 400 | 一次失败即回落到原 `response` 作为检索摘要，只记 warning；问答不因检索降级而失败。上线前用当前 `infra/lightrag` 版本实测一次并记录 |
  | K4 | 生成延迟变长（检索 + 大模型两跳），使用者以为卡住 | 界面分阶段文案（检索资料中 / 生成中）；超时沿用配置值；本轮不做流式，因此必须保留可取消（组件卸载即 abort） |
  | K5 | 窄屏搜索卡与详情抽屉重叠；矮视口答案卡压住详情卡 | ≤767px 抽屉打开时搜索卡隐藏；桌面端搜索卡宽度公式扣掉右栏，答案卡设高度上限并内部滚动；1440×900 与 1920×1080 实测一次 |
  | K6 | 新增的 `chat/completions` 调用扩大密钥暴露面 | `resolveLlmRuntimeConfig` 只在服务端模块内导出、不被 route 直接返回；错误文案只到类别；提交前 `grep` 校验 `apiKey` 不出现在 `src/app/api` 的响应构造与 `console.*` 中 |
  | K7 | 无引用时答案被清空，使用者觉得「白等一场」 | 界面明确写「本次没有命中你账号下的文档」；这是 ADR-011 的既定取舍，不为此改为展示答案 |
  | K8 | `entity/documents` 变成他人图谱的探测口 | 「不存在 / 无权 / 无文档」三种情况返回同一形状；响应不含 `file_path` / `docId` / `hash`；只要求 `object:read`，不新增权限项 |
  | K9 | 删除 `#graph-qa` 时漏掉锚点引用（如帮助文案、e2e 选择器） | 改后 `grep -rn "graph-qa"` 只应剩 CSS 注释或为空；`/graph` 的 e2e 用例同步改选择器 |

- **验收要点**：
  1. **点选语义**：2D 下选中 A 后 Shift + 单击 B 进入路径模式；3D 星系执行同一操作，**结果与 2D 完全一致**；再次 Shift + 单击 B 取消。普通单击在两端都只改变选中，不进入路径模式。
  2. **单一入口**：`StarfieldProps.onIntent` 的类型包含 `options`；`grep -n "setSelectedId" src/components/graph-explorer.tsx` 的结果只剩 `handleSelect` 内部与受控输入，意图层不再直接写。
  3. **生成方**：在设置页把模型改为 M 并保存，提问后 `/api/graph/query` 响应 `model === "M"`、`provider` 为对应供应商；界面出现「由 M 生成」；`grep -rn "本机模型" src/` 为空。
  4. **密钥边界**：把 baseUrl 改成错误地址后提问，返回可诊断文案（连接失败 / 鉴权失败 / 超时之一），文案与响应头不含密钥；`GET /api/settings/llm` 仍只返回掩码与 `hasKey`；`grep -rn "apiKey" src/app/api` 无响应体透出。
  5. **无引用即空**：用一个与本账号内容无关的问题提问，响应 `response === ""` 且 `references === []`，界面显示「没有命中你账号下的文档」。
  6. **相关文档接口**：`GET /api/graph/entity/documents?label=<本账号实体>` 返回 ≤10 条且 `truncated` 与实际命中数一致；`label` 为他人实体或不存在时返回 `{ documents: [], truncated: false }`（HTTP 200）；响应体不含 `file_path` / `docId` / `hash`。
  7. **跳转**：点击相关文档条目进入 `/workspace/<objectId>` 并渲染该对象；返回图谱页后选中状态按 URL 恢复。
  8. **几何**：1440×900 与 1920×1080 下，搜索卡底边距 `.graph-workspace` 底边 16px、左右留白差 ≤2px；与详情卡的 `getBoundingClientRect` 不相交；页面无横向滚动；`≤1000px` 断点同样成立。
  9. **主题与对比度**：四主题（`galaxy / pine / sand / midnight`）下搜索卡与答案卡文字对玻璃底 ≥4.5:1、图标 ≥3:1（ADR-027 第 11 条口径）；`node scripts/check-theme.mjs` 129 名契约通过、字面量仍 **26**；`node scripts/check-contrast.mjs` 全绿。
  10. **移动端**：390×844 下搜索卡在文档流最底部，详情抽屉打开时搜索卡不可见且不占位，关闭后恢复；2D 舞台可拖拽区域仍满足 ADR-027 第 14 条。
  11. **回归**：`npx vitest run --maxWorkers=2` 全绿（新增用例计入，不降低现有基线）；`grep -rn "graph-qa"` 无残留选择器。
  12. **检索降级**：模拟 LightRAG 不支持 `only_need_context`，问答仍能给出答案（用原 `response` 作上下文），且日志只有一条 warning、不含问题正文。

- **影响范围**：01_ARCHITECTURE（图谱问答链路）、13_DESIGN_V3、16_GRAPH_DESIGN（问答 dock 由 Designer 回改）、graph-explorer.tsx、starfield.tsx、graph-service.ts、lightrag client、llm-settings-service.ts、api/graph（query / entity/documents）、globals.css、05_CHANGELOG

---

## ADR-029：按《内容流转与沉淀规格说明 v2.0》重构资产生命周期

- **状态**：已采纳
- **日期**：2026-11-14
- **依据**：`知识与资产平台作品流转流程V2.md`（规格 v2.0）第 3–7 节。规格与本 ADR 冲突时以规格为准；规格未写明的实现口径以本 ADR 为准。
- **决策**：

  1. **作品只存在于外库，状态链为 `draft → finished → published → practiced`；取代 ADR-008「外库作品不得直接 practiced」一条。**
     - 作品的 `library` 恒为 `external`，不再有「把作品迁到内库」这个动作；内库只放 `type='asset'`。
     - 现有状态链本身已经等于规格（`src/domain/workflow.ts:24` 的 `draft→finished→published→practiced`），**本轮改的是库别守卫，不是状态机**。
     - 旧条款在代码里有两处守卫、在库里有一条 CHECK，必须**同时**改；只改一处会出现「界面能点、接口 422」或「接口放行、数据库拒写」：`src/domain/workflow.ts:45`（`canTransition`）、`:65`（`assertTransition`）的外库拦截，以及 `src/server/db/schema.ts:99` 的 `objects_external_not_practiced`。
     - 撤除该 CHECK 后补一条新约束：`type = 'asset' OR library = 'external'`（作品只能在外库），否则「内库有作品」会以另一种形态复活。
     - ADR-008 其余条款继续有效：`library` / `source` / `origin` 三正交；资产**不设** `status`（生命周期 = `library` + `archived`）；同一内容不同时属于两库，需要两处使用就产生两个对象。

  2. **「已发布 → 已实践」= 一次单事务沉淀，不保留「已实践但未沉淀」的中间状态。**
     - 用户在已发布作品上点「已实践」并提交数据快照，同一事务内依次完成四步：① 新建内库资产（`type='asset'`、`library='internal'`、`source_type='practiced_work'`、`origin_work_id=<作品 id>`）；② 立即执行 5 维价值评估，写入 `value_level` / `value_scores` / `value_assessed_at`；③ 作品置 `practiced`，写 `practiced_at`、`practice_metrics`；④ 作品写 `settled_asset_id`（**不归档**：作品继续出现在默认列表、词法检索、图谱与预览里）。
     - 任一步失败整笔回滚，作品停在 `published`。**不允许**出现「作品已 `practiced` 但没有对应资产」或「资产已建但无等级」的行。
     - **幂等**：`settled_asset_id` 非空即视为已沉淀，重复点击返回既有资产，不新建第二条；并发以该列的唯一索引兜底。
     - **正文**：新资产复用作品的标题、描述与标签，原始正文仍留在作品上，通过 `origin_work_id` 回指（详情页提供「查看原文」）；不复制 `content_refs`——RAGFlow 文档 `(dataset_id, document_id)` 与 `(dataset_id, content_key)` 均有唯一约束，两个对象**不能共用一份 RAGFlow 文档**，复制引用会撞约束，重新上传正文则成本高且不可回滚。作品不归档，原内容照常可检索、可预览。

  3. **AI 自动提炼只允许从外库草稿触发，产物是外库资产。**
     - 触发条件：`type='work' AND status='draft'`；产物 `type='asset'`、`library='external'`、`source_type='ai_extract'`、`origin_work_id=<草稿 id>`。
     - 提炼**不改变作品状态**（草稿仍是草稿），作品侧不生成任何「已提炼」标记。
     - 同一草稿可多次提炼，每次生成一条新资产，不按 `origin_work_id` 去重——覆盖既有资产会抹掉人工编辑过的内容，代价高于多一条记录。
     - 提炼完成即进入第 4 条的六维打分，不留「已提炼但未打分」的长期挂起状态。

  4. **外库资产六维打分与三条出口。**
     - 权重：内容完整度与结构 20 / 洞察深度与非显而易见性 25 / 可操作性与可落地性 20 / 与已有内库资产的关联互补 15 / 时效性与长期价值 10 / 来源可信度与验证痕迹 10。
     - 输出**总分 + 各维得分 + 每维一句理由**，落 `ai_score` / `ai_score_detail`；人工复核要能直接读完就决策。
     - **≥ 75**：`ai_status='auto_admitted'`，自动进内库（`library='internal'`），并**立即**执行第 5 条的 5 维评估。
     - **60–74**：`ai_status='pending_review'`，留在外库待人工复核；通过 → `ai_status='manual_admitted'` + 进内库 + 立即评估；拒绝 → `ai_status='rejected'`，留在外库。
     - **< 60**：`ai_status='low_value'`，留在外库观察或清理。
     - 打分是资产的属性，入库后不丢：进内库后 `ai_score` / `ai_score_detail` 照常保留，便于回看当初凭什么放它进来。

  5. **规格第 7 节第 4 条的硬保证：内库资产必须带 5 维分与等级。**
     - 5 维：实践验证强度、复用频率 / 复利潜力、可迁移性、独特性 / 稀缺性、时效性 / 衰减速度，各 1–5 分；按综合表现定 S / A / B / C（S 核心、A 重要、B 一般、C 观察）。
     - 写入内库的**四个入口**——AI 高分自动入库、人工复核通过、已实践沉淀、数据迁移——都必须在**同一事务内**完成评估。
     - 数据库层加 CHECK 作为最终断言：`library <> 'internal' OR (value_level IS NOT NULL AND value_assessed_at IS NOT NULL)`。
     - 模型不可用时用**确定性兜底**（按可观测信号给保守分：有无 `practice_metrics`、`use_count`、`source_type`、来源可信度），照常写 `value_level` 与 `value_scores`，并在 `value_scores.source` 记 `'ai' | 'fallback' | 'migration'`。**兜底不等于跳过**——没有等级的内库资产一律不许写入。

  6. **数据迁移（一次性、单事务、可重入）。**
     - 存量**内库作品**：每件生成一条内库资产（`source_type='practiced_work'`、`origin_work_id=<原作品>`），原作品写 `settled_asset_id`、回到外库；原作品 `status` 不改（只迁库，不伪造 `practiced`），也不归档。
     - 存量**内库资产**：一律兜底 C 级，五维按来源与使用痕迹给保守初值，`value_assessed_at` = 迁移时间，`value_scores.source='migration'`。
     - 存量**外库资产**：回填 `source_type`——`source='ai_extracted'` → `ai_extract`，其余 → `external_direct`；`ai_status` 置 `unscored`，交给下一轮打分。
     - 迁移幂等：以 `settled_asset_id` / `origin_work_id` 判重，重复执行不得产出第二批资产。

  7. **字段清单（只新增列，旧列不改名、不改值域）。**

     | 表 / 对象 | 列 | 类型 | 空 | 说明 |
     |-----------|----|------|----|------|
     | 作品 | `published_at` | TEXT | ✓ | 进入 `published` 的时间 |
     | 作品 | `practiced_at` | TEXT | ✓ | 用户确认「已实践」的时间 |
     | 作品 | `practice_metrics` | TEXT(JSON) | ✓ | 数据快照（跳出率等），点「已实践」时提交 |
     | 作品 | `settled_asset_id` | TEXT | ✓ | 沉淀出的内库资产 id，**UNIQUE**，外键 `objects(id)` |
     | 资产 | `source_type` | TEXT | — | `ai_extract` / `external_direct` / `practiced_work`，NOT NULL |
     | 资产 | `ai_status` | TEXT | — | `unscored` / `auto_admitted` / `pending_review` / `manual_admitted` / `rejected` / `low_value`，默认 `unscored` |
     | 资产 | `ai_score` | INTEGER | ✓ | 0–100 |
     | 资产 | `ai_score_detail` | TEXT(JSON) | ✓ | 六维得分 + 每维理由 |
     | 资产 | `value_level` | TEXT | ✓ | `S` / `A` / `B` / `C`；内库资产必填（CHECK） |
     | 资产 | `value_scores` | TEXT(JSON) | ✓ | 五维分 + `source` + `at` + `note` |
     | 资产 | `value_assessed_at` | TEXT | ✓ | 最近一次评估时间；内库资产必填（CHECK） |
     | 资产 | `use_count` | INTEGER | — | 默认 0；v1 只累加不消费 |
     | 资产 | `last_used_at` | TEXT | ✓ | v1 只写不消费 |
     | 资产 | `origin_work_id` | TEXT | ✓ | 来源作品 id，外键 `objects(id)` |

     - `value_scores` 形状：`{ "practice": 1–5, "reuse": 1–5, "transferable": 1–5, "uniqueness": 1–5, "timeliness": 1–5, "source": "ai|fallback|migration", "at": "<ISO>", "note": "…" }`。
     - **`source` 与 `source_type` 是两件事，不要合并**：`objects.source`（`handwritten` / `ai_extracted`）是 ADR-008 的「谁写的」，值域不动；`source_type` 是「从哪条路径进来」。同一次写入要保证二者一致：`practiced_work` → `source='handwritten'`；`ai_extract` → `source='ai_extracted'`；`external_direct` 按导入来源取值。

  8. **动态调整列为后续迭代，字段先留。**
     - 规格 6.3 的三条——调用次数显著上升 → 提「复用频率」分；长期未调用 → 降级提醒或进观察区；新实践数据 → 重算「实践验证强度」——v1 **只落数据**（`use_count` / `last_used_at` 在打开预览、检索命中、被引用时 +1），**不做**自动升降级、不做观察区自动流转、不发提醒。
     - 何时触发、阈值多少、升降级是否写审计，由后续 ADR 定；本 ADR 只保证字段与写入点已就位，届时不需要再改表。

- **与既有 ADR 的关系**：
  - **ADR-008**：**取代**「外库作品不得直接 practiced」一条，以及由它推导出的「先迁移到内库」动作。三正交字段、资产无 `status`、同一内容不同时属两库、以「敢不敢直接用」判定，**全部保留**。新增的 `source_type` 不替代 `source`（见第 7 条）。
  - **ADR-007**：沉淀产生的两个对象各持一份 RAGFlow 文档（`content_key` 唯一），不复用同一 `document_id`；outbox、对账与 `file_path` 溯源不变。
  - **ADR-015 / 013**：作品归档后默认不出现在工作台列表；批量归档 / 导出 / 删除的口径不变。
  - **ADR-011**：新资产与原作品同属一个 `owner_sub`，图谱与检索的账号过滤不变。
  - **00_SCOPE 第 3 节**：「资产 + 四阶段工作流」的表述要同步拆成「作品状态链」与「资产库别」两件事，随实现一并改；本 ADR 只登记该改动，不改 SCOPE 正文。

- **原因**：
  1. 旧模型把「迁移到内库」当作常规动作，但它问的和「已实践」是同一个问题——「这条内容验证到能复用了么」。同一个判断让用户输入两次，必然出现「点了已实践、忘了迁移」的半截状态，而半截状态没有任何字段能表达。
  2. 「作品带状态、资产不带状态」本来就是 ADR-008 的清晰划分；规格 v2.0 只是把作品从内库挪出去，让两套状态机各归其位，不需要引入第三套概念。
  3. 「已实践即沉淀」把价值评估放在用户刚看完数据、判断最准的那一刻，评估质量高于事后补录。
  4. 打分与评估都依赖模型，但「模型不可用」不能变成「资产无等级」——那直接违反规格第 7 节第 4 条。兜底 + 来源标记是唯一能同时满足「必须分级」与「分级可信度可辨」的做法。

- **后果**：
  - **界面**：「迁移到内库」按钮与迁移理由输入框下线，替换为已发布作品上的「标记已实践」（附数据快照表单）。`src/components/object-actions.tsx:329` 的提示文案、`docs/09_USER_GUIDE.md:148` 与 `:157` 的教程段落随之作废。
  - **数据形态**：内库不再有 `type='work'`；任何按 `library='internal'` 统计「作品数」的查询要改成按 `type` 过滤。
  - **写入变重**：一次「已实践」= 建资产 + 写 RAGFlow + 5 维评估，响应时间高于旧的纯状态迁移；界面必须有进行中状态，失败可重试（幂等）。
  - **降级是静默但留痕的**：模型不可用时资产照常入库，靠 `value_scores.source='fallback'` 区分；详情页需要一处能看见「兜底评估」的入口，否则这条痕迹等于没留。
  - **兜底会让一批资产集中在 C**，短期等级分布失真；这是刻意的保守选择（先入库、后校准），第 8 条的动态调整是它的出口。
  - **硬约束换位**：撤除 `objects_external_not_practiced` 后，改由两条新 CHECK（作品只在外库、内库资产必有等级）承担「非法组合写不进去」的保证。

- **影响范围**：`src/server/db/schema.ts`（新增列 + 两条 CHECK，撤除 `objects_external_not_practiced`）、新增迁移、`src/domain/workflow.ts`、`src/domain/objects.ts`、`src/server/services/object-service.ts`（沉淀事务）、新增 AI 打分与价值评估服务、`src/components/object-actions.tsx`、`docs/00_SCOPE.md` 第 3 节、`docs/01_ARCHITECTURE.md:114`、`docs/02_PHASES.md`、`docs/06_API.md`、`docs/09_USER_GUIDE.md`、`docs/05_CHANGELOG.md`
- **变更**：本 ADR 推翻 ADR-008 的一条子句，其余条款继续有效。如后续再改生命周期规则，必须新增 ADR 并同步 `00_SCOPE.md` 与 `01_ARCHITECTURE.md`（ADR-008 的变更条款继续适用）。

---

## ADR-016 ~ 018 实施风险清单

> 按严重程度排序。前 3 条必须在动手前处理完，其余随实现跟进。

| # | 风险 | 触发点 | 应对 |
|---|------|--------|------|
| R1 | **迁移直接失败**：Drizzle 把迁移包在单个事务里，`PRAGMA foreign_keys = OFF` 在事务内无效，`DROP TABLE objects` 被 `library_events` 外键挡住（已实测） | ADR-016 第 8 条 | 把外键开关移到 `migrate()` 外层 + `PRAGMA foreign_key_check` 断言；先在 `data/app.db` 副本上跑通再打包 |
| R2 | **迁移语义错误但语法通过**（如 format 映射错、标签灌重），项目没有 down 迁移 | ADR-016 | 迁移前自动备份 `data/app.db` → `app.db.bak-<时间戳>`（仅当存在未应用迁移时）；演练脚本保留在 `scripts/`；断言对象数、work 的 format 分布不变 |
| R3 | **软删除不清理 `object_tags`**：对象是软删，外键级联不会触发，删除后标签使用次数会虚高，删标签时被「看不见的引用」挡住 | ADR-015 批量删除 + ADR-016 第 3 条 | 使用次数统计一律带 `join objects ... and objects.deleted_at is null`；`softDelete` 事务里不做删除，但在文档与测试里钉死这条语义 |
| R4 | 批量操作用 `Promise.allSettled` 逐项发请求，词表外键冲突会变成 N 个 409，提示信息容易退化 | ADR-015 | 批量条对 409 单独聚合（「M 项因词表引用失败」），不做静默忽略 |
| R5 | 主题分批改造期间出现「半深半浅」的过渡态，被当成 bug 上报 | ADR-017 第 6 条 | 每批一个独立提交 + 4 页截图基线；第 1 批完成前不合并第二个主题 |
| R6 | 深色主题下 26 处 `rgba(23,37,31,…)` 阴影会变成脏黑块 | ADR-017 第 6 条第 2 批 | 阴影全部转成 `--shadow-*` / `--overlay` 语义 token，再定义主题值 |
| R7 | 首页 canvas 常驻 rAF 拖慢低端机与电池 | ADR-018 第 7 条 | 四级降级链 + `devicePixelRatio` 上限 + 隐藏即暂停；验收用 5 秒性能采样 |
| R8 | 首页成为新的硬编码颜色重灾区（星空自己一套颜色） | ADR-017 第 5 条 | 星空色值必须走 `[data-surface="cosmic"]` 的 token 块，纳入同一条 `grep` 审计 |
| R9 | 测试基线 22 文件 / 231 项受影响：`object-repository`、`object-service`、`export-markdown`、`workspace-filters`、`content-service` 里都有 format / tags fixture | ADR-016 | 预计改 4~6 个文件、新增 3 个（vocabulary、theme、galaxy）；全绿是合入门槛 |
| R10 | **词表读取失败会整页渲染失败——当前没有兜底** | ADR-016 第 5 条 | 以实现为准（2026-11-12）：`listVocabulary(db)` 是同步查询，四个页面调用点都没有 try/catch——`/workspace` 抛错由 `src/app/workspace/error.tsx` 错误边界接住，`/search`、`/graph`、`/admin` 没有错误边界，落到 Next 默认错误页；`GET /api/vocabulary` 自带 try/catch，返回错误 JSON。词表**为空**（不是读失败）时，新建面板显示「还没有可用形态，请管理员先添加一个。」（`create-object-dialog.tsx:273`）。原稿写的「`VocabularyProvider` 内置 `SYSTEM_FORMAT_SEEDS` 兜底」不存在，`src/` 里已没有任何种子兜底。建议**不**静默回落种子（词表读失败基本等于库读失败，假装有形态只会让人以为标签 / 形态丢了），改为给 `/search`、`/graph`、`/admin` 补错误边界与可操作文案；是否补由后续决定 |
| R11 | 标签归一化碰撞（全角 / 半角、`A` vs `a`、重复空白）在前端表现为「明明没重名却 409」 | ADR-016 第 7 条 | 前端先用同一套 `normalizeTag` 本地查重并提示「已有同名标签：X」，服务端唯一约束是最后防线 |
| R12 | ~~**未纳入本批**：使用者提出的「管理页面细化（用户 / 角色 / 权限管理）」与 ADR-003、ADR-012 冲突~~ **已由 ADR-019 决策** | 使用者反馈第 4 条 | ADR-019 废止 ADR-003 的 RBAC 条款、取代 ADR-012 的角色来源条款，引入本地五表 + 13 项权限 + 审计表；本清单不重复其风险，见 ADR-019 的 A1~A7 |

---

## 附：与需求 / 设计文档的待对齐项裁决（2026-11-12）

> `12_REQUIREMENTS_V3.md`「待对齐项」表里 7 条标注「需 Architect 拍板」的，逐条裁决如下。第 5 条已回改需求文档；其余结论已写入对应 ADR，需求 / 设计正文由 Product / Designer 同步。

| # | 冲突点 | 裁决 | 依据 |
|---|--------|------|------|
| 1 | 词表管理路由 | **`/admin/vocabulary/formats`、`/admin/vocabulary/tags`**，不采用设计稿的 `/admin/vocab/*` | 后端接口已是 `/api/vocabulary/*`，页面与接口必须同词；同一概念两种写法正是「一处改了另一处没改」的来源。两页拆开仍按设计稿 |
| 2 | 首页渲染技术 | **Canvas 2D 手写**，视觉效果向设计稿靠，但不为一张背景引入 WebGL | 零依赖、可四级降级（ADR-018 第 7 条）；WebGL 在无 GPU / 远程桌面 / 老驱动上直接黑屏，且必须 `ssr:false` |
| 3 | 未登录首页搜索框 | **渲染但禁用 + 提示「登录后可检索内容」**（采纳设计稿，覆盖 ADR-018 初稿） | 登录前后布局不跳变；禁用态不发请求，401 问题不存在。ADR-018 第 2 条与验收第 1 条已改 |
| 4 | 首页是否内联结果 | **本 ADR 采纳：首页内联预览**（≥ 2 字、200ms 防抖、8 条、不碰 RAGFlow）；`/search` 仍是完整结果页 | 覆盖 ADR-018 时期「v1 只跳结果页、内联留待以后」的旧口径，参数见 ADR-024 第 8 条。预览走同一个 `/api/search?mode=lexical&limit=8`，状态机是结果页的子集（无 RAGFlow、无阈值、无分页），不存在复制 loading / 空态 / 401 三套逻辑的成本 |
| 5 | 单对象标签上限 | **10 个** | 与需求文档、设计稿、已实现常量三方一致；ADR-016 已回改 |
| 6 | 主题持久化 | **只做 `localStorage` + 内联脚本**，不做 cookie | 内联脚本已能保证首帧正确；读 cookie 会迫使根布局变成动态渲染，且两种存储必然漂移。出现「服务端必须知道主题」的硬需求时再加 |
| 7 | 形态筛选里的「未分类」 | **不作为筛选项**，只在对象详情 / 列表里作为兜底值展示 | 它是迁移与兜底的落点，不是浏览维度；做成可选项等于引导用户主动把内容丢进去 |

---

## ADR-030：有效调用、动态升降级、评估历史与正文轻量快照

- **状态**：已采纳·已实施（2026-11-14）。校准基线见 [evaluation/model-calibration-v2.1.md](evaluation/model-calibration-v2.1.md)
- **依据**：《迭代提示词 V2.1》P0-2 / P1-1 / P1-2 / P2；规格 v2.0 §6.3「动态调整」；v2.0 交付复查第 3、4、5、6、7 条

### 背景

v2.0 把「资产怎么进内库」钉死了，但进库之后是静态的：`use_count` / `last_used_at` 只有字段没有写入路径；重评直接覆盖 `value_*`，「为什么从 B 变成 A」无从追溯；内库资产只复制标题、描述与标签，正文靠 `origin_work_id` 回指作品，作品一删或大改资产就失据；新建时的「直接进内库」仍是第三条捷径。

### 裁决

1. **「一次有效调用」的定义**（先简单可落地，后续再扩展）
   详情页停留 ≥8 秒（`detail_dwell`）、点「查看原文」（`open_source`）、复制正文（`copy`）、引用到新作品（`reference`）。前端在这些**明确动作**发生时上报，不按浏览量、不按检索命中计。
   - 去重：同 `asset + kind + actor` **1 小时内只计一次**，重复上报返回 `recorded: false` 而不报错（详情页刷新会连续触发）。
   - 上报接口 `POST /api/objects/{id}/use` 只写事件与计数（`asset_usage_events` + `use_count` + `last_used_at` + 审计 `object.use`），**不当场改等级**。

2. **动态升降级：写时记数、读时判定**
   由 `POST /api/admin/usage-review` 统一按 30 天窗口判定，复用维度按近 30 天调用次数重算（≥10→5、≥5→4、≥3→3、≥1→2、0→1）。
   - 降级优先：闲置 >90 天，或 90 天窗口里有 60 天零调用 → 降一级。
   - 升级：近 30 天 ≥5 次且最近调用在 30 天内 → 升一级。
   - 约束：单次最多动一级；S 封顶、C 兜底；同一资产 24 小时内只自动调整一次；`value_level_locked` 的资产跳过。
   - **只替换复用维度后按原阈值重算**，等级永远由分数推导，不存在「只改等级不改分」。降级的边界情况：五维相邻档间隔 5 分，复用从 5 降到 1 最多只减 4 分，可能一次都跨不过档——此时会**从当前最高分维度继续逐点下调**直到等级真正下降一级（`source = rule`），历史里的 `prev_scores` 记录实际改了什么；`reason` 只解释闲置天数与复用分，不逐条罗列被下调的维度。
   - 当前**没有后台定时任务**：规格里的「用时触发 + 每日补偿」只做到手动一轮。理由是实例不确定（本机 3000 / VPS 二选一）且窗口是 30 天尺度，手动跑不损失正确性。

3. **评估历史 append-only**
   新表 `value_assessment_history`：`asset_id` / `assessed_at` / `assessed_by` / `value_level` / `value_scores` / `prev_level` / `prev_scores` / `reason` / `trigger`。`trigger` 取值 `create | settle | review | manual_reassess | auto_upgrade | auto_downgrade | migration`。
   - 所有写 `value_*` 的路径**先插历史再更新主表，同一事务**；不提供修改 / 删除接口。
   - 迁移时为存量内库资产各补一条 `migration` 记录，历史从第一天起就是连续的。

4. **正文轻量快照**
   沉淀 / 新建内库资产时写 `content_hash`（SHA-256）、`content_snapshot`（正文前 2000 字）、`content_snapshot_at`；`origin_work_id` 仍作完整原文入口，详情页优先展示快照并注明「完整原文见原作品」。
   - 不做完整版本快照：RAGFlow 没有稳定的文档版本引用，硬造一份完整副本会让「正文唯一真相源」分裂成两处（ADR-005）。
   - 等 RAGFlow 提供文档版本 / 不可变引用后，再升级为「资产指向某个版本 ID」。

5. **收紧「新建直接进内库」**
   前端默认禁用内库选项，需勾选「我知道这会跳过外库打分与复核」才可启用，并提示「创建即做 5 维评估」。后端保持允许（不破坏既有调用方与测试）。

6. **兜底可观测性与批量重评**
   `GET /api/admin/value-metrics` 给今日 / 近 7 天兜底数、近 7 天重评失败数与内库 S/A/B/C 分布；`POST /api/objects/reassess` 支持按 id 或 `{level, source}` 批量重评（单次 ≤50 条，逐条独立，失败写审计 `value.reassess_failed`）。

### 后果

- 「资产会自己升降级」这句话现在成立，但**节奏由人触发**；对外表述必须带上「手动跑一轮」或等补上定时任务。
- 历史表是只增的，长期会变大；按 `(asset_id, assessed_at DESC)` 索引取最近 20 条，暂不做归档。
- 快照只有 2000 字，长文资产仍需回原作品看全文——这是有意的取舍，不是遗漏。
- 阈值（75 / 60 / S≥21 / A≥16 / B≥11）**未改**：真实模型校准只跑出 5 条基线且全部 `low_value`，其中「关联互补」维度受内库近乎为空的冷启动拖累，样本不足以支撑调阈值。

### 验收

- `scripts/verify-lifecycle-v2.mjs`：提炼模板契约、重复提炼 409、打分三档出口、内库 0 条缺等级
- `scripts/verify-v21-ui.mjs`：编辑器顺序与双向滚动、目录缩进、类型切换、拖拽分栏、首页五指标
- `scripts/verify-v21-batch2.mjs`：停留 8 秒与打开原文各计一次、评估历史三条、锁定 / 解锁、新建内库二次确认、批量重评、`added=7d` 胶囊
- 单元测试覆盖：`usage-service`、`value-history`、`value-metrics`、`reassess`、`extract-parser`、迁移 0011

---

## 决策索引（快速查看）

| 编号 | 标题 | 状态 | 核心结论 |
|------|------|------|----------|
| ADR-001 | LightRAG 与 RAGFlow 向量策略 | 已采纳 | 共用 Embedding，不共用向量库 |
| ADR-002 | 第一期功能范围 | 已采纳 | 只做资产 + 四阶段工作流 |
| ADR-003 | 认证方案 | 已采纳 | Logto 自托管，仅登录注册 |
| ADR-004 | 文档维护方式 | 已采纳 | 固定结构 + AI 动态更新 |
| ADR-005 | 统一内容存储策略 | 已采纳 | RAGFlow 为内容唯一底座 |
| ADR-006 | 代码库形态 | 已采纳 | greenfield，业务代码从零新建 |
| ADR-007 | 内容映射契约与 Dataset 粒度 | 已采纳 | 单一 Dataset；`content_refs` 表；`content_key` 作幂等键；outbox + 对账 |
| ADR-008 | 内库 / 外库定义与字段拆分 | 已采纳 | 按「敢不敢直接用」判定；`library` / `source` / `origin` 三正交字段；资产无 `status` |
| ADR-009 | 业务元数据存储与分层 | 已采纳 | SQLite + better-sqlite3 + Drizzle；分层到唯一 RAGFlow 适配器 |
| ADR-010 | LightRAG 部署与模型接入 | 已采纳 | 本机 Python 进程；Ollama deepseek-r1:7b；共用 bge-large-zh-v1.5 经本地 OpenAI 兼容 embedding 服务；文件存储 |
| ADR-011 | 图谱按账号归属过滤 | 已采纳 | 单工作区 + 读侧按 `file_path` 过滤；抽取仍全局合并，强隔离需每账号独立实例 |
| ADR-012 | 管理员角色与后台入口 | 已采纳 | 同一条 Logto 登录；`ADMIN_SUBS` 白名单派生 `isAdmin`；`/admin` 仅管理员可见 |
| ADR-013 | 统一三栏应用框架 | 已采纳 | 76px 导航栏 + 模块目录 + 列表 / 详情；`:has()` 决定列数；URL 单一筛选状态 |
| ADR-014 | 正文类型与 Markdown 编辑 | 已采纳 | 纯文本 / Markdown 分段切换；零依赖解析器渲染预览；正文仍以源码存 RAGFlow |
| ADR-015 | 批量归档 / 导出 / 删除 | 已采纳 | 列表复选框 + 批量条；复用单条接口逐项执行；导出拼一份 Markdown |
| ADR-016 | 作品形态与标签的词表化数据模型 | 已采纳 | 形态建表 + `objects.format` 外键（code 作主键，现有值天然合法）；标签 `tags` + `object_tags` 多对多；对外仍返回字符串，仓储水合；`/api/vocabulary` 作唯一读取入口 |
| ADR-017 | 多主题系统 | 已采纳 | CSS 变量 + `[data-theme]`；主题只覆盖语义 token 层；内联脚本防闪；107 处品牌色阶 + 79 处硬编码分 3 批迁移 |
| ADR-018 | 银河首页与导航调整 | 已采纳 | `/` 升级为银河首页，`/workspace` 不动；Canvas 2D 星图零依赖 + 四级降级；logo 改回首页；抽屉复用 `nav-items` 单一来源（**抽屉已由 ADR-042 取代为常驻左栏**，`nav-items` 单一来源不变） |
| ADR-019 | 管理后台用户 / 角色 / 权限模型 | 已采纳·已实施（`GET /api/admin/audit/export` 未实现） | 废止 ADR-003 的 RBAC 限制、取代 ADR-012 的角色来源（多租户与对象级 ACL 仍不做；读侧按 `owner_sub` 过滤见 ADR-011）；Logto 只做身份，本地五表做授权；13 项权限 × 4 角色；`requirePermission` 为唯一强制层 + 全路由覆盖测试；审计同事务落库 |
| ADR-020 | 深空视觉主题与 Three.js 星系首页 | 已实施 | 首页背景改 three.js 3D 星系（90s 自转 + 呼吸 + 视差）、三段降级（WebGL → 自渲染静态图 → CSS 星点）；全局 `:root` 重写为深空 + 暖金，`--green-*` 降为金阶别名；子页面只留静态星点。取代 ADR-018 第 6~8 条。**第 8 条（全局单主题）由 ADR-021 修订** |
| ADR-021 | 多主题恢复与默认主题决策 | 已采纳·token 层已实施 | 恢复 `pine / galaxy / sand / midnight` 四套，默认 `galaxy`（保持上线观感）；**token 契约 = 三层 129 名（98 主题 × 四块集合相等 + 31 几何只在 `:root`）**，`--bg` / `--accent*` 属 L2 语义层权威名，`--green-*` / `--gold-*` 为冻结别名；`pine` 逐字等于 Phase 5 之前的 `:root`（36 回填 + 62 补值）；`check-theme.mjs` 断言集合、层位、别名、重复表达与字面量基线；首页固定 cosmic 不随主题变；入口在账号菜单与首页头像菜单，`localStorage["pakp.theme"]` + 首帧脚本防闪 |
| ADR-022 | 知识图谱 3D 渲染与 2D 降级 | 已采纳·已实施（生产运行时已复验；真机 GPU 帧时序、2000 节点、真实 Logto / LightRAG 未测） | `/graph` 主视图改 three.js + @react-three/fiber 的 3D 银河、选中后可切 2D 聚焦；两套渲染器共用一个 `GraphViewModel`；不引 drei / postprocessing；`frameloop="demand"` 空闲零帧；150 节点 60fps、2000 节点抽稀可用；舞台固定深空不随主题（舞台配色已由 ADR-035 改为逐主题）；补 `maxNodes` 透传与 `failed` 渲染 |
| ADR-023 | 分类词表统一与迁移 | 已采纳·已实施 | 废止「作品形态 / 自由文本分类」双轨：`work_formats` 升级为 `categories`、`objects.format` → `category_code`、自由值折叠进同一词表（多余值转标签）；分类单选、标签多选；全站文案 / 路由 / 权限 / API 统一为「分类」，含迁移 SQL、命名矩阵与回滚留档 |
| ADR-024 | 检索的模糊查询与语义混合 | 已采纳·已实施 | SQLite `instr` 元数据子串匹配（标题 / 描述 / 分类 / 标签）+ RAGFlow 语义并行混合；对象级六级权重排序、3s 超时降级；`/api/search` 增量扩展 `mode` 与 `lexical`；首页 200ms 防抖预览 8 条 |
| ADR-025 | 大模型供应商配置与凭据存储 | 已采纳·已实施（2026-11-13） | 配置落 `settings` 单行加密 JSON（AES-256-GCM，密钥来自专用变量 `SETTINGS_ENC_KEY`，非 `AUTH_SECRET`，也不复用 Logto 密钥）；接口只回掩码与 `hasKey`；`settings:read/write`（权限 13 → 15，仅 owner/admin）；`test` 最小请求、`apply` 逐键改 `infra/lightrag/.env` + 只重启 `lightrag-server` + 60s 健康检查 + 失败回滚；迁移编号 `0009`；修订 ADR-010 的 LLM 固定条款 |
| ADR-026 | 知识内容预览（弹窗） | 已采纳·已实施（2026-11-13，工作台与详情两入口） | 统一 `ContentPreviewDialog`（原生 `<dialog>`），工作台 / 检索 / 图谱 / 首页四入口；打开状态 `?preview=<id>` 进 URL；复用现有三接口，仅新增 `?inline=1` 切换 `Content-Disposition`；Markdown 走 ADR-014 的零依赖解析器，PDF 同源 iframe（>20MB 降级下载），文本 512KB 上限；仅需 `object:read` |
| ADR-027 | /graph 全屏星图画布 + 液态玻璃浮层 | 已采纳·已实施（2026-11-13） | 内容区取消 1180 上限，画布铺满作背景层；**控制卡贴左上（`min(880px, 100% − rail − 48px)`）+ 详情卡贴右上（356/60%）顶边同线、间距 ≥16px**；玻璃 = 72% 底 + `blur(14px) saturate(130%)` + 22% 边框 + 1px 内高光 + **指针径向高光 + 160° 斜向反光 + ≤3° 倾斜**（9 令牌，新增 6 个写在 `[data-surface="graph"]` 块内，字面量基线仍 26）；玻璃内禁用主题 `--text-*`；不支持模糊 / `low` / reduced-transparency 退 92% 实色；移动端单行控制条 + 底部抽屉，画布层 `inset: 0` 只缩进 2D 舞台盒子；`check:theme` 基线 26 与 ADR-022 的档位、DPR、draw call 预算均不变 |
| ADR-028 | 图谱问答改用绑定模型 + 点选语义统一 + 页底搜索卡 + 相关文档入口 | 已采纳·实施中（2026-11-14） | 点选只有 `handleSelect` 一个入口，3D 意图回传 `shiftKey`；LightRAG 只出上下文（`only_need_context`，失败回落 `response`），答案由 ADR-025 绑定模型生成，响应带 `model`/`provider`，密钥仅服务端；无引用即空答案（ADR-011）；右下问答卡改为页底居中玻璃搜索卡 + 上方答案卡，移动端抽屉打开时隐藏；新增 `GET /api/graph/entity/documents` 由 `file_path` 反查原文（≤10 条、账号过滤）；材质令牌与字面量基线 26 不变 |
| ADR-029 | 按规格 v2.0 重构资产生命周期 | 已采纳（2026-11-14） | 作品只在外库，`draft→finished→published→practiced`；「已实践」单事务自动沉淀内库资产（`source_type=practiced_work` + 5 维评级，作品保留外库不归档），无中间态。AI 提炼仅草稿触发、产物为外库资产；六维打分（20/25/20/15/10/10）≥75 自动入库、60–74 人工复核、<60 留外库；内库资产强制 5 维分与 S/A/B/C，模型不可用走确定性兜底并标 `value_scores.source`；迁移存量内库作品转资产、存量资产兜底 C；动态调整留待后续 |
| ADR-030 | 有效调用、动态升降级、评估历史与正文轻量快照 | 已采纳·已实施（2026-11-14） | 「一次有效调用」= 详情停留 ≥8 秒 / 打开原文 / 复制 / 引用，落 `asset_usage_events`，同动作同人 1 小时去重；**上报只记数**，升降级由 `usage-review` 按 30 天窗口判定（降级优先、单次一级、S 封顶 C 兜底、24h 节流、锁定跳过、只替换复用维度）；`value_assessment_history` append-only，六条写入路径先历史后主表；内库资产存 `content_hash` + 正文前 2000 字快照，`origin_work_id` 仍是全文入口；新建内库需二次确认；`value-metrics` + 批量重评补兜底可观测性。**阈值不变**（校准样本不足）。**无后台定时任务**（后台定时复核已由 ADR-039 取代） |
| ADR-031 | 工作台「作品星系」视图 | 已采纳·已实施（2026-11-14） | `/workspace`（缺省）把内容区换成深空舞台：左上可收起筛选玻璃卡、右上可收起详情玻璃卡（两张默认都收起，单击选中 / 双击展开）；`view=list` 保留原三栏。布局是确定性螺旋盘（纯函数，O(n)，最多 2000 条轻量投影）；三点独立于图谱冻结件，一次 InstancedMesh 单 draw call、demand 帧循环；无 WebGL 降级到列表 |
| ADR-032 | 批量导入、自动分类与批量提炼流水线 | 已采纳·已实施（2026-11-14） | 不引入 Filee（C#/Avalonia 桌面应用，无服务端 API）；复用 RAGFlow 解析：原文件作附件、解析出的分块拼成 Markdown 作主内容；一次导入 = 一个作业、一个文件 = 一个外库草稿（`origin=imported`）；AI 按正文分类 / 补标签，作业内最多新建 5 个标签、2 个分类且需高置信度；提炼复用现有草稿提炼 + 六维评分链路，进程内 worker 分阶段推进，单作业模型调用上限 200 |
| ADR-033 | 图谱与星系的视觉补齐（玻璃卡、透明度、玻璃主题、层级星图） | 已采纳·已实施（2026-11-14） | 图谱口径写进界面（实体来自有正文的作品，资产不自动进图谱）；中心选择器可过滤、旁注说明换中心；星系两张卡补 `.graph-glass` 并用 30%–100% 滑杆调透明度（全局 CSS 变量 + `localStorage`）；新增第 5 套主题「玻璃星海」，默认仍是深空银河；星系改为「星核 → 大类 → 小类 → 对象」层级星图（分类定扇区、标签唯一归属、确定性纯函数、连线一次 draw call、>600 走 LOD），推翻 ADR-031 的「半径 = 新旧」与「不做连线」 |
| ADR-034 | 深空银河改为冷调星云，目录与浮卡统一为同一种玻璃 | 已采纳·已实施（2026-11-14）；第 5 条与「首页固定深色」已由 ADR-035 取代 | 强调色由暖金改月白星辉（`--accent #b4bcff`），表面与文字保持冷底略提紫，页面星云改紫 + 深蓝；目录、列表列、面板、概览、弹窗、侧栏与浮卡共用同一种星空玻璃；玻璃星海同步换冷调；98 令牌名不变，`check:theme` / `check:contrast` 门槛不变 |
| ADR-035 | 舞台跟着主题走（图谱、作品星系、首页星系） | 已采纳·已实施（2026-11-14） | 新增 `[data-theme="X"] [data-surface="graph"]` 覆盖 12 个舞台 token 与 6 个星系层级色（含 2D 阅读面），暖沙沿用原暖金、玻璃星海与深空银河共用冷调舞台；`useThemeId()` 运行时重读，切主题立即重建 3D 场景；`GALAXY_PALETTES` 与 `--cosmic-*` 逐主题配色；静态底图逐主题产出；`check:contrast` 改为逐套校验。ADR-022 第 2 条、ADR-034 第 5 条随之失效 |
| ADR-036 | 导入作业「指定大类」与多推进者「推进租约」 | 已采纳·已实施（2026-11-14） | `import_jobs.category_code` 可指定大类，指定时 AI 只判小类、标签按主题起名（每作业新建标签上限 10）；`import_items` 增 `claimed_at` / `claimed_by`，`UPDATE … WHERE id = ? AND 未在租约内` 做 CAS 认领，租约 10 分钟、`finally` 释放、崩溃到期回收；多进程可并行推进同一批作业，单进程行为与 ADR-032 一致 |
| ADR-037 | 图谱与作品星系支持平移，星系改三维体积分布 | 已采纳·已实施（2026-11-15） | 右键拖拽或空格 + 左键拖拽平移，左键仍旋转；空格期间不滚动、不选中、不打开，输入控件与失焦各有权衡；重新取景时 `OrbitControls.target` 与相机一起复位到原点；`layoutObjectGalaxy` 由薄盘改为三维体积分布，层级、连线、标签与确定性不变，2000 上限与 >600 LOD 不变（**簇形态随后由 ADR-043 定为圆锥扇体**） |
| ADR-038 | 主题由五套扩为八套（青磁脉冲 / 琥珀深渊 / 雾紫极简） | 已采纳·已实施（2026-11-15） | 每套 7 个基色推导全部主题令牌，块集合与现有五套严格相等；同步主题注册表、3×3 主题菜单、图谱舞台（12 舞台 token + 6 星系节点色 + 2D 阅读面）、首页 cosmic 配色与 `GALAXY_PALETTES`，每套出桌面 / 移动两张静态底图；新增主题必须同时改 `globals.css` 与 `galaxy-config.ts` |
| ADR-039 | 资产使用度每日自动复核与手动入口 | 已采纳·已实施（2026-11-15） | 进程内调度器随 Next 挂载（Node 运行时、unref 定时器、每 10 分钟检查），默认本地 03:10 后跑一次；`settings` 落 `usage_review:last_run` 原子去重、错过补跑；复核仍走 `runUsageReview`，身份 `sub=system:usage-review`；`/admin/system` 增「资产复核」面板与「立即复核」；取代 ADR-030 的「无后台定时任务」结论 |
| ADR-040 | 导入「未提炼」可见状态、分批提炼与可配预算 | 已采纳·已实施（2026-11-15） | 条目新增终态 `pending_extract`（未提炼），`done` 只表示真处理完；作业新增 `partial`（部分完成），由 `pending_extract > 0` 派生；三种条目级停法（未开自动提炼 / 超本批或每日预算 / 未绑模型）一律落未提炼，并在同一轮把本作业其余 `ready` 归位（不调模型、跳过租约）；`POST /api/import/jobs/{id}/extract` 只做 CAS 入队（`partial|failed → running`、重置批次基线、不跑长任务，重复点击 409）；200 常量改为 `import:extract:batch_limit`（默认 400）与 `import:extract:daily_limit`（默认 1200），提炼专用计数 `extract_calls`、每日用量存 `settings`；迁移 0015 重建两表并回填（587 条未提炼 / 8 个 partial），0016 按条目重算四个计数（0015 只重算了 `pending_extract`，作业上缓存的 `done` 留在旧值）；取代 ADR-032 第 7 条「无整单续跑接口」 |

| ADR-041 | 批量导入页「导入 / 提炼」分区导航与全局一键提炼 | 已采纳·已实施（2026-11-15） | `/import` 改为左侧分区目录（批量导入 / 批量提炼，带未提炼角标）+ 右侧分区内容，分区写进 URL `?tab=import|extract`；提炼区新增摘要、作业多选与「一键提炼全部」；新增 `POST /api/import/extract`（缺省 = 本人全部有未提炼的作业），逐单复用 `queueExtractBatch` 的 CAS 入队并汇总 `{queued, jobs, blocked, skipped}`，单个作业 409 不阻断其余作业；本批上限仍按作业、每日上限仍全局，界面必须显示「今日预计可提炼约 N 篇、其余明天继续」 |
| ADR-042 | 首页常驻左栏取代三角抽屉，右上角图标进工作台，三条流程说明页 | 已采纳·已实施（2026-11-15） | `.galaxy-handle` / `.galaxy-drawer` / `.galaxy-overlay` 整体删除，改为常驻左栏（212 / 68 / 56px，玻璃底 + 左侧强调细线），宽度由 `--galaxy-rail-w` 驱动全页居中；右上角「进入工作台」文字链换成 38px 纯图标（悬停才出小提示）；首页右侧三张流程入口卡 + `/flows/main`、`/flows/work`、`/flows/asset` 三个静态 Server Component 页（不读会话、未登录可看），文案只在 `src/lib/flows.ts` 的 `FLOW_ENTRIES` 定义，不出现「状态机」；`FlowChain` 改栅格并用 `from` 把竖线钉在来源节点中线。取代 `13_DESIGN_V3.md` §4.7 与 `12_REQUIREMENTS_V3.md` R5 的抽屉口径 |
| ADR-043 | 作品簇的立体形态定为「从小类张开的圆锥扇体」 | 已采纳·已实施（2026-11-15） | 方位角 ±62°（124°）+ 仰角 ±31°，球坐标 `out·(r cosθ cosφ) + side·(r sinθ cosφ) + up·(r sinφ)`；`r = R·√(apex² + (1−apex²)u)`，顶点空腔 0.16R；外缘半厚 ≈0.51R，厚宽比 0.625；保留 18° 绕径向外轴自转；纬度保险丝由「削平 y」改为沿顶点射线二分回缩；删 `fanHalfThickness` 与厚薄常量。取代「球体」与「平面扇面」两种中间形态，细化 ADR-037 的三维体积口径 |
| ADR-044 | 首页左栏去掉底板，四项做成与右侧入口卡同结构的透明卡片列 | 已采纳·已实施（2026-11-15） | `.galaxy-rail` 删掉玻璃底、右边框与 `backdrop-filter`，整列只剩一条透明浮动导航（宽度 212 / 68 / 56 与 `--galaxy-rail-w` 居中算法不变）；四项与 `.galaxy-flow-card` 同结构：`--cosmic-glass` 底、1px `--cosmic-hairline`、`--r-lg`、同一组 padding、11px 小标位放图标、`--fs-15/600` 标题、`--fs-12` 一句话说明、右上角悬停浮出箭头；说明文案放在 `GalaxyRailItem.description`（首页按 `key` 传，流程页读 `FLOW_ENTRIES.desc`，未知条目不渲染）；`.galaxy-rail-nav` 撑满剩余高度并 `justify-content: center`，四项作为一组垂直居中，品牌留左上、返回链接留底部，账户与退出只在右上角账号菜单。用户口径：「不需要它的背景，不需要目录……把这 4 个修改成它右边 3 个入口一样……这四个上下要居中，不要贴到左上角」 |
| ADR-045 | 稠密作品簇按成员数等比缩小点径，并放大最大簇的包围半径 | 已采纳·已实施（2026-11-15） | `objectClusterRadius = min(104, 12 + 5.2·N^0.45)`（587 成员 → 103.6，改前 `min(64, 12 + 5.2·∛N)` → 55.5）；新增 `clusterNodeScale(N) = N < 24 ? 1 : max(0.7, (24/N)^0.45)`，布局输出 `nodeScale: Float32Array`，`object-scene` 的实例缩放与拾取半径都乘它；`OBJECT_CLUSTER_NODE_MIN = 0.7` 是实测下限（0.2 → 1px 灰雾、0.4 → 1.95px，0.7 → 4.0px 默认 / 10.9px @2.16×，拾取半径 9–20px）。实测大簇三维最近邻中位 3.38 → 6.31、间距 ÷ 直径 0.11 → 1.02、相邻点相叠 100% → 48%；锥体常量、587/587 朝前、保险丝 0、逐字节确定性全部不变。已知边界：相机按整场包围球取景，默认视图点径受此上限约束，再放大需改 `SceneCamera` 内容取景（未做） |
| ADR-046 | 首页入口卡与搜索框统一为左栏同款透明玻璃；批量导入页只留上传，宽度随窗口自适应 | 已采纳·已实施（2026-11-15） | 首页 `.galaxy-flow-card` 删掉 `@supports` 里的 `backdrop-filter: blur(16px) saturate(130%)`，与 `.galaxy-rail-item` 完全同款（`--cosmic-glass` + 1px `--cosmic-hairline` + `--r-lg` + `--cosmic-inset` + 悬停 `--cosmic-hover`）；`.galaxy-search` 由 `--cosmic-glass-solid`（0.82）换成 `--cosmic-glass`（0.46），静止态只留 `--cosmic-inset`，悬停换 `--cosmic-hover`，聚焦环不变。批量导入分区去掉右侧整列（作业标签 + 作业详情 + 提炼这批 + 汇总 + 逐条进度），只留目录 + 选择文件 + 导入选项；作业状态、提炼进度与失败计数只在批量提炼分区读；`.import-grid` / `.import-col` 换成 `.import-form`（`repeat(auto-fit, minmax(min(100%, 420px), 1fr))`），导入页左内边距由 `--sp-12` 收到 `--sp-6`、上限 1480，目录随之外移。`ImportJobView` 组件删除，`ImportStateNote` / `jobTones` / `ImportPhase` 移到 `import-shared.tsx`。用户口径：「首页我圈出来的这几个卡片也改成透明的，效果和左侧的四个卡片效果一样……这个批量导入的详情页不需要提炼相关的内容……把左侧的目录稍微往左拉一下，然后去掉提炼的那个我框选的区域……宽度做成自适应的那种」 |
| ADR-047 | 批量提炼从「黑盒按钮」改成四步可解释流程：显式提炼会打开自动提炼，停下带原因与下一步，逐条进度按需展开 | 已采纳·已实施（2026-11-15） | `queueExtractBatch` 在 CAS 里同时写 `auto_extract = 1` 并清空上一批 `stopReason / stopCode`，`auto_off` 门槛只约束后台自动推进；`summary_json` 新增结构化 `stopCode`（`auto_off` / `per_batch` / `daily` / `no_model`），由 `beginExtract` 停机处写入，前端按 code 生成「为什么停 + 下一步」；批次面板新增 `.import-batch-next`，渲染「继续提炼 N 篇」或「去设置 → 大模型」；作业行加「看逐条 / 收起逐条」，`ExtractItemsPanel` 按需调 `GET /api/import/jobs/{id}`，四档筛选（进行中 / 未提炼 / 失败 / 全部）、最多 200 行、展开时才每 4 秒轮询；顶部加四步说明（入队 → 后台逐篇处理 → 逐篇落地 → 停下与继续）。ADR-046 删掉的常驻详情没有回来。用户口径：「我点击一键提炼这个按钮之外，我的操作太粗糙我不知道具体的处理细节，而且这个界面之后我不知道再怎么操作，像一个黑盒子」 |
| ADR-048 | 在现有项目基础上采用 AI-Native 增量增强 | 已采纳·已于 2026-12-04 由用户确认锁定 | 不推倒重来，不更换 RAGFlow / LightRAG。阶段 1 优先内容生命周期最小自动化 + monetize-export；agent-tools 在阶段 2。权威文件是根目录 `goal.md`、`plan.md` 与本 ADR。阶段 0 已确认完成。阶段 1 的实现见 ADR-049。阶段 2 的实现见 ADR-050。阶段 3 的实现见 ADR-051。阶段 4 的实现见 ADR-052。阶段 5 的清理与验收见 ADR-053。不改写 `00_SCOPE.md`。计划到阶段 5 为止 |
| ADR-049 | 生命周期评分队列与只读知识包 | 已采纳·已实施（2026-12-04） | 新增 `lifecycle_jobs`，只对未打分外库资产调用现有 `scoreExternalAsset`；不改六维 / 五维 / 实践结算。`GET /api/export/knowledge-pack` 只读导出等级不低于 A 的内库资产与子图（Markdown + 元数据），不计费、不上架。阶段 4 未改队列规则，失败可见性见 ADR-052。阶段 5 未改队列与写出规则，见 ADR-053 |
| ADR-050 | 只读 agent-tools | 已采纳·已实施（2026-12-04） | `GET` / `POST /api/agent-tools` 只转发现有只读服务。成功体 `{ tool, data }`。新增错误码 `UNKNOWN_TOOL`、`NOT_AN_ASSET`，旧接口不抛。不改评分、实践结算、阶段 1 队列与知识包行为。阶段 3 未改这份契约，见 ADR-051。阶段 4 只追加 `get_lifecycle_status`，见 ADR-052。阶段 5 未改目录与错误码，见 ADR-053 |
| ADR-051 | 零业务 core 与四模块服务边界 | 已采纳·已实施（2026-12-04） | 抽出 `src/core/`。content / asset / graph / admin 的服务实现迁入 `src/modules/<id>/logic`，跨模块只经 `src/shared/contracts`。HTTP 路径、评分、实践结算、阶段 1 / 2 契约不变。页面、Worker、导入编排、适配器与仓储仍留原处。阶段 4 未搬边界，见 ADR-052。阶段 5 保留兼容导出，见 ADR-053 |
| ADR-052 | 评分失败可见，且只经 agent-tools 读取 | 已采纳·已实施（2026-12-04） | 失败三次后仍停在 `failed`，不自动重排。人机按钮旁与系统总览能看见。Agent 只增加只读 `get_lifecycle_status`。不改六维、75/60、实践结算、阶段 2 已有工具契约。阶段 5 未改本决策，见 ADR-053 |
| ADR-054 | 需求主题只记题目，等人审核 | 已采纳·已实施（2026-12-04） | 阶段 5 之后的最小记录框架，不是阶段 6。新表 `demand_topics` 只存题目与来源说明，不存评论者。待审核才能通过或拒绝。每日采集只走抖音开放平台热点词和 X 官方近期搜索；没密钥就跳过。不改首页、不改打分、不进知识库。完整后续计划见 `docs/20_FOLLOWUP_BLUEPRINT.md` |

## ADR-031：工作台「作品星系」视图（列表之外的第二形态）

- **状态**：已采纳·已实施（2026-11-14）；第 7 条（半径 = 新旧）与第 10 条（不做连线）已由 ADR-033 取代
- **背景**：工作台主区一直是「第三列列表 + 右侧概览 / 详情」。内容量到一千、两千条时，第三列 340px 的列表只能一屏十几条，既看不出全貌，也没有「我的知识宇宙」的空间感。使用者要的是：进到「我的资产 / 作品」后，**除了左侧目录，其余区域就是由作品与资产构成的星系**；筛选收在左上角一张可收起的小卡里，详情收在右上角一张可收起的卡里（默认收起），点星系里的点时能拖拽、旋转，双击才展开详情；这个星系本身有两种形态——列表与 3D。
- **决策**：
  1. **视图是 URL 状态，不是隐藏开关**：`/workspace?view=` 只有两个值——缺省 / `galaxy`（星系，默认）与 `list`（沿用原来的三栏：目录 + 列表 + 概览 / 详情）。`WorkspaceFilters` 增加 `view`，`buildWorkspaceHref` 在 `list` 时写 `view=list`，其余筛选链接因此自动保留当前形态。目录、面包屑、首页五个指标卡都走同一套 href 生成，不需要各自补参数。
  2. **布局范围**：只改右侧内容区。`NavRail` 与 `WorkspaceDirectory` 原样保留（与 ADR-027 对 `/graph` 的范围一致）。星系模式下 `.app-frame` 不收 `has-list`，内容区变成一块铺满的舞台。
  3. **舞台复用深空令牌与玻璃配方**：舞台元素带 `data-surface="graph"` 复用 ADR-020 / 027 的 12 个深空令牌，两张浮卡用 `.graph-glass`（唯一的液态玻璃实现）。`--text-*` / `--surface-*` / `--line-*` 的重映射与 `/graph` 共用同一条选择器（`.graph-workspace.is-float, .galaxy-shell`），玻璃里不出现主题的浅色 / 深色实际取值。**不新增第二套深空 token**。
  4. **筛选卡（左上）**：玻璃卡，内容就是现有 `ObjectFilters`（按钮组 + 搜索），外加「当前条件」可摘除胶囊与计数（N 颗星 · 作品 · 资产）。卡可收成「标题 + 计数 + 展开按钮」，**默认就是收起的小卡**（把整个星系让出来），展开后才出现筛选与「新建」；折叠状态属视觉偏好、不进 URL，存 `localStorage["pakp.galaxy.filters"]`，同一标签页内用自定义事件即时同步。窄屏同样默认收起，规则统一，不做按断点分叉。
  5. **详情卡（右上）**：玻璃卡，宽 440px、最大高度 `calc(100% − 32px)`、内部滚动。**默认收起**；打开与否由 URL 决定——选中对象即 `/workspace/{id}?view=galaxy`，服务端照旧读对象 + 内容引用并渲染 `ObjectDetail`。单击 = 选中（本地高亮 + 底部选中条），**双击 = 打开详情**；选中条上的「打开详情」是触屏的等价入口；Esc 任何时候都回到 `/workspace`（不依赖闭包里的选中状态，避免双击后地址跳转那一帧失灵）。收起 = 回到 `/workspace?view=galaxy`（其余筛选原样）。详情卡不参与画布布局，打开 / 收起都不改变相机与画布尺寸（ADR-027 第 4 条同口径）。
  6. **数据边界**：星系最多取 `GALAXY_LIMIT = 2000` 条，服务端直接映射成轻量 `GalaxyObject`（id / 标题 / 类型 / 库别 / 阶段 / 分类 / 标签 / 等级 / 更新时间），不把 `description`、正文快照等字段送进浏览器。复核状态与价值等级目前仍在页面层用 `filterByLifecycle` 裁一次（仓储查询尚未支持这两列）；因此筛选后的点数可能少于 2000，卡片按实际画出的点数计数。
  7. **布局是纯函数**（`src/lib/object-galaxy.ts`）：**确定性螺旋盘**，不跑力导向、不进 Worker——O(n) 足够 2000 点。
     - 半径 = 新旧：按 `updatedAt` 倒序排名，`r = R₀ + (R₁ − R₀)·√t`，最新在核心；
     - 角度 = 分类扇区 + 随半径的螺旋扭转（每个分类一个扇区，扇区内用黄金角散开），分类因此成块、整体成臂；
     - 高度 = 薄盘抖动（外圈更厚）；
     - 大小 = 成熟度：作品按阶段、资产按 S/A/B/C 映射四档；
     - 形状 + 颜色 = 类型：作品菱形暖金、资产圆点冷蓝（冗余编码，色盲可读）。
     - 同一份对象集合必然得到逐字节相同的坐标（只允许 `hash(id)` 与排序作为随机源），与 ADR-022 的确定性纪律一致。
  8. **渲染**：新增独立的 `src/components/galaxy/`，**不复用 / 不改动** `GraphViewModel`（冻结件）与 `graph-layout-3d`（三层盘 / hop 语义不适用于对象）。一次性 `InstancedMesh`（单 draw call）画全部点，片元着色器按 SDF 区分两种形状，并带一圈柔光让点在深空里成「星」；原点叠一团加法混合的核球辉光，给「越新越靠核心」一个看得见的重心。`frameloop="demand"`，空闲零帧；相机取景按布局包围盒与容器宽高比求值；拾取与 `/graph` 同法（屏幕投影 + 屏幕空间命中半径），拖动超过 6px 不算点击；悬停 / 选中显示标签，另有不超过 16 个「显著点」常驻标签。**<768px 只保留当前选中项的标签**（十个标签在手机上必然叠成一团），其余靠点击后的底部选中条阅读。`prefers-reduced-motion` 下不自动旋转，仍可手动拖拽。
  9. **降级**：无 WebGL、three 加载失败、context 丢失 → 舞台内给出一句话说明与「切到列表」按钮，不空白、不报错；列表形态是星系视图的无障碍等价物（键盘与读屏用户走它）。
  10. **不做**：不引入 drei / postprocessing；不做对象之间的连线（2000 点下只会糊成一片，关系阅读留给 `/graph`）；不做坐标持久化与自定义布局。

- **后果**：
  - 默认进入工作台看到的是星系，概览指标（问候语、五指标、作品进程、内容构成）仍在列表形态里，入口是左上卡或工具栏的「列表」。
  - 现有验证脚本（`verify-v21-ui` 等）默认落在星系上，需显式带 `view=list` 才能点到原来的列表行；新增 `scripts/verify-galaxy.mjs` 覆盖星系本身。
  - 2000 条的 SSR 数据量约 350KB（轻量投影后），首屏可接受；再往上需要服务端聚合或分页。

---

## ADR-032：批量导入、自动分类与批量提炼流水线

- **状态**：已采纳·已实施（2026-11-14）
- **背景**：从外部收进来的资料形态很杂（PDF、Word、PPT、Excel、TXT、Markdown、图片），一次可能几十到上百份，使用者不可能逐份打开、手工建条目、逐条点「AI 提炼」。需要一条能一次吃下一批文件的流水线：统一转成 Markdown、落到草稿、由 AI 判断分类并补标签、再由 AI 从草稿提炼出外库资产。使用者的真实量级是每次 ≤10，上限 ≤100，不会到成千上万；他同时提供了 [Filee](https://github.com/KnifeLemon/Filee) 供参考。
- **决策**：

  1. **不引入 Filee**。核实：Filee 是 C# / Avalonia 写的**桌面应用**（MIT，2026-09 创建，约 2.7 万星），263 种格式靠拖放互转，没有服务端库或 HTTP API；它的输出取向是 PDF / Office / 媒体互转，不把「转 Markdown」当目标格式。引入它等于为一个批处理链路多养一个 GUI 进程与一套运行时。**复用已在链路上的 RAGFlow**：PDF / DOCX / PPTX / XLSX / TXT / MD / 图片 OCR 都能解析成分块，客户端已有 `listChunks`，把分块按顺序拼成 Markdown 即可，不新增依赖。
  2. **入口是独立页面 `/import`**，不塞进新建弹窗：进度、逐条阶段、失败原因和单条重试需要整页空间，导入也不该挡住工作台。工作台工具栏与「新建」对话框里各有一个入口（对话框内是说明 + 跳转，不重复搭一套上传器）。
  3. **一次导入 = 一个 `import_job`；一个文件 = 一个 `import_item` = 一个外库作品草稿**。草稿固定 `type=work`、`library=external`、`status=draft`、`origin=imported`；`objects.source` 增加 `imported` 取值（迁移 0012 重建表），详情里该维度显示「外部导入」（与「来路」的「导入」区分开：前者说内容不是自己写的，后者说从外部收进来）。单次 ≤100 个文件、单文件沿用 `MAX_CONTENT_BYTES`；扩展名白名单取自 RAGFlow 能解析的类型，不合规在入库前拒绝。
  4. **原始文档永远保留，Markdown 是加工产物**：原文件以 `role=attachment` 上传，解析成功后取分块拼成 Markdown（`# 标题` + 分块），再以 `role=primary` 上传；原附件不删、不改名。已是 `.md` / `.txt` 的文件跳过转换，直接作主内容。草稿自动挂「批量导入」标签，正文从主内容读取，与现有「AI 提炼」使用同一个读取口径。
  5. **AI 分类一次调用一个文件**：输入文件名 + 正文前 4000 字 + **当前启用的分类与标签清单**；输出 `{ title?, category, tags[], confidence, summary }`。标题默认用去掉扩展名的文件名；模型给的新标题只有置信度 ≥0.7 才采用，避免改写过度。分类必须落在启用词表内，或按第 6 条新建。
  6. **有条件地允许 AI 建词表项**（部分取代 ADR-023「标签不允许隐式创建」，仅限批量导入这条路径）：标签每次作业最多新建 5 个；分类最多新建 2 个且要求置信度 ≥0.8。所有新词条走现有领域校验（`normalizeTag` / `tagLabelProblem` / `deriveCategoryCode` / `categoryLabelProblem`），与既有词条归一化后重名则复用，不重复建；作业详情列出「本次新建的标签 / 分类」，事后可在管理页合并或停用。置信度不足时**不建**，草稿标「待人工确认」。其他路径（含草稿提炼）仍遵守 ADR-023，不隐式建标签。
  7. **提炼复用现有链路**：直接调用「从草稿提炼」的服务（`extractAssetCandidates` → 外库资产 → `scoreExternalAsset` → ≥75 自动进内库 / 60–74 待复核 / <60 留外库），**不写第二套提炼或评分逻辑**。作业选项 `autoExtract` 默认开；单个作业模型调用上限 200（每文件 1 次分类 + 每份草稿 1 次提炼 + 每条候选 1 次六维评分），达到上限即停止自动提炼，剩余草稿留在「待提炼」，作业总结写明停止原因。**没有「整单继续提炼」的接口**：继续的入口是草稿本身的 AI 提炼（逐份），因为阈值判断留在使用者手里更可控；若真实使用中「续跑整单」成为高频动作，再单独加。
  8. **后台推进，不在请求里跑长任务**：新增 import worker，复用 `sync-worker-runtime` 的进程内定时器模式（5 秒 tick、`unref()`、`IMPORT_WORKER_ENABLED=false` 单独关、`IMPORT_WORKER_INTERVAL_MS` 可调）。每轮只推进 1 个可推进的 item，阶段为 `uploaded → parsing → converting → classifying → ready → extracting → done / failed / skipped`。单条失败重试 2 次并指数退避；同一作业连续 5 条失败则整单置 `failed` 并保留现场，不再继续烧模型额度。
  9. **去重按内容哈希**：原文件 SHA-256 与任何已有内容引用相同即 `skipped`，附上已有草稿链接；同一作业内重复文件只处理第一个。这样「同一批导入两次」不会产生两份草稿。
  10. **恢复与取消**：worker 只靠数据库状态推进，进程重启后自动续跑；每个阶段写 `stage` / `attempts` / `error`，重试不清空已完成阶段。取消作业不影响已经建好的草稿与资产，只停止后续推进。
  11. **安全**：沿用 `object:write` 权限与 `ownerSub` 隔离；文件名只取 basename；上传内容不执行、不解析 HTML；作业与条目都带归属校验，按 id 探测一律 404。

- **数据模型**（迁移 `drizzle/0012_import_jobs.sql`）：
  - `import_jobs`：`id` / `owner_sub` / `name` / `status`（queued / running / paused / done / failed / cancelled）/ `auto_extract` / `total` / `done` / `failed` / `skipped` / `model_calls` / `summary_json` / `error` / 时间戳。`summary_json` 只存作业级的事实：`{ newCategories: [{ code, label }], newTags: string[], stopReason: string | null }`；接口把它补成 `{ ..., modelCalls, assetsCreated }` 下发，其中 `modelCalls` 取 `model_calls` 列、`assetsCreated` 由条目汇总——同一个数字只有一份真相。默认作业名用**本机时间**（`批量导入 2026-11-14 18:20`），不是 UTC。
  - `import_items`：`id` / `job_id`（级联删除）/ `filename` / `size_bytes` / `mime` / `content_hash` / `object_id` / `stage` / `attempts` / `error` / `ai_category` / `ai_tags_json` / `ai_confidence` / `assets_created` / 时间戳；`content_hash` 与 `stage` 各建索引，`(job_id, content_hash)` 唯一。
  - `objects.source` 的 CHECK 增加 `imported`（与前几次枚举扩展一样重建表）。

- **接口**（详见 `06_API.md`）：
  - `POST /api/import/jobs`（JSON：`name?`、`autoExtract?`）建作业；
  - `POST /api/import/jobs/{id}/items`（multipart：单文件）逐份上传，返回条目与重复判定；
  - `GET /api/import/jobs`、`GET /api/import/jobs/{id}`（含逐条阶段与总结）；
  - `POST /api/import/jobs/{id}/cancel`、`POST /api/import/items/{id}/retry`。
  - 逐份上传而不是一次 multipart 提交 100 个文件：Next 的 `formData()` 会把整包读进内存，100 × 20MB 不可接受；逐份上传还能给出真实的单文件进度。

- **后果**：
  - 每个文件在 RAGFlow 里会有两份文档（原附件 + Markdown 主内容），存储约为原文的两倍；换来的是原文件永不丢、正文可编辑、提炼只读 Markdown。
  - ADR-023 的「标签不隐式创建」在批量导入路径上被有条件取代；管理页需要能看到「本次导入新建」的词条。
  - 100 个文件全自动提炼可能消耗数百次模型调用；上限 200 与预估提示是硬闸门，不依赖使用者自觉。
  - 分类自动创建的上限（2 个 / 批、置信度 ≥0.8）是保守值；真实数据若显示分类经常不够用，再单独评估提高。

---

## ADR-033：图谱与星系的视觉补齐（玻璃卡、透明度、玻璃主题、层级星图）

- **状态**：已采纳·已实施（2026-11-14）
- **背景**：使用者对 `/graph` 与工作台星系提了六条意见：① 不清楚图谱抽取的是作品还是资产；② 中心一多就不知道该选哪个；③ 想让图谱页的卡片透明度可拖拽调整；④ 星系左上 / 右上两张卡不像 `/graph` 的玻璃卡；⑤ 想要一套「全站都是图谱卡那种效果」的主题；⑥ 星系没有连线、点孤零零地飘，而且旋转不丝滑，希望改成「发光圆球 → 大类 → 小类 → 作品」的结构。核实结论：图谱的实体来自**有正文内容的对象**（作品上传的原文），提炼出的资产只有摘录快照、没有独立文档，所以默认不进图谱；ADR-031 第 3 条本就要求两张卡用 `.graph-glass`，实现时漏了类名；第 10 条明确「不做对象之间的连线」，本轮由第 ⑥ 条推翻。
- **决策**：
  1. **图谱口径写进界面**：状态行与说明明确「实体来自已上传正文的作品；资产只有自己上传 / 编写正文后才会进图谱」，不再让人猜。抽取粒度仍是内容文档，不是对象本身。
  2. **中心选择是「邻域浏览器」，不是全图开关**：图谱每次只加载一个中心实体的 1–2 跳邻域（既有机制，不改）。界面补三件事：中心选择器支持输入过滤（中心多时能搜）、旁注一句话说明「换中心 = 换一片关系网；双击图中任意实体也能设为中心」、以及当前中心在选项里始终置顶。**不做**推荐中心（没有可靠的度数数据，不编造）；想看全貌继续用 2D 聚焦或降低跳数。
  3. **玻璃卡统一为唯一材质**：星系两张卡补上 `.graph-glass`（兑现 ADR-031 第 3 条），与 `/graph` 共用模糊、金边、内侧高光与静态斜向反光；指针跟随高光只在 `/graph` 已有的实现里生效，不为星系再加一套事件。卡片透明度由一个 30%–100% 的滑杆控制，写入全局 CSS 变量（`--graph-glass-fill` 的 alpha），同时作用于 `/graph` 与星系；偏好存 `localStorage`，不进 URL。键盘可调（range 原生），并提供「恢复默认」。
  4. **新增第 5 套主题「玻璃星海」**（`data-theme="glass"`）：以深空银河的 98 个主题令牌为基准，把表面 / 卡片 / 弹窗改成半透明暖玻璃（模糊 + 金色细边 + 内侧高光），页面底色与文字保持深空银河的暖金深色系。**不替换深空银河**，默认主题仍是 `galaxy`；主题菜单从 2×2 改为可容纳 5 项。`check:theme` 的令牌集合仍要求五块严格相等，`check:contrast` 增加该主题组，对比度门槛不放宽。
  5. **星系改为层级星图**（推翻 ADR-031 第 7 条「半径 = 新旧」与第 10 条「不做连线」）：
     - 结构：**星核（发光球）→ 大类（分类词表）→ 小类（标签词表）→ 对象（作品 / 资产）**。分类是词表里的一级分类；标签按「在该分类下出现次数最多」唯一归属一个大类（次数相同按标签码点序），因此小类不会重复挂到多个大类下；未分类对象挂「未分类」节点，无标签对象直连所属大类。
     - 布局：仍是确定性纯函数（无 IO / 随机只来自 `hash(id)`），三层同心环 + 扇区，分类决定扇区、标签决定子扇区、对象围绕所属小类散开；同一集合必得同一坐标。对象仍保留成熟度尺寸与类型形状。
     - 连线：`LineSegments` 一次 draw call，低透明度；边不参与拾取。对象数 > 600 时进入 LOD：只画「星核 → 大类 → 小类」骨架，对象级边只给选中 / 悬停对象，避免 2000 点糊成一片。
     - 交互：单击对象 = 选中，双击 = 打开详情（不变）；单击大类 / 小类节点 = 把该分类 / 标签加入筛选（复用现有筛选 URL），再点一次取消；星核不响应点击。
     - 标签：大类与小类常驻文字标签（数量有限），对象标签沿用现有不超过 16 个显著点 + 选中项。
     - 丝滑：自转改为按时间累加的角度（当前 0.006 rad/s 约 0.34°/s，低于可感知运动，看起来像卡顿），提高到约 3°/s；拖动仍走 OrbitControls 阻尼；标签 DOM 只在旋转 / 相机变化帧更新，隐藏点跳过写入。
  6. **回退口径不变**：无 WebGL、three 加载失败、reduced-motion、列表视图都是既有退路；2000 点上限不变；连接线只存在于 3D 星系，列表形态不受影响。
- **后果**：
  - ADR-031 第 7 条的「越新越靠核心」不再是位置语义：新旧改由筛选、排序与节点亮度表达，需要在新版用户指南里改写。
  - 星系多出两类节点与一层边，`ObjectSceneProps` 需要带上分类 / 标签的词表与归属；服务端仍只送 `GalaxyObject`，词表从现有 `VocabularySnapshot` 透传，不加接口。
  - 5 套主题意味着 `check:theme` / `check-contrast` / 主题菜单 / 色点都要同步；以后新增主题的成本固定为「一份 98 令牌块 + 两处脚本登记」。
  - 透明度是显示偏好，不写入数据库；换设备不跟随（与现有折叠 / 自转偏好同口径）。

---

## ADR-034：深空银河改为冷调星云，目录与浮卡统一为同一种玻璃

- **状态**：已采纳·已实施（2026-11-14）；第 5 条（/graph 舞台不随主题）与「首页固定深色」已由 ADR-035 取代
- **背景**：使用者在深空银河下提了两点：① 目录（左栏、列表列）与星系浮卡的颜色、效果不像同一种东西，他更喜欢浮卡那种效果和底色；② 深空银河不该是一套橙色配色，真实的深空应该更漂亮。核实：主题令牌的底色本来就是带紫的深空黑（`--surface #0e0c13`），偏橙来自强调色 `#e9c08a`（暖金）——它铺在按钮、选中项、头像、图标上，整站读起来就是橙色；目录是实色 `var(--surface)` + 一条细线，浮卡是 72% 画布玻璃 + 星辉细边 + 160° 斜向反光，两者确实是两套材质。
- **决策**：
  1. **强调色从暖金改为月白星辉**：`--accent #b4bcff`、hover `#d2d8ff`、按钮文字 `#0a0a15`；`--gold-*` / `--brand-*` 一并改成月白（令牌名保留，避免牵动 98 个令牌的集合）。状态色保留语义：成功绿、危险红、警告琥珀仍是状态色，不当装饰色用。
  2. **表面与文字保持冷底、略提紫**：`--surface #0c0c17` / `--surface-2 #131322` / `--surface-3 #1a1a2c`；文字 `#eef0fa` / `#b9bed2` / `#8c92a8`。页面底星云由「暖金 + 灰紫」改为「紫 + 深蓝」两团，星点改月白。
  3. **目录、列表列、面板、概览、弹窗、侧栏与浮卡共用同一种星空玻璃**：`--card-glass` 底 + `--hairline` 细边 + 160° 强调色反光 + 14px 模糊；浮卡额外的指针跟随高光与 3° 倾斜不扩散到常驻面板。`.app-frame` / `.record-detail` 让出实色底，页面星场透过半透明容器可见——这就是浮卡让使用者喜欢的那层效果。
  4. **玻璃星海同步换成冷调玻璃**：它本来就是「深空银河的玻璃版」，底色、文字、强调色与银河一致，只保留半透明表面与更强的星场。两套主题从此是同一配色的实色版与玻璃版，不再是一个暖棕、一个冷黑。
  5. **工作台星系舞台的玻璃细边与两层反光改为引用主题强调色**（`[data-surface-galaxy]` 作用域），`/graph` 舞台的 12 个令牌与节点色不动：那里固定深色、颜色承担语义，不属于主题体系。
  6. 主题菜单的色点与提示随令牌走：银河 hint 改为「默认，冷调星云」，玻璃仍为「深空银河的玻璃版」。
- **后果**：
  - 98 个令牌名不变，`check:theme` 的集合与 `check:contrast` 的门槛不变；改的是值，必须两脚本复跑。
  - 第八轮「玻璃主题的图谱卡用 `--card-glass`」的机制保留，卡片继续跟面板同色；只是这一族颜色从暖棕变成冷玻璃。
  - 首页 / 登录的固定深色体系（`[data-surface="cosmic"]` 与 `GALAXY_PALETTE`）是独立配色，不在本次范围。

---

## ADR-035：舞台跟着主题走（图谱、作品星系、首页星系）

- **状态**：已采纳·已实施（2026-11-14）
- **背景**：第九轮把深空银河改成冷调星云后，使用者指出三处不一致：① 切到深空银河，`/graph` 的图谱星系（3D / 2D 节点、边、选中环）仍是暖金，与页面不是一个体系；② 工作台的「作品星系」同样是一团暖金；③ 首页搜索框后面的旋转星系是暖棕色。核实：图谱舞台的 12 个令牌写在 `[data-surface="graph"]` 的固定深色块里（ADR-022 的有意设计），作品星系的层级色是 `object-scene.tsx` 里的常量，首页场景用常量 `GALAXY_PALETTE` 且 CSS 的 `--cosmic-*` 也是暖色——三处都不读主题。
- **决策**：
  1. **图谱舞台按主题覆盖，暖沙保留原暖金**：新增 `[data-theme="X"] [data-surface="graph"]` 规则，覆盖 12 个舞台令牌中承担配色的 11 个（画布、六类节点、星盘底、正文、两级边、强调色）与 6 个「作品星系」层级色；2D 阅读面另给一份画布与两级边。玻璃令牌从画布派生、状态色保留语义，不重复写。暖沙本身是暖调，直接沿用基础块，不另写一套。
  2. **玻璃星海与深空银河共用一套冷调舞台**，与两套主题共享同一配色的既有关系一致；午夜蓝给蓝调舞台，松林绿给绿调舞台。
  3. **运行时重读，切换主题立即生效**：新增 `useThemeId()`（MutationObserver + `useSyncExternalStore`）订阅 `<html data-theme>`；图谱 3D 在主题变化时重读令牌并同步 `WebGLRenderer.setClearColor`；作品星系把配色放进 React Context，外层按 `key={theme}` 重建画布与缓存缓冲；首页场景按主题重建渲染器。
  4. **首页星系逐主题配色**：`GALAXY_PALETTES` 给五套主题各一组 13 色，`createGalaxyRenderer` / 粒子构建器接受 `palette`；`--cosmic-*` 同步按主题覆盖（月白文字、冷调星云、玻璃浮层），暖沙沿用原暖金。
  5. **静态底图逐主题生成**：`/galaxy/poster?theme=X` 显式指定配色，`phase5-capture.mjs poster` 一次产出 `public/galaxy/{theme}-1920x1080.jpg` 与 `-1170x2532.jpg` 共 10 张；`galaxyPosterFor(theme)` 选图，未知主题回落到深空银河。
  6. **验收口径跟着改**：`check-contrast` 按主题合并舞台覆盖后逐套校验（节点 / 2D 边 / 玻璃组）；`verify-graph-glass` 的「五套标题同色」改为「标题 = 自己的舞台正文色」并新增舞台节点色冷暖断言；`phase5-capture theme` 的「首页不随主题变色」反转为「首页跟着主题走 + 静态图按主题选图」。
- **后果**：
  - 舞台不再是全局固定深色；ADR-022 第 2 条、ADR-031 的常量配色、ADR-034 第 5 条与「首页固定深色」的结论随之失效，改由本 ADR 承担。
  - `check:theme` 的 98 令牌集合与字面量基线不变——主题作用域规则因选择器含 `[data-surface="graph"|"cosmic"]` 被 E7 豁免；`check:contrast` 从「舞台只算一次」变为「五套主题各算一次」，当前 5 × 41 组全部通过。
  - 午夜蓝的冷蓝强调色作 22% 发丝边只有 1.46:1（看不见），该主题单独改用 26% 的正文色作玻璃描边。
  - 切主题会重建 3D 场景（首帧多一次建缓冲）；2D 与列表不受影响。

---

## ADR-036：导入作业「指定大类」与多推进者「推进租约」

- **状态**：已采纳·已实施（2026-11-14）
- **背景**：把「得到大脑」里 587 篇已转文字的短视频笔记一次导入外库，要求「大类固定为姜胡说知识库、小类由 AI 判断」。ADR-032 的流水线只有一条：模型从现有分类里挑一个，挑不中才在置信度 ≥0.8 时新建——既不能强制某一个大类，也不允许「大类由作业决定、AI 只出标签」。另一方面，587 条按 5 秒一次的单线程推进要跑几个小时；多开推进者又没有互斥，同一条会被跑两遍（重复的分类调用、重复的标签写入）。
- **决策**：
  1. **作业可指定大类**：`import_jobs.category_code` 指向 `categories.code`，`createImportJob` 接受 `category`（名称或 code），复用现有分类就直接用，没有就按词表规则新建；分类已停用时拒绝建作业（`ValidationError`，`field=category`）。
  2. **指定大类时 AI 只判小类**：分类提示词里的「现有分类」清单收敛为这一个；计划阶段强制 `newCategoryLabel = null`，命中结果恒为作业的分类。`import_items.ai_category` 记作业大类名，`ai_tags_json` 记模型给的标签。
  3. **指定大类时标签按主题起名**：换掉系统提示词里「优先复用现有标签」那一条，改成「这份资料的小类，2–3 个能概括本篇主题的短词（2–8 字），只有主题确实相同时才复用」——否则 587 篇会被硬套进已有的几个宽泛标签。每作业新建标签上限由 5 放宽到 `IMPORT_TOPIC_MAX_NEW_TAGS = 10`（`VocabularyBudget.maxNewTags` 覆盖默认值），每作业最多 2 个的分类上限不变（此时不新建分类）。
  4. **推进租约（CAS 认领）**：`import_items` 新增 `claimed_at` / `claimed_by`。`advanceImportOnce` 先按「阶段可推进、未失败、未在租约内」挑一条，再用 `UPDATE … WHERE id = ? AND (claimed_at IS NULL OR claimed_at <= now)` 做一次性认领；`changes = 0` 说明被别人抢走，直接返回「未推进」。租约默认 10 分钟（`claimMs` 可调），阶段跑完在 `finally` 里释放；推进者若崩溃，租约到期自动回到可推进队列。`workerId` 缺省为 `import-<pid>`。
  5. **接口与界面**：「新增导入作业」可传可选 `category`，导入页给一个「指定大类」选择器（留空＝交给 AI）；作业详情显示该大类。
- **后果**：
  - 多进程 / 多实例可以并行推进同一批作业，互不重复；单进程行为与 ADR-032 完全一致（旧条目两列为 NULL）。
  - 租约只保证不重复跑阶段，不保证顺序；同一条的上一阶段结果没写回时，下一位推进者看到的仍是旧阶段，会重新认领——阶段函数本身幂等（按内容哈希、按对象 revision）。
  - 指定大类的作业不再产出新分类，分类词表只增标签。
  - 「等待主内容解析」也计一次推进，轮询方需自行退避，避免把 CPU 打满。

---

## ADR-037：图谱与作品星系支持平移，作品星系改为三维体积分布

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：`/graph` 的 3D 舞台与工作台「作品星系」都只有旋转、没有平移：3D 舞台的左键被 OrbitControls 用作旋转，想看清画面边上一团节点只能转向或缩放；星系同样的取景由布局包围盒一次性算出，靠近后视点无法挪动。2D 图谱本来就支持左键平移，缺的只是 3D 这一侧。另一面，ADR-033 把星系改成「星核 → 大类 → 小类 → 作品」的层级星图后，对象仍沿薄盘铺开、高度只做小抖动（`layoutObjectGalaxy`），读起来还是一张盘，与「星系是一个体积」的观感不符。
- **决策**：
  1. **两处同时支持平移**：`/graph` 的 3D 舞台与工作台作品星系都可按住鼠标右键拖拽平移，或按住空格 + 左键拖拽平移。左键默认仍是旋转，不改既有手感；2D 图谱原本就能左键平移，本轮不动。
  2. **空格是修饰键，不是快捷键**：空格按住期间页面不滚动，也不触发节点选中、悬停切换与双击打开；输入控件（`input` / `textarea` / `select` / `contenteditable`）获得焦点时不劫持空格，照常输入空格字符；窗口失焦清空按键状态，避免切回来时长按判定残留。
  3. **平移是相机状态，重新取景要一起复位**：换主题、换布局、聚焦、改深度等导致相机重新取景的路径，`OrbitControls.target` 与相机位置一起复位到原点——只复位相机不复位 target 会让视角漂移，越切越偏。
  4. **作品星系改为三维体积分布**：`layoutObjectGalaxy` 由「薄盘 + 高度抖动」改为三维体积分布。星核 → 大类 → 小类 → 作品的层级、连线、标签与点选语义全部不变；仍是确定性纯函数（唯一随机源 `hash01`），O(n)，2000 条上限，>600 条走 LOD。
- **后果**：
  - 平移只改相机，不改变任何节点坐标或命中判定：拾取、标签、双击打开、筛选高亮的既有口径一律不变。
  - 立体化只改 y / z 的分布，`layoutObjectGalaxy` 的 golden 测试与「三轴展开」性质断言需同步更新；确定性要求不变（同一集合仍得同一坐标）。
  - 相机取景按三维包围盒求值后，同一批数据的初始视距与薄盘时不同，`verify-galaxy` 一类截图基线需要重拍。

---

## ADR-038：主题从五套扩展为八套

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：现有五套主题（深空银河、玻璃星海、松林绿、暖沙、午夜蓝）覆盖了冷调、浅色纸感与深蓝，但缺少冷青科技感、暖金深色与低饱和紫三种取向。使用者的要求是新增**青磁脉冲**（冷青科技）、**琥珀深渊**（暖金）、**雾紫极简**（低饱和紫），五套变八套；**布局与信息层级完全不动，只改配色与氛围**。
- **决策**：
  1. **每套只定义 7 个基色**（底 / 卡片 / 主强调 / 次强调 / 正文 / 次文 / 边线），其余主题令牌从基色推导；主题令牌的块集合与现有五套**严格相等**，`check:theme` 的集合断言不放宽。
     - 青磁脉冲：`#05080F` / `#0A101C` / `#22D3EE` / `#06B6D4` / `#E0F2FE` / `#94A3B8` / `#1E293B`
     - 琥珀深渊：`#0C0A09` / `#1C1917` / `#F59E0B` / `#D97706` / `#FEF3C7` / `#A8A29E` / `#292524`
     - 雾紫极简：`#0F0B14` / `#1A1523` / `#A78BFA` / `#8B5CF6` / `#EDE9FE` / `#A1A1AA` / `#2E2A3A`
  2. **一次覆盖全部着色面**：主题注册表（`THEMES` 由 5 项扩为 8 项）、主题菜单（3 列 × 3 行）、图谱舞台（12 个舞台 token + 6 个星系节点色，含 2D 阅读面的画布与两级边，口径同 ADR-035）、首页 cosmic 配色（`--cosmic-*`）、`GALAXY_PALETTES`（每套一组 13 色）。少改任何一处，切主题后都会留下一块旧配色。
  3. **默认主题仍是深空银河**，新三套不改变首屏观感与既有用户的 `localStorage["pakp.theme"]`。
  4. **每套生成桌面 / 移动两张首页静态底图**，沿用 ADR-035 的 `/galaxy/poster?theme=X` 与 `phase5-capture`，命名 `public/galaxy/{theme}-1920x1080.jpg` 与 `-1170x2532.jpg`，未知主题回落深空银河。
  5. **验收按八套各跑一遍**：`check:theme` 校验令牌完整性与块集合，`check:contrast` 对八套逐一校验全部配对（含舞台合并后的分组），门槛不放宽。
- **后果**：
  - 主题颜色的真相源仍是两处——`globals.css` 的令牌块与 `galaxy-config.ts` 的舞台 / 星河配色。新增主题必须同时进这两处，否则首页星河的 3D 与 CSS 渐变会不一致。
  - 由基色推导出的派生色可能过不了对比度检查。处理方式是**就近调整那个派生色**，不是放宽阈值。
  - 新增主题的固定成本：一份令牌块 + 两处脚本登记 + 图谱舞台与首页两套覆盖 + 两张静态底图；ADR-033 的 98 令牌块与两处脚本登记仍是下限。
  - 主题菜单变成 8 项后，窄屏下需要按 3 列 × 3 行排布，菜单高度增加一屏内可容纳的范围，滚动行为要复验。

---

## ADR-039：资产使用度每日自动复核与手动入口

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：ADR-030 把降级规则说全了——四级（S / A / B / C）、最低 C、90 天未用或 60 天未用且近 30 天零调用触发、同资产 24 小时最多一次、锁定资产跳过、只替换复用维度；但落地只有 `POST /api/admin/usage-review` 一个手动接口，没有定时任务，界面也没有按钮。规则本身齐全，实际却不会发生：没人点，降级就一天也不会跑。ADR-030 的索引行因此写着「无后台定时任务」。
- **决策**：
  1. **进程内调度器随 Next 启动挂载**：Node 运行时，`unref()` 定时器，每 10 分钟检查一次「今天是否已跑、且已过触发时刻」，默认本地 03:10 之后运行。`USAGE_REVIEW_ENABLED=false` 关闭；`USAGE_REVIEW_HOUR` 调整触发小时。不引入外部 cron 或独立进程，与 `sync-worker-runtime` / 导入 worker 的既有形态一致。
  2. **用 `settings` 表原子去重**：落 `usage_review:last_run`（本地日期）。多进程、重启都不会重复跑；错过的日子（例如停机）在下一个检查点补跑一次，不会连续补跑多天。
  3. **复核逻辑不改**：调度器只负责「该跑了」，实际判定仍走 `runUsageReview`，系统身份 `sub=system:usage-review`；执行异常只记日志，不阻塞进程、不影响下一次检查。
  4. **`/admin/system` 增加「资产复核」面板**：显示上次运行时间与结果，并提供「立即复核」按钮（`settings:write` 可见）。跑完展示扫描 / 调整（升级、降级分列）/ 锁定跳过 / 失败条数，并列出前若干条变化与原因，避免只给一个总数。
- **后果**：
  - **ADR-030 的「无后台定时任务」结论由本条取代**；降级规则本身（四级、阈值、24 小时节流、锁定跳过）不变。本 ADR 取代 ADR-030 中「不设后台定时任务」的结论，ADR-030 的索引行已同步标注这一取代关系。
  - 24 小时节流仍是最终安全阀：定时任务与手动按钮在同一天重复触发，最多只会在节流允许的范围内产生调整，不会连续降级。
  - 本地时间触发意味着同一部署换时区后运行时刻会变；跨时区部署需显式设置 `USAGE_REVIEW_HOUR`。

---

## ADR-040：导入「未提炼」可见状态、分批提炼与可配预算

- **状态**：已实施（2026-11-15）
- **背景**：ADR-032 的自动提炼只在流水线走到「待提炼」（`stage=ready`）那一刻判断一次，此后没有任何自动路径；判断不通过时条目被**直接写成 `done`**，只在 `error` 里留一句话。结果是库里的真实状态与界面上显示的状态相反——实测当前库：`import_items` 共 588 条，其中 **587 条 `stage=done`**、`error` 全部是「已按设置停在待提炼（未开启自动提炼）」，另有 1 条上传失败；`import_jobs` 共 8 个，**全部 `status=done`**、`auto_extract=0`、`model_calls` 等于各自成功分类的条目数（3 / 100 / 100 / 99 / 100 / 100 / 84 / 1），**没有任何一次提炼调用**。也就是说「587 篇卡在待提炼」在数据上表现为「587 篇已完成」。三处成因：
  1. **上限是常量且计入分类**：`src/domain/import.ts:48` `IMPORT_MAX_MODEL_CALLS = 200`，`src/server/services/import-service.ts:205` 把它写进作业视图；分类在 `:1313` 就 `+1`、提炼在 `:1491` 再 `+1+N`，200 是「整条流水线」的总量。一份文件约 4 次调用，200 次只够约 50 份；587 份分类本身就要 587 次，走到提炼时必然越线。
  2. **停止即伪装完成**：`import-service.ts:1441-1456` 的 `beginExtract` 在「未开自动提炼 / 超预算 / 未绑模型」三种情况下都调 `finish()` → `setItem(stage: "done", error: note)`，`countItems`（`:835`）只把 `done` 记进 `done`，`refreshJob`（`:874`）据此把作业判成 `done`。停止原因只留在两条自由文本里，任何「状态 = done」的读点（`:391` 取消、`:576` 上传闸门、`:759` 重试）都会把它当成真的处理完了。
  3. **没有续跑入口**：ADR-032 第 7 条明确「没有整单继续提炼的接口」，单条重试对 `done` 明确拒绝（`:759`），批量操作栏只有归档 / 导出 / 批量重评 / 删除。587 篇只能逐份打开草稿手动提炼。
  worker 侧无问题：`import-worker-runtime.ts` 每 5 秒认领一条、按 `stage` 推进、带 10 分钟推进租约（ADR-036），进程重启自动续跑。缺的是「谁在什么时候把它放回队列」。
- **决策**：
  1. **条目新增终态 `pending_extract`（界面「未提炼」），`done` 只表示「该处理的都处理了、该提炼的已经提炼过」**。`importItemStages` 增加该值，`activeImportItemStages` 不加（它在 worker 眼里是终点），`terminalImportItemStages` 加。语义上它与 `failed` / `skipped` 并列但可恢复：它唯一的前进路径是被「提炼这批」或单条界面动作重新入队回 `ready`。
  2. **作业新增状态 `partial`（「部分完成」）**，由条目派生：`无进行中条目 && pending_extract > 0` → `partial`；`pending_extract = 0` → `done`。作业计数缓存增加 `pending_extract` 列（与 `total/done/failed/skipped` 同一口径，全部由 `refreshJob` 重算，不自增）。`partial` 视为**收尾态**：不可再上传（`:576` 拦）、不可取消（`:391` 拦），只能「提炼这批」。
  3. **三种条目级停法（未开自动提炼 / 超预算 / 未绑模型）统一落 `pending_extract`，不再写 `done`**；第四种「作业已收尾」不是条目判定，而是「提炼这批」的前置条件（见第 6 条与文案表）。归位时**同一次推进内把本作业其余可归位的 `ready` 条目一并归位**（一条 `UPDATE`，条件含 `claimed_at IS NULL OR claimed_at <= now`，跳过被别的推进者租约中的条目）。理由：停法都是作业级而非条目级，照「每轮只推进一条」逐条空转 587 次、每次 5 秒要 49 分钟，且期间每 5 秒写一次库。这条是 ADR-032「每轮只推进 1 条」的**窄例外**：只写状态、不调模型、不跨作业。
  4. **预算从常量改成设置项，并且只约束提炼**：新增两个键 `import:extract:batch_limit`（每批上限，默认 400）与 `import:extract:daily_limit`（每日上限，默认 1200），0 表示不限。**分类不计入预算**（每文件恰好 1 次、且不做就没法落到 `ready`，卡住分类会让状态机停在 `classifying`）；分类仍然计入作业累计的 `model_calls`，那只是观察值。新的提炼专用计数 `import_jobs.extract_calls` 与批次基线 `extract_budget_base`：本批已用 = `extract_calls − extract_budget_base`，判定在 `beginExtract` 里做（`>=` 上限即停），单条最多超出一个条目的开销（1 次提炼 + 至多 5 条候选各 1 次评分 = 6 次，`asset-ai.ts:370` `MAX_EXTRACTED_ASSETS = 5`）。
  5. **每日上限用 `settings` 表的当日计数行**：`import:extract:daily_used:<YYYY-MM-DD>`（本地日期）。`bumpModelCalls` 同一处原子 `+n`；跨作业、跨进程只认这一行。新的一天首次写入时顺手删掉 7 天前的同类行。它是计数器不是密钥，**故意明文存 `value_encrypted` 列**（同 `usage-review-state.ts` 的理由：`SETTINGS_ENC_KEY` 轮换不能让「今天用掉多少」丢失）。计数器缺失或不可解析时按 0 计并记一条 warn——上限是节流器不是权限边界，宁可多花一次调用，也不让流水线因一行脏数据停摆。
  6. **新增「提炼这批」：只入队，不跑长任务**。`POST /api/import/jobs/{id}/extract` 在一个事务里把 `pending_extract`（以及遗留的 `ready`）改回 `ready`，把作业 CAS 成 `running`、重置批次基线；真正的执行仍由同一个 worker、同一套租约推进。状态机因此只有一条路径：`pending_extract → ready → extracting → done | failed`。
  7. **连续失败闸门按批次窗口计算**：`refreshJob` 的「尾部连续 5 条失败即整单 failed」改为只数 `updated_at >= (extract_started_at ?? created_at)` 的失败条目。否则：一个作业尾部已有 5 条历史失败时，新批次一触发就立刻被判死（`failed` 不在 `runnableImportJobStatuses`，worker 不会认领），「提炼这批」形同虚设。同时**作业被判 failed 时把未被租约的 `ready` 条目一并归位**到 `pending_extract`，避免留下「active 但永不推进」的条目让作业永远无法收尾。
  8. **单条重试对 `pending_extract` 明确拒绝**：接口返回 409「该条停在未提炼，请用「提炼这批」或打开草稿单独提炼」。逐份提炼仍走 ADR-032 第 7 条给草稿本身留的入口，不新开第二条口径；若某条已被单独提炼过，下一批走到它会命中 `EXTRACT_DUPLICATE` 直接记 `done`，不会产生第二份资产。
  9. **本条取代 ADR-032 第 7 条的「没有整单继续提炼的接口」与第 8 条的阶段清单**（阶段多一个终态），`autoExtract` 默认开、`ready` 仍是唯一自动提炼入口、租约与 5 秒节拍（ADR-036）全都不变。ADR-032 的「单作业上限 200」由第 4 条的每批 / 每日两个设置项取代。

- **备选方案与取舍**（三个关键分歧）：

  | 分歧 | 方案 | 结论 |
  |---|---|---|
  | 条目怎么表达「停在未提炼」 | **A. 新增终态 `pending_extract`**（选） | 与 ADR-032 确立的「`stage` 是唯一进度真相」一致；`done` 与未提炼不再共用同一个值，所有「状态 = done」的读点一次性变正确。代价：SQLite 改 CHECK 必须重建 `import_items`（约 600 行，秒级）。 |
  | | B. 另加 `extract_state` 列，`stage` 保持 `done` | 不重建表、只 `ADD COLUMN`；但同一条目出现两个进度真相，`stage=done + extract_state=pending` 这种组合会被任何只读 `stage` 的代码（含已有的重试、上传、计数）判成已完成——正是这次要修的病根。 |
  | | C. 条目不动，只让作业显示「部分完成」 | 零迁移；但 587 条仍写 `done`，逐条列表、筛选、单条操作全部说谎，且「筛出未提炼」无法实现。 |
  | 每批预算怎么算 | **A. 提炼专用计数 + 批次基线**（选） | 一列 `extract_calls` 一列 `extract_budget_base`，分类不再蚕食提炼额度，批次之间互不影响，`model_calls` 保持总量真相。 |
  | | B. 在 `model_calls` 上记基线偏移 | 少一列，但基线里混着分类调用（作业运行期分类与提炼交织），「每批 400」的含义会随分类量变化，等于把这次的 bug 换个地方。 |
  | | C. 新建 `import_extract_batches` 表 | 可保存每批历史；但为了「本批已用」一个数字引入第三张表与级联关系，本期收益为负。 |
  | 每日上限怎么记 | **A. `settings` 当日计数行**（选） | 一条 UPSERT 原子递增，跨作业跨进程一致，无需新表、无需迁移。 |
  | | B. 给每次调用建明细表再求和 | 可审计到每次调用；但每次模型调用多一次写，且真正的成本审计应在模型供应商侧，本期不需要。 |

- **数据模型**：迁移 `drizzle/0015_import_extract_backlog.sql`（编号接 `0014_import_claim`，按 0012 的「建新表 → 拷贝 → 删旧表 → 改名 → 重建索引」写法，单事务）。0006 之后没有 drizzle snapshot，迁移文件与 `meta/_journal.json` 都是手写的，本迁移同样追加 `idx: 15` 一条即可：

  ```sql
  -- 1) 重建 import_jobs：status 增 partial；新增 pending_extract / extract_calls /
  --    extract_budget_base / extract_started_at；counts CHECK 同步扩项。
  CREATE TABLE `__new_import_jobs` ( … 与 0012 定义逐字一致 …,
    `status` text DEFAULT 'queued' NOT NULL,
    `auto_extract` integer DEFAULT true NOT NULL,
    `pending_extract` integer DEFAULT 0 NOT NULL,
    `model_calls` integer DEFAULT 0 NOT NULL,
    `extract_calls` integer DEFAULT 0 NOT NULL,
    `extract_budget_base` integer DEFAULT 0 NOT NULL,
    `extract_started_at` text,
    CONSTRAINT "import_jobs_status_check" CHECK(status in
      ('queued','running','paused','done','partial','failed','cancelled')),
    CONSTRAINT "import_jobs_counts_check" CHECK(total >= 0 AND done >= 0 AND failed >= 0
      AND skipped >= 0 AND pending_extract >= 0 AND model_calls >= 0
      AND extract_calls >= 0 AND extract_budget_base >= 0));
  INSERT INTO `__new_import_jobs` (…) SELECT …, 0, `model_calls`, 0, 0, NULL, … FROM `import_jobs`;
  DROP TABLE `import_jobs`;
  ALTER TABLE `__new_import_jobs` RENAME TO `import_jobs`;
  CREATE INDEX `import_jobs_owner_idx` …; CREATE INDEX `import_jobs_status_idx` …;

  -- 2) 重建 import_items：stage CHECK 增 'pending_extract'（resume_stage CHECK 不加，
  --    它只表示「失败前可续跑的阶段」）。外键 object_id → objects、job_id → import_jobs 与
  --    四个索引逐字保留（0012 的建表语句为准），重建期 FK 开关由 openDatabase() 在迁移外层处理。

  -- 3) 回填旧数据（三条固定停止原因 → pending_extract）
  UPDATE `import_items` SET `stage` = 'pending_extract'
   WHERE `stage` = 'done' AND `assets_created` = 0
     AND (`error` = '已按设置停在待提炼（未开启自动提炼）'
       OR `error` = '待人工确认：尚未绑定大模型，未自动提炼'
       OR `error` LIKE '达到模型调用上限 %，已停止自动提炼；草稿保留在待提炼');

  -- 4) 作业侧重算与状态收敛
  UPDATE `import_jobs` SET `pending_extract` = (SELECT count(*) FROM `import_items` i
    WHERE i.`job_id` = `import_jobs`.`id` AND i.`stage` = 'pending_extract');
  UPDATE `import_jobs` SET `status` = 'partial' WHERE `status` = 'done' AND `pending_extract` > 0;
  ```

  - **回填口径与实测基线**：当前库应得到 **587 条 `pending_extract`**（8 个作业分列为 3 / 100 / 100 / 99 / 100 / 100 / 84 / 1）、**8 个作业 `status='partial'`**、1 条 `failed`（上传失败）保持原样。`extract_calls` 与 `extract_budget_base` 一律回填 0：历史行没有提炼阶段的单独计数，而基线在每次「提炼这批」时取当时值，误差自洽；`model_calls` 仍是作业累计总量。`extract_started_at` 留 NULL（首次触发时写入）。
  - **只改这三条固定文案，不做模糊匹配**：`extract()` 成功写 `error: null`、命中重复写「该草稿已提炼过，跳过」，都不会被回填；拿不准的行宁可留在 `done`，也不要把真提炼过的条目送回队列。
  - 迁移由现有 `openDatabase()` 流程执行（迁移前 `VACUUM INTO` 备份、迁移期 `foreign_keys = OFF`、迁移后 `foreign_key_check` 非空即拒绝启动），不新增迁移器分支。
  - **追加迁移 `0016_import_job_counts_recount.sql`**：0015 只重算了作业上的 `pending_extract`，`done` / `failed` / `skipped` / `total` 仍是迁移前缓存的旧值——同一个条目既算「完成」又算「未提炼」，界面出现「已收尾 2 / 1 份」这种读数。0016 按 `import_items.stage` 把这四个计数连同 `pending_extract` 一起重算，只改计数、不动 `stage` / `status` / `error`。**不能直接改 0015，而是追加一条**：当前 drizzle 的 SQLite 迁移器只按 `meta/_journal.json` 的 `when` 判断——执行 `when` 大于库里最后一条 `created_at` 的迁移（`sqlite-core/dialect.ts` 的 `migrate()`）；已执行过的文件内容改了也不会重跑，已有库会永远停在旧 SQL，而新装库拿到新内容，两边从此分叉（`__drizzle_migrations.hash` 虽然记了内容哈希，跳过判定不看它）。新装库会紧接着执行 0016，结果与升级库一致；journal 到 `idx: 16`，共 17 条迁移。

- **接口契约**：

  | 方法 | 路径 | 权限 | 说明 |
  |---|---|---|---|
  | POST | `/api/import/jobs/{id}/extract` | `object:write` + owner（跨账号 404） | 「提炼这批」。无请求体；200 `{ job: ImportJobView, queued: number }` |
  | GET | `/api/settings/import` | `settings:read` | `{ batchLimit, dailyLimit, dailyUsed, dailyDate, source: "saved" \| "default" }` |
  | PUT | `/api/settings/import` | `settings:write` | 体 `{ batchLimit?, dailyLimit? }`；整型，合法值 `0`（不限）或 `20–20000`，越界 400 `field` 指名 |

  `POST .../extract` 的判定顺序（一个事务，先读后 CAS）：
  1. 读作业；不存在或非本人 → 404。
  2. `cancelled` → 409「作业已取消，不能提炼」；`queued` / `running` → 409「作业正在推进，不能重复提炼」；`done` → 200 `{ queued: 0 }`（无未提炼条目，不改状态）。
  3. CAS：`UPDATE import_jobs SET status='running', extract_budget_base=extract_calls, extract_started_at=:now, error=NULL, updated_at=:now WHERE id=:id AND owner_sub=:sub AND status IN ('partial','failed')`。`changes = 0` → 409（被并发请求抢先，或状态刚变）。
  4. `UPDATE import_items SET stage='ready', attempts=0, resume_stage=NULL, error=NULL, retry_at=NULL, updated_at=:now WHERE job_id=:id AND stage IN ('pending_extract','ready') AND (claimed_at IS NULL OR claimed_at <= :now)` → `queued`。
  5. 清 `summary_json.stopReason`（显式置 `null`，不是「没传就不改」）、`refreshJob`、返回最新视图。
  - **幂等**：效果幂等——重复点击不会二次入队、不会二次重置预算基线（CAS 条件含状态，第二次已落在 `running`）。响应不是幂等的（第二次 409），客户端在请求飞行期间禁用按钮，服务端 CAS 兜底。
  - **并发**：只有一次 CAS 成功；worker 只认领 `queued` / `running` 作业的 active 阶段，`partial` 期间不会被抢跑。极端竞态下（worker 在作业转 `partial` 前已选中一条）最多多跑一个阶段，阶段函数幂等（ADR-036 已有结论）。
  - **已完成条目**：`done` / `failed` / `skipped` 一律不动；单条失败的重试仍走 `/api/import/items/{id}/retry`（`pending_extract` 除外，见决策 8）。
  - 视图增补：`ImportJobView` 加 `pendingExtract`（条目派生计数）与 `extractCallsUsed`（= `extract_calls − extract_budget_base`）；`modelCalls` 语义不变（作业累计全部调用）；`modelCallLimit` 字段名保留，**语义改为「本批提炼上限」**（取设置项 `batch_limit`），界面标签从「单次调用上限」改为「本批提炼上限」。URL 上一层的 `06_API.md` 接口表与阶段说明在实施时同步。

- **设置项**：
  - `import:extract:batch_limit`：一次「提炼这批」（含作业运行期那一次自动提炼，即第 0 批）最多消耗的提炼调用数。默认 **400**（≈ 100 份 × 4 次，一个满额作业一批跑得完）。
  - `import:extract:daily_limit`：全部导入作业当天累计的提炼调用数。默认 **1200**（≈ 300 篇 / 天；587 篇分两天清完）。
  - `import:extract:daily_used:<YYYY-MM-DD>`：只写不改读的运行计数（本地日期；与 `usage_review:last_run` 一样用本地时间，不用 `toISOString()`）。
  - **读取失败回退**：行缺失、非整数、负数、超出合法区间 → 用默认值并 `console.warn("[import-budget] 设置项不可用，使用默认值", key, raw)`；`GET` 用 `source` 标注是保存值还是默认值。写入用同一套校验，非法值 400 拒收，不静默纠正。
  - 新服务 `src/server/services/import-budget-service.ts`（读 / 写 / 当日计数 / 递增），与 `usage-review-state.ts` 同形态；写入在新审核动作 `settings.import.update` 下落审计（`audit-service.ts` 的动作清单加一项）。
  - **界面挂在 `/import`**：页面工具栏「提炼预算」小卡（`settings:write` 才显示编辑入口，其他人只读或隐藏），新建作业的调用预估（`import-api.ts:125` 那个常量 200）改用服务端下发的 `batchLimit`；当「预估 ≥ 本批上限」时在预估旁直接提示「超出部分会停在未提炼」。不放到 `/admin/system`：调预算的人就是正在导入的人。

- **界面与文案**（四种停法必须能在不看日志的情况下辨认）：
  1. 未勾自动提炼 → 条目 `pending_extract`，作业 `partial`，`stopReason`：`未开启自动提炼：本作业 N 篇草稿已停在未提炼。`
  2. 超预算 → `达到本批提炼上限 L 次调用（已用 U）：本作业还有 R 篇未提炼，可在「提炼预算」调高后重试。`；每日同理：`今日提炼额度已用完（U / D 次）：本作业还有 R 篇未提炼，明天或调高「每日上限」后继续。`
  3. 未绑定大模型 → `尚未绑定大模型：N 篇草稿已停在未提炼；绑定后可点「提炼这批」。`（附 `/admin/llm` 链接）
  4. 作业已收尾 → 按钮态与接口 409：`作业正在推进，不能重复提炼` / `作业已取消，不能提炼` / `作业没有待提炼的草稿`。
  - 标签：`partial` = 「部分完成」，`pending_extract` = 「未提炼」（`ready` 的中文仍是「待提炼」，两者不再混用同一种说法）。
  - 作业列表每行显示「未提炼 N」；作业详情头部增「未提炼 N」指标；逐条列表加「只看未提炼」开关（默认关，本地状态，不进 URL——导入页本来就没有 URL 筛选）。
  - 进度条口径：分母仍是 `total`，`pending_extract` 计入「已收尾」但用另一段颜色，caption 改成 `完成 D · 未提炼 N · 失败 F · 跳过 S`；否则会出现「100% 进度 + 587 篇未提炼」这种自相矛盾的画面。
  - 「提炼这批」按钮：`pendingExtract > 0 && status ∈ {partial, failed}` 时出现，点击前确认一次并显示 `将重新入队 N 篇；本批上限 L 次调用，按每篇 ≈4 次估算约需 4N 次，超出上限的部分会再次停在未提炼`。请求飞行期间禁用（幂等的客户端一半）。
  - 作业详情不再用「已结束，进度不再变化」概括 `partial`，改成「已收尾：N 篇未提炼，可点「提炼这批」继续」。

- **对现有 `done` 判断的全部读点**：

  | 位置 | 现状 | 改为 |
  |---|---|---|
  | `import-service.ts:1451-1456` `finish()` | 三种停法写 `stage="done"` | 写 `stage="pending_extract"`，并归位本作业其余 `ready` |
  | `import-service.ts:1491-1506` 提炼成功 / 重复 | 写 `done`（真完成） | 不变 |
  | `import-service.ts:835-840` `countItems` | 只数 done/failed/skipped/active | 加 `pendingExtract` 计数；trailingFailed 加时间窗口 |
  | `import-service.ts:869-881` `refreshJob` | 无 active → `done` | 无 active 且 `pendingExtract > 0` → `partial`；判 failed 时归位 `ready` |
  | `import-service.ts:576` 上传闸门 | 拒 `cancelled/failed/done` | 加 `partial` |
  | `import-service.ts:391` 取消闸门 | 拒 `done/failed` | 加 `partial`（收尾后没有可取消的推进） |
  | `import-service.ts:759-770` 单条重试 | 拒 `done/skipped/active` | 加 `pending_extract`，文案指向「提炼这批」 |
  | `import-service.ts:204-205` 视图 | `modelCallLimit = 常量` | 取设置项；加 `pendingExtract` / `extractCallsUsed` |
  | `domain/import.ts:11-45` | 枚举与标签 | 加 `pending_extract` / `partial`；`terminalImportItemStages` 加 `pending_extract` |
  | `components/import/import-api.ts:17-57,125` | 客户端重复枚举 / 标签 / 常量 200 | 逐项同步；常量改为服务端下发 |
  | `components/import/import-job-view.tsx:311,489-491` | `showSummary` 只认 done/failed/cancelled；上限文案「单次上限」 | 加 `partial`；改「本批提炼上限」 |
  | `tests/server/import-service.test.ts:308,551-567` | 断言 `modelCallLimit=200`、超限后 `stage=done` | 改为设置默认值与 `stage=pending_extract` |
  | `docs/06_API.md:278-283,2688-2692` | 接口表与阶段顺序 | 实施时同步（本次只改本文件） |

- **验收口径**（生产包 + 真实库，每一步都要给出数字）：
  1. **迁移**：新增 `scripts/rehearse-import-extract-migration.mjs`（照 `rehearse-*-migration.mjs` 形态），在 `data/app.db` 的**副本**上从 0000 跑到 0016。断言：`select count(*) from import_items where stage='pending_extract'` = **587**；`select count(*) from import_jobs where status='partial'` = **8**；`select sum(pending_extract) from import_jobs` = **587**；`pragma foreign_key_check` 返回空；备份文件存在；重复打开不二次执行。0016 追加后补三条不变量断言：`done + failed + skipped + pending_extract = total` 对每个作业成立、作业 `done` 合计等于 `stage='done'` 条目数、迁移条数等于 journal 条数。`tests/server/import-migration.test.ts` 追加同口径用例：从 0014 版库升级，0015 + 0016 跑完后作业 `done` 由旧缓存的 5 重算为 2、`pending_extract` 3、`failed` 1，四个计数之和等于 `total` 6。
  2. **可见状态**：`npm run build && npm start` 后打开 `/import`：8 个作业徽标为「部分完成」、未提炼合计 **587**；逐条「只看未提炼」计数 **587**；作业详情进度条不再出现「100% 且未提炼 587」。
  3. **批量触发**：对一个作业（如 100 条那个）点「提炼这批」→ 接口 200 且 `queued` 等于该作业未提炼数；3 秒内状态转「进行中」；5 分钟内 `select count(*) from import_items where stage='extracting'` 出现非零，随后 `done` 单调增加；worker 日志出现 `[import] batch start job=… queued=N base=…`。
  4. **每批上限**：把 `import:extract:batch_limit` 设为 40 再触发 → 停在 `partial` 时 `extract_calls − extract_budget_base` 落在 **(40, 46]**（允许最后一条越界），`stopReason` 含「本批提炼上限 40」与剩余篇数，`pending_extract` 减少约 6–10 篇；重启进程后该作业不会自己继续（`partial` 不在可认领状态）。
  5. **每日上限**：把 `import:extract:daily_limit` 设为当前 `daily_used` 值 → 下一次推进立即停，文案含「今日提炼额度」；把该键改回 1200 后重新触发可继续。把计数行写成垃圾值 → 按 0 计并打 warn，不抛错。
  6. **未绑定模型**：清空大模型配置并重启，触发一次 → 条目落 `pending_extract`、`stopReason` = 「尚未绑定大模型…」，全程没有 `extracting`。
  7. **未勾自动提炼**：新建 `autoExtract=false` 的作业导入 1 份 `.md` → 终态 `pending_extract`（不是 `done`）、作业 `partial`、`summary.stopReason` 为第 1 条文案。
  8. **幂等与并发**：同一作业连发两次 `POST .../extract` → 一次 200、一次 409；`extract_started_at` 只前进一次，`extract_budget_base` 只被重置一次（前后查询核对）。
  9. **统计不变量**：任意时刻 `sum(import_jobs.pending_extract) = count(import_items.stage='pending_extract')`；`model_calls` 仍等于「分类 + 提炼 + 评分」的累计（用一份纯文本样本核对 = 4）；当天单进程下 `daily_used` 等于各作业 `extract_calls` 的当日增量之和。
  10. **可观测**：每次停机打一行 `[import] batch stop job=<id> reason=<per_batch|daily|no_model|auto_off> used=<u>/<l> pending=<n>`，验收时用日志与 `stopReason` 互相印证。

- **后果**：
  - `stage` 仍是唯二状态源之一（另一个是作业 `status`），新增一个终态意味着以后任何「阶段枚举」的副本（服务端、客户端、测试、脚本、API 文档）都必须同步；漏一处就会出现「界面说未提炼、代码当已完成」的新版本 bug。
  - `partial` 让「作业是否收尾」不再是 `done || failed || cancelled` 的三选一。以后任何新增的作业状态都要在 `refreshJob`、上传闸门、取消闸门、「提炼这批」CAS 四处同时登记。
  - 预算从常量变设置项后，同一批数据的模型消耗不再可预测；代价换来的是「上限可调、超限说清剩多少」。
  - 每日计数与模型调用不在同一事务（先调用、后计数），进程崩溃会少计最近一次调用：误差方向是低估消耗、轻微突破上限，与现状一致，不做补偿。
  - 单条最多越界 6 次调用：预算按「进入提炼前」判定，无法预知本条会提炼出几条候选；要精确只能改成「按候选逐条扣减」，那会把上限变成中途中断提炼，得不偿失。
  - 迁移要重建两张表（`import_items` 现有 588 行）并重算作业计数；备份、外键自检、重跑不变都是既有闸门，但**重建 `import_items` 时外键与四个索引必须逐字复制 0012 的定义**，否则丢的是 `object_id` 引用或去重唯一索引这类不出声的完整性。
  - ADR-032 第 7 条的「继续整单」从「不做」变成「有入口」；ADR-036 第 4 条的租约不变，但「每轮只推进一条」多了一个**作业级归位**的窄例外，读代码的人需要知道它不调用模型、不跨作业。

---

## ADR-041：批量导入页「导入 / 提炼」分区导航与全局一键提炼

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：知识库整库导入完成后有 587 条草稿停在「未提炼」，分散在 8 个作业里。现有界面把上传、导入选项、作业列表与作业详情挤在一条纵向长页里，作业标签横向溢出；提炼只能进到某个作业再点「提炼这批」，8 个作业就是 8 次点击，用户明确要求「最少的操作量实现我的需求」。
- **决策**：
  1. **分区是 URL 状态**：`/import?tab=import|extract`，缺省 `import`。左侧窄目录两栏：「批量导入」「批量提炼」，各自带角标（作业数 / 未提炼篇数）；右侧显示当前分区内容。刷新、前进后退、分享链接都回到同一屏；窄屏下目录降级为两枚分段按钮。
  2. **批量导入分区**：现有「选择文件 + 导入选项 + 作业列表 + 作业详情」原样搬进右栏，行为不变，只调整栅格以给详情更多宽度。
  3. **批量提炼分区（新）**：
     - 摘要：待提炼总篇数、可提炼作业数、今日已用 / 每日上限、按每篇约 4 次调用估算的剩余消耗；
     - 主操作：「一键提炼全部（N 篇）」；
     - 作业列表：每行一个作业，含复选框、未提炼数、状态、最近停因、行内「提炼这批」（保留为个体例外）；
     - 默认全选所有有未提炼的作业，取消勾选后主按钮变为「提炼选中 N 篇」；
     - 提炼预算卡（本批上限 / 每日上限）移到本分区顶部，仍可直接调整。
  4. **后端 `POST /api/import/extract`**：body `{ jobIds?: string[] }`，缺省为本人全部有未提炼的作业；服务端逐单复用 `queueExtractBatch`，汇总 `{ queued, jobs: [{id, queued}], blocked: [{id, reason}], skipped }`。**单个作业 409 不阻断其余作业**（与单作业接口语义不同），blocked 记账并在界面逐条说明。权限与单作业接口一致（`object:write`），且只处理本人作业。
  5. **额度语义不变**：本批上限按作业计（默认 400），每日上限全局（默认 1200）。一次点击可以把 587 篇全部入队，但实际提炼受每日额度约束；界面必须如实显示「今日预计可提炼约 N 篇，其余停在未提炼，明天继续」，不能假装一次点完就全转成资产。
  6. **异步**：点击后立即返回入队汇总，worker 在后台推进；界面沿用现有轮询刷新每单的未提炼数与停因。
  7. **可观测**：每次全局入队打一行 `[import] bulk extract jobs=<n> queued=<n> blocked=<n>`，与逐单日志互为印证。
- **后果**：
  - 用户操作从「8 次点击」降到 1 次；代价是全局接口承担「部分成功」语义，必须逐单 try/catch，任何一单异常都不能让整次请求 500。
  - 每日额度仍是硬上限：一键提炼不等于一次跑完，第二天还需再点一次（界面必须写清）。
  - 作业列表成为提炼区的主视图，作业数量增长后需要分页或折叠，当前 8 个作业不需要。
  - 既有单作业接口 `POST /api/import/jobs/{id}/extract` 与 ADR-040 的预算/停因语义全部保留，不被取代。

---

## ADR-042：首页常驻左栏取代三角抽屉，右上角图标进工作台，三条流程说明页

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：V3 设计稿（`13_DESIGN_V3.md` §4.7、元素表 12/13 号）把首页导航做成「边缘小三角 → 滑出 320px 抽屉」。实际使用时用户要「点一下才看见目录」，导航成本比它省下的画布更贵；用户原话是「这一块我想去掉，直接把目录里的 4 个入口放到首页上，位置不变还是最左侧，但是展示的风格需要跟首页相匹配」。同一轮反馈还提到右上角进工作台的文字链「设计得有点简陋」，以及流程知识散落在 Obsidian 文档里、首页没有任何入口。另有一条命名约束：不许叫「状态机」，「一个更加通俗易懂，让用户能特别直观的看懂」。
- **决策**：
  1. **常驻左栏，不再有抽屉**：新增 `src/components/galaxy-rail.tsx`，登录后直接渲染，条目读 `src/lib/nav-items.ts`（ADR-018 第 4 条的单一来源不变）：工作台 / 检索 / 图谱，管理员多「系统」，底部头像、用户名、「本地保存」与退出。`.galaxy-handle` / `.galaxy-drawer` / `.galaxy-overlay` 三套 DOM 与样式整体删除，不留开关。未登录不渲染（品牌留在顶栏）。
  2. **三种宽度，靠一个 CSS 变量驱动整页**：≥1025px 212px 带文字；≤1024px 68px 图标条（文字隐藏，保留 `title` 与 `aria-label`）；≤720px 56px。`--galaxy-rail-w` 同时决定中间搜索区的居中基准与顶栏起点，未登录时归零——否则搜索框会因为「看不见的栏」而偏右。
  3. **视觉沿用首页令牌，不新开一套**：半透明玻璃底 + 1px 细描边，悬停只让描边与底色微亮，选中态只用左侧一道强调细线；不引入工作台侧栏的实底与投影。首页是公开页、也是品牌场景，这一条与 ADR-018 的「首页固定深空银河」同向。
  4. **右上角改为纯图标**：文字的「进入工作台 →」换成 38px 圆形图标按钮（`grid` 图标 + `aria-label="进入工作台"`），悬停/聚焦才浮出一条小提示，点击直达 `/workspace`；不再有常驻文案。
  5. **三条流程页是静态 Server Component**：`/flows/main`（一条内容的一生）、`/flows/work`（作品怎么推进）、`/flows/asset`（资产怎么升级），`/flows` 302 到 `/flows/main`。三页不读会话、不拉数据、未登录也能看，只有 `metadata`；共用 `FlowShell`（同一条常驻栏 + 三条流程导航 + 返回首页）与 `flow-diagram.tsx` 的节点 / 箭头 / 链 / 分叉杆 / 强调块原子件。
  6. **文案单一来源**：页面名与一句话说明只在 `src/lib/flows.ts` 的 `FLOW_ENTRIES` 定义，首页三张入口卡与流程页左栏都从它读；页面上不出现「状态机」三个字，用「作品怎么推进 / 资产怎么升级」这类朴素说法。
  7. **竖向连线挂在来源节点的中线**：`FlowChain` 由「flex 居中排 + 居中箭头」改成 `minmax(0,1fr) 84px` 的栅格，用 `from` 下标把尾巴钉在来源列（`gridColumn: 来源*2-1`），否则「已发布 → 已实践」的箭头会落在整排的水平中心、「草稿 → 外库」会落在两列之间。
- **后果**：
  - 导航从「一次点击 + 一次动画」变成零成本常驻，代价是永久吃掉 212px（窄屏 56–68px）画布，首页星系的可见范围按此重算。
  - 三条流程页是手写静态内容，与接口/状态机的真实行为没有自动校验：规则一变必须同时改这三页和 `FLOW_ENTRIES`，否则文档会静默过期。这是刻意接受的成本（相比为了三个说明页引入数据库驱动的内容系统）。
  - 抽屉时期的焦点陷阱、Esc 关闭、遮罩点击等行为随组件一起消失；常驻导航不需要它们，`07_PLAYBOOK` 与用户指南中的抽屉操作步骤同步作废。
  - `12_REQUIREMENTS_V3.md` R5 与 `13_DESIGN_V3.md` §4 中的抽屉口径被本条取代，两文已在开头加「已取代」说明，正文保留为历史快照。

---

## ADR-043：作品簇的立体形态定为「从小类张开的圆锥扇体」

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：ADR-037 把作品星系从薄盘改成「三维体积分布」后，同一小类成员先是被排成球（用户：「这个现在是个球形，我需要立体的扇形」），改成平面扇面后又被读成「水平的薄盘」（用户：「又变成了扇形水平的薄盘，这个不对」）。用户给的参照是「姜胡说知识库这个节点发散出来的空间中的节点」——即从一个顶点朝空间张开的、有厚度的锥状扇。前两版的共同问题是：只在平面内张角、厚度靠线性加厚或高度抖动补，正面看仍是布片。
- **决策**：
  1. **平面张角 + 仰角，构成球面扇区**：方位角 θ 左右各 62°（合计 124°，`OBJECT_CLUSTER_FAN_ANGLE`），新增仰角 φ 上下各 31°（`OBJECT_CLUSTER_FAN_ELEVATION`）；坐标 `point = center + out·(r·cosθ·cosφ) + side·(r·sinθ·cosφ) + up·(r·sinφ)`，其中 `out` 是「星核 → 小类」的径向外轴、`side` 与 `up` 与其正交。
  2. **顶点留空腔，外缘不越界**：`r = R·√(apex² + (1−apex²)·u)`，`u` 按绘制次序分层并加抖动，`OBJECT_CLUSTER_APEX_RADIUS = 0.16`；成员一律在小类外侧，不回头蹭星核或相邻分支。
  3. **保留 18° 绕径向外轴的自转（`OBJECT_CLUSTER_FAN_TILT`）**：正对默认机位时扇骨不完全重合，能看出层次；旧版 `fanHalfThickness` 与 `OBJECT_CLUSTER_THICKNESS_CENTER/OUTER` 删除——厚度现在由仰角自然给出，外缘半厚 = `R·sin31° ≈ 0.51R`，与横向展开同量级。
  4. **纬度保险丝改为径向回收**：点越过纬度带（`|y| ≤ 0.79·planar`）时不再削平 y，而是沿「顶点 → 点」射线二分回缩（`fitToLatitudeBand`，24 步）。削平会把锥体压成一层平盖，回缩只缩短半径、保形。
  5. **不变项**：层级（星核 → 大类 → 小类 → 作品）、骨架线、`hash01` 唯一随机源、O(n)、2,000 条上限、>600 条走 LOD、确定性（同集合同坐标）全部保持。
- **后果**：
  - 实测（生产库 598 个对象、582 个入簇、587 成员的最大簇）：R 55.54，纵向展开 55.07（半厚 0.51R）、最大横宽 90.08（1.62R）、厚宽比 0.625、r>0.6R 处 `lift` 标准差 0.251R、高度分成 11 层、587/587 满足 `dot(p−center, out) > 0`（全部在顶点前方）、重复运行坐标逐字节相同、纬度保险丝 0 次触发。
  - 仰角 31° 是观感与可读性的折中：再大就接近球、小类之间的扇会互相穿插；再小则退回薄盘。它由常量控制，改形状只动这一个数。
  - `tests/lib/object-galaxy.test.ts` 的扇体断言按圆锥口径重写；以后若再调形状，断言里的「内圈 |lift| 小、外圈 lift 厚、全部在顶点前方」三条不变量必须保住。

---

## ADR-044：首页左栏去掉底板，四项做成与右侧入口卡同结构的透明卡片列

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：ADR-042 的常驻左栏带着「半透明玻璃底 + 右侧 1px 分隔线」，四项做成小条卡片。用户看过后两次反馈：先要求「样式和首页右侧的那几个卡片效果大体保持一定，左下角的用户和退出都去掉」；左栏改成卡片并删掉底部账户区之后，又给了一张截图圈出整列，说「我只要这 4 个，不需要它的背景，不需要目录，我只需要把这 4 个修改成它右边 3 个入口一样就行，保留资产工作台这个名称，然后把整列那个背景啥的都去掉……这四个上下要居中，不要贴到左上角」。要点有三：整列不能读成一列「目录栏」；四项要与右侧三张流程入口卡同族；四项作为一组在竖直方向居中。
- **决策**：
  1. **整列透明**：`.galaxy-rail` 删掉 `background`、`border-right` 与 `@supports` 里的 `backdrop-filter`，只保留定位、宽度、内边距与 `z-index`；底板会把它读成目录栏，卡片自带玻璃底就够了。宽度三档（212 / 68 / 56）与 `--galaxy-rail-w` 驱动的搜索区居中算法一个不动，否则整页会横向跳动。
  2. **四项与入口卡同结构**：复用 `.galaxy-flow-card` 的那组值——`--cosmic-glass` 底、1px `--cosmic-hairline`、`--r-lg` 圆角、`var(--cosmic-inset)` 内阴影、`padding: var(--sp-3) var(--sp-4) var(--sp-4)`；内部顺序是「图标（占流程卡 kicker 那一行）→ `--fs-15/600` 标题 → `--fs-12` 一句话说明 → 右上角悬停浮出的箭头（与 `.galaxy-flow-go` 同节奏）」。卡片间距 `--sp-3`，与右侧列同节奏。
  3. **说明文案走组件参数**：`GalaxyRailItem` 新增可选 `description`；首页在 `galaxy-home.tsx` 按 `item.key` 传入四条短文，流程页直接用 `FLOW_ENTRIES.desc`。导航项本身仍只由 `nav-items.ts` 决定，未知 key 不渲染说明行，不在栏里写死第二份导航。
  4. **四项居中，品牌与返回链接不参与**：`.galaxy-rail-nav` 撑满剩余高度并 `justify-content: center`；品牌钉左上，流程页的「返回首页」钉底部（去掉原来的 `border-top`，整列没底板后那条线会悬空）。当前页只换强调色描边与标题颜色，不加实底、不加左侧竖线。
  5. **窄屏收成图标方块**：≤1024 / ≤720 隐藏标题与说明、保留图标与 `aria-label`，方块同样整列居中；因整列已透明，方块之间靠 `--sp-3` 间距区分。
  6. **账户与退出只在右上角**：左栏不再有头像、用户名、「本地保存」与退出登录（ADR-042 第 1 条的这部分作废），右上角 `ThemeSwitcher` 的账号菜单是唯一入口。
- **后果**：
  - 生产构建实测（1440×900）：`.galaxy-rail` computed `background: rgba(0,0,0,0)`、`border-right-width: 0px`、`backdrop-filter: none`；四张卡 188×90、间距 12、圆角 14；导航区 76–884、卡片组 282–678，中心同为 480（整页中线 450，因品牌占了顶部 60px）；`.galaxy-rail-foot` 0 个；`overflowX = 0`。1180 同尺寸；390 下栏宽 56、方块 48×38、组中心 449。
  - 流程页复用同一条透明栏：三张卡 188×108（说明两行），居中；底部只留「返回首页」文字链。
  - 代价：导航项超过栏高时会溢出而不是滚动（`overflow: visible` 是为了不切掉 hover 的 70px 投影）；四项不会遇到，将来加项必须同时改这条。
  - 说明行把导航卡从 46px 抬到 90px，左栏仍占 212px 画布，首页星系的可见范围不变。

---

## ADR-045：稠密作品簇按成员数等比缩小点径，并放大最大簇的包围半径

- **状态**：已采纳·已实施（2026-11-15）；第 3 条下限值在同日由 0.2 回调至 0.7（见第 6 条）
- **背景**：ADR-043 把作品簇改成圆锥扇体后，用户认可形状（「这个改的效果可以」），但指出「太密集了」——587 个作品挤在 R≈55 的扇体里，每个点都是成熟度半径决定的约 19px 屏幕直径，相邻点 100% 相叠，整簇糊成一块发光斑。单纯放大半径收益有限：相机按整场包围球取景，簇变大、相机同步后退，屏幕间距几乎不变，真正决定观感的是点径与点距之比。
- **决策**：
  1. **半径随成员数幂增长并封顶**：`objectClusterRadius(N) = min(OBJECT_CLUSTER_MAX, OBJECT_CLUSTER_BASE + OBJECT_CLUSTER_GROWTH·N^OBJECT_CLUSTER_EXPONENT)` = `min(104, 12 + 5.2·N^0.45)`（587 → 103.6）。指数 0.45 比 `∛N` 更平：小簇几乎不变、大簇明显张开；上限 104 让最大簇外缘停在 438.9，仍在 bounds < 480 的取景预算内。
  2. **点径按密度缩放**：`clusterNodeScale(N) = N < OBJECT_CLUSTER_DENSE_REFERENCE(24) ? 1 : max(OBJECT_CLUSTER_NODE_MIN, (24/N)^DENSE_CLUSTER_EXPONENT)`，指数 0.45；`layoutObjectGalaxy` 输出与对象一一对应的 `nodeScale: Float32Array`，`object-scene.tsx` 的实例矩阵缩放与拾取半径都乘它。稀疏簇保持原大小，稠密簇按成员数收敛。
  3. **下限 0.7 是实测出来的，不是拍的**：渲染层屏幕直径 = `radius × nodeScale × NODE_SIZE_SCALE` 再投影，不是半径的两倍。同一张 1440 截图用连通域量：0.2 → 约 1px（灰雾）、0.4 → 1.95px（仍点不中）、0.7 → 4.0px（默认）/ 10.9px（滚轮 2.16×），拾取半径 9 / ≥16px。
  4. **不变量**：锥体常量（124° / ±31° / 18° / 0.16R）、587/587 朝前、纬度保险丝 0 次触发、两次运行逐字节一致、`hash01` 唯一随机源、O(n) 全部保持；密度只改显示系数，不改坐标。
  5. **测试口径**：`tests/lib/object-galaxy.test.ts` 新增「稀疏星团不缩点、稠密星团按成员数缩小」断言，尺寸断言改为 `0.7 ≤ dense < 0.8`，`bounds < 480`、直径 150–200 的既有断言按新半径更新。
- **后果**：
  - 实测（真实库 598 对象，「批量导入」587 成员）：大簇三维最近邻中位 3.38 → 6.31、投影最近邻 2.1 → 3.1px、点径 19.4 → 4.0px、间距 ÷ 直径 0.11 → 1.02、相邻点相叠 100% → 48%；默认视图可见标签 16 个、两两矩形重叠 0 对（本轮在生产构建上复量）。
  - 已知边界：默认视图点径 4px 是「相机按整场包围球取景」下的上限；要让默认更大，只能把 `SceneCamera` 改成按实际内容取景，那会同时改变所有视图的取景手感，本轮不做。滚动缩放到 2.16× 时点径 10.9px，可逐颗分辨与点选。
  - 锥轴接近视线方向的外缘仍会挤成一道细纹，这是圆锥扇体在透视下的固有形态，不是密度回归。

---

## ADR-046：首页入口卡与搜索框统一为左栏同款透明玻璃；批量导入页只留上传，宽度随窗口自适应

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：ADR-044 把首页左栏做成四张透明悬浮卡之后，用户把右侧搜索框与三张流程入口卡一起圈出来，要求「也改成透明的，效果和左侧的四个卡片效果一样」。右侧卡片与左栏结构相同，但多了一层 `@supports` 的 16px 背景模糊，玻璃底被磨砂成一块实色板；搜索框更重，用的是 0.82 不透明度的 `--cosmic-glass-solid`。同一轮里，用户对批量导入页提出三件事：右侧整列（作业标签 + 作业详情 + 提炼这批 + 汇总 + 逐条进度）与「批量提炼」分区重复，要求「去掉提炼的那个我框选的区域」；左侧目录要「稍微往左拉一下」；导入内容「宽度做成自适应的那种」——当时表单被钉在 300–350px 的窄栏里，右侧再被作业详情占去大半屏。
- **决策**：
  1. **右侧入口卡与搜索框改用左栏同一种玻璃**：删掉 `.galaxy-flow-card` 的 `@supports` 模糊块，其余 token 与 `.galaxy-rail-item` 逐项相同（`--cosmic-glass`、1px `--cosmic-hairline`、`--r-lg`、`--cosmic-inset`、悬停 `--cosmic-hover` / 强调描边 / `translateY(-2px)`）。`.galaxy-search` 底色从 `--cosmic-glass-solid` 换到 `--cosmic-glass`，静止态只留 `--cosmic-inset`，悬停补 `--cosmic-hover` 与强描边，聚焦态原有的投影与 4px 光环不动；搜索组底部那层暗雾（`.galaxy-search-group::before`）保留，它是压住核球亮度、保证对比度的底衬，不是卡片底板。搜索框自身高度、圆角与居中算法不变。
  2. **批量导入只做上传**：`?tab=import` 的右列整块删除——作业标签、作业详情、取消作业、提炼这批、汇总统计、逐条进度与「只看未提炼」都不再出现在导入分区。作业状态、提炼进度与失败计数只在 `?tab=extract`（批量提炼）读，那里本来就是「作业列表 + 本批进度」的主视图，避免两处各维护一份作业真相。`ImportJobView` 组件与其逐条行、阶段配色一并删除；提炼分区仍在用的 `ImportStateNote`、`jobTones` 与 `ImportPhase` 移到 `import-shared.tsx`。
  3. **宽度自适应**：`.import-grid` / `.import-col` 两栏固定布局换成 `.import-form { display:grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)) }`。视口够宽时「选择文件」与「导入选项」并排各占一半并随窗口伸缩，窄屏自动改单列，不再有 350px 的死宽度。导入页上限由 1360 提到 1480，左内边距从 `--sp-12`（≥1500 视口）收到 `--sp-6`：左侧目录整块向左移 24px，右侧多出的宽度全部给表单。
  4. **移除后的等价出口**：上传失败的重试仍在文件队列里（记住本次刚创建的作业，直接补传到同一单）；作业级进度与失败篇数在批量提炼的行内读；提炼分区的行操作删去「看进度」（它原本跳回导入分区的逐条面板，现在没有落点），结束时若仍有失败篇，文案改为「失败的文件可以重新导入一次」。
- **后果**：
  - 首页三张入口卡 computed `backdrop-filter: none`，与 `.galaxy-rail-item` 的 `background-color` / `border-radius` / `box-shadow` 完全一致；搜索框底色与左栏卡片同为 `rgba(…, 0.46)` 一档。
  - 导入分区 1440 下两栏各约 520px、1180 下落到单栏、390 下单栏且 `overflowX = 0`；左侧目录左边缘比改前左移 24px。
  - 代价：导入分区不再提供「取消作业」与「逐条重试失败条目」的入口；需要时在批量提炼里补一个作业级动作，不在本轮范围内。作业明细也不再能从导入页直接展开。
  - 批量提炼分区的作业行不再有「看进度」按钮，行内信息仍是服务端算好的状态、未提炼篇数与本批进度。

---

## ADR-047：批量提炼从「黑盒按钮」改成四步可解释流程

- **状态**：已采纳·已实施（2026-11-15）
- **背景**：用户在 `?tab=extract` 看到 587 篇待提炼、8 个作业、今日已用 0、上限 1,200，点「一键提炼」后页面显示「已入队 587 篇（8 个作业）」，本次提炼进度 0%，然后停在「这一批已停下：剩 587 篇停在未提炼，点上面的按钮可以接着入队」。日志里 8 行 `[import] batch stop job=… reason=auto_off used=0/400` 说明真相：这些作业导入时关了「自动 AI 提炼」，`beginExtract` 的 `auto_off` 门槛对显式提炼同样生效，入队后立刻把 587 篇全部归位，形成「点按钮 → 入队 → 立刻停」的循环。界面没有说为什么停、没有逐篇明细、也没有下一步，用户的原话是「我的操作太粗糙我不知道具体的处理细节，而且这个界面之后我不知道再怎么操作，像一个黑盒子」。
- **决策**：
  1. **显式提炼即授权**：`queueExtractBatch`（单作业与批量共用）在把作业从 `partial` 推到 `running` 的同一条 CAS 里写 `auto_extract = 1`，并清空上一批的 `stopReason / stopCode`。`auto_off` 门槛从此只约束后台自动推进（用户导入时关掉、且没点过提炼）。作业行标注「导入时关了自动提炼」，按钮读作「开启提炼并入队」，提示里明说会打开开关并重新排入 N 篇；勾选区与行内各有一句说明，用户按下前就知道会改什么。
  2. **停下原因结构化**：`import_jobs.summary_json` 增加 `stopCode`（`auto_off` / `per_batch` / `daily` / `no_model`），由 `beginExtract` 的四道门槛停机处写入，读取时校验枚举、非法值归 `null`。前端不再解析中文 `stopReason`，而是按 code 生成文案和下一步：`auto_off` →「不是失败，N 篇草稿都还在」+ 继续提炼；`no_model` →「去设置 → 大模型」；`per_batch` →「继续提炼 / 调高本批上限」；`daily` →「明天额度重置后再来」；没有 code 时回退到原始 `stopReason`。
  3. **批次面板给下一步**：`import-batch-state` 下新增 `.import-batch-next`，按 `action` 渲染「继续提炼 N 篇」按钮（复用同一个 `onExtractAll`，只把还没提炼的篇目重新入队，已完成的不会重跑）或「去设置 → 大模型」链接。
  4. **逐条进度按需展开**：作业行新增「看逐条 / 收起逐条」，展开后 `ExtractItemsPanel` 调已有的 `GET /api/import/jobs/{id}`，按「进行中 / 未提炼 / 失败 / 全部」四档筛选并带计数，最多 200 行；每行显示阶段徽标、文件名（有 `objectId` 时链到 `/workspace/{id}`）、更新时间、产出资产数、尝试次数与错误原因。作业在跑或有条目处于进行中时每 4 秒刷新，页面不可见时跳过，收起即停止轮询。ADR-046 删掉的常驻详情没有回来，默认仍是干净的一列。
  5. **四步说明**：顶部固定一段「1 入队 → 2 后台逐篇处理（每 5 秒取一篇：解析 → 转 Markdown → AI 分类 → 提炼打分，每篇约 4 次调用）→ 3 逐篇落地（草稿保留，资产进外库）→ 4 停下与继续」，让「一键提炼」在按下去之前就有可预期的结果。
- **后果**：
  - 8 个 `auto_off` 作业点一次「一键提炼」后 `auto_extract` 全部为 1，587 篇真正开始推进，不再出现「入队 → 立刻停」循环；单测新增 ADR-047 用例并断言作业最终 `done`。
  - `新批次不因历史尾部的失败被判死` 这条旧用例以前靠 `auto_off` 把作业停在 `pending_extract`，现在改为断言这一批真的跑完——它测的东西（历史失败不参与本批连续失败计数）反而更准确。
  - 取舍：显式提炼会改动作业的 `auto_extract` 设置。依据是「用户按下提炼」就是明确授权；想长期保持关闭的用户需要在批量导入时重新关掉，本轮没有做「只入队本次」的开关。
  - 逐条面板只在展开时轮询，未展开的作业没有额外请求；超过 200 条时只提示总数，完整明细仍以接口为准。

---

## ADR-048：在现有项目基础上采用 AI-Native 增量增强

- **状态**：已采纳·已于 2026-12-04 由用户确认锁定
- **日期**：2026-12-04
- **决策者**：项目所有者 + AI 协作
- **存放**：本文件（仓库惯用的 ADR 记录；决策不另拆目录）

### 背景

现有 personal-asset-knowledge-platform-v2 已完成 Phase 6，核心链路（RAGFlow 内容、四阶段工作流、价值沉淀、LightRAG 图谱、Logto）均已验证可用。

所有者核心诉求明确为：

1. 系统能够自主运转（内容全生命周期）
2. **最核心是收支平衡**（覆盖每月约 1000 元 AI 费用）
3. 与 AI-Native 哲学 V7.1 深度结合

同时明确担心「与原先功能不一致」。

### 决策

正式采用 **在现有已验证项目基础上做增量增强** 的路径，而不是推倒重来或更换底座。

具体锁定：

1. **保留**全部已验证核心能力与数据模型/状态机（第一期原则上冻结核心契约，只做封装）。ADR-001 至 ADR-047 的已实施行为继续有效；本 ADR 不推翻它们，因此不同步改写 `docs/00_SCOPE.md` 与 `docs/01_ARCHITECTURE.md`。
2. **优先**打通内容生命周期最小自动化 + 最小变现出口（monetize-export），直接服务收支平衡。阶段顺序以根目录 `plan.md` 为准：这项是阶段 1；agent-tools 在阶段 2。
3. 用 AI-Native 哲学（乐高、Token 效率、SAVSP、文档即状态、Skills）作为执行纪律与长期可维护性保障。哲学全文在 `skills/ai-native-philosophy/SKILL.md`。与 `AGENTS.md` 冲突时以哲学 Skill 为准。
4. 架构乐高化服务于上述目标，后置于高价值增强之后（`plan.md` 阶段 3）。
5. 不做 Kiri / 容器运行时替换，不做真实多 Agent 互聊框架。后者是产品约束，不禁止协调者把任务分派给执行者。
6. 任何与原有行为不一致的改动，必须先升维报告并获得确认。

权威关系：根目录 `goal.md`、`plan.md` 与本 ADR 是增强轨道的权威。`docs/00_SCOPE.md`、`docs/archive/01_PHASE1_DESIGN.md`、`docs/10_BACKLOG.md` 继续作为既有阶段记录，不得覆盖这三份。

### 后果

#### 正面

- 已验证功能与数据不丢失
- 最快路径看到「能自己转」和「能产出可卖东西」
- 长期可维护性与 Agent 原生能力具备基础
- 开发 Token 与文档成本可控

#### 负面 / 代价

- 需要分阶段投入，但高价值部分优先交付
- 代码边界会逐步变化，必须严格守住质量门与功能回归

#### 缓解

- 每阶段强制执行 `docs/REGRESSION_CHECKLIST.md`
- 核心契约第一期冻结
- 连续问题不收敛立即卡点或升维

### 替代方案（已排除）

- 推倒重来：浪费已验证成果，风险高
- 只打补丁不重组边界：短期快，长期债务高，难以支撑自主运转与变现扩展
- 更换内容底座或引入 Kiri：与当前目标与约束不符

### 后续动作

- 阶段 0：落地哲学 Skill、`goal.md`、`plan.md`、`AGENTS.md`、本 ADR 与 `docs/REGRESSION_CHECKLIST.md`。阶段 0 已于 2026-12-04 确认，该阶段没有改 `src/`。
- 阶段 1 的实现见 ADR-049。阶段 2 的实现见 ADR-050。阶段 3 的实现见 ADR-051。阶段 4 的实现见 ADR-052。阶段 5 的清理与验收见 ADR-053。
- 所有后续架构 / 行为变更必须新增 ADR 或更新本文件。计划里的增强阶段到阶段 5 为止。

---

## ADR-049：生命周期评分队列与只读知识包

- **状态**：已采纳·已实施（2026-12-04）
- **日期**：2026-12-04
- **决策者**：项目所有者（确认阶段 0 后授权阶段 1）+ AI 协作
- **存放**：本文件

### 背景

ADR-048 把阶段 1 定为两件事：让内容生命周期少一些人工点击，以及能导出可卖的知识包。现有六维打分、75 / 60 分档、五维等级和实践结算都已验证。导入流水线在提炼成功时会当场打分；打分失败或手工建出的外库资产会停在 `unscored`，要人逐条点「开始打分」。批量 Markdown 导出已有，但那是「勾选哪些就导出哪些」，不是按价值筛出来的可售包。

`sync_jobs` 是内容同步 outbox，动作只有 `upsert` / `delete`。把评分塞进这张表会改已验证的同步契约。

### 决策

1. **新队列，旧打分。** 新增 `lifecycle_jobs`（迁移 `0018`）。认领、活跃去重、指数退避与 `sync_jobs` 相同，动作只有 `score`。消费时只调用现有 `scoreExternalAsset`。不新增评分维度、不改阈值、不改等级算法。
2. **不自动实践，不自动复核。** 队列只发现 `type=asset AND library=external AND ai_status=unscored` 且未归档、未删除的资产。`needs_review` 仍要人点通过或拒绝。已发布作品不会被推进到 `practiced`。
3. **两条触发。** 后台 worker 每轮入队至多 20 条并评分恰好 1 条（`LIFECYCLE_SCORE_ENABLED=false` 可关，不依赖 RAGFlow）。`POST /api/lifecycle/score`（`object:write`）把当前用户失败任务放回队列并最多评 5 条，其余留在队列。模型失败最多 3 次，之后停在 `failed`，避免空转烧调用。
4. **审计主体与导入 worker 相同。** 自动评分写出的 `object.ai.score` 仍记资产所有者。手动一轮另记 `lifecycle.score.run`。
5. **知识包只读。** `GET /api/export/knowledge-pack`（`object:export`）导出当前用户未归档内库资产中等级不低于 `minLevel`（默认 A，含 S）的条目，上限 200。正文用已有快照或描述，不回 RAGFlow。Markdown 内嵌 JSON 元数据，`readonly: true`、`billing: false`。库内子图是「资产 → 来源作品」。LightRAG 邻域仅在配置了 `LIGHTRAG_BASE_URL` 或传入 `graphLabel` 时尝试，失败只写入元数据，导出仍成功，且不把 `file_path` 放进包里。`graph=local` 可显式跳过外部图谱。
6. **不做。** 不计费、不支付、不上架。不暴露 agent-tools。不改实践结算、复核、使用度复核和内容同步的行为。

### 后果

- 未打分外库资产可以不再逐条点击；≥75 / 60–74 / <60 的去向与以前相同。
- 高价值内库资产可以一次下载成带元数据的 Markdown。导出不写对象、内容引用、同步队列或价值历史。
- 多一张队列表。对象删除时任务级联删除。
- 未绑定大模型时，自动评分会失败并在三次后停止，不影响其他页面。

### 替代方案（已排除）

- 把 `score` 加进 `sync_jobs.action`：会改内容同步的 CHECK 与活跃唯一索引。
- 自动把已发布作品标成已实践：那是行为变更，本阶段明确不做。
- 导出时回 RAGFlow 取全文或强制连接 LightRAG：会让「可卖的包」依赖当时不在线的服务，也可能把导出做成写路径。

### 状态指针

阶段 3 没有改本 ADR 的队列、打分或知识包写出规则。目录调整见 ADR-051。阶段 4 没有改队列、三次上限或知识包写出规则。失败可见性见 ADR-052。阶段 5 没有改队列、三次上限或知识包写出规则，见 ADR-053。

---

## ADR-050：只读 agent-tools

- **状态**：已采纳·已实施（2026-12-04）
- **日期**：2026-12-04
- **决策者**：项目所有者（授权只做阶段 2）+ AI 协作
- **存放**：本文件

### 背景

ADR-048 把阶段 2 定为：核心只读能力通过稳定工具暴露，供新的调用方检索资产、读取资产、查询图谱。现有搜索、对象读取、图谱邻域和知识包导出已经按账号隔离。本阶段只做封装，不另建数据。

### 决策

1. **一个入口。** `GET /api/agent-tools` 返回目录。`POST /api/agent-tools` 的体是 `{ tool, input }`。成功响应是 `{ tool, data }`，`data` 与所映射接口的成功体相同。失败仍是原来的 `{ error: { code, message, details? } }`。
2. **只读工具。** `search`、`get_asset`、`list_assets`、`list_asset_content`、`query_graph`、`list_graph_labels`、`list_graph_documents`、`get_knowledge_pack`。分别调用现有的搜索、对象、内容引用、图谱邻域 / 标签 / 来源文档、知识包服务。不调用评分、实践结算、上传、同步、图谱写入，也不调用 `POST /api/graph/query`（那会走绑定模型）。
3. **权限与隔离。** 入口先要 `object:read`。`get_knowledge_pack` 还要 `object:export`，与原导出接口相同。当前四个角色里，能导出的角色本来就有 `object:read`。归属只认会话的 `sub`。请求里的 `ownerSub` 忽略。不存在、已删除或他人的对象是 404 `NOT_FOUND`。本人的作品对 `get_asset` / `list_asset_content` 返回 422 `NOT_AN_ASSET`。
4. **新错误码只给这个入口。** `UNKNOWN_TOOL`（400）表示工具名不在目录里。`NOT_AN_ASSET`（422）表示上面这条作品边界。旧接口不抛这两个码，评分权重、75 / 60 分档、实践结算、`lifecycle_jobs` 和知识包的写出规则都不变。
5. **不做。** 不开始阶段 3，不抽 `src/core/`，不把业务拆进 `src/modules/`。不升级 Next.js。原文二进制下载仍走原来的内容接口。

### 后果

- 有读权限的调用方可以不经过页面，只通过这一组工具检索、读资产、看图谱子图。
- 有导出权限的调用方可以拿到与 `GET /api/export/knowledge-pack` 相同的知识包，仍然不写库。
- LightRAG 或 RAGFlow 不可用时，图谱工具和语义检索的失败方式与原接口相同；词法检索和资产读取不依赖它们。
- 多两个错误码。旧调用方不需要处理。

### 替代方案（已排除）

- 把图增强问答也包进来：会调用绑定模型，不属于本阶段的只读检索。
- 让 `get_asset` 对作品也返回 200：那就和读对象接口重复，调用方分不清自己拿到的是不是资产。
- 在本阶段做写入工具：阶段 2 明确先只读。

### 状态指针

阶段 3 没有改本 ADR 的工具目录、调用体、错误码或权限。目录调整见 ADR-051。阶段 4 在目录末尾增加只读工具 `get_lifecycle_status`。本 ADR 列出的八个工具、调用体、错误码和权限没有改。见 ADR-052。阶段 5 没有改目录、调用体、错误码或权限，见 ADR-053。

---

## ADR-051：零业务 core 与四模块服务边界

- **状态**：已采纳·已实施（2026-12-04）
- **日期**：2026-12-04
- **决策者**：项目所有者（授权只做阶段 3）+ AI 协作
- **存放**：本文件

### 背景

ADR-048 把阶段 3 定为抽出零业务 core，再按依赖把 content / asset / graph / admin 拆成可删除的模块。现有 Next.js App Router 的页面和 API 已经按路径验证过。服务之间有环：内容要读对象，资产评分要借用图谱的模型 URL，图谱要读对象和词法检索。把这些调用改成事件或异步端口会碰到实践结算和打分的同步事务。

### 决策

1. **壳与业务分开。** 新增 `src/core/`：导航由四个模块清单组装、路由归属表、类型化事件总线、模块注册、Skills 入口、只读工具名收集器。core 不写评分、不调用工具、不派发 HTTP。根布局仍在 `src/app/layout.tsx`，因为 App Router 要求 `<html>` 与 `<body>` 写在那里。启动时 `instrumentation` 只做一次模块登记。
2. **服务进模块，旧路径留下兼容导出。** content / asset / graph / admin 的服务文件移到 `src/modules/<id>/logic`。`src/server/services` 与 `src/lib/lifecycle-score.ts`、`src/lib/knowledge-pack.ts` 改为重新导出，路由、测试、导入编排和 agent-tools 不用改 URL。同一函数的两处导出名是同一个函数。
3. **跨模块只走 contracts。** 内容读对象、图谱读对象和词法检索、资产读图谱邻域、资产评分读模型 URL，分别经 `src/shared/contracts` 下的四个文件。模块目录内部不得 import 另一个模块。架构测试会扫 import，并且从 core 与其它模块出发时不穿过 contracts 去跟对方的 logic。
4. **行为冻结。** 不改任何已有 HTTP 路径、鉴权、请求响应、状态码、六维权重、75 / 60 分档、实践结算、`lifecycle_jobs`、知识包写出规则、agent-tools 目录与错误码。不升级 Next.js。不开始阶段 4。
5. **这一轮不搬的部分。** 页面与组件仍在 `src/app` 与 `src/components`。图谱布局 Worker 仍在 `src/workers/graph-layout.worker.ts`，因为 3D 舞台用相对文件 URL 加载它，挪开会重复以前的路径错误。导入编排、词表、用户、审计、大模型设置、RAGFlow / LightRAG 适配器、对象仓储与内容仓储仍在 `src/server`。它们被多个模块共用，或处在一条事务里；再拆要改调用方式，这一轮不改。

### 后果

- 删掉某个 `src/modules/<id>/logic` 后，core 和其它模块的源码不直接引用它。contracts 与该模块自己的兼容导出会断，这是允许的共享缝。
- 导航文案仍是工作台、检索、图谱、系统，管理员才看到「系统」。数据改由清单提供，`src/lib/nav-items.ts` 继续是界面的唯一导入点。
- 工具收集器只核对清单里的名字和 ADR-050 的目录一致，不代替 `POST /api/agent-tools`。
- 资产评分与图谱问答辅助仍互相调用，环还在，只是从「直接 import 实现」变成「经过 contracts」。没有拆成可独立启动的进程。

### 替代方案（已排除）

- 把服务调用改成事件总线：实践结算和打分的事务顺序会变。
- 把页面和图谱 Worker 一起搬进模块：Worker 的相对 URL 曾经因少一层目录而在生产构建失败。
- 让 core 直接 import 各模块 logic 来组装导航：壳就会带上业务实现。

### 状态指针

阶段 4 没有搬动 core 或模块边界，也没有改已有 HTTP 路径。评分队列的只读状态见 ADR-052。阶段 5 没有搬边界，也没有删除本 ADR 留下的兼容导出，见 ADR-053。

---

## ADR-052：评分失败可见，且只经 agent-tools 读取

- **状态**：已采纳·已实施（2026-12-04）
- **日期**：2026-12-04
- **决策者**：项目所有者（授权只做阶段 4）+ AI 协作
- **存放**：本文件

### 背景

阶段 4 要补齐已经承诺、但失败后停住不够清楚的后台作业，并让 Agent 只走 `GET` / `POST /api/agent-tools`。ADR-049 规定评分失败最多三次，之后停在 `failed`，后台不自动复活，避免空转烧模型调用。系统总览能看见同步和解析失败，看不见评分失败。工作台的「评分未打分」旁边也没有「已停止」。

把失败任务改成自动重排会改变 ADR-049。另开一套 Agent HTTP 会绕过 ADR-050。

### 决策

1. **失败仍停住。** 不改认领、退避、三次上限，不自动重排 `failed`。不改六维权重、75 / 60 分档、实践结算、知识包写出规则，也不自动通过 `needs_review`，不把作品标成已实践。
2. **只读快照。** `readLifecycleQueueStatus` 只按 `ownerSub` 计数 `pending` / `running` / `failed`，并带最近一条失败原因。不入队、不认领、不重排。
3. **人机只加一行。** 工作台和系统状态里，原有按钮旁在队列非空或已停止时显示一行状态。空队列不额外加字。系统总览的「最近失败」增加评分一类；系统状态的队列统计增加评分任务计数。不改工作台、检索、图谱、系统、导入的信息架构。
4. **Agent 仍走原入口。** 目录增加只读工具 `get_lifecycle_status`（`object:read`）。成功体仍是 `{ tool, data }`。没有新的 HTTP 路径。请求里的 `ownerSub` 忽略。不提供重排或打分工具。阶段 2 已有八个工具的入参、成功体和错误码不变。
5. **降级不改行为，用测试钉住。** RAGFlow 未配置时上传与同步抛出 `INTERNAL`，混合检索降为 `semantic.status = unavailable`，词法检索不依赖 RAGFlow。LightRAG 未配置是 `VALIDATION_FAILED`（400），主动连接失败是 `INTERNAL`（500），对象列表仍可返回。Logto 缺任一变量时 `createLogtoConfig` 抛出可见错误，不退回 mock 会话。同步与导入 worker 在缺少 RAGFlow 配置时不启动；生命周期 worker 不依赖 RAGFlow，仅 `LIFECYCLE_SCORE_ENABLED=false` 关闭。

### 后果

- 人能看见评分停住，并用原来的「评分未打分」把失败任务放回队列。
- 有读权限的调用方能看见自己的队列是否停住，不能替人重排或打分。
- 目录从 8 项变为 9 项，仍全部只读。旧工具的调用方不需要改。
- 多一条只读查询。不新增表，不新增迁移。

### 替代方案（已排除）

- 后台自动重排失败任务：会改 ADR-049，模型持续失败时会空转烧调用。
- 新开 `/api/agent/lifecycle`：那是平行的 Agent HTTP。
- 给 Agent 一个写入重排工具：恢复仍由人点原来的按钮。本阶段先把停住变成可见。

### 不做

不开始阶段 5。不升级 Next.js。不把图增强问答、原文二进制下载或计费放进工具。

### 状态指针

阶段 5 没有改失败停住、只读快照或 `get_lifecycle_status`。清理与验收见 ADR-053。上面「不做」一节是本 ADR 写下时的范围，保留原文。

---

## ADR-053：清理残留并按当前状态验收

- **状态**：已采纳·已实施（2026-12-04）
- **日期**：2026-12-04
- **决策者**：项目所有者（授权只做阶段 5）+ AI 协作
- **存放**：本文件

### 背景

阶段 0–4 已合入。`plan.md` 总览表仍把阶段 3 写成「阶段 4 未开始」，`AGENTS.md` 仍写不要开始阶段 5。`agents/backups/` 里留着 2026-10-27 的文档快照，正文仍是「所处阶段：Phase 0」。RAGFlow 客户端与两个端口注释仍把已经落地的适配器或服务说成占位，或说成只有三个动作。

### 决策

1. **只删确定无引用、且删除后行为不变的残留。** 删除上述五份备份。更正失效注释与两份目录说明，使它们与 `client.ts` 和现有服务目录一致。不改函数、HTTP 路径、鉴权、状态码、评分权重、75 / 60、实践结算、知识包写出规则、agent-tools 目录与错误码。
2. **刻意不删。** 阶段 3 的兼容重新导出（`src/server/services/*` 中的重新导出、`src/lib/lifecycle-score.ts`、`src/lib/knowledge-pack.ts`、`src/lib/nav-items.ts`）仍被路由、测试、导入编排或界面使用。四个模块的 `index.ts` 是模块公开入口，哲学 Skill 要求保留；当前路由不经过它们，删掉会改模块形状。`src/core/index.ts` 没有引用方，但是壳的公开导出面，不是第二份实现。`agents/` 的 CrewAI 工具、`scripts/` 下的验收脚本、`@react-three/fiber` 都还在用或属于既有工具，不删。既有 16 条 lint warning 保持不动。
3. **文档只改当前状态指针。** 已有 ADR 的决策正文不改写，只在索引和状态指针追加「见 ADR-053」。`docs/00_SCOPE.md`、`docs/archive/01_PHASE1_DESIGN.md`、`docs/10_BACKLOG.md` 与 `docs/02_PHASES.md` 里的 Phase 0–6 记录不覆盖。`goal.md` 的愿景没有变，不改。
4. **验收按实跑。** 回归清单里单测与质量门能证明的条目勾上，并写下命令与结果。需要真实 RAGFlow、LightRAG、Logto 登录跳转或真实浏览器点选图谱的条目保持未勾，注明未接真实服务，不是已知失败。不升级 Next.js。构建若被已知的 `SecurityFatalError` 拦住，重试同一命令。
5. **没有阶段 6。** 本文件是计划中的最后一阶段。

### 后果

- 仓库里不再有一份把当前阶段写成 Phase 0 的备份正文。备份机制仍在：Docs Keeper 下次写入前会新建带时间戳的备份。
- 读 `plan.md`、`AGENTS.md` 与 ADR 索引可以知道阶段 0–5 已合入，以及哪些验收只能在真实服务上做。
- 对外 HTTP 行为与阶段 4 结束时相同。

### 替代方案（已排除）

- 为了目录更干净而拆掉兼容导出或搬走页面：路由和测试还在用旧路径，搬走会改调用方式。
- 把未连接真实服务的回归项勾成通过：那是把没跑过写成通过。
- 趁构建提示升级 Next.js：与阶段约束不符。

### 不做

不开始阶段 6。不改评分、实践结算、知识包与 agent-tools。不升级 Next.js。

---

## ADR-054：需求主题只记题目，等人审核

- **状态**：已采纳·已实施（2026-12-04）
- **日期**：2026-12-04
- **决策者**：项目所有者（授权做阶段 5 之后的最小记录框架）+ AI 协作
- **存放**：本文件

### 背景

阶段 0–5 已合入，计划里没有阶段 6。后续要先记下别人卡在什么题目上，再决定做什么内容。这一轮只做记录，不做知识包、闲鱼、收入看板和销售评分。完整约定在 `docs/20_FOLLOWUP_BLUEPRINT.md`。

### 决策

1. **新表 `demand_topics`。** 只存题目文字、渠道、收集时间、可选的公开链接或题目编号、审核状态。不存评论者或作者的名字、账号、用户编号、头像，也不存原始响应。不关联 `objects`，不参与现有打分。
2. **人必须先看。** 新条目是 `pending`。只能从待审核改成通过或拒绝。改过之后不能再改。没通过的题目，下游不能当成确认的需求。
3. **每天收一次，只走合规渠道。** 进程内调度，默认本地 04:10 之后跑，用 `settings` 里的日期去重，做法与资产复核相同。这一轮只接两个官方接口：抖音开放平台「实时热点词」（应用密钥，不是个人登录），以及 X 官方近期搜索（Bearer，搜索词自己填，不请求作者字段）。没配密钥或官方拒绝时记下跳过或失败，不崩溃，也不改去抓网页。
4. **先不接的渠道。** 快手、小红书、B 站、混帝网没有找到可合规使用的官方公开接口或公开订阅，这一轮不接。小暴通明确不做。
5. **入口放在系统里。** 页面 `/admin/demand-topics`。首页左侧四项和右侧三张卡不改。不新开权限：查看沿用 `system:read`，补录、审核和立即收集沿用 `settings:write`。
6. **这一轮不做。** 不打「生成内容」标记，不把题目写成知识包，不上架，不做收入看板，不加销售评分，不改六维、75/60 和实践结算。

### 后果

- 管理员可以自己补一条题目，或等每天的任务，然后点通过或拒绝。
- 没有密钥时，手工录入和审核仍然可用。
- 后面的流水线必须另做，不能把现在的通过当成已经写进知识库。

### 替代方案（已排除）

- 用社区整理的网页热搜接口：那不是官方文档，有封号风险。
- 把题目直接建成资产并打分：会把未审核或生成的内容混进个人知识。
- 在首页加第五个入口：蓝图规定能力落地前不改首页。

### 不做

不开始蓝图里「还没做」的四步。不升级 Next.js。

---

## ADR-055：需求信号生成知识包，但不写入个人知识

- **状态**：已采纳·已实施（2026-12-05）
- **日期**：2026-12-05
- **决策者**：项目所有者（授权按蓝图继续第 1 步）+ AI 协作
- **存放**：本文件

### 背景

需求主题的最小记录框架已落地（ADR-054）。蓝图第 4 节要求把「已通过的需求信号」变成真正有用的新知识包，并打上「生成内容」标记；生成物不能自动打分，也不能当成使用者实践过的原始知识写进知识库。

### 决策

1. **新建独立模块 `studio` 与独立表 `generated_packs`。** 只从 `demand_topics.status = approved` 的题目生成。生成物不写 `objects`、不写内容引用、不排 `lifecycle_jobs`，与现有上传、解析、检索、图谱、打分、归档、导出完全隔离。
2. **生成依据是当前账号的内库资产。** 先按题目做词法检索，没有命中再退回最近的内库资产；最多 6 项，正文摘录有长度上限。模型只拿到题目、资产标题、描述或正文摘录，不拿评论者或作者信息。
3. **结构化输出，统一渲染。** 模型只输出 JSON（标题、结论、要点、步骤、自查、注意事项、引用资产 id）；Markdown 由 `src/lib/generated-pack.ts` 统一渲染。渲染结果开头固定写「生成内容」，元数据固定 `generated: true` 与 `marker: generated-content`，模型无法漏掉这个标记。
4. **每次生成追加一版。** 同一题目可生成多版，旧版本不覆盖、不删除。生成失败不落半成品。
5. **入口仍在「系统」。** 列表 `/admin/generated-packs`，详情 `/admin/generated-packs/[id]`；已通过的需求题目那一行出现「生成知识包」。首页左侧四项、右侧三张卡不变。查看沿用 `system:read`，生成沿用 `settings:write`，下载沿用 `object:export`，不新开权限。
6. **仍不碰评分。** 六维外库打分、五维内库打分、75 / 60 阈值、实践结算全部保持冻结。生成物不会自动变成资产。

### 后果

- 管理员可以从已通过题目得到一份带结构、带依据、带生成标记的知识包。
- 生成物与个人资产是两条线：要进入内库，仍需按原来的流程重新上传、解析、打分与实践结算。
- 后续闲鱼上架只能拿 `generated_packs` 里的内容，不能拿个人资产冒充生成物，也不会反过来改资产。

### 替代方案（已排除）

- 把生成物直接建成 `objects.asset`：会绕过「打分 / 人工复核 / 实践结算」的保护，违反蓝图第 4 节。
- 让模型直接输出 Markdown：无法保证「生成内容」标记一定存在，也无法稳定校验引用。
- 从待审核题目生成：未看过题目不能当确认需求。

### 不做

不开始第 2 步的闲鱼上架，不做收入看板与销售评分，不改现有评分与首页。

---

## ADR-056：闲鱼只走官方管家接口，交付用稳定下载链接

- **状态**：已采纳·已实施（2026-12-05）
- **日期**：2026-12-05
- **决策者**：项目所有者（授权按蓝图继续第 2 步）+ AI 协作
- **存放**：本文件

### 背景

蓝图第 5 节要求通过闲鱼官方管家工具自动上架、自动交付，不自己写爬虫、不绕过官方管家。第 1 步已经能稳定产出带「生成内容」标记的知识包。

### 事实核验（2026-12 公开文档）

- 闲管家开放平台基础地址 `https://open.goofish.pro`；
- 创建商品 `POST /api/open/product/create`，上架 `POST /api/open/product/publish`；
- 查询参数 `appid`、`timestamp`、`sign`；签名是 MD5，六个字段按
  `app_id,app_secret,body_md5,timestamp,mch_id,mch_secret` 顺序拼接；
- 成功码是 `code = 0`；
- 公开资料同时明确：闲管家没有无物流的自动发货接口，虚拟商品靠管家自身的自动发货配置。

### 决策

1. **上架只走官方接口。** 新表 `commerce_listings`。配置不完整（应用密钥、商户密钥、闲鱼会员名、类目、公网图片、地区编码）时只写 `skipped` 并记下缺哪几项，不发请求、不猜默认值。完整时先创建商品再上架，任一步失败记 `failed` 与原因。
2. **不编造发货接口。** 系统为每条上架记录生成随机 `delivery_token`，提供公开下载链接 `/api/commerce/delivery/<token>`；把这条链接填进管家侧的自动发货消息，买家付款后即可下载。链接只放行 `listed` / `delisted`，正文自带「生成内容」标记。
3. **不抓网页、不用个人 Cookie。** 不绑定个人账号，不逆向接口，不做无头浏览器整站抓取。
4. **权限不新开。** 上架沿用 `settings:write`；查看沿用 `system:read`；公开下载只认随机 token。入口在生成知识包详情页，首页不变。
5. **失败可见。** `skipped` / `failed` 都在页面上显示原因；不会把没上架写成已上架。

### 后果

- 配好官方凭据后，可以从知识包详情页一键创建并上架商品。
- 自动发货依赖管家侧的一次性配置（把交付链接填进自动发货消息），不是本系统调用不存在的发货 API。
- 没有凭据时，知识包生成、导出、收入记账仍可用；上架只记 `skipped`。

### 替代方案（已排除）

- 抓网页或逆向闲管家接口上架：蓝图明确禁止，也有封号风险。
- 调用 `order/ship` 冒充虚拟发货：需要物流单号，知识包没有；会制造假物流。
- 自己发明一个「自动发货」内部接口并写成官方接口：属于编造未实现的接口。

### 不做

不在本步做收入看板与销售评分；不改现有评分；不改首页。

---

## ADR-057：收入看板这一期只记闲鱼收入

- **状态**：已采纳·已实施（2026-12-05）
- **日期**：2026-12-05
- **决策者**：项目所有者（授权按蓝图继续第 3 步）+ AI 协作
- **存放**：本文件

### 背景

蓝图第 6 节：这一期看板只记闲鱼每天的收入，AI 费用和其他开支先不放上来。

### 决策

1. **新表 `revenue_entries`。** 一条记录 = 一笔闲鱼收入；字段是本地日期、金额（分）、可选上架记录、可选订单号、备注。来源固定 `xianyu`。
2. **只记收入。** 不建成本表，不把 AI 费用或其他开支放进这一期看板。
3. **看板按天汇总。** `/admin/revenue` 显示今日、近 7 天、近 30 天、累计，以及最近 30 天的每日金额和最近记录。
4. **订单号防重。** 同一账号、同一来源、同一订单号只能入账一次；重复返回 `CONFLICT`。
5. **可归因到知识包。** 记账时可以选一条上架记录；选了才把收入算进那份知识包的销售反馈。
6. **权限不新开。** 查看沿用 `system:read`，记账沿用 `settings:write`。入口在「系统 → 收入看板」，首页不变。

### 后果

- 卖出后可以手动记一笔，也可以按天汇总录入。
- 没有订单号也能记；只是无法防重和归因。
- AI 成本与其它开支仍留在系统外。

### 替代方案（已排除）

- 自动从闲管家拉订单：公开资料没有可用的无物流订单归集路径，且需要额外订单权限；这一期先手动记账。
- 把成本也放上看板：蓝图明确这一期不放。

### 不做

不做成本管理、不做多平台收入、不改现有评分。

---

## ADR-058：销售反馈是独立维度，不改现有评分

- **状态**：已采纳·已实施（2026-12-05）
- **日期**：2026-12-05
- **决策者**：项目所有者（授权按蓝图继续第 4 步）+ AI 协作
- **存放**：本文件

### 背景

蓝图第 7 节：新增一个「卖得怎么样」的评分角度；卖不动可以降级或归档，但内容本身扎实、只是还没卖出去，不能仅因没卖出就判它不合格。现有个人资产打分规则仍然冻住。

### 决策

1. **新维度只作用于生成知识包。** 按最近 30 天归因成交计算 0–5 分：10 笔以上热卖、4–9 稳定、1–3 有成交、上架不足 14 天且无成交观察中、14 天以上无成交卖不动。
2. **不写 `objects.value_*`。** 不修改六维外库打分、五维内库打分、75 / 60 阈值与实践结算；也不写 `value_assessment_history`。
3. **只给建议，不自动动作。** 上架 30 天以上仍无成交时提示「可以考虑换标题、封面或价格，再归档」，但不自动降级、不自动归档。
4. **不把没卖出等同于内容不合格。** 页面文案明确写出这一点；销售反馈只是销售角度，不是内容质量结论。
5. **没有成交数据时不硬打分。** 未上架返回空值；上架不足 14 天返回「观察中」。

### 后果

- 生成知识包列表与详情页能看到销售反馈，但现有资产评分完全不受影响。
- 收入只有挂了上架记录才会归因到知识包；没挂的只进总收入。

### 替代方案（已排除）

- 把销售分塞进现有五维：违反「现有打分冻结」。
- 没卖出就自动降级：违反「不能仅因没卖出否定内容」。
- 用总收入代替单包成交：无法区分是哪份包卖得动。

### 不做

不自动改等级、不自动归档、不改首页、不升级 Next.js。

---

## ADR-059：暂不订购闲管家开放平台套餐，上架继续只记 skipped

- **状态**：已采纳（2026-12-05）
- **日期**：2026-12-05
- **决策者**：项目所有者
- **存放**：本文件

### 背景

2026-12-05 在闲管家完成注册并绑定真实闲鱼店铺（店铺「章鱼博士」，闲鱼号「埃怖柏科瑞」）。创建自研应用时，闲管家要求先订购开放平台套餐，页面提供 7 天免费试用与 ERP专业版 ¥118/年、铂金版 ¥198/年、高级版 ¥138/年。用户选择先不订购。

### 决策

1. **本轮不订购、不创建自研应用、不取 `app_id` / `app_secret`。** 不付款，也不点「同意自动续费」。
2. **不把免费试用当成默认授权。** 7 天试用也会生成订购关系；要用户明确同意才操作。
3. **系统行为不变。** 缺少凭据时，上架服务继续只写 `skipped` 与缺项，不发起网络请求，不伪造商品编号或发货。
4. **以后继续的起点不变。** 用户决定订购后再建自研应用、拿密钥，补店铺会员名、类目、公网图片与地区编码，再跑真实上架。

### 后果

- 真实上架仍未验证；交付链接、收入看板与销售反馈的代码保持现状。
- 店铺绑定本身不产生密钥，也不改变系统任何行为。

### 替代方案（已排除）

- 代用户付款或点自动续费：属于未经授权的支出。
- 用免费试用替用户做决定：仍是订购关系，需要用户同意。
- 绕过订购去猜接口或抓网页：违反 ADR-056 的官方接口边界。

### 不做

不购买套餐、不点自动续费、不用个人 Cookie、不抓网页、不升级 Next.js。

## ADR-060：闲鱼上架改走本机开源工具，不订购闲管家套餐

- 状态：已采纳（2026-12-06）
- 关联：ADR-056（官方接口上架）、ADR-059（暂不订购套餐）
- 覆盖范围：只覆盖「ADR-056 中闲鱼只走闲管家官方接口、不用个人 Cookie」这一条。ADR-056 的平台侧代码与 `skipped` 语义保持不变。

### 背景

闲管家创建自研应用前必须先订购开放平台套餐，用户明确选择不订购（ADR-059）。用户随后要求：不一定花钱、不一定走官方流程，先找成熟开源项目把上架与发货流程打通，且「不要自己造」。

### 决策

1. **采用开源项目 `zhinianboke/xianyu-auto-reply`（AGPL-3.0，8.5k stars）**，用 Docker Compose 跑在本机，只监听 `127.0.0.1`。它有商品发布、自动发货、自动回复、订单同步。
2. **登录方式**：用户本人用闲鱼 App 扫码授权，工具保存 Cookie；不索要账号密码，不导出 Cookie 到仓库或文档。
3. **上架方式**：调用该工具的对外的 `external/publish` 接口，走闲鱼网页 mtop 发布（普通卖家路径），`shipping_method=none`，不带运费。
4. **第一阶段只发一件**：知识包 `01M911F3M744Y8TB4RSV3CK3QR`，售价 8 元，用于验证「发布 → 付款 → 自动发货 → 打开交付页」整条链路。
5. **自动发货用文字卡券**，绑定商品 ID，买家付款后自动发送阅读链接；链接由本机静态页加公网隧道提供。
6. **平台侧代码不动**：`studio` 模块的上架逻辑仍只认闲管家；这次真实上架属于平台之外的手工操作，不写入平台 `listings` 表，也不改评分与知识库。

### 后果

- 第一件商品已真实发布（闲鱼商品 ID `1104693898130`，¥1，无需邮寄），自动发货卡券已绑定。首版 8 元的 `1103739387236` 仍留在平台，普通卖家接口无权限删除或下架，需人工处理。
- 平台不知道这次上架，收入看板需要手工记账；销售反馈暂时无法归因到这份知识包。这是已知缺口，不自行加功能补齐。
- 交付链接依赖 Cloudflare 临时隧道：进程重启就换地址，且今天出现过 429 限流。正式售卖前必须换成固定地址，或改为把正文直接放进发货消息。
- 该工具使用个人账号 Cookie 走网页接口，存在平台规则风险；用户已知情并选择这条路径。

### 替代方案（已排除）

- 订购闲管家套餐：用户明确不花钱。
- 自己写闲鱼浏览器自动化：用户明确「不要自己造」。
- 抓网页或批量采集：只做单件发布与发货，不采集。

### 不做

不改平台接口、不加平台新功能、不用其他平台的非官方入口、不把 Cookie 或密钥写进仓库。

## ADR-061：采用「对标 + 多角度 + 10 天复盘」的变现方法，剔除侵权与多账号轰炸

- 状态：已采纳（2026-12-06）
- 关联：ADR-060（开源工具上架）、`docs/21_MONETIZATION_PLAYBOOK.md`
- 范围：只指导人怎么卖，不改系统功能。

### 背景

用户提供了一份「爆款复制 + 多维分发 + 极致重复」的虚拟资料变现方法论。原文包含「复刻爆款并改排版规避版权」和「注册多个小号轰炸式发布」两条。

### 决策

1. **采用可验证的部分**：先做市场对标、一份内容切多个角度、固定节奏发布、10 天后按数据决定加码或停止。
2. **剔除侵权部分**：不下载、不复刻他人付费资料，只从对标中提取标题公式、描述骨架和价格带；内容一律由自己的内库资产生成，并保留「生成内容」标记。
3. **剔除多账号轰炸**：不注册小号做矩阵，不绑多个个人账号。
4. **平台发布仍由人工完成**：系统不代发笔记、不接非官方入口、不抓取平台数据。
5. **复盘口径**：曝光、想要/收藏、私信、成交四项；10 天为固定周期，无咨询即停止该主题。

### 后果

- 卖法有了统一指引，写进 `docs/21_MONETIZATION_PLAYBOOK.md`，后续上架文案按「三角度」准备。
- 不新增任何系统功能；收入看板与销售反馈口径不变。

### 替代方案（已排除）

- 照原文执行「复刻 + 改排版」：构成侵权，且与本项目「生成内容」的可信度冲突。
- 多账号矩阵：违反平台规则，也违背不绑多个个人账号的边界。

### 不做

不抄他人付费内容、不做小号矩阵、不自动发帖、不抓平台数据。

## ADR-062：上架与删除由本机工具执行，不留给人工

- 状态：已采纳（2026-12-06）
- 关联：ADR-060（开源工具）、ADR-061（变现方法）
- 补充：ADR-061 第 4 条「平台发布仍由人工」作废，以本条为准。

### 背景

用户明确要求：所有涉及人工的步骤都去掉，只给结果。此前 ADR-061 把「平台发布」留给了人工，实际执行中本机工具已经能完成发布；商品删除虽然官方接口对普通卖家无权限，但用本机浏览器的登录态可以完成。

### 决策

1. **发布、重发、改角度文案、删除旧商品，全部由本机工具执行**，人不再进入平台后台操作。
2. **人只保留两类动作**：闲鱼登录态失效时扫码一次；涉及花钱或授权时确认一次。
3. **系统仍不代发到第三方平台**（小红书、抖音等），也不绑多个个人账号。
4. 每次操作后把结果回填 `plan.md` 与 `docs/05_CHANGELOG.md`，人只看结论。

### 后果

- 操作步骤不再写进「人怎么用」，改写进本机工具流程。
- 删除等敏感操作会先在本地确认商品 ID，再执行，避免误删。
- 登录态过期会中断自动化，需要一次扫码；这是平台限制，无法绕过。

### 不做

不代发第三方平台笔记、不做多账号矩阵、不抓平台数据。

---

---

## ADR-063｜借鉴对标卖家的发货结构，但不照搬其商品与赠品

- 状态：已采纳（2026-12-06）
- 关联：ADR-061（只用自己的资产）、ADR-062（本机工具执行平台操作）

### 背景

用户给了一个对标商品（闲鱼 item `1083218678600`，卖家「小六杂货铺」，腾讯云 FDE 模拟题库带解析，¥5.40，132 人想要 / 3931 浏览 / 已卖 357 件），问三件事：能不能把这件商品上到自己的店、能不能照搬它的发货流程、能不能照搬它的赠品资源（Netflix 纪录片 100 部、高清壁纸、PC 游戏合集、街拍写真壁纸合集）。

### 决策

1. **不照搬商品内容。** 题库是他人的付费产品，且涉及认证考试，复制上架属于侵权，也会带来平台投诉与下架风险。
2. **不照搬赠品资源。** 纪录片、游戏、写真壁纸合集都是未授权复制品，转发即传播盗版；网盘链接本身也容易被清理。
3. **采用它的发货消息结构**（结构不是内容）：商品名称 / 领取方式（免登录网页）/ 温馨提示（虚拟内容不支持无理由退款）/ 备注 / 好评福利。
4. **「订单号」一项暂不做。** 开源工具的卡券文本不做变量替换（`card_delivery_service.get_card_content` 直接返回 `text_content`），要注入订单号必须改第三方源码，收益不足。
5. **福利只用自己的原创内容**：三角度上架文案模板，与交付页挂在同一地址下。
6. **只借鉴需求信号**：认证备考类有真实需求；真要做，自己写原创练习材料，不复制真题。

### 后果

- 交付消息从「一段链接」变成分区结构，买家一眼能看清拿到什么、能不能退、售后找谁。
- 福利是自家内容，不增加侵权面。
- 已知弱点：交付地址是 Cloudflare 临时隧道，重启会变，已发出的链接会失效。正式放量前要换固定地址。

### 不做

不复刻题库、不转发网盘资源、不改开源工具源码去注入订单号、不借用对方的商品标题和描述。

---

## ADR-067｜生成物回平台：人工入库、订单回写进模块、运营循环搬进仓库

- 状态：已采纳（2026-12-06）
- 关联：ADR-055（生成物隔离）、ADR-062（本机工具执行平台操作）、ADR-066（交付与经营模块）

### 背景

ADR-066 把「卖什么」补回了 `generated_packs`，但产品链上还有三段在仓库外：生成、发布、运营循环（订单回写 + 排名快照）。用户要求把这些收回来，且生成物要能真正成为知识库里的资产。

### 决策

1. **生成物入库是人工动作**：`promotePackToAsset`，一次一份。只写外库（`library=external`）、`source=ai_extracted`、`origin=self`，正文经 RAGFlow 写入并触发解析，正文里的「生成内容」标记原样保留。
2. **不送评分**：入库不触发六维 / 五维评估，也不改个人资产评分规则。生成物要成为内库资产，仍然只能走人工复核那条既有路径。
3. **一份包只入一次**：新表 `pack_asset_links`（迁移 `0024`）记录去向；RAGFlow 写失败就软删刚建的资产，包保持可重试。
4. **订单回写进模块**：`delivery/logic/order-sync.ts`。桥接配置走 `XIANYU_BRIDGE_BASE_URL` / `XIANYU_BRIDGE_TOKEN`，缺配置或工具没起就整轮跳过并返回原因；单条订单没有单号或金额为 0 计 `rejected`，不写半条记录；重复单靠 `external_order_id` 唯一索引去重。
5. **运营循环搬进仓库**：`scripts/ops-loop.mts` 每 10 分钟调用模块的 `syncOrders`，每天抓一次排名快照。业务规则在模块里，脚本只负责调度。旧的 `_tools/ops/agent.py` 停用。
6. **发布仍是本地桥接**：上架、改价、擦亮由本机开源工具执行，studio 的 `xianyu-butler` 在配置不全时记 `skipped`。这一期不把发布搬进平台，因为普通卖家没有可用的官方改价接口。

### 后果

- 平台是产品、订单与收入的唯一真相源；桥接断开只会让同步跳过，不会写错数。
- 生成物进入检索范围，但它们永远是外库 + AI 来源，不会被当成个人实践沉淀。
- 已知弱点：排名快照的商品清单写在脚本里，平台还没有自己的上架记录。

### 不做

不自动入库、不自动送评分、不把生成物标成「自实践」、不复制他人资料、不用非官方接口采集。

---

## ADR-066｜交付与经营独立成模块：渠道登记 + 本月收支

- 状态：已采纳（2026-12-06）
- 关联：ADR-057（收入看板只记收入）、ADR-060（本机工具上架）、ADR-064（运营闭环）、ADR-065（夸克交付）

### 背景

用户提出两件事：一是现在卖的东西应该来自知产工作台里的资产，直接导出即可，散落在仓库外的文档要收回平台；二是闲鱼只是第一个成交渠道，后面还会有别的渠道，需要一个「交付模块」管渠道与经营分析，并且要模块化。

查下来确认了一个真实断点：7 份已上架资料里，只有 1 份（第一版）在 `generated_packs`，其余 6 份由仓库外的 `_tools/gen_pack.py` 直接调模型生成，平台里没有记录。

### 决策

1. **新建 `src/modules/delivery/`**，只做两件事：登记渠道与交付方式、算本月收支。不发请求、不上架、不发消息。
2. **渠道是声明式登记**（`logic/channels.ts`）：闲鱼在用；小红书、抖音、自有站点计划中。加渠道改一个文件，不加表、不改接口。
3. **交付方式单独登记**：夸克网盘（在用）、聊天全文（备用）、邮件（计划）。渠道与介质多对多，不混成一个概念。
4. **新增 `operating_costs` 表**（迁移 `0023`），只记这一期实际花出去的钱，分类：模型调用 / 网盘与存储 / 工具订阅 / 其他。
5. **收入口径不变**：经营分析只读 `revenue_entries`，与收入看板同源同数；`ADR-057` 的「收入看板不放开支」继续有效，开支只出现在 `/admin/delivery`。
6. **没成交时不瞎给数**：本月无成交时，「还差几单够本 / 还差几单到目标」一律给 `null`，不给 0。
7. **7 份已售资料回填平台**：6 份补建需求主题（`manual` / 已通过）后写入 `generated_packs`，第一版之外另存一条「第二版」；平台从此是产品源，导出仍走既有 `/api/admin/generated-packs/{id}/export`。
8. **月目标写在常量里**：`src/lib/delivery.ts` 的 `DELIVERY_MONTHLY_TARGET_FEN = 100000`。

### 后果

- 页面在「系统 → 交付与经营」，首页左侧四项与右侧三张卡不变。
- 成本与收入分表存放，各自可删可改；收入看板不会因为记账多出支出行。
- 已知弱点：渠道登记表是代码里的常量，不是数据库配置，改渠道要发版；这一期接受，因为只有一个真实渠道。

### 不做

不做自动上架、不做自动发消息、不把成本并进收入看板、不用非官方接口或 Cookie 采集、不因为没卖出就改动资产评分。

---

## ADR-065｜交付改回网盘链接：夸克永久分享 + PDF

- 状态：已采纳（2026-12-06）
- 关联：ADR-063（发货结构）、ADR-064（运营闭环）

### 背景

ADR-063 时期望的交付页地址是 Cloudflare 临时隧道，重启即变；百度网盘上传因空间不足失败；最后退化成「聊天里直接发全文」。实测全文有 800 字以上，粘贴到闲鱼聊天里排版全乱、手机端要滑很久，买家体验差。

### 决策

1. **交付介质换成夸克网盘永久分享。** 文件夹「知识包资料（7份PDF）」内含 1 份说明 + 7 份 PDF，永久有效，提取码 `1aJW`，链接 `https://pan.quark.cn/s/fb709f9c7b04`。
2. **资料同时出 PDF。** Markdown 在手机上不渲染，PDF 可直接预览；渲染脚本 `_tools/mkdelivery.py`，用本机 Chrome 无头打印，不引入新依赖、不花钱。
3. **卡券文本按 ADR-063 的五段结构重写**，领取方式写成「链接 + 提取码 + 本次对应文件名」三步。
4. **七个商品共用一个文件夹**，靠"对应文件名"区分买了哪份；把其余六份当顺带赠品，不单独做七条链接。
5. **不改进程内代码。** 换介质只改卡券文本，平台侧零改动。

### 后果

- 链接不依赖本机服务，电脑关机也有效。
- 单点风险：文件夹被改名、删除或清理，七张卡券要一起改。
- 买家需要夸克账号才能保存/下载（游客能看到提取页，转存要登录），这是夸克本身的限制。
- 夸克文件管理页曾弹「账号涉嫌违规已被封禁，暂时无法使用该功能」，但分享创建成功、游客页正常显示「JC\*ero 向你分享了1个文件」并要提取码，按可用处理；再出现打不开立刻换盘或退回文字。

### 不做

不按订单生成独立链接、不改开源工具源码做变量注入、不复制他人网盘资源、不承诺网盘长期可用。

---

## ADR-064｜运营闭环脚本与每日擦亮，第一目标定为收支平衡

- 状态：已采纳（2026-12-06）
- 关联：ADR-057（收入看板只记闲鱼收入）、ADR-061（多角度投放）、ADR-062（本机工具执行平台操作）

### 背景

用户把「达到收支平衡」定为本轮第一目标，并要求不再手工参与。此前系统能生成、能发布，但不能自己回答三个问题：卖出去没有、钱记了没有、有没有人看得到。

### 决策

1. **运营闭环脚本放在本机 `D:/projects/_tools/ops/`，不进仓库。** 每 10 分钟同步一次开源工具的订单，新订单写平台 `revenue_entries`（按订单号去重），并每天存一次搜索排名快照。
2. **成本单独记 `ops/ledger.json`，不写进平台收入看板。** 看板仍只记闲鱼收入（ADR-057）；收支平衡由脚本比对两侧得出。
3. **标题按买家常搜词改写，必要时重新发布。** 普通卖家不能编辑已发布的平台商品，改标题等于「发新品 + 删旧品」；旧品浏览与「想要」会归零，所以只在标题明显不匹配需求时做。
4. **开启每日自动擦亮。** `mtop.taobao.idle.item.polish` 对普通卖家用得了，一天一次免费曝光，由调度器执行。

### 后果

- 收入、成本、曝光三件事都有机器记录，人只看结论。
- 重新发布有代价：商品 ID 变、历史数据清零、卡券要重新绑定。
- 快照依赖搜索接口，接口限流时当天数据会缺；缺数据不影响收入记账。

### 不做

不刷单、不买流量、不多账号矩阵、不复刻他人内容换销量。

---

## ADR-068｜自媒体运营独立成模块：平台中控 + 本机桥接 + 自动发布开关

- 状态：已采纳（2026-12-06）
- 关联：ADR-004（模块边界）、ADR-050（只读 agent-tools）、ADR-062（本机工具执行平台操作）、ADR-067（运营循环搬进仓库）、ADR-069（发布账号边界与需求自动审核）

### 背景

用户把整体流程拆成四步：抓需求 → 资产工作台 → 交付 / 自媒体运营。第三、第四步是**并列分支**，不是先后关系。此前系统只覆盖到闲鱼交付，没有承接图文 / 视频内容的排期、发布、数据和线索回收。

用户还明确：日常加班很忙，流程不能依赖他每天点发布；人工操作是「锦上添花」，不是闭环的前提。

### 决策

1. **新增 `media` 模块，边界按乐高原则自包含。** 页面 `/admin/media`，入口在「系统」里；工作台概览加一张「今日运营」卡，只读展示今日发布、阅读、互动、待处理线索。首页现有入口不动。
2. **平台只做中控。** 存期（`media_episodes`）、各平台文案（`media_copies`）、数据（`media_metrics`）、线索（`media_leads`）与设置（`media_settings`）；不存账号密码，不存 Cookie。
3. **执行放本机桥接。** `scripts/media-bridge.mts` 监听 `127.0.0.1:9400`，Bearer token 鉴权。小红书用 ego lite 的 `media-publish` TaskSpace 模拟人工操作；公众号用官方 `material/add_material` + `draft/add` + `freepublish/submit`。桥接不可用时自动模式退回 `manual`，平台照常可用（本地桥接可降级）。
4. **自动发布是显式开关。** 设置 `publishMode: "manual" | "auto"`，自动模式再按平台每日上限（1–20）限流；失败只记 `failed`，不伪造成功。账号风险由用户在知情下承担。
5. **平台范围第一刀只做图文。** 小红书、公众号为 `active`；抖音、视频号为 `planned`，只登记不发布，等视频链路单独验收。
6. **数据与收入分开。** 阅读 / 点赞 / 评论 / 涨粉只进 `media_metrics` 和「今日运营」，不写 `revenue_entries`；收入看板口径仍按 ADR-057。
7. **运营循环合并。** `scripts/ops-loop.mts` 每 10 分钟跑订单同步、需求收集、自媒体 tick（自动审核 + 到期发布）、每日排名快照，结果写 `data/ops/status.json`。

### 后果

- 资产工作台的产物有两条并列去路，均可自动推进。
- 小红书发布依赖本机 Chrome / ego lite 环境；公众号依赖官方 AppID / AppSecret。缺任何一项只降级，不阻塞其他功能。
- 自动发布有平台风控风险，用户已明确知情；开关可随时关回 `manual`。
- 视频平台尚未打通，不要对外宣称已支持。

### 不做

不存平台密码或 Cookie；不绕过平台风控；不做多账号矩阵；不把阅读数据混进收入看板；不在本轮做抖音 / 视频号自动发布。

---

## ADR-069｜发布用现有个人账号走本机桥接；需求改为规则自动通过 + 留痕 + 可撤回

- 状态：已采纳（2026-12-06）
- 关联：ADR-068（自媒体运营模块）、ADR-054（需求主题）、ADR-055～058（生成与交付）、ADR-057（收入口径）

### 背景

原蓝图规定「不绑个人账号、不用 Cookie、未审核需求不能算确认需求」。用户 2026-12-06 明确要求：

- 发布可以直接用现有个人账号（小红书、公众号等），因为再注册新号没有内容积累，也不现实。
- 国内平台也要能自动点发布，不能每天等人操作；账号风险用户自己实操过，愿意承担。
- 需求审核也不能卡在人工，否则整条环会断。

### 决策

1. **规则分侧：采集与发布分开。**
   - 采集侧：仍然不绑个人账号、不用 Cookie 抓、不做整站爬虫，只用官方接口或公开订阅。
   - 发布侧：允许通过本机桥接使用用户现有个人账号，但账号登录态只存在本机浏览器（ego lite 的专用 `media-publish` Space），平台仓库与数据库不存密码、不存 Cookie、不存会话令牌。
2. **首发平台与形式**：小红书（图文）、公众号（图文）先行；抖音（视频）、视频号（视频）登记为后续。
3. **发布模式**：默认 `manual`；用户可切 `auto`。自动模式按平台每日上限限流，桥接失败只记失败，可重试、可暂停、可随时关回手动。
4. **需求自动通过**：新增 `demand_auto_review_settings`。只有同时满足以下条件的待审核题目才自动通过：
   - 来源渠道在白名单内；
   - 命中关键词（关键词为空则不限制）；
   - 与已通过 / 已拒绝题目去重后不重复；
   - 没超过每日自动通过上限。
5. **留痕与撤回**：通过备注固定写「自动通过：命中规则」，审计动作 `demand.topic.auto_review`；设置变更审计 `demand.auto_review.settings`；撤回审计 `demand.topic.auto_review.revoke`。只有备注以「自动通过」开头的条目能撤回成待审核。
6. **不放松的边界**：自动通过只解决「需求算不算确认」，不改变生成物待遇——生成内容仍带「生成内容」标记，不自动打分、不自动写进内库；线索只留题目文字，不记评论者身份。

### 后果

- 闭环不再卡在「等人点通过」和「等人点发布」。
- 平台仓库即使被完整读取，也拿不到任何平台账号凭据；换机需要重新在本机登录一次。
- 自动审核可能放过低质量需求；靠关键词、每日上限、去重和撤回控制，不追求零误判。
- 自动发布可能触发平台风控；用户可以随时切回 `manual`，历史记录保留。

### 不做

不在平台数据库存密码 / Cookie / 会话；不把自动通过当成「需求已验证」；不因自动通过而自动生成、自动打分或自动入库；不用个人账号做采集。

---

## ADR-070｜公众号没有官方接口时改走页面填写，最后一击留给人（P0-1）

- 状态：已采纳（2026-12-06）
- 关联：ADR-068（自媒体模块）、ADR-069（发布账号边界）、`docs/22_TODO.md` P0-1 / U1

### 背景

个人订阅号一般没有发布 API 权限；官方 `freepublish/submit` 需要认证公众号、AppID / AppSecret 和 IP 白名单，成功也只返回 `publish_id`，不立刻给文章 URL。桥接原来在缺凭据时只返回 `manual`，实际上仍要人从空编辑器开始写，P0-1 没有真正减少操作。

### 决策

1. **公众号分支按凭据分流。** 配了 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 走官方 API；没配就用 ego lite 在用户已登录的 `mp.weixin.qq.com` 里新建文章。
2. **页面填写只做三件事。** 标题、正文、封面。正文按 Markdown 转 HTML 后粘贴，保留标题 / 列表 / 段落；任务列表 `- [ ]` 渲染成 `□`，不把原始记号带进正文。封面优先按文件名复用公众号图片库里的已有图片，缺了才上传，避免重复堆积。
3. **本阶段不自动点「发表」。** 即使工单带 `autoClick: true`，也停在发表按钮前，返回 `manual: true` 和 `externalUrl: null`。真实发表由使用者在页面里完成，之后在 `/admin/media` 点「登记已发布」并回填链接。平台和桥接都不写假 URL。
4. **复用专用 TaskSpace。** 页面填写固定在 `media-publish`；公众号发布、小红书发布和一次性登录都按 `agent` / `agentDelegatedToUser` 解析空间，必要时先取回控制。上一次公众号编辑页还没处理完时，桥接交还控制并拒绝覆盖，避免把未发表的草稿冲掉。
5. **官方 API 可用时行为不变。** 仍是素材上传 + 草稿 + 提交；页面填写只是缺凭据时的降级路径。

### 后果

- 个人订阅号从「从零写一篇」变成「检查一眼再点发表」；真正的最后一击仍需人在场。
- 公众号文案状态会停在 `manual`，直到人发表并回填 URL；`externalUrl` 为空是正常状态，不是失败。
- 页面结构依赖公众号后台，改版时需要更新选择器；失败只记 `failed` 或 `manual`，不伪造成功。

### 不做

不替用户点发表；不保存 Cookie 或登录态到平台；不读取或上传用户其它草稿；不绕过平台风控。

---

## ADR-071｜一期选目标平台，一次生成并排队（P0-2 统一分发）

- 状态：已采纳（2026-12-06）
- 关联：ADR-068（自媒体模块）、ADR-069（发布边界）、`docs/22_TODO.md` P0-2、`docs/20_FOLLOWUP_BLUEPRINT.md` 第 10 节

### 背景

自媒体模块已经能按平台生成文案，但操作顺序仍是「起期 → 逐平台生成 → 逐条发布」。使用者要让一份资产同时发到小红书和公众号时，需要记住每个平台都点一次；排期只是期上的一个时间字段，文案没有「排队」状态，页面也看不出哪些平台真的在队列里。

### 决策

1. **目标平台在起期时选。** `/admin/media` 的「起一期」增加目标平台勾选，当前只列已接入的图文平台（小红书、公众号）。提交后服务端先建期，再按所选平台一次生成文案。
2. **文案就是队列。** 每期每个目标平台一条 `media_copies`；不新增排期表。选了平台但没生成文案，就不在队列里。
3. **排期决定初始状态。** 期带 `publishAt` 时，新文案进 `queued`、期进 `scheduled`；没有排期时文案为 `draft`、期为 `ready`。手动点「发布」把文案转成 `manual` / `published`；运营循环 auto 调度按 `publishAt` 到期取 `ready` / `scheduled` 的期发布。
4. **重新生成沿用已有平台。** `prepare` 不带 `platforms` 时，只刷新这一期已有文案的平台；一条文案都没有时才用全部已接入图文平台。目标平台只接受已接入的图文平台，空数组或抖音 / 视频号返回 400，不静默跳过。
5. **不补建、不删除。** 改小目标平台不会删掉已有文案；改大时由人重新勾选生成。已改过或已发布的文案不被刷新覆盖。

### 后果

- 一条资产到多平台从多次点击变成一次提交；排期后能在页面上看到「排队中 / 已排期」。
- 统一分发仍然只做图文：抖音、视频号保持 `planned`，不会因为勾选就发布。
- 队列存在 `media_copies` 里，桥接和运营循环不需要新的接口或状态表。

### 不做

不新增平台、不做视频、不做多账号矩阵；不自动给生成内容打分或写进知识库；不改首页入口和收入看板口径；不删除旧文案来「对齐」目标平台。

---

## ADR-072｜公众号正文按真人语气与视觉排版生成（P0-1 内容质量）

- 状态：已采纳（2026-12-06）
- 关联：ADR-068（自媒体模块）、ADR-070（公众号页面填写）、`docs/22_TODO.md` U1 / P0-1

### 背景

P0-1 页面填写跑通后，公众号正文仍是知识包原稿的逐字复制：全篇黑白纯文字，段落和清单来自生成知识包的结构，读起来像说明书。使用者反馈两点：纯文字读不下去；AI 味太重。问题不只在某一篇，而在生成侧没有公众号这一层。

### 决策

1. **公众号正文单独生成，不直接复制期正文。** 新增 `wechat-article.ts`：把草稿交给已配置的模型，按「去 AI 味」规则改写。规则要求保留每一步、每条自查项和每个数字，不编造数量、案例、经历或面试细节；不写「不是…而是…」对仗、三连排比、总结式结尾和破折号。
2. **生成失败退回原稿，不阻塞发布。** 没配模型、超时、HTTP 失败或两次检查不合格时，正文退回这一期原稿；复制照常生成，发布照常走。模型输出先做结构检查：步骤数、自查项数不能少，长度、套话和破折号不能出现。
3. **排版与内容分开。** 新增 `wechat-html.ts` 统一把 Markdown 渲染成内联样式 HTML：`##` 渲染成带橙色左条的标题，`### 第 N 步｜...` 渲染成橙色步骤徽标，`>` 渲染成浅橙引用框，`- [ ]` 渲染成 `□` / `■`，`---` 渲染成 `· · ·`。生成侧只负责 Markdown 结构，视觉样式不受模型发挥影响。
4. **只对公众号生效。** 小红书仍按平台规则截断、去 Markdown、抽标签；不改小红书文案和已发布内容。
5. **只刷新草稿。** 已改过、已排期（`queued`）、已发布或 `manual` 的文案不重新生成；`prepareCopies` 变成异步，是因为公众号正文要先等一次模型调用，事务仍只包数据库写入。

### 后果

- 以后从 `/admin/media` 新起一期时，公众号文案自动按新风格生成；小红书不受影响。
- 模型不可用时退回原稿，文章仍然可发，只是退回旧版式的内容。
- 公众号编辑器会删掉空 `span`，勾选框必须输出字符而不是画空盒子；`markdownToWechatHtml` 已经按这个约束实现。
- 当前这一期「应届生转行简历初筛通过法」已重新生成并复填同一篇编辑页（p6），状态仍为 `manual`，没有点发表、没有写假链接。

### 不做

不自动点「发表」；不生成或上传新配图，只使用已有封面；不把公众号正文写回知识包或资产；不改评分、首页与收入口径；不为每篇新建草稿页，改稿复用原编辑页，避免同名草稿堆积。

---

## ADR-073｜公众号正文去装饰方框、压减少量标题、剪贴板只放纯 HTML（P0-1 再改）

- 状态：已采纳（2026-12-07）
- 关联：ADR-070（公众号页面填写）、ADR-072（真人语气与视觉排版）、`docs/22_TODO.md` U1 / P0-1

### 背景

ADR-072 的排版有三处使用者不接受：正文里的 `□` / `■` 勾选框和方块圆点没有意义；全篇 5 个色条标题、6 个步骤徽标，为了分节而分节；p6 里还能看到 Markdown 记号，使用者点编辑器里的「替换格式」后正文被清空，只剩「从这里开始写正文」。复现后确认，浮层是公众号编辑器自带的 `.md-chip-wrap`，触发源是 ego 粘贴时放进剪贴板的 `text/plain` 仍是原始 Markdown。

### 决策

1. **正文最多 2 个色条小标题。** 多出来的二级标题和所有三级以下标题不再单独成行，改成下一段的段首粗体，让内容按自然段落往下走。
2. **不画装饰方框。** 列表、自查项、引用块、分隔线都不输出圆点、方块、底色或分隔符；`□` / `■` / `▪` 全部去掉。
3. **生成侧同步收紧。** 公众号提示词要求最多 2 个 `##`、不要 `###`、步骤用「第 1 步，……」写在段落开头、自查项写成一段、不要列表 / 复选框 / 引用块 / 分隔线。检查项增加：小标题超过 2 个、`###`、`[ ]`、方块字符、步骤或自查缺失、步骤行数字丢失都会触发重写。
4. **剪贴板只放干净内容。** 桥接粘贴固定用 `{ text: markdownToWechatPlainText(body), html: markdownToWechatHtml(body) }`。纯文本回退去掉标题号、加粗号、列表号、复选框与方块字符；粘完校验正文无 Markdown 残留、`.md-chip-wrap` 不可见，不合格返回失败。
5. **改稿复用原编辑页。** 这一期继续复用 ego lite `media-publish` 的 p6，不新建同名草稿；仍然不点发表、不写假链接。

### 后果

- 公众号正文从「标题 + 清单式排版」变成「自然段 + 最多两个重点」，勾选框和引用框不再出现。
- 使用者不会再看到「检测到 Markdown 语法 / 替换格式」，也就不会因为点它而清空正文。
- 官方 API 分支与页面填写共用同一份渲染；小红书文案不受影响。
- 当前这一期已重新生成并复填 p6：820 字、2 个小标题、0 个 h3、0 个方框；点进正文敲字后内容与发表按钮都在。状态仍为 `manual`。

### 不做

不自动点「发表」；不删除草稿；不新建同名编辑页；不改小红书文案、评分、首页入口与收入口径；不把公众号正文写回知识包或资产。

---

## ADR-074｜评论收件箱 v1：粘贴导入 + 只读读自己作品下的评论（P0-4）

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（自媒体模块）、ADR-069（发布边界）、`docs/22_TODO.md` P0-4、`docs/20_FOLLOWUP_BLUEPRINT.md` 第 3 / 10 节

### 背景

线索箱和「转需求主题」已经存在，但评论只能一条一条手写；使用者反馈真实评论量大，逐条粘贴不现实。2026-12-06 使用者拍板：允许本机桥接用他自己的登录态，只读读取**他自己作品下**的评论。原有「采集侧不绑个人账号、不用 Cookie」的边界不能整体放开，所以需要把这条路径写成明确的、可关闭的例外。

### 决策

1. **粘贴 / 批量导入先做。** `/admin/media` 的线索表单改成多行粘贴，一行一条；入库前去掉账号、邮箱、@ 与链接；重复行跳过并计数。可选「导入后直接转成需求主题」，转出的仍是 `pending`，照常走 demand 审核，不直接进知识库。
2. **只读读取自己作品下的评论。** 运营循环每天最多自动跑一次；只把当前账号 `published` 且有公开链接的小红书文案交给本机桥接；桥接在已有的 `media-publish` Space 里打开这些链接，滚动页面读取可见评论文字。只读：不回复、不点赞、不关注、不发私信，不点任何互动按钮。
3. **单次与失败都有上限。** 每次最多 5 条作品、50 条评论；桥接在作品之间至少等 2.5 秒。失败后 30 分钟内不自动重试；当天已成功或已记过「跳过」时，自动循环不再跑。页面上的「立即读一次」可手动强制重试，但仍受开关约束。
4. **不落 Cookie / 凭据。** 登录态只留在本机 ego lite；平台数据库只存线索文字、来源作品链接与一轮采集的计数，不存评论原文包、评论者身份、Cookie 或桥接原始响应。桥接返回的消息也会先去掉账号与链接再落库。
5. **不可用就降级。** 开关关闭、没有可读作品、桥接没起、登录态失效、页面打不开都记 `skipped`；桥接返回失败或抛错记 `failed`。接口返回 200 和可读原因，不报 500，不伪造成功。使用者可以继续用手动粘贴。
6. **接入现有链路，不建平行体系。** 评论仍写 `media_leads`，渠道标 `xiaohongshu`，来源链接写作品公开链接；转需求仍调用原来的 `convertLeadToDemand`。新增的 `media_comment_syncs` 只记录每轮采集的状态与计数，不存评论内容。
7. **开关默认关闭。** `media_settings.comments_enabled` 默认 0；使用者在运营规则里明确打开后才会读账号。这与发布模式「auto 是主动承担风险的选择」保持一致。

### 后果

- 评论从两条路进线索箱：手动粘贴（始终可用）与本机桥接只读读取（需要登录态与开关）。
- 读取结果不自动转需求，避免把大量闲聊直接灌进需求队列；使用者在线索箱里逐条转。
- 桥接只接受 `www.xiaohongshu.com` / `xiaohongshu.com` 的 `/explore/`、`/discovery/item/` 链接，不能当通用浏览器使用。
- 平台改版或登录失效时，读取会退化成 `skipped`，粘贴导入不受影响。
- 真实读取尚未在登录态下实测；需要使用者保持 ego lite 登录并点一次「立即读一次」验证。

### 不做

不回复、不点赞、不关注、不发私信；不读别人账号或公开笔记；不接非官方接口、不用 Cookie 文件、不做整站爬虫；不新增平台；不做评论聚类、自动回复或需求评分（P2）；不改评分、首页入口、收入口径与现有发布行为。

---

## ADR-075｜公众号默认一张流程图 + 至少一张配图，图片走编辑器本地上传（P0-1 第三轮）

- 状态：已采纳（2026-12-07）
- 关联：ADR-070（公众号页面填写）、ADR-072（真人语气与视觉排版）、ADR-073（去方框 / 少标题 / 剪贴板纯文本）、`docs/22_TODO.md` U1 / P0-1

### 背景

ADR-072 / ADR-073 之后，公众号正文已经是自然段和少量小标题，但仍然是纯文字，读者在手机上看到的是连续几屏白纸黑字。使用者要求：至少一张 6 步流程图，再加 1–2 张重点图；风格与封面一致；优先复用现有图片流水线；不接外部服务或付费接口；正文围绕图片重新分段；并把「每篇默认一张流程图 + 至少一张配图」写进生成规则。

### 决策

1. **生成侧默认配图。** 公众号提示词要求每篇至少 2 张图：1 张 6 步流程图放在开头步骤介绍之后，1 张关键数据或提醒卡放在自查之前。模型没写时，`ensureWechatImageDirectives` 自动补 `{{flow}}` / `{{data}}` 占位；已有两张图的正文不重复添加。模型失败退回原稿时同样补占位，不因为没配图阻塞发布。
2. **图片沿用本机 HTML → PNG 流水线。** 新增 `data/ops/media-assets/build-wechat-visuals.mjs`，用 Chrome headless 把 1080px 的 HTML 截成 PNG；配色、圆角、页脚与封面一致（深蓝底、橙色强调、`JCzero · 简历与求职`）。不调用外部图片服务、不接付费 API、不生成假数据。
3. **正文用图片占位，不在文本里留占位词。** 图片单独一行写 `![图里讲什么]({{flow}})`、`{{data}}` 或 `{{quote}}`。渲染器只给 `http(s)` 图片输出 `<img>`，占位交给发布侧；纯文本回退会删掉整行图片指令，避免剪贴板里出现 `![`。
4. **按块填写编辑器。** 桥接把正文拆成文本段和图片段：文本段用干净的 `text/plain` + 内联样式 HTML 粘贴；图片段走公众号编辑器自己的「图片 → 本地上传」，在弹窗里选图后点「确定」，插图落在当前光标处。严格按正文顺序处理，不把占位词写进正文。某张占位没有对应本地图片时，桥接停在 `manual` 并说明缺哪张，不插破图。
5. **插图后必须校验。** 正文字数、标题、小标题数、Markdown 残留、`.md-chip-wrap`、封面预览、正文图片数量（必须等于占位数量）、「发表」按钮是否可见且可点，都进 `filled` 结果；图片少了、有残留或找不到发表按钮都返回可读原因。
6. **继续复用 p6。** 这一期仍在 `media-publish` 的 p6 里清空正文后重填，不新建同名草稿；不点发表、不写假链接、不删除草稿。

### 后果

- 这一期正文 840 个可见字符（编辑器显示 834 字），3 张图：流程图 1080×1620、提醒卡 1080×1080、数据卡 1080×1080；正文 2 个小标题，无 Markdown 残留，封面沿用 `resume-cover-v2.png`。
- p6 里 3 张图都是编辑器上传后的 `mmbiz.qpic.cn` 地址，不是外链；点进正文敲字后内容与「发表」按钮都在，状态仍为 `manual`。
- 图片生成只依赖本机 Chrome，不需要新的账号、密钥或网络服务；换机器时要确认 Chrome 路径，或者改 `build-wechat-visuals.mjs` 里的 `chrome` 常量。
- 官方 API 分支仍只把第一张图当封面；正文多图目前只保证页面填写路径。

### 不做

不自动点「发表」；不新建同名草稿、不删除草稿；不接外部图片生成服务、不购买图库；不改小红书文案、评分、首页入口与收入口径；不把图片或正文写回知识包 / 资产。

---

## ADR-076｜公众号接入合集：文案默认归集，发布工单带合集名

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（自媒体运营与合集模型）、ADR-070（公众号页面填写）、ADR-075（公众号配图）、`docs/22_TODO.md` U1 / P0-1

### 背景

内容多起来以后，小红书和公众号都需要合集做内容管理。平台侧原本只有小红书在用 `media_collections`；公众号文案虽然有 `collection_id` 字段，但页面上没有公众号合集可选，生成和发布也不会自动归集。公众号编辑器支持「合集」，个人订阅号没有发布 API，所以合集只能由桥接在页面里填写，不能写进官方 API 请求。

### 决策

1. **复用已有合集模型，不新增表。** 合集仍存 `media_collections`，平台为 `wechat_mp`；文案与合集的关联仍是 `media_copies.collection_id`。页面已有的「图片 / 合集」列按平台过滤，公众号合集建好后即可选择；不新增 `media_episodes.collection_id`，避免跨平台语义冲突。
2. **新文案默认归集，但有边界。** `prepareCopies` 建公众号文案时，先取同一期其它平台文案已经挂的合集名，在公众号找同名合集；没有同名且该平台只有一个合集时用它；有多个合集又没有同名的不猜，留给人选。小红书仍由人手动选择，不自动归集。
3. **发布时补一次，保证旧文案也能归集。** 发布前若公众号文案没有合集链接，而该平台只有一个合集，就把这个合集写回 `media_copies.collection_id`，再随工单下发；多个合集且没有链接时不猜。所有平台的工单都带 `collectionId` / `collectionName` / `collectionDescription`，目前只有公众号页面填写会使用。
4. **桥接在编辑器里选中或新建合集。** 标题、正文、正文图片、封面填好后，点右侧「合集」区域打开选择框，按名称选中同名合集并确认；没有同名合集时点「创建新合集」，在新标签页填名称和简介、点「发布」，关闭新标签页后重新打开选择框再选。最后核对右侧行内确实出现合集名。没选上、没有权限或页面结构变化时返回 `manual` 并说明原因，不硬造成功、不点发表。
5. **发布登记记录合集。** `markCopyPublished` 的审计详情写入 `collectionId` 与 `collectionName`，以后按合集回看这篇属于哪条内容线；平台合集 ID 暂不落库，因为编辑页 DOM 里拿不到稳定 ID。
6. **真实库先跑通一期。** 已创建公众号合集「简历与求职」（与小红书同名），并把本期公众号文案挂上去；p6 编辑器显示「合集 简历与求职」，标题、正文、3 张图、封面和发表按钮都在，未点发表、未新建同名草稿。

### 后果

- 公众号与小红书可以用同名合集形成同一条内容线，但不是同一条平台记录：两个平台各有一行 `media_collections`，同名由生成侧匹配，不共享平台 ID。
- 以后每篇公众号默认加入对应合集：新文案按本期同名合集或唯一合集归集，旧文案在发布前补写；多个合集并存时需要人在页面上选。
- 桥接创建合集依赖公众号后台「创建新合集」新开标签页；如果页面改成同页弹窗或接口，创建路径会失败并返回 `manual`，选择已有合集不受影响。
- 合集权限已在真实账号验证：公众号后台已有可用合集，能创建并选中；实名与头像等账号设置是另一件事，不阻塞合集选择。

### 不做

不新增迁移或合集表；不把公众号合集写进图片、评分、首页入口或收入口径；不自动点发表；不在多个合集之间猜；不伪造平台合集 ID；不改小红书既有合集行为。

---

## ADR-080｜线索可按规则自动转成待审核需求（默认关闭）

- 状态：已采纳（2026-12-07）
- 关联：ADR-074（评论收件箱与只读评论）、ADR-069（需求规则自动通过）、ADR-079（已通过需求每日自动装配）、`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 5b 项、`docs/modules/demand.md`、`docs/modules/media.md`

### 背景

审计第 5b 项指出：评论与粘贴导入已经能进线索箱，但每一条都要人点「转成需求」，人不在时线索只堆积。ADR-074 当时明确写「读取结果不自动转需求」，理由是避免闲聊灌入需求池。主人 2026-12-07 拍板允许收紧这一条：可以按规则自动转，但必须默认关闭、不自动审核通过、可回溯、可去重。ADR-074 的其余边界（不自动采集、不存评论者身份、只读自己作品等）不变。

### 决策

1. **只收紧一条旧限制。** ADR-074 后果里的「读取结果不自动转需求」由本 ADR 显式收紧，且只适用于本 ADR 定义的、默认关闭的线索转需求路径；ADR-074 原文不删除、不改写，其余规定全部不变。
2. **默认关闭的显式开关。** `media_settings` 新增 `lead_auto_demand`（页面字段 `leadAutoDemand`），默认 `0`；入口沿用 `/admin/media` 的「运营规则」，可随时开回。关闭时不读候选、不写业务表，行为与以前完全一致。
3. **只处理合格的新线索。** 线索写入后同步判断：NFKC 规范化并收敛空白后，去掉空白、标点与符号的有效字符至少 8 个；纯表情、纯链接、过短文本直接忽略。此处只判断整句，不做关键词白名单，也不读取评论者身份。
4. **标题用规范化摘要。** 需求题目取线索文本的规范化摘要：去首尾标点、最多 80 字；不拼接渠道、账号或评论者信息。线索原文仍留在 `media_leads`。
5. **来源与回溯。** 自动转出的需求写 `demand_topics.channel = 'lead'`，`source_topic_id = 'lead:<leadId>'`；同一线索回填 `media_leads.demand_topic_id` 并转 `converted`。以后可从需求反查原线索；`demand_topics` 的渠道约束增加 `lead`。
6. **7 天同指纹去重。** 指纹与自动装配同口径：`NFKC + 小写 + 去空白与标点`。近 7 天内已有同指纹需求主题（`pending` / `approved` / `rejected` 都算，人工创建的也算）就跳过，不重复建。
7. **每天最多 3 条。** 按本机本地日历切天；当天自动创建达到 3 条后，后续合格线索不再创建，记 `skipped`。上限是常量，不开放页面配置。
8. **可回溯的运行记录。** 新增 `media_lead_demand_runs`：`created` 记录关联的 lead 与 demand；重复、超限等原因写 `skipped` 与截断原因。审计动作 `media.lead.auto_demand`，只记状态、指纹、关联 id 与原因，不记评论原文。
9. **只创建 pending，不自动通过。** 自动转出的需求不被送入自动审核；自动审核的渠道白名单仍只提供 `manual` / `douyin` / `x`。审批仍由使用者或既有审核流程负责。
10. **接入现有链路，不新增长轮询。** 在粘贴 / 批量导入、评论采集、单条新增线索写入后同步调用；不新增后台定时任务，也不改变运营循环节奏。

### 后果

- 开关打开后，合格线索会直接进入待审核队列，减少「人不在就断」的积压；关闭后与 ADR-074 行为一致。
- 自动转出的题目仍是 pending，不会自动生成知识包、不会自动装配、不会自动发布、不打分、不进内库。
- 闲聊或短评论仍会进线索箱，但不会自动变成需求；需要时可人工转。
- 每天最多 3 条，避免一次导入把需求池灌满；超出部分保留在线索箱，第二天或人工处理。
- 来源渠道从「自己写的」细分为「线索」，页面能直接看出这条需求来自评论区或粘贴导入。

### 不做

不自动审核通过、不自动装配、不自动生成知识包、不自动发布；不读取或保存评论者身份；不扩大到别人账号或公开笔记；不新增平台、不新增长轮询；不改 ADR-074 的只读边界，不改评分、首页入口与收入口径。

---

## 变更规则

1. 已采纳决策不删除，只追加新 ADR 或更新状态。
2. 若要推翻已有决策，必须新增 ADR，说明原因，并同步修改 00_SCOPE 与 01_ARCHITECTURE。
3. 每次新增或变更 ADR 后，在 05_CHANGELOG.md 留下记录。
---

## ADR-077｜每期自动封面与正文图进仓库，自动发布先查封面

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（自媒体运营）、ADR-075（公众号流程图与配图）、`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 3 项、`docs/modules/media.md`

### 背景

ADR-075 已经有「HTML → 本机 Chrome 截图 → PNG」的验证，但脚本放在 `data/ops/media-assets/build-wechat-visuals.mjs`，不在仓库、不参与测试，也不写回 `media_copies`。结果是小红书和公众号自动发布时仍然缺封面：小红书没有图直接失败，公众号只能停在 `manual`。审计把「每期自动封面 / 配图」列为 P0 第 3 项，并要求图片缺失时明确降级而不是崩溃。

### 决策

1. **生成管线进仓库。** 新增纯模板 `src/modules/media/logic/visual-templates.ts`、文件与 Chrome 层 `visuals.ts`，以及命令行 `scripts/build-episode-visuals.mts`（`npm run media:visuals`）。产物固定落在 `data/ops/media-assets/episodes/<episodeId>/`，`data/` 已在 `.gitignore`，不提交二进制。
2. **每期至少封面 + 一张正文图。** 固定生成 4 张：小红书 3:4 封面 1080×1440、公众号 2.35:1 封面 1080×460、6 步流程图 1080×1620、以及按内容选的数字卡或金句卡 1080×1080。模板不用装饰性小方框、不出现 Markdown 记号、`<h2>` 不超过 2 个。
3. **两个接入点。** `prepareCopies` 落库后生成并写回；`publishEpisode` 发布前再确认一次（命中 manifest 时只读、不截图）。运营循环的到期发布走 `publishEpisode`，因此 tick 也覆盖。
4. **自动发布先查封面。** 自动模式下，小红书 / 公众号没有可用 `coverPath`、小红书没有正文图、公众号正文还残留 `{{flow}}` / `{{data}}` 占位，或自动配图返回 `manual` / `failed`，都不交给桥接：文案改记 `manual` 并写入可读原因。手动模式仍只准备，但会把配图失败原因记在 `error`。
5. **幂等按内容 hash。** manifest 记录标题、主题、正文与模板版本算出的 hash。hash 不变且文件都在就返回 `unchanged`；内容变了才整组重画。公众号封面在编辑器「图片库」里按文件名查找，所以文件名带 hash 前缀（`cover-wechat-<hash8>.png`），避免内容更新后仍选中旧图。
6. **写回各平台文案。** 小红书 `images = [封面, 流程图, 数据/金句]`；公众号 `images = [流程图, 数据/金句]`、`coverPath` 用 2.35:1 封面，正文占位替换成真实本地路径，不再留占位词。人工换成自己图片的文案保留原 `images` / `coverPath`，不硬覆盖。
7. **降级不崩溃。** 找不到 Chrome 返回 `manual` 并提示用 `CHROME_PATH`；截图失败返回 `failed`；两者都只记录原因。测试运行器内默认不启动 Chrome，真实渲染测试自己注入 runner；运维可用 `MEDIA_VISUALS_DISABLED=1` 临时关闭。

### 后果

- 公众号平台登记从「最多 1 张图」改为「最多 6 张」：前两张是正文图，封面单独走 `coverPath`。旧文案仍可用单图。
- 内容变更会留下旧 hash 的封面文件，不做删除；`data/` 是本地产物目录，按铁律不清理用户数据。
- 公众号官方 API 分支仍只上传封面，正文图目前只在页面填写路径上传；这一点与 ADR-075 一致，未在本轮扩大。
- 真实一期验证：`01M95BNJCGDTFNE03SRH5XDD9G` 生成 4 张图，尺寸分别 1080×1440、1080×460、1080×1620、1080×1080；第二次运行返回 `unchanged`、`rendered=0`。

### 不做

不接外部图片生成服务或图库；不自动点「发表」；不改小红书 / 公众号文案生成规则、不改评分、首页入口、收入口径；不把图片写进知识包、资产或 git；不删除已有图片文件。

## ADR-078｜保活检查与告警走渠道无关适配器，默认只写本机

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（自媒体运营）、`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 4 项、`docs/22_TODO.md` P0-5、`docs/modules/media.md`

### 背景

运营循环和桥接已经有心跳，但停下来时没人知道。主人还没选通知渠道（本机弹窗 / 邮件 / webhook），不能先绑死某一家；同时运营循环自己停掉时，循环内的检查没有机会运行。

### 决策

1. **检查与通知分离。** `src/modules/media/logic/ops-health.ts` 只负责四项检查、连续失败状态机和事件；通知通过 `OpsNotifier` 接口发送，默认 `FileOpsNotifier` 只追加 `data/ops/alerts.jsonl`，页面读取。
2. **外部渠道按环境变量启用。** `WebhookOpsNotifier` 只在 `OPS_ALERT_WEBHOOK_URL` 是 http(s) 地址时加入；仓库不写任何 URL 默认值，日志不打印 URL 或 token。桌面通知等未来渠道实现同一个接口，不接短信或付费服务。
3. **连续 2 次失败才告警。** 每个检查项持久化 `consecutive` / `firstFailureAt` / `alertedAt` 到 `data/ops/alerts.json`；同一故障只发一次 down，恢复发一次 recovered 并清零；`unknown` 不累计、不误发恢复。坏状态文件按空状态处理，不影响主 tick。
4. **登录态不猜。** 只有桥接明确返回平台登录标志时才判定；桥接不可用记 `unknown`（服务没起来），不当成「没登录」；`wechatApi=false` 表示公众号走页面填写，不是故障。
5. **心跳由独立看门狗负责。** `scripts/ops-watchdog.mts` 每 10 分钟检查 `lastTickAt`，用单独的 `watchdog-alerts.json` 存状态，避免和运营循环重复；运营循环内的检查只记录心跳结果，不重复告警。
6. **页面与时间。** `status.json` 增加 `checks` 与 `health.activeFaults`；`/admin/media` 显示每项状态、下一步、当前故障和最近告警；时间按本机本地显示，保留 UTC 原始字段。

### 后果

- 主人未选外部渠道时，告警只落在本机文件和页面；`autostart.ps1` 会拉起看门狗，运营循环或桥接停掉后能留下告警记录。
- 检查阈值是 25 分钟 + 连续 2 次，实际发现时间取决于进程启动时间；不承诺「10 分钟内」，但不会因为一轮抖动误报。
- 外部 webhook 一旦配置，会把告警内容和下一步发到该地址；主人需要确认接收方与隐私边界。

### 不做

不接短信、邮件服务或付费通知；不在仓库写死 webhook URL / 密钥；不自动重启进程；不改评分、发布规则、首页入口或收入口径；不做多账号 / 多租户告警。

---

## ADR-079｜已通过需求可每日限量自动装配成知识包与一期（默认关闭）

- 状态：已采纳（2026-12-07）
- 关联：ADR-069（发布账号边界与需求自动审核）、ADR-055（生成知识包）、ADR-068（自媒体模块）、ADR-077（每期封面与配图）、`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 2 项、`docs/modules/demand.md`、`docs/modules/media.md`

### 背景

审计第 2 项指出：已通过需求仍要人点「生成知识包」和「起一期」，人不在就断在闭环核心。主人 2026-12-07 拍板允许改动 ADR-069 的「不因自动通过而自动生成」限制，但必须限量、默认关闭、可随时关回。

### 决策

1. **只收紧一条旧限制。** ADR-069「不做」里的「不因自动通过而自动生成」由本 ADR 显式取代，且只适用于本 ADR 定义的、默认关闭的每日装配路径；ADR-069 的其余规定（发布侧账号边界、采集侧不绑个人账号、自动通过只解决「需求算不算确认」等）全部不变。ADR-069 原文不删除、不改写。
2. **默认关闭的显式开关。** `media_settings` 新增 `demand_daily_assembly`（页面字段 `demandDailyAssembly`），默认 `0`。关闭时不读候选、不写业务表，行为与以前完全一致。
3. **只处理已通过需求。** 候选只来自 `demand_topics.status = 'approved'`；`pending` / `rejected` 一律不动。候选按通过时间升序，先消积压。
4. **每天最多 1 次尝试。** 按本机本地日历切天；当天已有任一装配运行记录（成功或失败）就跳过，下一轮不再尝试。成功产物固定为 1 份知识包、1 期与按目标平台生成的文案。
5. **7 天同主题去重。** 题目先做指纹：`NFKC + 小写 + 去空白与标点`。近 7 天内同指纹已有成功记录或已存在知识包（含人工生成）就跳过，避免同一主题重复产出。
6. **复用现有人工路径。** 直接调用 `generateKnowledgePack` → `createEpisode({ sourceKind: 'pack' })` → `prepareCopies`，不复制生成、起期或文案逻辑；不设 `publishAt`，因此不会进入到期自动发布队列。
7. **生成物带来源标记。** `generated_packs` 新增 `generated_by`，自动装配写 `auto-assembly`，人工生成默认 `manual`；知识包继续保留 `demand_topic_id`，一期以 `sourceKind=pack` / `sourceId=packId` 关联。审计动作 `media.demand.auto_assembly`，运行记录写 `demand_assembly_runs`。
8. **失败可见且当天不重试。** 模型未配置、模型报错、起期或文案生成失败，都写 `demand_assembly_runs.status = 'failed'` 与截断原因，并写审计；当天不再执行，次日重新经 7 天去重判断。失败不抛出到整轮，运营循环继续跑其他事项。
9. **页面可见。** `/admin/media` 的「运营规则」可开可关；下方只读列出最近装配记录（完成 / 失败、原题目、失败原因）。`status.json` 增加 `demandDailyAssembly` 与每轮的 `assembly` 结果。
10. **边界不变。** 不自动发布、不自动点「发表」、不自动打分、不写 `objects`、不进内库、不排 `lifecycle_jobs`、不自动上架、不改收入口径；生成内容仍带「生成内容」标记。自动审核与自动装配仍是两个独立开关，打开装配不要求打开自动审核，反之亦然。

### 后果

- 闭环从「人点生成」推进到「人打开一次开关后，每天最多自动产出 1 条待发布内容」。
- 内容质量可能下降；通过每天 1 条、只用 approved、7 天去重、失败留痕与人工抽检控制风险。
- 人工生成的知识包也计入 7 天去重，避免自动装配重复劳动；需要立刻再生成时仍可走原按钮，不受开关限制。
- 模型不可用时当天最多失败一次，不会每个 tick 重试烧钱。

### 不做

不做批量装配、补跑历史缺口、多平台多账号矩阵；不自动发布、不自动打分、不自动入库、不自动上架；不因装配改变需求状态；不把装配结果写进 `objects` 或内库；不改 ADR-069 的其他条款与发布边界。

---

## ADR-081｜新一期自动排到每日固定时间（默认开启，可关可改）

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（自媒体运营）、ADR-071（统一分发与排队）、ADR-079（已通过需求每日自动装配）、ADR-070（公众号停在发表前）、`docs/24_SELF_LOOP_AUDIT.md` 第 4 节、`docs/modules/media.md`

### 背景

ADR-079 已能让运营循环每天自动装配出「知识包 + 一期 + 平台文案」，但一期没有 `publishAt`，仍要人点一次发布时间。小红书到点自动发布、公众号停在发表前这两条既有能力都已经在，缺的只是「什么时候发」这一步。主人 2026-12-07 拍板：新一期生成后自动排到每天 20:00（本机时区）发布，规则要可关、可改时间。

### 决策

1. **两个设置项。** `media_settings` 新增 `auto_schedule_enabled`（页面 `autoScheduleEnabled`，默认 `1`）与 `auto_schedule_time`（页面 `autoScheduleTime`，默认 `20:00`，本机时区，`HH:mm`）。`/admin/media` 的「运营规则」可开关、可改时间；关闭时不读候选、不写业务表，行为回到人工设发布时间。
2. **只排没有时间的待发布期。** 候选是本人名下 `publishAt IS NULL` 且状态为 `draft` / `ready` 的期，按创建时间升序。已有 `publishAt` 的期一律不覆盖。
3. **下一个可用本地发布日。** 纯函数 `nextScheduleSlot(now, HH:mm, occupiedLocalDates)`：按本机本地日历计算；当天 HH:mm 未到取今天，已到或正好到取次日；跨零点与月末由 `Date` 进位。已有任何一期 `publishAt` 落在某本地日期，该日期视为占用，新期顺延，因此每天最多排 1 期，积压按天展开。
4. **排期后走既有队列。** 期 `publishAt` 写入该时间点、状态改 `scheduled`；该期 `draft` 文案改 `queued`，与 `prepareCopies` 的排队语义一致；审计 `media.episode.auto_schedule`。不直接调用桥接。
5. **两个接入点。** 运营循环 `runMediaTick` 每轮先自动排期、再调度到期发布；顺序不能反，否则「ready 且没有 `publishAt`」的期会被 auto 当成立即到期发走。`runDailyDemandAssembly` 在 `prepareCopies` 后只给新生一期补排期；排期失败不否定装配结果，下一轮 tick 兜底。
6. **发布联动不变。** 排期只决定到期时间；到期后仍由既有 `dispatchDueEpisodes` / `publishEpisode` 处理。小红书在 `publish_mode=auto` 下交给本机桥接；公众号仍停在发表前等人点，不自动点「发表」，桥接不可用仍退回 `manual`。
7. **失败与边界。** 排期只写 `media_episodes.publishAt` / 状态、`media_copies` 的 `draft → queued` 与审计；不伪造发布、不改评分、不混收入、不新增长轮询。时间格式只接受 `HH:mm`（00:00–23:59），API 非法值直接 400，迁移层也有 CHECK。
8. **显式取代一条旧表述。** ADR-079 决策第 6 条「不设 `publishAt`」由本 ADR 在自动排期开启时取代；ADR-079 原文不改，其余边界（只处理 approved、每天最多 1 条、7 天去重、失败当天不重试、不自动打分 / 入库 / 上架）全部保留。

### 后果

- 闭环从「自动生成一期」推进到「自动生成并排到当天 20:00」，人工只剩公众号最后一下「发表」。
- 默认开启意味着升级后已有的 `draft` / `ready` 且未排期的期会被排到未来日期；只改 `publishAt`，不删数据、不改正文。
- 多期积压会按天顺延，不会在同一天连发；已有 `publishAt`（包括人工设的）优先，不被覆盖。
- `publish_mode=manual` 时也会排期，但不会自动发布；页面显示「已排期」，到点仍由人点或保持等待。
- 新增迁移 `0030_auto_schedule.sql`；`status.json` 增加 `autoScheduleEnabled` / `autoScheduleTime`，每轮 `media.scheduled` 计数。

### 不做

不自动点公众号「发表」、不改发布规则中的安全边界；不绕过既有 `prepare` / `queued` / `dispatch` 链路直接调桥接；不做多时段、工作日/周末规则、按平台分别排期；不自动改人工已设的 `publishAt`；不改评分、首页入口与收入口径。

## ADR-082｜抖音接入第一批：只做图文，发布走本机桥接与个人账号

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（自媒体运营与本机桥接）、ADR-069（发布用现有个人账号）、ADR-070（最后一击留给人 / 失败降级）、ADR-077（每期自动配图）、ADR-081（自动排期与到期发布）、`docs/modules/media.md`、`docs/22_TODO.md` P1-1

### 背景

主人要求多平台展示，并拍板第一批做抖音。现有发布链路里小红书走 ego lite 桥接、公众号走页面填写或官方接口，抖音在注册表里一直是 `planned`，内容管线与自动排期都到不了它。`docs/22_TODO.md` 的 P1-1 原来写「视频优先」，但主人这次明确选图文，不是视频。

### 决策

1. **只做抖音图文，不做视频。** 平台登记从 `planned` 改为 `active`，`contentKind=image-text`，`driver=bridge`。视频仍留给 P2-3，本轮不引入成片、字幕或视频素材流水线。
2. **限制按保守值并写进注册表。** 标题 20 字、正文（作品描述）1000 字、话题最多 5 个、图片最多 12 张且至少 1 张、封面 3:4。抖音图文实际允许更多图，这里不放开；页面真实限制不确定时取更严的值，以发布时页面提示为准。
3. **复用现有配图与文案资产。** 抖音图文复用每期 1080×1440 的 3:4 封面、流程图与数据 / 金句卡；文案走 `douyin-copy.ts` 的口语化改写，复用公众号已验证的去 AI 味规则（不编造、不对仗、不破折号、不 Markdown、不方框），生成短标题与 3–5 个话题。模型不可用或输出不合格时退回纯文本，不阻塞发布。
4. **发布走本机桥接与个人账号。** 桥接在同一个 ego lite `media-publish` Space 打开创作中心「发布图文」，上传图片、填标题正文话题、点发布；沿用 ADR-069 的边界：登录态只留在本机 Space，平台数据库不存账号密码 / Cookie，不使用非官方抓取接口。
5. **失败降级 manual，不伪造成功。** 登录态失效、找不到图片入口 / 标题 / 正文编辑框 / 发布按钮、ego lite 没返回结果，统一返回 `manual` 并写原因，不点发布、不写假 URL。桥接抛错或超时仍由平台记 `failed`，页面可见。已经全部停在 `manual` 的期不会被下一轮 tick 自动重发——`manual` 是人工确认位，不是自动重试的失败；修好登录 / 桥接后在页面点发布或重新排期即可，避免每 10 分钟重复开浏览器。
6. **接入自动排期与到期发布。** 抖音与小红书同规则：到点、桥接可用、有封面和正文图才发；缺图停在 `manual` 并写原因。`/admin/media` 的公众号待发表提醒不受影响，只针对 `wechat_mp`。
7. **登录态人工扫码一次。** `npm run media:login` 增加抖音创作中心页面；第一次需要主人扫码，之后复用同一个 Space。仍需主人完成 U4 的首次登录，机器人不代填账号密码。
8. **边界。** 只发布本系统生成的文案与图片；不批量、不多账号、不改平台资料、不采集抖音数据；每轮沿用桥接既有节奏，一个工单一次；不改评分、收入口径与首页入口。

### 后果

- 新一期默认会生成小红书 / 公众号 / 抖音三份文案；抖音在未登录或页面改版时停在「等你点发布」，不会静默失败成假成功。
- 已有排期与发布规则不变，抖音只是多一个平台分支；公众号行为与「不点发表」不变。
- 真实发布未在本轮验证：需要主人在 ego lite 的 `media-publish` Space 扫码登录抖音后手动跑一次。仓库里只验证了平台限制、文案字段、发布前检查、失败降级与自动排期串联。

### 不做

不做抖音视频、不做多账号 / 矩阵、不批量重发、不自动改平台资料、不采集抖音作品数据；不替主人扫码或保存登录凭据；不改公众号「最后一击留给人」的规则；不改六维 / 五维评分与收入口径。

## ADR-083｜选题雷达：只读抓公开列表 / 热点页，候选进待审核需求

- 状态：已采纳（2026-12-07）
- 关联：ADR-061（不复制他人内容）、ADR-074（评论只读与不存身份）、ADR-079（已通过需求自动装配）、ADR-080（线索自动转 pending 需求）、`docs/modules/radar.md`、`docs/modules/demand.md`

### 背景

主人 2026-12-07 拍板：允许用 ego lite 只读抓公开页面做「选题雷达」，限速、可随时停、不搬正文；首批来源为小红书、公众号、抖音、B站，视频号按可访问性尽力。目标是先找有深度 / 热点 / 好卖的选题信号，进入待审核候选；通过后成为需求主题，再交给已有的自动装配、内容、交付与运营链路。本轮只做雷达 v1，不做发布、不做多账号、不抓私域或用户资料。

### 决策

1. **只读公开页面。** 每个来源只打开公开的列表页 / 热点页 / 搜索页；不进入私信、不打开他人主页批量翻页、不点发布 / 点赞 / 关注 / 转发，不绕过验证码或风控。页面改版或登录缺失时返回 `skipped` 并写原因，不崩溃、不伪造成功。
2. **只存信号，不搬正文。** `radar_candidates` 只存来源平台、标题、公开 URL、列表里能拿到的信号 JSON（点赞 / 阅读 / 评论 / 热度 / 排名等）、不超过 120 字的摘要、指纹、首见时间、状态、`promoted_topic_id` 与抓取批次；不存正文全文、不下载图片、不存作者 / 昵称 / 头像 / uid / Cookie。
3. **指纹去重。** 标题按 NFKC、小写、去空白与标点生成指纹，与 ADR-079 / ADR-080 同口径；同一标题重复抓取只保留首条，后续计 `duplicates`。
4. **限速与开关。** 每源每轮 ≤1 次列表页；同源两轮间隔 ≥30 秒；每源每天 ≤3 轮。`radar_settings` 提供总开关与每源开关，默认全开；关闭后运营循环不抓，「立即采集」也只返回 `skipped`，不写候选。总开关与每源开关都可在需求页的「选题雷达」区操作。
5. **每日窗口调度。** 沿用需求采集的每日判定：运营循环在本地时间过了 `04:40`（`RADAR_COLLECT_HOUR` 可改小时）且今天没跑过时触发一轮；每轮对每个开启来源各抓 1 次。当天轮次上限与 30 秒间隔在采集服务里判断。
6. **桥接只做只读页面。** 复用 9400 本机桥接与 ego lite 既有 `media-publish` Space，新增 `POST /radar/collect`。桥接只接受平台名，不接受任意 URL；只 `goto` 公开页面、滚动首屏、读取条目，不点任何按钮；登录 / 验证 / 0 条目都返回 `skipped`。
7. **来源可访问性写实。** 小红书公开发现页、抖音公开热点页、B站公开热门页尝试采集；公众号与视频号没有公开的列表 / 热点 / 搜索页，适配器登记但固定 `skipped` 并写明原因，不读登录后台。真实抓取需要主人在同一 Space 保持对应平台登录态。
8. **通过只生成 pending 需求。** 在现有需求页新增「选题雷达」区，不新增首页入口。候选 `pending` 可通过或忽略；通过时调用 demand 的公开契约生成一条 `demand_topics`，状态 `pending`，渠道按平台记 `xiaohongshu` / `wechat_mp` / `douyin` / `bilibili` / `wechat_channels`，`source_topic_id = radar:<候选 id>`；候选转 `promoted` 并回填 `promoted_topic_id`。不自动 `approved`、不送自动审核白名单、不自动装配。
9. **可回溯、可关闭、不混收入。** 采集轮次写 `radar_collect_runs`（平台、状态、读到 / 新增 / 重复、原因），审计 `radar.collect` / `radar.candidate.promote` / `radar.candidate.dismiss` / `radar.settings.update`。不写 `objects`、不排 `lifecycle_jobs`、不打分、不进内库、不写收入看板、不改首页入口。
10. **默认开启是主人明确授权。** 与自动装配、线索自动转需求不同，这次主人明确要求雷达默认开启；关闭开关随时可停，关闭后不抓。

### 后果

- 需求池多了一个公开信息入口：候选先停在「选题雷达」，人点通过才成为待审核需求，仍走原有审核与装配。
- 公众号与视频号在 v1 固定跳过；小红书 / 抖音的公开页可能要求登录或触发风控，真实抓取前需要主人扫码并保持登录态。没有登录时只记 `skipped`，不会伪造候选。
- 选择器集中在 `src/modules/radar/logic/adapters.ts`，页面改版时只需要改这一处；改版后读到 0 条目会记 `skipped`，不会崩溃。
- 新增迁移 `0031_radar.sql`：`radar_settings`、`radar_candidates`、`radar_collect_runs`，并重建 `demand_topics` 以扩展渠道 CHECK。重建保留原有行与索引。

### 不做

不做自动发布、不做多账号 / 矩阵、不抓私域或用户资料、不存正文全文、不下载图片、不绕过验证码 / 风控、不打开他人主页批量翻页、不接非官方接口或 Cookie 文件；不改首页入口、评分、收入口径与既有发布边界；不自动把候选变成 `approved` 或自动装配；不因为候选通过而改历史需求状态。

## ADR-084｜作品数据自动采集：只读自己已发布的小红书作品公开页

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（自媒体运营与 `media_metrics`）、ADR-074（只读自己作品评论的窄例外）、ADR-083（只读公开页的边界）、`docs/modules/media.md`、`docs/06_API.md` 7.13

### 背景

P0-3 的作品数据（阅读 / 点赞 / 评论 / 分享 / 涨粉）一直靠人每天登记，没人登记时「今日运营」就是滞后的。主人 2026-12-07 要求：作品数据不再人工登记，用 ego lite 定时读取自己已发布作品的公开页面，写进现有 `media_metrics`；人工补录保留为兜底。本轮只做小红书，公众号 / 抖音后续再做。

### 决策

1. **只读自己的已发布作品。** 只取 `media_copies` 里 `platform=xiaohongshu`、状态 `published`、有 `external_url` 的本人作品；不读他人作品、不读私信、不读创作后台。公开页打不开、登录失效、页面改版都记 `skipped` / `failed` 并写原因，不绕过验证码或风控。
2. **只读端点走本机桥接。** 9400 桥接新增 `POST /metrics/collect`，只接受 1–5 条小红书公开笔记链接；用同一个 ego lite `media-publish` Space 从自己的主页点开笔记（直接打开链接缺 `xsec_token` 会 404），只滚动与读取，不点赞、不收藏、不评论、不关注。
3. **字段映射。** 页面读到点赞 / 收藏 / 评论数，分别写 `media_metrics.likes` / `collects` / `comments`。现有模型没有「收藏」，迁移新增 `collects` 列；浏览能读就读，公开页多数不显示时桥接返回 `null`，平台写 `views=0` 并在 `note` 写明「浏览未公开」，不填猜测值；分享与涨粉公开页不提供，记 0。
4. **同表同字段，人工优先。** 自动采集复用 `media_metrics` 与 `(copy_id, collected_at)` 唯一键，新增 `source` 列区分 `manual` / `auto`。同一天同一作品只保留一行；当天已有人工登记时自动采集跳过、不覆盖人工值；人工在同一天后登记则会覆盖自动值并把来源改回 `manual`。
5. **每次最多 5 个，每个作品每天一次。** 每次候选按「最久没读」排序取前 5 条；每个作品每天最多尝试一次，成功 / 跳过 / 失败都写 `media_metric_collect_runs`，因此不会每 10 分钟重复开浏览器。
6. **每日固定窗口与开关。** `media_settings` 新增 `metrics_auto_enabled`（页面 `metricsAutoEnabled`，默认 `1`，主人已批）。运营循环沿用每日判定：本地时间过了 `05:20`（`METRICS_COLLECT_HOUR` 可改小时）且当天没跑过时跑一轮；关闭后不读桥接、不写业务表，人工登记照常。失败 / 跳过写 `status.json` 的 `metricsCollect` 与运行记录，`/admin/media` 能看到最近记录。
7. **不写假数据。** 点赞 / 收藏 / 评论任一字段读不到，整条记 `failed`，不把 0 当成真实值；桥接没有返回结果、登录态缺失、页面打不开都按环境不可用或页面异常留痕，不伪造成功。
8. **边界。** 不做公众号 / 抖音 / 视频号采集（后续单独立项）；不做多账号；不采集他人作品；不改六维 / 五维评分、收入口径与首页入口；不把阅读数据混进收入看板。

### 后果

- 小红书已发布作品的数据可以每天自动回来，人工只在自动采集失败或需要补录时介入。
- 公开页不显示浏览，自动数据里 `views` 多为 0 且带备注；需要阅读数时仍可人工补录，人工值当天优先。
- 已有历史数据保留，迁移后 `collects=0`、`source=manual`；真实抓取未在本轮执行，需要主人保持小红书登录态后跑一轮验证。
- 新增迁移 `0032_metrics_auto.sql`：`media_metrics.collects` / `source`、`media_settings.metrics_auto_enabled`、`media_metric_collect_runs`。

### 不做

不做他人作品、评论者资料或私域采集；不做公众号 / 抖音 / 视频号数据（本轮）；不做多账号；不绕过验证码 / 风控；不自动点赞 / 收藏 / 评论 / 关注；不改评分、收入口径、首页入口与既有发布边界。

## ADR-085｜桥接接管空闲的发布空间，跳过不消耗当日额度

- 状态：已采纳（2026-12-07）
- 关联：ADR-068（本机桥接与 `media-publish` Space）、ADR-074（评论只读）、ADR-083（选题雷达）、ADR-084（作品数据自动采集）、`docs/modules/media.md`

### 背景

实测发现两个会让自动化「自己锁死自己」的问题：

1. ego lite 的 `task.finish()` 结束后，`media-publish` Space 的 ownership 回到 `user`（空闲）。桥接把 `ownership === "user"` 当成「主人正在用」，直接返回「发布空间在你手里」并跳过。于是每一次自动运行结束都会让下一次自动运行停摆，小红书发布、评论、作品数据、选题雷达都要人工点一下才能继续。
2. 被跳过的一轮仍被记成「今天已尝试 / 已消耗额度」：作品数据的 skipped 行被 `eligibleWorks()` 当作今天读过，`metrics:last_run` 在真正采集前就被占用；选题雷达的调度标记也会在一次全 skipped 的轮次后占掉当天；评论读取把 skipped 当作「今天已经读过」。结果是环境恢复后当天也不再重试。

### 决策

1. **空闲空间由 agent 接管。** 桥接六处 ownership 分支统一为：没有 Space → `taskSpace(SPACE)` 新建；`agent` → `taskSpace(entry.id)`；`agentDelegatedToUser` → `takeOverTaskSpace(entry.id)`（保留公众号 / 小红书编辑区忙保护）；`user` → `claimTaskSpace(entry.id)` 接管后继续；其余未知值才跳过，并把实际 ownership 写进提示。结束仍按现有逻辑 `task.finish(...)`；finish 后回到 `user` 是正常的，下一次再 claim。
2. **skipped 不占当日额度。** 作品数据整轮 skipped 时释放 `metrics:last_run`；`eligibleWorks()` 只把 `status != 'skipped'` 的行视为「今天已尝试」，skipped 行保留作历史。评论读取只把 `ok` 视为「今天已经读过」，skipped 与 failed 一样退避 30 分钟后可再试。选题雷达的每日 3 轮上限只统计 `ok` / `failed`；整轮没有真正尝试时释放 `radar:last_run`，但已达到每日上限或只有无公开入口的来源时不释放，避免空转。
3. **防刷。** 作品数据同一作品 skipped 后至少隔 30 分钟再试，每天最多尝试 3 次（含 skipped）；雷达同源两次尝试仍至少隔 30 秒，限速跳过本身不算一次打开页面。
4. **不碰发布动作。** 这只改变「怎么拿 Space」和「额度怎么记」；公众号仍停在发表前，不自动点发表；不做多账号、不绕过验证码 / 风控。

### 后果

- 自动运行结束后不再锁死下一次自动运行；Space 空闲时自动 claim。
- 环境不可用（登录失效、桥接没起、页面不可达）时当日仍会重试，但有 30 分钟冷却与每天 3 次上限，不会每 10 分钟开浏览器。
- skipped 运行记录仍保留，页面仍能看到原因；只是不再拿它判定「今天已尝试 / 已消耗额度」。

### 不做

不把 `user` 之外的状态猜成空闲；不在未知 ownership 下继续操作；不改发布按钮、公众号发表边界、评分、收入口径与首页入口；不删除历史 skipped 记录。

## ADR-086｜选题雷达 v1.1：按领域关键词搜索，每轮轮换一个词

- 状态：已采纳（2026-12-08）
- 关联：ADR-083（选题雷达 v1）、ADR-085（跳过不耗额度）、`docs/modules/radar.md`、`docs/06_API.md` 7.14

### 背景

雷达 v1 只读各平台公开首页 / 热点 feed，抓到的内容偏杂，和主人要的「简历 / 求职 / 转行 / 面试 / 应届」领域不总是相关。本轮给雷达加按关键词搜索的能力，其余边界（只读公开页、限速、可关、不搬正文、不存身份）不变。

### 决策

1. **关键词配置。** `radar_settings` 新增 `keywords` 列（JSON 数组），默认 `["简历","求职","转行","面试","应届"]`；可在 `/admin/demand-topics` 的「选题雷达」区编辑（逗号 / 空格分隔）。数组为空表示「不搜索」，退回 v1 的公开首页 / 热点 feed，不报错。迁移 `0033_radar_keywords.sql` 只加列，不重建表；已有行保留并拿到默认词。
2. **四源搜索入口。** 小红书 `https://www.xiaohongshu.com/search_result?keyword=<kw>&source=web_search_result_notes`，只读列表卡片；B站 `https://search.bilibili.com/all?keyword=<kw>`，只读搜索结果列表；抖音 `https://www.douyin.com/search/<kw>` 已登记入口与选择器，但主人尚未完成抖音登录，登录态不可用时读到 0 条目记 `skipped` 并写原因；登录态可用时应能读到列表。公众号与视频号仍没有公开发现 / 搜索入口，固定 `skipped`。选择器与 URL 模板全部集中在 `src/modules/radar/logic/adapters.ts` 的 `search` 配置，桥接不另写一套。
3. **每源每轮一个词。** 每个来源独立轮换，`radar:keyword_index:<platform>` 记上次轮次索引，第 N 轮取 `keywords[N % 长度]`。只有真正读到一页（`ok`）才 +1；`skipped` / `failed` 留在同一个词上重试，避免登录失效时快速空转。按默认 5 个词、每源每天 ≤3 轮，两天内覆盖全部词。
4. **命中词写进信号。** 搜索轮次的候选在 `signals` 里加 `信号源=搜索:<kw>`，方便审核时判断来源；feed 轮次不加。指纹仍只按标题生成，与 v1 同口径去重，不因关键词不同而重复落库。
5. **限速与额度不变。** 每源每轮 ≤1 页、同源间隔 ≥30 秒、每天每源 ≤3 轮；`skipped` 轮不消耗每日额度（ADR-085 已修，不回退）。搜索页遇到登录 / 验证 / 0 条目按 `skipped` 写原因，不点翻页、不进正文、不绕过验证码。
6. **边界不变。** 只读公开搜索列表；不搬正文、不下图、不存作者 / 昵称 / uid / Cookie；不接非官方接口、不多账号、不自动发布。通过候选仍只生成 `pending` 需求主题。

### 后果

- 雷达候选更贴近领域；主人可以在审核区随时改词，清空即回到 v1 feed。
- 抖音搜索在登录前会稳定记 `skipped`，页面能看到真实原因，不会伪造候选；主人扫码登录后无需改代码即可读到列表。
- 关键词索引存通用 `settings` 表，不新增表；迁移只加一列，已有 `radar_settings` 行不丢。
- 新增测试覆盖关键词解析 / 默认值、轮换顺序、四源搜索 URL、空词回退 feed、搜索异常 `skipped` 不前进、候选指纹去重、跳过不耗额度与迁移列；真实抓取不在测试里跑。

### 不做

不做多关键词同轮并发、不做翻页 / 深层搜索、不做正文或评论抓取、不做抖音登录自动化、不绕过验证码 / 风控、不改评分 / 收入口径 / 首页入口、不自动把候选变成 `approved` 或自动装配。

---

## ADR-087｜生成知识包自动进外库草稿，带 AI 分类与标签

- 状态：已采纳（2026-12-08）
- 关联：ADR-008（内库 / 外库与 source 语义）、ADR-023（分类词表、标签不隐式创建）、ADR-032（批量导入分类）、ADR-036（指定大类）、ADR-055（生成知识包）、`docs/modules/studio.md`

### 背景

生成知识包此前只写 `generated_packs`，产物停在「系统 → 生成知识包」页，带「生成内容」标记，不进 `objects`、不打分、不进内库。主人要求生成后自动在外库建一条作品草稿，让它能走既有 `draft → finished → published → practiced` 流水线，并在入库时带上 AI 判断的大类与标签，能被资产 / 作品星系正常展示。

### 决策

1. **自动建一条外库作品草稿。** 生成成功后立即写一条 `type=work`、`library=external`、`status=draft` 的对象：
   - `source='ai_extracted'`（ADR-008：谁写的，AI 生成）；
   - `origin='self'`（在自己的系统里生成，不是外部导入）；
   - `source_type` 恒为 NULL——该字段只属于资产，作品由数据库 CHECK 钉死；
   - `source_note='生成知识包 <packId>'`，用于从草稿找回生成物。
   草稿不自动打分、不自动进内库；内库入库规则（75 分自动入库等）原样不变。
2. **抽出可复用的分类打标服务。** 新增 `src/server/services/tagging-service.ts` 的 `classifyAndTag`，把「取词表 → 调一次分类模型 → `planImportVocabulary` 决策」放在一处。批量导入的 `classify` 阶段改为调用它，行为保持（允许按 ADR-032 新建分类 / 标签、失败抛错重试）；生成知识包也调用它，但关闭新建词条。
3. **大类来自现有分类词表。** 模型从启用中的 `categories` 里选；生成知识包路径不新建分类，命中不了或置信度不足时落系统兜底「未分类」（`uncategorized`）。
4. **小类体现为标签。** 仓库没有独立小类字段，沿用「分类单选 + 标签多选」：模型从现有 `tags` 里选 2–3 个主题标签。生成知识包路径不静默新建标签；模型给出的未知标签一律丢弃并在说明 / 日志里记下，对象只写库内既有标签。生成路径另有一份流程 / 系统标签排除清单（默认「批量导入」），只过滤写进草稿的结果、不删词表；分类 prompt 同步要求「不要用导入方式、系统、流程类词作标签」。
5. **低置信度与模型异常降级。** 分类置信度低于 0.7（与 ADR-032 词表门槛一致）、模型不可用或返回脏数据时，草稿照常创建：分类写「未分类」、标签留空，`console.warn` 写明原因；不伪造分类、不阻塞已经生成好的知识包。
6. **关联与追溯。** `generated_packs` 新增 `object_id`（迁移 `0035_pack_object.sql`），生成详情页显示「打开草稿」。人工「存进知识库」仍是另一条显式动作，继续走 `pack_asset_links` 写外库资产，两者互不替代。
7. **星系不需要新接口。** 草稿是普通 `objects` 行，分类与标签已经进现有对象模型；资产 / 作品星系继续用 `listObjects → toGalaxyObjects` 读取，分类决定扇区、标签决定小类。

### 后果

- 生成一份知识包会多一次分类模型调用与一行外库对象；分类失败只降级，不额外阻断。
- 批量导入与生成知识包共用同一条分类决策链，改门槛只需改 `tagging-service` / `import-ai` 一处。
- 真实库验证：题目「应届生和转行的人，简历怎么过初筛」生成 pack `01M9A58S45Y3MWD6NS6MSCJWSJ`，草稿 `01M9A58ST8KWFNPRSY0XH05QCM`，分类「知识库」、标签「学习方法 / 批量导入 / 经验分享」；截图见 `docs/reviews/2026-12-08-pack-external.md`。
- 分类结果依赖现有词表质量：词表里没有更贴切的分类时，AI 只能选较泛的既有分类（本次为「知识库」），不会自动造新分类。

### 不做

不改六维 / 五维评分、内库入库规则与实践结算；不自动打分、不自动进内库、不删除数据；不新建无意义分类；不把 AI 成本混进收入看板；不接入小暴通；不改首页入口。

---

## ADR-088｜交付与经营 / 自媒体运营页加页内目录与分区

- 状态：已采纳（2026-12-08）
- 关联：ADR-019（后台页面骨架）、ADR-051（模块边界）、`docs/modules/admin.md`、`docs/modules/delivery.md`、`docs/modules/media.md`

### 背景

`/admin/delivery` 与 `/admin/media` 都已经是长页面：收入、渠道、订单、开支、内容期、作品数据、线索与规则依次往下排，页面顶部没有页内导航，找某一区只能一路滚动。两页的功能区也混在一起，尤其自媒体运营页的「起一期」与「运营规则」原先与内容期、作品数据之间没有明确分组，操作按钮离它作用的列表很远。

### 决策

1. **页内目录做进共享骨架，但不强加给所有页面。** `AdminPageShell` 增加可选 `toc` 参数；只传了目录的两页渲染「内容 + 目录」布局，其它后台页面完全走原路径。目录项由页面自己声明 `{ id, label }`，骨架不猜页面结构。
2. **目录是纯导航组件。** 新增客户端 `src/components/admin-toc.tsx`：锚点跳转、平滑滚动、当前区块高亮、写回 `#id`；尊重 `prefers-reduced-motion`。监听 `.detail-scroll` 的滚动而不是 `window`，因为后台内容在内部滚动容器里。目录不读业务数据、不发请求、不改任何接口。
3. **桌面常驻，窄屏收成顶部条。** 视口 ≥1400px 时目录为右侧 176px 常驻列（`position: sticky`）；更窄时变成页面顶部可横向滚动的胶囊条，同样 sticky。锚点用 `scroll-margin-top` 避开 sticky 目录条。
4. **两页按功能区重新分组。** 交付与经营：本月概览（含目标）、销售渠道、交付方式、订单归因、经营开支、本月每日。自媒体运营：今日概览、运行状态、内容与发布（待发表 + 起一期 + 内容期）、作品数据、线索与需求、运营规则（规则 + 评论读取 + 自动装配记录）、平台。每个新区块有标题与一句说明；操作表单跟随它作用的列表，不再堆在页面中段。
5. **长列表可折叠。** 订单归因的最近订单表、本月每日明细、每期已发布或未发布的多平台文案表都收进 `<details>`；已发布期的平台文案默认收起，可点开查看与操作。
6. **行为接口不变。** 没有改数据表、查询、评分、收入口径、权限判断与写操作接口；`canWrite` 仍只控制表单与行内操作是否显示。目录只是同一文档内的滚动定位。

### 后果

- 两页顶部多一条导航，桌面右侧占 176px；后台内容区本来就允许表格横向滚动，1280–1399px 视口改用顶部条，避免表格被挤得过窄。
- 后续新增后台长页面可以复用 `toc` 参数；不传则版式与行为完全不变。
- 折叠默认值只影响首屏长度，不改变任何数据或按钮权限；用户仍可展开全部明细。

### 不做

不改上传 / 解析 / 检索 / 图谱 / 打分 / 归档 / 导出与评分口径；不改首页入口；不删数据；不新增业务功能或接口；不引入目录编辑、拖拽排序或跨页导航；不把页内目录做进所有后台页面。

## ADR-089｜选资产直接发布：资产→一期适配，复用既有发布与排期

- 状态：已采纳（2026-12-08）
- 关联：ADR-068（自媒体模块）、ADR-071（统一分发）、ADR-077（自动配图）、ADR-081（自动排期）、ADR-088（页内目录）、`docs/modules/media.md`、`docs/06_API.md` 7.13

### 背景

平台里的资产（内库 / 外库）要发布到自媒体，必须先到「起一期」表单里选来源、建期、再生成文案、再发布，一次只能一条；主人要的是「在运营页直接勾几条资产，选平台，立即发或排期」。现有链路已经具备期、各平台文案、配图、桥接、每日上限、失败降级与 `publishAt` 调度，缺的只是「资产批量进入这条链路」的入口和适配。

### 决策

1. **页面加显性「选资产发布」区。** 放在 `/admin/media` 顶部「今日概览」之后，锚点 `media-asset-publish`，同一区块 id 进页内目录（ADR-088 的 `toc`）。区内包含：内外库资产搜索 / 库别筛选与多选、目标平台（小红书 / 公众号 / 抖音图文）、立即发 / 排期与时间、提交按钮；下方「最近提交」直接读现有 `media_copies` 的资产来源记录，显示资产、平台、状态与链接。
2. **适配层只做资产→一期，不复制发布器。** 新增 `logic/asset-publish.ts`：每条资产用现有 `createEpisode({ sourceKind: 'asset', sourceId })` 建一期（标题 / 题目 / 正文由资产标题与描述收敛到既有长度限制），再调用 `prepareCopies`。多选 N 条 = N 个独立期、各平台各一篇，不合并成一篇；单条建期或生成失败只写在该条结果里，继续处理后面的资产。
3. **立即发沿用既有发布语义。** 调用 `publishEpisode`，不显式覆盖 `mode`：按当前运营规则执行——`auto` 才交给本机桥接，`manual` 或没配桥接只准备并停在「等你点发布」；缺图、桥接失败、公众号页面模式仍按原规则降级 `manual` / `failed`，不伪造成功。每平台每日上限、30 分钟 `publishing` 超时、公众号不点「发表」都不变。
4. **排期复用现有字段与调度。** 只把发布时间写进 `mediaEpisodes.publishAt`，由 `prepareCopies` 把文案转 `queued`、期转 `scheduled`；到点仍由 `dispatchDueEpisodes` / `publishEpisode` 处理。没有新调度器，也不额外抢自动排期的「每天一期」规则——显式排期是主人的直接指令。
5. **平台必须显式选。** 批量发布不接受缺省平台；只接受已接入的图文平台（小红书 / 公众号 / 抖音）。一次最多 20 条资产，防止误操作一次刷屏。
6. **权限沿用现有边界。** 查看资产与最近提交用 `system:read`；提交发布用 `settings:write`。资产查询用现有 `listObjects` 按 `ownerSub` 收口，不能跨账号；不新增表、不新增迁移、不改评分与收入口径。

### 后果

- 运营页顶部多一个操作区，目录多一项；不改变原「起一期」路径，两种入口写的是同一套 episode / copy 表与同一条发布链路。
- 批量排期把多条期放到同一时间点时，到期后仍按每平台每日上限逐条发，超出部分跳过并写原因，不连发、不伪造成功。
- 「最近提交」是查询视图，不是新状态：资产改名或删除后回退到期标题，状态与链接仍以发布记录为准。
- 单条资产失败不会回滚已经成功的其它资产；页面会在提交结果里列出前几条失败原因。

### 不做

不改资产本身的评分、等级、库别与内容；不删除数据；不新增发布器、调度器、表或迁移；不自动点多平台「发表」；不做多账号、不绕风控；不把阅读数据或发布记录混进收入看板；不改首页入口。

## ADR-090｜公众号页面填写按真实弹窗状态走，封面失败可降级

- 状态：已采纳（2026-12-08）
- 关联：ADR-070（公众号页面填写）、ADR-075（正文配图）、ADR-089（选资产直接发布）、`scripts/media-bridge.mts`、`docs/reviews/2026-12-08-wechat-selector.md`

### 背景

ADR-089 的真实提交暴露：公众号页面填写在封面裁剪前卡住，`waitForSelector('role=button[name="确认"]')` 15 秒超时。真实页面检查确认，图片库未选中图片时「下一步」是 `disabled`；旧代码选图后立即点「下一步」，点击落在 disabled 按钮上没有推进弹窗，随后等「确认」必然超时。裁剪页的「确认」本身也要等裁剪图加载后才可见。

### 决策

1. **弹窗内元素只在当前可见弹窗里找。** 图片库的项、标题、按钮和上传 input 都限定在可见且标题为「选择图片」的弹窗内；不再用全局 `nth=-1` 猜隐藏 input。
2. **先等可点状态再点。** 选图后等 `selected` 生效且「下一步」可见、可用才点击；已选中的图不重复点。
3. **确认键按可见、可用、文案匹配轮询。** 裁剪页短轮询找 `确认 / 完成 / 确定`，用按钮中心坐标点击；`发表 / 发布` 由判定函数显式排除。
4. **封面失败只降级，不打死整篇。** 封面任一步找不到就关闭「选择图片 / 编辑封面」残留弹窗，继续填正文、合集与最终检查；最终返回 `manual` 并写明封面未设置。
5. **判定逻辑单一来源。** 新增 `logic/wechat-page-selectors.ts` 的纯函数与 `wechatPageHelperSource()`，同一份源码注入 ego lite 脚本并做单测；合集确认复用同一判定。

### 后果

- 封面裁剪慢或页面小改版时，最坏结果是停在「封面没设置成功」的 `manual`，而不是整篇 `failed`；标题、正文、正文图仍会填好。
- 不会自动点「发表」，不写假链接，不因为封面降级而伪造成功。
- 页面结构再变（弹窗标题或按钮文案不同）时走同一兜底：跳过封面并如实提示。

### 不做

不改公众号官方 API 分支；不自动点发表；不覆盖或删除已有编辑页；不为了绕页面改版去用坐标硬点非确认按钮。

## ADR-091｜内容结构模板库：只学公开样本的组织方式，归纳成模板再注入文案生成

- 状态：已采纳（2026-12-08）
- 关联：ADR-061（只读采集边界）、ADR-083（选题雷达）、ADR-085（桥接跳过不耗额度）、ADR-068（自媒体运营）、`docs/modules/structure.md`、`docs/06_API.md` 7.15

### 背景

主人要把自媒体里「写得好的结构」拿来组织自己的每篇内容：开头怎么起、分几段、每段什么角色、图片怎么放、结尾怎么收。平台上已有选题雷达的公开搜索页适配器、本机桥接与文案生成链路；缺的是一层「样本 → 结构骨架 → 模板 → 组织要求」的数据与流程。平台范围按主人确认：小红书、抖音、公众号、B站各一套，**公众号优先**。

### 决策

1. **新增 `structure` 模块与三张表，不改既有表。** 迁移 `0036_structure_templates.sql`：`structure_templates`（平台、名称、骨架 JSON、技巧标签、来源摘要、`draft/active/archived`、`ai_extracted/manual`）、`structure_samples`（标题、公开链接、结构统计 JSON、信号、指纹、批次、`pending/used/dismissed`）、`structure_runs`（每轮每源结果与限速计数）。`(owner_sub, fingerprint)` 唯一去重，平台与状态用 CHECK 约束。真实库升级前自动备份，旧数据不动。
2. **采集只读公开页面，复用雷达适配器。** 小红书 / 抖音 / B站走 `RADAR_SOURCES` 的公开搜索页与关键词轮换，按列表里的点赞 / 播放阈值筛「数据好的」，每源每轮最多 3 条；公众号两条路：主人粘贴公开 `mp.weixin.qq.com` 文章链接，或公开搜索引擎 `site:mp.weixin.qq.com <词>`（Bing）结果页。不登录微信后台、不读私域、不点任何互动按钮。
3. **结构拆解只取统计，不搬正文。** 桥接在页面内把 DOM 收敛成快照（标题层级、段落数量与长度、短段比例、图片数量与首中尾位置、清单数、开头 / 结尾类型），只把 `StructureFeatures` 返回并落库；正文文本只在页面内用于分类，随即丢弃。不下载图片、不存作者、不算账号。
4. **样本先待审，AI 归纳成草稿模板。** 每平台取待归纳样本（≤10 条）交给现有模型，最多产出 3 条模板，写入 `draft`；成功归纳后样本标 `used`。模型不可用、样本不足或输出不合法一律 `skipped` / `failed` 并写原因，不写假模板。主人可在运营页改名、启用 / 停用。
5. **模板只在有 active 时注入。** 新增共享契约 `src/shared/contracts/structure-templates.ts`；`copy-service` 为公众号 / 抖音把 `buildStructurePromptSection` 作为「组织要求」追加进 prompt，小红书只在有 active 模板时走一次结构化改写。没有 active 模板或总开关关闭时，三个平台的生成路径与原来完全一致；去 AI 规则、字数与题材限制、公众号「不点发表」边界都不变。
6. **开关按名字落库。** `structure_templates_enabled` 默认 `true`，存在通用 `settings` 表；「有开关但没 active 模板」等于不启用。另有 `structure_min_likes` / `structure_min_plays` 阈值与每源关键词轮换索引。
7. **审核入口放进「自媒体运营」。** 页面 `/admin/media` 新增「结构模板」区（锚点 `media-structures`，进页内目录），不新增首页入口：开关与阈值、立即采集、粘贴公众号文章链接拆解、最近采集记录、样本表、模板表（改名 / 启用 / 停用 / 按平台生成）。放在这里的理由：模板直接作用于本页的文案生成，且本页已有页内目录与分区约定，样本与模板能紧挨着它们影响的入口。

### 后果

- 文案生成多了一条可选的「组织要求」，但它是纯附加输入：模板停用后下一次生成恢复原来的路径，已有草稿不回溯改写。
- 公众号优先体现在来源与入口：两条公开来源、粘贴链接即可拆解；搜索结果质量受公开索引限制，样本不理想时主人可以停用对应模板或粘贴指定文章。
- B站视频页只有简介可读，结构统计天然偏少；这是公开页面的事实，不补造段落。
- 采集与生成都按 owner 隔离；限速沿用每源 60 秒 / 每天 3 轮，限速跳过不消耗额度。

### 不做

不读微信后台、不登录、不抓私域；不存正文、不下载图片、不存作者；不绕验证码 / 风控、不做多账号；不改评分、收入口径与首页入口；不自动点发表；不新增发布器或调度器；不删除既有数据。

## ADR-092｜「运营」升为第一列一级入口，四项运营页各配页内目录

- 状态：已采纳（2026-12-09）
- 关联：ADR-088（页内目录）、ADR-019（本地授权与后台目录）、ADR-018（一级导航）、`docs/modules/admin.md`

### 背景

四个运营页（需求主题、生成知识包、交付与经营、自媒体运营）此前藏在「系统 → 运营」分组里，日常使用要先点「系统」再在第二列里找。主人确认它们是与工作台、检索、图谱、系统并列的日常业务，应单独成为第一列入口；同时四项都应有页内目录，和已有的交付与经营、自媒体运营一致。

### 决策

1. **新增一级 NavKey「运营」**（`src/core/layout/nav.ts`，图标 `operations`），管理员可见，排在「系统」之后；点击先落到 `/admin/demand-topics`。它不是业务模块，只是壳对四个现有模块页面的分组，不新建业务目录、表或接口。
2. **首页入口不变。** 新增 `homeNavItemsFor` 从一级导航里剔除运营；首页左侧仍只有工作台、检索、图谱、系统四项，图标栏 `navItemsFor` 才包含运营。
3. **第二列按路径切换。** 四个页面的路径常量与判定收敛为 `ADMIN_OPERATIONS` / `isAdminOperationsPath`；`AdminPageShell` 与 `AdminForbidden` 在该路径下载 `OperationsDirectory` 并把图标栏高亮为「运营」，其余后台页面继续用 `AdminDirectory`。系统目录移除「运营」分组，保留概览、分类与标签、账号、运维。
4. **四项都有页内目录。** 交付与经营、自媒体运营沿用已有 `toc`；需求主题补「收集状态 / 自己补一条 / 选题雷达 / 需求队列」，生成知识包补「已通过题目 / 怎么用 / 生成物列表」，区块加 `admin-anchor` 锚点。窄屏目录条的毛玻璃仅在浏览器支持 `backdrop-filter` 时启用，不支持时保留实底。
5. **不改业务。** 不改四个页面的数据表、查询、权限判断、发布 / 采集 / 审核逻辑、收入口径与首页入口；收入看板仍只在菜单里隐藏，URL 保留。

### 后果

- 运营页少一次跳转；系统目录只承担账号与运维，职责更清楚。
- 一级导航多一项，仅管理员可见；普通账号仍只有三项。
- `AdminShell` 的目录选择依赖路径前缀，新增运营页时必须登记进 `ADMIN_OPERATIONS`，否则会落回系统目录。

### 不做

不新增运营首页或仪表盘，不合并四个页面，不放开给非管理员，不改任何接口与数据。

## ADR-093｜模型费用自动归集：余额走官方接口，逐日用量只读页面

- 状态：已采纳（2026-12-09）
- 关联：ADR-025（大模型配置加密存储）、ADR-066（交付与经营）、ADR-084 / ADR-085（每日窗口与桥接接管）、ADR-057（收入口径）、`docs/modules/delivery.md`

### 背景

主人 2026-12-08 指出成本主要一项是 DeepSeek API 用量，要求从 DeepSeek 网站获取模型费用。平台已有「交付与经营」页的经营开支区，但只记人工填写与闲鱼收入，没有模型成本自动数据；收入看板按 ADR-057 只记闲鱼收入。

### 决策

1. **新增自包含模块 `model-cost`**（`src/modules/model-cost/`），只做 DeepSeek 余额与逐日用量的采集、存储和展示读取；注册进模块清单，没有首页导航，入口在「交付与经营」页。
2. **余额只读官方接口。** 用现有 `llm` 设置里加密保存的 API Key 调 `GET https://api.deepseek.com/user/balance`（Bearer）。只接受 DeepSeek 配置；不是 DeepSeek 时不拿别的供应商 Key 去调。返回的元字符串统一换算成「分」整数。
3. **逐日用量走本机桥接 + ego lite 只读页面。** 桥接新增 `POST /model-cost/usage`，在 `media-publish` Space 里打开 `https://platform.deepseek.com/usage`，只读表格行与文本行，把原始行交回服务端解析；不点任何按钮、不改设置、不充值。页面选择器集中在 `logic/usage-page.ts`，改版解析不到记 `skipped`。需要登录时桥接返回 `skipped` 并写明「需要主人登录 platform.deepseek.com」。
4. **存储三张表**（迁移 `0037_model_cost.sql`）：
   - `model_cost_snapshots`：`owner_sub + provider + snapshot_date` 唯一，每个本地日期一行；余额、当日费用、输入 / 输出 / 合计 token、来源 `api | page | api+page`、状态、脱敏摘要。同日重复采集 upsert：新值为 null 时保留旧值，来源合并为 `api+page`。
   - `model_cost_sync_runs`：每次采集的运行记录，分别记余额 / 用量状态与原因；失败 / 跳过也留痕，不写假快照。
   - `model_cost_settings`：`enabled` 默认开启、`sync_hour` 默认 6。
5. **调度沿用运营循环每日窗口。** 默认本地 06:00 之后、每天最多一次成功 / 失败轮次；整轮 `skipped` 释放当天额度，失败保留。`MODEL_COST_SYNC_HOUR` 可临时覆盖，页面可改开关与小时。
6. **展示在「交付与经营」新增「模型成本」小节**（锚点 `delivery-model-cost`，进页内目录）：当前余额、本月合计、最后更新时间与来源、最近 7 天每日费用 / token、上次采集状态与原因。页面可保存开关、改小时、手动采集一次。
7. **不进收入看板。** 模型成本不写 `revenue_entries`，也不自动写 `operating_costs`；收入与经营开支口径完全不变。销售反馈、评分、资产与期文案都不受影响。

### 后果

- 余额失败只影响余额列与运行记录；用量页失败只影响逐日费用；两者都不拖垮运营循环或其他功能。
- 每天只有一轮成功采集，同一天多次手动采集会更新同一行，不产生重复。
- 页面改版或 ego 浏览器网络异常时显示「跳过 / 失败 + 原因」，需要人工处理，不伪造数字。
- 模型成本与人工经营开支并列展示，但不自动混算；本月合计只累加已采集到的日期。

### 不做

不调用任何充值 / 扣费 / 修改设置接口，不抓 DeepSeek 页面之外的账单，不写密钥或完整响应，不把模型成本混进收入看板，不改现有评分与交付逻辑。

## ADR-094｜作品数据采集扩展到抖音：只读创作中心内容管理列表

- 状态：已采纳（2026-12-09）
- 关联：ADR-084（作品数据自动采集）、ADR-085（桥接接管空闲空间 / 跳过不耗额度）、ADR-082（抖音图文发布）、`docs/modules/media.md`、`docs/06_API.md` 7.13

### 背景

ADR-084 只采集小红书公开页。主人 2026-12-08 拍板：抖音作品数据不用等公开链接，直接用 ego lite 打开创作中心后台，作品列表里就有播放 / 点赞 / 评论 / 分享 / 收藏。抖音图文发布成功时平台列表不返回公开 URL，`external_url` 记 `null`，按小红书的「必须有公开链接」规则永远采不到，因此需要单独的候选规则与只读列表解析。

### 决策

1. **候选按平台分开。** 小红书维持原规则：`platform=xiaohongshu`、`status=published`、`external_url` 非空。抖音改为：`platform=douyin`、`status=published`，**不要求 `external_url`**；标题必须在库里有值（用来对列表）。两个平台各自每轮最多 5 条，按「最久没读」排序；每作品每天成功 / 失败一次即停、跳过 30 分钟后可重试、每天最多 3 次（含跳过）的规则不变。
2. **端点按 platform 分支。** 本机桥接 `POST /metrics/collect` 接受 `platform=xiaohongshu | douyin`。小红书工单带 `{id,url}`，仍走原公开页脚本；抖音工单带 `{id,title}`，在同一个 `media-publish` Space 打开 `https://creator.douyin.com/creator-micro/content/manage`，按 ADR-085 的 ownership 分支接管空闲空间，只读列表并滚动加载，不点开作品详情、不点赞 / 评论 / 关注、不改任何设置。
3. **列表解析与标题匹配。** 页面只返回原始卡片（标题按钮文本、卡片全文、发布日期文本），解析和匹配放在 `src/modules/media/logic/douyin-metrics.ts`，桥接与单测共用：
   - 计数只认「标签后紧跟数字」：播放 / 点赞 / 评论 / 分享 / 收藏，支持千分位与 `万` / `亿` / `w`；读不到记 null，不把百分比或日期当计数。
   - 标题先做 NFKC、首尾去空白、连续空白压缩；列表标题与库内标题完全相同，或以库内标题开头且后一个字符是空白 / 标点 / 话题符号，才算命中（避免「简历」误吃「简历修改」）。
   - 0 条命中、列表里多于 1 条同名、同一条列表行对上多个作品，都记 `skipped` 并写明原因；命中但五项计数全空也记 `skipped`（可能改版），不写全 0 假数据。
4. **写库口径不变。** 抖音数据仍写 `media_metrics`，`source='auto'`，`note` 固定带「抖音创作中心」；列表未显示的字段写 0 并在 `note` 逐项列出「列表未显示：…」，与 ADR-084 对浏览数的处理一致。同一天同一作品只有一行；当天已有人工登记时自动跳过、不覆盖；人工后记仍覆盖自动值。
5. **调度沿用运营循环。** 每日本地 `05:20` 后、当天没跑过成功 / 失败轮次时跑一轮；两个平台各跑一批桥接工单，一个平台不可用只影响该批，另一个照常写库。整轮全部 skipped 时释放 `metrics:last_run`；任一平台写入成功则视为当天已跑。
6. **展示补平台维度。** `/admin/media` 的「作品数据 · 近 7 天」本来就有平台列，抖音行会直接显示；自动采集记录逐条加平台名，说明文字从「小红书公开页」扩成「小红书公开页 + 抖音创作中心」。
7. **迁移只扩运行记录表。** 迁移 `0038_douyin_metrics.sql` 重建 `media_metric_collect_runs`，把 `platform` 的 CHECK 从 `('xiaohongshu')` 扩成 `('xiaohongshu','douyin')`，旧记录原样复制；不动 `media_metrics` 结构。真实库升级前自动备份。
8. **只读边界。** 只看自己账号的创作中心列表；不采集他人数据、不打开作品详情、不点赞 / 评论 / 关注、不改设置、不绕过验证码或风控；不在平台侧保存密码或 Cookie。登录失效、页面改版、代理 / 断网都返回 `skipped` / `failed` 与真实原因。

### 后果

- 抖音图文发布后第二天就能自动回数据，不再依赖公开链接或人工登记。
- 列表标题常是「标题 + 正文首行 + 话题」，匹配用的是带边界的开头匹配；平台如果大改标题展示方式，会如实记 `skipped`，不猜。
- 2026-12-08 本机真实一轮：库内已发布抖音作品 1 条（「应届生转行简历初筛通过法」），创作中心列表读到播放 7、点赞 0、评论 0、分享 0、收藏 0，发布日期 2026-12-08，标题匹配成功并写入 `media_metrics`（`source=auto`）。当日本机系统代理未监听，真实抓取期间临时关闭系统代理，抓完已恢复为开启。
- 单测覆盖计数与「万」单位、列表行解析、精确 / 边界匹配、同名歧义、一图多作品、全空跳过、抖音不要求 `external_url`、每平台 5 条、平台间降级、跳过不占额度与迁移约束；真实抓取不在单测里跑。

### 不做

不采集他人作品或私域；不打开作品详情、不点赞 / 评论 / 关注、不改平台设置；不做多账号、不绕过验证码 / 风控；不改六维 / 五维评分、收入口径与首页入口；不把作品数据混进收入看板；不做公众号 / 视频号数据（本轮仍不采集）。

## ADR-095｜ego 采集不依赖系统代理：先探活，本机回环代理没监听时临时直连

- 状态：已采纳（2026-12-09）
- 关联：ADR-084（作品数据自动采集）、ADR-093（模型用量）、ADR-094（抖音作品数据）、ADR-085（跳过不耗额度）、`docs/modules/media.md`、`HANDOFF_PROMPT.md`

### 背景

本机系统代理固定指向 `127.0.0.1:36600`。代理客户端没开时，ego lite 的 Chromium 对任何外网页面都报 `ERR_PROXY_CONNECTION_FAILED`，作品数据采集、选题雷达、结构样本、模型用量这些只读桥接整轮 `skipped`；2026-12-08 抖音作品数据真实验证时就靠临时关闭系统代理才跑通，之后又恢复开启。自动任务每天 05:20 / 04:40 / 06:00 在主人可能还没开代理客户端时运行，会直接落空。

`ego lite 0.6.4.31` 没有可用的代理开关：`ego-browser --help` 与 `ego-browser skill` 没有代理参数，`local-ego-daemon` 与 UI 资源里没有代理设置，`profiles()` 只返回 `Profile 1 / zero`，CDP 实测没有 `Network.setProxyOverride`；`Target.createBrowserContext(proxyServer: "direct://")` 虽然能建隔离直连上下文，但拿不到主人已登录的 Cookie，不能用于发布与后台采集。唯一带 Chromium `--no-proxy-server` 的时机是启动浏览器，而浏览器由 ego 服务（`ego.exe --startup-ego-browser-service`）常驻启动，重启会打断主人正在用的窗口。

### 决策

1. **先探活，不猜。** 桥接每次调 ego 前只读当前用户的 WinINET 设置（`ProxyEnable` / `ProxyServer` / `AutoConfigURL`），对本机代理做短超时 TCP 探活。代理可用、没配代理、走 PAC 都保持原路径；PAC 不接管。
2. **本机回环代理没监听时临时直连。** 只有系统代理是 `127.0.0.1` / `::1` / `localhost` 且端口连不上时，桥接在同一个地址和端口起一个**纯转发中继**，ego 子进程跑完立即关闭。中继支持 HTTPS 的 HTTP CONNECT 隧道、普通 HTTP 绝对 URI 与 SOCKS5 CONNECT（同一端口按首字节识别，兼容混合端口代理）；不做 TLS 中间人，不改系统代理 / 注册表 / 启动项。
3. **兜底不了就明确停。** 代理不是本机地址、PAC、设置读不懂或中继起不来时，不启动 ego，直接返回 `proxy: unavailable` 和原因；只读采集按 `skipped` 处理并释放当天额度，发布类按原规则降级，不写假数字、不跑空一轮。
4. **结果带代理模式。** 桥接的发布 / 评论 / 作品数据 / 模型用量 / 雷达 / 结构样本结果新增 `proxy: system | direct | none | unavailable | unknown`，日志同时写原因。`direct` 表示这次走了临时直连中继。
5. **接口与只读边界不变。** 不改平台侧工单格式、不改 ego 脚本、不改空间接管规则、不改评分与收入口径；中继只做字节转发，不读正文、不落盘、不存 Cookie。
6. **测试不跑真浏览器。** 探活覆盖可用 / 拒绝 / 超时，中继用本机 echo / HTTP 服务覆盖 CONNECT、SOCKS5 与绝对 URI，决策用注入的设置与探活结果覆盖 system / none / direct / unavailable / unknown。

### 后果

- 2026-12-09 本机系统代理未监听时，抖音作品数据真实采集成功：播放 7、点赞 / 评论 / 分享 / 收藏 0，结果 `proxy: direct`；同端口可连时再跑一次，结果 `proxy: system` 且行为不变。
- 直连中继到 `www.baidu.com:443` 的 HTTPS 请求返回 `200`，说明隧道转发可用。
- 残留风险：中继只在 ego 调用期间占用该回环端口，若代理客户端恰好在这几十秒内启动，可能短暂报端口被占用，调用结束即释放；代理在 ego 跑到一半才恢复时，本次仍走中继。
- 首次真实失败留下了卡住的 `media-publish` 页面，下一次运行会复用它；本次验证前手工关闭了托管的旧页面。这类「页面卡死」不是代理本身的问题，后续可在只读脚本失败时考虑不再保留旧页面。

### 不做

不改系统代理设置、不重启 / 替换 ego 浏览器、不装系统代理策略、不做 TLS 中间人、不复制 Cookie 到隔离上下文；不改发布与采集脚本、不改空间接管、不改评分与收入口径；不为非本机代理做远端兜底。

## ADR-096｜数据反馈与内容迭代 v1：先建管道，样本不足不下结论

- 状态：已采纳（2026-12-09）
- 关联：ADR-091（结构模板库）、ADR-084 / ADR-094（作品数据采集）、ADR-093（模型设置与费用）、`docs/modules/media.md`、`docs/reviews/2026-12-09-feedback-loop.md`

### 背景

结构模板库 v1 已能把公开样本归纳成模板并注入文案生成，作品数据采集也已覆盖小红书与抖音，但两者没有连接：生成文案时没有记录用了哪条模板，事后无法按模板、标题、长度、话题、配图或发布时间归因。主人 2026-12-08 要求发布后按数据反哺内容与模板，并明确这一步必须闭环，但当前真实数据只有 1 条小红书与 1 条抖音作品有数据，远不足以支撑结论。

### 决策

1. **记录模板归属。** `media_copies` 新增 `structure_template_ids`（JSON 数组，默认 `[]`）。`prepareCopies` 在生成每个平台文案时，把 `getStructurePromptContext` 实际生效的 active 模板 id 写进对应 copy；结构总开关关闭、没有 active 模板、平台不支持模板，或模型失败退回原文时为空数组。人改文案不改变归属；重新生成 draft 时随新模板一起刷新。模板版本取当前模板行的 `updatedAt`，不是逐次快照；模板改名或改骨架后，旧文案的归属仍指向同一 id。
2. **归因服务并入 media。** 新增 `src/modules/media/logic/feedback-service.ts`，不新建模块：它读的就是 media 自己的 `media_copies` / `media_metrics`，避免跨模块直接读表。模板名称与版本通过 `src/shared/contracts/structure-templates.ts` 新增的 `listStructureTemplatesByIds` 只读获取。
3. **分桶规则。** 默认窗口 90 天，按平台分开算，不跨平台混：结构模板（每个使用过的模板 id 各一桶，未使用模板单独一桶）、标题长度（≤10 / 11–20 / 21–30 / 31+）、正文长度（<300 / 300–599 / 600–999 / 1000+）、话题数（0 / 1–2 / 3–5 / 6+）、配图数（0 / 1 / 2–3 / 4+）、发布时段（00–05 / 06–11 / 12–17 / 18–23，按本机时区）。同一作品可同时属于多个模板桶，页面会标明「一个作品可计入多条模板」。
4. **数据口径。** 同一作品在窗口内可能有多天累计快照，归因只取 `collected_at` 最新的一条，不按天相加。指标用点赞 / 收藏 / 评论 / 分享均值；浏览只在窗口内至少一条作品读到非零值时给均值，否则显示 `—`，不把「读不到」当 0。
5. **样本门槛。** 单桶 ≥3 条作品，且该平台观测期 ≥7 天（最早发布日期到最新数据日期，按本地日历），才认为可下结论。平台不足时写「样本不足：…，不下结论」，桶不足时该行标「样本不足」。不足时不调用模型，不编造建议。
6. **AI 建议。** 只在有平台达到门槛时，把达到门槛的分桶统计交给现有「系统 → 大模型」设置，要求 ≤5 条 JSON 建议，每条带 `platform`、`text`、`confidence`、`sampleCount`、`basis`。服务端校验平台必须在达标集合内、样本数不超过该平台作品数；置信度按样本数收紧（<5 条只能 low，<10 条不能 high）。模型未配置 / 读取失败记 `skipped`，调用失败或输出不合格记 `failed`，两种情况都保留统计表，不出建议。
7. **结果落表。** 迁移 `0039_feedback_loop.sql` 新增 `feedback_analysis_runs`（每次分析一行，统计表与门槛结论存 `summary`）与 `feedback_insights`（建议行）。`(owner_sub, run_date)` 唯一：同一天已有非 failed 结果时直接返回它；只有上一次 failed 才在原行上重跑并替换建议。手动与每周任务共用同一条路径。
8. **调度。** `media_settings` 新增 `feedback_auto_enabled`（默认开启）、`feedback_weekday`（1=周一 … 7=周日，默认 1）、`feedback_time`（默认 `06:30`，本机时区）。运营循环每轮调用 `runWeeklyFeedbackTick`：不在配置的星期 / 时间窗口或开关关闭时返回 `null`；到窗口才跑一次，成功或样本不足都写 `feedback:last_run` 记下当天，失败下次轮询再试。
9. **展示。** `/admin/media` 在「作品数据」后新增「数据反馈」区并进页内目录：上次分析时间、窗口、样本数、状态、各平台统计表、建议列表（置信度与依据样本数）、样本不足提示、手动「立即分析」按钮。自动分析开关、星期与时间放在「运营规则」。建议只给人看，**不自动修改模板、不改评分、不改发布流程**。

### 后果

- 从下一篇文案开始，模板使用有记录；发布并回数据后可按模板与其他变量回查。
- 2026-12-08 真实库（复制一份并跑迁移后分析）：窗口 90 天，样本 2 条（小红书 1、抖音 1、公众号 0），小红书观测 3 天、抖音 1 天，0 个平台达到门槛，运行状态 `insufficient`，模型调用 `skipped`，原因为「没有平台同时满足每桶 ≥3 条作品且观测 ≥7 天，样本不足，不下结论」。没有生成建议，没有写假数字。
- 模型不可用、模型输出越界或样本不足时，页面仍能看到统计表与明确原因。
- 单测覆盖模板归属写入、分桶与门槛、样本不足、模型不可用降级、同日幂等、跨平台不混算、每周窗口判定；真实模型不在单测里跑。

### 不做

不改六维 / 五维评分、收入口径与发布流程；不删除历史数据；不自动启用 / 停用模板；不因为桶间差异自动调整排期或第每日上限；不采集他人作品、不新增平台数据源；不把建议写回 `structure_templates`。

## ADR-097｜闲鱼商品 ↔ 资产关联：卖的就是资产，不建商品体系

- 状态：已采纳（2026-12-08）
- 关联：ADR-057（闲鱼收入）、ADR-066（交付与经营）、ADR-067（订单回写与 5a 归因）、ADR-096（上一份 ADR）、`docs/modules/delivery.md`、`src/modules/delivery/logic/listing-asset-service.ts`

### 背景

主人 2026-12-08 拍板：闲鱼商品就是资产的延伸，卖的就是资产；归因与登记按「商品 ↔ 资产」关联处理，不另建一套商品数据 / 商品体系。现有 5a 归因只把订单归到平台 `commerce_listings`（知识包交付物），真实商品走的是本机开源工具，平台侧 `commerce_listings` 只有 1 条 `skipped`，订单卖出的到底是哪个资产一直看不清。

### 决策

1. **只加一张映射表，不建商品主数据。** 迁移 `0040_listing_asset_links.sql` 新建 `listing_asset_links`：`xianyu_item_id` 主键、`owner_sub`、`xianyu_item_title`（冗余展示）、`asset_object_id` 外键到 `objects.id`、`note`、`created_at`、`updated_at`。迁移只增不删、不写死数据；`asset_object_id` 可为空，表示「订单里见过但还没关联」。
2. **订单也记商品 ID。** 同一迁移给 `revenue_entries` 只增一列 `xianyu_item_id` 与索引；订单同步读本机工具的 `item_id` 后写入，同时用 `observeListingItem` 把它登记成未关联商品。历史订单没有 item_id，保持 NULL，不回填、不猜。
3. **商品列表三源合一。** `listListingAssetOverview` = 本机工具在售（只读 `GET /api/v1/items`，同一套 `XIANYU_BRIDGE_*`，3 秒超时）∪ 订单同步里出现过的商品 ∪ 已关联记录。未配置、工具没起、token 失效或返回形状不认识时返回明确原因并降级；页面另提供「手动登记商品 ID + 标题」入口（`register`），补足在售与订单都读不到的情况，不报错、不编商品。
4. **关联规则。** 一个商品最多关联一个资产（v1，不做多对多）；`linkListingToAsset` 校验资产属于本人、未删除且 `type=asset`，幂等 upsert，可改挂；`unlinkListing` 只把 `asset_object_id` 置空，不删除商品记录（铁律：不删除数据）。关联与解除都写审计。
5. **归因链路。** 订单（`revenue_entries.xianyu_item_id`）→ 商品（`listing_asset_links`）→ 资产（`objects.id`）。历史同步订单只有标题时，仅在规范化后标题完全一致且对应商品唯一时匹配；同一标题对应多个商品则不计，保持未关联。未关联订单保持原状，不参与「按资产」汇总。
6. **展示。** `/admin/delivery` 新增「商品 ↔ 资产」小节并进页内目录：商品标题 / 关联资产 / 订单数 / 成交额 / 操作；资产选择复用现有 `/api/objects` 搜索，不新造选择器。原「订单归因」小节增加「按资产」表（资产 / 商品数 / 订单数 / 成交额），只计已关联商品。
7. **接口与权限。** `GET /api/admin/listing-assets`（`system:read`）只读返回商品行、按资产汇总与在售降级原因；`POST`（`settings:write`）只接受 `link` / `unlink` / `register`（手动登记商品，不要求先有订单）。不改公开路由、首页入口、订单金额与收入口径。
8. **只读边界。** 不存账号密码 / Cookie / 密钥，不绕验证码 / 风控，不做多账号；在售列表只读，不改闲鱼工具鉴权，不加账号体系。读不到就如实降级。

### 后果

- 2026-12-08 真实库（只读查询）：`revenue_entries` 0 条、`commerce_listings` 1 条 `skipped`，订单侧可关联商品数为 0；本机 9000 端口工具存活，但 `.env.local` 的 `XIANYU_BRIDGE_TOKEN` 已失效（`/api/v1/items` 返回 401），在售列表读不到。因此当前真实可关联商品总数为 0，页面会显示降级原因；不伪造商品数。
- 新成交订单会自动登记商品，并在页面关联一次后进入「按资产」汇总；历史订单只能按标题完全一致匹配，关联不上的继续保持未关联。
- 2026-12-08 已按既有迁移路径应用到真实库：先 `VACUUM INTO` 整库备份为 `data/app.db.bak-2026-12-08T13-33-34-963Z`，再依次执行 0039 与 0040；迁移后 `__drizzle_migrations=41`、`listing_asset_links` 表存在且 0 行、`revenue_entries.xianyu_item_id` 列存在、`foreign_key_check=0`。
- 单测覆盖：在售读取失败 / 401 / 成功解析去重、订单同步写 item_id 与商品登记、关联幂等与改挂、解除不删记录、按商品归资产、历史标题匹配、作品拒绝关联。

### 不做

不新建独立商品体系或商品 CRUD；不做多对多、多账号、多平台商品；不改闲鱼工具鉴权或加账号体系；不改订单金额、日期、来源、收入看板与销售反馈口径；不改交付流程、首页入口、上传 / 解析 / 检索 / 图谱 / 打分 / 归档 / 导出；不删除任何数据。

## ADR-098｜闲鱼本机工具登录态自动续期：token 落本地文件，401 与定时双保险

- 状态：已采纳（2026-12-08）
- 关联：ADR-067（订单回写）、ADR-097（商品 ↔ 资产）、`src/modules/delivery/logic/xianyu-auth.ts`、`scripts/xianyu-auth-bootstrap.mts`、`scripts/ops-loop.mts`、`docs/modules/delivery.md`

### 背景

`XIANYU_BRIDGE_TOKEN` 是本机闲鱼工具签发的 24 小时 JWT（工具配置实测：access 1440 分钟、refresh 10080 分钟）。平台侧原来在进程启动时读环境变量，token 过期后订单同步与在售商品列表一起降级，只能每天重新登录、改 `.env.local` 再重启。工具已有 `POST /api/v1/auth/refresh`：用 refresh token 换新 access + 新 refresh，属于滚动续期；只要 7 天内刷新过一次，登录态就不会断。登录接口需要用户名密码，但工具当前已关闭登录验证码（`login_captcha_enabled=false`），可只在本机做一次性初始化。

### 决策

1. **token 存本地文件。** 登录态写 `data/xianyu-auth.json`（`accessToken` / `refreshToken` / `expiresAt` / `refreshExpiresAt` / `refreshedAt`）。`/data/` 已在 `.gitignore` 内；写入先写临时文件再 rename，并尝试 `0600`（Windows 上可能显示为 0666，实际保护依赖 gitignore 与用户目录权限）。仓库、数据库、审计、日志、测试与文档都不出现任何 token、refresh token 或密码。
2. **运行时读取，不绑启动。** 新增 `logic/xianyu-auth.ts` 的 `getXianyuToken()` / `xianyuFetch()`：每次请求读文件（30 秒内存缓存），文件不存在或格式坏掉才回落 `XIANYU_BRIDGE_TOKEN`。因此续期写完文件后无需重启平台进程；`ops-loop.mts` 不再在启动时固化 token。
3. **401 双形状都要认。** 工具鉴权失败实际是 **HTTP 200 + `{success:false, code:401}`**，部分路由 / 代理也可能是 HTTP 401。`xianyuFetch` 两种都识别；token 来自文件时刷新一次、写回文件、重试一次，最多重试一次。刷新请求用模块级 Promise 做 single-flight，并发请求只发一次 refresh；`env` 兜底 token 没有 refresh token，不尝试续期。
4. **定时续期兜底。** `scripts/ops-loop.mts` 每轮（10 分钟）调用 `ensureXianyuTokenFresh()`，剩余有效期 < 6 小时就刷新；结果写 `data/ops/status.json` 的 `xianyu_auth`（只有过期时间与原因，不含 token）。失败只记录，不拖垮订单同步、采集、发布与其它 tick。
5. **一次性初始化。** `npm run xianyu:auth` 跑 `scripts/xianyu-auth-bootstrap.mts`：从 `.env.local` / 进程环境读 `XIANYU_ADMIN_USERNAME`（默认 `admin`）与 `XIANYU_ADMIN_PASSWORD`，登录成功后写 token 文件。密码只在首次初始化时用，完成后从 `.env.local` 删除；只有文件丢失或 refresh token 也过期（默认 7 天没续期）时才需要再跑一次。
6. **降级边界不变。** 商品在售列表、订单同步仍按原规则：没配置 / 未授权 / 工具没起 → 明确原因并降级，不编数、不写半条记录。业务级 401 不再被当成「成功但 0 条」，订单同步会按 skipped 处理。不改商品 ↔ 资产、订单归因、交付、发布、评分与收入口径。
7. **只加续期能力。** 不绕验证码 / 风控，不做多账号，不改工具容器、数据卷或鉴权实现，不把密码或 token 写进代码 / 测试 / 文档 / commit。

### 后果

- 2026-12-08 用 `.env.local` 里的密码在本机工具登录成功，初始化写入 `data/xianyu-auth.json`：access 到期 2026-12-09T14:15:05Z，refresh 到期 2026-12-15T14:15:05Z；密码随后从 `.env.local` 删除。
- 真实验证：`GET /api/v1/items?page=1&page_size=100` 返回 9 条；真实调用 refresh 后 access 到期延后到 2026-12-09T14:15:59Z、refresh 到期延后到 2026-12-15T14:15:59Z，文件内容同步更新；把文件里的 access token 改成坏值后，`xianyuFetch` 收到业务 401、自动 refresh、重试后仍返回 9 条（`refreshed=true`）。
- 单测覆盖：文件缺失回落 env、文件优先、业务 401 触发 refresh 并重试一次、并发 refresh 只发一次、剩余 < 6 小时时 `ensureFresh` 刷新而 7 小时不刷新、env 兜底 401 不触发 refresh、无 token 时给出明确原因。`tsc --noEmit` 与相关 delivery 测试通过。
- 残留风险：若 ops-loop 连续停止超过 refresh token 的 7 天有效期，需要重新跑一次 `npm run xianyu:auth`；Windows 上文件权限位不保证 0600，实际保护依赖 `.gitignore` 与当前用户目录 ACL。

### 不做

不做多账号 / 多平台登录态；不改工具鉴权、验证码、风控或容器数据卷；不把密码长期留在 `.env.local`；不新增商品 / 订单 / 归因 / 收入逻辑；不在日志、审计、状态文件或页面展示 token 与 refresh token。

## ADR-099｜自媒体视频 V1 骨架：先做生成与审，不碰发布

- 状态：已采纳（2026-12-08）
- 关联：条目 44、ADR-091（结构模板库）、ADR-055（生成知识包）、ADR-054（需求主题）、`docs/modules/video.md`、`src/modules/video/`

### 背景

主人确认按「自媒体视频全自动创作链路」方案开工，先做 V1 骨架。第一期只做「生成与审」：从已审核来源生成脚本、字幕与分镜，人工审后导出文本素材包。草稿箱上传、剪映工程导出与平台推送留给第二期（同一 item，后续再派）。这一期不发布任何视频。

现有结构模板库已能按平台归纳图文写法。视频需要的时长、钩子类型、分镜数、字幕风格与 CTA 属于同一件事的不同维度，不另建一套平行系统。

### 决策

1. **复用结构模板，加 `kind`。** 迁移 `0041_video_studio.sql` 给 `structure_templates` 与 `structure_samples` 只增 `kind`（`article` / `video`，默认 `article`，旧行保持原值）与五个视频字段：`video_duration_sec`、`video_hook_type`、`video_shot_count`、`video_subtitle_style`、`video_cta`。结构样本的 `url` 改为可空，视频样本可以只记标题与结构拆解，不伪造链接。迁移按重建表方式扩平台约束到 `wechat_channels`，保留原索引与数据；只增不删。
2. **视频平台固定四个。** 抖音 / 视频号 / 小红书 / B站。图文平台仍为小红书 / 抖音 / 公众号 / B站；公众号与视频号不混用。
3. **新增 `video_jobs`。** 字段包括来源类型（`pack` / `demand`）、来源 id、平台、生成时实际注入的结构模板 id、标题、状态（`draft` / `reviewed` / `exported`）、`script_json`、`storyboard_json`、`qa_json`、导出路径、创建 / 更新时间。没有删除接口；重生成只覆盖当前行内容。
4. **来源只接已审核。** 生成知识包必须属于当前 owner；需求主题必须 `approved`。未审核题目在服务层直接 400，不落行、不调用模型。不自动写知识库、不改 `generated_packs` / `objects` / `assets`。
5. **生成内容。** 沿用现有 `createAssetAi` 与「结构模板注入」：按平台取启用中的视频模板，产出 3 个标题候选、3 秒钩子、分段口播（服务端按段落时长算时间码）、逐行字幕、分镜表（镜号 / 时长 / 画面 / 素材）、素材清单、封面文案、话题标签与预计时长。时间码只由服务端算，不让模型直接给毫秒，避免字幕与口播对不上。
6. **失败留原因，不编内容。** 模型未配置、调用失败、返回非 JSON、缺 3 个标题 / 钩子 / ≥2 段口播 / 分镜时整次生成失败，原因写 `qa_json.reason`；创建仍保留一行，脚本字段为空，之后可重生成。没有启用中的视频模板时照常生成，但写告警。素材路径只是占位，不生成图片 / 视频 / 配音文件。
7. **状态流转。** `draft` → `reviewed` → `exported`。只有 `reviewed` 能导出；`reviewed` 重生成会退回 `draft`；`exported` 不允许原地重生成。标记已审只接受 `{status:"reviewed"}`，没有发布、退回或删除接口。
8. **素材包导出。** 写到仓库的 `data/exports/video-<id>/`：`script.md`、`subtitles.srt`、`storyboard.md`、`materials.json`。重复导出只覆盖四个同名文件，不删除目录内其他文件。这一期不合成视频、不生成剪映工程、不上传草稿箱、不推送平台。
9. **页面与接口。** `/admin/media` 新增「视频工位」区并进页内目录：来源 / 平台 / 标题新建，列表（平台 / 标题 / 状态 / 时长 / 更新时间），详情（检查、脚本、字幕、分镜、素材），重生成、标记已审、导出。结构模板区加「视频」筛选与手工视频样本入口；生成模板按钮按图文 / 视频分组。接口在 `/api/admin/media/video-jobs` 与子路由；读用 `system:read`，写用 `settings:write`。
10. **第二期预留。** 剪映安装路径与本机草稿目录只做了只读探查（`%LOCALAPPDATA%\JianyingPro`，草稿根 `D:\projects_software\JianyingPro Drafts`，客户端 `11.6.0`；草稿 JSON 为加密形态，不可直接读写）。这一期不修改，不做工程导出。

### 后果

- 2026-12-08 真实库已按既有 `openDatabase` 路径应用迁移 `0041`：先 `VACUUM INTO` 整库备份为 `data/app.db.bak-2026-12-08T14-34-43-294Z`；迁移后 `__drizzle_migrations=42`、`video_jobs` 存在且 0 行、`structure_templates` 9 行与 `structure_samples` 14 行均与迁移前一致且旧行 `kind=article`、`foreign_key_check=0`、`integrity_check=ok`。未登录 `GET /api/admin/media/video-jobs` 返回 401，`/admin/media` 返回 200（当前本机 mock 登录态），均非 500；只读调用 `listVideoJobs` 返回空列表，`listVideoSources` 读到 9 个生成知识包与 7 条已通过需求。
- 真实库只读基线：迁移前生成知识包 9 份，已通过需求 7 条、待审核 9 条，结构模板 9 条（B站 / 公众号 / 小红书各 3），结构样本 14 条（B站 3 / 公众号 5 / 小红书 6）。按现有数据，9 份知识包与 7 条已通过需求都可作为视频来源；没有启用中的视频模板，首次生成会带「未注入结构要求」告警。
- 单测覆盖：模型不可用 / 非 JSON / 缺关键字段的降级、时间码与字幕对齐、素材占位路径、草稿 → 已审 → 导出状态流转、未审核需求拒绝、已导出禁止重生成、四个导出文件内容与重复导出幂等。真实模型与真实剪映不在单测里跑。
- 视频模块自包含在 `src/modules/video/`；结构模板仍只通过 `src/shared/contracts/structure-templates.ts` 跨模块读取。公众号文案、图文发布、反馈与收入逻辑不变。

### 不做

不做发布、草稿箱上传、剪映工程导出、视频合成、TTS、平台推送；不接未审核题目；不自动写知识库；不改公众号流程与图文发布 / 反馈逻辑；不绕风控；不存密钥；不删除任何数据或文件。

## ADR-100｜自媒体视频 V1 第二期：本地质检、剪映导入包与平台草稿箱

- 状态：已采纳（2026-12-08）
- 关联：条目 44、ADR-099、`docs/modules/video.md`、`src/modules/video/`、`scripts/media-bridge.mts`

### 背景

第一期完成了脚本、字幕、分镜生成与人工审、文本素材包导出，但没有质量闸门、没有剪映衔接、也不能把成片送进平台草稿箱。第二期补齐这三块，仍然不做正式发布：视频号与公众号永远由人点发表。

剪映本机版本为 11.6.0，草稿根目录是 `D:\projects_software\JianyingPro Drafts`。实际只读检查确认 `draft_content.json` / `draft_meta_info.json` 为加密形态；`jianying-agent-cli.exe` 只有 fetch-feishu-doc / query-content / plan-patch / validate-patch / apply-patch，能修补已有草稿但不能从零创建，`canvas-draft.exe` 只有 inspect / downgrade。因此不能可靠地产出「双击就能打开」的工程文件，也不应伪造一个打不开的草稿。

### 决策

1. **质检是纯本地规则，不调模型。** `src/modules/video/logic/qa.ts` 定义八项检查：`hook_3s`（钩子非空且第一段从 0 秒开始）、`speech_rate`（每段字数 ÷ 时长 ≤ 5 字/秒）、`subtitle_length`（单行字幕平台上限：抖音 / 视频号 20、小红书 18、B站 24 字）、`timecode`（口播首尾相接、不重叠不断档；字幕落在总时长内）、`duration`（5 秒到平台上限：抖音 180、视频号 / B站 600、小红书 300 秒）、`materials`（清单非空、分镜有素材、路径不重复；名称对不上只 warn）、`sensitive_words`（本地保守违禁词表）、`title_hashtags`（标题数量 / 长度、话题数量 / 单话题长度按平台上限）。任一 `fail` 即整体 `failed`，`warn` 不拖成失败。词表只做提前拦截，不替代平台审核。
2. **状态机插在草稿与已审之间。** `video_jobs.status` 扩为 `draft / qa_passed / qa_failed / reviewed / exported`。生成成功即按质检结果落 `qa_passed` 或 `qa_failed`；生成失败仍是 `draft`。`reviewed` 只能由 `qa_passed` 直接标记；`qa_failed` 必须提交 `overrideReason`，理由与时间写入 `qa_json.review.override`，否则 400。质检未运行不能标记已审；已审 / 已导出不能重跑质检。重生成会重新质检，`exported` 仍不允许原地重生成。原有「未审不能导出」不变。
3. **质检结果落 `qa_json.review`。** 结构为 `{ version, status: pending|passed|failed, platform, checks[], runAt, override }`，页面逐项显示通过 / 注意 / 未通过；新增 `POST /api/admin/media/video-jobs/{id}/qa` 手动重跑。
4. **剪映只出导入包，不伪造工程。** 导出目录增加 `import-steps.md`，连同 `script.md`、`subtitles.srt`、`storyboard.md`、`materials.json` 共五个文件。`import-steps.md` 写明：打开剪映开始创作并按分镜排画面；按 `materials.json` 补素材；用「文本 → 智能字幕 → 导入字幕」选 `subtitles.srt`。不修改、不删除主人已有剪映工程。
5. **成片先登记再传。** `video_jobs` 增加 `final_video_path`、`draft_status`、`draft_url`、`draft_uploaded_at`、`draft_note`。页面支持填本机路径或直接上传 `.mp4 / .mov / .m4v`（≤500MB），上传文件落 `data/uploads/videos/`；换一条成片会清空上一次草稿结果。新增 `POST /api/admin/media/video-jobs/{id}/video-file`。
6. **桥接新增 `/video-draft`，只填不发布。** `scripts/media-bridge.mts` 新增 `video_douyin` / `video_wechat` 两个 ego 脚本与 `POST /video-draft`。抖音打开创作页上传成片、填标题 / 简介 / 话题，然后找「暂存离开 / 存草稿 / 保存草稿」并点击，**代码里没有点「发布」的分支**；视频号同理，只在已登录时填写并停发表前，**永不点「发表」**。结果分 `uploaded`（存了草稿）、`manual`（只填没存）、`skipped`（未登录 / 没桥接）、`failed`（异常），并写 `draft_note`。抖音若提示上次未发布视频，点「继续编辑」；若已有视频 / 标题 / 简介，不覆盖，返回 `manual`；不删除任何平台草稿。
7. **草稿箱只支持抖音与视频号。** 小红书 / B站 本期不传。视频号未登录时返回 `skipped` 并写明「不自动扫码」，本期不做视频号扫码登录。公众号流程完全不动。草稿箱上传要求 `reviewed / exported` 且已有成片。
8. **迁移只增不删。** `0042_video_qa_drafts.sql` 重建 `video_jobs` 以扩状态约束、加五个字段、把 `qa_json` 上限提到 20000；旧行 `final_video_path=NULL`、`draft_status='none'`，数据原样保留，索引重建。

### 后果

- 2026-12-08 迁移 `0042` 已按既有 `openDatabase` 路径应用到真实库：应用前自动备份 `data/app.db.bak-2026-12-08T14-45-34-809Z`；迁移后 `__drizzle_migrations=43`、新列齐全、`foreign_key_check=0`、`integrity_check=ok`。迁移前 `video_jobs` 0 行；之后真实测试写入 2 行，未清理。
- 抖音真实草稿验证：测试记录 `01M9B1X5N0R0F1RZJVBD80TEEY`，标题「测试：抖音草稿箱上传验证 2026-12-08」，成片为 4 秒 720×1280 的 `data/video-test/douyin-draft-test-2026-12-08.mp4`。真实模型生成后质检因字速 5.6 字/秒未通过，按页面规则填写覆盖理由「测试记录：只验证草稿箱上传，不发布；质检问题已知，人工覆盖」后标记已审。桥接上传后返回 `draft_status=uploaded`、`draft_uploaded_at=2026-12-08T14:46:14.952Z`、备注「已上传成片并填写标题 / 简介 / 话题，点了『暂存离开』，没有点发布」。随后用 ego 从抖音草稿箱「继续编辑」复核：标题、简介 `#测试`、4 秒视频都在，页面停在编辑态，未发布。该测试草稿保留，由主人决定是否删除。
- 视频号真实降级验证：测试记录 `01M9B21N8KXCRZGFTDQM4RZSV7`，打开 `channels.weixin.qq.com` 被重定向到登录页，桥接返回 `draft_status=skipped`、备注「视频号没有登录，已跳过；本轮不自动扫码，登录视频号助手后再传。」没有尝试扫码，没有伪造成功。
- 剪映结论：11.6.0 草稿加密且现有工具不能新建工程，因此第二期交付导入包而不是草稿目录；导入包落在 `data/exports/video-<id>/`，导入说明写进 `import-steps.md`。
- 测试：新增 `tests/modules/video-qa.test.ts`（八项规则逐项覆盖、平台上限差异、warn 不失败）与 `tests/modules/video-draft.test.ts`（未审 / 无成片拒绝、uploaded / manual / skipped / failed 落库、换片清空、平台限制、质检失败必须填理由、已审不重跑质检）；桥接脚本测试覆盖 12 个脚本且断言视频脚本没有「发布 / 发表」点击分支。全量 136 文件通过 / 3 跳过，1516 条通过 / 5 跳过；lint 0 error，`tsc --noEmit`、`npm run build`、主题与对比度检查全过。
- 边界：不发布、不自动点发表、不做多账号、不绕风控、不存密钥 / 密码 / Cookie；不修改或删除剪映工程、平台草稿与真实库测试记录；公众号流程不动。

### 不做

不做正式发布与定时发布；不做视频号扫码登录；不做小红书 / B站 草稿箱；不伪造剪映工程；不合成视频、不做 TTS；不改公众号图文流程、评分、收入与反馈逻辑；不删除任何数据或文件。

## ADR-101｜自媒体视频 V2：数据回流与反哺（视频指标 + 视频分桶）

- 状态：已采纳（2026-12-08）
- 关联：条目 44、ADR-096（图文数据反馈）、ADR-100（视频第二期）、`docs/modules/video.md`、`docs/modules/media.md`、`src/modules/video/logic/metrics.ts`、`src/shared/contracts/video-feedback.ts`、`scripts/ops-loop.mts`

### 背景

视频 V1 已经能生成、质检、导出并把成片送进草稿箱，但没有「发出去之后」的数据。当前 `video_jobs` 只记工位内状态，成片是否真的发布、平台实际标题与公开链接、播放 / 点赞 / 评论 / 分享 / 收藏 / 完播率都无从得知；图文已有的数据反馈也只按图文分桶，不能回答「哪种视频结构、钩子、时长、发布时间更有效」。

平台只读能力必须如实看待：本机桥接的 `metricsPlatforms` 只有 `xiaohongshu` 与 `douyin`，视频号未登录时只能跳过，B站没有指标通道；抖音创作中心列表真实可见的是播放 / 点赞 / 评论 / 分享 / 收藏，实测列表还有划走率与文案展开率，但没有完播率。完播率不能拿划走率反推。

### 决策

1. **发布登记回 `video_jobs`，不另建作品主数据。** 迁移 `0043_video_metrics.sql` 给 `video_jobs` 只增 `published_at`（ISO 时间）、`published_title`（平台实际标题）、`external_url`（公开链接，可空）。人工在平台发布后回到工位登记；只允许 `reviewed / exported`，发布时间不能晚于当前时间，链接只接受 http(s) 且 ≤500 字。登记不改状态机、不触发发布、不删除任何数据。
2. **视频指标独立成表。** 新建 `video_metrics`：`job_id` 外键、`collected_at`（本地日期键，每天一条）、`views / likes / comments / shares / collects` 五个可空整数、`completion_rate`（0–1，可空）、`followers_delta`（平台级，可空）、`note`、`source`（`auto / manual`）。唯一键 `(job_id, collected_at)`，同日重采 upsert；`note` 只记录「哪些字段后台未显示」，不写估算值。采集尝试另建 `video_metric_collect_runs`，每次尝试一条，`ok / skipped / failed` 都留平台与原因。
3. **采集复用图文框架，不新开守护进程。** `src/modules/video/logic/metrics.ts` 沿用图文指标的时间窗、同日 upsert、每轮最多 5 条、作品间 2.5 秒间隔、跳过 30 分钟冷却、每作品每天最多 3 次、跳过不耗额度。运营循环在图文采集之后调用 `runAutoVideoMetricCollectTick`，本地每天 05:20 后跑一次；整轮都跳过时释放当天 `last_run`，允许当天重试；桥接连不上或抛错记 `skipped / failed`，不拖垮其它 tick。
4. **平台路径按真实能力分流。** 抖音使用已登记的实际标题，交给桥接 `POST /metrics/collect`，桥接只读创作中心内容管理列表；小红书只在有公开链接时按链接交给桥接；视频号与 B站本期没有只读指标通道，直接记 `skipped` 并写明「视频号未登录 / B站未接入」，不打开浏览器、不猜数据。桥接地址或 token 未配置时整轮 skipped，不写半条记录。
5. **字段只存能读到的。** 抖音列表解析扩展 `completionRate`，只匹配字面「完播率 / 完播」加百分数，且必须 0–100%；划走率、文案展开率明确不算，超过 100% 丢弃，读不到存 NULL。其余字段读不到同样存 NULL，不写 0 冒充真实值；`note` 列出缺失字段。粉丝增长只有平台级数据时先留空，本版不伪造到单条视频。
6. **页面显示最新值与采集原因。** `/admin/media` 视频工位列表新增「最新数据」列；详情新增「发布与数据」区：发布状态、最新一条指标与采集日期、最近一次采集的 `ok / skipped / failed` 原因，以及发布时间 / 实际标题 / 公开链接输入和「登记发布」按钮。数据不可用时显示原因，不显示假数字。
7. **视频分桶与图文分开。** `feedback-service` 新增视频汇总：只读有 `published_at` 的 `video_jobs`，按 `job_id` 取窗口内最新一条 `video_metrics`；维度为结构模板、钩子类型、时长档（≤30 / 31–60 / 61–120 / 121+ 秒）、发布时段（0–5 / 6–11 / 12–17 / 18–23）。图文原有计数、分桶与建议语义完全不变；视频使用独立的样本数 `video_sample_count`、达标平台数 `video_sufficient_platforms` 与建议 `kind='video'`。
8. **门槛与图文一致。** 单桶 ≥3 条作品且平台观测 ≥7 天才下结论；不足写「样本不足，不下结论」，不调用模型。视频指标均值对 NULL 透明：只按有值的作品求平均，全部缺失显示 `—`。达到门槛后模型最多给 5 条建议，服务端校验平台、kind 与样本数，并按样本数收紧置信度；模型不可用只出统计表。
9. **反馈页并列两个视图。** `/admin/media`「数据反馈」在同一区域先显示图文统计，再显示视频统计（均播放 / 均点赞 / 均评论 / 均分享 / 均收藏 / 均完播率），样本数与达标平台分别显示；建议列表标「图文 / 视频」。不把视频数据混进图文桶，也不改图文指标口径。
10. **迁移只增不删。** `feedback_analysis_runs` 只增两个视频计数列（默认 0）；`feedback_insights` 重建以增加 `kind`（默认 `article`）并扩展平台约束到 `wechat_channels / bilibili`，旧建议原样复制为 `article`。`video_jobs` 三个新列可空，旧行保持原值。

### 后果

- 2026-12-08 迁移 `0043` 已按既有 `openDatabase` 路径应用到真实库：应用前自动 `VACUUM INTO` 备份为 `data/app.db.bak-2026-12-08T15-38-06-022Z`；迁移后 `__drizzle_migrations=44`，`video_jobs` 三个新列存在，`video_metrics` / `video_metric_collect_runs` 存在，`foreign_key_check` 为空，`integrity_check=ok`。
- 真实库现状（只读）：`video_jobs` 2 条，均为 `reviewed`，`published_at` 全为 NULL；`video_metrics` 0 条、`video_metric_collect_runs` 0 条、`kind=video` 的结构模板 0 条、反馈分析 0 次。因此本次没有可采集的真实视频，也没有写入任何视频指标；页面会显示「尚未登记发布 / 未采到数据」。
- 真实后端可见性核查：`npm run media:check` 返回 `token=true`、`metricsReadOnly=true`、`metricsPlatforms=["xiaohongshu","douyin"]`；视频号未登录、B站未接入。抖音创作中心真实列表（图文作品）可见播放 / 点赞 / 评论 / 分享 / 收藏，另有划走率与文案展开率，未见完播率；视频作品没有真实发布样本，未把图文列表的可见性当成视频结论。完播率读不到时保持 NULL，不做任何反推。
- 测试：新增 `tests/modules/video-metrics.test.ts`（9 条）、`tests/modules/video-feedback.test.ts`（3 条）、`tests/server/video-metrics-migration.test.ts`（3 条），并给 `tests/modules/douyin-metrics.test.ts` 补 2 条完播率用例；全量 139 文件 / 1533 条通过、5 条跳过，`lint` 0 error，`tsc --noEmit` 与 `npm run build` 通过，主题 / 对比度检查通过。迁移计数断言由 43 更新为 44。
- 边界：不改图文指标与反馈口径；不动公众号流程；不发布、不点任何平台发布按钮；不删除数据；不硬破解平台接口；测试使用内存库 fixture，不污染真实指标。

### 不做

不做自动发布与定时发布；不做视频号扫码登录；不做 B站 / 视频号指标；不从划走率、播放量或其它字段推导完播率；不做粉丝增长到单条视频的归因；不改图文反馈、评分、收入与交付逻辑；不新建视频作品主数据或跨平台账号体系；不删除任何数据。

## ADR-102｜AIHOT 热点与精选接入：只读公开 API、候选转需求、极简热点页

- 状态：已采纳（2026-12-08）
- 关联：条目 45、条目 47（后续关键词云）、`src/modules/ai-news/`、`src/lib/ai-news.ts`、迁移 `0044_ai_news.sql`、`scripts/ops-loop.mts`、`docs/modules/ai-news.md`

### 背景

主人指定 aihot.news 是最重要的信息来源之一：每天抓热点与精选文章，作为 AI 新闻素材；后续关键词云也要复用同一批条目。现有系统已有需求主题、生成知识包与自媒体运营，但没有任何外部热点源，也没有把「今天有什么值得写」沉淀成候选的地方。

先做了只读调查：站点公开提供 `llms.txt`、`openapi-v1.json` 与 `/api/v1/` 接口，`robots.txt` 明确允许 `/api/v1/`；接口匿名只读、不需要登录或 API Key，返回精选条目、热点榜、分类与时间等公开字段。站点要求 `Accept-Encoding: gzip`，同一 IP 每小时最多 150 次、同一接口最短 60 秒；个人非商业使用免费，但要求保留来源与署名。因此不需要浏览器渲染、HTML 抓取或任何风控绕过。

### 决策

1. **只走公开 JSON 接口，不用浏览器。** 每次采集固定两个请求：`GET https://aihot.news/api/v1/items?mode=selected&window=24h&limit=100&by=timeline`（精选）与 `GET https://aihot.news/api/v1/hot-topics`（过去 48 小时热榜）。带 `accept-encoding: gzip`、明确的 User-Agent 与署名；带 ETag 做条件请求，304 视为成功且不写重复条目。不使用 cookie、登录态、账号或任何反爬绕过。
2. **数据落两张新表，只增不删。** `ai_news_items` 存公开字段：标题、AIHOT 摘要、原文 / 站内 / 事件页链接、来源站点、分类、发布时间、发现时间、首次 / 最近入库时间、AIHOT 评分、热榜名次 / 信号数 / 来源数、`is_selected` / `is_hot`、原始单条条目。`ai_news_runs` 每次抓取一条：触发方式、状态、精选 / 热榜条数、新增 / 更新、分类统计、HTTP 状态、失败原因、耗时。不存正文全文、图片、作者账号或 Cookie。
3. **同题合并，不按天重复。** `url` 唯一；`title_hash` 是标题 NFKC + 小写 + 去空白标点后的 SHA-256。采集时按 `external_id` / `url` / `title_hash` 三路查找已有行；同题先由精选建行，热榜后来只补名次与信号数。`title_hash` 只建普通索引、不建唯一约束，避免跨天同名标题被错误合并。
4. **分类优先站点，缺失才推断。** 精选条目直接用站点 slug（`ai-models / ai-products / industry / paper / tip / opinion`）；缺失或热榜条目按关键词粗分，落 `category_inferred=1`，页面上标「推断」。不把推断当站点事实。
5. **失败可见，不写假条目。** 两个接口各自请求；一个失败记 `partial`，两个都失败记 `failed`，格式不对也记原因；只有成功解析的条目才入库。手动刷新与每日调度共用同一服务，手动最短间隔 5 分钟，冷却期只写一条 `skipped` 记录、不访问 AIHOT。
6. **调度并进现有运营循环。** `scripts/ops-loop.mts` 每轮调用 `runAiNewsCollectTick`，本机时间过 07:10 且当天没跑过才跑；默认 `07:10`，可用 `AI_NEWS_COLLECT_TIME` 改。跑过写 `settings` 的 `ai-news:last_run`；当天已跑返回 null，不新增常驻进程。失败留在 `ai_news_runs`，当天不自动重试。
7. **候选转需求，只到 pending。** 新增 demand 契约 `createAiNewsDemandTopic`：channel 固定 `aihot`，`source_topic_id = ai-news:<itemId>`，状态 `pending`，写审计。`approveAiNewsItem` 幂等；重复通过返回原需求主题。不自动 approved、不送自动审核、不自动装配、不生成知识包。
8. **入口是极简「AI 热点」页。** 运营第二列新增 `/admin/ai-news`，复用 `AdminPageShell` / `OperationsDirectory` 与毛玻璃目录，导航仍在 `src/components/directory.tsx` 一处维护。页面顶部一行显示今日抓取条数、上次抓取时间与分类分布（文字，不画图表）；下面是时间倒序列表：标题（新窗口打开原文）、来源、分类、时间、热度（热榜名次 / 信号数优先，其次 AIHOT 评分）。右上角「去 aihot.news」外链与「立即刷新」。不做无限滚动、搜索筛选面板、阅读全文或发文。需求主题页保留少量「AI 热点候选」与一键通过，主入口仍是这个页面。
9. **只读接口供页面与后续关键词云复用。** `GET /api/admin/ai-news` 支持 `category`、`date`（本机日期键）、`limit`，返回 `items / summary / lastRun`，不返回 `raw_json`。后续条目 47 直接读这张表，不另建采集链路。
10. **迁移重建 `demand_topics` 只为放宽 channel 约束。** SQLite 不能直接改 CHECK，按既有做法重建表并原样复制旧行，channel 增加 `aihot`；迁移期外键关闭、结束后仍跑 `foreign_key_check`。`ai_news_items` / `ai_news_runs` 全部新建，不删除、不改旧列。

### 后果

- 2026-12-08 迁移 `0044` 已按既有 `openDatabase` 路径应用到真实库：应用前自动 `VACUUM INTO` 备份为 `data/app.db.bak-2026-12-08T15-53-28-203Z`；迁移后 `__drizzle_migrations=45`，`demand_topics` 旧行保留，`ai_news_items` / `ai_news_runs` 存在，外键与完整性检查通过。
- 真实抓取一次（2026-12-08 15:53 UTC）：精选 19 条、热榜 10 条，新增 29 条、更新 0 条，耗时约 0.8 秒。分类分布：行业 7、产品 6、其他 5、教程 5、论文 4、模型 2。没有伪造条目，也没有自动生成需求主题或内容。
- 页面 `/admin/ai-news` 与只读接口已通过 `npm run build`；导航、主题 / 对比度检查通过。
- 测试：新增 `tests/modules/ai-news.test.ts`（9 条：归一化、同题合并、冷却、304、partial / failed、通过幂等、每日调度）与 `tests/server/ai-news-migration.test.ts`（2 条：合成旧库迁移；真实库只读副本演练）。全量 141 文件通过 / 3 跳过，1544 条通过 / 5 跳过；`lint` 0 error，`tsc --noEmit`、`npm run build`、主题 / 对比度通过。迁移计数断言由 44 更新为 45。
- 边界：不删除数据、不清 `node_modules`、不 push；不存密钥 / Cookie；不做多账号；不改公众号流程；不影响现有雷达；不自动发布或自动通过需求。

### 不做

不做 HTML 抓取、浏览器渲染或登录；不绕过频率限制；不抓正文全文、图片或作者账号；不做无限滚动、搜索筛选面板或全文阅读；不自动生成需求主题、不自动 approved、不自动装配知识包、不自动发文；不做多账号；后续关键词云只复用本表，不另建采集链路。

## ADR-103｜本地成片合成：Windows TTS + ffmpeg 拼图烧字幕，不接云渲染

- 状态：已采纳（2026-12-09）
- 关联：条目 44、ADR-099（视频 V1）、ADR-100（质检 / 剪映导入包 / 草稿箱）、ADR-101（视频指标）、ADR-077（知识包视觉图）、`docs/modules/video.md`、`src/modules/video/`、迁移 `0045_video_render.sql`

### 背景

视频 V1 / V2 已有脚本、字幕、分镜、质检、剪映导入包、草稿箱与指标回流，但缺「把素材变成一条真正 mp4」的环节：成片只能人工用剪映导出再上传。主人要求本期打通本地低成本合成，不接云渲染、不投硬件、不调付费 TTS，画面朴素可接受，精修仍走剪映。

开工前体检（本机实测）：`ffmpeg version 9.0.2-full_build-www.gyan.dev`，含 `libass` / `freetype` / `libx264` / `loudnorm` / `gradients`；Python 3.14.7，`edge_tts 7.3.1` 可联网合成（3.55 秒中文 mp3 实测通过）；Windows SAPI 已装 `Microsoft Huihui Desktop (zh-CN)`，离线 3.28 秒 wav 实测通过；中文字体有 `C:\Windows\Fonts\NotoSansSC-VF.ttf`、`simhei.ttf`、`msyh.ttc`，ASS 烧字实测正常。

### 决策

1. **只在本机合成，不加 Node 视频库。** 新增 `src/modules/video/logic/{timeline,probe,process,tts,render,render-service}.ts`，调用本机 ffmpeg / ffprobe / Python / PowerShell。支持 `FFMPEG_PATH` / `FFPROBE_PATH` / `PYTHON_PATH` / `POWERSHELL_PATH` 覆盖；ffmpeg 缺失时 `POST /render` 直接 400，不留「合成中」状态。
2. **配音双通道。** 逐段先试 edge-tts（`zh-CN-XiaoxiaoNeural`），单段失败退回 Windows SAPI（`System.Speech`，默认 `Microsoft Huihui Desktop`）。两条都失败才整次失败，并同时写出两边原因；不静音硬凑。声音可用 `VIDEO_TTS_VOICE` / `VIDEO_TTS_SAPI_VOICE` 覆盖；不接付费 TTS，不存密钥。
3. **以音频为主时钟。** 每段配音用 ffprobe 实测时长，按 30fps 取整到整帧；每镜时长 = 对应音频时长。字幕与脚本时间码最大差 ≤0.5 秒时保留脚本节奏，>0.5 秒时按实测音频重排。报告记录逐段 `plannedSec / durationSec / driftSec` 与 `sync.mode`。
4. **画面朴素但完整。** 按口播段落顺序取知识包在运营侧生成过的 `cover / flow / data` 图，循环使用；图片完整居中，空白用同图放大模糊填充，不裁掉标题。缺图用深色渐变占位，画面上方标「素材占位」。不做 Ken Burns、转场或复杂动效。
5. **字幕烧进画面。** 由脚本字幕生成 ASS：Noto Sans SC、单行 ≤16 字、底部安全区、黑色半透明字幕带；同时留一份与成片同时间码的 `render/subtitles.render.srt`。字幕路径在 render 目录内用相对路径，避免 Windows 盘符冒号破坏 ffmpeg filter。
6. **合轨与归一化。** 分镜按整帧拼接；音轨逐段 `apad` / `atrim` 到同长后 concat，`loudnorm=I=-16:TP=-1.5:LRA=11`；最后烧字幕、输出 H.264 + AAC、1080×1920、`+faststart`。成片必须校验宽高、时长（与时间线差 ≤1 秒）、音轨存在、文件 >10KB，任一不符记失败。
7. **状态与落库。** 迁移 `0045` 只给 `video_jobs` 增列：`render_status`（`none / rendering / ready / failed`）、开始 / 结束时间、实测时长、宽高、进度、失败原因、`render_report_json`。成功写 `final_video_path` 并清空旧草稿结果；失败写阶段与原因，保留旧成片路径与中间产物。进程重启留下的 `rendering` 超过 20 分钟后允许重新发起。合成中（`rendering` 未超 20 分钟）拒绝重生成与替换成片路径；手工换成片时清空合成状态、时长、宽高与报告，避免页面展示过期参数。
8. **接口与页面。** 新增 `GET/POST /api/admin/media/video-jobs/{id}/render`；`GET /video-file` 支持 Range 供 `<video>` 预览。视频工位详情新增「本地合成成片」：生成 / 重新合成、2 秒轮询进度、失败原因、成片预览、去草稿箱锚点，并写明「本地低成本合成，画面朴素；要精修走剪映导入包」。
9. **知识包视觉图经契约读取。** `media` 模块新增只读 `listPackEpisodeVisuals`，经 `src/shared/contracts/media-visuals.ts` 暴露；video 不直接读 media 表。只取 `cover / flow / data`，排除 2.35:1 的 `cover-wechat`；清单损坏、文件缺失或路径越界时返回空数组并走占位。

### 后果

- 迁移 `0045` 已按既有 `openDatabase` 路径应用到真实库：应用前自动备份 `data/app.db.bak-2026-12-08T16-02-58-609Z`；迁移后 `__drizzle_migrations=46`，九列齐全，旧行 `render_status=none`、`render_report_json='{}'`。
- 真实成片已跑通：知识包 `01M94HPM2WRTK1677HCYSVKCWN`（应届生转行简历初筛通过法）生成视频工位 `01M9B6A1FV4NRAX7JM4RBMNPNW`，8 段口播；生成时质检因字速与一条 21 字字幕未过，按页面规则填写覆盖理由「本地合成以实测配音时长为准，脚本预估字速偏快」后标记已审。真实合成使用 edge-tts 8 段全部成功，脚本 80 秒、实测音频 106.03 秒，最大段差 4.51 秒，字幕按音频重排；取知识包三张视觉图，无占位。成片 `data/exports/video-01M9B6A1FV4NRAX7JM4RBMNPNW/final.mp4`：3,984,047 字节、106.033 秒、1080×1920、30fps、H.264 + AAC 44.1kHz 双声道。音量检测 mean -19.1 dB、max -2.3 dB，无削波；人工抽帧确认封面 / 流程图 / 数据卡与字幕安全区正常。
- SAPI 通道单独实测：`synthesizeSpeech(..., order:["sapi"])` 生成 3.66 秒中文 wav，引擎与声音写入报告；edge-tts 不可用时按段回退，不拖垮整条视频。
- 测试：新增 `tests/modules/video-render.test.ts`（15 条：字幕换行、≤0.5 / >0.5 秒两种对齐、缺音频报错、分镜取图与占位、ASS 转义、成功 / 失败落库、未审拒绝、并发锁与 20 分钟过期、异步轮询、ffmpeg 缺失、替换成片清空旧报告、合成中禁止换片 / 重生成）与 `tests/server/video-render-migration.test.ts`（2 条）。全量 143 文件 / 1561 条通过、5 条跳过；lint 0 error；`tsc --noEmit`、`npm run build` 通过。迁移计数断言由 45 更新为 46。
- 页面与接口口径：合成成功会清空 `draft_status / draft_url / draft_uploaded_at / draft_note`，避免旧草稿指向旧成片；发布仍由人工在平台点，草稿箱仍只填不发布。

### 不做

不做云渲染、GPU、付费 TTS、Ken Burns / 转场 / BGM 自动配乐；不做剪映工程生成；不做自动发布与定时发布；不做视频号扫码登录；不做小红书 / B站指标；不改图文指标、反馈、评分、收入与交付逻辑；不删除任何数据、文件或平台草稿。

## ADR-104｜视频 V3：结构对标、本地录屏导入与结构版本迭代

- 状态：已采纳（2026-12-09）
- 关联：条目 44、ADR-099（视频 V1）、ADR-100（质检 / 草稿箱）、ADR-101（视频指标）、ADR-103（本地成片）、`docs/modules/structure.md`、`docs/modules/video.md`、`src/modules/structure/`、`src/modules/video/`、`src/shared/media/video-analysis.ts`、迁移 `0046_video_structure_loop.sql`

### 背景

视频 V1 / V2 / 本地成片已能把脚本变成 mp4 并回采指标，但结构模板仍主要来自图文样本：视频样本只有手工录入，缺「本地录屏导入」与「公开爆款对标」；模板修改会覆盖原行，旧视频任务无法知道自己当时用的是哪一版；结构库也没有按模板汇总任务与指标，无法回答「这条结构该保留、修改还是淘汰」。

本期只补这三块：本地录屏导入、公开页面视频样本采集、结构模板版本与数据建议。不下载 / 搬运平台视频，不登录他人账号，不绕风控；录屏只在本地处理。

### 决策

1. **本地录屏只在本机处理。** 新增 `src/shared/media/video-analysis.ts`：`ffprobe` 读时长 / 宽高 / 帧率 / 音视频编码 / 是否有音轨；`ffmpeg` 场景切换检测（默认阈值 0.3）切镜头，相邻切点不足 0.8 秒合并；镜头平均 <3 秒为快、≤8 秒为中、>8 秒为慢；在 10% / 50% / 90% 处抽 3 帧供人工判断字幕。字幕有无无法离线可靠判断，统一记 `unknown`，不猜。
2. **导入即复制，不改源文件。** `data/uploads/recordings/<id>.<ext>` 保存副本（`data/` 已 gitignore），源文件保持原位；文件上限 2GB，只接受 `.mp4 / .mov / .m4v / .webm`。导入结果落 `structure_samples`：`kind=video`、`source_type=local_recording`、`url=NULL`、`confirmed_at=NULL`、`status=pending`，结构 JSON 写时长 / 分辨率 / 镜头 / 节奏 / 抽帧路径；钩子、字幕风格、CTA 留空。导入也生成一条本地录屏素材，可被视频任务选入本地合成。
3. **公开视频样本只读列表。** 新增 `POST /api/admin/structures/video-collect` 与桥接 `POST /structures/video-collect`。按雷达关键词在抖音 / 小红书 / B站公开搜索页读取列表里公开可见的标题、链接、点赞、作者粉丝量、时长、发布时间与话题；只打开搜索列表，不打开他人视频页、不下载视频、不保存作者主页。视频号没有公开搜索页，直接 `skipped` 并提示手工录入。
4. **自动能填的填，不能填的留空。** 时长、点赞、粉丝量、赞粉比、话题、发布时间、低粉高赞标记自动写入；钩子类型、分镜数、字幕风格、CTA 留空，等人工在结构库补全。列表里解析出的 0 粉丝视为选择器抓错或平台未展示，按「读不到」存 `NULL`，不据此判低粉高赞；点赞与粉丝都可见且粉丝 ≤1 万、点赞 ≥1000、赞粉比 ≥1 才置 `low_follower_high_like=1`。
5. **视频样本必须人工确认。** `listPendingSamplesForPlatform(..., kind="video")` 只返回 `confirmed_at IS NOT NULL` 的样本；采集 / 录屏导入后都不能直接参与模板归纳。人工补齐五个视频字段（时长、钩子、分镜数、字幕风格、CTA）并可填结构拆解，确认后写 `confirmed_at` 与审计；已用于归纳的样本不能再改。
6. **模板修改生成新版本，不覆盖旧行。** `structure_templates` 增加 `version / root_template_id / parent_template_id`。`POST /api/admin/structures/templates/{id}/versions` 复制当前模板为新 `draft`，版本号取同家族最大值 +1，根 id 指向首版，父 id 指向被改版本；旧行与旧任务引用保持不变。注入视频生成时同家族只取最高 active 版本；旧任务仍显示它当时用的旧 id 与版本。
7. **结构库按模板汇总视频数据。** `listVideoTemplateUsageStats` 解析 `video_jobs.structure_template_ids`，按模板统计任务数、已发布数、有指标作品数、观测天数与播放 / 点赞 / 评论 / 分享 / 收藏 / 完播率均值，并给全站基线。达到「≥3 条有指标作品且观测 ≥7 天」才比较：均赞 ≥1.2 倍基线或完播率高 5 个百分点为「保留」，均赞 ≤0.7 倍或完播率低 8 个百分点为「淘汰」，其余「修改」；不足写「样本不足」与缺什么。
8. **页面保持现有运营页结构。** `/admin/media` 结构库新增视频筛选下的来源类型、低粉高赞、确认状态、视频结构、样本数 / 任务数 / 均指标 / 建议，以及「导入本地录屏」「采集爆款视频样本」「补全并确认」「改出新版本」。视频工位详情显示所用模板名与版本，并允许勾选本地录屏素材参与下一次合成；素材经 `src/shared/contracts/structure-recordings.ts` 读取，不跨模块碰表。
9. **合成支持录屏画面。** `video_jobs` 增加 `render_recording_ids`（JSON 字符串数组，≤20 条）。合成时把选中的本地录屏追加在知识包视觉图之后，按镜头循环；视频素材用 `-stream_loop -1 -t` 截取并缩放裁切，图片仍走原来的模糊填充；报告把来源记为 `recording`。文件缺失或不属于当前 owner 的 id 在选择时即 400，不静默跳过。
10. **只增不删的迁移。** `0046_video_structure_loop.sql` 只加列与索引：旧样本 `source_type=public`、`version=1`、`confirmed_at=NULL`；不动旧行内容。迁移文件用 `--> statement-breakpoint` 分隔语句，避免 drizzle 把多语句当单条执行。

### 后果

- 迁移 `0046` 已按既有 `openDatabase` 路径应用到真实库：应用前自动 `VACUUM INTO` 备份 `data/app.db.bak-2026-12-08T16-34-39-712Z`；迁移后 `__drizzle_migrations=47`，`structure_samples` 七个新列、`structure_templates` 三个新列与 `video_jobs.render_recording_ids` 均存在，旧行未被改写。
- 真实录屏导入：本机生成 12 秒三段色块样例，`importLocalRecording` 实跑得到样本 `01M9B847J30YGB5S2X8E00XE6A`，标题「V3 本地录屏导入验证」，时长 12 秒、2 镜、节奏中、640×360、H.264 + AAC、有音轨、抽 3 帧；副本 `data/uploads/recordings/01M9B847J30YGB5S2X8E00XE6A.mp4`，源文件未动；`confirmed_at` 为空，需人工确认。
- 真实公开采集（关键词「简历」）：小红书读到 5 条、新增 3 条、重复 2 条；B站读到 5 条、新增 2 条、重复 3 条；抖音搜索页返回空白地址、0 条，记 `skipped`（可能改版 / 需要登录 / 触发验证）；视频号无公开搜索页，记 `skipped`。共新增 5 条公开视频样本，均未确认，不参与模板归纳。
- 首轮采集把两站列表里解析到的 `0` 粉丝当成了真实值，导致 100 万赞的 B站视频被误标「低粉高赞」。已在桥接与服务端统一把 `0` 视为读不到，并把本轮 5 条样本的 `author_followers` 改回 `NULL`、`low_follower_high_like=0`、移除 `粉丝 / 赞粉比` 信号；重启桥接后实测返回 `followers: null`。本机当前没有可判定的「低粉高赞」样本，页面如实显示 0。
- 测试：新增 `tests/modules/video-structure-v3.test.ts`（14 条：节奏 / 抽帧 / 低粉高赞、公开样本字段与确认门槛、录屏导入与非法输入、模板版本家族、模板统计与建议、录屏素材选择与上限）并更新迁移计数断言；全量 144 文件 / 1575 条通过、5 条跳过；lint 0 error；`tsc --noEmit` 与 `npm run build` 通过。
- 边界：不下载 / 搬运平台视频；不登录他人账号；不打开他人主页；不绕验证码或风控；录屏只在本机 `data/` 下处理；视频样本未确认不参与归纳；模板改版不覆盖旧行；不删除任何数据或文件。

### 不做

不做平台视频下载、去水印、搬运或二次分发；不做他人账号登录、Cookie 复用、代理池或风控绕过；不做视频号公开搜索；不做自动确认样本或自动启用新版本模板；不做模型自动决定保留 / 淘汰，只给统计与建议；不在视频模块直接读写结构表；不做跨平台账号体系；不改图文生成、评分、收入与交付逻辑；不删除数据或文件。

## ADR-105｜花费实时看板：每 10 分钟读 DeepSeek 余额，按渠道可扩展

- 状态：已采纳（2026-12-09）
- 关联：条目 46、ADR-093（模型费用每日归集）、ADR-067（运营循环）、`src/modules/model-cost/`、`src/app/admin/delivery/page.tsx`、`src/components/cost-dashboard.tsx`、`src/app/api/admin/costs/route.ts`、迁移 `0047_cost_dashboard.sql`

### 背景

ADR-093 只在每天 06:00 之后同步一次余额，用量页还依赖本机桥接与登录态，经常只能得到 `partial`；「交付与经营」页因此看不到当天实时的余额变化。主人要求花费按 5–10 分钟刷新，DeepSeek 先接入，以后可能加别的渠道，结构必须可扩展；成本仍不能混进收入。

### 决策

1. **只挂运营循环，不新增常驻进程。** `scripts/ops-loop.mts` 每个 tick（10 分钟）调用 `collectCostChannelsTick`；每个渠道按 `poll_interval_minutes` 判断是否到点，带 90 秒容差，避免因几秒误差漏掉整轮。DeepSeek 默认 10 分钟，即每个 tick 一次。
2. **只读余额接口，不开浏览器、不重试。** 复用 ADR-093 的 `fetchDeepSeekBalance` 与密钥解析，只调 `GET /user/balance`；单次失败写运行记录就结束，等下一个轮询点再试，不做请求内重试或并发风暴。
3. **新表承接，旧表不动。** 迁移 `0047` 新增 `cost_channels`（渠道配置：`code / name / provider / unit / enabled / poll_interval_minutes`）、`cost_snapshots`（每次成功取数一行，同一天保留多条，含时间、余额、当日累计消耗 / 充值、来源、状态、脱敏摘要）与 `cost_sync_runs`（每次成功 / 失败 / 跳过的运行记录）。旧 `model_cost_*` 三张表与每日采集保持原样，页面改为统一读新表。
4. **消耗按余额差算，充值单独计。** 同一天按时间顺序比较相邻余额：下降差额累加消耗，上升差额累加充值；跨天从 0 重置。等价于「当天首条余额 − 当天最新余额 + 充值」，余额未变时今日消耗为 0，不会把充值算成负消耗。金额统一存「分」整数，页面用 `formatFen` 显示两位小数。
5. **渠道只加配置与取数函数。** `cost-channels.ts` 里登记定义（名称、单位、轮询间隔、`collect` 函数），DeepSeek 是第一条；采集循环、存储、看板与接口都遍历定义，以后加渠道不改页面与表结构。
6. **页面与接口。** 新增只读 `GET /api/admin/costs`（`system:read`），返回各渠道最新余额、今日消耗、近 7 天每日序列与更新时间。交付与经营「花费」区显示余额、今日消耗、近 7 天、上次更新时间与渠道表；客户端每 5 分钟拉一次接口，不整页刷新。最后成功快照 30 秒内显示「实时」，超过 30 分钟标「数据滞后」并带最近一次失败原因。
7. **失败可降级。** 没配 Key、鉴权失败、网络不可用都只写 `cost_sync_runs.status/reason`，不写假快照；采集异常被 ops-loop 单独 try/catch，不影响订单同步、发布、装配与其它 tick。

### 后果

- 迁移 `0047` 已应用到真实库：应用前自动备份 `data/app.db.bak-2026-12-08T16-47-51-031Z`；`__drizzle_migrations=48`，`cost_channels / cost_snapshots / cost_sync_runs` 建好，旧 `model_cost_snapshots` 仍为 1 行且未被改写。
- 真实跑两轮（2026-12-09 00:47 本地）：DeepSeek 余额 `1863` 分（18.63 元），两轮余额未变，今日消耗 `0`、充值 `0`；同日保留 2 条快照，`cost_sync_runs` 2 条 `ok`。看板读数与数据库一致，时间显示为本地时间。
- 测试：新增 `tests/modules/cost-dashboard.test.ts`（14 条：消耗、充值识别、跨天重置、同日多条、失败降级、无 Key、轮询间隔、停用、收入口径、更新时间）与 `tests/server/costs-api.test.ts`（3 条：401 / 403 / 200 只读）；迁移计数断言由 47 更新为 48。全量 146 文件通过 / 3 跳过，1592 条通过 / 5 跳过；lint 0 error；`tsc --noEmit` 与 `npm run build` 通过。
- 边界：不打印 Key；不写收入表、不写经营开支；不打开浏览器抓余额；不删除旧数据；不加常驻进程。

### 不做

不做充值 / 扣费接口，不做自动充值；不做用量页的高频抓取（逐日 token 仍走 ADR-093 每日采集）；不做其它渠道的真实接入（只留登记位与取数接口）；不改收入看板口径；不把 AI 成本写进收入或经营开支；不做推送 / 告警；不删除任何数据或文件。

## ADR-106｜需求主题 · 领域关键词词云：复用已有热点、五类分色、点选即雷达关键词

- 状态：已采纳（2026-12-09）
- 关联：条目 47、ADR-102（AIHOT 热点与精选）、ADR-083（选题雷达）、ADR-086（雷达关键词）、`src/modules/radar/logic/keyword-cloud*.ts`、`src/lib/keyword-cloud.ts`、`src/components/keyword-cloud.tsx`、`src/app/admin/demand-topics/page.tsx`、`src/app/api/admin/keyword-cloud/route.ts`、`src/app/api/admin/radar/keywords/route.ts`、迁移 `0048_keyword_cloud.sql`

### 背景

需求主题页原来只有手动输入关键词；主人要一个类似词云的区域，能一眼看到全网热点，尤其是第一手热点、工具信息、政策信息与前沿热点，并能点选把词加进雷达。计划要求复用已有数据，不另建采集链路。

### 决策

1. **只复用已有数据。** 来源固定为 `ai_news_items`（AIHOT 精选 / 热榜）、`radar_candidates`、`demand_topics` 与 `radar_settings.keywords`；不新增外部采集、不抓私域、不编词。AIHOT 已合规，雷达与需求本身只存公开标题 / 摘要。
2. **抽词规则可解释。** 中文用领域词典最长匹配 + `Intl.Segmenter`，相邻单字（如「初」「筛」）合并成 2–4 字词；英文保留 2–20 字符的工具 / 模型名（GPT-5、Claude、Sora、DeepSeek 等）；过滤停用词、平台噪声与常见人名；大小写与同义词归一（chatgpt → ChatGPT，人工智能 / 生成式 AI → AI，找工作 → 求职）。
3. **权重公式固定。** 频次 × 新鲜度（24 小时内 1，24 小时到 7 天线性降到 0.4，超过 7 天不计）× 来源权重（AIHOT 精选 1.0 > 热榜 0.85 > 雷达 0.6 > 需求主题 0.5 > 手动关键词 0.45），归一化到 0–1，取前 80 个词。
4. **五类分类先规则后模型。** 固定 `热点 / 工具 / 政策 / 前沿 / 求职转行`。优先用 AIHOT 站点分类与本地关键词规则；规则不确定的词一次性批量交给当前模型归类，结果写 `keyword_cloud_category_cache`，同词以后不再调用。模型没配、失败或返回不合法时按规则候选兜底，不阻塞词云。
5. **每日快照，只覆盖当天。** 新增 `keyword_cloud_snapshots`（日期、词、归一化键、分类、权重、排名、来源条数、来源统计、最近出现时间、生成时间、触发方式）。同一天重算先删这份 owner 当天的行再写入，旧日期历史保留；没有新数据时沿用上一份并标 `stale`。
6. **调度并进运营循环。** `scripts/ops-loop.mts` 在 AIHOT 采集后调用 `runKeywordCloudTick`，每天一次；当天已跑返回 null，不新增常驻进程。手动「刷新词云」5 分钟冷却，只读本地已采集数据，不触发 AIHOT 或平台请求。
7. **页面放在需求主题页顶部。** 沿用 `AdminPageShell` 与现有面板布局；字号随权重、颜色分五类；悬停显示来源条数与最近出现时间；点击加入雷达关键词（已加入的高亮，再点取消）。下方保留现有手动添加 / 删除。不做搜索框、拖拽或多页；移动端自动降为两列标签列表。
8. **点选复用雷达关键词存储。** 新增 `POST /api/admin/radar/keywords`，加入 / 移除直接改 `radar_settings.keywords`，下一轮抓取真的会用到；最多 20 个词，重复、超上限、不存在都返回 `changed=false` 与原因，不静默丢弃。
9. **接口均走管理员会话。** `GET /api/admin/keyword-cloud` 需要 `system:read`，返回最新快照、当前关键词与刷新冷却；`POST /api/admin/keyword-cloud` 需要 `settings:write`，手动重算一次；`POST /api/admin/radar/keywords` 需要 `settings:write`。
10. **迁移只增不删。** `0048_keyword_cloud.sql` 只新建两张表与索引，不改 `radar_settings`、`ai_news_items`、`demand_topics` 的旧列或旧行。

### 后果

- 迁移 `0048` 已按既有 `openDatabase` 路径应用到真实库：应用前自动 `VACUUM INTO` 备份 `data/app.db.bak-2026-12-08T17-01-06-828Z`；`__drizzle_migrations=49`，`keyword_cloud_snapshots` 与 `keyword_cloud_category_cache` 建好，旧表未改写。
- 真实库生成一次（2026-12-09 01:06 本地）：80 个词；来源为 AIHOT 29 条、雷达候选 47 条、需求主题 16 条、手动关键词 6 个；规则不确定的词模型归类并缓存 38 条。
- 前 20 个词：简历（求职转行，1.0000，33 条）、AI（前沿，0.3442，15）、模型（前沿，0.2327，8）、HR（求职转行，0.2264，12）、求职（求职转行，0.2205，10）、Claude（工具，0.2056，6）、面试（求职转行，0.1658，9）、模板（工具，0.1508，8）、智能体（前沿，0.1336，6）、工作（求职转行，0.1300，7）、安全（政策，0.1216，3）、失业（求职转行，0.1088，6）、招聘（求职转行，0.1065，3）、开源（前沿，0.1051，3）、大学生（求职转行，0.0967，5）、Factory（前沿，0.0946，2）、Code（工具，0.0909，3）、测试（前沿，0.0895，3）、研究（前沿，0.0893，3）、HappyWan（工具，0.0793，2）。
- 分类分布：工具 27、求职转行 21、前沿 17、政策 8、热点 7。当前主人的雷达关键词为 `简历 / 求职 / 转行 / 面试 / 应届 / AI热点`，与词云高亮一致。
- 测试：新增 `tests/modules/keyword-cloud.test.ts`（8 条：抽词与同义合并、五类规则、权重与新鲜度、模型归类缓存、同日覆盖与旧日期保留、无新数据沿用、刷新冷却、加入 / 移除）与 `tests/server/keyword-cloud-api.test.ts`（4 条：401 / 403 / 200、刷新鉴权、加入 / 移除、非法参数）；迁移计数断言由 48 更新为 49，平台技能清单补 `radar.keyword-cloud`。全量 148 文件通过 / 3 跳过，1604 条通过 / 5 跳过；lint 0 error；`tsc --noEmit`、`npm run build`、主题 / 对比度检查通过。
- 边界：不删除数据、不清 `node_modules`、不 push；不新增外部采集、不抓私域、不编词；模型不可用时降级为规则分类；没有新数据不伪造词云。

### 不做

不做搜索框、拖拽排序、多页词云或全文阅读；不做人工编辑词权重；不做跨账号共享词云；不自动把词变成需求主题或知识包；不自动通过需求、不自动装配、不自动发文；不抓评论正文、私信、作者账号或 Cookie；不新增外部采集链路，也不改动现有雷达采集的限速与跳过规则。

## ADR-107｜内容抓取 v1：公众号单篇受限、B站公开搜索与视频元数据、抓到即进素材池

- 状态：已采纳（2026-12-09）
- 关联：条目 42、ADR-102（AIHOT 热点）、ADR-083 / ADR-086（选题雷达与关键词）、ADR-055（生成知识包）、ADR-087（生成物自动进外库草稿）、`src/modules/capture/`、`src/lib/content-capture.ts`、`src/app/admin/capture/page.tsx`、`src/app/api/admin/capture/*`、`src/components/capture-controls.tsx`、迁移 `0049_content_capture.sql`、`scripts/ops-loop.mts`

### 背景

主人 2026-12-08 要求把「内容抓取」单独做成模块，覆盖公众号、视频号、抖音、小红书、B站的深度文章、热点与好卖的内容；抓到即进草稿，之后由 AI 出包、交付、运营。v1 先做公众号与 B站，其余平台如实降级，不硬闯风控。这是一条新的任务指令；蓝图第 3 节此前「B站没有合规公开入口、这一轮不接」的说法只约束当时那一轮，本 ADR 记录这次明确授权的例外，同时保留「不登录、不用 Cookie、不绕验证码与风控」的底线。

### 调查结论（2026-12-09 实测）

1. **公众号文章页**：直接 HTTP GET 在浏览器 UA 下能拿到完整文章（`og:title`、`js_content`、`var ct`、`nickname`），但本项目使用标明用途的抓取 UA 时，站点返回 18KB 验证页（「环境异常 / 完成验证 / 去验证」）。`mp.weixin.qq.com/robots.txt` 是 `Allow: /$` 加 `Disallow: /`，即不允许抓正文。按「站点 robots/条款禁止就停」与「不绕过验证码」，没有伪装浏览器 UA。v1 保留单篇链接解析代码与失败原因，但真实读取失败；要稳定读公众号需本机 ego 浏览器，本轮未接。
2. **公众号搜索**：没有公开搜索接口；Bing `site:mp.weixin.qq.com` 实测被忽略（返回通用结果），搜狗微信搜索返回空，DuckDuckGo 不可达。不实现关键词搜索，也不改用网页爬虫。
3. **B站关键词**：`https://search.bilibili.com/all?keyword=…` 公开结果页可直接读取，含 BV 号与标题；再用 `api.bilibili.com/x/web-interface/view?bvid=` 取公开元数据（标题、简介、时长、播放、点赞、发布时间、UP 主显示名、分区）。robots 未禁止 `/video` 与搜索页。实测「简历」抓到 6 条、入库 6 条。
4. **B站专栏**：`x/article/viewinfo` 与 `x/article/view` 在匿名请求下返回 `-352`（风控）；专栏 HTML 也只有客户端壳。没有换签名、带 Cookie 或模拟登录，v1 如实失败，页面写明原因。
5. **小红书 / 抖音 / 视频号**：公开页依赖登录态、签名参数或没有网页入口；v1 只做已知链接的占位判断并返回 `skipped`，不搜索、不抓取。雷达与作品数据链路保持原样。
6. **合规**：不登录、不用 Cookie、不绑个人账号、不下载视频 / 图片、不绕验证码 / 412 / -352；手动抓取最短间隔 5 分钟；每日只轮换 1 个关键词、每词最多 6 条元数据、条目间 0.7 秒。

### 决策

1. **新增独立模块 `capture`。** 业务自包含，通过 `index.ts` 暴露；页面、接口、调度与测试都在模块内，不跨模块引用内部文件。
2. **迁移 0049 只增不删。** 新建 `content_items`（平台、URL、规范化 URL、标题、标题哈希、公开作者名、发布时间、摘要、正文纯文本、平台分类、标签、来源类型、状态、白名单 `raw_json`、抓取时间、失败原因、需求主题 / 生成包 / 草稿回指）与 `content_fetch_runs`（平台、方式、来源、关键词 / 链接、状态、条数、失败原因）。`owner_sub + url_key` 唯一，状态 `candidate / draft / used / archived`，来源 `search / url / radar`。不存 HTML、Cookie、密钥、头像或账号编号。
3. **统一采集接口。** `fetchFromPlatform(platform, mode, keyword|url)` 返回 `ok / partial / skipped / failed` 与归一化条目；所有网络错误收敛成报告，不向页面抛网络异常。公众号关键词固定 `skipped`（robots + 无公开搜索）；B站支持关键词与视频链接，专栏失败只记原因；小红书 / 抖音 / 视频号固定 `skipped`。
4. **去重。** 链接去跟踪参数后按 owner 唯一；同一批与跨批都按 `url_key` 去重。落库前再查 `ai_news_items.url`，AI 热点已有的链接计重复，不重复导入。
5. **转草稿复用现有链路。** 不新建平行生成：单条「转为草稿」先用条目标题建需求主题（`channel` 按平台，`source_topic_id = radar:capture:<条目 id>`），用户点选即记通过并写备注；再调用现有 `generateKnowledgePack` → `generated_packs` → 自动建 `work / external / draft` 外库草稿。条目回写需求主题、知识包与草稿 id。生成物仍带「生成内容」标记，不自动打分、不进内库；失败保留条目与需求主题，可重试。
6. **调度并入运营循环。** `scripts/ops-loop.mts` 每天本地 `08:20` 后调用 `runCaptureCollectTick`；关键词复用 `radar_settings.keywords`，按本机日期轮换一个；雷达总开关关闭时跳过；公众号每天写一条 `skipped` 运行记录说明原因。失败当天不自动重试。
7. **页面与入口。** 「运营」第二列新增「内容抓取」（六个运营页）；页面含概览、关键词 / 链接抓取表单、素材列表（平台 / 标题 / 来源 / 时间 / 状态 / 转草稿）、最近运行记录与平台能力表。AI 热点页与内容抓取页可互相跳转；不新增首页入口。
8. **版权。** 只作内部素材与二次创作参考；列表保留原文链接与作者显示名；不整篇搬运发布、不自动发文。

### 后果

- 迁移 `0049` 已按既有 `openDatabase` 路径应用到真实库：应用前自动备份 `data/app.db.bak-2026-12-08T17-26-44-281Z`，`__drizzle_migrations=50`，`content_items` / `content_fetch_runs` 建好；`demand_topics=16`、`objects=988`、`radar_candidates=47`、`ai_news_items=29` 与迁移前一致，`foreign_key_check=0`、`integrity_check=ok`。
- 真实抓取：
  - B站关键词「简历」：搜索结果页 + 6 条视频公开元数据，`status=ok`，抓 6 / 新增 6 / 重复 0；其中包含「8分钟学会用Word制作简单的个人简历」（黛H老师）、「最强简历攻略」（取景框看世界）、「月薪2万！电气工程师的求职简历」（工控与或非）、「简历金圆券化」（扎姆）、「手把手带你做简历」（熊大胆来了）等。
  - B站视频链接 `BV1GJ411x7h7`：`status=ok`，新增 1 条。
  - B站专栏 `cv1`：`status=failed`，`B站接口 -352：-352`，未绕。
  - 公众号文章 `https://mp.weixin.qq.com/s/b6C1gWa0X9YFMAkSU_6uCw`：`status=failed`，原因「站点对非浏览器客户端返回验证页；按规则停止，未伪装浏览器 UA」；未写入条目。
- 测试：新增 `tests/modules/capture.test.ts`（16 条：公众号解析与验证页降级、B站搜索 / 视频 / 专栏归一化、链接规范化、抓取入库与跨批去重、公众号关键词跳过、小红书降级、412 失败、平台不匹配、运行记录、每日调度、转草稿与失败重试）、`tests/server/capture-migration.test.ts`（2 条）与 `tests/server/capture-api.test.ts`（4 条）；迁移计数断言从 49 更新为 50，平台模块清单补 `capture`、技能补 `capture.fetch / capture.convert`。全量 151 文件通过 / 3 跳过，1627 条通过 / 5 跳过；lint 0 error（23 条既有 warning）；`tsc --noEmit`、`npm run build`、主题 / 对比度检查通过。`/admin/capture` 页面返回 200，未登录接口返回 401。
- 边界：不删除数据、不清 `node_modules`、不 push；不登录、不用 Cookie、不绕验证码 / 412 / -352；不下载视频；不做公众号搜索；不自动发布。

### 不做

不做小红书 / 抖音 / 视频号的搜索或链接抓取；不做公众号关键词搜索或浏览器 UA 伪装；不做 B站专栏的风控绕过；不接 ego 浏览器；不做正文整篇搬运、自动发布、自动打分或自动进内库；不改 AI 热点、需求审核、生成知识包、公众号发布与收入链路。

## ADR-108｜公众号单篇改走本机 ego 浏览器：只读用户主动粘贴的一条链接

- 状态：已采纳（2026-12-09）
- 关联：条目 42、ADR-107（内容抓取 v1）、ADR-095（ego 代理检查）、`src/modules/capture/logic/ego-wechat.ts`、`src/modules/capture/logic/adapters.ts`、`src/components/capture-controls.tsx`、`scripts/media-bridge.mts`、`src/app/admin/capture/page.tsx`

### 背景

ADR-107 实测公众号文章页对项目抓取 UA 返回验证页，按「不伪装 UA、不绕验证码」停住，只保留失败原因。主人 2026-12-09 明确公众号是重点来源，要求改用 ego lite 浏览器：只打开主人粘贴的单篇 `mp.weixin.qq.com` 文章链接，按真实登录 / 正常浏览路径等页面渲染后读取标题、作者、发布时间与正文，按现有 `content_items` 入库并标注 via ego；不自动搜索、不每日抓取。

### 决策

1. **桥接加一条只读路由。** `scripts/media-bridge.mts` 新增 `POST /capture/wechat`，只接受带 `MEDIA_BRIDGE_TOKEN` 的请求与 `mp.weixin.qq.com/s...` 单篇链接；复用既有 ego Space 占用判定，在 `media-publish` 空间里正常打开页面，等 `#js_content` 出现后读标题、作者、发布时间与正文纯文本。页面停在验证 / 环境异常、文章被删除或没有正文时返回 `skipped` + 原因，不重试、不换 UA、不绕验证码。
2. **capture 模块只依赖桥接 HTTP。** 新增 `src/modules/capture/logic/ego-wechat.ts`：`HttpWeChatEgoClient` 调桥接，`weChatEgoFromEnv()` 读 `MEDIA_BRIDGE_BASE_URL` / `MEDIA_BRIDGE_TOKEN`。公众号 URL 模式改走 ego，不再直连文章页，也不在失败时偷偷回退到爬虫。桥接未配置 / 连不上按 `skipped` 记原因，不拖垮页面或运营循环。
3. **入库形状不变。** 仍是 `content_items`，`source_type=url`；`raw_json` 只增加 `via: "ego"`、来源域名与正文字数，不存 HTML、Cookie、登录材料。列表读 `via`，页面在作者后显示「via ego」。
4. **页面加入口。** `/admin/capture` 新增独立的「粘贴公众号链接」表单，只提交一条链接；原「粘贴链接抓取」保留给 B站和统一入口。文案写明单篇、低频、由本机 ego 浏览器打开。
5. **不扩大采集面。** 公众号仍然没有关键词搜索与每日抓取；运营循环的公众号每日记录继续写 `skipped`。ego 只用于用户点选的那一条链接。

### 后果

- 真实读取 `https://mp.weixin.qq.com/s/b6C1gWa0X9YFMAkSU_6uCw`：标题「【活动通知】简历优化模拟训练活动通知」，作者「海医就业驿站」，页面发布时间「2022年11月17日 22:52」，正文 811 字；`fetchContent` 返回 `ok`，新增 1 条，`source_type=url`、`via=ego`、状态 `candidate`。
- 测试：`tests/modules/capture.test.ts` 增至 18 条（新增 ego 读取与标注、验证页跳过、桥接未配置跳过）；`tests/server/capture-api.test.ts` 4 条不变；类型检查通过。
- 桥接不可用时页面与运行记录只显示 `skipped` 原因；不影响 B站抓取、转草稿与运营循环。
- 边界：不存密码 / Cookie，不登录他人账号，不自动搜索公众号，不绕验证码与风控，不整篇搬运发布，不自动发文；未改迁移与既有数据。

### 不做

不做公众号关键词搜索或每日自动抓取；不做浏览器 UA 伪装；不做失败后的直连回退；不读评论、私信、作者主页或账号编号；不改 B站链路、AI 热点、需求审核、生成知识包、发布与收入链路。

## ADR-109｜运营页三段分组 + 登录状态页与发布前预检

- 状态：已采纳（2026-12-09）
- 关联：条目 50、ADR-068、ADR-078（保活与掉线提醒）、ADR-085（发布空间接管）、ADR-089（选资产发布）、ADR-096（数据反馈）、`src/app/admin/media/page.tsx`、`src/lib/media-groups.ts`、`src/components/media-tabs.tsx`、`src/components/login-status-refresh.tsx`、`src/app/admin/media/login-status/page.tsx`、`src/modules/media/logic/login-status.ts`、`src/modules/media/logic/publish-service.ts`、`scripts/media-bridge.mts`、`scripts/ops-loop.mts`、`drizzle/0050_login_status.sql`

### 背景

`/admin/media` 从 ADR-068 起按操作顺序累积了 11 个区块（今日概览、选资产发布、运行状态、内容与发布、作品数据、数据反馈、线索与需求、运营规则、平台等），页内目录再全，首屏仍然只能看到零散一段；主人 2026-12-09 要求「运营页别太长、上手快」，并把所有平台的登录状态集中可见，发布前自动检测，避免「以为在线、其实平台已经掉登录」。

约束：不删功能、不改发布 / 生成逻辑、不改公众号流程；不存 Cookie / 密钥；不自动扫码、不绕风控；旧深链（`#media-structures` 等）不能断。

### 决策

1. **三组分区，不改区块本身。** 由 `src/lib/media-groups.ts` 声明 `produce / publish / data` 三组及各自锚点；`page.tsx` 的 11 个顶层 `<section>` 只加 `data-media-group`，区块顺序、id 与内容都不动。生产 = 结构模板 / 视频工位 / 内容与发布 / 线索与需求；发布 = 选资产发布 / 登录状态 / 运行状态 / 运营规则 / 平台；数据 = 今日概览 / 作品数据 / 数据反馈。`tests/modules/media-login-status.test.ts` 断言所有旧锚点都被三组覆盖且不重复。
2. **Tab 用受控 radio + CSS，不用条件渲染。** `src/components/media-tabs.tsx` 渲染隐藏 radio、`role=tab` 按钮和常驻的面板容器，可见性由 `input:checked ~ .media-tab-panels > [data-media-group]` 控制，SSR 首屏即只显示默认「生产」。所有面板始终挂载，表单状态、锚点、展开状态不会因切换丢失；客户端只补键盘方向键切换、`hashchange` 与跨组 TOC 点击前先切组。
3. **首屏一行概览 + 三个 Tab。** 概览由服务端算待办（待审需求 + 待处理线索）、待发（`queued` 文案 + 待发表公众号）、异常（当前故障 + 未登录账号类平台 + 心跳不新鲜），每项链到对应锚点；不在首屏再铺统计卡。页内目录按新分组显示小标题，仍只做页内定位；右侧第二列导航不变。
4. **登录状态集中一页。** 覆盖抖音 / 小红书 / 视频号 / 公众号 / 闲鱼（工具 9000）/ RAGFlow / LightRAG；每条显示状态（已登录 / 未登录 / 未知 / 可用）、上次检测时间、检测方式、说明与去登录指引。运营页内嵌一张只读表，另有独立 `/admin/media/login-status` 历史页。
5. **只读探活，拿不到就记「未知」。** 账号类平台优先走本机桥接 `POST /login-status`：ego 只读打开小红书发布页、抖音上传页、公众号后台或视频号助手，只判断是否跳到登录页 / 扫码页，不点击、不填表、不扫码；公众号已配置 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时按「官方凭据已配置」记已登录并注明未校验接口。闲鱼读 `data/xianyu-auth.json` 的 JWT 有效期，只读不续期；过期且还有 refresh token 记未知。RAGFlow 只读 `GET /v1/system/version`，LightRAG 只读 `GET /health`，200 记可用、401/403 记未登录。桥接未配置 / 不可达 / 返回 `null` 一律记未知并写原因，不猜成未登录。
6. **快照只增不删。** 迁移 `0050_login_status.sql` 新建 `login_status_snapshots`（平台、检测时间、`ok | missing | unknown`、说明 ≤300 字、来源 `ops-loop | manual | pre-publish`，无 Cookie / token / 页面内容），只追加不更新；页面读每个平台最后一条。运营循环每天在本机日历日期内只检测一次；「立即刷新」60 秒冷却，进行中的请求合并成一次。
7. **发布前预检只拦「明确未登录」。** `publishEpisode` 新增可选 `loginGuard`（一轮内每平台只探一次并缓存）；某平台返回 `missing` 时该平台文案不交给桥接、状态置 `paused` 并写「未登录，已跳过：…」，计入 `outcome.skipped`、审计记 `blockedPlatforms`，并通过既有 `OpsNotifier` 提醒「去登录」；`unknown` 不拦截，避免误伤。`dispatchDueEpisodes` 跳过全部文案都已 `manual` 或 `paused` 的期，防止每 10 分钟重复开浏览器。预检不自动扫码、不续期、不重试登录。

### 后果

- 迁移 `0050_login_status.sql` 已按既有 `openDatabase` 路径应用到真实库：先 `VACUUM INTO` 备份 `data/app.db.bak-2026-12-09T06-12-07-963Z`，`__drizzle_migrations` 50 → 51，`login_status_snapshots` 与两条索引建好。
- 测试：新增 `tests/modules/media-login-status.test.ts` 11 条（无桥接未知、桥接三态、桥接连不上、RAGFlow / LightRAG、快照只增、每日一次、刷新冷却、未登录跳过且不调桥接、unknown 不拦截、深链分组）；`media-bridge-scripts.test.ts` 扩到 13 类脚本（新增 `login_status`）；五个迁移测试计数 50 → 51。全量 153 文件通过 / 3 跳过，1654 条通过 / 5 跳过；`lint` 0 error（23 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 / 对比度检查通过。
- 页面核对：mock 实例（`AUTH_MODE=mock`，临时库）截图 `docs/screenshots/media-ia-{produce,publish,data}-1440.png`、`media-ia-publish-xl-1440.png`、`media-login-status-1440.png`。默认生产 Tab、页内目录三组、发布 Tab 5 个区块 + 7 行登录表、数据 Tab 3 个区块均正确；1440 正常字号与 `data-font-size="xl"`（1.25 倍）横向溢出均为 0；`#media-login-status` 深链自动切到发布组。
- 真实探活（2026-12-09 06:15 / 06:18 / 06:19 UTC）：按 `scripts/autostart.ps1` 重启桥接 / 运营循环 / 看门狗到新代码，运营循环首轮即写入 `ops-loop` 快照；随后「立即刷新」走 `refreshLoginStatuses` 写入 `manual` 快照，发布前 `createPlatformLoginGuard` 又写入 `pre-publish` 快照。真实结果：抖音 / 小红书 / 公众号 / 闲鱼 / RAGFlow / LightRAG 正常，视频号 `missing`「视频号助手跳到扫码登录页」；桥接日志三批检测均 ok，真实库没有 `mock-local-user` 行。截图里的登录状态仍是临时库夹具，只用于核对布局，不是这次真实结果。

### 不做

不删任何原有区块或功能；不改文案生成、发布规则、公众号页面填写与发表流程；不存 Cookie / 密码 / 会话，不自动扫码或续期登录，不绕风控；不做多账号；不把未知当未登录；不自动跳过后的重试排期，修好登录后由人或下一轮 tick 按原规则处理。

## ADR-110｜运营「河系视图」：列表 / 河系两层入口，六环节闭环星系

- 状态：已采纳（2026-12-09）
- 关联：条目 51、ADR-106（领域关键词词云）、ADR-109（运营页三段 Tab）、`src/lib/operations-galaxy.ts`、`src/components/operations-view-switch.tsx`、`src/components/operations-galaxy.tsx`、`src/lib/media-groups.ts`、`src/app/admin/media/page.tsx`、`src/app/admin/ai-news/page.tsx`、`src/app/admin/capture/page.tsx`、`scripts/verify-operations-galaxy.mjs`

### 背景

`/admin/media` 是运营六项里唯一带「生产 / 发布 / 数据」三 Tab 的页面，也是主人日常打开运营的落点。主人 2026-12-09 第 5 项要求运营首页可切「列表视图 / 河系视图」：列表保留现有三 Tab 与深链；河系把六个运营环节做成闭环星系，逐级放大到星系、地月，卫星打开右侧抽屉。核心目标是不迷路、能操作、功能不丢，不是炫技。

约束：不新增后端数据表；词云与摘要复用现有接口；列表视图完全保留；河系只是导航层，不复制页面功能；不引入 WebGL；性能与字号缩放可控；移动端默认列表。

### 决策

1. **入口挂在 `/admin/media`，不另起运营首页。** 六项运营的目录与图标栏不变；`/admin/media` 的现有三 Tab 作为「列表视图」原样保留，新增「河系视图」作为同一页面的导航层。这样旧深链、表单状态与目录高亮都不需要迁移，也没有第二套「运营首页」。
2. **配置单一来源。** 新增 `src/lib/operations-galaxy.ts`：六个节点（AI 热点 / 需求主题 / 生成知识包 / 自媒体运营 / 交付与经营 / 内容抓取）声明 `href`、图标、节点摘要、行星与卫星。自媒体运营的行星直接由 `MEDIA_GROUPS` 生成，卫星 id 就是原区块锚点，测试断言全部旧锚点被覆盖且不重复。新增节点 / 行星 / 卫星只改这一个文件。
3. **三层放大 + 抽屉。** 河系：中心黑洞 + 领域关键词词云（`GET /api/admin/keyword-cloud`），外圈六个节点与顺时针闭环箭头；`AI 热点 / 内容抓取 → 需求主题` 用一条虚线弦补上。星系：节点恒星 + 行星（子区域）。地月：行星 + 卫星（功能块）。点卫星打开右侧固定的非模态抽屉：标题、说明、最新摘要（打开时按需请求现有只读接口）、快捷审核（仅需求待审与雷达候选，复用既有 POST 接口）、「进入功能」与原页面链接。抽屉不复制表单，其他操作一律回原页面。
4. **防迷路三件套。** 左上角面包屑逐级可点；右下角位置雷达显示六节点、当前节点高亮与当前层级，点任一节点直接跳到该节点星系；右上角「白洞」一键回河系，「返回上一层」与 ESC 同义（先关抽屉，再逐级返回）。
5. **视图偏好与深链。** `localStorage["pakp.operations-view"]` 记住列表 / 河系。服务端与首帧固定渲染列表，客户端挂载后再应用偏好，避免水合跳动；带 `#锚点` 进入、移动端（≤720px）首次进入一律落列表。河系里点页内目录或任何 `#锚点` 会先切回列表，旧深链不失效。
6. **性能与动效。** 河系组件用 `next/dynamic`（`ssr: false`）点到才加载，首屏不为它付 JS 与接口请求；节点、行星、卫星数量静态，动画只用 CSS transform，没有 WebGL、没有 rAF。`prefers-reduced-motion` 下持续旋转与抽屉淡入全部关闭。字号继续用 `--fs-*` 随全局四档缩放，节点标签允许换行；截图脚本在 1440 与 xl 字号下断言节点 / 行星不重叠。
7. **移动端。** 默认列表并显示「可切河系」提示；切到河系后隐藏词云、缩小节点与雷达，保留六节点、行星、卫星与抽屉。390px 下横向溢出为 0。
8. **颜色跟随主题。** 只用 `--void-deep`、`--surface`、`--accent*`、`--text-*`、`--danger-fg / --warn-fg / --info-fg / --green-600` 等现有 token；词云五类颜色与需求主题页一致，不写第二套色板。

### 后果

- 新增 `tests/lib/operations-galaxy.test.ts` 17 条：六节点与闭环边、行星 / 卫星 id 唯一、自媒体行星星与 `MEDIA_GROUPS` 对齐、视图偏好与首屏规则、环形 / 词云坐标、面包屑、摘要优先级、快捷审核请求体、九类现有接口摘要提取。
- 新增 `scripts/verify-operations-galaxy.mjs`：独立端口 3145 + 临时库 + `AUTH_MODE=mock` + `.next-galaxy`，种子 6 条需求并生成词云，实测河系 6 节点 / 12 词、星系 7 行星、地月 3 卫星、抽屉摘要、快捷审核 4 条、位置雷达跳转、白洞、ESC、xl 不重叠、减弱动效、390px 默认列表与切河系；console error 0。截图 `docs/screenshots/operations-galaxy-{river,system-delivery,moon-cost,drawer-cost,drawer-review,radar}-1440.png` 与 `operations-galaxy-mobile-{list,river}-390.png`。
- 全量测试 154 文件通过 / 3 跳过、1671 条通过 / 5 跳过；`lint` 0 error（23 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 / 对比度检查通过。
- 河系摘要只读；快捷审核只覆盖需求待审与雷达候选两类已有接口。其他节点的操作仍回原页面，不新增写接口、不新增表。

### 不做

不改六项运营的 URL、目录顺序与页面内容；不删或重排 MediaTabs；不新增后端表 / 写接口；不做 WebGL 星系；不做节点拖拽、缩放、自动旋转布局；不在抽屉里复制结构化表单；不做多级权限细分；不自动把摘要里的数字做成新指标。

## ADR-111｜运营河系视图 2.0：独立全宽入口 + 与首页同源的 3D 星系

- 状态：已采纳（2026-12-09）
- 关联：条目 52、ADR-106（领域关键词词云）、ADR-109（运营页三段 Tab）、ADR-110（河系视图 1.0）；本 ADR 取代 ADR-110 第 1、5、6 条中关于入口位置、偏好应用与「不引入 WebGL / 雷达在右下」的部分，其余三层放大、抽屉、快捷审核与防迷路交互继续有效。相关文件：`src/app/admin/operations/page.tsx`、`src/components/operations-entry.tsx`、`src/components/operations-scene-canvas.tsx`、`src/lib/operations-scene.ts`、`src/lib/operations-galaxy.ts`、`src/components/operations-galaxy.tsx`、`src/components/operations-view-switch.tsx`、`src/lib/galaxy-three.ts`、`src/core/layout/nav.ts`、`src/components/directory.tsx`、`src/components/admin-shell.tsx`、`src/app/admin/media/page.tsx`、`src/app/globals.css`、`scripts/verify-operations-galaxy.mjs`

### 背景

ADR-110 的河系挂在 `/admin/media` 内部，第二列目录仍在；为了不引 WebGL，视觉只是中心黑圆 + CSS 星点，六节点平铺在中心周围，位置雷达在右下角。主人 2026-12-09 要求运营的第一入口就是河系页、全宽、没有第二列；视觉对齐首页河系录屏（3D 银河盘、黑洞、视差、镜头推进），雷达移到右上并做成圆形；列表页与深链完全不变，移动端仍默认列表。

参考素材：首页河系录屏 `PixPin_2026-12-09_18-53-01.mp4`；观感对标《戴森球计划》的星系与黑洞。约束：不删功能、不改列表与深链、不引付费库、不推仓库、不上真实平台探活。

### 决策

1. **两个 URL，河系成为运营第一入口。** 新增 `/admin/operations` 作为全宽河系页（不渲染 `.directory`，没有第二列）；六个列表页（需求主题 / AI 热点 / 内容抓取 / 生成知识包 / 交付与经营 / `/admin/media`）仍是原 `AdminPageShell` + 第二列 + 页内目录。`OperationsEntry` 在客户端判定：带锚点、显式选过列表、或从没选过且是移动端 → `router.replace` 到最近列表页；其余渲染河系。服务端与首帧统一渲染等待页，避免水合不一致，也避免手机上先建一遍 WebGL 再跳走。图标栏「运营」、目录第一条「河系视图」都指向 `/admin/operations`。
2. **单一偏好键 + 最近列表地址。** `localStorage["pakp.operations-view"]`（`list | galaxy`）是唯一视图偏好；`localStorage["pakp.operations-last-href"]` 只记最近访问的列表页与锚点，值与偏好分离。列表页挂载时刷新 last-href；河系的「列表」按钮用 `window.location.assign` 整页跳转（Next 的 `router.push` 在跨路由带上已有 hash 时会重复拼接，实测 `/admin/media#x` → `#x#x`），「河系」按钮先写 last-href 再 `router.push("/admin/operations")`。六个列表页的地址与 `#锚点` 全部不变。
3. **与首页共用渲染器和参数。** 从 `src/lib/galaxy-three.ts` 导出 `POINT_VERTEX`、`POINT_FRAGMENT`、`withAlpha`、`createGlowTexture`、`createPointsLayer`；`src/lib/operations-scene.ts` 直接复用 `buildSpiralArms / buildDiskHaze / buildDustLanes / buildStarField / buildCoreBulge`、`resolveGalaxyQuality / effectivePixelRatio` 与 `galaxyPaletteFor`。高画质档 58,600 粒子与首页一致；DPR 上限桌面 2、窄屏 1.5；60fps 上限；低性能设备或没有 WebGL 走海报 + CSS 星点的静态降级，不建场景。没有新增依赖或付费库。
4. **3D 河系结构。** 盘面有厚度、倾斜与滚转，约 90 秒一周慢转；指针移动做阻尼视差。六个节点在盘面轨道上，带轨道环、光晕与顺时针箭头，近大远小；节点与词云位置由 `Vector3.project(camera)` 每帧投影，经 `onFrame` 直接写 DOM `transform`，不触发 React 渲染。中心黑洞 = 不透光黑球（透明通道 + 高 `renderOrder`）+ canvas 生成的吸积盘纹理（椭圆环、渐变、加色混合）+ 光子环 + 两片 sprite 光晕；`hasFrame` 为真时隐藏 CSS 黑洞降级层。
5. **词云环绕黑洞。** 复用 `GET /api/admin/keyword-cloud` 快照，最多显示 80 词（实测夹具 67 词，落在 60–80 区间）；`wordOrbitPoint` 用黄金角与平方根半径把词撒在 0.40–0.58 的扁平环带里，字号按权重放大，深度决定透明度下限 0.55；中心给黑洞留出净空，词不压住吸积盘。分类颜色沿用需求主题页的五类色。
6. **雷达移到右上并重做。** 位置雷达改为画布右上角的圆形仪表：外圈、两道内环、24 个方位刻度、扫描扇形、六个节点圆点（当前节点高亮放大）与层级标题；点击圆点直接进入该节点星系。CSS 扫描动画在 `prefers-reduced-motion` 下停止，只留静态方位图。
7. **镜头推进与回拉。** 点节点进入星系时相机距离缩短到 0.62、方向偏移 0.34，返回河系时回原位；`prefers-reduced-motion` 下不跑过渡，只渲染一帧。星系 / 地月 / 抽屉、面包屑、白洞、ESC 与快捷审核仍按 ADR-110 工作；抽屉里的「进入功能 / 打开所属页面」会先写 `pakp.operations-view=list` 与 last-href，再回原页面并定位锚点。
8. **主题与字号安全。** 河系容器挂 `data-surface="cosmic"`，新增 cosmic 自定义属性（吸积盘、光晕、雷达、抽屉阴影等），不写裸色值；文字继续用 `--fs-*` 四档缩放，节点字号按权重乘系数；3D 画布不接管文字，主题切换时按 `themeId` 重建场景。`check:theme` 8 个主题块一致、字面量 22（低于基线 26）；`check:contrast` 41/41 通过。

### 后果

- 新增 `src/app/admin/operations/page.tsx`、`src/components/operations-entry.tsx`、`src/components/operations-scene-canvas.tsx`、`src/lib/operations-scene.ts`；改 `operations-galaxy.ts`（视图解析、last-href、3D 轨道/构图）、`operations-galaxy.tsx`（3D 舞台、屏幕覆层、圆形雷达）、`operations-view-switch.tsx`、`galaxy-three.ts`（导出共享原语）、`directory.tsx`、`admin-shell.tsx`、`nav.ts`、`media/page.tsx`、`globals.css`；`tests/lib/operations-galaxy.test.ts` 扩到 19 条，`tests/lib/nav-items.test.ts` 6 条改为新入口。
- 验收脚本改为 40 条需求夹具（压进 7 天窗口）→ 67 词；1440 / 1920 节点重叠 0；雷达在画布右上；设备 DPR 3 时场景 DPR 仍为 2；拦掉 WebGL 后 `.og-3d[data-mode=static]`、CSS 黑洞与 6 节点都在；减弱动效只画 1 帧且雷达不转；移动端首次进入回 `/admin/demand-topics`，显式切河系可用且 390px 横向溢出 0；深链 `/admin/media#media-data` → 河系 → 列表回到原锚点；console error 0。
- 性能（无头 Chrome + SwiftShader）：58,600 粒子，首帧约 78ms，平均绘制约 2.1ms，帧上限 60；首页同场为 58,600 粒子。真实 GPU 上的体感仍未量化。
- 截图（`docs/screenshots/`）：`operations-galaxy-v2-river-1440/1920.png`、`home-galaxy-compare-1440.png`、`-system-1440`、`-moon-1440`、`-drawer-1440`、`-radar-1440`、`-list-1440`、`-theme-pine-1440`、`-static-fallback-1440`、`-reduced-1440`、`-mobile-list-390`、`-mobile-river-390`。
- 全量测试 154 文件通过 / 3 跳过，1673 条通过 / 5 跳过；`lint` 0 error（23 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 / 对比度通过。

### 不做

不改六个列表页的 URL、内容、第二列与页内目录；不删 ADR-110 的三层放大、抽屉、快捷审核与白洞 / ESC；不把词云做成可点击筛选（词仍是标签）；不在移动端默认进河系；不做节点拖拽 / 缩放 / 手势；不做真实 GPU 帧率基准；不新增后端表或写接口；不推送远程仓库。

## ADR-112｜运营河系视图 2.1：星系与地月层的 3D 化

- 状态：已采纳（2026-12-09）
- 关联：条目 52、ADR-111（运营河系 2.0）；沿用 ADR-111 的入口、偏好、面包屑、白洞、雷达、抽屉与快捷审核。相关文件：`src/lib/operations-galaxy.ts`、`src/lib/operations-scene.ts`、`src/components/operations-scene-canvas.tsx`、`src/components/operations-galaxy.tsx`、`src/app/globals.css`、`tests/lib/operations-galaxy.test.ts`、`scripts/verify-operations-galaxy.mjs`

### 背景

ADR-111 把河系层做成了与首页同源的 3D 银河，但点进节点后的「星系视角」和再进去的「地月视角」仍是 DOM 卡片：中心一个渐变圆、行星与卫星沿百分比圆环平铺，没有体积、没有透视、没有真正的轨道。主人 2026-12-09 反馈这两层「还是平的、像贴上去的纸」，要求参考《戴森球计划》的星系 / 行星视觉：恒星有体积，行星在倾斜的 3D 轨道上公转，地月层从星系连续推近。

约束：不改导航信息架构与功能入口；不 push；commit 到 master；不引入付费库；字体与主题跟随全局；大字号下 3D 标签不重叠；全量测试、lint、typecheck、build、主题 / 对比度通过；无 WebGL 时仍可用。

### 决策

1. **一个场景、一个渲染器、一台相机。** 星系与地月不再新开 canvas 或页面：`OperationsScene` 增加 `level: river | system | moon` 与 `nodeIndex / planetIndex / planetCount / satelliteCount`。进入星系时，被点中的节点位置升起恒星；进入地月时，点中的行星停止公转，卫星绕它运行。河系 / 星系 / 地月的切换只改场景状态与相机目标，DOM 只换标签层，画布与 WebGL 上下文始终是同一个。
2. **星系层：恒星 + 倾斜轨道 + 球体行星。** 恒星用带临边昏暗的着色球（中心亮、边缘收暗）叠两层 sprite 光晕与放射状日冕贴图，约 1.35 秒一次的轻微脉动；不画成长曝光贴图。子区域行星按数量在 0.21–0.40（本地单位）的轨道上铺开，每条轨道有自己的倾角（0.08–0.26 rad）与略有差异的周期，行星位置由 `systemOrbitPoint` 计算，带 Z 纵深；行星球体使用程序生成的行星表面贴图（纬度色带 + 斑块）、标准材质高光与菲涅尔大气边缘光，并缓慢自转。点光源放在恒星中心，另加相机方向补光，保证背光面仍能读出表面。
3. **地月层：行星环带 + 环绕卫星。** 点中的行星再放大 1.2 倍，外加一圈贴在其轨道面上的细环带（进入地月才淡入；加色混合，透明度 0.12）。卫星按等角相位铺开，半径有少量错落，绕行星公转；小球的加色光晕让它在深空里像光点。卫星的标签以行星中心为原点向外排布，和行星标签同一套投影。
4. **标签仍是 DOM，天然朝向相机。** 场景每帧把行星 / 卫星的世界坐标投影回屏幕，`onFrame` 返回 `x / y / 屏幕半径 / 外排方向 / 近大远小系数 / 遮挡透明度`；DOM 按钮只写 `left/top` 之外的 `transform`、CSS 变量与透明度，不触发 React 渲染。屏幕半径用于把标签放到球体外面，外排方向避免标签压住球体；标签字号继续用 `--fs-*`，随全局四档缩放，透视只做 0.78–1.08 的轻微缩放。
5. **悬停高亮与点击推进。** 悬停 / 键盘聚焦行星或卫星时，场景把对应球体放大 8%（卫星 16%）、提高自发光与光晕，DOM 标签同步换成强调色；离开即回落。点行星进入地月，点卫星仍打开 ADR-110 的右侧抽屉；面包屑、白洞、返回上一层、ESC 与位置雷达行为不变。
6. **同一场景内的相机过渡。** 相机位置与注视点都改为阻尼插值：河系看原点、距离 10；星系看恒星、距离按宽高比与轨道尺寸计算；地月看当前行星、距离按卫星轨道计算。点行星时相机一边推近一边把注视点从恒星移到行星，约半秒完成，不切路由、不重建场景；`prefers-reduced-motion` 下直接跳到目标并只渲染一帧。相机的近远由纯函数 `sceneCameraDistance` 统一计算，窄屏 / 竖屏会自动后退，移动端不再把行星挤出画面。
7. **背景让位，而不是整体降透明度。** 进入星系 / 地月时，粒子银河的 `uOpacity`、河系轨道与箭头、节点光晕都按层级阻尼收暗（星系 26% / 3%，地月 12% / 0），不再给 canvas 整体加 CSS `opacity`，否则恒星与行星也会一起变灰；覆盖层加一层很淡的 `--cosmic-vignette` 聚焦。
8. **降级与复用不另起一套。** 仍然复用 ADR-111 的 `resolveGalaxyQuality / effectivePixelRatio`、主题调色板、DPR 上限、60fps 上限、海报与 CSS 星点。低性能或没有 WebGL 时不建场景，星系 / 地月退回原来可点击的静态舞台（`.og-stage-system / .og-stage-moon`）；减弱动效下建场景但只画一帧。新增的贴图全部用 canvas 程序生成，不引入付费库或远程资源。

### 后果

- `operations-galaxy.ts` 新增 `OPERATIONS_SYSTEM` 与纯函数 `systemPlanetPlacement / systemOrbitPoint / satellitePlacement / satelliteOrbitPoint / sceneCameraDistance / resolveSystemCameraDistance / resolveMoonCameraDistance`；`operations-scene.ts` 增加星体、轨道、卫星、环带、相机过渡与层级淡出；`operations-scene-canvas.tsx` 的 `focusIndex` 换成 `view + hoverIndex`；`operations-galaxy.tsx` 在 WebGL 分支渲染投影标签，静态分支保留原舞台；`globals.css` 增加 `.og-bodies / .og-body / .og-core-caption / .og-stage-hint / .og-focus-scrim`。
- 测试：`tests/lib/operations-galaxy.test.ts` 23 条（新增 4 条：行星轨道参数铺开且确定、公转位置有 Z 纵深与周期性、卫星等角铺开、相机距离随宽高比变化且真的把轨道装进画面）。全量 154 / 157 个文件通过、3 跳过，1677 / 1682 条通过、5 跳过；`lint` 0 error、`tsc --noEmit`、`next build`、`check:theme`（8 主题 98 token）与 `check:contrast`（41/41）通过。
- 验收脚本（临时库 + `AUTH_MODE=mock` + 3145 + `.next-galaxy`）：交付与经营渲染 7 颗 3D 行星；花费渲染 3 颗 3D 卫星；河系 → 星系 → 地月 → 抽屉全程画布仍是同一个；xl 字号下星系 / 地月 / 移动端标签重叠均为 0；无 WebGL 时静态星系 / 地月仍可点；减弱动效进入星系后帧数不增长；移动端 390px 横向溢出 0；console error 0。
- 性能（无头 Chrome + SwiftShader）：58,600 粒子场景下星系层测得约 121 次 rAF / 秒（脚本统计的是浏览器帧，不是 GPU 绘制时间），平均绘制约 2.1ms，首帧约 75ms；与河系同量级。真实 GPU 体感仍未量化。
- 截图（`docs/screenshots/`）：`operations-galaxy-v2-system-1440.png`、`-system-xl-1440.png`、`-moon-1440.png`、`-mobile-system-390.png`、`-mobile-moon-390.png`、`-static-system-1440.png`、`-static-moon-1440.png`、`-reduced-system-1440.png`，并保留河系与首页银河对照图。
- 已知取舍：月亮层中心行星的受光面朝向恒星，镜头在行星外侧，因此用相机补光保证可读；这不是严格物理光照。行星环带是风格化细环，不做遮挡阴影。

### 不做

不改六个列表页与 `/admin/operations` 的入口、路由、面包屑、白洞、雷达或 ESC；不删抽屉、快捷审核与摘要；不做行星拖拽 / 缩放 / 自由漫游；不做真实 GPU 帧率基准；不新增后端表或接口；不把抽屉里的摘要变成新指标；不 push 远程仓库。

## ADR-113｜运营河系视图 2.2：星体曝光、地月聚焦与小屏雷达

- 状态：已采纳（2026-12-09）
- 关联：ADR-112（运营河系 2.1）；沿用 ADR-111 的入口、偏好、面包屑、白洞、雷达、抽屉与快捷审核。相关文件：`src/lib/operations-scene.ts`、`src/lib/operations-galaxy.ts`、`src/app/globals.css`、`scripts/verify-operations-galaxy.mjs`

### 背景

2.1 把星系 / 地月做成 3D 后，主人 2026-12-09 指出三处观感问题：星系中心恒星叠加后过曝成纯白球，丢了体积；地月层里父级恒星、兄弟行星和银河仍在同一画面，像没切换场景；位置雷达在手机小屏上压住内容。需要在不改入口与交互的前提下只修视觉。

### 决策

1. **恒星不再是一张白圆片。** 星面贴图改成暖金底 + 大尺度对流亮斑 / 暗纹 + 米粒组织 + 少量太阳黑子，去掉整条 `coreWhite` 亮带；片元着色器把临边昏暗加深到 `0.3 + 0.7 · pow(facing, 0.62)`，并对贴图做一次 `mix(tex, tex², 0.32)` 压高光。日冕贴图中心留空、光线从星面之外起笔；内 / 外光晕不透明度降到 0.24 / 0.14，面积同步收小。点光源从 8.5 降到 7。
2. **行星按地貌分色。** 七颗行星各用一套地表色（锈红、海蓝、苔绿、紫晶、沙金、冰白、青绿），贴图有南北明暗、纬向条带、斜向云带与陨石坑；大气边缘光、光晕与自发光从该行星的强调色取色。主题仍决定银河背景，行星保留各自色调，不再都是灰蓝球。
3. **地月层只留中心行星。** 新增阻尼系数 `moonFocus`：进入地月时父级恒星整组缩到 1.5%（保留点光源给行星照明），兄弟行星缩到 3%，绕恒星的轨道线淡到 3%，银河背景从 26% 再压到 5%，中心黑洞随 `riverFade` 缩掉。中心行星放大 1.32 倍，大气壳同步放大并把边缘光提到 1.8，环带透明度提到 0.34；相机最近距离从 2.2 降到 1.72，地月 `fill` 提到 0.8（移动端 0.84），卫星轨道线在地月层反而更亮。
4. **小屏雷达缩成仪表。** ≤1100px 宽度改为 `clamp(112px, 15vmin, 142px)`；≤720px 改为 `clamp(64px, 20vmin, 88px)`，隐藏「位置雷达」标题与层级文字，六个圆点缩小但仍可点。地月层另加一层径向暗角，视线收在中心。

### 后果

- 新增截图 `operations-galaxy-v2-system-1920.png` 与 `-moon-1920.png`；三个层级现在都有 1440 / 1920 / 移动端 390 的截图。
- 验收脚本增加 1920 星系 / 地月截图、移动端雷达宽度（实测 78px）与「雷达 vs 标签 / 说明」重叠检查（0），并等待移动端列表切换栏挂载后再点击，消除骨架屏导致的偶发失败。
- 全量 154 / 157 文件通过、3 跳过，1677 / 1682 条通过、5 跳过；lint 0 error（23 条既有 warning）、typecheck、build、主题 8 块 98 token、对比度 41/41 通过；xl 字号星系 / 地月标签重叠 0，console error 0。
- 已知取舍：恒星视觉是风格化处理，不是物理黑体辐射；地月层保留的点光源仍按恒星原位置照明，没有做真实距离衰减；兄弟行星是缩成小点而不是完全删除，以保留连续过渡。

### 不做

不改导航信息架构、路由、入口、面包屑、白洞、雷达交互或 ESC；不删抽屉、快捷审核与摘要；不做行星拖拽 / 缩放 / 自由漫游；不新增后端表或接口；不 push 远程仓库。

## ADR-114｜闲鱼工具自动登录：refresh 失败后走账号密码兜底

- 状态：已采纳（2026-12-09）
- 关联：ADR-098（闲鱼 token 刷新）、ADR-109（登录状态页）；相关文件：`src/modules/delivery/logic/xianyu-auth.ts`、`src/modules/media/logic/login-status.ts`、`src/app/api/admin/media/login-status/xianyu/route.ts`、`src/components/login-status-refresh.tsx`、`scripts/media-bridge.mts`、`tests/modules/xianyu-auth.test.ts`

### 背景

主人 2026-12-09 反馈闲鱼工具页面又停在登录页，演示账号 admin/admin123 是过期提示，且不记得当前密码。原有 `xianyu-auth` 只有 access token（24h）+ refresh token（7d）+ 401 自动刷新；refresh token 也失效时没有恢复路径，只能人工重新初始化。密码此前重置过，临时写进 `.env.local` 后已删除。

约束：密码只由主人在本机 `.env.local` 提供；不写进代码、文档、测试、日志或 commit；不绕过风控、不做多账号；失败如实报告，不反复尝试锁号；不改闲鱼工具本身代码。

### 决策

1. **凭据只放本机环境。** `xianyuCredentials` 从 `XIANYU_ADMIN_USERNAME`（缺省 `admin`）与 `XIANYU_ADMIN_PASSWORD` 读取；密码为空视为未配置。`.env.local` 与 `data/` 都在 `.gitignore` 内；错误信息只写工具返回的状态或 message，不拼接密码。
2. **三级恢复链。** `recover()` 先看文件里的 refresh token：未过期就调 `/api/v1/auth/refresh`；缺失、过期或刷新失败时调 `/api/v1/auth/login`（JSON `{username,password}`）换新 access + refresh，并用 `buildXianyuTokenState` 原子写回 `data/xianyu-auth.json`（保留滚动刷新）。`ensureFresh()` 在 token 缺失时也直接尝试密码登录；`xianyuFetch()` 遇 401（含工具 HTTP 200 + `code:401`）改走同一条 `recover()` 后重试一次。
3. **并发与锁号保护。** refresh 与 login 各自 single-flight，并发调用共用同一个 Promise；密码登录失败后在进程内冷却 5 分钟，冷却内直接返回失败原因，不再发请求。refresh 优先的路径不变。
4. **页面可见、可重试。** 登录状态探活仍不触发登录，但闲鱼项的说明固定包含「自动登录可用 / 不可用」。新增 `POST /api/admin/media/login-status/xianyu`（`settings:write`）：调用 `reloginXianyu()` 跑同一恢复链，成功后真实请求 `/api/v1/items` 验证并返回商品条数，失败返回具体原因；结果写一条 `manual` 快照。登录状态页闲鱼行新增「重新登录」按钮。
5. **ego 里的工具页面保持登录。** 发布桥接新增 `POST /xianyu/page-login` 与 CLI `npm run xianyu:page-login`：在 `media-publish` Space 打开工具 `/login` 同源页，把 `data/xianyu-auth.json` 的 `auth_token` / `refresh_token` / `auth-storage` 写入 localStorage，再打开首页确认不再停在登录页。不输密码、不改工具代码、不打印 token；桥接未配置或版本过旧时按钮只报「工具页面未同步」，不影响 token 恢复。页面「重新登录」成功后 best-effort 调用该接口。
6. **验证。** 先备份再故意把 `data/xianyu-auth.json` 换成坏 access + 坏 refresh：真实请求 `/api/v1/items?page=1&page_size=100` 先 refresh 失败、再用 `.env.local` 密码登录，写入新 token 并返回 9 条商品（`via=login`）。随后在当前有效 token 上再跑 `recover()`，返回 `via=refresh`，确认 refresh 优先、密码兜底未触发。`reloginXianyu()` 端到端再跑一次密码路径，返回 9 条商品且工具页面「已带登录态」。验证脚本与 token 备份用完即删，日志只打印状态与数量。

### 后果

- `xianyu-auth.ts` 新增 `login / recover / autoLoginConfigured / xianyuCredentials / xianyuAutoLoginConfigured / recoverXianyuToken / loginXianyu`；`ensureFresh` 结果增加 `via`，`xianyuFetch` 结果增加 `via`。
- `login-status.ts` 新增 `reloginXianyu` 与 `XianyuPageSyncResult`；闲鱼探活说明补充自动登录可用性。
- `media-bridge.mts` 新增工具页面登录脚本、`/xianyu/page-login` 与 `--xianyu-page-login`；桥接已按新代码重启，`/health` 返回 `xianyuPageLogin: true`。
- 测试：`tests/modules/xianyu-auth.test.ts` 新增 6 条（密码兜底、refresh 优先、失败冷却与不泄露密码、并发登录、无 token 时登录、登录后写回），全量 154 文件 / 1682 条通过、3 文件 / 5 条跳过；lint 0 error（23 条既有 warning）、typecheck、build、主题 8 块 98 token、对比度 41/41 通过。
- 已知取舍：登录失败冷却只在进程内生效；Next.js 与 ops-loop 两个进程各自最多 5 分钟一次，已足够避免连续试错，但没有做跨进程共享冷却。页面同步依赖 ego lite 可用；桥接不可用时 token 仍会恢复，页面同步显示失败原因。

### 不做

不改闲鱼工具本身代码；不新建账号、不切账号、不绕风控；不把密码或 token 写进代码、文档、测试、日志或 commit；不做跨进程登录冷却；不 push 远程仓库。

## ADR-115｜运营河系：自媒体卫星抽屉升级为可操作功能面板

- 状态：已采纳（2026-12-09）
- 关联：条目 55；ADR-110 / ADR-111 / ADR-112 / ADR-113（河系、星系、地月与抽屉）、ADR-109（运营页三段 Tab）。相关文件：`src/lib/media-panels.ts`、`src/lib/media-panel-data.ts`、`src/server/services/media-panel-service.ts`、`src/app/api/admin/media/panel/route.ts`、`src/components/media-sections.tsx`、`src/components/media-satellite-panel.tsx`、`src/components/operations-galaxy.tsx`、`src/app/admin/media/page.tsx`、`src/components/media-controls.tsx`、`src/components/media-asset-publish-form.tsx`、`src/components/login-status-refresh.tsx`、`src/components/structure-controls.tsx`、`src/components/video-workstation.tsx`、`src/app/globals.css`、`tests/lib/media-panels.test.ts`、`scripts/verify-media-panels.mjs`

### 背景

主人 2026-12-09 在地月视角打开「自媒体运营 → 发布 → 运营规则」时反馈：卫星抽屉只有标题、一句描述和一块只读摘要；底部「进入功能」「打开所属页面」两个按钮都跳回列表视图，等于在抽屉里什么都没做。要求点任何一颗自媒体卫星，抽屉里直接出现该流程对应的页面内容（数据、按钮、表单、开关都能用），3D 河系与地月保留，列表视图结构不变。

### 决策

1. **卫星 id = 面板 id。** `src/lib/media-panels.ts` 维护 12 个面板 id（与 `MEDIA_GROUPS` 的锚点一一对应）和标题 / 分组 / 深链；`operations-galaxy.ts` 给自媒体运营的每颗卫星加 `panel: anchor`，其余节点不填，继续使用只读摘要与快捷审核。测试锁定「面板 id ↔ 锚点」「每颗自媒体卫星都有面板」「非自媒体卫星不挂面板」。
2. **一套区块，两处渲染。** 把 `/admin/media` 的 12 个服务端区块抽成 `src/components/media-sections.tsx` 的客户端区块组件；列表页从服务端把数据当 props 传入，抽屉从新接口拿到同一形状的数据后渲染同一个组件。写操作、权限判断、校验与数据规则仍在原交互控件（`media-controls`、`media-asset-publish-form`、`login-status-refresh`、`structure-controls`、`video-workstation`）和服务层，不出现第二套业务规则。
3. **数据接口只读、复用现有服务。** 新增 `GET /api/admin/media/panel`（`system:read`），由 `buildMediaPanelData()` 调用页面原本使用的 `mediaOverview / listEpisodes / listCopies / metricReminder / listMetricsWindow / listStructure* / listVideo* / latestLoginStatuses` 等服务函数组装 JSON；不新增表、不新增写接口、不改任何口径。本机 `status.json` / `alerts.jsonl` 读不到时返回空值，不让抽屉整体失败。
4. **抽屉升级。** 桌面宽度 `clamp(560px, 48vw, 760px)`（1440 实测 691px），可点「全屏 / 还原」；头部吸顶，显示节点 · 行星、卫星名、「在列表视图中打开」兜底链接与关闭按钮；正文独立滚动；打开时焦点进入关闭按钮，关闭后回到触发卫星；ESC 仍逐层返回。移动端 ≤720px 为整屏 sheet（390 实测 390×844）。
5. **按钮收敛。** 删除「进入功能」「打开所属页面」；只保留一个次级兜底链接「在列表视图中打开」，仍写 `pakp.operations-view=list` 与最近列表地址，深链到 `/admin/media#<锚点>`。
6. **按需加载与即时刷新。** 抽屉面板用 `next/dynamic`（`ssr: false`）加载，河系 / 地月首屏不下载 12 个区块；打开才请求面板接口。交互控件新增可选 `onChanged`，写操作成功后抽屉重读面板接口，无需关闭重开；`router.refresh()` 仍保留给列表页。打开抽屉不卸载 3D canvas，场景继续动画（实测 116 rAF/秒）。
7. **不可内嵌的情况。** 本轮自媒体运营 12 颗卫星全部可内嵌，无空壳；其他五个运营节点不在本条范围内，仍保持原只读摘要 / 快捷审核。

### 后果

- 新增接口 `GET /api/admin/media/panel` 与 `buildMediaPanelData`；`/admin/media` 页面数据装配也改走同一函数，页面与抽屉不会再漂移。
- `operations-galaxy.ts` 的 `GalaxySatellite` 增加可选 `panel`；`SatelliteDrawer` 重排为吸顶头 + 滚动正文，并增加全屏开关。
- 12 个交互控件增加可选 `onChanged`（默认不传，列表页行为不变）。
- 验证脚本 `scripts/verify-media-panels.mjs`：真实数据库副本 + mock 身份，12 颗卫星逐个打开并截图 `docs/screenshots/operations-media-*.png`；抽屉宽度 691 / 无横向溢出 / 无旧按钮 / 有兜底链接；真实把「作品数据自动采集」改为关闭并保存，数据库 `media_settings.metrics_auto_enabled=0`、`audit_events` 留痕 `media.settings.update`、面板接口即时返回 `false`；移动端 390 整屏；xl 字号无溢出；console error 0。
- 已知取舍：面板数据一次取整页同一份，单次抽屉打开会比只取一块略重；这是为了不复制业务规则、不让页面与抽屉出现两套装配。面板接口仍是只读，所有写操作走原有接口。

### 不做

不改六个列表页与 `/admin/operations` 的导航信息架构、路由、面包屑、白洞、雷达或 ESC；不删列表视图任何区块、功能或锚点；不新增表、迁移或写接口；不把其他五个运营节点改成完整面板；不改评分、收入、发布与需求规则；不 push 远程仓库。

## ADR-116｜运营河系视图 2.3：词云随盘转、六颗「孢子」星球与往返叠影修复

- 状态：已采纳（2026-12-09）
- 关联：条目 56；ADR-110 / ADR-111 / ADR-112 / ADR-113（入口、河系、星系、地月与雷达）、ADR-115（卫星抽屉）。相关文件：`src/lib/operations-galaxy.ts`、`src/lib/operations-scene.ts`、`src/components/operations-galaxy.tsx`、`src/components/operations-scene-canvas.tsx`、`src/app/globals.css`、`tests/lib/operations-galaxy.test.ts`、`scripts/verify-operations-galaxy.mjs`

### 背景

主人 2026-12-09 反馈：银河盘在转，但词云和六个节点像贴在屏幕上不动，割裂感明显；六个节点是紫色小圆锥 / 纸片，要求改成《孢子》登录界面那种有体积、有大气边缘光、有光晕的发光星球；盘面偏低，黑洞没有垂直居中，底部大片空白；词云铺得太散，应紧贴黑洞 / 吸积盘聚成一圈；盘面太薄，需要 UFO 式厚度；整体亮度层级不清；点进星系再返回后出现两层贴图叠影；大字号下节点标签溢出星球 / 卡片。六条反馈要求本轮全部并入，不拖到下一轮。

### 决策

1. **词云与节点进入盘面自转组。** 节点星球、闭环弧线、词云锚点统一挂到 `spin`，跟银河盘同一个 `rotation.z`；黑洞仍在 `tilt` 的中心。每帧把世界坐标投影回屏幕，DOM 只写 `transform / opacity / CSS 变量`，不触发 React 渲染；文字仍可聚焦、可点击、随全局字号缩放。
2. **词云贴盘聚拢。** 三圈离散半径（0.27 / 0.34 / 0.42，黄金角分布）替代铺满盘面；大词在外圈、近大远小（深度缩放 0.78–1.16），远侧整体降透明；光子环按椭圆 keep-out，词心不入黑洞；靠近节点星球的词自动淡出。桌面最多 36 词、移动端 22 词，字号按权重在 `--fs-12` 基础上放大到约 2.15 倍。
3. **六颗孢子式节点星球。** 每颗节点 = 球体 + 菲涅尔大气边缘光 + 贴合光晕 + 外层日冕 + 两颗微型卫星 + 一圈极淡轨道；六节点各有固定身份色（`OPERATIONS_NODE_COLORS`，core / accent / deep），共享一张程序生成的灰度云带贴图，缓慢自转、轻微脉冲，悬停 / 聚焦提亮并出现标签。删除原来的紫色圆锥 / 纸片装饰，闭环弧线只保留线本身。
4. **标签绑定 3D 锚点。** 标签是节点按钮内的 DOM 文字，每帧跟随投影点；默认在星球下方 8px，靠近左右边改 `start / end` 对齐，靠近底边翻到上方；大字号下不出画布、标签之间不重叠。桌面圆半径用投影半径，移动端收小并隐藏「n 个星系」副行。
5. **黑盘真正居中 + 超宽屏高度约束。** 桌面 / 移动构图 `centerY` 都改为 0.5，偏移为 0；同时给 `resolveOperationsComposition` 加高度上限：宽屏按宽度放大后，节点轨道 + 星球本体必须仍在画布内，16:9 / 1920 因此比纯宽度构图略小，不再裁掉最靠近相机的那颗星球。
6. **盘面加厚。** 在场景侧直接放大粒子 z 分布：旋臂 ×2.2、薄雾 ×5.5、尘带 ×1.6，不另写几何；侧看是一团有纵向扩散的飞碟状星云。
7. **亮度层级。** 去掉 `.og-nebula` 中心暗角，只保留外圈渐暗；黑洞中心最亮、向外递减；节点星球用高 renderOrder + 透明深度策略压住 `depthTest:false` 的银河粒子，保持「大星球明显比周围亮」。
8. **星系恒星与节点同皮肤。** 星系层恒星改用节点的共享灰度贴图 + 该节点 core 色 tint，并补同款大气边缘光；日冕 / 光晕 / 点光源取节点 accent / core，点进去前后同色系同风格。
9. **往返叠影修复。** 根因是返回河系时 `setView` 只切相机、不拆 `system`，恒星球与日冕留在节点星球背后。现在 `level === "river"` 时调用 `disposeSystem()`，共享贴图不进入 `ownedTextures`，避免把节点材质一起释放。验收脚本连续「进星系 → 白洞返回」3 次，检查 `systemActive === false`、`nodePlanets === 6`、单 canvas。
10. **降级与性能不变。** 继续复用画质分档、DPR 上限 2、60fps 上限、主题调色板、静态海报与 CSS 星河；`prefers-reduced-motion` 只渲染一帧；无 WebGL 不建场景。节点新增 6 个球体 + 6 个大气壳 + 12 个 sprite + 12 颗卫星，实测 58,600 粒子下仍约 121 次 rAF / 秒。

### 后果

- `OPERATIONS_ORBIT` 重新定义节点 / 词云半径与星球尺寸；新增 `OPERATIONS_NODE_COLORS`、`resolveOperationsLabelAlign`；`resolveOperationsComposition` 增加高度约束。
- `OperationsFrame` 增加每词 `scale / opacity`、节点 `radius / labelAlign / labelAbove` 与 `debug` 字段；`OperationsRuntimeStats` 同步暴露，验收脚本据此检查居中、裁切、往返残留。
- `tests/lib/operations-galaxy.test.ts` 扩到 28 条（六色唯一、三圈半径、标签贴边、超宽屏高度约束）。
- 验收实测：36 词；词云 3.6 秒平均位移 47.4px；1440 节点 / 标签越界与重叠 0；xl 标签越界与重叠 0；1920 节点 / 标签越界与重叠 0；压黑洞词 0；连续 3 次往返无残留；桌面 121 rAF / 秒、星系 105 rAF / 秒；无 WebGL、减弱动效、移动端默认列表与深链回位保持；console error 0。全量 155 文件 / 1691 条通过、5 跳过；lint 0 error（23 条既有 warning）、typecheck、build、主题 8 块 98 token、对比度 41/41 通过。
- 截图：`docs/screenshots/operations-galaxy-v3-river-{1440-a,1440-b,1920,xl-1440,roundtrip-1440,mobile-390}.png`，星系 / 地月 / 主题 / 静态 fallback 截图为同一轮刷新。
- 已知取舍：词云与节点标签在密集区域仍可能压到背景小词（文字不是遮挡体），优先保证标签本身不重叠、不出界、不压黑洞。

### 不做

不改列表视图结构、六个列表页与 `/admin/operations` 的入口、路由、面包屑、白洞、雷达或 ESC；不改评分、收入、发布与需求规则；不新增后端表、迁移或接口；不引入付费库或远程贴图；不 push 远程仓库。

## ADR-119｜发布页改版：自动刷新、按渠道重发与内容发散度

- 状态：已采纳（2026-12-09）
- 关联：条目 60；ADR-068（发布链路）、ADR-089（选资产发布）、ADR-109（分段与登录状态）。相关文件：`src/lib/media.ts`、`src/server/db/schema.ts`、`drizzle/0052_publish_divergence.sql`、`src/modules/media/logic/divergence.ts`、`src/modules/media/logic/copy-service.ts`、`src/modules/media/logic/asset-publish.ts`、`src/modules/media/logic/publish-service.ts`、`src/components/media-recent-publish.tsx`、`src/components/media-asset-publish-form.tsx`、`src/components/media-sections.tsx`、`src/app/globals.css`、`tests/modules/media-asset-publish.test.ts`、`scripts/verify-media-publish.mjs`

### 背景

主人 2026-12-09 把「AI-Native 个人全栈开发哲学 V7.1」分别发到抖音、公众号、小红书后反馈：最近提交表把所有状态混在一张表里，抖音列名被挤成竖排；提交后页面不自动更新，要手动刷新；失败的渠道不能只重发这一条；发布区顺序应该是「登录状态 → 最近发布记录 → 选资产发布」；知识型内容被整段改写、「改得乱七八糟」，这类内容应默认忠实整理，不新增观点。

### 决策

1. **发布顺序。** 发布 Tab 内固定为登录状态 → 最近发布记录 → 选资产发布；「最近发布记录」并入原有 `media-asset-publish` 锚点，不新增锚点或河系卫星，旧深链不变。
2. **最近发布记录表。** 列固定为资产 / 平台 / 发散度 / 状态 / 链接 / 最近更新时间 / 操作；平台列 `min-width: 74px` 且 `nowrap`，不再竖排；长错误默认 2 行截断，点「展开 / 收起」；状态用彩色徽标（等你点发布 / 发布中 / 成功 / 失败 / 已暂停）；1440 桌面完整放下、不横向滚动；≤800px 改成卡片布局，字段名由 `data-label` 提供，操作与重发按钮保留。
3. **自动刷新。** 新增只读 `GET /api/admin/media/asset-publish/recent?limit=`，读现有 `media_copies`，不另建提交表。页面有排队中 / 发布中时 5 秒轮询，空闲 20 秒；标签页隐藏时暂停请求，回到页面立即补一次；显示「x 秒前更新 / 页面不可见，已暂停自动刷新」；提交发布或重发后派发 `media-publish-changed`，同一页立即刷新。
4. **按渠道重发。** 新增 `POST /api/admin/media/asset-publish/republish`：`{ copyId, channel }` 重发一条，或 `{ allFailed: true }` 重发当前使用者全部失败记录（一批最多 20 条）。只接受 `failed / paused / manual`；已发布提示无需重发、发布中提示等本轮结束。重发不新建期、不重新生成文案、不改其他渠道；先把该条置 `queued` 并写审计 `media.copy.republish`（平台、期、发散度、单条 / 批量），再复用 `publishEpisode` 的 `copyIds` 只尝试这一条，登录预检、每日上限、配图、桥接降级规则全部不变。
5. **内容发散度三档。** `faithful` 忠实整理（默认）/ `polish` 轻度润色 / `creative` 发散创作；选资产发布默认 `faithful`，档位随发布记录持久化到新列 `media_copies.divergence`（可空 + CHECK，迁移 `0052`；`0051` 留给并行分支，不占用）。旧记录或非资产路径没有显式选择时为 NULL，不猜。
6. **忠实模式走原文直通，不调用模型。** `contentForPlatform` 在 `divergence === "faithful"` 时直接返回原文：公众号保留 Markdown、只去掉与标题重复的首行 H1 并补齐配图占位；小红书 / 抖音用完整纯文本，不在生成阶段按平台字数截断（截断只在发布时由 `fitCopyBody` 处理），因此不会在生成时悄悄删掉原文后半段。
7. **轻度润色可检查、可回退。** 三平台共用 `POLISH_RULES`：保留全部句子、段落、顺序、观点、数字、列表与自查项，只修错别字和标点，不加新细节、不对仗、不加总结；输出经 `inspectPolishOutput` 检查长度、数字、步骤数与代码围栏，不合格重试一次，再不合格退回原文。`creative` 沿用原有模型改写路径，行为不变。
8. **合并而不是新流程。** 重发与首发共用同一条发布服务；发散度只作为 `prepareCopies` 的入参，文案、配图、排期、登录状态与审计都走既有实现，不引入第二套业务规则。

### 后果

- `src/lib/media.ts` 增加 `MEDIA_DIVERGENCES / MEDIA_DIVERGENCE_LABEL / MEDIA_DIVERGENCE_HINT / isMediaDivergence`；`CopyView` 与 `RecentAssetPublish` 带 `divergence`。
- `prepareCopies` 只在显式传档位时刷新，重新生成 draft 不会把旧档位清空；资产发布请求体新增 `divergence`，缺省 `faithful`。
- 迁移 `0052_publish_divergence.sql` 已按 `openDatabase` 路径应用到真实库（`VACUUM INTO` 备份 `data/app.db.bak-2026-12-09T15-32-43-385Z`，`__drizzle_migrations=52`，`media_copies.divergence` 存在）；迁移计数断言由 51 更新为 52。
- 测试：`tests/modules/media-asset-publish.test.ts` 13 条，覆盖「忠实整理默认不调用模型、原文要点齐全、无新增观点」「润色 / 创作把档位传进生成器并持久化」「按渠道重发只动选中的记录并留审计」「重发全部失败逐条复用原链路」；全量 155 文件 / 1695 条通过、5 跳过。
- 验收（`scripts/verify-media-publish.mjs`，真实库副本 + mock 身份 + 独立端口 + 空桥接）：顺序 `111 < 833 < 1213`；平台列 74px `nowrap`；1440 表格不横向滚动；发布中 → 已发布两帧之间没有手动刷新；重发点击后数据库 `failed → manual`、审计 `media.copy.republish`；忠实模式 4/4 原文要点、无新增连接词、`divergence=faithful`；移动端卡片 7 个字段标签齐全、页面无横向溢出；console error 0。
- 截图：`docs/screenshots/media-publish-order-1440.png`、`media-publish-layout-1440.png`、`media-publish-refresh-before-1440.png`、`media-publish-refresh-after-1440.png`、`media-publish-republish-after-1440.png`、`media-publish-divergence-1440.png`、`media-publish-layout-390.png`、`media-publish-form-390.png`。
- 已知取舍：重发只重试现有文案，不会因为档位改变而重新生成；要换档位需重新起一期或重新生成文案。平台登录态不在验收环境里，验收只做到真实队列 / 状态流转，不伪造平台成功。

### 不做

不改导航、首页入口、河系卫星数量或其他五个运营节点；不删发布页既有区块与锚点；不新增平台、发布器或调度器；不在重发时重新生成文案；不假造平台成功或外链；不开始阶段 6；不 push 远程仓库。
---

## ADR-117｜费用数据单一事实源：DeepSeek 用量页全量同步

- 状态：已采纳（2026-12-09）
- 关联：条目 57；ADR-093（模型费用初次归集）、ADR-105（花费实时看板）、ADR-109（运营登录状态）。相关文件：`src/modules/model-cost/logic/usage-api.ts`、`usage-store.ts`、`usage-sync.ts`、`src/app/api/admin/costs/route.ts`、`src/app/api/admin/costs/summary/route.ts`、`src/components/cost-dashboard.tsx`、`src/app/admin/delivery/page.tsx`、`scripts/media-bridge.mts`、`scripts/ops-loop.mts`、`scripts/verify-costs-consistency.mts`、`src/modules/media/logic/login-status.ts`、`drizzle/0051_cost_usage_single_source.sql`

### 背景

主人 2026-12-09 给出 DeepSeek 用量页（`https://platform.deepseek.com/usage`）截图，要求「凡涉及费用的地方，数据要及时更新，同时全项目保持一致；来源就是这个页面」。此前项目里余额、今日消耗、近 7 天消耗分别由余额接口与余额差计算，逐日用量由页面表格文本解析；两套口径并存，且曾出现「把多条快照的当日累计消耗相加」得到错误金额的坑。用量页本身已经提供充值余额、累计消费、近 30 天消费 / 请求 / Tokens 与按模型每日序列，应该直接以它为准。

### 决策

1. **统一口径（全部 GMT+8）。**
   - 充值余额：`normal_wallets` 的 CNY 余额；赠送余额单独存，总额 = 充值 + 赠送。
   - 累计消费：`total_costs` 的 CNY 金额。累计口径，展示只取最新值，**禁止把多条快照相加**。
   - 近 30 天：消费、API 请求次数、Tokens。窗口为「今天 00:00 GMT+8 − 29 天」到「明天 00:00 GMT+8」，与用量页柱状图一致。
   - 按模型拆分：`deepseek-flash`、`deepseek-v4-pro` 与 `server-tool-search`、`server-tool-fetch`；服务工具只计请求次数，没有 Tokens。
2. **只读采集。** 本机桥接用 ego lite 打开用量页，先抓页面加载时自己发出的网络请求，找到真实 JSON 端点（`/api/v0/users/get_user_summary`、`/api/v0/usage/by_api_key/amount`、`/api/v0/usage/by_api_key/cost`），再在同一页面上下文里用已登录会话 fetch。登录令牌只从页面 `localStorage` 读进内存，不打印、不落盘、不写入仓库。未登录 / 验证码 / 登录过期立即返回 skipped，提示主人自己登录一次；不自动登录、不绕验证码。
3. **每 10 分钟一次。** 页面自身延迟 5 分钟，运营循环每 10 分钟对齐采集。采集失败只写一条 `status=failed/skipped` 的快照与原因，保留上次成功数据；读取层标记 `stale=true` 并给出原因，不写 0 假数。
4. **存储（迁移 0051）。** 新增两张表：
   - `model_cost_daily_usage`：`usage_date` + `model` + `requests` + `tokens` + `amount_fen`，同日同模型幂等 upsert，历史保留。
   - `model_cost_usage_snapshots`：每次采集一条；成功行带余额、累计消费、近 30 天消费 / 请求 / Tokens，失败行只带 status 与原因。
   同一迁移还按 SQLite 标准做法重建 `login_status_snapshots`（保留全部历史行），把 `deepseek` 加入 platform 白名单，供登录状态页使用。
   金额统一存「分」整数；不存 API Key、Cookie、Authorization 或完整响应。
5. **单一出口。** `modelCostSummary(db, owner, now)` 是唯一读取服务；`GET /api/admin/costs/summary` 与 `GET /api/admin/costs` 返回同一份数据。花费页、运营河系「花费」卫星摘要、`data/ops/status.json` 全部从这里取数。旧的余额差计算（`costDashboard` / `collectCostChannelsTick`）不再进入展示路径；保留代码仅作历史与回归，不再由运营循环调用。
6. **登录状态页。** `LOGIN_STATUS_PLATFORMS` 增加 `deepseek`；桥接只读打开用量页并调用 `get_user_summary` 判断登录态。过期时页面显示「未登录 / 需重新登录」，并接入现有登录提醒与运营循环每日登录快照。
7. **一致性自检。** `scripts/verify-costs-consistency.mts` 对比 `modelCostSummary`、最新成功快照与 `data/ops/status.json` 的费用字段；单元测试覆盖累计 vs 增量、逐日逐模型聚合、失败保留上次数据与 stale 标记。

### 后果

- 费用数字只有一个来源、一个出口；页面、河系卫星摘要与日报自动化不会再各算一套。
- 采集依赖主人本机浏览器里的 DeepSeek 登录态；未登录时页面显示上次数据并明确提示「需重新登录」，其余功能不受影响。
- 逐日金额按分四舍五入，周期总额按原始小数求和后四舍五入，两者可能相差几分（小于一元）；周期总额对齐用量页「消费金额」，逐日图用于趋势。
- `model_cost_settings.syncHour` 保留但不再决定采集时刻；开关关闭时仍停止自动采集。

### 不做

不把 DeepSeek 费用并入收入看板或 `operating_costs`；不存 Cookie / API Key / 完整响应；不自动登录、不绕验证码；不改用量页上的任何设置或触发充值；不在本轮改运营河系的 3D 场景与媒体区块；不 push 远程仓库。
## ADR-120｜运营河系全节点卫星抽屉：每颗卫星都有真实功能面板

- 状态：已采纳（2026-12-09）
- 关联：条目 62；ADR-110 / ADR-111 / ADR-112 / ADR-113（河系、星系、地月与抽屉）、ADR-115（自媒体 12 颗卫星面板）。相关文件：`src/lib/operation-panels.ts`、`src/lib/operation-panel-data.ts`、`src/server/services/operation-panel-service.ts`、`src/app/api/admin/operations/panel/route.ts`、`src/components/operation-satellite-panel.tsx`、`src/components/operation-panels/*.tsx`、`src/lib/operations-galaxy.ts`、`src/components/operations-galaxy.tsx`、`src/components/media-satellite-panel.tsx`、`src/components/*-controls.tsx`、`src/app/globals.css`、`tests/lib/operations-galaxy.test.ts`、`tests/lib/media-panels.test.ts`、`scripts/verify-operation-panels.mjs`

### 背景

ADR-115 只把自媒体运营的 12 颗卫星升级成可操作面板，其余五个节点仍留着只读摘要和「进入功能 / 打开所属页面」式跳转。主人 2026-12-09 逐颗点开反馈：需求主题的「待审核」只冒出 4 条且下方大片空白、「审核记录」全空、「领域词云 / 刷新快照 / 关键词设置 / 自己补一条 / 每日收集」打开没有内容；AI 热点、内容抓取、生成知识包、交付与经营也多处是空壳。要求全节点卫星抽屉大补全：每颗打开都有真实内容与可操作控件，操作后即时刷新；做不出功能的卫星宁可合并或移除，也不留空壳。

约束：只改运营河系 / 抽屉相关文件；不动 `/admin/media` 发布区、`media-sections.tsx`、`model-cost` 与 `ops-loop.mts`；不改导航与首页入口，不删列表页功能；不新增业务规则；如无必要不新增表或迁移。独立 worktree + 真实库 `VACUUM INTO` 副本 + 非 3000 端口与独立 `NEXT_DIST_DIR` 验收，不动主库。

### 决策

1. **卫星 → 面板的总注册表。** 新增 `src/lib/operation-panels.ts`，声明需求主题 8 个、AI 热点 4 个、内容抓取 3 个、生成知识包 3 个、交付与经营 8 个，共 26 个运营面板 id；加上自媒体 12 个，全河系 38 颗卫星都使用面板。每个 id 带所属节点、标题与兜底深链；`operations-galaxy.ts` 的每颗非媒体卫星都填 `panel`，媒体卫星继续用 `media-panels.ts`。测试锁定「每颗卫星都有面板」「面板 id 与节点归属正确」。
2. **一套只读接口按节点取数。** 新增 `GET /api/admin/operations/panel?node=<demand|ai-news|capture|packs|delivery>`（`system:read`）。`operation-panel-service.ts` 按节点调用页面原本使用的 `listDemandTopics / readKeywordCloudView / readRadarSettings / listRadarCandidates / listAiNews / listContentItems / listContentFetchRuns / listGeneratedPacks / salesFeedbackForPacks / deliveryOverview / orderAttributionOverview / fetchListingAssetOverview / costDashboard` 等服务函数组装 JSON；不新增表、不新增写接口、不改任何口径。媒体节点继续走 ADR-115 的 `/api/admin/media/panel`。
3. **抽屉按面板 id 渲染同一批区块。** 新增 `operation-satellite-panel.tsx` 与 `operation-panels/{demand,ai-news,capture,packs,delivery}-panel.tsx`。抽屉打开时才按需加载，河系首屏不请求；写操作成功后通过可选 `onChanged` 重读当前节点数据，抽屉即时更新，不依赖关闭重开。列表页不传 `onChanged` 时仍走原来的 `router.refresh()`，列表页行为不变。
4. **不留空壳，能合并就合并。** 原「内容抓取 → 边界说明」卫星并入「待处理素材」的平台能力表；「生成知识包 → 怎么用」并入「生成列表」；「交付与经营」的「销售渠道 / 交付方式」两颗行星并入「收支概览」；随后删除对应行星 / 卫星，河系不再出现点了没内容的节点。媒体运营的「运行状态 / 平台」本身是只读状态页，补「重新读取运行状态 / 平台能力」按钮，仍只读、不修改设置。
5. **修掉五个空壳的具体表现。** 待审核面板改为完整列出 `listDemandTopics(db,"all")` 的全部待审题目（不再沿用快捷审核的 4 条截断），8 条实测全部渲染并自然滚动；审核记录显示已通过 / 已拒绝、审核时间与审核人，空状态给出去处；需求主题视图新增 `reviewedBy`，`toView` 与撤回路径同步返回。领域词云复用列表页同一个 `KeywordCloud`，点词即可加 / 取消雷达关键词；刷新快照显示最近快照、词数与来源，手动刷新走原 `POST /api/admin/keyword-cloud` 并保留 5 分钟冷却；关键词设置提供可视化增删，复用 `POST /api/admin/radar/keywords`，下方保留原开关 / 来源表单；自己补一条复用 `DemandTopicForm`；每日收集显示自动开关、触发时间、上次运行与结果，并复用「立即收集」。
6. **抽屉版式沿用 ADR-115。** 桌面 `clamp(560px, 48vw, 760px)`（1440 实测 691px），头部吸顶，正文独立滚动；ESC 关闭，关闭后焦点回到触发卫星；移动端 ≤720px 整屏 sheet（390 实测 389–390×844）；大字号下不横向溢出。新增的表格、统计块、关键词芯片只在 `globals.css` 增加 `og-panel-*` 样式，不改主题 token。

### 后果

- `operations-galaxy.ts` 的卫星配置新增 26 个运营面板 id；删除 `capture-platforms`、`packs-howto` 两颗卫星与 `delivery-channels`、`delivery-mediums` 两颗行星，交付与经营行星数 7→5、内容抓取 3→2、生成知识包 4→3。
- 新增 5 个节点的面板数据装配与展示组件；`demand-topic.ts` / `demand-service.ts` / `auto-review.ts` 增加 `reviewedBy`；12 个交互控件增加可选 `onChanged`（`keyword-cloud`、`radar-controls`、`ai-news-controls`、`capture-controls`、`demand-topic-controls`、`delivery-cost-form`、`listing-asset-links`、`generated-pack-actions` 等）。
- `tests/lib/operations-galaxy.test.ts` 与 `tests/lib/media-panels.test.ts` 更新为「每颗卫星都有面板、节点归属正确、非媒体不挂媒体面板」。全量 155 / 158 文件通过、3 跳过；1692 / 1698 条通过、6 跳过；`lint` 0 error（20 条既有 warning）、`tsc --noEmit`、`next build`、主题 8 块 98 token、对比度 41/41 通过。
- 新增 `scripts/verify-operation-panels.mjs`：用主库 `VACUUM INTO` 副本 + mock 身份 + 3147 端口 + `.next-item62`，逐个打开 6 节点共 38 颗卫星并截图 `docs/screenshots/operations-item62-*.png`。实测每颗抽屉宽 691、头部 sticky、无横向溢出、都有可操作控件；待审核 8 条与数据库一致且形成滚动；真实通过 / 拒绝各一条，`demand_topics` 状态变化、`audit_events` 记录 `demand.topic.review`；真实加入「验收关键词62」，`radar_settings.keywords` 与 `audit_events` 的 `radar.settings.update` 同步更新；审核记录出现两种结果与审核人；移动端 390 整屏；xl 无溢出；console error 0。
- 截图：`docs/screenshots/operations-item62-{demand-pending-before,demand-history-after,radar-keywords-after,demand-pending-390,delivery-overview-xl,...}-*.png`，共 38 颗卫星的 1440 截图与事实文件 `operations-item62-facts.json`。
- 已知取舍：面板接口一次取整个节点的数据，单次抽屉打开比只取一块略重；这是为了不复制业务规则、不让列表页与抽屉出现两套装配。媒体「运行状态 / 平台」仍没有写操作，只提供重新读取按钮。

### 不做

不改六个列表页的 URL、导航信息架构与首页入口；不删列表视图任何功能或锚点；不新增表、迁移或写接口；不改评分、收入、发布、抓取与需求规则；不改 `/admin/media` 发布区、`src/components/media-sections.tsx`、`src/modules/model-cost` 或 `scripts/ops-loop.mts`；不 push 远程仓库。

## ADR-121｜河系词云重做：分层密度、统一色系与可读标注

- 状态：已采纳（2026-12-10）
- 关联：条目 63；ADR-106（领域关键词词云）、ADR-111（河系 3D 场景）、ADR-116（词云随盘旋转与避让）、ADR-120（全节点卫星抽屉）。相关文件：`src/lib/operations-galaxy.ts`、`src/lib/operations-scene.ts`、`src/components/operations-galaxy.tsx`、`src/components/operations-scene-canvas.tsx`、`src/components/radar-controls.tsx`、`src/app/admin/demand-topics/page.tsx`、`src/app/globals.css`、`tests/lib/operations-galaxy.test.ts`、`scripts/verify-operations-galaxy.mjs`

### 背景

ADR-116 让词云随盘旋转、远侧降透明并避开黑洞，但词云本身仍不好读：客户端只取 36 个词，视觉上像一圈零星文字；每个词按 AIHOT / 雷达 / 需求 / 手动分类各给一种颜色，颜色比词义更抢眼；没有说明这些词从哪来，也没有悬停信息与点击入口。主人 2026-12-10 要求重做：核心词 6–8 个、次级词形成一圈密带、统一色系、加一句克制的来源说明，悬停能看真实词频与来源，点词能带着词去选题雷达；移动端不能重叠或溢出。约束：不改列表视图、导航与其余四层河系（星系 / 地月 / 抽屉 / 星体），不造假词，不 push。

### 决策

1. **只用真实快照，不再截断成 36 词。** 词源仍是 `keyword_cloud_snapshots` 的 `word / normalized / category / weight / rank / sourceCount / sourceStats / lastSeenAt / date`；客户端按 `displayWords` 直接取快照前 80 个，取消 `RIVER_WORD_LIMIT=36` 的显示截断。后端快照本身已按 7 天窗口与权重排序，低权重但真实的词就在里面，不另造词补密度。只有快照为空或接口失败时才用 10 个内置示例词，并在说明里明确写「示例」；示例不参与统计。
2. **两层排版，数量和字号都分层。** 桌面核心词 8 个（平板 6、手机 4），次级词最多 72 个，可见总数 60–80；核心词字号 `--fs-12` 的 2.5–2.9 倍，次级词 0.88–1.1 倍。核心词落在吸积盘亮环外缘（局部半径 0.315），但在屏幕投影椭圆上按最远点采样取角度：直接等角度会让左右两端挤成一列，等弧长又会在椭圆尖端聚堆；手机 4 个核心词进一步固定在节点角度空档（0° / 120° / 180° / 300°），避免被节点星球淡出。次级词用黄金角 137.508° + 平方根半径 0.365–0.54 铺成旋臂带；再做 20 轮最小间距松弛，桌面中心距不小于 0.045、手机 0.05，并夹在半径带内。局部 z 按黄金比例错开，配合场景的近大远小、远侧降透明与黑洞 / 节点避让；词云仍挂在盘面自转组里，随银河旋转。
3. **统一色系，层级靠字号与透明度而不是颜色数量。** 所有词默认 `--cosmic-accent`；前两名核心词用 `--galaxy-from` 做轻微强调；悬停 / 聚焦变为 `--cosmic-ink` 并加描边。删除按分类给五种颜色的 CSS，分类信息移到悬停提示与读屏标签。核心词不透明，次级词桌面 0.58、手机 0.72，再乘场景深度 / 遮挡淡出。
4. **说明只占一行，不压黑洞和节点。** 词云下方加 `og-wordcloud-caption`：「领域关键词 · 来自选题雷达 · 近 7 天 · N 词」，右侧链接「选题雷达 →」；没有快照时写「示例词 · 还没有词云快照」并链接「去生成 →」；接口失败写「词云暂不可用 · 示例占位」。说明放在画布下部，不进入黑洞 / 节点区域。
5. **悬停给真实字段，点击带词过去。** 悬停或键盘聚焦任意词，`og-word-tip` 显示词、分类、权重（0–100）、出现条数与来源拆分（需求主题 / 手动关键词等）；提示由每帧投影坐标定位，不触发 React 重渲染。点词跳 `/admin/demand-topics?keyword=<词>#demand-radar`：`demand-topics` 读取 `keyword` 并预填 `#radar-keywords`，`radar-controls` 在挂载后把选题雷达滚进视口；只预填、不自动保存，用户仍要点「保存开关」。词的 `href` 与 `onClick` 同时保留，键盘和直接打开链接都可用。
6. **手机单独一档。** 390px 宽放不下 8 个大词，手机改为 4 核心 + 22 次级（最多 26 个），核心环外移到 0.46、字号收至 1.95–2.2 倍，次级带 0.40–0.54、字号 0.72–0.94 倍；核心里程碑之间不重叠、词不出画布。平板保持桌面几何但核心收为 6 个、总词 56。所有这些常数集中在 `OPERATIONS_WORD_LAYOUT`，场景、DOM 覆层与纯函数测试读同一份。
7. **验收脚本覆盖新行为。** `scripts/verify-operations-galaxy.mjs` 增加：桌面 60–80 词 / 核心 6–8 / 次级 ≥30；说明文字与雷达链接；悬停提示的真实字段与截图；点词后的 URL、输入框预填与雷达滚动；移动端 26 词上限、4 核心、核心不重叠、词不出画布；保留原有节点、星系、地月、抽屉、主题、静态与 reduced-motion 检查。

### 后果

- 桌面验收夹具 67 词（8 核心 + 59 次级），核心词互不重叠，次级词重叠 16 处（多为 2 字短词在旋转中的瞬时贴边），压黑洞 0；3.6 秒平均位移 53.6px，说明仍在随盘旋转；120 rAF/秒，与 ADR-116 的 121 在噪声范围内；1920 / 1440 节点、标签越界与重叠仍为 0。reduced-motion 首帧也复查了：8 个核心词均匀散开，不再叠成「面试求职」一列。
- 悬停提示实测文本「简历：求职转行 · 权重 100 · 出现 7 条来源（需求主题 6 · 手动关键词 1）」，透明度 1；点「简历」后地址为 `/admin/demand-topics?keyword=%E7%AE%80%E5%8E%86#demand-radar`，`#radar-keywords` 含「简历」，页面滚到选题雷达，只预填不保存。
- 移动端实测可见 24 词（26 上限内 2 个被遮挡淡出）、4 个核心词（透明度 0.89–1，全部可见）、核心重叠 0、词出画布 0、页面横向溢出 0；手机词更小更淡，这是小屏可读性与「60–80 词密度」之间的取舍。
- 数字口径取舍：「核心 6–8 + 次级 30–50」与「总数 60–80」在算术上不能同时成立（8+50=58<60）。本轮以「总数 60–80」为硬约束，把「次级 30–50」理解为靠近核心的密带规模；夹具实际 59 个次级，属于同一环带的真实词。
- 全量 156 / 159 文件通过、3 跳过，1708 / 1713 条通过、5 跳过；`lint` 0 error（24 条既有 warning）、`tsc --noEmit`、`next build`、主题 8 块 98 token、对比度 41/41 通过。顺手把 4 个迁移测试里过期的 `__drizzle_migrations=52` 断言更新为 53（当前 `drizzle/` 有 53 个迁移文件），不改业务。
- 截图：`docs/screenshots/operations-galaxy-v4-river-{1440-a,1440-b,1920,roundtrip-1440}.png`、`operations-galaxy-v4-mobile-river-390.png`、`operations-galaxy-v4-word-tooltip-1440.png`、`operations-galaxy-v4-word-click-1440.png`；同轮刷新了既有 v2 / v3 节点、星系、地月、主题、静态与 reduced-motion 截图。

### 不做

不新增词源、不使用模型生成词、不伪造词频或来源；不改列表视图、导航、首页入口与最近地址；不改星系 / 地月 / 抽屉 / 星体的行为；不改快照生成与 7 天窗口规则；不让手机突破 26 词与 4 核心；不开始阶段 6；不 push 远程仓库。

## ADR-122｜河系交互对齐星系图谱：全幅画布、缩放 / 旋转 / 拖拽 / 触控与偏好保持

- 状态：已采纳（2026-12-10）
- 关联：条目 64；ADR-111（河系 3D 场景）、ADR-116（自转与词云避让）、ADR-120（全节点卫星抽屉）、ADR-121（词云重做）。相关文件：`src/lib/operations-galaxy.ts`、`src/lib/operations-scene.ts`、`src/components/operations-galaxy.tsx`、`src/components/operations-scene-canvas.tsx`、`src/app/globals.css`、`tests/lib/operations-galaxy.test.ts`、`scripts/verify-operations-river-interaction.mjs`

### 背景

河系视角此前只能看：没有自转开关、没有缩放、拖不动、双击无复位，手机上也只能点节点；而 `/graph`（导航「图谱」）的 2D 舞台已经有一套成熟的缩放、拖拽、复位与键位。主人 2026-12-10 要求河系与图谱页的交互和版式对齐：支持旋转开关（默认开，`prefers-reduced-motion` 下默认关）、滚轮平滑缩放（约 0.6–2.5，节点仍可点、标签不糊不重叠）、拖动旋转且不与节点点击 / 词悬停冲突、双击复位、触屏单指拖动与双指捏合、键位 `+` / `−` / `0` / 空格；同时去掉河系顶部那条「河系 · 河系视角 + 列表 / 河系」的红框工具栏，让画布铺满内容区，把列表 / 河系切换做成画布内浮层，样式与位置对齐图谱页。列表视图、雷达、黑洞、面包屑（星系 / 地月）、ESC 与抽屉行为不变；缩放 / 自转在本次会话内返回河系时保持，`localStorage` 可选。

约束：不 push；提交到 master；不动 ADR-116 / ADR-121 的词云与节点视觉；不引入 Three.js 之外的交互库。

### 决策

1. **河系全幅，列表维持原结构。** `operations-galaxy.tsx` 只在 `level === "river"` 时隐藏 `.og-toolbar`；`.og-galaxy.is-river` 去掉左右 / 上下内边距与画布圆角、边框，画布与内容区同高同宽。列表视图的顶部条、面包屑与结构原样保留；星系 / 地月的面包屑、ESC、抽屉与雷达也不动。列表 / 河系切换从工具栏移到画布左上角 `.og-float-switch`，复用 `OperationsViewToggle`，样式对齐图谱页的浮动控件；雷达仍在右上，河系控件在右下，操作提示在左下。
2. **缩放 / 拖拽改相机，不转场景。** 新增纯函数 `resolveRiverCameraPose`：以盘面中心为观察点，`distance = 基础距离 / zoom`，`yaw / pitch` 决定球面机位，`pitch` 夹在 ±1.05 rad。默认 `zoom=1, yaw=0, pitch=0` 时相机落在 `(0, 0, GALAXY_CONFIG.camera.distance)`、看向原点，与旧机位数学上完全重合，所以首屏构图不变。缩放范围 0.6–2.5，按钮 / 键盘一档 1.15 倍，滚轮用 `exp(-deltaY * 0.0015)` 连续缩放；相机仍走原来的 240ms 半衰阻尼，静止帧（reduced-motion）直接落到目标，点了就动。
3. **自转开关用累加角，暂停不跳帧。** 场景不再用 `galaxyRotation(elapsedMs)` 的绝对时间角，而是每帧累加 `spinAngle / diskAngle`；暂停时只停止累加，银河盘与吸积盘冻结在当前角度，视差 / 呼吸 / 闪烁仍保留。第一帧静态画面会把累加角播种为 ADR-116 的海报角，所以 reduced-motion 首屏构图不变；用户主动打开自转后从海报角继续转，再暂停也不会跳回原点。`prefers-reduced-motion` 下默认关，显式打开才跑 rAF；普通模式 rAF 常驻，暂停只冻结盘面。
4. **指针手势与点击互不误触。** 画布 `touch-action: none`，单指 / 鼠标按下后位移超过 6px 才算拖拽：拖拽后捕获指针，按 `(-dx * 0.006, dy * 0.004)` 改 yaw / pitch；未过阈值就松开仍是点击。双指用两指距离比例直接算目标缩放（从捏合开始时的 zoom 起算），不叠加累计误差。拖拽 / 捏合结束后的 350ms 内捕获阶段吞掉 `click`，避免松手落在节点上误进星系；从节点上开始拖拽也不会触发进入，普通点击仍正常进入。双击（目标不是按钮 / 链接 / 词）复位到 `zoom=1, yaw=0, pitch=0`。控件区、雷达、浮动切换不参与手势。
5. **键位与焦点对齐图谱页。** 河系画布 `tabIndex=0` 且带 `role="group"` 与中文 `aria-label`；在非交互区域按下指针时聚焦画布，空格才有落点。`+` / `=` 放大、`-` 缩小、`0` 复位、空格切换自转；输入框、`contenteditable`、抽屉打开时全部让行；空格在按钮 / 链接上保留原生激活行为不发两次。所有键位写进左下提示：「拖动旋转 · 滚轮 / +− 缩放 · 双击或 0 复位 · 空格暂停自转」。
6. **偏好跨视图保持。** 缩放与自转写入 `pakp.operations-river-view`（`{ zoom, rotation }`）；列表 ↔ 河系往返、刷新页面都保持。读取时校验类型并夹取范围，损坏数据回默认；`prefers-reduced-motion` 下持久化的「开」也不生效，系统偏好优先。存储失败（隐私模式 / 配额）只影响记忆，不影响当前会话。
7. **缩放时标签与词跟着调，点击命中不漂。** 场景按相机距离算 `riverViewScale`（0.8–1.45），节点屏幕缩放夹在 0.62–1.45、词云字号乘 0.82–1.4；节点命中圆仍按投影半径生成，DOM 标签与 Three.js 节点同源，放大后可见节点保持可点、标签不重叠。词云的分层、色系、悬停提示与点击带词跳转完全沿用 ADR-121。
8. **验收脚本独立跑。** 新增 `scripts/verify-operations-river-interaction.mjs`：独立端口 3158、CDP 9378、临时数据库、`NEXT_DIST_DIR=.next-item64`，seed 40 条需求主题并刷新词云。覆盖全幅无工具栏 / 浮动切换、控件存在、滚轮放大与 250% 上限、60% 下限且节点标签回画布、双击与 `0` 复位、旋转关时词漂移 < 6px / 开后 > 8px、拖拽位移 > 12px、从节点拖拽仍留在河系而普通点击进入星系、`+` / `−` / 空格、列表往返持久化、reduced-motion 默认关、390px 全幅 / 无横向溢出 / 单指拖动 / 双指捏合；截图与读数写入 `docs/screenshots/operations-item64-*.png` 与 `operations-item64-facts.json`。

### 后果

- 桌面 1440：画布与内容区同为 `x=76–1440, y=0–1000`，工具栏与面包屑均不存在；浮动切换在 `(88,12)–(240,50)`，全程在画布内。滚轮两格到 135%，上限 250%、下限 60%；双击与 `0` 都回 100%。135% 时画布内仍有 4 个完全可见节点（边缘 2 个被取景裁掉是几何必然）、0 个可见节点不可点、标签重叠 0；60% 时节点与标签越界 0、重叠 0。
- 自转关后 1.6 秒词云漂移 1.6px，开后 1.6 秒漂移 23.9px；按钮文案与 `aria-pressed` 同步，场景读数 `rotationPaused` 一致。拖拽一次节点位移 254px；从节点上开始拖拽不进入星系，普通点击仍进入。`+` 到 115%、`−` 回 100%、空格在画布聚焦时切换并再按恢复。
- 列表往返后缩放 250%、自转开的状态原样保留；reduced-motion 环境默认「自转 关」且场景暂停。390px 手机：画布全幅、页面横向溢出 0、控件与切换不重叠，单指拖动节点位移 43.7px，双指捏合从 100% 到 250%；控制台错误 0。
- 回归：全量 156 / 159 文件通过、3 跳过，1712 / 1717 条通过、5 跳过；`lint` 0 error（24 条既有 warning）、`tsc --noEmit` 通过；主题 8 块各 98 token、对比度 41/41 通过；`next build` 通过。ADR-121 的词云分层与 ADR-116 的节点 / 自转视觉未被改坏，移动端仍显示 26 个词。
- 截图：`docs/screenshots/operations-item64-river-fullbleed-1440.png`、`operations-item64-zoom-in-1440.png`、`operations-item64-zoom-out-1440.png`、`operations-item64-rotation-off-1440.png`、`operations-item64-drag-1440.png`、`operations-item64-reset-1440.png`、`operations-item64-reduced-default-1440.png`、`operations-item64-mobile-river-390.png`、`operations-item64-mobile-drag-390.png`、`operations-item64-mobile-pinch-390.png`。

### 不做

不 push 远程仓库；不改列表视图、导航、首页入口、雷达、面包屑、ESC 与抽屉；不改星系 / 地月 / 星体视觉；不引入 OrbitControls 或其他新依赖；不做自由平移（只绕盘心旋转）、惯性甩动或飞行动画；高倍缩放下边缘节点被画布裁掉是取景结果，不强行把六个节点都塞回视野；偏好只存本机浏览器，不做服务端同步；不开始阶段 6。

## ADR-123｜发布桥接自愈：复用已开页面、元素自找、失败不硬卡

- 状态：已采纳（2026-12-10）
- 关联：条目 61；ADR-068（media 模块与本机桥接）、ADR-082（抖音图文）、ADR-109（登录状态检测）、ADR-119（发布页与按渠道重发）。相关文件：`src/modules/media/logic/publish-agent.ts`、`scripts/media-bridge.mts`、`src/modules/media/logic/publish-service.ts`、`src/modules/media/logic/asset-publish.ts`、`tests/modules/media-publish-agent.test.ts`、`tests/modules/media-publish.test.ts`

### 背景

发布桥接原先依赖固定 nth 选择器与单次检查，真实页面一改版就断：小红书 `.creator-tab` 有 3 个同名节点，按 nth 会点错；抖音图片上传入口在不同账号 / 版本下落在「发布图文」、页内上传按钮或隐藏 file input 三处；登录检测打开页面时会触发定位权限弹窗，弹窗把 task space 交给用户，整条发布卡死；抖音点发布后 6 秒内没读到成功文案就误判失败；桥接异常时单个渠道会拖住队列，人工只能重来。

主人 2026-12-10 要求：A. 登录检测打开过的页面要登记并在同平台发布时优先复用，页面被关再新开并重新确认登录；权限弹窗自动拒绝，处理失败只记录不阻塞。B. 找元素要能按「文案 → 角色 / aria → CSS 候选 → 兜底扫描」依次尝试，每次失败重新观察页面后换策略，最多 3 轮，页面改版不能直接报错；并点名修好小红书 `上传图文`、抖音图片上传入口、抖音 / 小红书成功信号与权限弹窗四处。C. 单步 ≤60 秒、单渠道约 5 分钟，失败写清步骤、策略与页面快照，只标记该渠道失败，其他渠道继续。

约束：不删数据、不改真实库结构、不做迁移；不改发布页 UI、运营河系与费用模块；不绕验证码、不改账号、不伪造平台成功；不把 Cookie / 会话 / token 写进仓库、文档、测试或日志；验证不得对主人资产点最终「发布」，最终提交后的确认留给主人第一次真实发布。

### 决策

1. **复用实时页面，登记表只作观测。** 新增 `paGetPlatformPage(task, host)`：先按 host 匹配 `task.pages()` 里已管理的页面；没有再遍历 `task.tabs()`（`finish({keep:"all"})` 后被保留的标签页只出现在 tabs 里），按 URL 命中后用 `task.page(label)` / `task.adopt` 接管；再次找空白 managed 页；最后才 `task.newPage()`。页面被关就落回新开，随后照常做登录判定。登录检测把实际用到的页面写入 `pages`，发布结束也追加；桥接合并到 `data/ops/media-pages.json`（`updatedAt / source / pages[{platform,url,page,reused}]`）。登记表用于排查「这次复用了哪一页」，不作为复用的唯一依据，避免文件过期后指到错误页面。
2. **权限在浏览器层直接拒绝，DOM 弹层再补一次。** 打开平台页后先由 `page.cdp("Browser.setPermission", {permission:{name}, setting:"denied"})` 对 `geolocation / notifications / camera / microphone` 设拒绝，并对当前 origin 再覆盖一次（已打开的旧页面可能还带着授权）。页面内的「允许访问位置」「不允许 / 拒绝 / 禁止 / 以后再说 / 暂不」类弹层由 `paDismissOverlays` 只按拒绝文案点击；原生 dialog 用 `page.dismissDialog()`。`task.cdp` 不支持 Browser 域方法，所以这里必须走 `page.cdp`。拒绝失败只写日志与步骤记录，继续下一步，不 `handOff` 把任务空间交给用户。
3. **四段式找元素，失败就重新观察。** `browserFindSource` 在页面里依次执行：①文案匹配（归一化去空白 / 标点 / 大小写，完全相等 1 分、包含次之，默认阈值 0.6，填写类 0.55）；②role + accessible name（只认名字命中的，不再盲目选第一个 textbox）；③CSS 候选列表；④兜底扫描可交互元素，按文案相似度打分（默认 0.3）。可点击列表按叶子优先排序，避免点到包住整块的外层容器；填写用原生 value setter 并派发 `input / change`，contenteditable 走 `execCommand("insertText")`。`paStep` 最多 3 轮：每轮先关 dialog / 弹层、按 Escape、滚动并等待渲染（0.7–1.4 秒），再换下一策略；每次操作后用 `inputContains / editableMinLen / textIncludes / selector / imageCountMin` 等条件轮询确认页面确实变化，没变化也算该轮失败。单步预算默认 60 秒，渠道总预算 290 秒，超时返回结构化 attempts（轮次 / 策略 / 原因 / 命中文字），由调用方落库与截图。
4. **四处真实故障按页面事实修。** ①小红书切「上传图文」改为按文案定位，`.creator-tab` 只作 CSS 候选；页面有多个同名 tab 时按分数选第一个 1.0 命中。②小红书初始是视频 tab，`videoOnly` 的 file input 不再被当成图片入口；扫描只取 accept 含图片的 input，切 tab 后等待「图片编辑」出现再传图。③抖音上传按多入口依次尝试：「发布图文」tab → 页内「上传图文 / 上传图片 / 添加图片 / 点击上传」→ 隐藏 file input；全失败时截图 + 页面文字摘要一起写进错误。④成功判定改为多信号：成功 toast / 文案，URL 进入内容管理（小红书含 `/publish/success`），作品列表出现归一化同标题条目；失败文案优先级最高，避免把「发布失败」页上的历史成功按钮文案当成成功。点发布后每 2.5 秒轮询、最多 60 秒；没有任何信号时既不算成功也不算失败。
5. **「结果未知」用现有状态表达，不新增状态。** 桥接返回 `publishState:"unknown"` 与固定前缀 `结果未知（待确认）`；服务层把该渠道记为 `manual`，把前缀 + 说明写进 `media_copies.error`，并写审计 `media.publish.unknown`。不新增 `media_copies.status`（当前 CHECK 只允许 draft/queued/publishing/published/manual/failed/paused），不改迁移、不改发布页 UI，避免为一个过渡态牵动界面与库结构。按渠道重发时，`asset-publish` 从 `copy.error` 识别该前缀，给桥接 `precheckExisting:true`；桥接先到小红书笔记管理 / 抖音内容管理查同标题作品，已存在就按已发布登记、不再上传，避免重复发。
6. **渠道隔离，桥接与调度都不被单点拖死。** 每个步骤 60 秒、单个渠道 290 秒，HTTP 桥接客户端超时 330 秒；每个渠道独立 `try/catch`，失败只写该渠道的 `failed`（含步骤、尝试策略、快照路径），其他渠道照常。桥接 `/publish` 外层捕获异常并返回可读错误；`dispatchDueEpisodes` 对每一期再包一层，异常写 `media.publish.dispatch_error` 审计后继续下一个；桥接进程不因单个工单退出，队列继续消费。
7. **运行产物只放本机数据目录。** 失败截图在 `data/ops/media-publish-errors/`，页面登记在 `data/ops/media-pages.json`，两者都不入库、不入文档；日志只记 URL、标题与步骤，不写 Cookie / session / token。
8. **健康检查暴露能力开关。** 桥接 `--check` 与 `/health` 增加 `publishSelfHealing / publishPageReuse / publishUnknownState`、`publishStepTimeoutMs: 60000`、`publishChannelBudgetMs: 290000`、`elementStrategies: ["text","role","css","fallback"]`，便于运营页与看门狗判断当前桥接是不是新版本。

### 后果

- 真实页面只读验证（均未点最终「发布」）：小红书第二次独立 ego 进程返回 `REUSE_SECOND reused:true`，说明跨进程复用了登录检测留下的页面；定位权限状态为 `denied`，`getCurrentPosition` 直接返回错误码 1，页面没有弹窗；`上传图文` 以 `strategy:"text", score:0.9` 命中并完成切 tab / 传图，视频专用 input 被跳过；标题、正文均填写成功并落截图。抖音从「发布图文」进入后取到图片 input（index 1），标题、正文填写成功；在内容管理对已发布作品「应届生转行简历初筛通过法」检测到 `verdict:"published"`（`urlMoved:true, listed:true`），对不存在的同标题返回未命中。权限弹层演示自动点到「不允许」（`denied:true`）；故意找不存在的按钮时走满 3 轮并生成失败快照与页面摘要。
- 「最终提交后确认」仍需主人在第一次真实发布时验证：成功 toast / 跳转 / 列表信号是在已发布作品页与上传页上验证的检测逻辑，不代表平台在真正提交瞬间一定会给出这些信号；若主人首次发布时落到「结果未知」，按固定前缀在最近发布记录里人工确认，再用按渠道重发（会先查重）。
- 单元测试覆盖纯逻辑与状态流转：文案归一化 / 相似度 / 多 tab 选对 / 阈值不硬猜、成功信号的成功 / 待定 / 无 / 失败优先级、未知前缀识别、失败说明包含步骤与策略、未知 → `manual` + 3 条审计 → 重发带 `precheckExisting` 并转 published。
- 全量测试 160 文件：157 通过、3 跳过；1730 条：1725 通过、5 跳过。`lint` 0 error（24 条既有 warning）、`tsc --noEmit`、`next build`、主题 8 块 130 个名称（32 几何 + 98 主题）、对比度 41/41 通过。
- 降级行为：桥接不可用时该渠道仍按既有规则失败或待人工，其他渠道不受影响；登录检测预算不足 15 秒时把剩余平台记「下轮再查」而不是假装已登录；页面登记文件损坏 / 过期只影响观测，不影响实时页面复用。

### 不做

不新增数据库状态或迁移；不改发布页 UI、运营河系（`src/lib/operations-*`、`src/lib/galaxy-*`、`src/components/operations-*`）与费用模块；不绕验证码、不改账号、不伪造平台成功；不把 Cookie / 会话 / token 写进仓库、文档、测试或日志；验证阶段不对主人资产点最终「发布」；不做自动重试到无限、不在失败时把 task space 交给用户硬等；不 push 远程仓库；不开始阶段 6。

## ADR-118｜迁移与 AI 快速上手包：ONBOARDING 手册 + `npm run doctor`

- 状态：已采纳（2026-12-10）
- 关联：条目 59；ADR-048（AI-Native 增量增强）、ADR-114（闲鱼自动登录）、ADR-115 / ADR-120（运营面板）、ADR-117（费用单一事实源）、ADR-123（发布桥接自愈）。相关文件：`docs/ONBOARDING_AGENT.md`、`scripts/doctor.mts`、`package.json`、`.env.example`

### 背景

项目换到另一台电脑时，隐性知识散在 `README.md`、`solutions.md`、`docs/08_RUN_LOG.md`、`docs/22_TODO.md`、各 ADR 与本机 `data/` 日志里。一个不熟悉项目的 AI 很难在有限时间内判断：哪些服务必须起、哪些登录态只在本机、数据库迁移到哪一步、哪些错误是环境问题而不是代码问题。真人也会在同样地方重复踩坑。

目标是把「人要能操作整个流程，agent 也能操作整个流程」落成两个可执行物：一份人与 AI 共用的迁移 / 上手手册，和一条能自动判断当前机器是否可用的体检命令。它们属于「抗折旧工作系统」：流程可检查、可交接，不依赖某个 AI 的记忆。

约束：不改业务逻辑、不改首页入口与核心链路；不删除数据；手册与脚本不含任何真实密钥、token、账号密码（只用占位符）；不 push；提交到 `master`。

### 决策

1. **手册固定七个部分，doctor 的建议直接引用章节号。** `docs/ONBOARDING_AGENT.md` 分为 §1 业务闭环与服务清单、§2 从零启动、§3 登录态清单、§4 故障手册、§5 铁律、§6 给下一个 AI 的 10 条最短指令、§7 doctor 对照表。`scripts/doctor.mts` 的每条修复建议都写成「见 `docs/ONBOARDING_AGENT.md` §x（标题）」，§7 反向列出全部检查项，避免脚本与手册各说各话。
2. **doctor 只读，不修复。** 检查环境、配置、数据、服务、功能五类；只读 `.env.local` 的键名不打印值，只读 `data/xianyu-auth.json` 的 token 做一次 `GET /api/v1/items`，只读 `data/ops/status.json` 与 `__drizzle_migrations`。唯一写入是 `.env.example` 不存在时按内置模板创建；已有文件绝不覆盖。
3. **状态分四级，退出码只由「失败」决定。** 通过 / 警告 / 失败 / 跳过。核心应用 3000、Logto（`AUTH_MODE=logto` 时）、better-sqlite3、ego、必需配置、闲鱼真实商品读取失败 → `失败`，退出码 1；可选服务未起、心跳偏旧、费用汇总超过 24 小时 → `警告`，退出码 0；cua-driver 未安装 → `跳过`。不把 `skipped` 或未登录写成通过，也不为了凑全绿放宽判定。
4. **服务检查同时看端口与健康接口。** 3000 走 `/api/health`；9400 带 `MEDIA_BRIDGE_TOKEN` 走 `/health`，401 视为 token 不匹配（失败）；9000 走根路径；9380 走 `/api/v1/system/version`；9621 走 `/health`；9381 走 `/v1/models`。Logto 走 `${LOGTO_ENDPOINT}/oidc/.well-known/openid-configuration`，不是根路径。运营循环与看门狗同时看 pid 与状态文件新鲜度（阈值 30 分钟）。
5. **数据检查盯两件真会断的事。** `__drizzle_migrations` 条数与 `drizzle/meta/_journal.json` 比：落后 → 提示重启应用自动迁移并先备份；超前 → 明确写「数据库比代码新，不要回滚迁移」。运营主人 sub 从 `OPS_OWNER_SUB` 或 `status.json.ownerSub` 取，只显示掩码，检查 `users.state` 与 `user_roles` 是否仍有 owner / admin。
6. **功能检查用真实数据，不用假数。** 闲鱼 `/api/v1/items` 读到真实条数才算通过，401 / 过期 / 无登录态为失败，0 件为警告；DeepSeek 费用读 `cost_snapshots` 最新一行（与 `/api/admin/costs/summary` 同源），显示余额与距今天数，超过 6 小时 / 24 小时为警告。Doctor 不主动刷新 token，避免体检带来副作用。
7. **手册里的命令必须真实存在。** `package.json` 新增 `doctor` 与 `ops:loop`；其余只引用已有脚本或脚本文件（`media:*`、`xianyu:auth`、`admin:grant`、`autostart.ps1`、`install-autostart.ps1`、`infra/*/start.ps1`、`docker compose`）。`.env.example` 补 `OPS_OWNER_SUB` 与 `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD` 三个键名占位，便于换机时知道要补什么。
8. **故障手册只写真实踩过的坑。** 每条按「症状 → 原因 → 修复」写：dev 编译 worker 崩溃（`data/ops/dev.log` 的 `Jest worker ... WorkerError`）、迁移落后（`no such table: structure_samples` / `no such column: structure_template_ids`）、`localhost` 与 `127.0.0.1` 的 Cookie 隔离与 Logto 回调、闲鱼 token 失效、公众号 robots、端口占用、原生模块不可编译，另补可选工具缺失与循环 / 看门狗停摆。迁移部分明确 RAGFlow / Logto 数据在 Docker 命名卷里，不在 `data/` 目录。

### 后果

- 本机实跑 `npm run doctor`：28 项全部通过、0 警告、0 跳过，退出码 0。真实读数包括：Node v24.19.0、better-sqlite3 13.0.3、ffmpeg 9.0.2、edge-tts 7.3.1、ego-browser 0.6.4.33、cua-driver 0.73.7、数据库 5.8 MB / 迁移 53 / 53（最新 `0052_publish_divergence`）、3000 / 9400 / 9000 / 9380 / 9621 / 9381 全部在线、Logto OIDC 可达、运营循环心跳 4 分钟前、看门狗 8 分钟前、闲鱼真实读到 9 条在售商品、DeepSeek 余额 ¥47.25 / 2 小时前。
- 发现的真实缺口（已写入手册，不当作通过）：换机会丢的三类东西是 `data/`（SQLite、token、上传与成片）、`.env.local`（全部本机密钥）和 Docker 命名卷（RAGFlow / Logto）；ego 平台登录态、闲鱼 token、公众号人工发表都不会跟着代码走。
- 手册的 §4.2 与 §4.1 用本机日志里的真实错误串做症状，不靠猜测；如果以后 Next.js 不再用 `Jest worker` 文案，doctor 与手册需要同步更新。
- 不新增迁移、不改业务表、不改页面与 API；`npm run doctor` 在没有 `.env.local` 或数据库时也能运行并给出失败原因。
- 补充（2026-12-10）：`cua-driver` 已安装但不在 PATH 时，doctor 会按已知安装路径探测（`%LOCALAPPDATA%\Programs\Cua\cua-driver\bin` 等），找到后输出版本与完整路径；另只读执行 `claude mcp list`，把 MCP 注册 / 连接状态作为可选检查（未注册或失败只警告，claude CLI 缺失只跳过，不改变 cua-driver 可用性判定与退出码）。手册 §2.1、§4.8、§7 同步。

### 不做

不新增自动修复（doctor 只报告）；不自动刷新闲鱼 token、不自动登录平台、不改 `.env.local`；不把任何真实密钥、token、账号或 Cookie 写进仓库、文档、测试或日志；不做真实平台登录验证；不改业务逻辑、首页入口、既有 API 契约；不 push 远程仓库；不开始阶段 6。

## ADR-124｜平台账号处罚事件：全局自动化暂停开关与重大失误文档

- 状态：已采纳（2026-12-10）；范围化修订见 ADR-125（2026-12-10）
- 关联：`docs/INCIDENTS.md` 第一条、`docs/ONBOARDING_AGENT.md` §5、ADR-068 / ADR-074 / ADR-083 / ADR-084 / ADR-098 / ADR-102 / ADR-107 / ADR-114 / ADR-117 / ADR-123。相关文件：`src/server/services/platform-pause-service.ts`、`src/modules/media/logic/bridge-pause.ts`、`scripts/ops-pause.mts`、`scripts/ops-loop.mts`、`scripts/ops-watchdog.mts`、`scripts/media-bridge.mts`、`src/server/demand-collect-worker-runtime.ts`、平台侧 API 路由、`package.json`

### 背景

2026-12-10 凌晨，主人报告一个平台账号被永久禁用（平台与通知原文待主人补充），要求临时停用闲鱼流程与发布，并建立可长期追加的重大失误文档。此前系统已经具备自动发布、自动排期、评论收集、登录态周期检测、多平台雷达抓取、闲鱼 token 自动续期与 ego 自动填表发布；对真人账号的高频、机械化操作是否触发平台风控，不能因为功能“跑通”就忽略。

约束：不删数据、不改既有核心链路、不做数据库迁移、不 push；验证期间不连接任何第三方平台、不打开 ego 平台页面、不恢复任何媒体 / 闲鱼进程；重大失误文档与代码里不出现账号、Cookie、token、通知截图原图。

### 决策

1. **开关存 `settings` 表，明文 JSON，默认暂停。** 新 key `ops:platform-pause`，值为 `{active, reason, since, by}`。该行**故意不加密**：运营循环、媒体桥、看门狗要在没有 `SETTINGS_ENC_KEY` 的进程里直接读，密钥轮换也不能让暂停失效。行缺失、JSON 损坏、读取失败一律按 `active=true`（fail-closed）；只有显式写入 `active=false` 才放行。
2. **只通过脚本切换。** 新增 `npm run ops:pause -- --status` / `--on --reason "..."` / `--off --reason "..."`；原因必填，`by` 记录操作者（环境变量或本机用户名，不写凭据）。`--off` 只由主人明确同意后执行，脚本不做同意判断，但会打印恢复前先人工小流量验证的提示。验证可传 `--db <副本>` 或 `DATABASE_PATH`，不碰正式库。
3. **运营循环先读开关。** `ops-loop` 每个 tick 先读 `ops:platform-pause`；暂停时只写本地 `status.json`（`paused: true`、`platformPause`、`run.outcome="platform paused"` 与跳过项清单），不调用桥接、闲鱼工具、抖音 / X、AIHOT 或 DeepSeek 用量接口，也不做排名快照与登录检测。`status.json` 的 `lastTickAt` 照常更新，便于页面判断进程仍在。
4. **媒体桥物理拒绝。** 桥接每个请求重新读库；暂停时所有 POST 工单（发布、登录检测、闲鱼页面登录、评论 / 指标采集、雷达、结构样本、公众号单篇、费用用量）在入口返回 503 与固定中文文案，不校验工单字段、不调用 ego、不打开任何平台页面。`GET /health` 保持 200，并返回 `platformPaused`、原因与时间；`--login` / `--xianyu-page-login` 同样拒绝。数据库读不到时按暂停处理。
5. **应用侧入口统一 503。** 发布、按渠道重发、登录检测、闲鱼重新登录、评论采集、视频草稿上传、雷达立即采集、结构样本 / 文章、内容抓取、AI 热点刷新、需求采集、费用采集、闲鱼上架入口调用 `assertPlatformAutomationAllowed`，抛 `PLATFORM_PAUSED`，由统一错误信封映射为 503，前端沿用现有 `callJson` / `apiRequest` 展示服务端中文原因。只读本地快照、人工登记与本地生成不受影响。`GET /listing-assets` 与交付页 / 河系抽屉在暂停时传 `skipPlatform`，只展示订单里出现过的商品与已关联记录，不读在售列表。
6. **进程内需求采集也要停。** `demand-collect-worker-runtime` 的定时器在调用 `runDemandCollectTick` 前读开关；暂停时只记一条日志，不访问抖音 / X。
7. **看门狗不误报。** 看门狗以数据库开关为准（读不到时退回 `status.json.paused`）；暂停期间把心跳视为正常，不因主人主动停掉循环而发告警。
8. **主人 sub 不再写死在代码里。** `ops-loop` 的 `OPS_OWNER_SUB` 缺省时从上一轮 `status.json.ownerSub` 读取；两处都没有就在启动阶段报错。代码里不保留任何账号标识。
9. **重大失误文档是活的。** 新增 `docs/INCIDENTS.md`：任何账号处罚、数据事故、资金事故、发布事故都追加条目，永不删除历史；更新时追加「进展」并标日期。第一条记录本次事件的事实、此前自动化清单、应急处置、初判根因、恢复条件与三条长期规则；平台与通知原文标注「待主人补充」，不写账号、Cookie、token 或截图。长期规则同步进 `docs/ONBOARDING_AGENT.md` §5。

### 后果

- 默认状态下，任何平台侧自动动作都不会发生：运营循环只写 paused 状态，媒体桥全部 POST 返回 503，应用侧入口返回 503 中文提示；健康检查与本地只读页面不受影响。
- 恢复是显式动作：先由主人同意，再 `npm run ops:pause -- --off --reason "..."`；恢复后仍需人工小流量验证，账号动作保持人工节奏。
- 新增单测覆盖默认暂停、关闭持久化、损坏数据 fail-closed、入口 503 映射、路由暂停 / 恢复两分支、桥接 POST 拒绝而 `/health` 放行；运营循环的暂停判断复用同一服务函数，避免脚本与页面各判一套。
- 不新增迁移、不改业务表结构；开关行的默认值由代码默认值与 `ops:pause -- --on` 共同保证，正式库由 master 应用。
- 风险：这是一个“宁可停摆也不越界”的保险丝。它不判断平台是否真的解除限制，恢复必须由人决定；暂停期间自动运营与数据回流会停止，页面上的数字会停留在暂停前。

### 不做

不删除或改写历史事故条目；不自动判断平台处罚是否解除；不在暂停期间用任何脚本绕过开关去登录、发布、评论、抓取或刷新 token；不改发布 / 评论 / 雷达 / 费用等业务规则；不新增数据库迁移；不恢复任何媒体 / 闲鱼进程；不 push 远程仓库；不开始阶段 6。

## ADR-125｜平台自动化暂停范围化：闲鱼永久停用，其他渠道恢复

- 状态：已采纳（2026-12-10）
- 关联：ADR-124、`docs/INCIDENTS.md` 第一条、`docs/ONBOARDING_AGENT.md` §1.2 / §5 / §6、`plan.md`、`docs/05_CHANGELOG.md`。相关文件：`src/server/services/platform-pause-service.ts`、`src/modules/media/logic/bridge-pause.ts`、`scripts/ops-pause.mts`、`scripts/ops-loop.mts`、`scripts/ops-watchdog.mts`、`scripts/media-bridge.mts`、`scripts/xianyu-auth-bootstrap.mts`、`src/server/demand-collect-worker-runtime.ts`、`src/modules/delivery/logic/order-sync.ts`、`src/modules/delivery/logic/listing-asset-service.ts`、平台侧 API 路由。

### 背景

2026-12-10 主人提供闲鱼官方处罚通知原文：商品留言存在站外引流 / 垃圾广告等风险信息；平台判定注册环境与使用环境存在严重安全风险、干扰正常交易秩序；处罚为永久限制闲鱼权限（删除个人主页信息，禁止发布、购买、私聊、留言），闲气值扣到 0，全部商品被删除。主人判断问题出在闲鱼侧（疑似闲鱼管家类自动化工具的环境指纹 / 自动留言文案），其他渠道（抖音 / 小红书 / 公众号）的 ego 发布是模拟真人点击，不做违规内容就不应受影响。主人明确指示：**闲鱼继续禁用；其他渠道的自动化重新打开。**

ADR-124 的单一全局开关只能「全停 / 全放」，无法表达这个决定；继续用全局暂停会让没有违规的渠道陪跑停摆，直接关闭全局开关又会顺带恢复闲鱼。

### 决策

1. **开关升级为「全局总开关 + 六个范围」。** `settings.ops:platform-pause` 的新结构为 `{active, reason, since, by, scopes}`，`scopes` 固定包含 `xianyu` / `media` / `metrics` / `radar` / `news` / `cost`，每项为 `{active, reason, since, by}`。任一生效 = 全局 `active=true` 或该范围 `active=true`。仍是明文 JSON，供没有 `SETTINGS_ENC_KEY` 的进程直接读取。
2. **默认值与主人决定一致。** 缺行时：全局总开关关；`xianyu` 永久暂停（原因写 2026-12-10 处罚事件）；`media` / `metrics` / `radar` / `news` / `cost` 运行。全局总开关关闭、`xianyu` 范围打开 = 只禁闲鱼。
3. **旧行按新决定收窄。** 旧版只有 `{active,reason,since,by}` 的行在读取时映射为「全局关、闲鱼暂停、其余运行」，保留旧原因、时间与操作者；不把那次应急全停静默继承为永久全平台暂停。新结构写回后按 `scopes` 逐项判断。
4. **fail-closed 只针对不确定状态。** 行缺失按第 2 条默认值；读取失败、JSON 损坏、全局或范围字段非法时，按「全部范围暂停」处理，不在数据不可信时继续对平台账号执行动作。
5. **命令按范围切换。** `npm run ops:pause -- --status` 输出全局与每个范围的生效状态；`--on/--off` 不传 `--scope` 操作全局总开关，传 `--scope <范围>` 只改该范围；原因仍必填。`--off --scope xianyu` 保留但打印处罚期警告。
6. **运营循环按范围跳过。** 全局总开关打开时保持 ADR-124 的整轮停摆；否则逐项判断：闲鱼范围暂停跳过 token 续期、订单同步、排名快照；媒体范围暂停跳过自动发布 / 排期 / 登录检测 / 评论收集；指标、雷达（含需求采集与内容抓取）、AI 热点、费用各自跳过自己的 tick。`status.json` 新增 `platformPause` 全量状态、`platformScopes` 逐范围生效状态与 `run.skipped` 清单，`paused` 只表示全局总开关。
7. **媒体桥按工单路径判范围。** `/xianyu/page-login` 只受 `xianyu` 约束；`/publish`、`/login-status`、`/comments/collect`、`/video-draft`、`/structures/*` 受 `media` 约束；`/metrics/collect`、`/radar/collect` 与 `/capture/wechat`、`/model-cost/usage` 分别受 `metrics` / `radar` / `cost` 约束。`GET /health` 保持 200，并返回 `platformPaused` 与 `platformScopes`。`--login` 走媒体范围，`--xianyu-page-login` 走闲鱼范围。
8. **应用侧入口按范围 503。** 订单同步、闲鱼上架、闲鱼重新登录、闲鱼在售列表走 `xianyu`；发布 / 重发 / 登录检测 / 评论 / 视频草稿 / 结构样本走 `media`；雷达、需求采集、内容抓取走 `radar`；AI 热点走 `news`；费用采集走 `cost`。只读快照、人工登记与本地生成不受影响。
9. **交付模块自身也兜底。** `syncOrders` 在闲鱼范围暂停时直接返回 `skipped` 与「闲鱼已永久停用」，不调用本机闲鱼工具；`fetchListingAssetOverview` 未显式传 `skipPlatform` 时也按闲鱼范围自动降级，只读订单商品与已关联记录。
10. **看门狗只认全局总开关。** 范围暂停时运营循环仍会跑、心跳照常更新；看门狗不应因为「闲鱼单独暂停」把心跳当成可忽略。数据库读不到时仍退回 `status.json.paused`。

### 后果

- 默认状态下闲鱼动作全部拒绝，抖音 / 小红书 / 公众号发布、指标、雷达、AI 热点与费用采集恢复运行；主人随时可以用全局总开关一键全停。
- 恢复闲鱼是显式动作：`npm run ops:pause -- --off --scope xianyu --reason "..."`，且脚本会提示处罚期风险；系统不自动判断处罚是否解除。
- 单测覆盖默认范围、旧行收窄、范围切换、全局总开关、损坏数据 fail-closed、入口 503 与桥接路径映射；副本库验证闲鱼入口 503、媒体 / 雷达 / 费用放行、`syncOrders` 不触发底层请求。
- 不新增数据库迁移、不改业务表结构、不改发布 / 评论 / 雷达 / 费用规则；不连接第三方平台、不打开 ego 页面；不 push。

### 文案审计（只读，不擅自改）

审计发现一处会把站外链接带进自动发布正文的来源：`src/lib/generated-pack.ts` 的 `renderGeneratedPackMarkdown` 会把 `source.sourceUrl` 写成 `- 公开链接：https://...`；`src/modules/media/logic/episode-service.ts` 的 `stripGenerationMeta` 会去掉生成标记 / 来源需求 / 生成时间 / 使用模型 / 生成依据，但**没有去掉「公开链接」行**，该行会随知识包 → 一期 → `media_copies.body` 进入小红书 / 抖音 / 公众号自动发布。另有 `src/modules/studio/logic/xianyu-butler.ts` 的商品描述固定写「付款后按闲管家的自动发货设置发送下载链接」，`src/modules/studio/logic/listing-service.ts` 的交付地址由 `APP_URL` 生成。完整清单、风险等级与建议见 `docs/INCIDENTS.md` 同条「进展」。本次不修改任何文案。

### 不做

不自动判断平台处罚是否解除；不恢复闲鱼任何自动动作；不修改自动生成文案的引流策略（由主人拍板）；不删除或改写历史事故记录；不 push；不开始阶段 6。

## ADR-126｜自动发布内容剥离公开链接 + 统一引流词过滤

- 状态：已采纳（2026-12-10）
- 关联：ADR-125、`docs/INCIDENTS.md` 第一条「进展」、`plan.md`、`docs/05_CHANGELOG.md`。相关文件：`src/lib/generated-pack.ts`、`src/lib/outbound-sanitizer.ts`、`src/modules/media/logic/episode-service.ts`、`src/modules/media/logic/copy-service.ts`、`src/modules/media/logic/publish-service.ts`、`src/modules/media/logic/xiaohongshu-copy.ts`、`src/modules/media/logic/douyin-copy.ts`、`src/modules/media/logic/wechat-article.ts`、`src/modules/media/logic/divergence.ts`、`src/modules/studio/logic/generation.ts`、`src/modules/studio/logic/xianyu-butler.ts`、`src/modules/studio/logic/listing-service.ts`。

### 背景

ADR-125 的只读审计确认：`renderGeneratedPackMarkdown` 会把 `sourceUrl` 写成「- 公开链接：https://…」进知识包正文，`stripGenerationMeta` 未过滤该行，链接会随 `media_copies.body` 自动发到小红书 / 抖音 / 公众号；闲鱼商品描述含「下载链接」；模型提示与桥接工单没有统一引流词过滤。闲鱼处罚通知点名的正是「商品留言 / 信息含站外引流、垃圾广告」类内容；闲鱼本身已永久停用，但其他渠道同样不得留引流信息。主人拍板选择「立即过滤（推荐）」：自动发到平台的标题 / 正文 / 描述不再出现公开链接等站外引流内容，并加统一违禁引流词过滤。

### 决策

1. **源头修复。** `renderGeneratedPackMarkdown` 不再渲染「- 公开链接：<sourceUrl>」行；`sourceUrl` 只留在 `generated_packs.source_url` 与生成入参里，不进入正文或任何对外文案字段。知识包其它「链接 / 网址 / 来源」行一并检查：`来源需求` 行仍由 `stripGenerationMeta` 过滤，未发现其它链接行。
2. **统一出站 sanitizer。** 新增 `src/lib/outbound-sanitizer.ts`，纯函数、可配置。词表集中在 `DEFAULT_OUTBOUND_SANITIZER_CONFIG`：
   - `linkLineLabels`：公开链接、原文链接、来源链接、下载链接、购买链接、网盘链接、站外链接、网址、URL、来源需求等整行删除；
   - `bareDomainTlds`：识别裸域名，避免把 `app.db`、`Node.js` 当网址；
   - `contactPatternSources`：微信号、加 V / 加微信、vx / VX / wx、QQ 号 / 群、二维码 / 扫码、公众号后台回复、私聊 / 私信引导、邮箱；
   - 调用方可覆盖标签表、域名后缀，并追加自定义联系方式正则。
3. **各出口接入。**
   - 生成文案时：`buildCopy` 对标题、正文、标签先过滤再截断，避免 URL 被截成半截；命中的文案写审计 `media.copies.sanitized`。
   - 发布前最后一关：`publishEpisode` 对读库得到的标题 / 正文 / 标签再过滤一次，覆盖旧库已存文案和人工编辑文案；命中的 copy 写审计 `media.publish.sanitized`，记录平台、copy id、移除字符数与类别。过滤后正文为空时停在「等你点发布」，不把空正文交给桥接。
   - `stripGenerationMeta` 复用同一 sanitizer，历史知识包里的「公开链接」行与联系方式一并清掉，避免两套规则漂移。
   - 闲鱼商品描述：`buildXianyuProductBody` 过滤标题与描述，固定句改为「付款后按闲管家的自动发货设置发送交付文件」；`startXianyuListing` 命中时写审计 `commerce.listing.sanitized`。闲鱼仍永久停用。
4. **提示词。** 生成知识包、小红书、抖音、公众号四套系统提示各追加一条：不写站外联系方式（微信 / QQ / 二维码等）和网址链接，不引导读者去站外或私聊；轻度润色共用规则追加「不新增站外联系方式 / 链接」。既有风格、事实与长度要求不变。
5. **误伤防护。** 不删单独的「公众号」「私信」「链接」等词，只删引流用法；「程序」「链接数据」「公众号运营」「不要私信陌生人」保持不变。Markdown 本地图片路径与 `{{flow}}` 等正文占位原样保留。过滤后清理行尾空格、合并连续空行、去掉只剩标点的空行，不产生空段。
6. **只读统计。** 用正式库副本（`VACUUM` 前文件复制，只读打开）统计：`media_copies` 共 13 条，4 条会命中——3 条来自同一份知识包正文的「公开链接：https://www.bilibili.com/video/BV1MiP6zREcr/」，1 条公众号文案含「公众号后台回复「先锋队」」；`generated_packs` 共 10 条，1 条正文带公开链接行。抽样过滤前后：
   - 小红书排队文案：`· 公开链接：https://www.bilibili.com/video/BV1MiP6zREcr/` → 整行消失，正文从「用富兰克林法拆解目标岗位简历」开始。
   - 公众号排队文案：`- 公开链接：https://…` → 整行消失，正文从「## 一句话结论」开始。
   - 公众号暂停文案：「提交入口在公众号后台回复「先锋队」。」→ 引流短语移除，本地图片占位与其它段落保留。
   未修改正式库任何文案或已排队内容；下次生成 / 发布时自动生效。

### 后果

- 新生成的文案与旧库待发文案在发布前都过同一套规则；站外链接、联系方式与公开链接行不再进入平台正文。
- 过滤不阻断生成；只有正文被删空时才拦截发布并转人工。审计保留移除字符数与类别，便于排查误伤。
- 不删数据、不改核心链路、不新增迁移、不触碰平台；验证只用副本库与单测，未打开 ego、未发布任何内容。不 push。

### 不做

不改 `src/lib/operations-*`、`src/lib/galaxy-*`、`src/components/operations-*`、`src/components/media-sections.tsx`；不改视频脚本生成链路（视频脚本不自动发布为平台图文）；不删除历史文案；不自动发布验证；不 push。
## ADR-127｜列表与抽屉的词云筛选、标题优先视觉减负

- 状态：已采纳（2026-12-10）
- 关联：条目 68；ADR-048（AI-Native 增量增强）、ADR-106（领域关键词词云）、ADR-115 / ADR-120（运营列表与卫星抽屉）。相关文件：`src/lib/list-filter.ts`、`src/components/filter-cloud.tsx`、`src/components/list-views.tsx`、`src/components/media-sections.tsx`、`src/components/operation-panels/*`、`src/app/admin/**`、`src/app/globals.css`、`tests/lib/list-filter.test.ts`

### 背景

运营列表和抽屉里的表格以单元格堆信息，条目一多就只剩文字墙，也没有「我想看这一类」的入口。负责人要求：列表顶部用词云当筛选，词来自当天真实数据，点词看相关条目；列表本身改成标题优先、次要信息收成小标签，功能一个不能少。约束是不改业务规则、不改既有 API 契约、不覆盖阶段 0–5 文档。

### 决策

1. **词只来自当前列表的真实数据，不写死词表。** 每条数据贡献两类词：显式标签（来源 / 频道 / 平台 / 分类 / 状态 / 资产标签）和标题、摘要抽出的领域词。显式标签每次计 2 分，正文词计 1 分；同义词合并（`人工智能` / `AI` 同一键），数字与中文数词不进词云。词序与字号随当前数据的频次变化，因此换一天或换一批数据，词云自然不同。
2. **词云最多 20 个词；重复词足够时丢掉只出现一次的词。** 当前列表里出现至少 4 个重复词时，只保留重复词，避免小列表被一次性噪声词占满；重复词不足 4 个时保留全部，词云为空则显示「当前没有足够的词可以筛选」和该区的空状态说明。
3. **多选固定为 OR（任一命中）。** 选中多个词时，条目命中任意一个词就显示；再点同一个词取消。所有列表与抽屉共用 `matchesFilterKeys`，页面固定写「多选按『任一命中』(OR)」，不提供第二种语义。选中词有高亮、计数与「清空筛选」，头部实时显示「已选 N 个词 · 显示 X / Y 条」。
4. **筛选之外保留精确入口。** 原来的状态下拉等精确筛选不删，改名为「更多筛选 · 状态」，与词云可以同时使用；词云负责发现，下拉负责精确。
5. **列表改为标题优先，不减少功能。** 每行第一行是粗体标题；时间 / 状态 / 来源 / 分类收成紧凑 chips；长文本与低频信息默认收起，点「展开详情」再显示；操作固定在行右侧，桌面悬停提亮、移动端落到行尾。危险操作（拒绝需求、忽略雷达候选、忽略线索）改为行内二次确认（第一次点「拒绝 / 忽略」，第二次点「确认拒绝 / 确认忽略」，可取消），不弹 `window.confirm`，也不直接执行。
6. **覆盖范围。** 运营列表：需求队列（待审核 / 审核记录 / 全部）、AI 热点、内容抓取（素材与运行记录）、生成知识包（已通过题目 / 生成物 / 入库状态）、交付与经营（渠道 / 交付方式 / 订单 / 每日 / 按资产）。抽屉：上述五类节点的全部卫星面板；自媒体运营 12 颗卫星中所有带列表的分区（登录状态、选资产发布、运行状态、内容与发布、视频工位、结构模板、作品数据、数据反馈建议、线索、运营规则、平台等）。没有列表的「今日概览」不加词云；数据为空的分区显示原有空状态，不伪造词。
7. **共享实现在三个新文件，业务仍留在原模块。** `src/lib/list-filter.ts` 只放抽词、计数、OR 匹配与字号纯函数；`src/components/filter-cloud.tsx` 放 `useListFilter`、`FilterCloud`、`FilterableList`；`src/components/list-views.tsx` 把各业务列表映射成标题优先的行。运营面板与页面只替换呈现层，写操作、权限、校验与服务层调用不动。

### 备选与取舍

- **卡片墙**：视觉更松，但同屏条数明显下降，运营审核需要快速扫几十条，不采用。
- **手风琴 / 折叠分组**：能压低高度，但展开后仍是文字堆，且多一层点击；改用「标题 + 展开详情」保留折叠的好处。
- **下拉多选**：精确但要求用户先知道有哪些词，违背「看到感兴趣的再点」；保留下拉只作次级精确筛选。
- **AND 多选**：更容易筛空，且与「随便点几个感兴趣的词」直觉不符，统一用 OR。

### 后果

- 词云从当前列表实时生成，不访问外部服务、不新增采集、不改数据库；数据为空或词不足时给空状态，不显示假词。
- 长列表首屏信息密度下降，标题与操作更靠前；移动端 390 宽下 chips 自动换行、操作落到行尾，已验证可用。
- 新增共享文件与 `globals.css` 样式；颜色只用现有主题 token，`check-theme` / `check-contrast` 通过，不新增颜色字面量。
- 新增 `tests/lib/list-filter.test.ts` 锁定同义词合并、OR 语义、数字过滤与字号边界。
- 验证：桌面 1440 与移动 390 截图见 `docs/screenshots/item68-*`；需求队列、AI 热点、内容抓取、生成知识包、交付与经营列表均可点词筛选；待审核、审核记录、领域词云、关键词设置、选资产发布五个抽屉已实拍。typecheck、lint、主题、对比度、生产构建通过；全量 Vitest 1730 条通过（`--testTimeout=20000`；默认 5 秒下 `media-bridge-scripts` 在并发冷启动时会超时，单独重跑通过，与本改动无关）。

### 不做

不改评分、实践结算、知识包与 agent-tools 契约；不改 `src/lib/operations-*`、`src/lib/galaxy-*`、`src/components/operations-*`、`src/components/galaxy-*`、发布页、费用、闲鱼 / 交付业务逻辑与 `scripts/ops-*`；不新增迁移、不删数据、不加新业务规则；不开始阶段 6；不 push。

## ADR-128｜运营列表对齐自媒体页、二级导航减负与河系连续转场

- 状态：已采纳（2026-12-10）
- 关联：条目 70；ADR-048（AI-Native 增量增强）、ADR-124（列表与抽屉视觉减负）、ADR-111 / ADR-122（运营河系与相机交互）。相关文件：`src/components/directory.tsx`、`src/app/admin/{ai-news,capture,demand-topics,generated-packs,delivery}/page.tsx`、`src/app/globals.css`、`src/lib/operations-galaxy.ts`、`src/lib/operations-scene.ts`、`src/components/operations-scene-canvas.tsx`、`src/components/operations-galaxy.tsx`、`tests/lib/operations-galaxy.test.ts`

### 背景

负责人以 `/admin/media` 为设计基准，要求把列表视图下的需求主题、AI 热点、内容抓取、生成知识包、交付与经营五个板块对齐；二级导航顶部「运营 / 需求·热点·素材·生成·交付·自媒体 / 日常业务」与系统目录的大标题、描述、分组标签属于冗余，要移除；运营菜单顺序改为素材 / 来源优先；河系点击节点目前瞬切到星系，要做连续空间转场。约束：不删功能、不改路由与核心链路、不动发布与闲鱼 / 交付业务规则。

### 决策

1. **列表页只补差异，不重做。** 先实拍并量取 computed style：五个页面的列表行（15px / 650 标题、14px×16px 行距）、meta chips（12px）、词云（21.5px 词）、空状态与自媒体页已一致，按「已对齐」保留，不改 ADR-124 的 `FilterableList`。实际差异只有页面级节奏：五个页面统一加 `operations-list-dashboard`，主区与分区间距用 `--sp-8`，一级区块标题用 `--fs-20` 对齐 `.admin-zone-head h2`；AI 热点与内容抓取补上与其余三页一致的右侧页内目录（`AdminToc`，≥1400px 为 212px 卡片）；统计卡用 `auto-fit / minmax(170px, 1fr)`，四张卡并成一行，三张卡均分，不再出现 3 + 1 孤行；≤800px 头部操作区允许换行，修掉 390px 下 AI 热点与内容抓取的横向溢出。未搬自媒体的 Tab / 看板 / KPI 架构——那会变成重建，违背「只补差异」。
2. **二级导航只留菜单。** `OperationsDirectory` 删除 `dir-head` 大标题、描述与「日常业务」分组标签；`AdminDirectory` 同样删除头部，所有分组传 `showLabel={false}`，并去掉 `.dir-item` 的缩进与前置圆点。当前项高亮、路由、hover / focus 全部保留；`WorkspaceDirectory`（工作台）不动。系统目录在 `/admin/system`、`/admin/users` 实测 `head:0, labels:0, flat:4, items:9`。
3. **运营菜单顺序。** `ADMIN_OPERATIONS` 改为 AI 热点 → 内容抓取 → 需求主题 → 生成知识包 → 交付与经营 → 自媒体运营；`OPERATIONS_HOME`（河系视图）仍由 `OperationsDirectory` 固定渲染在最前。只改数组顺序，不改 href 与页面内容。
4. **河系 ⇄ 星系连续转场。** 新增 `OPERATIONS_LEVEL_FLIGHT_MS = 780`（测试锁定 600–900ms）。`operations-scene.ts` 新增 `startFlight(target, nodeIndex, durationMs)`：点击时从当前相机位置 / 朝向，按 `easeInOutCubic` 插值到目标层真实机位（星系层用 `nodeOrbitPoint` + `nodesGroup.localToWorld` + `resolveSystemCameraDistance` 算出该节点的最终取景，河系层回到盘面全景），相机在同一个 Three.js 场景内连续移动；页面覆层（词云、节点标签、工具栏、雷达等）200ms 淡出，画布不换、不闪。`operations-galaxy.tsx` 在飞行期间不立即 `setLevel`，780ms 结束后才提交层级并重建对应 DOM；返回河系反向播放。飞行期间禁用滚轮、键盘、拖拽与双击，避免和相机动画打架；原有「拖动 >6px 不算点击」的判定未改。
5. **降级。** `prefers-reduced-motion: reduce`、静态 / 无 WebGL 模式直接切层，不播动画；自转暂停时飞行自行拉起 rAF，结束再交还自转开关；组件卸载清理飞行定时器。

### 备选与取舍

- **CSS 淡入淡出换层**：实现最轻，但相机没有空间位移，仍是「淡出→淡入」，不满足「沿节点方向飞入」。
- **换场景 / 换页面再动画**：会重建 WebGL 上下文与 DOM，首帧卡顿且中转姿势不可控；改为同场景同相机。
- **直接照搬自媒体页的 Tab / 看板结构**：需要重排五个页面的信息架构，等于重建，与「不推倒重来、只补差异」冲突。
- **缩短到 300ms**：接近瞬切，负责人明确要求 600–900ms 的连续感；780ms 在测试里锁死。

### 后果

- 五个列表页与自媒体页共享同一套内容节奏与右侧目录，列表行 / 词云 / chips / 空状态保持 ADR-124 原样；AI 热点、内容抓取新增目录锚点，深链行为不变。
- 二级导航更短，但每个入口仍可读；运营入口顺序变成「来源 → 需求 → 生成 → 交付 → 自媒体」。
- 河系点击进入星系有 780ms 的连续推进，返回同样连续；CDP 实测：点击后 35ms 仍为 `level:"river", flight:"in"`，258ms 首个节点宽 140→154px，690ms 为 228px，914ms 才变 `level:"system"`；返回时 31–704ms 保持 `flight:"out"`，815ms 回到 `level:"river"`；`prefers-reduced-motion` 下 120ms 已是 `level:"system", flight:""`。
- 验证截图：`docs/screenshots/item70-before-*`（改造前基准）、`item70-after-*`（五个列表 1440 / 390、导航 1440 / 390、系统目录）、`item70-flight-0-before.png` 至 `item70-flight-6-reduced-system.png`（转场关键帧）。`tests/lib/operations-galaxy.test.ts` 新增时长区间断言；typecheck、lint、主题、对比度、`NEXT_DIST_DIR=.next-build build` 通过，全量 Vitest 1771 条通过（`--testTimeout=20000`；默认 5 秒下 `media-bridge-scripts` 冷启动超时与本次无关）。

### 不做

不改路由、首页入口、发布页与 xianyu / 交付业务规则、费用、平台暂停开关（`src/server/services/platform-pause-service*`、`scripts/ops-*`、`src/modules/delivery/**` 的逻辑）；不改 `docs/INCIDENTS.md` 规则部分；不改列表行、词云、chips、空状态的既有样式；不做 Tab / 看板重构；不新增迁移、不删功能、不开始阶段 6、不 push。

## ADR-129｜河系 ⇄ 星系转场：预热、真实落点、去白点与连续返回

- 状态：已采纳（2026-12-10）
- 关联：条目 71；ADR-128（连续转场首版）、ADR-116（往返不留叠影）、ADR-122（相机交互）、ADR-111 / ADR-112（河系 / 星系 3D）。相关文件：`src/lib/operations-scene.ts`、`src/components/operations-scene-canvas.tsx`、`src/components/operations-galaxy.tsx`、`scripts/verify-operations-level-flight.mjs`

### 背景

ADR-128 的 780ms 同场景转场在真实录屏里仍有四个问题：进入途中偶发一次明显停顿；落点是 60% 缩放、偏左下、留白多；系统恒星正中心有一个小白点；返回时先缩一点再瞬切回河系，并带出旧 tooltip。负责人要求：用连续相机插值，飞行中不销毁 / 重建场景，落点必须等于无动画进入的姿态，去掉恒星中心白点，返回终点是河系默认视角，且减弱动效仍直接切层。

### 决策

1. **动画前预热，而不是落地时再建。** 悬停节点 90ms 后在空闲帧 `warmSystem(nodeIndex, planetCount)`；点击时再同步兜底一次。预热会建星系、更新世界矩阵、推进一次轨道相位，并把**整个场景**（不是只编译 `system.root`）交给 `renderer.compile(scene, camera)`，再 `initTexture` 上传自有贴图。原因是恒星可见后多一盏 PointLight，会改变场景灯光数量，河系节点与行星的 PBR 材质都要换一套 program；只编译星系根节点会让系统出现的第一帧重编所有材质，实测超过 100ms。`system.warmed` 保证只做一次。
2. **落点每帧重算，不再用静态快照。** 飞行状态只记目标层、节点下标、起始相机与开始时间；渲染循环每帧用 `system.root.getWorldPosition()`（已建好时）或节点轨道点回退值，结合 `resolveSystemCameraDistance(viewWidth / viewHeight, compositionScale)` 与系统相机 rig 重算终点，再从起点按 `easeInOutCubic` 插值。进度到 1 时相机停在终点并保持，直到 React 通过场景回调提交层级；提交后飞行才清空。河系返回用 `root.position`、`GALAXY_CONFIG.camera.distance` 与河系 rig 算默认机位。
3. **层级切换由相机完成回调驱动，不再用 React `setTimeout`。** `startFlight(target, nodeIndex, durationMs, onComplete)` 在相机真正到终点的那一帧回调；UI 的面包屑 / 返回按钮 / 层级 DOM 与相机终点同帧切换。DOM 覆层在飞行期间按目标层渐隐 / 渐显（`applyLevelFades` 取 `levelFlight.target`），不再先缩后切。
4. **返回时保留星系对象但隐藏。** 到河系后不 `dispose` 星系，只设 `root.visible = false`；再次进入同一节点直接复用，避免重建与贴图叠影（ADR-116 的来回切换检查仍通过）。`setView` 清除已到达目标的飞行状态，避免残留。
5. **白点来自被缩小而不是被隐藏的河系节点。** 进入星系后，河系里同一节点的星球仍停在恒星位置，只被 `riverFade` 缩到约 0.03 倍，其加法光晕在恒星中心形成白点。新增 `hiddenNodeIndex()`：系统可见（系统 / 地月层，或正在飞向该系统）时把对应河系节点 `root.visible = false`；返回河系后再显示。星系的 `systemStar` 屏幕投影同时输出到运行时统计，供像素检查使用。
6. **hover 在飞行开始时解除，真实指针移动后才恢复。** 词云与节点共用 `hoverArmedRef`；飞行开始 `clearHover()`，`pointermove`（且不在飞行中）才重新允许悬停，避免返回落点弹出旧 tooltip。
7. **降级不变。** `prefers-reduced-motion` / 静态 / 无 WebGL 仍直接切层；`startFlight` 在 `quality.animate === false` 时写目标机位并立即回调。自转暂停时飞行自行拉起 rAF，结束后交还。

### 备选与取舍

- **在点击后建星系并加 loading**：仍会在飞行中卡一帧，且 loading 会遮住转场；不采用。
- **只 `renderer.compile(system.root)`**：省一点预热时间，但会漏掉灯光变化导致的全局 program 重编，真实录屏仍会停 100ms+；必须编译整个场景。
- **落点用点击时的节点世界坐标快照**：星系随盘面自转，780ms 后节点已移动，落点必然偏；必须每帧重算。
- **返回时销毁星系**：省显存，但会重建、重新编译，且 ADR-116 的叠影问题要靠销毁规避；改为隐藏并复用。
- **进入后把系统缩放重置为 100%**：能消掉“60% 落点”的观感，但会破坏已记忆的缩放偏好，属于行为变更；本轮保留记忆，落点与无动画进入在同一缩放上完全一致。

### 后果

- 进入与返回的相机都在同一个 Three.js 场景内连续插值；CDP 实测进入 134–139 帧、最大帧间隔 8.7–24.9ms（修复前 116.6ms）、p95 8.4–8.5ms、无 >40ms 间隔；返回 264 帧、最大 8.5ms、无 >40ms 间隔。
- 落点与无动画进入一致：暂停自转时恒星屏幕位置差 0.09px、相机相对恒星的偏移差 0.00039；记忆缩放为 60% 时姿态差 0.0007、恒星屏幕差 0.1px，且恒星仍居中（偏移 0 / 0.1px）。新配置默认 100% 进入。录屏里的 60% 是已记忆的系统缩放（`pakp.operations-system-view` 下界 0.6），不是飞行计算错误。
- 白点：进入（动画 / 无动画）与地月视图的恒星中心近白像素均为 0；对照区也为 0；裁切图见 `docs/screenshots/item71-*-center.png`。
- 返回终点与河系默认机位完全一致：相机差 0、黑洞屏幕位置差 0，`systemActive:false`、`systemStar:null`，无残留 hover。
- 新增可复跑的 CDP 验收脚本 `scripts/verify-operations-level-flight.mjs`：临时库 + mock 登录 + 自带服务器与 Chrome，检查帧间隔、落点对比、白点像素、返回终点、60% 记忆缩放与减少动态效果；截图 `docs/screenshots/item71-*`。
- 全量 Vitest 162 文件 / 1771 条通过（5 跳过），typecheck 通过，lint 0 error（147 条既有 warning，均不在本次文件），`NEXT_DIST_DIR=.next-build build` 通过。

### 不做

不改路由、列表、发布 / 闲鱼 / 交付业务规则与相机交互语义（拖动 >6px 仍不算点击、滚轮 / 键盘 / 双击不变）；不重置用户已记忆的缩放偏好；不改阶段 0–5 文档；不新增迁移、不删数据、不开始阶段 6、不 push。

## ADR-130｜进入 / 返回手感与构图：pointerdown 预热、30% 恒星落点、河系上移与落点覆层淡入

- 状态：已采纳（2026-12-11）
- 关联：条目 72；ADR-128 / ADR-129（连续转场、预热与真实落点）、ADR-116（河系构图与叠影）、ADR-122（相机交互）、ADR-111 / ADR-112（河系 / 星系 3D）。相关文件：`src/lib/operations-scene.ts`、`src/lib/operations-galaxy.ts`、`src/components/operations-galaxy.tsx`、`src/app/globals.css`、`scripts/verify-operations-item72.mjs`

### 背景

负责人 2026-12-11 的录屏（24fps，约 19s，两次进入 / 两次返回）仍反馈三件事：进入星系感觉卡顿且落点恒星太小（约 14% 视口高）、返回河系也卡、河系整体偏低，底部两颗星系及标签被视口下缘裁掉。要求用 CDP / rAF 实测定位，不允许 >80ms 的帧，进入 / 返回全程单帧 ≤33ms；恒星落点占视口高 26%–32% 且居中；河系统一上移，保存的 127% 缩放在 1440×900 / 1440×1000 / 1920×1080 / 390×844 下底部星系与标签完整可见。

逐帧差分把录屏的三类现象分开：飞行段相邻帧差 2–16 连续变化，没有冻结；每次进入 / 返回落点后都有一帧差值 9–16 的突变（f_0134 / f_0235 / f_0324 / f_0404），随后立刻回到 0.05–0.5 的静止值。突变帧的内容是词云、节点标签、工具栏整块出现，不是相机跳变——这说明「返回卡顿」的主因是覆层在落点一次性挂载造成的视觉瞬现，而不是单帧耗时超标。冷启动首进另有材质 / 灯光 program 的编译成本。

### 决策

1. **预热提前到 pointerdown，并在首帧后预编译一个星系。** 节点按钮在 `pointerdown` 时取消悬停计时器并同步 `warmSystem(targetIndex, planetCount)`，不等 90ms 悬停；`click` 起飞时目标星系、材质、贴图已就绪。河系首帧后的下一轮渲染再预编译一个星系：PBR program 跨星系共享，先把 program 编译掉，pointerdown 只剩目标星系的几何与贴图上传；用户点得比预编译更快时仍由 pointerdown 兜底。
2. **落点按恒星占比定距。** `OPERATIONS_SYSTEM` 新增 `starScreenFill = 0.3`、`landingMaxCloseness = 0.62`（移动端 0.8）。`resolveSystemCameraDistance` 先算让恒星半径占 `starScreenFill` 视口高的距离，再与 `fitDistance` 比较；最近只能拉到 `fitDistance × 0.62`，避免轨道行星出画。实测 100% 系统缩放下恒星直径占视口高 30.0%（修复前 18.8% 的运行时统计值；旧录屏在记忆缩放 60% 时约 14%）。
3. **河系构图整体上移。** `OPERATIONS_COMPOSITION` 两层 `centerY` 从 0.5 改 0.42，纵向 fill 收到 `RIVER_VERTICAL_FILL = 0.47`。相机始终追踪 `root.position`，只改 `centerY` 不产生屏幕位移，所以在系统 / 飞行层之外用 `camera.setViewOffset(viewWidth, viewHeight, 0, riverLiftPx, viewWidth, viewHeight)` 把画面整体上移约 0.08×视口高；`riverLiftPx` 随构图重算，进入时随飞行缓动淡出到 0，返回时淡入，保证星系落点仍居中。手动缩放超过 fit 仍允许自然裁切。
4. **落点覆层 200ms 淡入。** 组件新增 `is-settling` 状态：相机到终点、提交新层级后保持 260ms；CSS 用 `og-settle-in` 关键帧把词云、节点、工具栏、雷达、控件等从 0 淡到 1。飞行期间仍是 `is-flight` 直接隐藏；减少动态效果时不产生 settle 状态，直接切层。节点按钮的 opacity 仍由每帧投影内联写入，动画只在落点 200ms 内覆盖。
5. **灯光与 shader 诊断。** 场景常驻一盏 `PointLight`（星系可见时跟随恒星、强度 7；否则强度 0），不再在预热时从 0→1 增加灯光数量，避免所有 PBR 材质重编 program；生产环境关闭 `renderer.debug.checkShaderErrors`，不再同步读取 shader 日志。

### 备选与取舍

- **只延长 / 缩短飞行时长**：录屏里飞行段本身连续，落点瞬现与时长无关；不采用。
- **落点重置系统缩放为 100%**：能放大恒星，但会覆盖用户记忆的缩放偏好；改为在任意缩放下按 `starScreenFill` 与 fit 上限取距。
- **直接把河系 `root.position` 上移**：会让节点世界坐标、雷达投影与词云避让一起偏，且星系落点跟着偏；改用投影窗口偏移，只在河系层生效。
- **把词云常驻、只用 opacity 切换**：能消除挂载成本，但飞行期间仍要维护 70+ 词的投影与悬停，且返回前的 DOM 一直占内存；改为落点后 200ms 淡入，成本只发生在静止后。
- **在 127% 下把手机河系整体缩到完整入画**：会显著缩小星系与标签，且与「手动缩放超过 fit 允许裁切」冲突；只保证纵向底部完整，横向超出按既有规则裁切。

### 后果

- 帧数据（1440×1000、河系 127%、星系 100%、headless Chrome 硬件 GPU）：冷启动首进修复前（d5566cc）max 41.6ms / p95 8.4ms / 1 帧 >33ms；修复后 max 16.7 / 16.7 / 24.8ms、p95 8.4–8.5ms、0 帧 >33ms、0 帧 >80ms、点击窗口无 longtask；另一次未加首帧预编译的构建出现 33.4ms（1 帧），加上后复测 25.0 / 16.8ms、仍 0 帧 >33ms。冷返回修复前后均 max 8.5ms / p95 8.4ms；差别在落点覆层：修复前首个可见采样 opacity 直接为 1，修复后连续 16 个中间值（0 → 0.026 → 0.071 → 0.137 → … → 1，约 200ms）。
- 落点：100% 系统缩放下恒星直径 / 视口高 = 0.3005–0.3009，录屏里的 87% 记忆缩放下 0.2610，均在 26%–32%；恒星中心距画布中心 dx 23.2px、dy 4px（1440×1000）。无动画进入与飞行落点的恒星占比差 0.0005、相机距离差 0.00000；减少动态时点击 700ms 内已是 `level:"system", flight:""`，返回同样直接切。
- 河系 127% 连续 16s 自转扫描（6 节点各经过底点）：1440×900 `maxBottom 834.5 / maxLabelBottom 764.9`；1440×1000 `913.4 / 956.6`；1920×1080 `1001.3 / 1044.5`；390×844 `475.0 / 510.8`，全部小于视口高。落点后指针未移动时 tooltip 为空。
- 新增可复跑验收脚本 `scripts/verify-operations-item72.mjs`（临时库 + mock 登录 + 独立 dist + 自带 Chrome），覆盖上述帧间隔、落点、居中、淡入、tooltip、减少动态与四视口扫描；截图 `docs/screenshots/item72-*`。
- 全量 Vitest 162 文件 / 1771 条通过（5 跳过），typecheck 通过，lint 0 error（175 条既有 warning），`NEXT_DIST_DIR=.next-item72 build` 通过。

### 不做

不改路由、导航、首页入口、列表、发布 / 闲鱼 / 交付业务规则与相机交互语义（拖动 >6px 仍不算点击，滚轮 / 键盘 / 双击不变）；不重置用户记忆的缩放与自转偏好；不做真实多 Agent；不开始阶段 6；不 push。

## ADR-131｜发布改为「推到草稿」模式，ego 浏览器访问串行化

- 状态：已采纳（2026-12-11）
- 关联：ADR-068（自媒体运营）、ADR-070（公众号停在发表前）、ADR-082（抖音图文）、ADR-119（发布记录与按渠道重发）、ADR-123（发布自愈与页面复用）、`scripts/media-bridge.mts`、`src/modules/media/logic/publish-service.ts`、`src/modules/media/logic/ego-queue.ts`

### 背景

主人要求：以后所有内容先推到各平台草稿 / 填好状态，由本人审核后自己点发布，不再自动提交。公众号一直是这样（桥接填好标题 / 正文 / 封面 / 合集，停在「发表」前），但小红书、抖音在发布工单里会直接点最终发布。

2026-12-11 20:25 实测还暴露了并发问题：桥接同时收到登录态检测与发布工单时，起了两个 ego lite 进程操作同一个 `media-publish` Space，发布工单以 `ego lite 没有返回结果（exit 0）` 失败。

### 决策

1. **发布执行模式分 auto / draft。** `publishEpisode` 新增 `PublishExecutionMode = "auto" | "draft" | "manual"`；设置里的 `publish_mode=manual` 默认映射为 `draft`，`auto` 映射为 `auto`。`manual` 仅保留旧的「不启动浏览器、只标 manual」行为给内部调用与兼容。`auto` 能力保留，供以后显式使用。
2. **draft 的桥接行为。** 小红书 / 抖音：上传图片、填标题 / 正文 / 标签 / 封面，滚到最终发布按钮可见处，不点击；页面按现有机制保留；`media_copies.status='manual'`，`error` 写「已填好，停在发布按钮前，请在页面里点发布；发完回来点「登记已发布」填链接」。`data/ops/media-pages.json` 额外记录这次文案 id 与模式。公众号 draft 永远只走页面填写，即使配置了官方 API 凭据也不调 `freepublish`。
3. **draft 不被误记成已发布。** 草稿路径下即使桥接返回 `publishState=published`，也只写 `manual` / 不写 `publishedAt`；`precheckExisting` 只在 auto 模式使用；每日发布上限只约束 auto，草稿不占额度。
4. **所有 ego 调用串行化。** 新增 `createEgoQueue`，`scripts/media-bridge.mts` 的 `egoRun` 统一进队列，一次只跑一个任务；排队上限默认 10 分钟，可用 `MEDIA_BRIDGE_QUEUE_TIMEOUT_MS` 配置，排队与等待时长写日志。登录检测、发布、评论、作品数据、雷达、结构样本、公众号读取、费用读取、闲鱼页面登录都走同一入口。
5. **平台侧超时覆盖排队。** `HttpMediaBridge` 默认请求超时从 5.5 分钟提高到 11 分钟（`MEDIA_BRIDGE_TIMEOUT_MS` 可配），登录预检默认超时提高到 10 分钟，避免排在另一个浏览器任务后面时被平台侧提前判失败。
6. **UI。** 发布页顶部写明「手动发布模式：内容推到草稿后由我自己点发布」；最近发布记录与期文案行新增「推送到草稿」按钮（`POST /api/admin/media/copies/{id}/draft`），已有「重发」保留；发布页在 manual 设置下把「发布」按钮改为「推送到草稿」。
7. **公众号保持人工发表。** 页面填写与「登记已发布」流程不变；draft 强制页面模式，auto 下 API 分支保持原样。

### 备选与取舍

- **只在 bridge 内加锁、不改服务端超时**：登录检测排在发布后面时会被 4 分钟超时提前掐断，等于把并发失败换成超时失败；因此同步提高客户端等待上限。
- **draft 直接点平台「保存草稿」**：抖音支持，但小红书不一定有同名按钮，而且主人明确更喜欢自己在页面里点；统一停在最终发布按钮前。
- **draft 也受每日上限约束**：草稿不提交内容，不应该占发布额度；只在 auto 分支保留上限。
- **新增独立草稿表 / 草稿服务**：会与现有 `media_copies` 状态、重发、登记已发布分叉；复用同一条记录与同一套发布前规则。

### 后果

- 默认设置下一次「推送到草稿」会开一次浏览器，把内容填好并停在发布按钮前；文案状态为 `manual`，有 `error` 提示，没有 `externalUrl` / `publishedAt`。
- 两个工单同时到达时，后到的排队等待，不再出现两个 ego 进程抢同一浏览器。
- 排队过长会返回明确失败（排队超时），不会无限挂住请求；可通过环境变量调整上限。
- 需要主人自己点最终发布，再回页面点「登记已发布」填链接。

### 不做

不做多账号；不绕过验证码 / 风控；不自动扫码；不改首页入口与既有核心链路；不删数据；不提交密钥 / `.env.local`；不碰闲鱼路径；不开始阶段 6。

## ADR-132｜重启后 ops 自恢复：任务计划登录触发 + 幂等健康自检

- 状态：已采纳（2026-12-11）
- 关联：`docs/05_CHANGELOG.md` 同条目；相关文件：`scripts/ops-autostart.ps1`、`scripts/install-autostart.ps1`、`scripts/autostart.ps1`、`scripts/doctor.mts`、`package.json`、`docs/ONBOARDING_AGENT.md`

### 背景

2026-12-11 14:04:38 本机重启；启动项 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\pakp-autostart.cmd`（2026-12-07 18:44 创建）存在，内容为 `powershell -NoProfile -ExecutionPolicy Bypass -File "D:\projects\Personal Asset & Knowledge PlatformV2\scripts\autostart.ps1" -App`。重启后媒体桥（9400）、运营循环、看门狗一个都没起，`status.json` 停在 14:00:58，20:00 的定时发布因此未执行，20:23 才手工恢复。

现场取证：

- 14:04:50 交互登录，14:04:54 Explorer 启动，14:04:58 记录到 `DesktopStartupApps` 登录阶段。
- 同目录的 `ExtraBrainCompanionBot.vbs` 在 14:06:25 正常拉起 `powershell.exe ... small_fat_fish\scripts\watchdog.ps1`，说明该用户的 Startup 文件夹在本轮登录中确实被执行。
- 本项目的 `.cmd` 没有留下任何 cmd / powershell / node 进程；`data/ops` 下没有 14:05–20:23 的任何输出；`dev.log` 也没有 14:05 的重写。
- 旧 `autostart.ps1` 没有任何日志。`infra/lightrag/start.ps1` 自带 `$ErrorActionPreference = "Stop"`，用最小脚本复现确认：子脚本的终止性错误会终止调用它的父脚本，后续桥接 / 运营循环 / 看门狗全部不执行。旧脚本还依赖固定 `Start-Sleep` 判断成功，没有健康检查、重试和幂等兜底。
- `StartupApproved\StartupFolder` 里只有旧的 `PAKP Autostart.lnk`（文件已不存在）等条目，没有本项目 `.cmd` 的审批记录；无法仅凭注册表证明它是被禁用还是执行后失败。

结论：旧机制把三条必须运行的 ops 服务串在 Docker / LightRAG 等可选依赖之后，且全程静默、无重试，任何前置失败都会造成与本次相同的「全灭且无日志」。重启后的唯一失败点因旧机制无日志而无法事后确证；本次按结构性缺陷修复，不依赖对单一原因的猜测。

### 决策

1. **单一 supervisor。** 新增 `scripts/ops-autostart.ps1`，只负责媒体桥、运营循环、看门狗三条服务。先等仓库、`node.exe`、`node_modules\tsx` 就绪（默认 120 秒）；按 9400 端口与 `loop.pid` / `watchdog.pid` 幂等启动；启动后自检桥接 `/health`（读 `.env.local` 的 token，只放请求头，不写日志）、两个进程和 `status.json` 心跳（本轮启动的循环 5 分钟内）；失败每 15 秒重试，最多 3 轮。脚本用命名互斥量保证单实例，日志写 `data/ops/autostart.log`，支持 `-CheckOnly` 与 `-Stop`。
2. **登录触发优先任务计划程序。** `scripts/install-autostart.ps1` 注册每用户任务 `PAKP Ops Autostart`：登录触发、延迟 30 秒、隐藏窗口、失败重试 3 次 / 间隔 1 分钟、执行上限 15 分钟、单实例；动作指向 `ops-autostart.ps1 -Root <repo>`。注册任务需要管理员权限；当前 shell 非管理员时，安装器改为写 Startup 隐藏 `.vbs` 兜底（先写 `[VBS] startup launcher fired` 到同一日志，再拉起同一脚本）。`-UseScheduledTask` 会在需要时请求 UAC；`-FallbackOnly` / `-TaskOnly` / `-Remove` 分别控制单装兜底、单装任务、清理。
3. **可选依赖与 ops 解耦。** `scripts/autostart.ps1`（旧的全量启动入口）把 Docker 与 LightRAG 包进 try/catch 并写日志，失败只降级；ops 段统一委托 `ops-autostart.ps1`。旧 `pakp-autostart.cmd` 保留，继续负责 Docker / LightRAG / 应用，但不再能拖垮 ops。
4. **体检可见。** `scripts/doctor.mts` 新增「服务 → 自启动机制」：任务计划已注册、动作指向 `ops-autostart.ps1`、上次结果正常且本次开机有运行记录为通过；只有 Startup 兜底、任务被禁用或结果异常、或本次开机没有日志为警告；两者都没有为失败。`npm run ops:autostart` / `:check` / `:stop` 进入 `package.json`，手册同步。

### 备选与取舍

- **只给旧 `.cmd` 加日志和 try/catch**：能暴露问题，但仍依赖 Startup 文件夹、没有重试和健康检查，也无法覆盖「.cmd 根本没有被执行」的情况；不采用为唯一方案。
- **注册 Windows 服务**：需要管理员，且媒体桥依赖用户会话里的 ego 浏览器；系统服务会话里起不来；不采用。
- **只靠现有看门狗**：循环没起时看门狗也没起（鸡生蛋），无法自恢复；不采用。
- **任务计划与 Startup 兜底只选一个**：任务计划需要一次提权；只装兜底又达不到「优先任务计划」；安装器两者都装，脚本幂等 + 互斥，重复触发无副作用。
- **直接写任务 XML / `schtasks`**：在当前非管理员令牌下同样被拒绝；PowerShell 模块可读性和可维护性更好，保留模块实现并以 Startup 兜底覆盖无提权机器。

### 后果

- 实测（2026-12-11 20:40，主人暂停要求之前）：杀掉 bridge 17644 / loop 36120 / watchdog 15280，立即用安装好的 Startup `.vbs`（模拟登录触发）拉起，24.8 秒后 9400 `/health`、loop、watchdog 与 `status.json` 全部恢复；`-Stop` 后 `ops-autostart.ps1` 重启 23 秒恢复。
- 暂停与当前状态：主人 2026-12-11 20:47 要求停止全部浏览器自动化、明天再推；本机已停止 bridge / ops-loop / watchdog 并开启 `ops:platform-pause` 全局暂停。按该要求，本机安装的 Startup `.vbs` 兜底已撤下，也没有注册任务计划；代码与安装器保留，等主人同意恢复后按 `docs/ONBOARDING_AGENT.md` §2.4 / §4.9 安装并复测。在恢复前不应安装或触发任何自启动。
- 本机是非提权 shell，任务计划注册返回「拒绝访问」；恢复自动化后由管理员执行一次 `scripts/install-autostart.ps1 -UseScheduledTask` 并同意 UAC 即可启用任务计划。`npm run doctor` 会如实显示「任务计划未注册；Startup 兜底已安装 / 未安装」。
- 每次登录或手动执行都会写 `data/ops/autostart.log` 的 `begin` / `round` / `RESULT=OK|FAIL`；以后同类事故至少能定位到「没被触发」还是「触发后哪一步失败」。
- `doctor` 的「自启动机制」成为固定检查项；退出码规则不变（警告不阻塞）。

### 不做

不改发布 / 抓取 / 闲鱼 / 交付业务规则；不改 `.env.local`；不删除数据文件；不动用户其它启动项；不重启或关机本机；不开始阶段 6；本次按任务要求提交分支并开 PR，仓库日常「不 push」规则仅由本次任务授权覆盖。
## ADR-133｜ego 浏览器按平台分 Space，标签页先查重复用、用完关闭

- 状态：已采纳（2026-12-11）
- 关联：ADR-123（页面登记与复用）、ADR-131（ego 串行队列）、`scripts/media-bridge.mts`、`src/modules/media/logic/ego-tabs.ts`、`data/ops/media-tabs.json`

### 背景

主人实测：每次打开 DeepSeek Platform 看用量，桥接都会新开页面，累计三四十个标签页把浏览器卡死。根因是生成脚本结束统一 `finish({ keep: "all" })` 把页面全留着，`(await task.pages())[0] ?? newPage()` 又不按 URL 查重。另有一条硬性要求：不同平台不要挤在同一个窗口，每个平台一个独立 Space，每平台页面数稳定在 2–3 个。

### 决策

1. **按平台拆 Space。** 发布 / 采集不再共用一个 `media-publish`：小红书用 `media-publish-xiaohongshu`，抖音用 `media-publish-douyin`，公众号 / 视频号 / 模型用量 / 其他只读来源用 `media-publish-wechat_mp`。只有这三个自动空间；主人已有的 `media-publish` 与 `Space` 不碰、不抢。生成脚本先用 `listTaskSpaces()` 按名查找，已存在才 claim / takeover / task；不存在才 `taskSpace(name)` 创建。每个 Space 是独立窗口，不切走主人当前窗口。
2. **标签页先查重复用。** 新增 `egoTabsSource()`，注入每段 ego 生成脚本。打开页面前先 `task.tabs()`：
   - 同 canonical URL（忽略 query / hash / 末尾斜杠）且 `openedBy === "agent"` 的标签直接 adopt 复用；
   - 该平台已打开但 URL 不同（如创作页首页）时，按 host 复用；
   - 新 Space 自带的空白 `p1` 优先导航，不再每次多开空白页。
3. **用完关闭。** 只读采集（登录态、用量、花费、评论、作品数据、雷达、结构样本、公众号读取、闲鱼工具页）在 `finish` / `handOff` 前关闭本次用到的只读页；失败路径同样走 `th.handOff()`。发布 / 草稿页（小红书发布页、抖音图文发布页、公众号 `appmsg_edit`、视频号发表页）永远保留给主人。
4. **每平台上限与清理。** 每个 Space 默认上限 3 个标签页（`MEDIA_BRIDGE_MAX_TABS` 可调）。任务开始前：清理超过 24 小时的只读页、同 URL 重复页、超上限时最旧的非发布页；`openedBy !== "agent"` 的页面一律按用户页面保护，不关、不清。发布页同 URL 只留一个，下次发布会复用留着的页面。
5. **公众号只留编辑页。** 页面填写流程打开的后台首页按只读页处理，`handOff` 时关闭；保留正在填写的 `appmsg_edit` 草稿页。
6. **可观测。** 每个任务输出 `MEDIA_TABS` 开始 / 结束记录，包含 Space、页面数、关闭了哪些、复用了哪个；桥接写入 `data/ops/media-tabs.json` 并按 Space 打日志；`/health` 的 `tabs` 字段暴露各 Space 最近一次数量与复用情况。
7. **运行环境说明。** 自动化全部走 ego lite 自带内核与它自己的 Space 机制，不使用 Edge，也不改 Edge 或用户浏览器配置。空间进入沿用 ADR-085 的 ownership 分支：空闲则 `claimTaskSpace`，代理中则 `taskSpace`，已交给用户则 `takeOverTaskSpace`；未知状态跳过并提示，不强行进入。

### 备选与取舍

- **继续单 Space + 更激进关页**：能减少标签页，但发布页与只读页混在一个窗口，仍会互相抢焦点；不采用。
- **为 DeepSeek / B 站等再建只读 Space**：会超过「三个自动空间 + 主人一个 = 四个窗口」的约束；统一落 `media-publish-wechat_mp`。
- **登录检测按平台拆成多次 ego 运行**：多几次进程启动，但每个平台只在自己 Space 开一张页，避免一个 Space 同时堆五个平台页面；采用。
- **直接关掉所有 `openedBy: unknown` 的旧页面**：旧版本留下的标签页会显示 unknown，无法区分是不是主人自己开的；不采用，只在报告里提示人工清理。

### 后果

- 每个发布 Space 稳定在 1–3 个页面；登录检测 / 费用采集结束后不新增常驻标签页。
- 旧 `media-publish` Space 里的历史标签页不会被自动关闭，需要主人自行清理或后续单独迁移；新任务不再写入该 Space。
- 三个 Space 是否共享同一登录态依赖 ego lite 的 profile 行为，尚未真机验证。

### 不做

不关闭主人空间或 `openedBy` 非 agent 的页面；不清理 cookie / 缓存 / 存储；不真正发布内容；不碰闲鱼业务路径；不写账号 / token / cookie 到代码或日志；不改用户浏览器配置。

## ADR-134｜图文配图重做为可独立读懂的图卡，加内容量门槛与第三者盲评

- 状态：已采纳（2026-12-11）
- 关联：ADR-068（自媒体运营）、ADR-075（公众号配图）、ADR-082（抖音图文）、ADR-123（发布自愈）、`src/modules/media/logic/visual-templates.ts`、`src/modules/media/logic/visuals.ts`、`src/modules/media/logic/visual-review.ts`、`src/components/episode-visual-preview.tsx`

### 背景

原配图是「封面 + 1080×1620 超长流程图 + 数据 / 金句卡」。正文薄时流程图只剩标题和两个空步骤，出现「只有标题、没有内容」的超长图；同一句标题还可能在一张卡里出现两次，字号与行距也没有下限。主人要求：每期 3–6 张，尺寸 1080×1350 或 1080×1440，一张只讲一个点；主标题 ≤14 字，中间 2–4 行正文要点（每行 ≤20 字），底部一句收束；理论类固定「观点 → 论据 → 应用 → 总结」；图片必须能独立读懂。主人随后补充：生成器自检通过不算数，发布前必须换一个不认识作者、也没看过原稿的第三者视角做二次盲评。

### 决策

1. **图卡模型换新。** 新增 `viewpoint / evidence / application / summary` 四种内容卡，加 `cover` 与 `cover-wechat`；内容卡 1080×1440，公众号封面 1080×460。旧 `flow / data / quote` 只保留读取与渲染兼容，新的规划不再生成，1620 超长图废弃。
2. **内容量门槛。** `collectVisualPoints` 从正文提取列表、编号、步骤标题与自然段句子，过滤生成说明、图片行、链接、元信息与重复句；少于 3 条可读要点直接返回 `needs-source`，不启动 Chrome、不生成任何只有标题的图，并把原因交给界面提示补素材。
3. **一张卡一个点。** 观点卡先取正文第一条「一句话观点」（去掉与标题重复的「而是 B」），论据 / 应用卡按角色取句，总结卡优先取「闭环 / 才是 / 记住 / 带走」类收束句；太短的从句先与相邻从句合并，避免出现「每加一个智能体」「边界清楚」这类半句话。所有卡共用去重集合，主标题（含「而是 / 就是」前缀）不允许再次作为正文行出现，四张内容卡标题互不重复。
4. **可读性硬检查。** `visualCardProblems` 检查标题 ≤14 字、正文 2–4 行、每行 ≤20 字、标题不重复、收束非空、文字量下限；`visualHtmlProblems` 要求所有 `font-size` ≥40px、无 Markdown 记号、无 `{{placeholder}}` 残留。渲染后再用同一套检查复核落盘前的卡片；实际图片尺寸必须精确等于声明尺寸，高度不得超过 1440。
5. **第三者盲评。** 新增 `visual-review.ts`，复核输入只有 `VisualCard[]`（标题 / 正文行 / 收束），不接收原正文。规则盲评按主题清晰度、信息完整度、独立可读性、可行动性各 25 分打分，缺角色、缺收束、占位句、重复句、应用卡无动作、论据卡无理由都会硬性失败，通过线 72 分。配置了可用模型时走模型盲评（同样只看图卡文字，要求回答「读完能得到什么、缺什么」），未配置或调用失败退回规则盲评，不阻塞系统。
6. **两道发布闸门。** 生成侧：复核不通过返回 `needs-review`，manifest 照写但保留复核结论，不把状态标成 built。发布侧：`publish-service` 对 `needs-source / needs-review / manual / failed` 直接拦截；对 built / unchanged 再跑 `visualPreviewProblems`（必须有卡片、复核通过、至少 4 张内容卡、每张非横幅 ≥2 行且 ≥28 字、高度 ≤1440、文件存在），预览没通过不允许进入发布流程。`skipped` 与未配置配图仍走原逻辑。
7. **预览可见。** 新增 `GET /api/admin/media/episodes/{id}/visuals` 与图片路由 `GET .../visuals/{file}`（按 manifest 文件名精确匹配，防目录穿越），返回状态、原因、卡片文字与缩略图 URL；期详情下方渲染 `EpisodeVisualPreview`，显示第三方盲评分、通过 / 未通过、读完能得到什么、缺什么，以及每张图的尺寸与文字摘要。文案生成结果与审计日志同时记录 `pointCount / cards / review`。
8. **样例与验证。** 用 AI-Native 理论版文案生成一套 6 张样例（封面、公众号封面、观点、论据、应用、总结），落在 `data/ops/media-assets/episodes/sample-ai-native-theory/`（`data/` 不入库），附 `preview.html`；只生成、不发布。规则盲评 100/100，通过。单测覆盖内容量门槛、空壳图判定、标题重复、行宽 / 字号、盲评失败、`needs-source / needs-review` 不落图、发布拦截、预览闸门、真实 Chrome 尺寸与幂等；`tsc`、目标 Vitest 与 lint 通过。

### 备选与取舍

- **保留 1620 超长流程图，只把正文填进去**：仍是「一张图讲很多点」，手机端缩略图看不清；改为每张只讲一个点。
- **正文不足时用标题占位出图**：正是这次要消灭的空壳图；改为 `needs-source` 并让界面提示补素材。
- **生成器自检通过就发布**：生成器和文案来自同一套逻辑，容易自我确认；增加只看图卡文字的独立盲评，并作为发布硬闸门。
- **盲评直接读原稿**：会带上作者视角，无法回答「陌生人只看图能不能懂」；复核器只接收卡片文字。
- **模型不可用时不生成**：会让整个配图链路被单个外部依赖拖垮；退回确定性规则盲评。

### 后果

- 正文少于 3 条要点的期（包括当前 AI-Native 那期 33 字正文）不再出图，标 `needs-source`，等文案 worker 重写后再生成；样例用独立硬编码文案演示目标效果。
- 新图不再有 1620 超长图；小红书 / 抖音带封面 + 4 张内容卡，公众号带 4 张内容卡 + 460 高封面，`{{flow}} / {{data}}` 占位仍解析为前两张内容卡。
- 发布前多一道 `needs-review` 与预览自检；复核结论和卡片文字可在期详情与审计里回看。
- 旧 manifest 仍可被视频模块读取；`KIND_PRIORITY` 已加入新卡类型并保留旧类型。

### 不做

不发布任何内容；不操作平台页面；不碰闲鱼；不删数据；不把密钥写进代码或日志；不改公众号文案生成逻辑（只消费其产出）；不做视频 / 音频改动；不开始阶段 6。

## ADR-135｜每次发布先做内容管理：选对合集、补必填项、页面读回确认

- 状态：已采纳（2026-12-11）
- 关联：ADR-068（自媒体运营与合集）、ADR-076（公众号合集）、ADR-082（抖音图文）、ADR-131（推到草稿）、`src/modules/media/logic/content-management.ts`、`src/modules/media/logic/publish-service.ts`、`src/modules/media/logic/publish-agent.ts`、`scripts/media-bridge.mts`、迁移 `0053_content_management.sql`

### 背景

主人 2026-12-11 明确要求：所有内容发布都要做「内容管理」——先按这期主题选对账号里的合集（A 合集 / B 合集），再主动补齐页面上该写的字段；素材里没有的信息（例如地点）宁可不填，也不编造。随后又补充：小红书草稿必须真的选上合集与话题，不能停在「正文填完」；结果里要能读回已选合集名 / 话题数。

原行为：公众号会选 / 建同名合集；小红书和抖音只填标题、正文、图片，标签直接拼在正文后面；`media_copies` 没有内容管理记录，UI 也看不到这次选了哪个合集、补了什么。

### 决策

1. **服务端先定合集，再交给桥接。** 新增纯逻辑 `content-management.ts`：按文案标题、一期主题、话题与已登记合集的名称 / 简介做词面匹配；名称完整出现算 1 分，否则按字与二元组重合度计算，阈值 0.32。文案已手动挂合集时直接用；平台没有合集、没有匹配或两个候选同分时返回 null，不拿唯一合集硬顶，也不自动创建平台合集。
2. **匹配不到就停在发布按钮前。** 即使发布策略是 `auto`，合集缺失时也只下发 `autoClick=false` / `mode=draft`，文案记 `manual`，`error` 写明「合集缺失」与登记入口：`POST /api/admin/media/collections`（body 例：`{"platform":"douyin","name":"简历与求职"}`）。UI 不把「填好」误记成「已发」。
3. **小红书第一优先：合集 + 话题都真的在页面里选中。** 正文不再直接拼 `#标签`；填完正文后逐条在编辑器里输入 `#话题`，从平台联想弹层中点同名话题。合集按发布页里的「合集 / 选择合集 / 添加合集」入口找同名选项，必要时点弹层里的确定 / 完成。两项都从页面读回：合集名所在行文本、编辑器里带 `#` 的话题节点数；选不上就停在发布按钮前并在提示里写明缺哪一项。
4. **抖音同样选合集与话题。** 使用同一套通用合集 / 话题选择器；账号里没有合集时按第 2 条停在手动，并提示先去抖音创作中心建合集再登记。抖音仍只做图文，不碰视频。
5. **公众号沿用页面填写并补作者。** 合集继续用右侧「合集」选择 / 创建；新增 `WECHAT_MP_AUTHOR` 配置时只填空的作者框，不覆盖已有值；原创声明不自动勾选（需本人确认）；摘要由平台自动生成。任何一项没完成都会写进内容管理记录。公众号永远不点「发表」。
6. **字段补齐只写素材真实信息。** 已补字段：标题、正文 / 作品描述、图片 / 封面、话题（来自 `copy.tags`）、合集（页面选中后）、作者（仅配置且页面为空时）。留空并记录：地点（素材没有）、原创声明（需本人确认）、作者（未配置 / 页面没有作者框）、封面（未设置成功）等。任务不新增站外引流词。
7. **记录可见。** `PublishResult` 与桥接结果新增 `contentManagement`；`media_copies` 新增 `content_management`（JSON，迁移 `0053`，只增不删）。`CopyView`、最近发布记录接口与「最近发布记录」表格新增「内容管理」列，显示合集是否选中、已补字段、话题数、留空项。
8. **草稿提示带核对句。** 小红书 / 抖音 / 公众号的草稿结果统一带「合集已选：X；已补：标题、正文、话题…；留空：地点…」，主人点发布前一眼能看到还缺什么。

### 平台内容管理区域梳理（按现有桥接与平台发布页稳定文案整理）

| 平台 | 合集选择 | 必填 / 关键项 | 可主动补充 | 不能编造的留空项 |
| --- | --- | --- | --- | --- |
| 小红书 | 发布页「合集」入口 → 弹层选同名合集 | 标题、正文、至少 1 张图、最终发布按钮 | 话题（`copy.tags`，逐条选真实话题）、图片 / 封面 | 地点、原创声明（需本人确认） |
| 抖音图文 | 发布页「合集」入口 → 弹层选同名合集 | 作品标题、作品描述、至少 1 张图 | 话题（3–5 个，来自 tags）、图片 / 封面 | 地点；账号没有合集时先建再登记 |
| 公众号 | 右侧「合集」→ 选择 / 创建同名合集 | 标题、正文、封面 | 作者（配置 `WECHAT_MP_AUTHOR` 且页面为空）、正文配图 | 原创声明（需本人确认）、地点；摘要在页面由平台生成 |
| 视频号 | 仅成片草稿，不在本次图文发布范围 | 暂无 | 暂无 | 不做发布，不猜测 |

> 本次 worktree 没有 `.env.local`、`data/app.db` 与登录态，且主人 2026-12-11 明确暂停所有浏览器自动化；上表按代码与平台公开页面结构整理，未经真机复核。

### 备选与取舍

- **只按「平台唯一合集」默认选**：内容与合集无关时也会被塞进唯一合集，等于乱选；因此要求标题 / 主题有可解释的词面交集。
- **继续把 tags 拼进正文**：小红书 / 抖音只把它当普通文字，不会成为真话题；改为在编辑器内逐条选真实话题，失败时原始 `#tag` 仍留在正文里，至少不丢词。
- **合集缺失时仍自动发布**：违背「每次发布都要做内容管理」；因此 auto 也降级为草稿并停在发布按钮前。
- **新建 `content_management` 表**：一条文案一次结果，挂在 `media_copies` 一列更简单，回读与重发沿用同一条记录。

### 后果

- 每次发布（草稿模式也含）都会先解析合集并记录字段；没有匹配时不会「悄悄跳过」，而是明确停在手动并给出登记入口。
- 小红书 / 抖音的发布脚本更长，依赖页面文案与弹层结构；平台改版时会在内容管理结果里记「合集 / 话题未选中」，不会伪造成功。
- 旧记录 `content_management` 为 NULL，UI 显示「—」；重发时才补齐。

### 不做

不自动创建平台合集（公众号按原有能力创建同名合集除外）；不编造地点、作者、原创声明；不新增站外引流词；不发布视频；不碰闲鱼；不启动 bridge 或真机 dry-run（主人要求暂停）；不开始阶段 6。

## ADR-136｜内容入库 P1：三源只读采集，新闻与 evergreen 分层，词表图谱可增可回溯

- 状态：已采纳（2026-12-13）
- 关联：ADR-023（分类 / 标签词表）、ADR-032（批量导入分类）、ADR-050（只读 agent-tools）、ADR-102（AIHOT 公开接口）、ADR-124 / ADR-125（平台暂停范围）、ADR-133（ego Space）、`src/modules/ingest/`、`scripts/media-bridge.mts`、`scripts/ops-loop.mts`、`src/app/admin/ingest/`、迁移 `0054_ingest_pipeline.sql`

### 背景

主人要求资产工作台自己运转：每天从三个固定 AI 源抓公开内容，去重后由 AI 初判值不值得成为资产，通过的自动转成外库资产草稿，再交给既有生命周期打分。三个源固定为 AI Hot（`aihot.news`）、GitHub Trending（`github.com/trending?since=daily`）、Hugging Face Papers（`huggingface.co/papers`）。不发布任何内容，公众号永远人工发表，不碰闲鱼。

P1 实施中主人补了两条边界：

1. **分类不是只读。** 工作台是图谱，大类与标签都能新增：先看已有词条能否覆盖；覆盖不了可以新建，但新建前先找相近词条，能合并就合并；新建分类后同步更新已有资产的分类；词表变更要可回溯、可查，至少能看见旧值。
2. **新闻不沉淀成资产。** 抓到的内容要分层：某模型发布这类时效新闻只进新闻池存档，等自媒体流程开通后作新闻类合集素材；方法论、工作系统、可复用做法、面向小白的 AI / Agent 使用科普才沉淀成资产。AI 初判增加 `news / evergreen` 维度，只有 evergreen 才转资产草稿。

### 决策

1. **三个固定源，只读公开页面。** AI Hot 复用 ADR-102 的公开 JSON 客户端；GitHub Trending 与 HF Papers 走本机桥接新增的 `POST /ingest/collect`，在独立只读 Space `read-ingest` 里用 ego 浏览器打开公开页。GitHub 只认 trending 行内 h2/h1 的 `/owner/repo` 两段路径，跳过 `/sponsors/...` 赞助位等非仓库链接，标题直接用 `owner/repo` 全名。不登录不需要登录的站点、不点赞、不关注、不评论、不私信、不下载视频。桥接未启动、页面改版或读取失败时如实 `skipped`，不伪造数据。
2. **新增独立表，不扩 `content_items`。** `ingest_items` 存单条公开内容、AI 初判与去向；`ingest_runs` 存每次运行的每源明细与计数。URL 规范化后按 owner 唯一；同来源同标题 7 天内去重；与工作台已有对象标题相同的不再导入。只存公开标题、摘要、作者显示名、公开互动数据与 URL，不存 HTML、Cookie、登录态或账号编号。
3. **AI 初判先分类型再打分。** 五个维度（相关度 30%、信息密度 25%、时效性 15%、可复用性 20%、原创度 10%）由服务端固定权重算总分；模型另给 `contentKind`（`news / evergreen`）与 `kindReason`。`news` 分数只用于新闻池排序，永不转资产；`evergreen` 达到阈值（默认 60）才转草稿；低分 evergreen 只存档。
4. **去向字段显式化。** `destination` 取值 `asset / news / archive`：`asset` 已转资产草稿，`news` 进新闻池，`archive` 低分 / 不适合只存档；初判前为 NULL。新闻池当前只展示和存档，不发布、不打生命周期分。
5. **资产草稿接入既有生命周期。** 每条 evergreen 通过项创建 `type=asset / library=external / ai_status=unscored` 的草稿，再调用既有 `enqueueUnscoredAssets` 进入评分队列；不新建评分规则、不新增人工步骤、不代替生命周期 worker。
6. **词表可增，但先复用 / 合并。** 分类与标签都允许新增。入库只把工作台图谱里的真实大类交给分类模型，排除 `article` / `script` / `course` / `live` / `consult` / `flomo` / `uncategorized` / `github` 这些旧内容形态或系统分类；模型仍返回旧 code 时先在真实大类里找最相近的复用，找不到才落 `uncategorized`，并在审计记录 `categoryRemap`。标签提示词改为先复用「现有标签」，模型建议先按归一化 / 相似度映射到现有词条；已有标签按 normalized 直接复用，不重复建；模型没给可用标签时，从正文实际出现的现有标签里确定性兜底，最多 3 个。新建上限：一次运行最多 1 个分类；每个草稿最多 3 个新标签，整轮安全上限 12 个。新建分类后，把共享 ≥2 个标签、仍为 `uncategorized` 的本流水线外库草稿同步到新分类；只动入库草稿，不碰手写资产。
7. **词表动作可查。** 新建 / 复用 / 合并 / 回溯改类分别写 `ingest.vocabulary` 与 `ingest.category.sync` 审计；`ingest.category.sync` 保存 `previousCategoryCode` 与撤销目标。`/admin/ingest` 展示最近词表变更；撤销走现有词表管理页的改名 / 合并 / 停用，或按审计旧值改回。没有破坏性删除。
8. **调度复用运营循环。** `ops-loop` 每 10 分钟一轮，本地时间过 `INGEST_COLLECT_TIME`（默认 07:00）且当天没跑过才跑一次；开关存 `settings.ingest:daily_enabled`，默认开，关闭只停自动调度，手工 CLI 仍可跑。手工入口 `npm run ingest:run -- --dry-run` 只抓取与统计，不写库、不调模型。不新增常驻进程。
9. **暂停范围照旧生效。** AI Hot 受 `news` 范围约束，GitHub / HF 受 `radar` 范围约束；`/ingest/collect` 在桥接暂停映射里归入 `radar`。范围暂停时跳过并写明原因，不绕过。
10. **可观测页与接口。** `/admin/ingest` 展示总数 / 今日 / 草稿 / 新闻池 / 上次运行，最近条目（类型、分数、理由、去向、标签）、新闻池、词表变更与三个固定源边界；`GET/POST /api/admin/ingest` 提供只读概览与每日开关，`destination` 可筛选新闻池。

### 表结构（迁移 0054）

- `ingest_items`：`source / url / url_key / title / title_hash / summary / body_text / author / published_at / signals_json / raw_json / fetched_at / status / destination / ai_status / ai_kind / ai_kind_reason / ai_score / ai_reason / ai_key_points / ai_model / assessed_at / category_code / tags / draft_object_id / converted_at / fail_reason`；唯一键 `(owner_sub, url_key)`，状态、AI 状态、去向、类型与长度均有 CHECK。
- `ingest_runs`：`trigger / status / sources_json / fetched / inserted / duplicates / passed / rejected / news / drafted / failed / reason / started_at / finished_at / duration_ms`。

### 后果

- 资产工作台每天自己进内容；新闻不会污染资产库，evergreen 才会进入评分生命周期。
- 新闻池保留标题、摘要、公开互动数据、来源与 URL；等自媒体流程开通后可按新闻类合集素材使用，当前不发布、不操作发布页。
- 分类只从真实大类里选；旧形态 code 即使被模型返回也不会写进草稿。相似词条复用与「每篇 3 个 / 每轮 12 个」双层上限抑制标签爆炸；仍可能漏掉语义相近但字面不相似的词，需在词表管理页人工合并。
- 分类同步只覆盖仍为 `uncategorized` 的入库草稿，不会批量改动已分类资产或手写资产；改动均有审计旧值。
- AI 类型判断可能有误：`kindReason` 与 `aiReason` 都落库并在页面展示，人工可复核；P1 不自动改判，也不因新闻自动发布。
- 模型未配置或不可用时，条目保留在待初判 / 失败状态并记录原因，运行记为部分成功，不丢内容。

### 补充：历史草稿修复（2026-12-13）

新规则上线前已经落库的草稿会出现三类遗留：标题是 `Sponsor` 的 GitHub 赞助位、分类仍是 `article` 等旧形态、标签为空。新增受审计的 `npm run ingest:run -- --repair-drafts --owner SUB`，只扫描该 owner 下 `status=draft / destination=asset / draft_object_id` 非空的入库记录：

1. 只修需要修的草稿：标题为 `Sponsor` 或标题还不是 `owner/repo` 的赞助位、对象或条目分类命中旧形态、对象或条目标签为空。其余草稿只计「未变」，不写库。
2. 赞助位标题通过同一 GitHub Trending 公开源解析真实 `owner/repo`，摘要匹配优先；仍无法唯一确定时整体失败并保留原值，不猜仓库。可用 `--repo owner/repo` 显式兜底。
3. 分类与标签复用与新建草稿完全相同的 `classifyIngestItemForDraft`：真实大类、复用优先、每篇 3 个新标签上限。模型仍返回旧形态或空标签时按既有规则回退；回退后仍无合法分类 / 标签则该条失败，不写半套字段。
4. 若解析出的仓库 URL 已被另一条独立入库记录占用，不抢占唯一键、不改那条记录：旧草稿保留原赞助 URL，只更新标题 / 分类 / 标签，并在审计 `duplicateOf` 记下已有条目 id 与标题。标题已变成 `owner/repo` 后不再重复解析，保证幂等。
5. 每条修复写 `ingest.repair` 审计，包含 before / after、变更字段、分类回溯与 `undo` 撤销值；整轮写一条 `trigger=manual` 的 `ingest_runs` 与 `ingest.run` 审计，状态为 `ok / partial / skipped / failed` 并带检查 / 修复 / 未变 / 失败计数。不删除任何行，不碰非草稿资产、标签词表或生命周期任务。

首次执行真实库：检查 7 条，修复 HF 论文 1 条（`article` → 知识库，补 3 个复用标签）；Sponsor 因目标仓库已有独立条目，第二轮保留原赞助 URL 并修复为 `mksglu/context-mode` / 工具，审计记 `duplicateOf`。前后快照对比只有这两条草稿对象与对应入库条目变化，另有新增审计与运行记录。

### 不做

不发布任何内容；公众号永远人工发表；不操作自媒体发布页、不碰闲鱼；不改首页入口与既有评分 / 发布链路；不删数据；不把密钥、Cookie 或账号信息写进代码、日志、文档；不存个人身份信息；不新增常驻进程；不做 P2 的动态关键词与五个搜索渠道；不开始阶段 6。

## ADR-137｜新电脑一键自举：`bootstrap.ps1` + 幂等检查 / 干跑

- 状态：已采纳（2026-12-14）
- 关联：ADR-003（Logto 自托管）、ADR-010（LightRAG 本机服务）、ADR-048（阶段 5 之后的增强轨道）、ADR-132（ops 自恢复）、`package.json`、`scripts/bootstrap.ps1`、`scripts/bootstrap-db-check.mjs`、`infra/lightrag/start.ps1`、`docs/ONBOARDING_AGENT.md`

### 背景

主人计划换一台 Windows 电脑：把仓库推到远程，在新机器 `git clone` 后，由 Agent 或脚本一次性准备好依赖、配置、Docker、LightRAG、数据库迁移与服务，并完整跑起来。旧机器之后可能不再使用，因此操作脚本不能依赖固定盘符或个人目录。

现有 `scripts/autostart.ps1` 只负责“拉起已在的依赖”，不装依赖、不生成配置、不等待 Docker healthy、不检查 Node / Docker / 端口，也没有只读或干跑模式。

### 决策

1. **新增 `scripts/bootstrap.ps1` 作为唯一入口**，覆盖：前置检查（Node >=20.9、npm、git、PowerShell 执行策略、Docker Desktop、Python、端口占用）→ npm 依赖 → `.env.local` → `infra/*/.env` → Docker（Logto / RAGFlow）→ LightRAG venv / embedding 模型 → 数据库自检 → dev server / 媒体桥 / 运营循环 / 看门狗 → 自检汇总。
2. **幂等优先。** 已在监听的服务不重复启动；已有 `.env.local` / `infra/*/.env` 不覆盖；`node_modules` 不存在才 `npm ci`，存在但缺包用 `npm install`；`docker compose up -d` 可重复执行；LightRAG 端口在就跳过。另提供 `-Check`（只读）与 `-DryRun`（只打印计划），两者都不写文件、不起进程。
3. **失败不拖垮系统。** Node / npm / git 缺失是硬失败；Docker、LightRAG、RAGFlow、Logto 缺失或超时只降级并继续启动应用，符合既有降级契约。任何情况下都不杀已有进程、不删 `node_modules` / `data/`、不执行 `docker compose down` 或 `-v`。
4. **密钥只由主人提供。** bootstrap 只从 `.env.example` 复制占位符，不写真实 API Key、token、账号密码或 Cookie；缺哪些必需键在汇总里点名，说明指向 `docs/ONBOARDING_AGENT.md` §2.2。
5. **闲鱼永久停用。** bootstrap 不启动 9000、不起闲鱼容器、不调用闲鱼接口；恢复只能按 ADR-125 与事故记录的流程由主人明确同意。
6. **数据库迁移仍由应用负责。** 新增 `scripts/bootstrap-db-check.mjs` 只读检查迁移条数、journal、关键表与 `quick_check`，不迁移、不写库；应用第一次访问时自动迁移并备份 `data/app.db.bak-*`。
7. **LightRAG 启动脚本收敛。** `infra/lightrag/start.ps1` 增加端口幂等、`PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8` 与 `data/ops/` 日志；新增 `infra/lightrag/requirements.txt` 记录 `lightrag-hku[api]==1.5.7` 等依赖。缺 venv / 模型时提示或让 bootstrap 重建，不因单个可选依赖中止整条链路。
8. **文档即 playbook。** `docs/ONBOARDING_AGENT.md` 新增 §0 一键初始化、§8 换机器不在仓库里的东西、§9 本机绝对路径与历史文档；§2 保留手动路径作为对照。README 的本地运行段同步给出 bootstrap 入口。

### 后果

- 新机器的主路径变成 `git clone` → `npm run bootstrap`；人工只需填密钥、登录平台、按需搬数据与 Docker 卷。
- `bootstrap:check` / `bootstrap:dry-run` 可用于验收与排障，不会与正在运行的服务打架。
- 历史文档里的旧机器路径不改写，只在 §9 声明为历史值；可执行脚本统一从自身位置推导仓库根目录。

### 不做

不改产品功能；不改媒体发布逻辑；不启动闲鱼；不提交 `.env.local`、`infra/*/.env`、`data/`、`node_modules`、模型或数据库文件；不引入新的常驻进程；不开始阶段 6。

## ADR-138｜bootstrap 默认生产模式：先 `next build` 再 `next start`

- 状态：已采纳（2026-12-14）
- 关联：ADR-137（新电脑一键自举）、`scripts/bootstrap.ps1`、`package.json`、`docs/ONBOARDING_AGENT.md`、`README.md`

### 背景

2026-12-14 生产事故：Next dev 模式长跑 1~2 小时后，渲染子进程反复崩溃，`/workspace` 返回 500，日志出现 `Jest worker encountered 2 child process exceptions` 与 EPIPE；重启只能短暂缓解。临时改为 `next build` + `next start` 后，页面响应从 700~1800ms 降到 5~80ms，并保持稳定。

ADR-137 的 bootstrap 仍以 next dev 启动应用，新电脑按手册跑起来会重新落入同一个长跑风险。

### 决策

1. **bootstrap 默认生产模式。** 应用步骤先建后启：需要时执行 `next build`，成功后再 `next start`；默认端口仍取 `APP_URL`（通常 3000）。
2. **构建可跳过，但不猜。** `.next/BUILD_ID` 存在且 `src/`、`public/`、`drizzle/`、根配置与 `.env.local` 都没有比构建更新时，跳过构建；`-SkipBuild` 可强制复用现有产物。没有 `.next/BUILD_ID` 时 `-SkipBuild` 直接失败，不启动没有产物的服务。
3. **幂等优先。** 应用端口已在监听且 `/api/health` 正常时，不构建、不启动第二个进程；第二次执行只做检查与汇总。
4. **构建失败不动运行中的服务。** 构建失败只记录 FAIL、跳过本次启动；不杀进程、不执行 `next start`、不影响已经在跑的应用。
5. **保留开发开关。** `-Dev`（或 `npm run bootstrap:dev`）跳过构建，直接 `next dev`，仅用于改代码；日常运行与开机自启仍走生产模式。
6. **验收可换端口。** `-AppPort` 可覆盖监听端口（不写 `.env.local`），用于在不抢占 3000 的前提下验证真实 build + start。
7. **文档同步。** README 与 ONBOARDING 明确“生产模式是默认，dev 只用于改代码”，§4.1 补记本次事故作为长跑证据。

### 后果

- 新电脑 `npm run bootstrap` 首次会多一次构建时间，之后源码未变时直接复用；生产服务不再受 dev 渲染 worker 长跑崩溃影响。
- 改代码需要显式 `npm run bootstrap:dev` 或 `npm run dev`；改完要回到生产模式需重新跑 `npm run bootstrap`（源码变化会自动触发构建）。
- 构建日志写 `data/ops/next-build.log`，生产服务日志写 `data/ops/prod.out.log` / `prod.err.log`，便于排障。

### 不做

不改产品功能；不改媒体发布逻辑；不启动闲鱼；不执行 `docker compose down` 或 `-v`；不在构建失败时停掉已有服务；不提交 `.next`、`.env.local`、数据库或密钥。
