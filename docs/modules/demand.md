# demand

记下需求题目，默认等人审核。未通过的不当成确定需求，不打分，不进知识库。

每天可从抖音开放平台和 X 官方接口收一次。没有密钥就跳过。页面在 `/admin/demand-topics`，没有首页入口。

## 页面结构（2026-12-08）

`/admin/demand-topics` 分成三块，再接下方的需求队列：

1. **收集状态**：上次自动收集时间与最近结果；来源 / 密钥说明收进可展开的 `<details>`。
2. **自己补一条**：题目、公开链接与来源编号，写进 `pending`。
3. **选题雷达**：总开关、各来源开关、领域关键词与「立即采集」；候选标题在新窗口打开原作品。

队列的「待审核 / 已通过 / 已拒绝 / 全部」筛选改为客户端 `GET /api/admin/demand-topics?status=` 局部刷新，不整页重载、不跳回顶部，也不再需要「查看」按钮。当前筛选写回 URL 的 `?status=`，可分享；`pending` 时省略该参数。

「已通过（N）」列表连同每行「生成知识包」按钮已迁到 `/admin/generated-packs` 顶部；需求主题页保留待审核题目与选题雷达候选。

## 河系抽屉（ADR-120）

`/admin/operations` 需求主题节点的 8 颗卫星直接在抽屉里渲染真实区块，不再只是摘要：

- 待审核完整列出 `listDemandTopics(db,"all")` 的全部待审题目（不截 4 条），通过 / 拒绝后即时重读；审核记录显示已通过 / 已拒绝、审核时间与审核人，`DemandTopicView` 因此新增 `reviewedBy`。
- 领域词云复用列表页 `KeywordCloud`；刷新快照复用 `POST /api/admin/keyword-cloud` 并保留冷却；关键词设置复用 `POST /api/admin/radar/keywords` 与原开关表单；自己补一条复用 `DemandTopicForm`；每日收集复用「立即收集」。
- 抽屉数据由只读 `GET /api/admin/operations/panel?node=demand` 组装，服务端仍调用本模块 `listDemandTopics / readKeywordCloudView / readRadarSettings / listRadarCandidates`，没有第二套业务规则。

## 审核

默认人工：待审核 → 通过或拒绝。

2026-12-06 起可选**规则自动通过**（ADR-069），解决「人不在整条环就断」：

- 只对白名单渠道、命中关键词（关键词为空则不限）、去重后不重复、且没超每日自动通过上限的待审核题目生效。
- 通过备注写「自动通过：命中规则」，审计动作 `demand.topic.auto_review`。
- 只有备注以「自动通过」开头的条目能一键撤回成待审核。
- 设置页与接口见 `/api/admin/demand-topics/auto-review`。

自动通过只改变「需求算不算确认」；生成内容仍带「生成内容」标记，不自动打分、不自动写进内库。

## 已通过之后的自动装配（ADR-079）

2026-12-07 起可选**每日自动装配**：运营循环在开关打开时，把 1 条已通过需求生成知识包并起一期。默认关闭，入口在 `/admin/media` 的「运营规则」。

- 只处理 `approved`；`pending` / `rejected` 不动，也不会因为装配改状态。
- 每天最多 1 次（成功或失败都算），按本机本地日历切天。
- 7 天内同一题目指纹（NFKC、小写、去空白与标点）装过就跳过；人工生成的知识包也算。
- 生成物写 `generated_by = auto-assembly` 并保留 `demand_topic_id`；失败写 `failed` 与原因，当天不重试。
- 不自动发布、不自动打分、不进知识库；装配实现与页面在 media 模块，本模块只提供已通过候选。

## 线索自动转待审核需求（ADR-080）

2026-12-07 起可选**线索自动转需求**：`/admin/media` 的「运营规则」打开「线索自动转待审核需求」后，新线索在写入时同步判断，满足规则就生成一条 `pending` 需求。默认关闭，关掉后行为与以前一致。

- 只处理新线索：粘贴 / 批量导入、评论采集、单条新增时同步调用，不新增长轮询。
- 文本规则：NFKC 规范化后，去掉空白、标点与符号的有效字符至少 8 个；纯表情、纯链接、过短文本忽略。
- 题目取规范化摘要（去首尾标点、最多 80 字），不存评论者身份；来源记 `lead`，`source_topic_id = lead:<线索 id>`，线索行回填 `demand_topic_id`。
- 7 天内同指纹（NFKC、小写、去空白与标点，与自动装配同口径）已有需求主题（任何状态）就跳过。
- 每天最多自动创建 3 条（本机本地日历）；重复与超限写 `media_lead_demand_runs` 的 `skipped` 与原因。
- 只创建 `pending`，不送自动审核、不自动 `approved`；审批仍走现有审核流程。

## 选题雷达（ADR-083）

2026-12-07 起，需求页新增「选题雷达」区：只读抓公开列表 / 热点页的选题信号，先停在 `radar_candidates`。通过候选只生成一条 `pending` 需求主题（渠道按平台记 `xiaohongshu` / `wechat_mp` / `douyin` / `bilibili` / `wechat_channels`，来源 `radar:<候选 id>`），不自动 approved、不送自动审核白名单、不自动装配。雷达自己的开关、限速与来源可访问性见 `docs/modules/radar.md`。

边界见 `src/modules/demand/policy.md`。后续流水线、闲鱼、收入和销售评分不在本模块，见 `docs/20_FOLLOWUP_BLUEPRINT.md`。
