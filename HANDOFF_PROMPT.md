# 交接提示词 · 个人资产与知识平台 V2（自媒体闭环）

你是接手这个仓库的开发助手。仓库在 `D:\projects\Personal Asset & Knowledge PlatformV2`，分支 `master`，最新提交见 `git log -1`，已推送到 `origin/master`。下面的内容足够你独立开工；需要细节时再读仓库里的文件。

## 0. 开工前按顺序读

1. `AGENTS.md` —— 执行约束：先分流（轻量 / 标准）、单 Agent 虚拟蜂群四角色、乐高原则、文档纪律、卡点格式。
2. `plan.md` 的「后续工作」一节 —— 已经做到哪；**不要重做阶段 0–5，也不要开始阶段 6**。
3. `docs/20_FOLLOWUP_BLUEPRINT.md` —— 阶段 5 之后唯一的计划依据，**不要加蓝图里没有的功能**。
4. `docs/22_TODO.md` —— 当前未完成事项，按 P0 → P1 → P2 做；最上面是「需要使用者参与」的事。
5. `docs/modules/media.md`、`docs/modules/delivery.md`、`docs/modules/demand.md`、`docs/modules/structure.md` —— 新增模块的边界。
6. `skills/ai-native-philosophy/SKILL.md` —— 与 `AGENTS.md` 冲突时，以它为准。

读完跑一次 `npm run typecheck`，确认基线是干净的。

## 1. 项目是什么

一个人用的「个人资产 + 知识 + 变现」平台，目标是一个月赚到 1000 元，并且整条链路尽量不依赖人每天操作。业务闭环：

```text
① 抓需求 / 内容（需求主题）
        ↓
② 资产工作台（上传、解析、检索、图谱、六维/五维打分、归档、导出）
        ↓
   ┌────┴────┐
   ↓         ↓
③ 交付      ④ 自媒体运营
（闲鱼）    （小红书 / 公众号 / 抖音 / 视频号）
   ↑         ↓
   └── 线索 / 需求回流到 ①
```

③ 和 ④ 是 ② 之后的并列分支，不是先后步骤；④ 的评论 / 私信可以回流成 ① 的需求，也可以转化成 ③ 的成交。

## 2. 技术栈与运行

- Next.js 16.4.6 App Router、React 19、TypeScript、better-sqlite3 + drizzle ORM。
- 数据库：`data/app.db`（本地 SQLite，已在 `.gitignore`）；迁移在 `drizzle/`，当前到 `0039`。
- 登录：Logto（`.env.local` 里 `AUTH_MODE=logto`）；管理员靠 `ADMIN_SUBS` 白名单。
- 页面：工作台 `/workspace`，系统管理 `/admin`，自媒体 `/admin/media`，需求主题 `/admin/demand-topics`，收入 `/admin/revenue`，生成知识包 `/admin/generated-packs`，交付与经营 `/admin/delivery`。
- 模块：`content | asset | graph | admin | demand | studio | delivery | media | radar | structure | model-cost`，注册在 `src/core/register.ts`。
- 端口：应用 3000、Logto 3001、RAGFlow 9380、LightRAG 9621（embedding 9381）、自媒体桥接 9400、本机闲鱼工具 9000。

常用命令：

```bash
npm run dev            # 开发服务器
npm run typecheck      # tsc --noEmit
npm run lint           # eslint
npm run test           # vitest 全量
npm run build          # next build
npm run media:check    # 桥接配置自检
npm run media:login    # 在 ego lite 的 media-publish Space 打开小红书 / 公众号 / 抖音登录页
npm run media:visuals -- --episode <id>   # 重画一期封面与正文图；加 --force 忽略内容 hash，CHROME_PATH 可指定 Chrome
npm run delivery:map-orders               # 回填历史订单的 listing 归因；默认 dry-run
npm run delivery:map-orders -- --apply    # 确认后真正写库
npm run ops:watchdog   # 独立保活看门狗，每 10 分钟检查运营循环心跳；autostart.ps1 会拉起
```

本机跑单测用 `node node_modules/vitest/vitest.mjs run <file>`；这台机器上 `npx` 会跑到上级目录找包。

Windows 本机弹窗提醒默认开启（保活告警与公众号待发表汇总）；不想被弹窗打扰时，在启动运营循环 / 看门狗的环境里设 `OPS_TOAST_DISABLED=1`，文件与页面记录不受影响。

运营循环 `scripts/ops-loop.mts` 的主人身份从环境变量 `OPS_OWNER_SUB` 读取（默认 `gdv8t04dw4ca`）。启动时会校验该 sub 在 `users` 表存在且为 active；不满足就报错退出，不跑 tick。换账号只改这个环境变量，不改代码。

已通过需求自动装配（ADR-079）默认关闭，在 `/admin/media` 的「运营规则」里打开「已通过需求自动装配」。打开后运营循环每轮检查一次：每天最多执行 1 次，只取 `approved`，7 天内同一题目指纹不重复；生成知识包（`generated_by=auto-assembly`）并起一期、按平台生成文案；装配后按自动排期规则补发布时间，自动排期默认开启（ADR-081），关闭时回到不设时间。失败写 `demand_assembly_runs.status=failed` 与原因，当天不重试，页面下方能看到最近记录。关掉后行为与以前完全一致。

## 3. 当前状态（2026-12-09）

已完成并验证：

- 阶段 0–5 全部落地；需求主题、规则自动通过（留痕 / 可撤回）、生成知识包、闲鱼上架与交付、收入看板、销售反馈、交付与经营模块都已上线。
- 自媒体模块 `media`：期（episode）→ 各平台文案（copy）→ 轮播图 / 合集 → 发布（手动或自动）→ URL → 数据 → 线索 → 需求主题。
- 小红书已真实发出第一篇图文：`https://www.xiaohongshu.com/explore/6b153693000000001b028a05`，7 张图，合集「简历与求职」。
- 本机桥接 `scripts/media-bridge.mts`（`127.0.0.1:9400`，Bearer token）负责小红书页面填写与发布；公众号有官方 API 分支，缺凭据时改为在已登录编辑器里填好标题 / 正文 / 封面，停在发表前（ADR-070）；正文按真人语气改写并压到最多 2 个小标题，列表与自查项不画方框，剪贴板纯文本不放 Markdown（ADR-072、ADR-073）。
- 运营循环 `scripts/ops-loop.mts` 每 10 分钟一轮：订单同步、需求采集、自媒体 tick、每日排名快照，并探一次桥接写心跳。tick 以 `OPS_OWNER_SUB` 对应的主人身份执行（启动时校验用户存在），有进程内重入锁；自动发布跳过 30 分钟内的 `publishing` 文案，超时重试；每日口径按本机本地日期。
- `scripts/autostart.ps1` 开机拉起桥接与运营循环，`install-autostart.ps1` 创建的启动快捷方式带 `-App`，应用也一起起。
- 心跳写在 `data/ops/status.json`（`bridge.up`、`tick_count`、`loop_started_at`，以及 `ownerSub`、`publishMode`、`autoReviewEnabled`、`commentsEnabled`、`lastTickAt`），工作台「今日运营」卡与 `/admin/media` 顶部可见。
- 保活与掉线提醒（2026-12-07，ADR-078）：运营循环每轮检查心跳 / 桥接 `/health` / 平台登录态 / 应用 3000 端口，结果写 `status.json` 的 `checks`；连续 2 次失败才发一次告警，恢复发一次并清零，状态与历史在 `data/ops/alerts.json` / `alerts.jsonl`。独立看门狗 `npm run ops:watchdog` 负责发现运营循环停掉，`autostart.ps1` 会拉起；默认只写本机、`/admin/media` 可见。外部通知渠道要主人选定后配 `OPS_ALERT_WEBHOOK_URL`，仓库没有默认 URL。
- 2026-12-07 本机弹窗与公众号待发表提醒（自闭环 4 收尾）：通知渠道按主人选定启用 Windows 本机弹窗 `LocalToastNotifier`（WinRT toast，失败回退托盘气泡，spawn 失败不影响主流程），默认开启，`OPS_TOAST_DISABLED=1` 关闭；webhook 仍可选。公众号文案停在「等你点发布」时，每份文案每个本机本地日最多弹一次汇总，去重写 `data/ops/pending-publish.json`，`status.json` 与 `/admin/media` 显示「待发表 N 篇」，登记已发布后停止。
- 模型费用自动归集（2026-12-09，ADR-093）：`model-cost` 模块与迁移 `0037`。余额用现有 DeepSeek Key 调官方接口；逐日用量由本机桥接只读打开 `platform.deepseek.com/usage`。运营循环默认 06:00 后每天一轮，同日 upsert。交付与经营页新增「模型成本」区（余额 / 本月合计 / 最近 7 天 / 最后更新与来源 / 开关与手动采集），**不进收入看板，也不自动写经营开支**。真实余额已在库内；用量页在 ego 浏览器代理不可用或需要登录时记 `skipped`。见 `docs/modules/model-cost.md`。
- ego 采集不依赖系统代理（2026-12-09，ADR-095）：桥接每次调 ego 前只读 WinINET 代理并 TCP 探活；系统代理是本机回环但没监听时，临时在同一端口起纯转发中继（HTTP CONNECT / 绝对 URI / SOCKS5），跑完关闭，不改系统设置、不重启浏览器。结果新增 `proxy: system | direct | none | unavailable | unknown`；`unavailable` 的只读采集按 `skipped` 保留当天额度。2026-12-09 代理未监听时抖音作品数据真实采集成功（播放 7，其余 0），代理端口可连时行为不变。证据 `docs/reviews/2026-12-09-ego-proxy.md`。
- 数据反馈与内容迭代 v1（2026-12-09，ADR-096）：`media_copies.structure_template_ids` 记录生成文案时实际注入的结构模板 id；新增 `src/modules/media/logic/feedback-service.ts`，读近 90 天已发布作品与 `media_metrics`，按小红书 / 抖音 / 公众号分开，按模板、标题长度、正文长度、话题数、配图数、发布时段分桶。单桶 ≥3 条作品且平台观测 ≥7 天才下结论，不足写「样本不足，不下结论」且不调用模型；达到门槛才让现有模型给 ≤5 条带置信度与依据样本数的建议，模型不可用只出统计表。迁移 `0039_feedback_loop.sql` 新增 `feedback_analysis_runs` / `feedback_insights`，`media_settings` 新增每周开关、星期与时间（默认周一 06:30）。同一天只保留一份结果；运营循环每周窗口跑一次。`/admin/media` 新增「数据反馈」区与手动「立即分析」，只建议，不自动改模板、不改评分。2026-12-08 真实库副本分析：样本 2 条（小红书 1 / 抖音 1 / 公众号 0），0 个平台达标，未生成建议。证据 `docs/reviews/2026-12-09-feedback-loop.md`。
- 2026-12-07 每期自动封面与配图（自闭环第 3 项，ADR-077）：`prepareCopies` 与 `publishEpisode` 会用仓库内 `visual-templates.ts` / `visuals.ts` 生成 4 张图（小红书 3:4 封面、公众号 2.35:1 封面、流程图、数据卡或金句卡），落到 `data/ops/media-assets/episodes/<episodeId>/`；内容 hash 未变时跳过重复渲染。自动发布缺封面时停在 `manual` 并写原因，不调用桥接。Chrome 不可用只降级，不崩溃。
- 2026-12-07 订单归因（自闭环第 5a 项）：订单同步读本机工具返回的 `item_id` / `item_title`，按「平台商品 ID → 标题精确 → 短标题 ≥ 6 字符的包含」匹配本人 `listed` / `delisted` listing，唯一高置信才写 `revenue_entries.listing_id`；命中多条或低置信进待确认，不猜。历史订单用 `npm run delivery:map-orders` 回填，默认 dry-run，`-- --apply` 才写库。`/admin/delivery` 显示已归因 / 待确认 / 未匹配。收入口径不变。
- 2026-12-07 线索按规则自动转待审核需求（自闭环第 5b 项，ADR-080）：`media_settings.lead_auto_demand` 默认关闭；打开后粘贴导入、评论采集、单条新增写入线索时同步判断，有效字符 ≥ 8 且非纯表情 / 链接的新线索生成 1 条 `pending` 需求。来源记 `channel=lead`、`source_topic_id=lead:<leadId>`，线索回填 `demand_topic_id`；7 天内同指纹去重、每天最多 3 条，重复与超限写 `media_lead_demand_runs.skipped`。只做 pending，不送自动审核、不自动 approved、不新增长轮询。`/admin/media` 的「运营规则」可开可关。
- 2026-12-07 已通过需求自动装配（自闭环第 2 项，ADR-079）：`media_settings.demand_daily_assembly` 默认关闭；打开后运营循环每天最多 1 次，把 1 条 `approved` 需求生成知识包并起一期；7 天同指纹去重；产物 `generated_by=auto-assembly` 并保留 `demand_topic_id`；失败写 `demand_assembly_runs` 的 `failed` 与原因、当天不重试；不自动发布、不打分、不进内库。装配后按自动排期规则补 `publishAt`（ADR-081），自动排期关闭时不设。`/admin/media` 可开关并查看最近记录。证据 `docs/reviews/2026-12-07-self-loop-2.md`。
- 2026-12-07 内容自动排期（ADR-081）：`media_settings.auto_schedule_enabled` 默认开启、`auto_schedule_time` 默认 `20:00`（本机时区），`/admin/media` 的「运营规则」可关可改。运营循环每轮先把 `publishAt` 为空且状态 `draft` / `ready` 的期排到下一个可用本地发布日；当天 20:00 已过排次日；每天最多 1 期，已有 `publishAt` 不覆盖。排期后文案 `draft → queued`、期 `ready → scheduled`，到期仍走既有发布：小红书 auto 交给桥接，公众号停在发表前。证据 `docs/reviews/2026-12-07-auto-schedule.md`。
- 2026-12-07 抖音图文接入（ADR-082）：`douyin` 从 `planned` 改为可发布的图文平台（不做视频）。限制按保守值——标题 20 字、正文 1000 字、话题最多 5 个、图片最多 12 张且至少 1 张、封面 3:4，复用每期 1080×1440 封面与正文图。`prepareCopies` 走去 AI 味改写，生成短标题、口语正文和 3–5 个话题；模型不可用时退回纯文本。发布走本机桥接 `media-bridge.mts` 的抖音图文分支（同一个 `media-publish` Space），登录态失效 / 页面改版 / ego 无结果返回 `manual` 并写原因，不点发布、不写假 URL。自动排期到点与小红书同规则，缺封面或正文图停在 `manual`；公众号待发表提醒只针对公众号，不受影响。真实发布未验证，需要主人先在 ego lite 的 `media-publish` Space 扫码登录抖音。证据 `docs/reviews/2026-12-07-douyin.md`。
- 2026-12-07 选题雷达 v1（ADR-083）：允许 ego lite 只读抓公开列表 / 热点页，给需求主题提供候选。迁移 `0031_radar.sql` 新增 `radar_settings` / `radar_candidates` / `radar_collect_runs`，并扩展 `demand_topics.channel`。小红书公开发现页、抖音公开热点页、B站公开热门页尝试采集；公众号与视频号没有公开的列表 / 热点 / 搜索页，固定 `skipped` 并写明原因。只存标题、公开链接、列表信号与 ≤120 字摘要，不搬正文、不下图、不存作者账号。每源每轮 1 次列表页、同源间隔 ≥30 秒、每源每天 ≤3 轮；运营循环每天 04:40 后触发（`RADAR_COLLECT_HOUR` 可改），总开关与每源开关默认开启、可一键关。审核区嵌在 `/admin/demand-topics`，通过只生成 `pending` 需求主题，不自动 approved、不自动装配。真实抓取未验证，需要主人保持小红书 / 抖音登录态。证据 `docs/reviews/2026-12-07-radar.md`。
- 2026-12-08 选题雷达 v1.1（ADR-086）：`radar_settings.keywords` 存领域关键词（默认简历 / 求职 / 转行 / 面试 / 应届），审核区可编辑，留空退回 v1 的首页 feed。小红书走 `search_result?keyword=`、B站走 `search.bilibili.com/all?keyword=`、抖音走 `douyin.com/search/<kw>`（登录态不可用时 `skipped`）；公众号 / 视频号仍无公开搜索入口。每源每轮只搜 1 个词，成功读到一页后按 `radar:keyword_index:<platform>` 轮换；`skipped` / `failed` 不前进。搜索候选 `signals` 带 `信号源=搜索:<词>`，指纹仍只按标题去重。限速与「跳过不耗额度」不变。迁移 `0033_radar_keywords.sql` 只加列；后续 `0034_radar_filtered.sql` 增加 `radar_collect_runs.filtered`，落库前按平台只收条目页 URL，搜索页 UI 噪声不写候选。真实抓取需重启桥接与运营循环；证据 `docs/reviews/2026-12-08-radar-v11.md`。
- 2026-12-07 作品数据自动采集（ADR-084）：`media_settings.metrics_auto_enabled` 默认开启，`/admin/media` 的「运营规则」可关。运营循环每天固定窗口（本地 `05:20` 后，`METRICS_COLLECT_HOUR` 可改）跑一轮：只取本人已发布、有公开链接的小红书作品，每次最多 5 个、每个作品每天最多一次；桥接 `POST /metrics/collect` 只读公开页的点赞 / 收藏 / 评论数，浏览读不到返回 `null`，不猜。写进同一张 `media_metrics`，新增 `collects` 与 `source`（`manual` / `auto`）；同天已有人工登记时自动跳过，人工后记会覆盖自动值。失败 / 跳过写 `media_metric_collect_runs` 与 `status.json`，页面可见；不写假数据、不采集他人作品。真实抓取未验证，需要主人保持小红书登录态后跑一轮。证据 `docs/reviews/2026-12-07-metrics-auto.md`。
- 2026-12-07 桥接接管空闲空间 + 跳过不耗额度（ADR-085，自闭环关键修复）：ego lite 的 `task.finish()` 后 `media-publish` Space ownership 回到 `user`（空闲），桥接六处分支统一改为 `claimTaskSpace(entry.id)` 接管后继续，不再把「空闲」当成「主人正在用」；未知 ownership 才跳过并写明实际值。被跳过的一轮不再消耗当天额度：作品数据整轮 skipped 释放 `metrics:last_run`，skipped 行不算今天已尝试（30 分钟后可重试、每作品每天最多 3 次含 skipped）；评论 skipped 只退避 30 分钟；雷达每日 3 轮只统计 ok / failed，整轮 skipped 释放 `radar:last_run`。分支与脚本片段共用 `src/modules/media/logic/space-ownership.ts`。改完需重启桥接与运营循环。证据 `docs/reviews/2026-12-07-bridge-claim.md`。
- 2026-12-08 后台导航与需求页整理：后台目录新增「运营」分组，需求主题、生成知识包、交付与经营、自媒体运营移入；收入看板只从菜单移除，`/admin/revenue` 页面与接口保留，直接访问仍可用。`/admin/demand-topics` 重排为收集状态 / 自己补一条 / 选题雷达三区，长说明收进可展开项；需求队列的状态筛选改为客户端局部刷新并保留 `?status=`，去掉「查看」按钮；雷达候选标题在新窗口打开。「已通过」列表连同「生成知识包」按钮迁到 `/admin/generated-packs` 顶部，下方生成物列表不变。证据 `docs/reviews/2026-12-08-admin-nav-demand.md`。
- 2026-12-08 生成知识包自动进外库草稿（ADR-087）：生成成功后自动建一条 `type=work / library=external / status=draft / source=ai_extracted / origin=self` 的对象（`source_type` 对作品为 NULL），可走 `draft → finished → published → practiced`；不打分、不自动进内库。分类与标签复用从批量导入抽出的 `classifyAndTag`（`src/server/services/tagging-service.ts`）：大类从现有分类词表选、小类体现为主题标签，只复用不新建；模型不可用 / 置信度 < 0.7 时草稿照常创建，分类「未分类」、标签空并写 `console.warn`。迁移 `0035_pack_object.sql` 给 `generated_packs` 加 `object_id`。真实生成草稿 `01M9A58ST8KWFNPRSY0XH05QCM`（分类「知识库」，标签「学习方法 / 批量导入 / 经验分享」）。证据 `docs/reviews/2026-12-08-pack-external.md`。
- 2026-12-08 交付与经营 / 自媒体运营页加页内目录与分区（ADR-088）：`AdminPageShell` 增加可选 `toc`，新增 `src/components/admin-toc.tsx`，只做锚点、平滑滚动与当前区块高亮；桌面 ≥1400px 右侧常驻，窄屏收成顶部 sticky 横向条。`/admin/delivery` 重排为概览 / 渠道 / 交付方式 / 订单归因 / 经营开支 / 本月每日；`/admin/media` 重排为概览 / 运行状态 / 内容与发布 / 作品数据 / 线索与需求 / 运营规则 / 平台。订单、每日明细与已发布期文案表可折叠；未改数据表、查询、评分、收入口径、权限与首页入口。证据 `docs/reviews/2026-12-08-admin-delivery-media.md`。
- 2026-12-08 选资产直接发布（ADR-089）：`/admin/media` 顶部「今日概览」后新增「选资产发布」（锚点 `media-asset-publish`，进页内目录）：可按关键字 / 内外库筛选并勾选多条资产，选小红书 / 公众号 / 抖音图文，选择立即发或排期。新增 `logic/asset-publish.ts` 适配层，每条资产用现有 `createEpisode({ sourceKind: "asset" })` 建一期，再走 `prepareCopies`；立即发走 `publishEpisode`（沿用 auto / manual、每日上限、缺图与失败降级），排期只写现有 `publishAt` 并转 `queued` / `scheduled`，到点仍由既有调度处理。多选 = 多条各发一篇，不合并；单条失败不影响其它资产；公众号仍停在发表前。新增 `GET/POST /api/admin/media/asset-publish`（无新表、新迁移、新发布器或调度器）；「最近提交」直接读 `media_copies`。证据 `docs/reviews/2026-12-08-asset-publish.md`。
- 2026-12-08 内容结构模板库 v1（ADR-091）：新增 `structure` 模块与迁移 `0036_structure_templates.sql`（`structure_templates` / `structure_samples` / `structure_runs`）。小红书 / 抖音 / B站复用选题雷达的公开搜索页与关键词，按点赞 / 播放阈值每源每轮取 ≤3 条；公众号走粘贴公开文章链接或 Bing `site:mp.weixin.qq.com <词>`。桥接只在页面内收敛结构统计（标题层级、段落数与长度、图片数量与首中尾位置、开头结尾类型），不存正文、不下图、不存作者。每平台把待归纳样本交给现有模型生成 ≤3 条 `draft` 模板；运营页 `/admin/media` 的「结构模板」区可改名、启用 / 停用，只有 `active` 模板作为「组织要求」注入公众号 / 抖音 prompt，小红书只在有模板时结构化改写；没有模板时生成路径不变。真实一轮写入小红书 3 / 公众号 3 / B站 3 条样本并生成 3 条/平台草稿，激活公众号与小红书各 1 条；抖音搜索页未读到公开条目，记 `skipped`。证据 `docs/reviews/2026-12-09-structure-templates.md`。
- 2026-12-09 第一列「运营」入口（ADR-092）：管理员图标栏在「系统」之后新增「运营」，第二列列出需求主题 / 生成知识包 / 交付与经营 / 自媒体运营；系统目录移除原运营分组，只留概览 / 分类与标签 / 账号 / 运维。四项运营页都配页内目录，需求主题与生成知识包新补锚点与分区；窄屏目录条支持毛玻璃，不支持时回落实底。未改四个页面的接口、数据、权限判断与收入口径，首页入口不变。证据 `docs/reviews/2026-12-09-nav-ops.md`。
- 2026-12-09 作品数据采集扩到抖音（ADR-094）：小红书维持原规则；抖音取 `platform=douyin` + `status=published`，不要求 `external_url`。桥接 `POST /metrics/collect` 按 `platform` 分支，抖音工单带 `{id,title}`，在 `media-publish` Space 只读 `creator.douyin.com/creator-micro/content/manage` 列表并滚动加载，不点开详情、不点赞 / 评论 / 关注。解析与标题匹配在 `src/modules/media/logic/douyin-metrics.ts`：计数支持千分位与 `万` / `亿` / `w`；列表标题需完全相同或以库内标题开头且边界是标点 / 空白 / 话题符号；0 命中、多条同名、一行对多作品、五项全空都 `skipped`，不猜。抖音数据写同一 `media_metrics`（`source=auto`，`note` 带「抖音创作中心」），迁移 `0038_douyin_metrics.sql` 把运行记录的平台 CHECK 扩到抖音。真实一轮：作品「应届生转行简历初筛通过法」播放 7、点赞 0、评论 0、分享 0、收藏 0，已入库。证据 `docs/reviews/2026-12-09-douyin-metrics.md`。
- 当前测试：132 个文件（129 通过 / 3 跳过），1470 条（1465 通过 / 5 跳过）；`npm run build`（16.4.6）、`typecheck`、`lint`（0 error，23 条既有 warning）、`check:theme`、`check:contrast` 均通过。

## 4. 下一步做什么

严格按 `docs/22_TODO.md`，顺序是：

- **P0-1 公众号图文发布**：页面填写已落地（ADR-070 / ADR-072 / ADR-073）。缺官方凭据时，桥接在已登录的 `mp.weixin.qq.com` 编辑器里填好标题 / 正文 / 封面，停在「发表」前；公众号正文按真人文风改写，最多 2 个小标题，列表与自查项不画方框，剪贴板纯文本不放 Markdown。真实发表由使用者完成，再在 `/admin/media` 点「登记已发布」回填 URL。待使用者点发表并回填 URL 后，这一项才算完成。官方 API 分支仍未实测。
- **P0-2 统一分发**：已完成（ADR-071）。起一期时勾选目标平台（小红书 / 公众号），提交后一次生成文案；有排期进 `queued` / `scheduled`，手动和 auto 都能走。
- **P0-3 作品数据采集 v1**：手动登记与查看已完成；小红书已发布作品的公开数据已支持自动采集（ADR-084），抖音创作中心列表采集也已接入（ADR-094，默认开启，两个平台每轮各最多 5 个、每作品每天一次，写进同一张 `media_metrics`）。人工补录保留为兜底。公众号 / 视频号数据仍不采集。
- **P0-4 评论收件箱 v1**：先做粘贴导入 → 线索 → 需求主题；是否允许读取自己作品下的评论，等使用者拍板。
- **P0-5 掉线主动提醒**：已完成（ADR-078）。检查、状态机、去重、页面与看门狗已落地；本机弹窗已按主人选定默认启用，`OPS_TOAST_DISABLED=1` 可关；webhook 仍需主人填 `OPS_ALERT_WEBHOOK_URL`，仓库不含 URL 或密钥。公众号待发表提醒也已在同一运营循环里。
- P1 / P2 见 `docs/22_TODO.md`：抖音图文已完成（ADR-082），抖音视频、视频号、公众号留言、失败重试、自动回复草稿、评论聚类、视频素材、跨平台复盘仍在待办。

## 5. 铁律（违反就不要做）

- 不删除数据、不删除文件来「整理」，不执行 `docker compose down -v`。
- 不把密钥、token、Cookie、`.env.local` 写进仓库或文档；平台数据库不存账号密码。
- 不用非官方接口或个人账号采集抖音、快手、小红书、B 站、X；**例外**是 ADR-083 的选题雷达——只读公开列表 / 热点页、限速、可一键关、不搬正文、不存作者账号，且只通过本机桥接 + ego lite 既有 Space 打开页面。**发布侧**同样允许通过本机桥接 + ego lite 专用 Space 使用现有个人账号。
- 不改现有首页入口；不换掉现有的上传、解析、检索、图谱、打分、归档、导出。
- 不改个人资产的六维 / 五维评分；不把未审核题目或生成草稿自动送去打分、自动写进知识库。
- 不接入小暴通；不把 AI 成本或其他开支混进收入看板。
- 不自行增加蓝图和 `docs/22_TODO.md` 之外的功能、平台或多账号矩阵。
- 阶段 5 之后的工作不是阶段 6；进度只写 `plan.md` 的「后续工作」。

## 6. 架构与改动规则

- 乐高原则：业务必须是自包含可删除目录；模块之间禁止直接 import 内部实现，只能通过 `src/shared/contracts/*` 或事件总线。
- 新表 / 新列必须写迁移：`drizzle/00NN_*.sql`，并同步 `drizzle/meta/_journal.json`；多条语句之间必须有 `--> statement-breakpoint`。
- 每个模块有自己的 `README.md` 与 `policy.md`；页面入口在模块的 `manifest.ts` 里登记。
- 服务端只读聚合放模块 `logic/`，页面只拿渲染需要的字段。
- 外部依赖（RAGFlow / LightRAG / Logto / 桥接 / 闲鱼工具）不可用时必须有明确降级：记 `skipped` / `failed`，不报 500，不伪造成功。
- 一级导航在 `src/core/layout/nav.ts`：工作台 / 检索 / 图谱 / 系统 / 运营。运营仅管理员可见，第二列由 `OperationsDirectory` 给出四项；新增运营页必须登记进 `src/components/directory.tsx` 的 `ADMIN_OPERATIONS`，否则会落回系统目录。首页用 `homeNavItemsFor`，不要给首页加运营入口。

## 7. 每做一件活的标准

1. 改动在模块目录内，跨模块只走 contracts。
2. `npm run typecheck`、`npm run lint`、`npm run build`、`npm run test` 全绿。
3. 更新 `plan.md`（后续工作）、`docs/05_CHANGELOG.md`、受影响的 `docs/modules/*.md`；踩过的坑写 `solutions.md`；完成项从 `docs/22_TODO.md` 划掉。
4. 不提交 `.env.local`、数据库、下载的压缩包、临时脚本。

## 8. 已知坑（都踩过，别再踩）

- 小红书发布页默认是「上传视频」tab；要点可见的「上传图文」（页面里有三份重复节点），之后文件输入才收 `.jpg/.jpeg/.png/.webp`。
- 小红书图片是追加不是替换；换图前先删旧图。发布按钮在 closed shadow DOM 里，用 `xhs-publish-btn._onPublish()`，先看 `submit-disabled`。
- 小红书正文 1000 字是**连标签一起算**的，工单里先算 `body + 标签`。
- 公众号官方 `freepublish/submit` 只返回 `publish_id`，不立刻给文章 URL；IP 白名单没配会报 `40164`，看起来像密钥错。
- Next.js 已从 16.4.3 升到 16.4.6（2026-12-07 安全公告修复），`next build` 不再以 SecurityFatalError 退出；旧的安全升级 worktree `D:/projects/pakp-security-upgrade`（分支 `security-upgrade`，提交 `b62e48c`，16.5.0）未合并，已被本次升级取代。
- 运营循环的 pid 文件是 `data/ops/loop.pid`；判活要用进程号，不要只看文件存在。
- ego-browser 调用要写脚本文件再执行，不要在命令行里塞整段代码；`setInputFiles` 之前注意系统权限弹窗。
- 抖音创作中心的视频和图文是两个入口：桥接先找图片输入框，找不到才点「发布图文」，再找不到就按页面改版返回 `manual`，不要点视频上传。抖音真实发布前先 `npm run media:login` 扫码，登录态只留在 `media-publish` Space。
- 桥接生成的是 ES module：顶层不许 `return`，路径要在生成时转成绝对路径（ego lite 运行时没有桥接侧的 `absolute()`），`task.finish({ keep })` 只收数组或 `"all"`；抖音点发布后会跳到内容管理列表，成功判定不能只看一闪而过的「发布成功」toast。十类脚本用 `--dump-scripts` + `node --check` 做语法回归，见 `tests/scripts/media-bridge-scripts.test.ts`。
- 自动配图依赖本机 Chrome，默认找 `C:\Program Files\Google\Chrome\Application\chrome.exe` 等常见路径；换机器或便携版用 `CHROME_PATH`。公众号封面在编辑器图片库里按文件名查找，所以文件名带内容 hash，别改回固定名；正文图片是本地路径上传，不走图片库。
- 公众号封面弹窗别硬等「确认」（ADR-090）：图片库未选中图片时「下一步」是 `disabled`，选图后要等 `selected` 和按钮可用再点；裁剪页的「确认」要等裁剪图加载后才可见。图片库项 / 按钮 / 上传 input 只在当前可见的「选择图片」弹窗里找，不要全局 `nth=-1`。封面任一步失败只关掉弹窗继续填正文和合集，最终返回 `manual` 并写明封面未设置，不要让整篇 `failed`。判定函数在 `src/modules/media/logic/wechat-page-selectors.ts`，用 `wechatPageHelperSource()` 注入脚本，别在桥接里另写一份。
- 选题雷达的选择器只在 `src/modules/radar/logic/adapters.ts` 里改，不要在桥接脚本里另写一套。公众号与视频号没有公开发现页，固定 `skipped`，不要为了「抓满」去读登录后台或接第三方搜索。小红书 / 抖音读到登录 / 验证提示时只记 `skipped`；不要循环重试、不要绕过验证。
- 雷达关键词（ADR-086）存在 `radar_settings.keywords`，空数组表示回退 feed；轮换索引在通用 `settings` 表的 `radar:keyword_index:<platform>`。只有 `ok` 轮才前进，skipped / failed 留在同一个词上，否则登录失效时会空转掉全部关键词。搜索 URL 模板的 `{keyword}` 由 `resolveRadarTarget` 编码替换，别在桥接里手拼 URL。
- 小红书作品数据采集与评论读取一样：直接打开笔记链接缺 `xsec_token` 会 404，必须先打开自己的主页再点开笔记。公开页通常不显示浏览数，桥接返回 `null`，库里记 0 并写备注；不要为了「填满」去猜或用创作后台的数字冒充公开数据。点赞 / 收藏 / 评论选择器失效时整条记 `failed`，不要把 0 写成真实值。
- 抖音作品数据采集（ADR-094）只读创作中心内容管理列表。列表标题按钮的文本是「标题 + 正文首行 + 话题」，所以匹配允许「以库内标题开头」，但后一个字符必须是空白 / 标点 / 话题符号；不能改成无条件包含，否则「简历」会吃掉「简历修改」。列表卡片选择器是 `article[class*="creator-work-card"]` 与 `[class*="creator-work-card__title"]`；计数按「标签后紧跟数字」解析，操作行里的「分享」不能串成指标。真实抓取时本机系统代理 `127.0.0.1:36600` 可能没监听；桥接现在会先探活，本机回环代理没监听时临时起同端口直连中继（ADR-095，不改系统设置，跑完关闭），结果记 `proxy: direct`。代理不可用且兜底不了时记 `skipped` 并保留原因，不写假数字；不要改成直接读接口或伪造数字。
- ego lite 的 Space `ownership === "user"` 是**空闲**，不是主人正在用。`task.finish()` 后它自然会回到 user；下一次要干活必须 `claimTaskSpace`。桥接六处分支共用 `src/modules/media/logic/space-ownership.ts`，不要只改其中一处。只有未知 ownership 才跳过。
- 自动采集 / 雷达 / 评论的 skipped 行是历史原因记录，不再拿来判定「今天已尝试 / 已消耗额度」。作品数据同一作品 skipped 后 30 分钟内不重试、每天最多 3 次；雷达每日 3 轮只数 ok / failed；评论 failed / skipped 统一退避 30 分钟。改这些计数时不要把 skipped 又算回额度里。

## 9. 卡住时

- 同一个点改 3 次仍不满意、两个方案互掐、规则越加越乱：停手，先输出升维报告（问题到底在哪一层、哪些做法可以不要、最终改法），不要继续抠细节。
- 需要使用者做的事（扫码、点发表、给凭据、拍板口径）：单独列出来，用【卡点】格式写清楚，不要自己猜。
- 卡点格式：

```text
【卡点】
问题：...
已尝试：...
根因假设：...
建议：换思路 / 需要用户信息 / 升维
```

## 10. 你第一次回复要做的

1. 用一句话确认你读完了 `AGENTS.md`、`plan.md` 后续工作、蓝图、`docs/22_TODO.md`。
2. 标注这次任务是【轻量】还是【标准/复杂】。
3. 给出你对 P0-1（公众号发布）的第一步动作和验证方式，然后开始做；不要重复问已经写在文档里的问题。
