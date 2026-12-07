# 24 · 知产工作台自闭环审计与最小自运转方案

> 审计日期：2026-12-07。范围：只读审计 + 新增本文；未改 `src/`、`tests/`、`drizzle/`、`scripts/`，未动 ego lite 空间，未做真实发布。
> 依据：`AGENTS.md`、`goal.md`、`plan.md`、`docs/20_FOLLOWUP_BLUEPRINT.md`、`docs/22_TODO.md`、`docs/03_DECISIONS.md`（ADR-048～076）、`docs/modules/*.md`、`src/modules/*/policy.md`、`scripts/ops-loop.mts`、`scripts/media-bridge.mts`、`docs/06_API.md`，以及 2026-12-07 对 `data/app.db` 与 `data/ops/status.json` 的只读查看。
> 判定口径：**自动**＝没有人工点击、由进程内 worker 或本机循环触发；**定时**＝按时间/每日窗口触发；**手动**＝页面或 HTTP 接口点一次；**缺失**＝代码里没有触发路径。本文只讨论蓝图与 `docs/22_TODO.md` 内的闭环，不提出新平台或新业务。

## 一、一句话结论

**现在离「每天不需要人操作也能转」还差三段：运营循环没有以主人身份跑（自动审核与到期发布实际看不到真实数据）、已通过需求不会自动变成知识包和一期、自动发布缺少封面图与稳定的存活提醒；公众号在 U3 之前永远停在「发表」前，闲鱼上架与成交归因仍断在本机工具和平台之间。**

## 二、全流程逐环节表

### ① 需求 / 内容采集

| 环节 | 触发 | 代码路径 | 数据落点 | 缺口 | 风险 |
|------|------|----------|----------|------|------|
| 手工补一条需求题 | 手动 | `/admin/demand-topics` 页面 → `POST /api/admin/demand-topics`；`src/modules/demand/logic/demand-service.ts:118-171` | `demand_topics` | 设计上就需要人补；没有自动补题入口 | 人不在就没有新题 |
| 抖音热点词 / X 近期搜索 | 定时（`DEMAND_COLLECT_HOUR`，默认 4 点后；应用进程与运营循环两个入口） | `src/server/demand-collect-worker-runtime.ts:47-69`；`scripts/ops-loop.mts:189-195`；`src/modules/demand/logic/tick.ts:42-72`；`src/modules/demand/logic/collect.ts:22-67`；`src/modules/demand/logic/channels.ts:51-58` | `demand_topics`、采集报告写 settings | 只接抖音官方热点词与 X 官方近期搜索；`.env.local` 当前没有 `DOUYIN_CLIENT_KEY` / `X_BEARER_TOKEN`，实际只能是 `skipped`；收的是热点词，不是具体用户问题 | 官方权限收紧；当天错过不补；密钥缺失时不会自动换渠道 |
| 只读读取自己作品下的评论 | 定时（每天最多一次；需 `commentsEnabled=1` 且桥接登录态可用） | `scripts/ops-loop.mts:215-231`；`src/modules/media/logic/comment-service.ts:303-508`；`scripts/media-bridge.mts:1013-1178` | `media_leads`、`media_comment_syncs` | 只支持小红书；只读自己已发布且有公开链接的作品；每次最多 5 条作品 / 50 条评论；评论只进线索，不自动转需求；公众号留言未接 | 登录态失效、页面改版；真实库当前 2 次 `ok`、1 次 `failed`（`task.finish` 参数问题已修） |
| 线索转需求主题 | 手动 | `POST /api/admin/media/leads/{id}`；`src/modules/media/logic/lead-service.ts:346-390`；`src/modules/demand/logic/demand-service.ts:118-171` | `demand_topics`（`channel` 固定写 `manual`） | 每条都要人点；转换后原始渠道丢失（小红书线索变成 `manual`） | 线索堆积；自动审核关键词可能误判 |
| 需求审核 / 规则自动通过 | 定时（media tick）但当前不生效 | `src/modules/media/logic/loop.ts:41-75`；`src/modules/demand/logic/auto-review.ts:204-331`；`src/modules/demand/logic/auto-review.ts:57-89` | `demand_topics`、`demand_auto_review_settings` | `scripts/ops-loop.mts:199` 调 `runMediaTick(handle.db)` 没传 actor；`loop.ts:45` 回落到 `system:media-loop`。真实设置属于 `gdv8t04dw4ca`，system 身份读不到，永远按默认「未开启」处理；真实库的设置表也是空 | 环停在 pending；**即使主人在页面打开自动审核，当前代码也不会生效** |

### ② 资产工作台

| 环节 | 触发 | 代码路径 | 数据落点 | 缺口 | 风险 |
|------|------|----------|----------|------|------|
| 上传内容 | 手动 | `POST /api/objects`、`POST /api/objects/{id}/content`；`src/modules/content/logic/content-service.ts`、`src/modules/content/logic/sync-service.ts` | `objects`、`content_refs`、`sync_jobs` | 上传动作本身人工；单条上传后不会自动提炼资产 | RAGFlow 不可用时只记 `skipped` / `failed`，不报 500 |
| 解析与同步 outbox | 自动（应用进程内 worker） | `src/instrumentation.ts:10-15`；`src/server/sync-worker-runtime.ts:29-62`；`src/modules/content/logic/parse-service.ts` | `content_refs.parse_status`、`sync_jobs` | 需要应用进程在跑，且 RAGFlow 配置完整 | 应用或 RAGFlow 停机时，工作台只降级，不会自动重启 |
| 作品 → 资产提炼 | 单条手动；批量导入时自动（`autoExtract`） | `POST /api/objects/{id}/extract`；`src/modules/asset/logic/asset-service.ts` 的 `extractAssetsFromWork`；`src/server/services/import-service.ts:1981` | `objects`（外库资产） | 单条上传没有自动提炼触发；真实库约 591 个作品 / 360 个资产，存量说明这一步长期靠人或批量导入 | 人工瓶颈；旧作品积压 |
| 未打分外库资产评分 | 自动（每 30 秒评一条）+ 手动批量 | `src/server/lifecycle-worker-runtime.ts:77-105`；`src/modules/asset/logic/lifecycle-service.ts:82-147`、`:448-457` | `lifecycle_jobs`、`objects.ai_status` | 只处理「外库 + 未打分」；模型失败 3 次后停在 `failed`，不自动重排；60–74 分要人复核 | 模型失败；真实库 5 条 `needs_review` |
| 人工复核 60–74 分 | 手动 | `POST /api/objects/{id}/review`；`src/modules/asset/logic/asset-service.ts` | `objects.ai_status` / `aiScoreDetail.review` | 没有自动复核；复核是质量门，不应自动化 | 高价值资产卡在外库 |
| 图谱同步 | 手动 | `POST /api/graph/sync`；`docs/06_API.md:2447` 起；`docs/06_API.md:3097` 明确「没有自动同步」 | LightRAG | 没有定时同步；单轮最多 50 个对象 | 图谱长期过期，检索/导出的图谱部分失真 |
| 知识包导出 | 手动 | `GET /api/export/knowledge-pack`；`src/modules/asset/logic/knowledge-pack-service.ts` | 响应文件，不落库 | 没有排期导出 | 不影响日常环，但「导出」不是自动 |
| 归档 / 使用度复核 | 归档手动；使用度每日自动 | `src/server/usage-review-worker-runtime.ts`；归档接口在 `src/app/api/objects/[id]/archive` | `objects`、`asset_usage_events` | 低价值资产不会自动归档；归档是人工判断 | 外库低价值资产长期堆积（真实库 355 条 `low_value`） |

### ③ 闲鱼交付

| 环节 | 触发 | 代码路径 | 数据落点 | 缺口 | 风险 |
|------|------|----------|----------|------|------|
| 从已通过需求生成知识包 | 手动 | `POST /api/admin/demand-topics/{id}/generate`；`src/modules/studio/logic/generation.ts:134-207` | `generated_packs` | 已通过题目不会自动生成；ADR-069 的「不做」明确写了「不因自动通过而自动生成」 | 人不在就断在这里 |
| 上架闲鱼 | 手动（平台侧走官方接口） | `POST /api/admin/generated-packs/{id}/list`；`src/modules/studio/logic/listing-service.ts:120-244`；`src/modules/studio/logic/xianyu-butler.ts` | `commerce_listings` | 真实库只有 1 条 `skipped`；真实商品走本机开源工具（ADR-060），平台不知道商品 ID | 交付链接、库存、下架都靠本机工具；平台侧无法自动重发 |
| 交付 | 手动 / 外部 | `GET /api/commerce/delivery/{token}`；`src/modules/studio/logic/listing-service.ts:264-295`；真实交付是本机工具的聊天全文 | `generated_packs` / 本机工具 | 平台下载链接只对官方上架记录 `listed` / `delisted` 开放；真实交付在聊天里，不在平台 | `APP_URL` 默认 `http://localhost:3000`；token 泄露只影响一份知识包 |
| 订单同步 | 自动（运营循环每 10 分钟） | `scripts/ops-loop.mts:178-187`；`src/modules/delivery/logic/order-sync.ts:82-138` | `revenue_entries` | 只读第 1 页 50 条；只写订单号、金额、`item_title`，不写 `listingId` | 订单多时漏单；成交无法归因到知识包 |
| 收入 / 销售反馈 | 自动派生（只读） | `src/modules/studio/logic/revenue-service.ts:263-293`；`src/modules/studio/logic/sales-feedback-service.ts:25-54` | 读 `revenue_entries` / `commerce_listings` | 归因要求 `listingId`；真实上架没有平台 `listing`，所以卖出也显示 0 | 把「没归因」误判成「卖不动」 |

### ④ 自媒体运营

| 环节 | 触发 | 代码路径 | 数据落点 | 缺口 | 风险 |
|------|------|----------|----------|------|------|
| 起一期 | 手动 | `POST /api/admin/media/episodes`；`src/modules/media/logic/episode-service.ts:101-172` | `media_episodes` | 没有从知识包自动起期 | 人不在就断 |
| 生成各平台文案 | 随起期 / 手动 prepare | `src/modules/media/logic/copy-service.ts:288-448`；公众号改写 `src/modules/media/logic/wechat-article.ts` | `media_copies` | 触发仍靠人；公众号改写是模型调用，失败退回原稿 | 模型不可用或慢；文案质量需抽检 |
| 封面 / 配图 | 手动 | `media_copies.images` / `coverPath`；桥接 `scripts/media-bridge.mts:209-215`（小红书必须有图）、`:604-641`（公众号页面封面）、`:917-919`（公众号 API 封面） | `data/ops/media-assets`（本机文件） | 没有自动生成封面/配图；没有图时小红书直接失败，公众号只能停在 `manual` | 自动发布永远差一张图 |
| 排期 / 发布 | 定时（运营循环每 10 分钟）但当前不生效；手动兜底 | `scripts/ops-loop.mts:197-213`；`src/modules/media/logic/publish-service.ts:342-374`；`src/modules/media/logic/loop.ts:41-75`；`src/modules/media/logic/publish-service.ts:192-229` | `media_episodes` / `media_copies` | actor 不匹配；真实库 `publishMode=manual`；桥接不可用退回 `manual`；公众号页面模式永远 `manual`；没有重叠锁 | 重叠 tick 可能重复发：`publish-service.ts:238-255` 的自动分支只跳过 `published`，不跳过 `publishing` |
| 作品数据登记 | 手动 | `POST /api/admin/media/metrics`；`src/modules/media/logic/metrics-service.ts:250-310` | `media_metrics` | 不抓页面；每天要人登记（P0-3 的设计） | 「今日运营」数据滞后；无人值守时数据不会自己回来 |
| 心跳 | 自动写、页面只展示 | `scripts/ops-loop.mts:240-250`；`src/modules/media/logic/ops-status.ts:33-66`；`src/components/workspace-view.tsx:318-330` | `data/ops/status.json` | 没有主动通知；`stamp()` 写 UTC，页面直接截 `HH:MM` 当本地时间显示 | 停了没人知道；页面时间比本地慢 8 小时 |

### 横切

| 事项 | 现状 | 代码路径 | 风险 |
|------|------|----------|------|
| 开机自启 / 保活 | 只在用户登录时拉起；`loop.pid` 只在启动时检查；应用、桥接、循环崩溃后没有 watchdog | `scripts/install-autostart.ps1:18-25`；`scripts/autostart.ps1:61-95` | 「开机自启」不等于「持续在跑」；任一进程挂掉，闭环静默停摆 |
| 主人身份 | `OPS_OWNER_SUB` 有硬编码默认值 `gdv8t04dw4ca`；`.env.local` 当前没写这个变量 | `scripts/ops-loop.mts:27` | 换账号、多人使用或 sub 变更时静默空跑；媒体 tick 甚至完全没传这个 actor |
| 每日日期口径 | 有的用本地日期，有的用 UTC 日期 | `scripts/ops-loop.mts:55-57`；`src/components/workspace-view.tsx:322-324`；`src/modules/media/logic/publish-service.ts:231`；`src/modules/media/logic/settings-service.ts:107-129`；`src/modules/media/logic/comment-service.ts:309-310` | UTC+8 下「每日上限」「每天只读一次评论」会在本地 08:00 重置或重复，不是自然日 |
| 循环重入 | `setInterval` 没有运行标志；发布自动分支不跳过 `publishing` | `scripts/ops-loop.mts:270-272`；`src/modules/media/logic/publish-service.ts:238-255` | 一轮超过 10 分钟时两轮重叠，可能重复调用桥接、重复发布 |
| 应用进程内的资产 worker | 需求采集、评分、解析、导入都在 Next 进程内挂定时器 | `src/instrumentation.ts:10-29` | 运营循环只管订单/媒体/快照；应用进程挂了，资产工作台的自动评分和解析也停，但运营循环还会显示「在跑」 |

## 三、真实库与运行时快照

2026-12-07 09:02 本地（`status.json` 里是 01:02 UTC）只读查看，不写库：

| 对象 | 当前值 | 说明 |
|------|--------|------|
| `media_settings` | 1 行：`publish_mode=manual`、`daily_limit=3`、`comments_enabled=1` | 评论只读已打开；自动发布没开 |
| `demand_auto_review_settings` | 0 行 | 规则自动通过未配置，默认关闭 |
| `demand_topics` | 7 条 `approved`，0 条 `pending` | 都是 `manual` 渠道，备注「上架后补录」或为空 |
| `generated_packs` | 8 份 | 生成链路已跑通 |
| `media_episodes` | 1 期 `published` | 人工起期并发布 |
| `media_copies` | 小红书 1 条 `published`、公众号 1 条 `published` | 两条都已回填真实链接 |
| `commerce_listings` | 1 条 `skipped` | 没有官方凭据；真实商品不在平台表里 |
| `revenue_entries` | 0 条 | 收入看板还没有真实入账 |
| `objects` | 591 个作品（外库）；360 个资产（外库 355 条 `low_value`、5 条 `needs_review`；内库 13 条 `approved`、2 条 `unscored`） | 工作台有存量，但外库低价值占多数 |
| `lifecycle_jobs` | 8 条 `done` | 自动评分跑过，但没有形成出售闭环 |
| `media_leads` | 1 条 `pending` | 评论已读进来，还没转需求 |
| `media_comment_syncs` | 2 条 `ok`、1 条 `failed` | 最新一轮读到 1 条作品 / 1 条评论 / 1 条线索 |
| `data/ops/status.json` | `bridge.up=true`、`wechatApi=false`、`tick_count=19`、`updated_at=2026-12-07 01:02:15` | 桥接在线，公众号没有官方 API；循环心跳存在，但没有主动告警 |

结论：**手工链路已经证明能跑通（1 期、2 篇发布、8 份包）；自动链路没有被证明，因为自动审核没配置、发布模式是 manual、上架是 skipped、收入是 0、线索停在 pending。** 当前真实库不支持「无人值守」这一说法。

## 四、最小自运转版本（5 项）

只列 5 项。第 1–3 项是「不改变现有业务行为」的补齐；第 4–5 项里有一部分需要主人改写已有 ADR，不能由 worker 自行决定。

| 优先级 | 项 | 补什么 | 依赖谁 | 是否触碰铁律 |
|--------|----|--------|--------|----------------|
| P0 | 1. 运营循环身份与幂等 | 让自动审核、到期发布真正作用在主人账号上；防重叠发布；统一本地日期 | worker；主人打开一次 auto 开关 | 否 |
| P0 | 2. 已通过需求 → 知识包 → 一期 | 每日限量装配，默认关闭；只写 `generated_packs` / `media_*` | worker；**主人改/豁免 ADR-069** | 是（ADR-069「不因自动通过而自动生成」） |
| P0 | 3. 每期自动封面 / 配图 | 生成封面 + 至少一张正文图，填 `coverPath` / `images` | worker；主人确认模板风格 | 否 |
| P1 | 4. 保活与掉线提醒（P0-5） | 心跳、桥接、登录态、应用端口检查；本地时间显示 | worker；主人选通知渠道 | 否 |
| P1 | 5. 回流与归因 | 订单按商品映射回填 `listingId`；线索按规则转待审核需求 | worker；**主人改/豁免 ADR-074** | 5a 否；5b 是（ADR-074「不自动转需求」） |

### 1. 修运营循环的身份与幂等（P0，必做）

**补什么**

- `scripts/ops-loop.mts` 把 `OWNER` 对应的 actor 传给 `runMediaTick`，不要让它回落到 `system:media-loop`；或把 `runMediaTick` 的默认 actor 改为 `OPS_OWNER_SUB` 并在启动时断言该用户存在。
- `status.json` 写入 `owner_sub`、`publish_mode`、`auto_review_enabled`、`comments_enabled`，页面能直接看到「为什么没动」。
- 加 tick 重入锁（`__opsTickRunning` 或数据库认领），并让 `publishEpisode` 自动分支跳过 `publishing`（或加 `publishing_started_at` 超时锁）。
- 把 `publishedToday`、`ranToday` 的日期口径统一成本地日期（或明确写 UTC 并在页面标注）。

**验收标准**

- 单测：同一到期期连续两次 tick，只调用一次 bridge；第二次看到 `publishing` 不再发。
- 单测：`publishMode=auto` + 假桥接，`dispatchDueEpisodes` 返回 `dispatched=1`；自动审核打开时，命中规则的 `pending` 变成 `approved`。
- 真实：主人把 `publishMode` 切 `auto`、自动审核打开后，运营循环的 `status.json` 出现非 0 的 `dispatched` / `approved`；手动模式行为不变。

**工作量**：0.5–1 天。**风险**：低；只动调度身份与锁，不动评分、内容与发布结果。**依赖**：worker；主人做一次配置。

**铁律**：不碰。

### 2. 已通过需求 → 知识包 → 一期（P0，闭环核心，需主人拍板）

**补什么**

- 在 `media` 或 `studio` 内增加一个每日装配函数（不新建模块）：选 1 条 `approved`、近 7 天没有生成过知识包的题目 → `generateKnowledgePack` → `createEpisode({ sourceKind: "pack" })` → `prepareCopies`（先生成 `draft` / `queued` 文案）。
- 只写 `generated_packs`、`media_episodes`、`media_copies`；不写 `objects`、不排 `lifecycle_jobs`、不进内库；生成物继续带「生成内容」标记。
- 默认 `dailyAssembly=false`；每日最多 1 条；写审计 `media.daily_assembly`；生成失败只记 `failed`，不重试到死。

**验收标准**

- 测试：1 条 `approved` 题目 + 假模型 → 一轮恰好 1 份 pack、1 期、1 条文案；同日再跑 0 条；`objects` 无新行、`lifecycle_jobs` 无新任务。
- 生成物 `generated=1`，正文含「生成内容」标记；微信文案仍走原有改写，失败退回原稿。
- 主人能在页面上看到「今天自动装配了哪条题目」，并能关掉。

**工作量**：2–3 天。**风险**：内容质量下降/凑数；模型成本；重复生成。**缓解**：一天一条、只用 `approved`、7 天去重、默认关闭、生成后人工抽检。

**依赖**：worker；**主人必须修改或豁免 ADR-069 的「不因自动通过而自动生成」条款**。不改这一条，本项不能做，闭环只能停在「人点生成」。

**铁律**：触碰 ADR-069；不改评分、不进内库、不自动打分。

### 3. 每期自动封面 / 配图（P0，发布前置）

**补什么**

- 在 `media` 模块生成 1 张封面 + 至少 1 张正文图/轮播图，写到 `data/ops/media-assets/<episodeId>.png`，填 `media_copies.coverPath` / `images`。
- 复用本机 Chrome 渲染；现有 `data/ops/media-assets/build-wechat-visuals.mjs` 是未入库的本机脚本，先迁成仓库内脚本或模块，别在审计任务里直接改 `scripts/`。
- 正文里不留 `{{flow}}` / `{{data}}` 占位；图片顺序与文案段落一致。

**验收标准**

- 新一期生成后 `images.length >= 1`、`coverPath` 非空。
- 小红书 dry-run 能走到发布按钮前；公众号页面填写能设置封面，`filled.cover=true`；正文无占位词。
- 图片缺失时仍按现有规则停在 `manual` 并说明缺哪张，不插破图。

**工作量**：1–2 天。**风险**：视觉质量、字体/Chrome 依赖、模板同质化。**缓解**：2–3 套模板 + 抽检。

**依赖**：worker；主人确认模板风格。**铁律**：不碰。

### 4. 保活与掉线提醒（P1，对应 `docs/22_TODO.md` P0-5）

**补什么**

- 每轮检查：`data/ops/status.json` 新鲜度、桥接 `/health`、ego lite 登录态、应用端口 3000；任一超过 10 分钟失活，走一个通知渠道（邮件 / webhook / 桌面通知，渠道由主人选）。
- 页面「上一轮」改成本地时间；`status.json` 同时保留 UTC 与本地字段，避免再出现 01:02 / 09:02 的错位。
- 同一故障去重，恢复后停止提醒；连续 2 次失败才报，避免抖动。

**验收标准**

- 手动杀桥接或运营循环，10 分钟内收到一次提醒；恢复后不再重复。
- 页面显示时间与本地时钟一致；`status.json` 能看出是哪个组件失活。
- 不误报正常的「没有到期内容」。

**工作量**：0.5–1 天。**风险**：通知渠道凭据、误报/漏报。**依赖**：worker；主人选渠道（若用外部通知则提供凭据）。**铁律**：不碰。P1-4 的发布失败自动重试不在本轮。

### 5. 回流与归因（P1，部分需主人拍板）

**5a 成交归因（不碰铁律）**

- 在本机工具商品与 `generated_packs` 之间建立可维护映射（页面选择或配置文件），订单同步按 `item_title` / 外部商品 ID 回填 `listingId`。
- 验收：模拟订单同步后 `salesForPack` 计数 1；未匹配仍记收入但不归因，不报错。
- 工作量 0.5–1 天；风险是标题改名导致匹配失败。

**5b 线索按规则转需求（需主人改/豁免 ADR-074）**

- 复用现有 `convertLeadToDemand`；只对满足规则（长度、关键词、去重）的线索自动转 `pending`，再走 auto review；默认关闭。
- 验收：测试 1 条线索 → 1 条 `pending` 需求；不重复；不存评论者身份。
- 工作量 0.5–1 天；风险是闲聊灌入需求池。

**依赖**：worker；5b 需要主人修改 ADR-074 的「读取结果不自动转需求」。**铁律**：5a 不碰；5b 触碰 ADR-074。

## 五、明确不做

- 不做多账号、账号矩阵、铺货式重发；不把「自动发布」扩成多平台多账号。
- 不做抖音、视频号的发布（仍是 `planned`），不假装已支持。
- 不做非官方采集，不绑个人账号抓页面，不扩大「只读自己作品评论」这个窄例外。
- 不自动回复评论/私信；P2-1 以后也只生成草稿、人工确认。
- 不改六维/五维评分、75/60 阈值、实践结算、使用度规则；不自动把生成物写进 `objects` 或内库，不自动打分。
- 不替用户点公众号「发表」，不伪造文章 URL；没有 U3 时公众号就是每天一次人工确认。
- 不自动订购闲管家套餐，不绕过官方接口；本机开源工具路径按 ADR-060 保持现状，不在本轮扩自动化。
- 不把 AI 成本或其他开支混进收入看板；不改收入口径。
- 不做自动改价、自动重发、自动下架、自动选品。
- 不做多用户/租户隔离、SaaS 化、权限重构。
- 不改首页入口，不删数据，不执行 `docker compose down -v`。
- 不新增蓝图与 `docs/22_TODO.md` 之外的平台或业务；本文只把已有能力接成闭环。

## 六、与现有文档的关系

本文是审计，不是排期，也不覆盖 `docs/20_FOLLOWUP_BLUEPRINT.md`、`docs/22_TODO.md`、`goal.md`、`plan.md`。

- 如果主人批准第 1、3、4 项：按现有 TODO 追加条目，进度仍只写 `plan.md` 的「后续工作」。
- 如果主人批准第 2 项：先改 ADR-069，再拆任务；不先写代码。
- 如果主人批准第 5b 项：先改 ADR-074；5a 可以独立做。
- 公众号无人值守的前提是 U3（`docs/22_TODO.md` 的 AppID/AppSecret + IP 白名单）；没有 U3 时，只能做到「发布前停住」，不能对外宣称全自动。

## 七、验证方式

- `npm run typecheck` 已在 2026-12-07 实跑通过，退出码 0。
- 真实库与 `status.json` 只用只读方式查看，没有写库、没有改状态。
- 本文只新增 `docs/24_SELF_LOOP_AUDIT.md`；`src/`、`tests/`、`drizzle/`、`scripts/` 未改。
