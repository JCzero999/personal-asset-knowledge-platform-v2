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
>
> 还没做完的事只在 [docs/22_TODO.md](docs/22_TODO.md)；本节只记已经完成的进度。

### 已完成

- [x] 2026-12-14（后续工作，bootstrap 默认生产模式）：bootstrap 应用步骤改为先 `next build`（源码未变且 `.next/BUILD_ID` 存在时跳过）再 `next start`，构建失败只报错、不启动新进程、不停已有服务；新增 `-Dev` / `npm run bootstrap:dev`（改代码用）与 `-SkipBuild`、`-AppPort`；README、ONBOARDING、CHANGELOG 同步，§4.1 记录 2026-12-14 dev 长跑崩溃事故。见 ADR-138。
- [x] 2026-12-14（后续工作，新电脑自举）：新增 `scripts/bootstrap.ps1` 一键初始化（前置检查 / 依赖 / 配置模板 / Docker / LightRAG / 数据库自检 / 服务 / 汇总），支持 `-Check`、`-DryRun` 与各 `-Skip*`，重复执行安全；新增 `scripts/bootstrap-db-check.mjs` 与 `bootstrap*` npm 脚本；重写 `infra/lightrag/start.ps1`（UTF-8、端口幂等、`data/ops/` 日志）并补 `requirements.txt`；补全 `docs/ONBOARDING_AGENT.md` 的 §0 / §8 / §9 与 README。不改产品功能、不启动闲鱼。见 ADR-137。
- [x] 写明完整后续蓝图：`docs/20_FOLLOWUP_BLUEPRINT.md`。语音里说定的目标、原则、渠道、流水线、闲鱼、收入看板、销售反馈、自循环和首页，都在这一份里。
- [x] 根目录 `HANDOFF_PROMPT.md` 可原样复制给 Claude、T3 Code、OpenMouseBot。
- [x] 需求主题的最小记录框架：只存题目和来源说明，不存评论者；待审核可以点通过或拒绝；每天 04:10 之后从抖音开放平台热点词和 X 官方近期搜索收一次。没配密钥就跳过，手工补录和审核仍可用。入口在「系统 → 需求主题」，不改首页左侧四项和右侧三张卡。见 ADR-054。
- [x] 结果驱动的处理流水线：已通过的需求题目可生成新知识包，结合当前账号最多 6 项内库资产，正文与元数据都带「生成内容」标记。生成物写独立表 `generated_packs`，不进 `objects`、不打分、不进内库。入口在「系统 → 生成知识包」，首页不动。见 ADR-055。
- [x] 闲鱼上架：只走闲管家开放平台官方接口（`open.goofish.pro` 的 `product/create` 与 `product/publish`，MD5 签名）。配置不全只记 `skipped`，失败记 `failed`。每条上架生成随机交付 token 与公开下载链接。官方没有无物流发货接口，自动发货由管家侧把交付链接填进自动发货消息完成。见 ADR-056。
- [x] 收入看板：只记闲鱼每日收入，不记 AI 成本或其他开支。今日 / 近 7 天 / 近 30 天 / 累计，订单号防重，可归因到上架记录。入口「系统 → 收入看板」。见 ADR-057。
- [x] 销售反馈维度：只作用于生成知识包，按近 30 天归因成交给 0–5 分；不写 `objects.value_*`、不改现有六维 / 五维评分、不自动降级或归档。见 ADR-058。
- [x] 2026-12-05 真实库执行一次：用本机 DeepSeek 配置生成知识包 `01M911F3M744Y8TB4RSV3CK3QR`，引用 5 项内库资产；全文在 `data/agent-output/01M911F3M744Y8TB4RSV3CK3QR.md`。同一份知识包的上架尝试记为 `skipped`，缺闲管家凭据、店铺名、类目、图片与地区编码，未发请求、未伪造成功。
- [x] 2026-12-05 闲管家真实账号操作：注册完成，闲鱼店铺已绑定（店铺「章鱼博士」，闲鱼号「埃怖柏科瑞」）。创建自研应用时，闲管家要求先订购开放平台套餐（7 天免费试用，或 ERP专业版 ¥118/年起）；用户选择先不订购，因此没有 `app_id` / `app_secret`，上架仍只记 `skipped`，未付款、未同意自动续费。见 ADR-059。
- [x] 2026-12-06 换开源路线跑通真实上架（ADR-060）：本机 Docker 部署 `zhinianboke/xianyu-auto-reply`，用户扫码登录账号 `2984312167`；知识包已真实发布，售价 1 元、无需邮寄，当前商品 ID `1103744031267`，自动发货文字卡券已绑定。买家页改用重新写的第二版内容（`data/agent-output/01M911F3M744Y8TB4RSV3CK3QR-v2.md`，去掉生成依据与元数据）。旧的两件（`1103739387236` ¥8、`1104693898130` ¥1）已确认删除，页面上显示「宝贝被删掉了」。发布与删除都由本机工具执行，不需要人进后台（ADR-062）。未花钱、未订购套餐。
- [x] 2026-12-06 交付改聊天内全文 + 上架 3 件新商品：网盘空间满、域名不买，交付不再依赖外链；新上架 `1105831869243`（小红书起号）、`1103752319659`（首单交付）、`1103752251919`（笔记整理），各 ¥1.99。生成成本 ¥0.02 记在 `ops/ledger.json`。
- [x] 2026-12-06 按搜索词重发（ADR-064）：旧品 `1103744031267` 已删，新品 `1104700050941` 标题含「虚拟资料 / 副业」，封面重画为 ¥1，卡券已改绑。账号开启每日自动擦亮并实跑成功。本机 `ops/agent.py` 每 10 分钟同步订单进收入表、每天存搜索排名快照、算收支平衡（成本记 `ops/ledger.json`）。
- [x] 2026-12-06 买家咨询自动回复：查库发现关键词规则和默认回复都是空的，等于有人来问没人应。已配 5 条关键词（在吗 / 在不在 / 发货 / 怎么用 / 退款）和 1 条账号级默认回复（只回一次）；都不承诺收益、不夸内容。同时加了交付地址守卫 `D:/projects/_tools/watch_delivery.py`：隧道地址一变，自动把卡券文本改成新链接。
- [x] 2026-12-06 发货消息改成分区结构（ADR-063）：看了对标商品 `1083218678600`（腾讯云 FDE 模拟题库 ¥5.40，132 想要 / 3931 浏览 / 已卖 357 件）。只学它货短信的结构——商品名称 / 领取方式（免登录网页）/ 你会看到 / 温馨提示 / 备注 / 好评福利，已写进交付卡券；福利是自家的三角度文案。没有照搬它的题库，也没有转发它的赠品资源（Netflix 纪录片、PC 游戏、写真壁纸合集）。卡券文本不支持变量替换，「订单号」一项未做。已知风险：交付地址是临时隧道，重启会换。
- [x] 2026-12-06 变现方法定稿（ADR-061）：采纳「对标 + 多角度 + 10 天复盘」，剔除「复刻爆款规避版权」和「小号轰炸」，写成 `docs/21_MONETIZATION_PLAYBOOK.md`，作为上架文案与复盘节奏的统一指引。
- [x] 2026-12-06 自媒体运营独立成模块（ADR-068 / ADR-069）：`/admin/media` 管期、各平台文案、数据、线索与发布开关；工作台加只读「今日运营」卡。发布执行在本机桥接 `scripts/media-bridge.mts`（小红书 ego lite、公众号官方 API），平台不存密码与 Cookie；抖音、视频号登记为 `planned`。需求新增规则自动通过，留痕可撤回。运营循环并入 `scripts/ops-loop.mts`。
- [x] 2026-12-06 第一篇小红书真实发布，链接 `https://www.xiaohongshu.com/explore/6b153693000000001b028a05`；同日落地轮播图与合集：迁移 `0026`、多图发布工单、`/admin/media` 图片/合集编辑。
- [x] 2026-12-06 本机循环自启与心跳：`autostart.ps1` 拉起自媒体桥接与运营循环，开机快捷方式带 `-App`；`status.json` 增加桥接状态、轮次与启动时间，工作台和 `/admin/media` 显示在线 / 离线。
- [x] 2026-12-06 P0-1 公众号页面填写（ADR-070）：没有 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时，桥接在已登录的 `mp.weixin.qq.com` 新建文章，填好标题、正文和封面，停在「发表」前并返回 `manual`；真实发表与 URL 回填仍由使用者完成。已用真实一期跑通：标题「应届生转行简历初筛通过法」、正文 877 字、封面为 `resume-cover-v2.png`，平台文案状态为 `manual`，没有写假链接。见 `docs/22_TODO.md` 的 U1。
- [x] 2026-12-06 P0-2 统一分发（ADR-071）：起一期时可勾选目标平台，提交后一次生成这些平台的文案；有 `publishAt` 时文案进 `queued`、期转 `scheduled`，手动点「发布」或运营循环 auto 调度都能走。改期 / 重新生成沿用已有平台，不会偷偷把未选的平台建出来。见 `docs/22_TODO.md` P0-2。
- [x] 2026-12-06 P0-3 作品数据采集 v1：`/admin/media` 可手动登记已发布作品的阅读 / 点赞 / 评论 / 分享 / 涨粉，查看近 7 天记录与合计；当天没登记时页面顶部与工作台「今日运营」卡提示待登记条数。只读库内数据，不抓平台页面。见 `docs/22_TODO.md` P0-3。
- [x] 2026-12-06 公众号文案真人文风与视觉排版（ADR-072）：公众号正文先由已配置模型按「去 AI 味」规则改写，保留全部步骤、自查项和数字，失败退回原稿；正文统一渲染内联样式（色条标题、步骤徽标、引用框、勾选项、分隔线）。重新生成并复填「应届生转行简历初筛通过法」同一篇编辑页，状态仍为 `manual`，未点发表。见 `docs/22_TODO.md` U1。
- [x] 2026-12-07 公众号一期再改（ADR-073）：正文去掉 `□` / `■` / `▪` 与引用底色框，压到最多 2 个色条小标题，多出来的标题并进自然段；剪贴板的纯文本回退不再放 Markdown，避免编辑器弹出「检测到 Markdown 语法 / 替换格式」后清空正文。重新生成并复填 p6（820 字、2 个小标题、0 个方框），点进正文敲字后内容与发表按钮都在，仍停在发表前。见 `docs/22_TODO.md` U1。
- [x] 2026-12-07 P0-4 评论收件箱 v1（ADR-074）：`/admin/media` 支持多行粘贴批量导入评论，一行一条，去账号 / 邮箱 / @ / 链接，重复跳过，可导入后直接转成待审核需求主题。新增可选的本机桥接只读读取：只读自己已发布的小红书作品、每次最多 5 条作品 / 50 条评论、作品间至少 2.5 秒、失败退避 30 分钟；开关默认关闭，桥接或登录不可用记 `skipped`，不报 500。2026-12-07 真实验证通过：从自己的主页点开笔记（直接打开缺 `xsec_token` 会 404），1 条作品读到 1 条评论并写入 1 条线索，未存身份。见 `docs/22_TODO.md` P0-4。
- [x] 2026-12-07 公众号第三轮：流程图与配图（ADR-075）：每篇公众号默认 1 张 6 步流程图 + 至少 1 张重点图，生成侧自动补 `{{flow}}` / `{{data}}` 占位；新增 `data/ops/media-assets/build-wechat-visuals.mjs`，用本机 Chrome 把 HTML 截成与封面同风格的 PNG。桥接按文本段 / 图片段拆分正文，图片走编辑器「图片 → 本地上传」，插图后校验正文图片数量、Markdown 残留、封面与发表按钮。复用 p6 重填：840 个可见字符、3 张真实 mmbiz 图片、2 个小标题、无 Markdown 残留，仍停在发表前。见 `docs/22_TODO.md` U1。
- [x] 2026-12-07 公众号合集接入（ADR-076）：合集沿用已有 `media_collections`，文案挂 `collection_id`；公众号新文案默认继承本期其它平台的同名合集，只有一个公众号合集时直接用它。发布工单带 `collectionId` / `collectionName` / `collectionDescription`，桥接在编辑器右侧「合集」里选中同名合集，没有就新开标签页创建后再选中，并把结果写回文案；「登记已发布」审计记录合集名。真实库已建公众号合集「简历与求职」并挂到本期公众号文案；p6 显示「合集 简历与求职」，标题、884 个可见字符、3 张图、封面和发表按钮都在，未点发表。见 `docs/22_TODO.md` U1。
- [x] 2026-12-07 公众号首篇真实发表并登记：微信后台「发表记录」显示 08:52 已发表，稳定链接 `https://mp.weixin.qq.com/s/Y99g2igoVKQQyg0cwM-YxQ`。打开链接校验：标题「应届生转行简历初筛通过法」、884 个可见字符、3 张正文图（1080×1620 / 两张 1080×1080）、底部「收录于 简历与求职」。平台文案 `01M95BNJCMKZAQD05MNZD2MF05` 已登记为 `published`，`externalUrl` 为该链接，审计记录 `collectionName` 为「简历与求职」；期状态转 `published`。截图 `data/ops/media-assets/published-article-stable-2026-12-07.png`、`publish-records-published-2026-12-07.png`。
- [x] 2026-12-07 运营循环身份与幂等（`docs/24_SELF_LOOP_AUDIT.md` 第 1 项）：`OPS_OWNER_SUB` 启动校验 `users`，`runMediaTick` 显式使用主人 actor，不再回落到 `system:media-loop`；`status.json` 增加 `ownerSub` / `publishMode` / `autoReviewEnabled` / `commentsEnabled` / `lastTickAt`；tick 进程内重入锁、自动发布跳过 30 分钟内 `publishing` 并超时重试；`publishedToday` / `ranToday` 与今日汇总统一按本机本地日期。证据 `docs/reviews/2026-12-07-self-loop-1.md`。
- [x] 2026-12-07 每期自动封面与配图（`docs/24_SELF_LOOP_AUDIT.md` 第 3 项，ADR-077）：仓库内新增 `visual-templates.ts` / `visuals.ts` / `scripts/build-episode-visuals.mts`，用本机 Chrome 把 HTML 截成小红书 3:4 封面、公众号 2.35:1 封面、流程图和数据卡或金句卡，落在 `data/ops/media-assets/episodes/<episodeId>/`；`prepareCopies` 与 `publishEpisode` 自动写回 `images` / `coverPath` 并替换正文占位。内容 hash 未变时跳过，Chrome 缺失降级 `manual`，自动发布缺封面不调桥接。证据 `docs/reviews/2026-12-07-self-loop-3.md`。
- [x] 2026-12-07 保活与掉线提醒（`docs/24_SELF_LOOP_AUDIT.md` 第 4 项 / `docs/22_TODO.md` P0-5，ADR-078）：运营循环每轮检查心跳新鲜度、桥接 `/health`、平台登录态与应用 3000 端口，结果写 `status.json` 的 `checks`；连续 2 次失败才发一次告警，恢复发一次并清零，状态与历史落 `data/ops/`。新增 `OpsNotifier` 适配器（默认文件、webhook 由 `OPS_ALERT_WEBHOOK_URL` 开启）和独立看门狗 `scripts/ops-watchdog.mts`，`autostart.ps1` 会拉起；页面显示当前故障、最近告警与本地时间。证据 `docs/reviews/2026-12-07-self-loop-4.md`。
- [x] 2026-12-07 订单按商品映射回填 listingId（`docs/24_SELF_LOOP_AUDIT.md` 第 5 项 5a；5b 见下一条）：新增纯函数映射规则（平台商品 ID → 标题精确 → 短标题 ≥ 6 字符的包含），同步订单读取本机工具的 `item_id` / `item_title` 自动归因；命中多条或低置信进待确认，不猜。一次性命令 `npm run delivery:map-orders` 默认 dry-run，`-- --apply` 才写库；`/admin/delivery` 显示已归因 / 待确认 / 未匹配，收入口径不变。证据 `docs/reviews/2026-12-07-self-loop-5a.md`。
- [x] 2026-12-07 线索按规则自动转待审核需求（`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 5b 项，ADR-080）：`media_settings.lead_auto_demand` 默认关闭，`/admin/media` 的「运营规则」可开关；粘贴导入、评论采集、单条新增写入线索时同步判断，有效字符 ≥ 8 且非纯表情 / 链接的新线索生成 1 条 `pending` 需求；来源 `channel=lead`、`source_topic_id=lead:<leadId>`，线索回填 `demand_topic_id`；7 天内同指纹（NFKC、小写、去空白与标点）去重、每天最多 3 条，重复与超限写 `media_lead_demand_runs.skipped`；只做 pending，不送自动审核、不自动 approved、不新增长轮询。证据 `docs/reviews/2026-12-07-self-loop-5b.md`。
- [x] 2026-12-07 内容自动排期（ADR-081）：`media_settings` 新增 `auto_schedule_enabled`（默认开启）与 `auto_schedule_time`（默认 `20:00`，本机时区），`/admin/media` 可关可改。运营循环每轮先把 `publishAt` 为空且状态 `draft` / `ready` 的期排到下一个可用本地发布日；当天时间已过排次日；每天最多 1 期，已有 `publishAt` 不覆盖。排期后文案 `draft → queued`、期 `ready → scheduled`，到期仍走既有发布：小红书 auto 交给桥接，公众号停在发表前。装配生成的一期也会补排期。迁移 `0030_auto_schedule.sql`；证据 `docs/reviews/2026-12-07-auto-schedule.md`。
- [x] 2026-12-07 已通过需求自动装配知识包与一期（`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 2 项，ADR-079）：`media_settings.demand_daily_assembly` 默认关闭，`/admin/media` 可开关并查看最近记录；运营循环每天最多 1 次，只取 `approved`，7 天同指纹去重；复用 `generateKnowledgePack → createEpisode → prepareCopies`，产物 `generated_by=auto-assembly` 并保留 `demand_topic_id`；失败写 `demand_assembly_runs` 的 `failed` 与原因、当天不重试；不设 `publishAt`，不自动发布、不打分、不进内库。证据 `docs/reviews/2026-12-07-self-loop-2.md`。
- [x] 2026-12-07 本机弹窗与公众号待发表提醒（`docs/24_SELF_LOOP_AUDIT.md` 第 4 节第 4 项收尾）：主人选定本机弹窗；新增 `LocalToastNotifier`（Windows WinRT toast，失败回退托盘气泡，默认启用，`OPS_TOAST_DISABLED=1` 关闭），接入现有 `OpsNotifier` 链。公众号文案停在发表前（`wechat_mp`、`draft/queued/manual`、无 `externalUrl` / `publishedAt`）时，每份文案每个本机本地日最多一条汇总提醒，去重写 `data/ops/pending-publish.json`；`status.json` 与 `/admin/media` 显示待发表清单，登记已发布后停止。证据 `docs/reviews/2026-12-07-self-loop-4b.md`。
- [x] 2026-12-07 多平台发布扩展：抖音图文接入（ADR-082）：`douyin` 从 `planned` 改为可发布的图文平台（不做视频），限制按保守值——标题 20 字、正文 1000 字、话题最多 5 个、图片最多 12 张且至少 1 张、封面 3:4。`prepareCopies` 复用去 AI 味规则生成短标题、口语正文和 3–5 个话题；配图复用每期 1080×1440 封面与正文图。发布走本机桥接 `media-bridge.mts` 的抖音图文分支（同一个 `media-publish` Space，需主人扫码登录一次）；登录态失效 / 页面改版 / ego 无结果返回 `manual` 并写原因，不点发布、不写假 URL。自动排期到点与小红书同规则，缺封面或正文图停在 `manual`；公众号待发表提醒不受影响。真实发布未验证。证据 `docs/reviews/2026-12-07-douyin.md`。
- [x] 2026-12-08 抖音图文真实发布验证（ADR-082 补）：修掉生成脚本的顶层 `return`（ES module 非法）、`keep: true` 与运行时缺失的 `absolute()` 后，用 `publishEpisode(..., { mode: "auto" })` 发出 episode `01M95BNJCGDTFNE03SRH5XDD9G` 的抖音图文，创作者中心内容管理列表可见「审核中」；成功判定补上「跳到 `/content/manage` 且列表出现标题」，`external_url` 平台列表未暴露记 `null`。新增六类脚本 `node --check` 回归。证据 `docs/reviews/2026-12-08-douyin-u4.md`。
- [x] 2026-12-07 选题雷达 v1（ADR-083）：新增 `radar` 模块与迁移 `0031_radar.sql`（`radar_settings` / `radar_candidates` / `radar_collect_runs`，扩展 `demand_topics.channel`）。桥接新增 `POST /radar/collect`，只读公开列表 / 热点页；小红书、抖音、B站尝试采集，公众号与视频号无公开入口固定 `skipped`。只存标题、URL、列表信号与 ≤120 字摘要；每源每轮 1 次列表页、同源 ≥30 秒、每天 ≤3 轮；运营循环每天 04:40 后触发，总开关与每源开关默认开启。审核区嵌在 `/admin/demand-topics`，通过只生成 `pending` 需求主题，不自动 approved、不自动装配。真实抓取未验证，需要保持小红书 / 抖音登录态。证据 `docs/reviews/2026-12-07-radar.md`。
- [x] 2026-12-07 作品数据自动采集（ADR-084）：迁移 `0032_metrics_auto.sql` 给 `media_metrics` 增加 `collects` / `source`、给 `media_settings` 增加 `metrics_auto_enabled`（默认开启），并新增 `media_metric_collect_runs`。桥接新增 `POST /metrics/collect`，只读自己已发布小红书作品的公开页，读点赞 / 收藏 / 评论数，浏览读不到返回 `null`。运营循环每天固定窗口（默认 `05:20` 后）跑一轮，每次最多 5 个、每个作品每天一次；同天已有人工登记时自动跳过，不覆盖人工值，不写假数据。失败 / 跳过写运行记录与 `status.json`，`/admin/media` 可见。真实抓取未验证，需要主人保持小红书登录态。证据 `docs/reviews/2026-12-07-metrics-auto.md`。
- [x] 2026-12-07 桥接接管空闲空间 + 跳过不耗额度（ADR-085，自闭环关键修复）：ego lite 的 `finish()` 后 `media-publish` Space 回到 `user`（空闲），桥接六处 ownership 分支统一改为 `claimTaskSpace(entry.id)` 接管后继续，未知值才跳过并写明实际值；分支与脚本片段共用 `src/modules/media/logic/space-ownership.ts`。作品数据整轮 skipped 释放 `metrics:last_run`，skipped 行不算今天已尝试（同一作品 30 分钟后可重试、每天最多 3 次含 skipped）；评论 skipped 只退避 30 分钟；雷达每日 ≤3 轮只统计 ok / failed，整轮 skipped 释放 `radar:last_run`。新增 4 组测试；四个质量闸门全绿。真实发布 / 抓取未在测试里跑；改完需用 `scripts/autostart.ps1` 的方式重启桥接与运营循环。证据 `docs/reviews/2026-12-07-bridge-claim.md`。
- [x] 2026-12-08 选题雷达 v1.1（ADR-086）：迁移 `0033_radar_keywords.sql` 给 `radar_settings` 增加 `keywords`（JSON 数组，默认简历 / 求职 / 转行 / 面试 / 应届，空数组回退 v1 feed）。小红书走公开搜索页、B站走搜索结果页、抖音走公开搜索入口（登录态不可用时 `skipped`）；公众号 / 视频号仍无公开搜索入口。每源每轮只搜 1 个词，成功读到一页后按 `radar:keyword_index:<platform>` 轮换，skipped / failed 不前进；搜索候选 `signals` 写 `信号源=搜索:<词>`，指纹仍按标题去重。限速与跳过不耗额度不变。审核区可编辑关键词；新增 6 条关键词测试与迁移列断言。后续补了落库前条目页 URL 校验（迁移 `0034_radar_filtered.sql` 记 `filtered`），搜索页 UI 噪声不写候选。真实抓取在重启桥接与运营循环后手工跑一轮。证据 `docs/reviews/2026-12-08-radar-v11.md`。
- [x] 2026-12-08 后台导航与需求页整理：新增「运营」分组（需求主题、生成知识包、交付与经营、自媒体运营；收入看板只移出菜单，页面保留）。`/admin/demand-topics` 收成收集状态 / 自己补一条 / 选题雷达三区，队列筛选改客户端局部刷新并保留 `?status=`；已通过列表与「生成知识包」按钮迁到 `/admin/generated-packs` 顶部。证据 `docs/reviews/2026-12-08-admin-nav-demand.md`。
- [x] 2026-12-08 生成知识包自动进外库草稿（ADR-087）：生成成功后自动建一条 `work / external / draft` 草稿，可走既有四状态流水线；分类与标签由抽出的 `classifyAndTag` 复用批量导入的分类链，只从现有词表选、不新建。分类模型不可用 / 置信度低时草稿照常创建，分类「未分类」、标签空并写日志。迁移 `0035_pack_object.sql` 记 `generated_packs.object_id`。真实生成草稿 `01M9A58ST8KWFNPRSY0XH05QCM`（分类「知识库」，标签「学习方法 / 批量导入 / 经验分享」）。证据 `docs/reviews/2026-12-08-pack-external.md`。
- [x] 2026-12-08 交付与经营 / 自媒体运营页加页内目录与分区（ADR-088）：`AdminPageShell` 增加可选 `toc`；桌面右侧常驻、窄屏顶部横向条，支持锚点平滑滚动与当前区块高亮。两页按功能区重排，操作表单跟随对应区块，订单 / 每日明细 / 已发布期文案可折叠。未改数据表、查询、评分、收入口径、权限判断与首页入口。证据 `docs/reviews/2026-12-08-admin-delivery-media.md`。
- [x] 2026-12-08 选资产直接发布（ADR-089）：`/admin/media` 顶部新增「选资产发布」，可搜索 / 筛选内外库资产并多选，选平台后立即发或排期；每条资产经适配层建一期，复用现有 `prepareCopies` / `publishEpisode` / `publishAt` 链路，多选各自发布不合并。新增 `GET/POST /api/admin/media/asset-publish`，无新表、新迁移、新发布器或调度器；下方「最近提交」读现有 `media_copies`。证据 `docs/reviews/2026-12-08-asset-publish.md`。
- [x] 2026-12-09 第一列新增「运营」一级入口（ADR-092）：管理员图标栏在「系统」后多一项，第二列列出需求主题 / 生成知识包 / 交付与经营 / 自媒体运营；系统目录移除原运营分组，保留概览 / 分类与标签 / 账号 / 运维。四项运营页都配页内目录，需求主题与生成知识包新补锚点与分区；首页入口不变。证据 `docs/reviews/2026-12-09-nav-ops.md`。
- [x] 2026-12-09 模型费用自动归集（ADR-093）：新增 `model-cost` 模块与迁移 `0037_model_cost.sql`（`model_cost_snapshots` / `model_cost_sync_runs` / `model_cost_settings`）。余额用现有 DeepSeek Key 调官方接口，逐日用量由本机桥接只读打开 `platform.deepseek.com/usage`；运营循环默认 06:00 后每天一轮，同日 upsert。交付与经营页新增「模型成本」区（当前余额 / 本月合计 / 最近 7 天 / 最后更新与来源 / 开关与手动采集），不进入收入看板，也不自动写经营开支。真实余额 ¥13.80 已入库并在页面看到；用量页因 ego 浏览器代理不可用记 `skipped`，未伪造数字。证据 `docs/reviews/2026-12-09-model-cost.md`。
- [x] 2026-12-08 公众号页面填写修「确认」超时（ADR-090）：真实页面里图片库未选图时「下一步」是 `disabled`，选图后要等 `selected` 与按钮可用再点；裁剪页「确认」要等裁剪图加载后才可见。桥接改为只在可见「选择图片」弹窗里找项 / 按钮 / 上传 input，选图后等状态、裁剪页短轮询确认键；封面失败只关弹窗继续填正文 / 合集并返回 `manual`，不打死整篇。判定抽到 `logic/wechat-page-selectors.ts` 并注入生成脚本，新增 10 条单测。真实跑同一份已确认文案：标题、1061 字正文、2 张图、封面、合集「简历与求职」与可点的「发表」都在，未点发表。证据 `docs/reviews/2026-12-08-wechat-selector.md`。
- [x] 2026-12-09 作品数据采集扩到抖音（ADR-094）：小红书维持原规则；抖音取 `platform=douyin` + `status=published`，不要求 `external_url`。桥接 `POST /metrics/collect` 按 `platform` 分支，抖音工单带 `{id,title}`，在 `media-publish` Space 只读创作中心内容管理列表并滚动加载；解析与标题匹配抽到 `logic/douyin-metrics.ts`，0 命中 / 多条同名 / 一行对多作品 / 五项全空都 `skipped`。数据写同一 `media_metrics`（`source=auto`，备注带「抖音创作中心」）。迁移 `0038_douyin_metrics.sql` 扩展运行记录的平台约束。真实一轮：已发布抖音作品「应届生转行简历初筛通过法」播放 7、点赞 / 评论 / 分享 / 收藏均为 0，已入库。证据 `docs/reviews/2026-12-09-douyin-metrics.md`。
- [x] 2026-12-09 ego 采集不依赖系统代理（ADR-095）：桥接每次调 ego 前只读 WinINET 代理并 TCP 探活；系统代理是本机回环但没监听时，临时在同一端口起纯转发中继（HTTP CONNECT / 绝对 URI / SOCKS5），跑完关闭，不改系统设置、不重启浏览器。结果新增 `proxy: system | direct | none | unavailable | unknown`；`unavailable` 的只读采集按 `skipped` 保留当天额度。真实代理未监听时抖音作品数据采集成功，代理端口可连时行为不变。证据 `docs/reviews/2026-12-09-ego-proxy.md`。
- [x] 2026-12-09 数据反馈与内容迭代 v1（ADR-096）：生成文案时把注入的结构模板 id 写进 `media_copies.structure_template_ids`；新增 `feedback-service.ts` 按平台统计模板、标题长度、正文长度、话题数、配图数与发布时段，单桶 ≥3 条且观测 ≥7 天才下结论，否则「样本不足，不下结论」。达到门槛才用现有模型给 ≤5 条带置信度与样本数的建议；模型不可用只出统计表。迁移 `0039_feedback_loop.sql` 新增 `feedback_analysis_runs` / `feedback_insights` 与 `media_settings` 的每周开关、星期与时间（默认周一 06:30）。`/admin/media` 新增「数据反馈」区与「立即分析」；只建议，不自动改模板、不改评分。证据 `docs/reviews/2026-12-09-feedback-loop.md`。
- [x] 2026-12-08 自媒体视频 V1 骨架（ADR-099，条目 44）：结构模板 / 样本加 `kind`（`article` / `video`）与视频字段，迁移 `0041_video_studio.sql` 新建 `video_jobs`；新增 `src/modules/video/`，从生成知识包或已通过需求按平台注入视频模板，产出 3 个标题、3 秒钩子、分段口播、逐行字幕、分镜、素材清单、封面与话题，失败留原因不编内容。`/admin/media` 新增「视频工位」区，支持新建、重生成、标记已审与导出 `data/exports/video-<id>/`（`script.md` / `subtitles.srt` / `storyboard.md` / `materials.json`）。第一期不发布、不上传草稿箱、不生成剪映工程；迁移 `0041` 已于 2026-12-08 按既有 `openDatabase` 路径应用到真实库（备份 `data/app.db.bak-2026-12-08T14-34-43-294Z`，`__drizzle_migrations=42`，旧行数与内容不变），只读检查 9 份知识包、7 条已通过需求可作来源。
- [x] 2026-12-08 自媒体视频 V1 第二期（ADR-100，条目 44）：生成后自动跑八项本地质检（钩子 / 字速 / 字幕长度 / 时间码 / 时长 / 素材 / 敏感词 / 标题话题），状态扩为 `draft / qa_passed / qa_failed / reviewed / exported`，质检失败标记已审必须填理由并写 `qa_json.review.override`。迁移 `0042_video_qa_drafts.sql` 增加成片与草稿箱字段（已应用到真实库，备份 `data/app.db.bak-2026-12-08T14-45-34-809Z`，`__drizzle_migrations=43`）。剪映 11.6.0 草稿加密且现有工具不能新建工程，因此导出 `import-steps.md` 组成导入包，不伪造工程、不碰已有剪映草稿。新增成片路径 / 上传与 `POST /{id}/draft`，桥接 `/video-draft` 只填不发布。真实抖音草稿已验证（记录 `01M9B1X5N0R0F1RZJVBD80TEEY`，`draft_uploaded_at=2026-12-08T14:46:14.952Z`，停在发布前）；视频号未登录如实记 `skipped`，未扫码。全量 136 文件 / 1516 条通过，lint 0 error，build 与主题 / 对比度通过。
- [x] 2026-12-08 自媒体视频 V2 数据回流与反哺（ADR-101，条目 44）：`video_jobs` 增加发布登记 `published_at / published_title / external_url`；迁移 `0043_video_metrics.sql` 新建 `video_metrics`（播放 / 点赞 / 评论 / 分享 / 收藏 / 完播率 / 粉丝增长，均可空，同日 upsert）与 `video_metric_collect_runs`（每次尝试留原因），并给反馈分析加视频样本数 / 建议 `kind`。复用图文指标框架（05:20 窗口、30 分钟冷却、每作品每天 3 次、跳过不耗额度，运营循环调用）；抖音按实际标题只读创作中心，小红书按公开链接读取，视频号 / B站如实 `skipped`，完播率只读字面值、不反推。视频工位显示最新指标与采集原因；反馈页图文 / 视频分开分桶（模板 / 钩子 / 时长 / 时段），单桶 ≥3 条且观测 ≥7 天才下结论。迁移已应用到真实库（备份 `data/app.db.bak-2026-12-08T15-38-06-022Z`，`__drizzle_migrations=44`，外键与完整性检查通过）。真实库当前无已发布视频、无视频指标，未写任何假数；全量 139 文件 / 1533 条通过，lint 0 error，typecheck 与 build 通过。

- [x] 2026-12-08 AIHOT 热点与精选接入（ADR-102，条目 45）：只用 aihot.news 公开只读 JSON 接口（精选 24 小时 + 热榜，每次 2 个请求、gzip / ETag / 5 分钟手动冷却），新增 `src/modules/ai-news/` 与迁移 `0044_ai_news.sql`（`ai_news_items` / `ai_news_runs`，`demand_topics` channel 增加 `aihot`，只增不删）。运营循环本机 07:10 后每天跑一次；运营第二列新增极简「AI 热点」页 `/admin/ai-news`（今日条数 / 上次抓取 / 分类分布 + 时间倒序列表 + 外链与立即刷新），需求主题页保留候选一键通过，只生成 pending 需求，不自动发文。迁移已应用到真实库（备份 `data/app.db.bak-2026-12-08T15-53-28-203Z`，`__drizzle_migrations=45`）；真实抓取一次精选 19 + 热榜 10 = 29 条，分类为行业 7 / 产品 6 / 其他 5 / 教程 5 / 论文 4 / 模型 2。全量 141 文件 / 1544 条通过，lint 0 error，typecheck / build / 主题 / 对比度通过。

- [x] 2026-12-09 自媒体视频本地成片合成（ADR-103，条目 44）：已审 / 已导出脚本可在视频工位点「生成成片」，异步跑 edge-tts（失败回退 Windows SAPI）→ 知识包视觉图或渐变占位 → 按实测音频时长拼 1080×1920 分镜 → 烧 ASS 字幕（单行 ≤16 字、底部安全区）→ `loudnorm` 归一化 → `data/exports/video-<id>/final.mp4`（H.264 + AAC）。迁移 `0045_video_render.sql` 增加合成状态、实测时长 / 分辨率、进度、失败原因与报告；接口 `GET/POST /{id}/render`，`GET /{id}/video-file` 支持 Range 预览，页面轮询进度并在完成后可「去草稿箱」。真实成片 `01M9B6A1FV4NRAX7JM4RBMNPNW`：3.98MB、106.03 秒、1080×1920，edge-tts 8 段、字幕按音频重排、无占位。合成中拒绝重生成 / 换片；手工换片清空旧报告。全量 143 文件 / 1561 条通过，lint / typecheck / build 通过。迁移已应用到真实库（备份 `data/app.db.bak-2026-12-08T16-02-58-609Z`，`__drizzle_migrations=46`）。不接云渲染、付费 TTS、剪映工程或自动发布。
- [x] 2026-12-09 自媒体视频 V3 结构与录屏（ADR-104，条目 44）：结构样本 `kind=video` 增加来源类型、粉丝 / 点赞 / 发布时间、低粉高赞标记、人工确认时间与本地录屏路径；`structure_templates` 增加 `version / root_template_id / parent_template_id`；`video_jobs` 增加 `render_recording_ids`。结构库新增「导入本地录屏」（本机复制 + ffprobe / ffmpeg 场景切镜 + 抽 3 帧，落 `data/uploads/recordings/`，源文件不动）与「采集爆款视频样本」（只读小红书 / 抖音 / B站公开搜索列表，不下载视频、不登录他人账号、不绕风控）；视频样本必须人工补齐五字段并确认后才参与模板归纳。模板修改生成新版本，旧任务仍指向旧版；按模板汇总任务与指标，≥3 条作品且观测 ≥7 天给保留 / 修改 / 淘汰建议，不足如实显示。真实录屏导入样本 `01M9B847J30YGB5S2X8E00XE6A`：12 秒、2 镜、节奏中、640×360、H.264 + AAC，抽 3 帧；真实公开采集小红书新增 3 / B站新增 2（关键词「简历」），抖音搜索页空白记 `skipped`、视频号无公开搜索记 `skipped`；首轮把 0 粉丝误当真实值，已统一把 0 视为读不到并修正本轮 5 条样本，当前无低粉高赞样本。迁移 `0046` 已应用到真实库（备份 `data/app.db.bak-2026-12-08T16-34-39-712Z`，`__drizzle_migrations=47`）。全量 144 文件 / 1575 条通过，lint / typecheck / build 通过。不删数据、不 push、不下载 / 搬运平台视频。
- [x] 2026-12-09 需求主题 · 领域关键词词云（ADR-106，条目 47）：需求主题页顶部新增词云，只复用 `ai_news_items`（AIHOT 精选 / 热榜）、`radar_candidates`、`demand_topics` 与手动关键词，不新增外部采集、不抓私域、不编词。中文领域词典 + `Intl.Segmenter` 抽 2–4 字词，英文保留工具 / 模型名，停用词与人名过滤、同义与大小写合并；权重 = 频次 × 新鲜度（24 小时内 1、7 天线性降到 0.4、超过 7 天不计）× 来源权重（精选 1.0 > 热榜 0.85 > 雷达 0.6 > 需求 0.5 > 手动 0.45），归一化取前 80；五类（热点 / 工具 / 政策 / 前沿 / 求职转行）先走站点分类与规则，规则不确定的词一次批量模型归类并缓存，模型不可用回退规则。新增迁移 `0048_keyword_cloud.sql`（`keyword_cloud_snapshots` 每日快照 + `keyword_cloud_category_cache`），同日重算只覆盖当天、旧日期保留，没有新数据沿用并标 `stale`；运营循环在 AIHOT 采集后每天生成一次，页面「刷新词云」5 分钟冷却。点击词加入 / 取消雷达关键词（复用 `radar_settings.keywords`，上限 20），下一轮抓取真会用到。接口 `GET/POST /api/admin/keyword-cloud` 与 `POST /api/admin/radar/keywords` 走管理员会话。迁移已应用到真实库（备份 `data/app.db.bak-2026-12-08T17-01-06-828Z`，`__drizzle_migrations=49`）；真实生成 80 个词，前 20 为简历 / AI / 模型 / HR / 求职 / Claude / 面试 / 模板 / 智能体 / 工作 / 安全 / 失业 / 招聘 / 开源 / 大学生 / Factory / Code / 测试 / 研究 / HappyWan，分类分布为工具 27 / 求职转行 21 / 前沿 17 / 政策 8 / 热点 7。全量 148 文件 / 1604 条通过，lint / typecheck / build / 主题 / 对比度通过。不删数据、不新增来源、不 push。
- [x] 2026-12-09 内容抓取 v1（ADR-107，条目 42）：新增独立模块 `capture` 与迁移 `0049_content_capture.sql`，新建 `content_items` / `content_fetch_runs`，只增不删。统一 `fetch(source, keyword|url)`：B站读公开搜索结果页与视频公开元数据（标题 / 简介 / 时长 / 播放 / 点赞 / 发布时间 / UP 主显示名），公众号只保留用户主动粘贴的单篇解析；公众号 robots 为 `Disallow: /` 且非浏览器 UA 会收到验证页，按规则不伪装 UA、不改用爬虫，真实读取记为失败并写原因；B站专栏接口返回 -352 同样停止；小红书 / 抖音 / 视频号如实 skipped。抓到即进待处理素材池，链接去跟踪参数后按 owner 唯一，AI 热点已有同链接不重复导入；单条「转为草稿」复用现有「需求主题 → 生成知识包 → 外库草稿」，生成物仍带「生成内容」标记。运营第二列新增 `/admin/capture`，含概览、关键词 / 链接抓取、素材列表、最近运行与平台能力表；运营循环每天 08:20 后按雷达关键词轮换一个抓一轮，公众号每天记一条 skipped 原因。真实抓取 B站「简历」6 条全部入库、视频链接 1 条入库、专栏与公众号如实失败；全量 151 文件 / 1627 条通过，lint / typecheck / build / 主题 / 对比度通过。不删数据、不登录、不用 Cookie、不绕风控、不 push。

- [x] 2026-12-10 迁移与 AI 快速上手包（ADR-118，条目 59）：新增 `docs/ONBOARDING_AGENT.md`，固定七部分——业务闭环与服务清单、30 分钟从零启动（依赖 / `.env.local` 键名与获取方式 / 迁移 / 启动顺序 / 逐项验证）、登录态清单（Logto owner sub、闲鱼工具、ego 平台、DeepSeek）、故障手册（dev 编译 worker 崩溃、迁移落后、localhost 与 127.0.0.1 的 Cookie、闲鱼 token、公众号 robots、端口占用、原生模块、可选工具、循环停摆）、铁律、给下一个 AI 的 10 条最短指令、doctor 对照表。新增 `scripts/doctor.mts` 与 `npm run doctor`：五类只读检查、中文表格、通过 / 警告 / 失败 / 跳过四级，失败退出码非 0；修复建议逐条指向手册章节。`package.json` 另加 `ops:loop`，`.env.example` 补 `OPS_OWNER_SUB` 与闲鱼自动登录两个键名。本机实跑 28 项全通过、退出码 0；真实缺口（`data/`、`.env.local`、Docker 命名卷、平台登录态）写入手册。不改业务逻辑、不新增迁移、不 push。补：cua-driver 未加入 PATH 时按已知安装路径探测并输出完整路径与版本，另只读检查 `claude mcp list` 的注册状态；手册 §4.8 / §7 同步。

- [x] 2026-12-10 平台账号永久禁用事件应急处置（ADR-124）：新增 `settings.ops:platform-pause` 全局暂停开关（默认暂停、fail-closed），`npm run ops:pause -- --on/--off/--status` 切换且原因必填；运营循环暂停时只写 `status.json` 的 `platform paused` 运行记录，媒体桥所有 POST 工单返回 503 且 `/health` 保持可用，应用侧发布 / 重发 / 登录检测 / 评论 / 指标 / 雷达 / 结构样本 / 内容抓取 / AI 热点 / 需求采集 / 费用采集 / 闲鱼上架入口返回 503 中文提示；看门狗暂停时不误报，需求采集 worker 同受开关约束。新增 `docs/INCIDENTS.md` 首条事故记录与三条长期规则并同步 `docs/ONBOARDING_AGENT.md` §5；`ops-loop` 不再在代码里写死主人 sub。不新增迁移、不改业务规则、不恢复任何平台进程、不 push。
- [x] 2026-12-10 闲鱼永久停用范围化 + 恢复其他渠道自动化（ADR-125）：`ops:platform-pause` 升级为「全局总开关 + `xianyu` / `media` / `metrics` / `radar` / `news` / `cost` 六范围」，默认只停闲鱼、其余运行；旧版 `{active:true}` 行读取时收窄为只停闲鱼。`npm run ops:pause` 新增 `--scope`，`--status` 输出全局、各范围与生效状态。运营循环按范围跳过并在 `status.json` 写 `platformScopes` / `run.skipped`；媒体桥按工单路径映射范围（闲鱼页面登录单独拒绝）；应用侧 17 个入口按范围 503；`syncOrders` 与在售列表在闲鱼暂停时直接降级、不发请求；看门狗只看全局总开关。完成只读文案审计并把三处风险来源写进 `docs/INCIDENTS.md`（未改文案）。副本库验证 + 单测 + typecheck / lint / build 通过；不新增迁移、不连接第三方平台、不 push。
- [x] 2026-12-10 自动发布内容剥离公开链接 + 统一引流词过滤（ADR-126，条目 69）：`renderGeneratedPackMarkdown` 不再把 `sourceUrl` 写成「- 公开链接：…」进正文，只留在内部字段。新增 `src/lib/outbound-sanitizer.ts`，集中定义链接整行标签、裸域名后缀与微信号 / 加 V / vx / VX / QQ / 二维码 / 公众号后台回复 / 私聊引导词表，可覆盖与追加；生成文案、发布前最后一关、`stripGenerationMeta`、闲鱼商品描述共用同一规则，命中写 `media.copies.sanitized` / `media.publish.sanitized` / `commerce.listing.sanitized` 审计。四套模型提示与轻度润色规则追加禁止站外联系方式 / 链接。误伤防护保留「程序」「链接数据」「公众号运营」与 Markdown 图片占位。副本库统计 `media_copies` 13 条中 4 条命中、`generated_packs` 10 条中 1 条带公开链接行；未改正式库文案。全量测试、lint、typecheck、`NEXT_DIST_DIR=.next-build build` 通过；不连接平台、不打开 ego、不 push。
- [x] 2026-12-10 列表与抽屉的词云筛选、标题优先减负（ADR-127，条目 68）：列表顶部新增词云，词来自当前数据的显式标签与标题 / 摘要，显式标签权重 2、频次决定字号；多选固定 OR（任一命中），选中高亮 / 计数 / 清空，空词云给空状态。覆盖需求队列、AI 热点、内容抓取、生成知识包、交付与经营列表及五类运营抽屉与自媒体 12 颗卫星中所有带列表的分区；精确筛选改为「更多筛选」保留。列表改为粗体标题 + 紧凑 meta chips + 可展开详情 + 右侧操作，移动端 390 可用；拒绝需求 / 忽略候选 / 忽略线索改为行内二次确认。新增 `src/lib/list-filter.ts`、`src/components/filter-cloud.tsx`、`src/components/list-views.tsx` 与样式，写操作与业务规则未动。截图见 `docs/screenshots/item68-*`；typecheck / lint / 主题 / 对比度 / build 通过，全量 Vitest 1730 条通过。不新增迁移、不 push。
- [x] 2026-12-10 列表对齐自媒体页、二级导航减负与河系连续转场（ADR-128，条目 70）：先实拍量取 `/admin/media` 与五个列表页的 computed style，列表行 / chips / 词云 / 空状态已一致并保留；只补页面级差异——五个页面统一 `operations-list-dashboard`（`--sp-8` 节奏、`--fs-20` 一级标题）、AI 热点与内容抓取补 212px 右侧目录卡、统计卡 `auto-fit / minmax(170px, 1fr)` 消除 3 + 1 孤行、≤800px 头部换行修掉 390px 溢出。`OperationsDirectory` / `AdminDirectory` 删除大标题、描述与分组标签并去掉条目缩进，当前项高亮与路由不变；运营菜单改为 AI 热点 → 内容抓取 → 需求主题 → 生成知识包 → 交付与经营 → 自媒体运营，河系视图仍最前。河系转场新增 780ms（测试锁 600–900ms）同场景相机飞行，`easeInOutCubic` 从当前机位插值到目标层真实机位，DOM 覆层 200ms 淡出、飞行结束才切层，返回反向；`prefers-reduced-motion` / 静态 / 无 WebGL 直接切。CDP 实测 35ms 仍 river、258ms 首节点 140→154px、690ms 228px、914ms 才 system，返回 31–704ms flight:out、815ms 回 river，减弱动效 120ms 已 system。截图 `docs/screenshots/item70-before-*`、`item70-after-*`、`item70-flight-0..6-*.png`；typecheck / lint / 主题 / 对比度 / `NEXT_DIST_DIR=.next-build build` 通过，全量 Vitest 1771 条通过（`--testTimeout=20000`）。不改路由、发布 / 闲鱼 / 交付业务规则与列表行样式；不新增迁移、不 push。
- [x] 2026-12-10 河系 ⇄ 星系转场修四缺陷（ADR-129，条目 71）：进入停顿改为悬停预建 + 点击同步兜底，预热把整个场景交给 `renderer.compile(scene, camera)`（否则恒星 PointLight 改变灯光数量，首帧重编所有 PBR 材质，实测 100ms+），进入最大帧间隔 116.6ms → 8.7–24.9ms，p95 8.4ms，无 >40ms 间隔。落点不再用静态快照：每帧用 `system.root.getWorldPosition()` + `resolveSystemCameraDistance` + 系统 rig 重算终点，相机到终点后由场景回调提交层级；暂停自转时与无动画进入的恒星屏幕差 0.09px、相机偏移差 0.00039，记忆缩放 60% 时姿态差 0.0007、恒星差 0.1px 且居中（60% 是已记忆偏好，不是计算错误）。恒星中心白点来自被 `riverFade` 缩到 0.03 倍而不是隐藏的河系节点，新增 `hiddenNodeIndex()` 在系统可见时藏掉对应节点，进入（动画 / 无动画）与地月视图中心近白像素均为 0。返回改为相机到终点才切层、河系飞行中渐显、星系隐藏复用，返回 264 帧最大间隔 8.5ms，终点相机与黑洞屏幕位置差 0，无残留 hover。新增可复跑脚本 `scripts/verify-operations-level-flight.mjs`，截图 `docs/screenshots/item71-*`；全量 Vitest 162 文件 / 1771 条通过，typecheck / lint（0 error）/ `NEXT_DIST_DIR=.next-build build` 通过。不重置缩放记忆，不改路由与相机交互语义，不 push。

- [x] 2026-12-13 内容入库 P1（ADR-136）：新增 `ingest` 模块与迁移 `0054_ingest_pipeline.sql`（`ingest_items` / `ingest_runs`，只增不删）。每天 07:00 后由既有 ops-loop 抓 AI Hot、GitHub Trending、HF Papers 三个固定源：AI Hot 走公开 JSON；GitHub / HF 走桥接 `POST /ingest/collect` 的只读 Space `read-ingest`。规范 URL + 同源同标题 7 天 + 已有对象标题三层去重。AI 初判五维固定权重，并先分 `news / evergreen`：新闻只进新闻池（`destination=news`），evergreen 达阈值才转外库资产草稿并进既有生命周期评分队列；低分 evergreen 仅存档。大类与标签可新增：分类只从工作台真实大类里选（排除 `article` / `github` 等旧内容形态），相似词条先复用 / 合并；标签按 normalized 复用，模型没给标签时从正文命中的现有标签兜底；每篇最多 3 个新标签、每轮安全上限 12 个，新建分类后按共同标签回溯未分类入库草稿；`ingest.vocabulary` / `ingest.category.sync` 审计保留旧值，`/admin/ingest` 可查。GitHub Trending 跳过赞助位，标题用 `owner/repo`。每日开关默认开，手工 `npm run ingest:run -- --dry-run` 只抓取统计；新增 `/admin/ingest` 与 `GET/POST /api/admin/ingest`。真实验证：临时桥接 9401 只读 dry-run 三源各 3 条；主人主桥接 9400 真实跑 `--limit 3 --owner gdv8t04dw4ca`：抓取 9、新增 7、去重 2、新闻池 5、草稿 2。复核修复后 ingest 单测 17 条；全量 166 文件 / 1824 条通过（6 skipped），lint 0 error、typecheck 通过。不发布、不碰闲鱼、不改首页与既有发布 / 评分链路、不新增常驻进程、不开始阶段 6。
- [x] 2026-12-13 内容入库历史草稿受审计修复（ADR-136 补充）：新增 `npm run ingest:run -- --repair-drafts --owner SUB [--repo owner/repo]`，只扫描该 owner 下 `status=draft / destination=asset` 的入库记录，只修赞助位标题、旧形态分类、空标签三类；分类与标签复用 `classifyIngestItemForDraft`，每条写 `ingest.repair` 审计（before / after / undo），整轮写 `trigger=manual` 的 `ingest_runs` 与 `ingest.run` 审计。目标仓库 URL 已被独立条目占用时保留原赞助 URL、审计记 `duplicateOf`，标题已是 `owner/repo` 后不再重复解析。真实库先备份 `data/app.db.bak-2026-12-12T17-49-05-201Z-repair`；第一轮修复 HF 论文（分类 `article` → 知识库，标签空 → 3 个复用标签），第二轮修复 Sponsor（标题 `Sponsor` → `mksglu/context-mode`，分类 `github` → 工具，标签重判后同集合，URL 保留赞助链接）。前后快照仅两条草稿对象与对应入库条目变化，其他表无业务数据变化。`ingest-repair` 单测 3 条通过；不发布、不删数据、不碰非草稿资产、不新增常驻进程。

### 人怎么用

1. 用管理员账号登录。
2. 左侧点「系统」，再点「需求主题」（地址 `/admin/demand-topics`）。
3. 在「自己补一条」里写题目，点「放入待审核」。不要写评论者的名字或账号。
4. 待审核那一行点「通过」或「拒绝」。没点之前，不当成确定的需求，也不会进知识库，也不会打分。
5. 若要自动收集：在本机 `.env.local` 填写抖音开放平台的应用密钥，和/或 X 的访问令牌与搜索词。这不是个人登录密码。不填也可以，每天的任务会记下「跳过」。
6. 题目通过后，在「需求主题」已通过那一行点「生成知识包」。生成物在「系统 → 生成知识包」查看，带「生成内容」标记，不进知识库、不打分。
7. 在生成知识包详情页填价格（默认 8.00 元）点「上架到闲鱼」。没配闲管家凭据时只记「未配置」，不报错。配好后会创建并上架商品，页面给出交付链接。
8. 把交付链接填进闲管家侧的自动发货消息。官方没有无物流发货接口，这一步需要一次性配置；链接要买家能打开，本机 localhost 只适合自己测试。
9. 卖出后到「系统 → 收入看板」记一笔，可填订单号防重、可选关联知识包。关联后才计入那份知识包的销售反馈。

### 关键决定

- 这一轮只接抖音官方热点词和 X 官方近期搜索。快手、小红书、B 站、混帝网没有合规入口，先不收。小暴通不做。
- 不新开权限。查看用现有的「查看运行时信息」，补录、审核、立即收集、生成、上架、记账用现有的「修改系统设置」。
- 不改个人资产打分，不把题目写成资产。生成物写独立表，销售反馈也不写 `objects.value_*`。
- 闲鱼只走闲管家开放平台官方接口，不抓网页、不用个人 Cookie。官方没有无物流发货接口，交付用稳定下载链接，不发明发货 API。
- 不替用户订购闲管家套餐或点同意自动续费；7 天免费试用也算订阅，要用户点头。没有 `app_id` / `app_secret` 时上架只记 `skipped`。
- 闲鱼真实上架改走本机开源工具，不订购闲管家套餐；这是用户明确同意的非官方路径，风险已知情（ADR-060）。平台侧代码仍只认闲管家，本次上架不写平台 `listings` 表。
- 卖法只学对标的结构，不搬别人的内容；一份知识包切三个角度投放；10 天看曝光/咨询/成交决定加码或停止。发布、重发、删除都由本机工具执行（ADR-061 第 4 条已由 ADR-062 取代）。
- 收入看板这一期只记闲鱼收入，不记 AI 成本或其他开支。
- 销售反馈不是内容质量结论：没卖出只提示换标题、封面、价格，再考虑归档，不自动降级。

### 蓝图四步的状态

1. [x] 结果驱动的处理流水线（ADR-055）。
2. [x] 闲鱼通过官方管家工具上架（ADR-056）。真实凭据未配置，未发出真实请求；官方没有无物流发货接口，自动发货由管家侧一次性配置交付链接。
3. [x] 收入看板，只记闲鱼每日收入（ADR-057）。
4. [x] 销售反馈评分维度（ADR-058）。

四项代码已落地，生成链路已在真实库跑通一份。真实上架已于 2026-12-06 用开源工具跑通（闲鱼商品 ID `1103739387236`，¥8，自动发货已绑定），但走的是平台之外的路径：平台自己的 `listings` 表仍只记 `skipped`，收入看板需要手工记账，销售反馈暂时无法归因。交付链接目前挂在 Cloudflare 临时隧道上，重启会换地址，正式售卖前必须换成固定地址或改为正文直发。

首页入口仍然先不加。能力落地之后再考虑。

### 增补：自媒体运营（2026-12-06）

用户确认四步里的第三、第四步是并列分支，并新增第 10 节到蓝图。当前落地范围：

- 可用：小红书图文（ego lite 桥接）、公众号图文（官方 API / 页面填写）、抖音图文（ego lite 桥接，ADR-082）。
- 只登记：视频号视频（`planned`）；抖音视频不做。
- 一次性本机登录：`npm run media:login`；桥接启动：`npm run media:bridge`。
- 自动发布与需求自动通过都默认关闭，需在页面显式打开。
- 轮播图与合集已进数据模型；小红书一次可传多张，公众号取第一张当封面。
- 不改首页入口，不把阅读数据混进收入看板，不自动给生成物打分或入库。

### 本地工具怎么接

1. 复制 `HANDOFF_PROMPT.md` 全文作为第一条指令。
2. 打开 `docs/20_FOLLOWUP_BLUEPRINT.md`，只做里面写了的事。
3. 蓝图四步已落地；下一步只在真实闲管家凭据上实测，不要重做阶段 0–5，不要改首页，不要自行加功能。
4. 进度只改本节约定；变更写入 `docs/05_CHANGELOG.md`；新决定写入 `docs/03_DECISIONS.md`；反复遇到的坑写入 `solutions.md`。

## 变更记录

- 2026-12-10：平台账号永久禁用事件应急处置，落地全局暂停开关与 `docs/INCIDENTS.md`（ADR-124）。
- 2026-12-04：初始盘整完成。
- 2026-12-04（校准）：按用户核心诉求（自主运转 + 收支平衡优先 + 在现有项目上增强）调整阶段顺序与 goal，明确「不推倒重来」保护条款。
- 2026-12-04（阶段 0 落地）：用户已确认。写入哲学 Skill、`goal.md`、本文件、`AGENTS.md`、ADR-048、`docs/REGRESSION_CHECKLIST.md`。阶段 1 仍未开始。质量门实跑结果回填到回归清单「阶段 0 记录」，不改 `src/`。
- 2026-12-04（阶段 1）：用户确认阶段 0 后落地生命周期评分队列与只读知识包。未开始阶段 2。
- 2026-12-04（阶段 2）：只读 agent-tools 落地。未开始阶段 3。
- 2026-12-04（阶段 3）：抽出 `src/core/`，四个业务的服务实现进入 `src/modules`。未开始阶段 4。未升级 Next.js。
- 2026-12-04（阶段 4）：评分失败可见，Agent 用 `get_lifecycle_status` 只读。未自动重排失败任务，未开始阶段 5，未升级 Next.js。
- 2026-12-04（阶段 5）：清理无引用残留，文档与阶段 0–4 对齐。未改评分、实践结算、知识包与 agent-tools 契约，未删阶段 3 兼容导出，未升级 Next.js。没有阶段 6。真实服务验收项仍未勾。
- 2026-12-04（后续工作，不是阶段 6）：写入蓝图、交接提示和需求主题最小记录框架。详见上面「后续工作」。未改阶段 0–5 正文。
- 2026-12-05（后续工作第 1 步）：已通过题目生成知识包，带「生成内容」标记，独立表存储，不进知识库、不打分。见 ADR-055。
- 2026-12-05（后续工作第 2–4 步）：闲鱼官方接口上架与交付链接、只记闲鱼日收入的看板、独立销售反馈维度。见 ADR-056～ADR-058。真实闲管家凭据未实测。
- 2026-12-06（后续工作，真实上架）：开源工具路线跑通一件真实商品与自动发货，未花钱。见 ADR-060。
- 2026-12-05（闲管家真实账号操作）：注册并绑定闲鱼店铺成功；创建自研应用需先订购开放平台套餐，用户选择先不订购。见 ADR-059。没有取到 `app_id` / `app_secret`，上架仍为 `skipped`。
- 2026-12-06（后续工作，发货消息）：交付卡券升级为六段结构，拒绝照搬对标商品与赠品。见 ADR-063。
- 2026-12-06（后续工作，按搜索词重发）：新品上架、旧品删除、自动擦亮、订单入账与快照闭环。见 ADR-064。
- 2026-12-06（后续工作，交付改网盘）：7 份资料渲染成 PDF，放进夸克永久分享，7 张卡券改写领取方式。见 ADR-065。
- 2026-12-06（后续工作，交付与经营模块）：渠道登记、经营开支表与本月回本分析；7 份已售资料回填平台。见 ADR-066。
- 2026-12-06（后续工作，生成物回平台）：7 份资料入库为外库资产、订单回写进模块、运营循环搬进仓库脚本。见 ADR-067。
- 2026-12-06（后续工作，自媒体运营）：新增 `media` 模块与本机桥接，小红书 / 公众号图文可用，抖音 / 视频号只登记；需求规则自动通过留痕可撤回。见 ADR-068、ADR-069。
- 2026-12-06（后续工作，第一篇与轮播图）：第一篇小红书真实发布并回填链接；轮播图、合集、多图发布工单落地。
- 2026-12-06（后续工作，循环自启）：桥接与运营循环开机自启，心跳写进 `data/ops/status.json`，页面可见。
- 2026-12-06（后续工作，P0-1 公众号页面填写）：缺官方凭据时由桥接在已登录编辑器里填好标题 / 正文 / 封面，停在发表前；真实一期已填好，平台文案记 `manual`，等使用者点发表并回填 URL。见 ADR-070。
- 2026-12-06（后续工作，P0-3 作品数据采集 v1）：`/admin/media` 新增手动登记表单、近 7 天记录与合计，以及当天未登记的页面 / 工作台提醒；不抓平台页面，不改表结构。
- 2026-12-07（后续工作，P0-1 再改）：公众号正文去方框、压到最多 2 个小标题、剪贴板纯文本去 Markdown；重新生成并复填 p6，未发表。见 ADR-073。
- 2026-12-07（后续工作，P0-4 评论收件箱 v1）：粘贴批量导入评论 → 匿名线索 → 待审核需求；新增可选的本机桥接只读读取自己作品评论，默认关闭、限速分批、失败退避，不可用记 skipped。见 ADR-074。
- 2026-12-07（后续工作，P0-4 真实验证）：小红书笔记直接链接缺 `xsec_token` 会 404，桥接改为从自己的主页点开笔记；作品打不开时记 `skipped` 而不是假成功。真实读取 1 条作品、1 条评论，写入 1 条匿名线索，无身份泄漏。
- 2026-12-07（后续工作，P0-1 配图）：公众号默认 1 张流程图 + 至少 1 张重点图，生成侧自动补占位；本机 Chrome 渲染 PNG，桥接按段粘贴文本并走编辑器本地上传插图；复用 p6 重填 3 张真实图片，未发表。见 ADR-075。
- 2026-12-07（后续工作，公众号合集）：公众号接入已有合集模型，文案默认归入本期同名合集或该平台唯一合集；发布工单带合集名，桥接在编辑器里选中或新建，登记已发布时记合集；真实库已建「简历与求职」并挂到本期，p6 已显示合集，未发表。见 ADR-076。
- 2026-12-07（后续工作，公众号首篇发表）：公众号「应届生转行简历初筛通过法」真实发表，稳定链接已回填平台；文案状态 `published`，审计记录合集「简历与求职」，文章页校验标题、正文、3 张图与合集均正常。
- 2026-12-07（后续工作，抖音图文）：`douyin` 从 `planned` 改为可发布的图文平台，接入文案生成、配图复用、本机桥接发布与自动排期；失败降级 `manual`、不伪造成功。真实发布未验证，等主人扫码登录。见 ADR-082。
- 2026-12-08（后续工作，内容结构模板库 v1）：新增 `structure` 模块与迁移 `0036`，公开样本只拆结构、不搬正文；AI 归纳草稿模板，active 模板按平台注入文案生成；运营页 `/admin/media` 加「结构模板」区。真实一轮小红书 / 公众号 / B站各 3 条样本，激活 2 条模板；抖音搜索页未读到公开条目，如实跳过。见 ADR-091。
- 2026-12-09（后续工作，抖音作品数据）：作品数据自动采集扩到抖音，只读创作中心内容管理列表，按标题对回已发布作品；两个平台各自每轮最多 5 条，跳过 / 失败不耗当天额度的规则不变；迁移 `0038` 扩展运行记录平台约束。真实一轮写入播放 7、点赞 / 评论 / 分享 / 收藏 0。见 ADR-094。
- 2026-12-09（后续工作，花费实时看板）：运营循环每轮按渠道轮询间隔读一次 DeepSeek 余额（默认 10 分钟），成功写带时间戳的快照、同日保留多条，失败只写运行记录；新增 `cost_channels / cost_snapshots / cost_sync_runs`，DeepSeek 为第一渠道，页面与接口统一读新表；今日消耗按当天余额差计算、充值单独计、跨天重置，「交付与经营」花费区每 5 分钟自动刷新。真实两轮余额 18.63 元、今日消耗 0；迁移 `0047`。见 ADR-105。
- 2026-12-09（后续工作，领域关键词词云）：需求主题页顶部新增可点击词云，复用 AIHOT / 雷达 / 需求 / 手动关键词，五类分色、每日快照、模型归类缓存、点选即雷达关键词；真实生成 80 词，前 3 为简历 / AI / 模型，分类分布工具 27 / 求职转行 21 / 前沿 17 / 政策 8 / 热点 7；迁移 `0048`。见 ADR-106。
- 2026-12-09（后续工作，内容抓取 v1）：新增 `capture` 模块与迁移 `0049`；B站公开搜索与视频元数据真实入库 7 条，公众号直连被验证页拦截、B站专栏 -352，均按规则停止并留原因；内容抓取页与转草稿复用现有生成链路。见 ADR-107。
- 2026-12-10（后续工作，迁移与 AI 快速上手包）：新增 `docs/ONBOARDING_AGENT.md` 与 `npm run doctor`（`scripts/doctor.mts`），把迁移、登录态、故障与铁律写成可检查的显性流程；本机 28 项全通过，真实环境缺口写入手册。见 ADR-118。
- 2026-12-09（后续工作，公众号单篇走 ego 浏览器）：公众号粘贴链接改由本机桥接在 ego lite 里按真实登录态正常打开，读标题 / 作者 / 发布时间 / 正文，按 `source_type=url` 入库并标注 `via=ego`；页面新增「粘贴公众号链接」入口，仍只处理单条、不自动搜索。真实读取《【活动通知】简历优化模拟训练活动通知》（作者「海医就业驿站」，正文 811 字），入库 1 条。运营循环与看门狗按既有 `autostart.ps1` 方式重启到新代码，tick_count 1→2，`cost_snapshots` 新时间戳 `2026-12-08T17:48:54.319Z`，无发布动作。见 ADR-108。
- 2026-12-09（后续工作，运营页分段 + 登录状态）：`/admin/media` 不删区块，按生产 / 发布 / 数据三段 Tab 收起，首屏只留待办 / 待发 / 异常一行概览，默认「生产」，旧锚点与深链保留；新增登录状态（抖音 / 小红书 / 视频号 / 公众号 / 闲鱼 / RAGFlow / LightRAG 只读探活、每日一次、立即刷新冷却）与独立登录状态页；发布前预检对明确未登录的平台跳过并用既有通知提醒去登录，未知不拦截；迁移 `0050` 已应用（备份 `data/app.db.bak-2026-12-09T06-12-07-963Z`，`__drizzle_migrations=51`）。见 ADR-109。
- 2026-12-09（后续工作，运营河系视图）：`/admin/media` 右上角新增「列表 / 河系」切换并记忆选择；河系把六环节做成闭环星系，逐级放大到星系（子区域）、地月（功能块），卫星打开右侧抽屉：只读摘要复用现有接口，需求待审 / 雷达候选可快捷通过或拒绝，其他操作回原页面；面包屑、位置雷达、白洞、返回上一层与 ESC 齐全；列表三 Tab、旧锚点与深链不变；河系组件点到才动态加载，无 WebGL，`prefers-reduced-motion` 关闭旋转，移动端默认列表。全量测试 / lint / typecheck / build 通过，mock 截图见 `docs/screenshots/operations-galaxy-*.png`。见 ADR-110。
- 2026-12-09（后续工作，运营河系视图 2.0）：新增 `/admin/operations` 作为运营第一入口，全宽、无第二列；六个列表页与深链完全保留。「列表 / 河系」共用 `pakp.operations-view` 一个偏好键，另用 `pakp.operations-last-href` 记住最近列表页与锚点，列表按钮回到原页面；移动端首次进入仍回列表。河系改用与首页同一套 three.js 粒子渲染（高画质 58,600 粒子、DPR 上限 2、60fps 上限）：倾斜有厚度的银河盘、慢转与指针视差、六个轨道节点、中心黑洞（黑球 + 吸积盘 + 光子环 + 光晕）、60–80 词环绕词云、右上圆形位置雷达、节点镜头推进；无 WebGL / 低性能走静态星河，`prefers-reduced-motion` 只渲染一帧。全量测试 154 文件 / 1673 条通过，lint 0 error、typecheck、build、主题 / 对比度通过；验收脚本实测 67 词、1440/1920 不重叠、DPR 3→2、静态降级、移动端默认列表与深链回位；截图 `docs/screenshots/operations-galaxy-v2-*.png` 与 `home-galaxy-compare-1440.png`。见 ADR-111。
- 2026-12-09（后续工作，河系视图 2.1）：星系与地月两层改为 3D——同一场景同一相机内，恒星（临边昏暗 / 日冕 / 光晕）、倾斜 3D 轨道上的球体行星、地月层环带与环绕卫星；标签仍为投影 DOM 按钮，大字号不重叠；无 WebGL 退回静态舞台，减弱动效只画一帧；测试 1677 条、lint / typecheck / build / 主题 / 对比度全通过，验收脚本实测同画布切换、7 行星、3 卫星、重叠 0、静态可点、移动端溢出 0、console error 0；截图 `docs/screenshots/operations-galaxy-v2-*.png`。见 ADR-112。
- 2026-12-09（后续工作，河系视图 2.2）：修恒星过曝（暖金纹理 + 更强临边昏暗 + 外扩日冕）、行星按地貌分色；地月层把父级恒星缩成光点、兄弟行星与绕恒星轨道淡出、银河压到 5%，中心行星放大到 1.32 倍并加强大气边缘光与环带；小屏雷达缩到 clamp(64–88px) 并隐藏标题，实测 78px 且不压标签；补 1920 星系 / 地月截图。测试 1677 条、lint / typecheck / build / 主题 / 对比度通过。见 ADR-113。
- 2026-12-09（后续工作，闲鱼工具自动登录）：`xianyu-auth` 在 refresh 缺失 / 过期 / 失败时用 `.env.local` 的账号密码调 `/api/v1/auth/login` 换新 access + refresh 并写回 `data/xianyu-auth.json`；refresh 与 login 各自 single-flight，登录失败进程内冷却 5 分钟，错误不含密码。登录状态页闲鱼项显示自动登录可用性，新增「重新登录」按钮与 `POST /api/admin/media/login-status/xianyu`；发布桥接新增 `/xianyu/page-login` 与 `npm run xianyu:page-login`，把 token 写入 ego 工具页面 localStorage。真实验证坏 token 下 refresh 失败 → 密码登录成功并读到 9 条商品，随后 `recover()` 走 refresh；端到端密码路径 9 条且工具页面已登录。见 ADR-114。
- 2026-12-09（后续工作，自媒体卫星抽屉）：地月视角的 12 颗自媒体卫星不再只显示只读摘要；`media-panels` 注册表把卫星 id 映射到真面板，`/admin/media` 的 12 个区块抽成共用客户端组件，抽屉经只读 `GET /api/admin/media/panel` 按需取同一份数据后直接渲染，写操作成功后即时重读；抽屉宽 560–760（实测 691）、可全屏、移动端整屏、吸顶头 + 独立滚动，删除两个跳转按钮只留深链兜底；真实开关保存落库并留审计。全量测试 155 文件 / 1686 条通过，lint / typecheck / build / 主题 / 对比度通过；截图 `docs/screenshots/operations-media-*.png`。见 ADR-115。
- 2026-12-09（后续工作，河系视图 2.3）：词云与六个节点挂进盘面自转组，随银河旋转；词云收到三圈环带并做深度缩放 / 远侧降透明 / 黑洞与节点避让；六个节点改为固定身份色的孢子式发光星球（球体 + 大气边缘光 + 光晕 + 日冕 + 微型卫星 + 自转 / 脉冲），标签绑定投影锚点并按边角对齐，xl 不越界不重叠；删除紫色圆锥；黑洞垂直居中，超宽屏按高度约束避免裁掉近侧星球；盘面 z 分布加厚成飞碟状；星系恒星复用节点同色同贴图并补大气层，返回河系时拆掉 system，修掉来回切换的贴图叠影（连续 3 次往返验证）；全量测试 155 文件 / 1691 条通过，lint / typecheck / build / 主题 / 对比度通过；验收 36 词、旋转位移 47.4px、1440 / 1920 / xl 越界与重叠均 0、121 rAF/秒、console error 0；截图 `docs/screenshots/operations-galaxy-v3-river-*.png`。见 ADR-116。
- 2026-12-09（后续工作，发布页改版与内容发散度）：发布 Tab 顺序改为登录状态 → 最近发布记录 → 选资产发布，不新增锚点；最近记录统一 7 列表格，平台列 74px 不换行、长错误可展开、状态徽标，1440 不横向滚动、移动端卡片化；新增只读 recent 接口，进行中 5 秒 / 空闲 20 秒轮询并显示「x 秒前更新」，页面隐藏暂停；新增按渠道重发接口，单条或全部失败（≤20），先置 queued + 审计 `media.copy.republish`，再复用 `publishEpisode` 的 `copyIds`，不重新生成；新增忠实整理 / 轻度润色 / 发散创作三档，资产发布默认忠实，忠实模式不调用模型、原文直通，档位持久化到 `media_copies.divergence`（迁移 `0052`，真实库已应用并备份）。验收脚本实测自动刷新、重发状态流转、忠实模式 4/4 要点无新增词、移动端卡片无溢出；全量测试 155 文件 / 1695 条通过，lint / typecheck / build / 主题 / 对比度通过；截图 `docs/screenshots/media-publish-*.png`。见 ADR-119。
- 2026-12-09（后续工作，全节点卫星抽屉）：`operation-panels` 注册表把需求主题 / AI 热点 / 内容抓取 / 生成知识包 / 交付与经营共 26 个面板 id 映射到卫星，媒体 12 个沿用 ADR-115，全河系 38 颗卫星都在抽屉里直接渲染真实区块；新增只读 `GET /api/admin/operations/panel?node=` 按节点复用页面服务取数，写操作经可选 `onChanged` 即时重读；待审核不再截 4 条（8 条全列并可滚动），审核记录补 `reviewedBy` 与时间 / 结果，词云、刷新快照、关键词增删、自己补一条、每日收集都接回原控件；「边界说明 / 怎么用 / 销售渠道 / 交付方式」并入相邻面板后删除空壳行星 / 卫星；媒体运行状态 / 平台补只读重读按钮。真实通过 / 拒绝需求各一条并加入关键词，数据库与审计留痕；38 颗逐颗截图、移动端 390 整屏、xl 无溢出、console error 0。全量 155 文件 / 1692 条通过，lint / typecheck / build / 主题 / 对比度通过；截图 `docs/screenshots/operations-item62-*.png`。见 ADR-120。
- 2026-12-10（后续工作，河系词云重做）：词云取消 36 词显示截断，直接用 `keyword_cloud_snapshots` 的前 80 个真实词；桌面 8 核心（字号的 2.5–2.9 倍）+ 最多 72 次级，核心词按屏幕投影椭圆的最远点采样散开（手机 4 个固定在节点角度空档），次级词黄金角 + 平方根半径铺成旋臂带，20 轮最小间距松弛（桌面 0.045 / 手机 0.05），随盘旋转、近大远小、远侧降透明与黑洞 / 节点避让都保留；颜色收成单一 `--cosmic-accent`，仅前两名核心词用 `--galaxy-from` 提亮；词云下方加「领域关键词 · 来自选题雷达 · 近 7 天 · N 词」与雷达链接，悬停显示权重 / 出现条数 / 来源拆分，点词带 `?keyword=…#demand-radar` 并在选题雷达预填关键词（只预填、不自动保存、自动滚到雷达）；手机单独 4 核心 / 26 词 / CSS 不重叠，平板 6 核心 / 56 词，空快照才用带「示例」标注的内置词。验收 67 词（8+59）、核心重叠 0、压黑洞 0、旋转位移 53.6px/3.6s、120 rAF/秒；移动端 24 可见词、4 核心全部可见、重叠 0、出画布 0；全量 156 文件 / 1708 条通过、5 跳过，lint / typecheck / build / 主题 / 对比度通过；截图 `docs/screenshots/operations-galaxy-v4-*.png`。见 ADR-121。
- 2026-12-10（后续工作，发布桥接自愈）：登录检测与发布会复用同平台已打开页面（实时 pages/tabs，登记到 `data/ops/media-pages.json` 便于排查），页面关闭才新开并重新判登录；定位 / 通知 / 相机 / 麦克风权限在浏览器层直接拒绝，页内权限弹层按「不允许」自动关闭，失败只记录不交出 task space。新增四段式找元素层（文案 → role/aria → CSS → 兜底打分）与每步最多 3 轮的重观察 / 重试，单步 60 秒、单渠道 290 秒；小红书「上传图文」按文案定位并跳过视频专用 input，抖音图片上传按「发布图文」/ 页内按钮 / 隐藏 file input 多入口尝试。成功判定改为 toast / 内容管理 URL / 同标题列表多信号轮询 60 秒，无信号记「结果未知（待确认）」（`manual` + 固定前缀 + `media.publish.unknown` 审计），重发前先查平台是否已有同标题作品。真实页面只做定位 / 填表 / 弹层 / 信号检测，未点最终发布；最终提交后确认仍需主人第一次真实发布。全量 157 通过 / 3 跳过文件、1725 通过 / 5 跳过条，lint / typecheck / build / 主题 / 对比度通过。见 ADR-123。
- 2026-12-11（后续工作，进入 / 返回手感与构图）：录屏逐帧差分确认飞行段连续、落点后覆层整块瞬现；冷启动预热提前到节点 `pointerdown`，并在河系首帧后预编译一个星系，场景常驻一盏 PointLight 跟随恒星并关闭生产环境 shader 错误读取，冷首进最大帧间隔从 41.6ms（1 帧 >33ms）降到 16.7–25.0ms、0 帧 >33ms / >80ms；星系落点按 `starScreenFill = 0.3` 定距并限制最近拉近为 `fitDistance × 0.62`，100% 缩放恒星占视口高 30.0%、87% 记忆缩放 26.1%，均居中；河系 `centerY 0.42` + `RIVER_VERTICAL_FILL 0.47` + `setViewOffset` 上移约 0.08×视口高，127% 下 1440×900 / 1440×1000 / 1920×1080 / 390×844 自转 16s 底部星系与标签均完整；落点覆层 200ms 淡入，返回不再是单帧瞬现。全量 Vitest 162 文件 / 1771 条、typecheck、lint（0 error）、`NEXT_DIST_DIR=.next-item72 build` 通过；验收脚本 `scripts/verify-operations-item72.mjs`，截图 `docs/screenshots/item72-*`。见 ADR-130。
- 2026-12-11（后续工作，推到草稿模式 + ego 串行化）：发布执行模式新增 `auto / draft / manual`，设置 `publish_mode=manual` 默认走 draft：小红书 / 抖音填好图片、标题、正文、标签、封面并滚到最终发布按钮前，不点击，文案记 `manual` 并提示回来点「登记已发布」；公众号 draft 只走页面填写，永不调 `freepublish`。桥接新增 `ego-queue`，所有 ego 调用一次只跑一个，排队上限默认 10 分钟、可配置并打日志；平台侧发布超时提高到 11 分钟、登录预检 10 分钟。发布页顶部写明手动发布模式，最近记录与文案行新增「推送到草稿」，期发布按钮在 manual 下改为「推送到草稿」。新增队列与 draft 分支单测，typecheck / 全量 Vitest（163 文件 / 1777 条，`--testTimeout=20000`）/ lint 通过；真实 ego 登录与 dry-run 因 worktree 无 `.env.local`、`data/app.db` 未跑。见 ADR-131。
- 2026-12-11（后续工作，标签页治理 + 按平台分 Space）：登录检测 / 花费采集 / 只读采集不再共用一个 `media-publish`，改为 `media-publish-xiaohongshu` / `media-publish-douyin` / `media-publish-wechat_mp` 三个独立 Space；新增 `egoTabsSource()` 在打开页面前按 canonical URL 查重复用、任务结束关闭只读页、发布页保留一张，每 Space 上限 3 页，超限清最旧的非发布页，`openedBy` 非 agent 的页面一律保护；公众号填写保留编辑页、关闭后台首页；`/health` 新增 `tabs` 状态，日志记录每 Space 开始 / 结束数量与复用页面。单测 11 条、typecheck、lint、13 段生成脚本 `node --check` 通过。按主人要求，自动化仍全局暂停，未创建任何 Space、未启动 bridge、未跑真实 ego 登录 / 采集验收。见 ADR-133。

- 2026-12-11（后续工作，图文配图重做 + 第三者盲评）：旧 1080×1620 超长流程图换成每期 3–6 张 1080×1440 图卡，固定「观点 → 论据 → 应用 → 总结」，每卡主标题 ≤14 字、2–4 行要点（每行 ≤20 字）+ 一句收束；正文少于 3 条可读要点标 `needs-source` 不出图。新增独立盲评 `visual-review`（只看卡片文字，四项各 25 分，通过线 72），未通过标 `needs-review`；发布侧新增预览自检闸门，`needs-source / needs-review / 预览不完整` 都不允许进入发布流程。期详情新增缩略图、卡片文字、盲评结论与「读完能得到什么 / 缺什么」。AI-Native 理论样例 6 张落在 `data/ops/media-assets/episodes/sample-ai-native-theory/`（未发布，规则盲评 100/100）；typecheck、目标 Vitest 23 条、lint 通过。见 ADR-134。
- 2026-12-11（后续工作，发布前内容管理）：每次发布（含草稿）先按标题 / 主题匹配已登记合集，小红书 / 抖音在页面真选合集与话题并读回，公众号补作者；合集缺失时停在发布按钮前并给出登记入口；`media_copies` 新增 `content_management`（迁移 `0053`），最近发布记录显示合集 / 已补 / 留空。见 ADR-135。真机验证因主人暂停浏览器自动化顺延。
- 2026-12-13（后续工作，内容入库历史草稿修复）：新增受审计的 `--repair-drafts`，只处理该 owner 下 `status=draft / destination=asset` 的入库记录；赞助位标题改为真实 `owner/repo`，旧形态分类与空标签按新规则重判，逐条写 `ingest.repair`（before / after / undo）、整轮写 `ingest_runs` / `ingest.run`。真实库两轮修复 HF 论文与 Sponsor 两条历史草稿，URL 冲突时保留原赞助链接并记 `duplicateOf`；前后快照仅两条草稿对象与对应入库条目变化。见 ADR-136 补充。
