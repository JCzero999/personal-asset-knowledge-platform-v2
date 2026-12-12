# media

自媒体运营。资产工作台的产物可以走闲鱼交付，也可以走这里做成图文；两条是并列分支，不是先后步骤。

页面在 `/admin/media`，入口在「运营」里。工作台概览另有一张只读的「今日运营」卡。首页入口不动。

## 页面结构

2026-12-09 起 `/admin/media` 按操作阶段分三段（ADR-109），默认「生产」。2026-12-10 起同一页改成看板：待办 / 待发 / 异常是三张指标卡（口径与跳转锚点不变），三个阶段仍是 Tab，当前阶段下先铺与页内目录同名的编号卡。编号卡一次只打开一块：进入阶段时显示该阶段第一块；地址栏带 `#锚点` 时显示那一块；再点另一张编号卡就换成那一块，同组其余块收起、不往下堆。组件仍挂载，表单状态保留。内容与发布打开时，待发表、起一期、内容期仍一起出现。区块顺序与目录、`MEDIA_GROUPS` 一致。

- **生产**：结构模板、视频工位、内容与发布、线索与需求；
- **发布**：登录状态、最近发布记录与选资产发布、运行状态、运营规则、平台；
- **数据**：今日概览、作品数据、数据反馈。

Tab 只切换阶段。阶段内一次一块，锚点（`#media-structures`、`#media-data` 等）仍会切到对应阶段并打开那一块；切换不丢表单与展开状态。右上角「列表 / 河系」不变。页内目录按三段加小标题，桌面端收成右侧索引卡，点目录项同样只打开那一块；右侧第二列导航不变。原有区块：

1. **今日概览**：今日发布 / 阅读 / 互动 / 待处理线索，以及桥接与运营循环心跳；
2. **登录状态**（ADR-109）：七个平台 / 服务的登录或可用状态、上次检测、检测方式与去登录指引，见下节；
3. **选资产发布与最近发布记录**（ADR-089 / ADR-119）：先显示最近发布记录（平台、发散度、状态、链接、最近更新、按渠道重发），再显示资产搜索、目标平台、发散度与立即发 / 排期；
4. **运行状态**：保活检查、当前故障与最近告警；
5. **内容与发布**：公众号待发表清单、起一期表单、内容期列表。每期的多平台文案表可折叠，已发布期默认收起；
6. **作品数据**：登记作品数据、近 7 天记录与合计、自动采集记录；
7. **数据反馈**（ADR-096）：上次分析时间与窗口、各平台分桶统计表、建议列表、样本是否足够的提示，以及手动「立即分析」；
8. **线索与需求**：录线索表单与线索箱；
9. **运营规则**：发布方式、自动排期、评论读取、自动审核、数据反馈每周分析等开关，以及需求自动装配记录；
10. **平台**：平台能力与状态表。

目录在桌面 ≥1400px 常驻右侧，窄屏收成顶部横向条；只做页内定位，不改查询、发布、采集、审核与权限判断。

## 发布页改版与内容发散度（ADR-119）

- **顺序与布局**：发布 Tab 固定为登录状态 → 最近发布记录 → 选资产发布，复用原 `media-asset-publish` 锚点，不新增锚点或河系卫星。最近记录是 7 列表格（资产 / 平台 / 发散度 / 状态 / 链接 / 最近更新 / 操作），平台列 74px 且不换行；长错误默认 2 行截断、可展开；状态用彩色徽标；1440 桌面完整放下、不横向滚动；≤800px 每条记录变卡片，字段名由 `data-label` 提供，重发按钮保留。
- **自动刷新**：`GET /api/admin/media/asset-publish/recent?limit=` 只读现有 `media_copies`。有排队中 / 发布中时 5 秒轮询，空闲 20 秒；页面隐藏暂停、回来立即补一次；显示「x 秒前更新」；提交发布或重发后派发 `media-publish-changed` 立即刷新。
- **按渠道重发**：`POST /api/admin/media/asset-publish/republish` 支持单条 `{ copyId, channel }` 与 `{ allFailed: true }`（一批最多 20 条）。只接受 `failed / paused / manual`；先置 `queued` 并写审计 `media.copy.republish`，再用 `publishEpisode` 的 `copyIds` 只尝试这一条，登录预检、每日上限、配图与桥接降级规则不变；不新建期、不重新生成文案、不动其他渠道。
- **内容发散度**：`faithful` 忠实整理（选资产发布默认）/ `polish` 轻度润色 / `creative` 发散创作，持久化在 `media_copies.divergence`（可空 + CHECK，迁移 `0052`）。`faithful` 完全不调用模型：公众号保留 Markdown、只去掉与标题重复的首行 H1 并补配图占位；小红书 / 抖音用完整纯文本，生成阶段不截断。`polish` 共用 `POLISH_RULES` 并检查原句、段落、数字、步骤，不合格重试一次后回退原文；`creative` 沿用原模型路径。
- **边界**：重发只重试现有文案，不改档位、不重新生成；平台登录态不可用时仍按原规则降级 `manual`，不伪造平台成功。

## 登录状态与发布前预检（ADR-109）

- **范围**：抖音、小红书、视频号、公众号、闲鱼（本机工具 9000）、RAGFlow、LightRAG。前五个是账号类平台，后两个是外部服务。
- **状态**：`ok`（已登录 / 可用）、`missing`（未登录 / 鉴权失败）、`unknown`（读不到）。页面按平台显示「已登录 / 未登录 / 未知 / 可用」，并给出上次检测时间、检测方式、说明与去登录命令。拿不到就记 `unknown` 并写原因，不猜成未登录。
- **检测方式**（全部只读）：
  - 抖音 / 小红书 / 视频号 / 公众号：本机桥接 `POST /login-status`，在 ego lite 的 `media-publish` Space 里只读打开创作中心 / 发布页 / 公众号后台 / 视频号助手，判断是否跳到登录页或扫码页；不点击、不填表、不扫码。公众号配置了 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时按「官方凭据已配置」记已登录，说明里注明未校验接口可用性。
  - 闲鱼：读 `data/xianyu-auth.json` 的 JWT 有效期，检测本身只读不续期；没有 token 记未登录，过期但还有 refresh token 记未知。说明里同时报「自动登录可用 / 不可用」（只看 `.env.local` 是否配置 `XIANYU_ADMIN_PASSWORD`，不触发登录）。登录状态页的闲鱼项有「重新登录」按钮，走 `POST /api/admin/media/login-status/xianyu` 的同一恢复链（refresh 优先，失败再用账号密码），成功后验证 `/api/v1/items` 并让本机桥接把 ego lite 的工具页面写入当前 token（ADR-114）。
  - RAGFlow：`GET /v1/system/version`；LightRAG：`GET /health`。200 记可用，401 / 403 记未登录，连不上记未知。没配置地址记未登录。
  - 桥接未配置或连不上时，账号类平台统一记未知，说明「没有配置本机发布桥接」或「桥接不可达」，不拖垮页面和运营循环。
- **存储**：`login_status_snapshots` 只追加不更新，字段为平台、检测时间、状态、说明（≤300 字）、来源（`ops-loop` / `manual` / `pre-publish`）；不存 Cookie、token 或页面内容。页面读每个平台最后一条，登录页另列最近 60 条历史。
- **节奏**：运营循环每轮调用 `runDailyLoginSnapshot`，本机日历同一天已检测过就跳过；「立即刷新」60 秒冷却，进行中的请求合并。摘要写 `status.json` 的 `media.login`。
- **发布前预检**：`publishEpisode` / `dispatchDueEpisodes` 接受 `loginGuard`，一轮内每个平台只探一次。目标平台明确 `missing` 时不执行该平台动作、不调桥接，文案状态置 `paused` 并写「未登录，已跳过：…」，计入 `skipped`，审计记 `blockedPlatforms`，同时用既有 `OpsNotifier` 提醒去登录；`unknown` 不拦截。全部文案已 `manual` / `paused` 的期不再被 tick 反复调度，修好登录后按原规则重新发布。
- **边界**：不自动扫码、不续期登录、不绕风控；不把未知当未登录；公众号发表流程不变。

## 能力

- **直接选资产发布（ADR-089 / ADR-119）**：`/admin/media`「选资产发布」可搜索并勾选内库 / 外库资产，选小红书 / 公众号 / 抖音图文与内容发散度（默认忠实整理），选择立即发或排期。适配层把每条资产按现有 `createEpisode({ sourceKind: 'asset' })` 建一期，再走 `prepareCopies` / `publishEpisode` / `publishAt` 原链路：多选资产 = 多条各出一期、各发一篇，不合并；每个选中平台各生成一份文案。立即发按当前运营规则执行（`publish_mode=manual` 默认走 `draft`：桥接把图片 / 标题 / 正文 / 标签 / 封面填好并停在最终发布按钮前，不点击；`auto` 才交给桥接自动提交；没桥接停在发布前），失败仍降级 `manual`、不伪造成功；排期只写现有 `publishAt`，文案转 `queued`、期转 `scheduled`，到点由 `dispatchDueEpisodes` 处理。单条资产失败只记在该条结果里，不中断整批；每平台每日上限、公众号停在发表前、不点多账号等规则不变。最近发布记录直接读 `media_copies` 的资产来源记录，可自动刷新并按渠道重发（见上节）。
- 从生成知识包、外库资产或手写内容起一期。
- 起一期时勾选目标平台（当前为小红书 / 公众号 / 抖音图文），提交后一次生成这些平台的文案；不用先建期再逐平台生成。
- 按平台规则生成文案：小红书截断标题、去 Markdown、抽标签；公众号正文先由已配置模型按真人语气改写，保留全部步骤、自查项和数字，失败退回原稿，再渲染成内联样式 HTML。抖音图文走同一套去 AI 味规则，改成口语化正文、短标题和 3–5 个话题，模型不可用或输出不合格时退回纯文本。全篇最多 2 个色条小标题，多出来的标题并进自然段；列表、自查项、引用块和分隔线都不画符号与方框。公众号默认带 1 张 6 步流程图和至少 1 张重点图：生成侧自动补 `{{flow}}` / `{{data}}` 占位，并由仓库内配图管线生成本地图片、替换成真实路径；图片由发布侧上传到编辑器，不在正文里留占位词。重新生成沿用这一期已有文案的平台，不把未选的平台建出来。
- 排期进入队列：有 `publishAt` 的期，文案状态为 `queued`（排队中）、期为 `scheduled`（已排期）；没有排期时文案为 `draft`（文案已备）、期为 `ready`（待发布）。手动点「发布」或运营循环 auto 调度都从这份队列走。
- 内容自动排期（默认开启，ADR-081）：新一期生成后，把 `publishAt` 为空且状态为 `draft` / `ready` 的期排到下一个可用本地发布日的指定时间（默认 20:00）。当天时间已过排次日；每天最多排 1 期，已有 `publishAt` 不覆盖，已有排期的本地日期会占位、积压按天顺延。排期后文案从 `draft` 转 `queued`、期转 `scheduled`，之后仍走既有到期发布；关闭开关时行为回到「人工设发布时间」。
- 一期可带多张轮播图（小红书最多 18 张，抖音图文最多 12 张、至少 1 张），按顺序保存和发布；合集 / 系列单独登记，文案可挂到某个合集。发布前统一做内容管理（ADR-135）：按文案标题、一期主题、话题与已登记合集的名称 / 简介做词面匹配，匹配到一个才下发；文案已手动挂合集时直接用。平台没有合集、没有匹配或两个候选同分时不硬选，文案停在发布按钮前并提示先在平台创建合集、再 `POST /api/admin/media/collections` 登记。已发布登记会把合集名写进审计。
- 内容管理字段（ADR-135）：小红书 / 抖音在正文填完后逐条在页面选中真实话题（`copy.tags`），并按「合集」入口选同名合集；公众号补 `WECHAT_MP_AUTHOR` 配置的作者（页面为空时），原创声明不自动勾选。标题、正文 / 作品描述、图片 / 封面、话题、合集、作者只在素材能提供时填；地点、原创声明等留空并记录。桥接返回页面读回的合集名 / 话题数，结果写入 `media_copies.content_management`，最近发布记录显示「合集 / 已补 / 留空」，草稿提示带「合集已选：X；已补：Y」。
- 排期与发布：`manual` 默认推送到草稿（`draft`），`auto` 才交给本机桥接自动提交，自动模式按平台每日上限限流；草稿不提交、不占发布额度。小红书和抖音图文在 draft 下把图片、标题、正文、话题、封面、合集填好并停在发布按钮前，缺封面或正文图时停在 `manual`；合集缺失时即使策略是 `auto` 也只推草稿、不点发布。公众号 draft 只走页面填写，即使配置了官方 API 凭据也不调 `freepublish`，仍算 `manual`。
- 手动登记作品数据：选已发布作品与日期（默认今天，不能填未来），填阅读 / 播放、点赞、收藏、评论、分享、涨粉和备注；同一条作品同一天再记会覆盖当天值。人工登记来源记 `manual`。
- 作品数据自动采集（默认开启，ADR-084）：运营循环每天固定窗口（默认本地 `05:20` 后）只读自己已发布、有公开链接的小红书作品公开页，每次最多 5 个，每个作品每天最多一次；读点赞 / 收藏 / 评论数，浏览能读就读、读不到不猜。写进同一张 `media_metrics`，来源记 `auto`；当天已有人工登记时不覆盖。失败 / 跳过写运行记录与 `status.json`，页面可见。
- 查看近 7 天记录与合计；已发布作品今天还没登记时，`/admin/media` 顶部与工作台「今日运营」卡会提示还差几条，并跳到登记区。
- 收评论 / 私信线索，只留题目文字；转成需求主题后走 demand 的审核。
- 线索自动转待审核需求（默认关闭，ADR-080）：粘贴导入、评论采集或单条新增写入线索后，按同一规则同步判断；有效字符 ≥ 8、非纯表情 / 链接的新线索生成 1 条 `pending` 需求，来源记 `lead` 并回指 lead id。7 天内同指纹去重、每天最多 3 条，重复与超限写 `media_lead_demand_runs` 的 `skipped`。只做 pending，不送自动审核、不自动 approved。
- 粘贴导入评论：一行一条，最多 100 条；入库前去掉账号、邮箱、@ 与链接，重复行跳过并计数；可勾选导入后直接转成待审核需求主题。
- 只读读取自己作品下的评论（默认关闭）：运营循环每天最多一次，把自己已发布且有公开链接的小红书作品交给本机桥接，在 `media-publish` Space 里先从自己的主页点开笔记（直接打开笔记链接缺 `xsec_token` 会 404），再只滚动读取可见评论文字。每次最多 5 条作品 / 50 条评论，作品间至少 2.5 秒；失败退避 30 分钟。评论只进线索箱，不自动转需求。
- 发布设置、只读评论开关、需求自动审核设置、自动排期开关与时间都在这里改。
- 已通过需求自动装配（默认关闭，ADR-079）：打开后运营循环每天最多 1 次，把 1 条 `approved` 需求生成知识包并起一期，按目标平台生成文案；7 天内同一题目指纹去重，失败写 `failed` 与原因、当天不重试。生成物写 `generated_by=auto-assembly`，不自动发布、不打分、不进内库。页面「运营规则」可开可关，下方只读列出最近装配记录。
- 本机循环心跳：`scripts/ops-loop.mts` 每轮写 `data/ops/status.json`（桥接是否在线、轮次、本轮错误数、保活 `checks`）；工作台卡片和 `/admin/media` 顶部会显示。时间按本机时区显示，底层同时保留 UTC 字段。
- 公众号待发表提醒：文案停在「等你点发布」时，运营循环每份文案每个本地日最多弹一次本机汇总提醒；`/admin/media` 显示「待发表 N 篇」清单，登记已发布后自动消失。见下方「本机弹窗与待发表提醒」。

## 数据反馈与内容迭代（ADR-096）

- **模板归属**：`media_copies.structure_template_ids` 记录生成这份文案时实际生效的结构模板 id（JSON 数组）。`prepareCopies` 每个平台读一次 active 模板并写入；结构总开关关闭、没有 active 模板、平台不支持模板，或模型失败退回原文时为 `[]`。人改文案不清空归属；重新生成 draft 时随新模板刷新。模板版本取当前模板行的 `updatedAt`，不是逐次快照。
- **归因范围**：`logic/feedback-service.ts` 读近 N 天（默认 90）的已发布作品与 `media_metrics`，按小红书 / 抖音 / 公众号分开统计，不跨平台混算。每个作品只取窗口内最新一条累计快照，不按天相加。
- **分桶**：结构模板、标题长度、正文长度、话题数、配图数、发布时段（本机时区）。同一作品可同时计入多个模板桶；未使用模板单独一桶。
- **门槛**：单桶 ≥3 条作品，且平台观测期 ≥7 天。不足时输出「样本不足，不下结论」，桶行标「样本不足」，不调用模型。指标是点赞 / 收藏 / 评论 / 分享均值；浏览仅在能读到时给均值，否则显示 `—`。
- **建议**：达到门槛才把分桶统计交给现有模型，最多 5 条，每条带平台、置信度与依据样本数。模型未配置 / 失败时只出统计表，不编造建议；服务端会校验平台与样本数，并按样本数收紧置信度。
- **落表**：`feedback_analysis_runs` 存每次分析的统计表与门槛结论，`feedback_insights` 存建议。`(owner_sub, run_date)` 唯一，同一天已有非 failed 结果时直接返回；只有 failed 才在原行重跑。
- **调度**：`media_settings.feedback_auto_enabled` 默认开启，`feedback_weekday` 默认 1（周一），`feedback_time` 默认 `06:30`（本机时区）。运营循环每轮调用 `runWeeklyFeedbackTick`，只在配置的星期与时间之后跑一次；成功或样本不足都写 `feedback:last_run`，失败下一轮再试。页面「运营规则」可改星期 / 时间或关闭。
- **展示**：`/admin/media` 的「数据反馈」区显示上次分析时间、窗口、样本数、各平台统计表、建议、样本不足提示和手动「立即分析」；只给人看，不自动修改模板、评分或发布流程。

## 视频数据反馈（ADR-101）

- **数据来源**：`feedback-service` 通过 `src/shared/contracts/video-feedback.ts` 读取已登记发布（`video_jobs.published_at IS NOT NULL`）的视频与各自最新一条 `video_metrics`；结构模板、钩子类型、时长从 `video_jobs.structure_template_ids` / 模板行 / `script_json.estimatedDurationSec` 取，不另建视频作品表。
- **分桶**：结构模板、钩子类型、时长档（≤30 / 31–60 / 61–120 / 121+ 秒）、发布时段（0–5 / 6–11 / 12–17 / 18–23）。指标为均播放 / 均点赞 / 均评论 / 均分享 / 均收藏 / 均完播率；NULL 不参与平均，全部缺失显示 `—`。
- **门槛**：与图文一致，单桶 ≥3 条且平台观测 ≥7 天；不足写「样本不足，不下结论」，不调用模型。
- **分开计数**：`feedback_analysis_runs.video_sample_count / video_sufficient_platforms` 与图文列并列；建议 `feedback_insights.kind='video'`。页面先显示图文统计，再显示视频统计，建议标「图文 / 视频」，不混算。
- **调度**：沿用图文反馈的每周窗口与「立即分析」，不新增定时器；视频采集本身由运营循环 05:20 窗口负责（见 `docs/modules/video.md`）。

## 每期封面与自动配图

- 生成文案时和发布前都会检查这一期的配图；同一期内容只画一次。产物在 `data/ops/media-assets/episodes/<episodeId>/`（`data/` 不入库），每期固定 4 张：小红书 3:4 封面 1080×1440、公众号 2.35:1 封面 1080×460、流程图 1080×1620、数据卡或金句卡 1080×1080。数据卡在正文有 2 个以上「数字 + 单位」时使用，否则改用金句卡。
- 模板在 `src/modules/media/logic/visual-templates.ts`，渲染与落盘在 `visuals.ts`。模板不用装饰性小方框、不出现 Markdown 记号、`<h2>` 不超过 2 个；流程图从正文的「第 N 步」标题、列表或自然段里抽步骤，数据卡按标点切短句取数字附近的文字，避免四个格子写同一句话。
- 写回文案：小红书 `images = [封面, 流程图, 数据/金句]`，第一张同时是封面；抖音图文复用同一组 3:4 封面与正文图（ADR-082）；公众号 `images = [流程图, 数据/金句]`，封面单独用 2.35:1 的 `cover-wechat-<hash>.png`。公众号正文里的 `{{flow}}` / `{{data}}` / `{{quote}}` 会替换成真实本地路径，不留占位词。人工换成自己图片的文案保留原来的 `images` / `coverPath`。
- 幂等按内容 hash：标题、主题、正文和模板版本一起算 hash，写进每期目录的 `manifest.json`。hash 没变且文件都在就返回 `unchanged`，不启动 Chrome；内容变了才整组重画。改模板后同步把 `VISUAL_TEMPLATE_VERSION` 加 1，否则旧 manifest 会继续命中。公众号封面文件名带 hash 前缀，避免编辑器图片库按同名命中旧图。
- Chrome 默认按系统常见路径查找，可用 `CHROME_PATH` 覆盖。找不到 Chrome 时降级为 `manual` 并写明原因，不崩溃；截图失败记 `failed`。自动发布分支在缺封面、小红书 / 抖音缺正文图、公众号正文还有图片占位，或配图返回 `manual` / `failed` 时，把文案停在「等你点发布」并记录原因，不把没图的内容交给桥接。
- 手工重画一期：`npm run media:visuals -- --episode <episodeId>`，加 `--force` 忽略 hash；`--chrome <path>` 临时指定 Chrome。测试运行器内默认不启动 Chrome；运维可用 `MEDIA_VISUALS_DISABLED=1` 临时关闭自动配图。

## 运营循环身份与幂等

- 主人身份来自环境变量 `OPS_OWNER_SUB`（默认 `gdv8t04dw4ca`，换账号只改环境变量）。循环启动时先查 `users` 表：sub 不存在或 `state != 'active'` 就打印错误并退出，不写 pid、不跑 tick，也不把假身份写进审计。
- 每一轮 `runMediaTick` 都显式传主人 actor；自动审核和到期发布读的是主人账号下的 `demand_auto_review_settings` / `media_settings`。`system:media-loop` 只保留给纯日志场景，不再作为审核或发布的默认身份。
- `data/ops/status.json` 在原有心跳字段之外增加 `ownerSub`、`publishMode`、`autoReviewEnabled`、`commentsEnabled`、`lastTickAt`，直接回答「这一轮以谁的身份、用什么开关在跑」。
- tick 有进程内重入锁：上一轮没结束时本次直接跳过并记一条日志，不排队。自动发布对文案状态 `publishing` 加 30 分钟超时（`PUBLISHING_STALE_MS`）：未超时跳过，等下一轮；超过 30 分钟视为上一轮中断，允许重试，并写审计 `media.publish.auto` 的 `staleRetried` 与 `reason` 留痕。期本身只从 `ready` / `scheduled` 调度，`publishing` 不会被重复选中。
- 每日口径统一按本机本地日历：`publishedToday`、`ranToday`、今日运营汇总都先用 `localDateKey(now)` 取本地日期，再用 `localDayRange` 换成 UTC 区间查询。23:59 与次日 00:01 的两条记录属于不同的一天，不再出现 UTC+8 下早上 08:00 换日的问题。

## 发布空间接管与跳过重试（ADR-085）

- ego lite 生命周期：`task.finish()` 后 `media-publish` Space 的 ownership 回到 `user`（空闲），不是「主人正在用」。桥接按 ownership 决定动作：无 Space → `taskSpace(SPACE)` 新建；`agent` → `taskSpace(entry.id)`；`agentDelegatedToUser` → `takeOverTaskSpace(entry.id)`（保留公众号 / 小红书编辑区忙保护）；`user` → `claimTaskSpace(entry.id)` 接管后继续；其余未知值才跳过，并在原因里写出实际 ownership。生成浏览器脚本的分支集中在 `src/modules/media/logic/space-ownership.ts`，六处（小红书发布、抖音发布、公众号填写、评论读取、作品数据、选题雷达）共用。
- 一轮结束后仍按现有逻辑 `task.finish(...)`；Space 回到 `user` 是正常的，下一轮再 claim。不要因为 owner 是 `user` 就跳过。
- 跳过不消耗当日额度：作品数据整轮 skipped 时释放 `metrics:last_run`；评论读取只把 `ok` 当作「今天已经读过」；选题雷达整轮没有真正尝试时释放 `radar:last_run`。skipped 运行记录保留作历史，只是不再参与「今天已尝试 / 已消耗额度」的判定。
- 防刷：作品数据同一作品 skipped 后至少隔 30 分钟再试（`METRICS_SKIP_RETRY_MS`），每天最多尝试 3 次（含 skipped，`METRICS_AUTO_MAX_ATTEMPTS_PER_DAY`）；评论 failed / skipped 统一退避 30 分钟；雷达同源两次尝试仍至少隔 30 秒，只有「不到 30 秒」这条限速跳过不计入冷却起点。

## 已通过需求自动装配（ADR-079）

- 开关 `demandDailyAssembly` 落在 `media_settings`，默认关闭；关闭时不读候选、不写业务表，行为与以前一致。
- 运营循环每轮调用 `runDailyDemandAssembly`。打开后：当天没有运行记录 → 取 `approved`，按通过时间升序；排除近 7 天同指纹（NFKC、小写、去空白与标点）已被装配或已生成知识包的题目 → 最多选 1 条。
- 复用人工路径：`generateKnowledgePack` → `createEpisode({ sourceKind: 'pack' })` → `prepareCopies`。装配完成后按自动排期规则补 `publishAt`（ADR-081）；自动排期关闭时不设，一期停在 `ready`，等人工排期或发布。
- 产物：知识包 `generated_by = auto-assembly`、保留 `demand_topic_id`；一期 `sourceKind/sourceId = pack/<packId>`；运行记录写 `demand_assembly_runs`（`done` / `failed` + 原因），审计动作 `media.demand.auto_assembly`。
- 失败（模型未配置、模型报错、起期或文案失败）当天不再重试，次日重新经 7 天去重判断；失败不拖垮整轮。
- 边界：只处理 `approved`；不自动发布、不打分、不写 `objects`、不排 `lifecycle_jobs`、不上架；生成内容仍带「生成内容」标记。

## 内容自动排期（ADR-081）

- 设置：`media_settings.auto_schedule_enabled`（页面 `autoScheduleEnabled`，默认开启）与 `auto_schedule_time`（页面 `autoScheduleTime`，默认 `20:00`，本机时区）。`/admin/media` 的「运营规则」可改时间或关闭；关闭时不读候选、不写业务表。
- 候选：本人名下 `publishAt IS NULL` 且状态为 `draft` / `ready` 的期，按创建时间升序。已有 `publishAt` 的期一律不覆盖。
- 时间：`nextScheduleSlot(now, HH:mm, occupiedLocalDates)` 用本机本地日历算；当天 HH:mm 未到取今天，已到或正好到取次日；跨零点 / 月末由 `Date` 进位。已有任何一期 `publishAt` 落在某本地日期，该日期就算被占用，新期顺延到再下一天，因此每天最多排 1 期。
- 写入：期 `publishAt` 设为该时间点、状态改 `scheduled`；该期 `draft` 文案改 `queued`，与 `prepareCopies` 的排队语义一致；审计 `media.episode.auto_schedule`。不直接调用桥接。
- 触发点：① 运营循环 `runMediaTick` 每轮先自动排期、再调度到期发布，避免「ready 且无 `publishAt`」的期被 auto 当立即到期发走；② `runDailyDemandAssembly` 在 `prepareCopies` 后只给新生一期补排期，失败不否定装配结果，下一轮 tick 兜底。
- 发布联动：排期只决定「什么时候到期」。到期后仍由既有 `dispatchDueEpisodes` / `publishEpisode` 处理；小红书在 auto 模式下交给桥接，公众号仍停在发表前等人点，不绕过既有发布规则。
- 失败与边界：排期只写本模块表与审计；不伪造发布、不点发表、不改评分、不混收入。时间格式只接受 `HH:mm`（00:00–23:59），非法值 API 直接 400，迁移层也有 CHECK。

## 保活与掉线提醒

- 检查项（`src/modules/media/logic/ops-health.ts`）：`heartbeat`（`status.json` 的 `lastTickAt` 超过 25 分钟）、`bridge`（`GET 127.0.0.1:9400/health`，Bearer token 只从环境读）、`login`（只在桥接明确返回平台登录标志时判定；桥接不可用记 `unknown`，不误报「没登录」）、`app`（`GET 127.0.0.1:3000/api/health`，1.5 秒超时）。`wechatApi=false` 表示公众号走页面填写，不是故障。
- 每轮结果写 `data/ops/status.json` 的 `checks`，`/admin/media` 列出每项状态、失败原因和下一步；工作台「今日运营」卡显示心跳不新鲜或当前故障数。
- 告警状态机：连续 2 次失败才发一次 down；同一故障已提醒过不重复；恢复后发一次 recovered 并清零；`unknown` 不累计、不误发恢复。状态持久化在 `data/ops/alerts.json`，事件追加 `data/ops/alerts.jsonl`；坏文件按空状态处理，不影响主 tick。
- 通知适配器：`OpsNotifier` 接口，默认 `FileOpsNotifier` 只写本机，Windows 上加 `LocalToastNotifier` 本机弹窗（默认启用，`OPS_TOAST_DISABLED=1` 关闭）；`WebhookOpsNotifier` 仅在环境变量 `OPS_ALERT_WEBHOOK_URL` 是 http(s) 地址时追加，仓库没有默认 URL，日志不打印 URL 或 token。不接短信或付费服务。
- 心跳由独立看门狗负责告警：`scripts/ops-watchdog.mts` 每 10 分钟读一次 `status.json`，用 `data/ops/watchdog-alerts.json` 单独存状态，避免和运营循环重复；`autostart.ps1` 会拉起它。运营循环内的保活检查不重复告警心跳，只记录结果。
- 运行：`npm run ops:watchdog`（或由 `autostart.ps1` 启动）。外部 webhook 由主人选定渠道后再填 `.env.local`，不把 URL 写进仓库。

## 本机弹窗与待发表提醒

- 本机弹窗（主人选定的通知渠道）：`LocalToastNotifier` 实现同一个 `OpsNotifier` 接口，Windows 上用 `powershell.exe -EncodedCommand` 调 WinRT toast；WinRT 不可用时在同一个 PowerShell 里退回托盘气泡。子进程 detached、stdio ignored，spawn 同步抛错和子进程 `error` 都被吞掉，不影响主 tick；通知正文只经环境变量传给子进程，不写日志。默认启用，`OPS_TOAST_DISABLED=1` 关闭；webhook 仍按 `OPS_ALERT_WEBHOOK_URL` 可选追加。
- 待发表判定在 `src/modules/media/logic/pending-publish.ts` 的 `isPendingWechatCopy`：`platform=wechat_mp`、状态为 `draft` / `queued` / `manual`、正文非空，且没有 `externalUrl` 与 `publishedAt` 才算；`published` / `publishing` / `failed` / `paused` 都不提醒。
- 频率与去重：跟随运营循环 10 分钟 tick，不新增轮询。每份文案每个本机本地日最多提醒一次，状态写 `data/ops/pending-publish.json`；同一天多篇只弹一条汇总（标题最多列 3 篇），并把本次所有待发表 copyId 记入当天。标记已发布后从清单消失；旧日期记录保留 14 天。
- 展示：运营循环把本轮 `pendingPublish`（数量、清单、今天已提醒数、最近提醒时间）写进 `status.json`，`OpsStatusView` 解析后由 `/admin/media` 的「待发表 N 篇」区展示；清单直接查库，不依赖弹窗是否成功。
- 边界：只提醒，不点「发表」、不写 `external_url`、不改文案状态；弹窗失败只丢这一条提醒，下一轮或页面仍可见。

## 抖音图文（ADR-082）

- 平台登记：`douyin` 从 `planned` 改为 `active`，`contentKind=image-text`，`driver=bridge`。只做图文，不引入视频发布。
- 限制按保守值（页面真实限制不确定时宁可更严）：标题 20 字、正文（作品描述）1000 字、话题最多 5 个、图片最多 12 张且至少 1 张、封面 3:4（复用每期 1080×1440 封面与正文图）。抖音图文实际允许更多图，这里不放开，避免一次传太多被平台截断或审核。
- 文案：`prepareCopies` 为抖音生成短标题、口语化正文和 3–5 个话题。正文走 `douyin-copy.ts` 的模型改写，复用公众号已经验证过的去 AI 味规则（不编造、不对仗、不破折号、不 Markdown、不方框）；模型不可用或输出不合格时退回纯文本正文。话题由模型给，少给时用同一套确定性抽取补齐，仍不够就按实际数量发，不为凑数造无关标签。
- 发布：自动模式与小红书同规则——到点、桥接可用、有封面和正文图才发；缺图停在 `manual` 并写原因。失败（登录态失效 / 页面改版 / ego 无结果）返回 `manual`，不点发布、不写假 URL；桥接抛错或超时只记 `failed`，页面可见。已经全部停在 `manual` 的期不会被下一轮 tick 自动重发；修好登录 / 桥接后在页面点发布或重新排期，避免每 10 分钟重复开浏览器。
- 登录：首次需要在本机 ego lite 的 `media-publish` Space 扫码一次（`npm run media:login` 会同时打开小红书、公众号和抖音创作中心）。登录态只留在这个 Space，平台数据库不存账号密码或 Cookie。
- 边界：只发布本系统生成的文案与图片；不批量、不多账号、不改平台资料；每轮沿用桥接既有节奏，一个工单一次；不做视频。作品数据采集是另一条只读路径，见下节。
- 真实发布验证（2026-12-08）：修掉生成脚本的顶层 `return`、非法 `keep: true`、运行时没有 `absolute()` 三个问题后，用 `publishEpisode(..., { mode: "auto" })` 真实发出 `01M95BNJCGDTFNE03SRH5XDD9G` 的抖音图文（3 张图 + 标题 + 话题）。创作者中心「内容管理 → 作品」列表出现该作品，状态「审核中」；`external_url` 平台列表不暴露公开链接，记 `null`。桥接最初只认「发布成功」toast，会把跳到内容管理页的成功误判成失败，现已改为「跳到 `/content/manage` 且列表出现本标题」也算成功。证据 `docs/reviews/2026-12-08-douyin-u4.md`。
- 生成脚本约束：桥接写出的 `.mjs` 由 ego lite 用 `await import(fileUrl)` 当 ES module 加载——顶层不能 `return`（要直接调用再 `process.exit`），不能依赖桥接进程里的 `absolute()`（路径在生成时先转绝对路径），`task.finish({ keep })` 只接受数组或 `"all"`，不能写 `true`。stdout 是异步管道，`emit` 后立刻 `process.exit` 会丢结果，必须留一个短暂 flush。十三类脚本（小红书 / 抖音 / 公众号页面 / 评论 / 小红书指标 / 抖音指标 / 模型用量 / 雷达 / 公众号结构 / 小红书结构 / 抖音视频 / 视频号视频 / 登录状态）由 `tests/scripts/media-bridge-scripts.test.ts` 用 `--dump-scripts` + `node --check` 守住。

## 作品数据自动采集（ADR-084 / ADR-094）

- 范围：只取本人已发布作品。小红书仍是 `platform=xiaohongshu`、状态 `published`、有 `external_url`；抖音是 `platform=douyin`、状态 `published`，**不要求 `external_url`**。不读他人作品、不读私信；抖音只读自己创作中心的内容管理列表。
- 开关：`media_settings.metrics_auto_enabled`（页面 `metricsAutoEnabled`，默认开启，主人 2026-12-07 已批）。`/admin/media` 的「运营规则」可关；关闭后不调用桥接、不写业务表，人工登记照常。
- 调度：沿用每日判定，运营循环在本地时间过了 `05:20`（`METRICS_COLLECT_HOUR` 可改小时）且当天没跑过成功 / 失败轮次时跑一轮；两个平台各自最多 5 个作品，按「最久没读」排序，因此积压作品按天轮转。每个作品当天成功或失败过就不再自动重读；skipped 行不算「今天已尝试」，同一作品 skipped 后至少隔 30 分钟才重试，每天最多尝试 3 次（含 skipped）。整轮全部 skipped 不占用当天额度，下一轮循环会再试；任一平台写入成功则视为当天已跑。
- 候选排除：当天已有任何数据（人工或自动）的作品、当天已经成功 / 失败试过的作品、跳过不足 30 分钟或今天已试满 3 次的作品。自动采集不会覆盖人工值；人工在同一天后登记会覆盖自动值并把来源改回 `manual`。
- 桥接：`POST /metrics/collect` 接受 `platform=xiaohongshu | douyin`。
  - 小红书：1–5 条公开笔记链接，用同一个 `media-publish` Space 从自己的主页点开笔记（直接打开链接缺 `xsec_token` 会 404），只滚动与读取，不点赞、不收藏、不评论、不关注。
  - 抖音：1–5 条作品 `{id,title}`，在同一个 Space 打开 `https://creator.douyin.com/creator-micro/content/manage`，按 ADR-085 接管空闲空间，只读内容管理列表并滚动加载；不点开作品详情、不点赞 / 评论 / 关注、不改设置。
- 字段映射：
  - 小红书：点赞 → `likes`；收藏 → `collects`（迁移 `0032` 新增）；评论 → `comments`。浏览优先读 `.view-count` 或正文「N 浏览」，读不到桥接返回 `null`，平台写 `views=0` 并在 `note` 写「浏览未公开」，不填猜测值；分享与涨粉公开页不提供，记 0。
  - 抖音：列表里的播放 / 点赞 / 评论 / 分享 / 收藏分别写 `views` / `likes` / `comments` / `shares` / `collects`；`note` 固定带「抖音创作中心」，列表未显示的字段写 0 并逐项写「列表未显示：…」。计数支持千分位与 `万` / `亿` / `w`。
- 标题匹配（抖音）：列表标题常是「标题 + 正文首行 + 话题」。先做 NFKC、首尾去空白、连续空白压缩；完全相同，或以库内标题开头且后一个字符是空白 / 标点 / 话题符号，才算命中（避免「简历」误吃「简历修改」）。0 条命中、多条同名、同一条列表行对上多个作品都记 `skipped` 并写原因；命中但五项计数全空也记 `skipped`（可能改版），不写全 0 假数据。解析与匹配在 `logic/douyin-metrics.ts`，单测覆盖。
- 失败与降级：小红书点赞 / 收藏 / 评论任一读不到，整条记 `failed`；抖音只要读到任意一个计数就写库，五项全空记 `failed`。登录态缺失、桥接没起、页面打不开、页面改版、代理 / 断网都记 `skipped` / `failed` 并写原因，不报 500、不伪造成功；一个平台不可用不拖垮另一个平台。
- 可见性：`status.json` 的 `metricsCollect` 记录本轮状态、尝试 / 成功 / 跳过 / 失败与原因；`/admin/media` 的「作品数据自动采集」区列出最近 12 条尝试并标明平台，作品数据表有「平台」「收藏」与「来源」列。
- 幂等：仍以 `(copy_id, collected_at)` 为唯一键，同一天同一作品只保留一行；自动与人工共用 `media_metrics` 与同一写入路径。运行记录表的平台约束由迁移 `0038_douyin_metrics.sql` 扩到 `('xiaohongshu','douyin')`。

## ego 调用的代理检查与直连兜底（ADR-095）

- 每次调 ego 前，桥接只读当前用户的 WinINET 设置并 TCP 探活系统代理：可用 / 没配代理 / 走 PAC 都保持原路径；PAC 不接管，也不改系统代理设置。
- 系统代理是本机回环地址（如 `127.0.0.1:36600`）但端口没监听时，桥接临时在同一端口起一个纯转发中继，ego 子进程跑完立即关闭：支持 HTTPS 的 HTTP CONNECT、普通 HTTP 绝对 URI 与 SOCKS5 CONNECT；不做 TLS 中间人，不重启浏览器，不复制登录态。
- 代理不可用且不是本机地址 / 中继起不来时，不启动 ego，直接返回 `proxy: unavailable` 与原因；只读采集按 `skipped` 处理并保留当天额度，发布类按原规则降级，不写假数据。
- 桥接结果带 `proxy: system | direct | none | unavailable | unknown`；日志同时记录原因。`direct` 表示这次走了临时直连中继。
- 残留风险：中继只在 ego 调用期间占用该回环端口。如果代理客户端恰好在这几十秒内启动，可能短暂报端口被占用；调用结束即释放。代理在 ego 跑到一半才恢复时，本次仍走中继。

## 边界

- 平台不存账号密码、不存 Cookie、不存会话令牌。
- 发布执行在 `scripts/media-bridge.mts`（`127.0.0.1:9400`，Bearer token）。所有 ego lite 调用走同一把串行队列（ADR-131），同一时刻只跑一个任务，排队上限默认 10 分钟、可用 `MEDIA_BRIDGE_QUEUE_TIMEOUT_MS` 调整，排队与等待时长写日志。桥接不可用时自动模式退回 `manual`，平台照常可用。
- 桥接与运营循环由 `scripts/autostart.ps1` 在图示开机时拉起（快捷方式带 `-App`，应用也一起起）；心跳读不到只显示「还没跑过」，不报错。
- 小红书用 ego lite 的 `media-publish` TaskSpace；公众号有 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时走官方 API，没有时由桥接在已登录的 `mp.weixin.qq.com` 编辑器里填好标题、正文、封面、正文配图和合集，停在「发表」按钮前，返回 `manual`，不点发表、不写假 URL。正文 HTML 只用内联样式，最多 2 个色条小标题，不放 `□` / `■` / `▪` 或引用底色框。粘贴时剪贴板的 `text/plain` 也必须是去掉 Markdown 记号的纯文本：公众号编辑器看到 `##` / `**` / `- [ ]` 会弹「检测到 Markdown 语法」，使用者点「替换格式」会把正文清空。正文图片按 `![说明]({{flow}})` 这类占位拆成文本段和图片段：文本段粘贴，图片段走编辑器自己的「图片 → 本地上传」，插图落在光标处；没有对应本地图片时停在 `manual` 并说明缺哪张，不插破图。合集在右侧「合集」里按名称选中，没有同名合集时新开标签页创建后重新选中；没选上就停在 `manual` 并说明原因，不硬造成功。封面按真实弹窗状态走（ADR-090）：图片库项和按钮只在可见的「选择图片」弹窗里找，选中图片后等 `下一步` 可用再点，裁剪页短轮询找可见、可用的 `确认 / 完成 / 确定` 并用坐标点击；封面任一步失败只关掉残留弹窗、继续填正文和合集，最终返回 `manual` 并写明封面未设置，不让整篇抛错。真实发表后由人在文案行点「登记已发布」回填链接。见 ADR-070、ADR-072、ADR-073、ADR-075、ADR-076、ADR-090。
- 抖音图文（ADR-082 / ADR-131）用同一个 `media-publish` Space：draft 下打开创作中心「发布图文」，上传本系统生成的 3:4 封面与正文图，填短标题、口语正文和 3–5 个话题，滚到最终「发布」按钮前但不点击，文案记 `manual`。登录态失效、找不到图片入口 / 标题 / 正文编辑框、找不到可点的发布按钮，都返回 `manual` 并说明原因，不写假 URL；ego lite 没返回结果也按「等你点发布」降级，不伪造成功。只做图文，不做视频、不多账号、不批量；一个工单一次。
- 视频号与抖音视频的生成、质检、剪映导入包与草稿箱见 `docs/modules/video.md`（ADR-099、ADR-100）；草稿箱只填不发布，视频仍由人点发布。视频指标与视频分桶见 ADR-101。
- 阅读与互动只进 `media_metrics`，不写收入看板。
- 作品数据来自人工登记与只读自动采集（ADR-084 / ADR-085 / ADR-094）：自动采集只读自己已发布的小红书公开页和抖音创作中心内容管理列表，两个平台每次各最多 5 个、每个作品每天最多尝试 3 次，默认开启、可一键关；skipped 不占当天额度，30 分钟后可重试；不采集他人作品、不打开作品详情、不点赞 / 评论 / 关注、不绕过验证码、不写假数据。只读评论是另一条窄例外，见下一条。
- 只读评论是「采集侧不绑个人账号」的窄例外（ADR-074 / ADR-085）：默认关闭；只读自己已发布作品；不回复、不点赞、不关注、不发私信；只接受小红书笔记链接；每次 5 条作品 / 50 条评论，作品间至少 2.5 秒，失败或跳过退避 30 分钟后可重试；桥接或登录不可用、笔记打不开都记 `skipped`，不报 500，也不把 0 条当成读取成功。
- 线索自动转需求默认关闭（ADR-080）：只在新线索写入时同步判断，不新增长轮询；只创建 `pending`，不自动审核通过、不自动装配或发布；不存评论者身份。关闭时线索仍只在箱里等人工转。
- 线索不保存评论者名字、账号、头像；不直接进知识库。只读采集的一轮记录也只存计数与原因，不存评论原文或桥接原始响应。
- 生成内容仍带「生成内容」标记，不自动打分。

## 数据表

`media_episodes`、`media_copies`、`media_metrics`、`media_metric_collect_runs`、`media_leads`、`media_settings`、`media_collections`、`media_comment_syncs`、`demand_assembly_runs`、`media_lead_demand_runs`、`login_status_snapshots`。`media_copies.divergence` 记录内容发散度（`0052`），`media_copies.content_management` 记录发布前合集 / 已补字段 / 留空项（`0053`）。迁移见 `drizzle/0025_media_operations.sql`、`drizzle/0026_media_copy_images.sql`、`drizzle/0027_media_comment_inbox.sql`、`drizzle/0028_demand_assembly.sql`、`drizzle/0029_lead_auto_demand.sql`、`drizzle/0030_auto_schedule.sql`、`drizzle/0031_radar.sql`、`drizzle/0032_metrics_auto.sql`、`drizzle/0038_douyin_metrics.sql`、`drizzle/0050_login_status.sql`、`drizzle/0052_publish_divergence.sql` 与 `drizzle/0053_content_management.sql`。

## 相关

- 决策：`docs/03_DECISIONS.md` ADR-068、ADR-069、ADR-070、ADR-071、ADR-072、ADR-073、ADR-074、ADR-075、ADR-076、ADR-077、ADR-079、ADR-080、ADR-081、ADR-082、ADR-084、ADR-085、ADR-094、ADR-096、ADR-101、ADR-109、ADR-119。
- 接口：`docs/06_API.md` 7.13。
- 桥接与踩坑：`solutions.md`。
