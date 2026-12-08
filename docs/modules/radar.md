# radar · 选题雷达 v1.1

按领域关键词只读公开搜索 / 列表页，把标题、公开链接、列表里的热度 / 点赞 / 排名与 ≤120 字摘要写进 `radar_candidates`。候选先等人审核，通过后生成一条 `pending` 需求主题，再走 demand 的审核与 media 的装配。见 ADR-083、ADR-086、ADR-106。

## 入口

- 页面：嵌在 `/admin/demand-topics` 的「选题雷达」区，不新增首页入口。
- 接口：`GET/PATCH /api/admin/radar`、`POST /api/admin/radar/collect`、`POST /api/admin/radar/candidates/{id}`。
- 桥接：`POST /radar/collect`（本机 9400，Bearer token），只接受平台名与关键词，不接受任意 URL。

## 来源

每个来源有一个首页 / 热点 feed，以及（小红书 / B站 / 抖音）一个公开搜索入口。有关键词时优先搜索；关键词为空时退回 feed。

| 来源 | feed | 搜索入口 | 行为 |
|------|------|----------|------|
| 小红书 | `https://www.xiaohongshu.com/explore` | `https://www.xiaohongshu.com/search_result?keyword=<kw>&source=web_search_result_notes` | 读列表卡片标题 / 链接 / 点赞；登录弹窗、验证或 0 条目记 `skipped` |
| 抖音 | `https://www.douyin.com/hot` | `https://www.douyin.com/search/<kw>` | 搜索入口已登记；主人完成登录前读到 0 条目记 `skipped`，登录态可用时应能读到列表 |
| B站 | `https://www.bilibili.com/v/popular/all` | `https://search.bilibili.com/all?keyword=<kw>` | 读视频标题 / 链接 / 播放 / 简介摘要；0 条目记 `skipped` |
| 公众号 | 无 | 无 | 没有公开的列表 / 热点 / 搜索页；固定 `skipped`，不读登录后台 |
| 视频号 | 无 | 无 | 没有公开发现入口；固定 `skipped` |

选择器与搜索 URL 模板集中在 `src/modules/radar/logic/adapters.ts`。页面改版时只改这一处；读到 0 条目时桥接返回 `skipped`，不崩溃、不点任何按钮。

## 关键词与轮换（ADR-086）

- `radar_settings.keywords` 存 JSON 数组，默认 `简历 / 求职 / 转行 / 面试 / 应届`；审核区可编辑，逗号或空格分隔。留空 → 退回 v1 的 feed，不报错。
- 每个来源每轮只取 1 个词，按 `radar:keyword_index:<platform>` 轮换；只有真正读到一页（`ok`）才前进，`skipped` / `failed` 留在同一个词上重试。按默认 5 个词、每源每天 ≤3 轮，两天内覆盖全部词。
- 搜索轮次的候选 `signals` 写 `信号源=搜索:<词>`；feed 轮次不写。指纹仍只按标题，跨关键词重复标题只计 `duplicates`。

## 领域关键词词云（ADR-106）

- 位置：`/admin/demand-topics` 页面顶部；与手动关键词同一个存储。
- 数据源：`ai_news_items`（AIHOT 精选 / 热榜）、`radar_candidates`、`demand_topics` 与 `radar_settings.keywords`；不新增外部采集，不抓私域，不编词。
- 抽词：中文领域词典最长匹配 + `Intl.Segmenter`，相邻单字合并成 2–4 字词；英文保留 2–20 字符工具 / 模型名；去停用词与人名；大小写与同义词归一（ChatGPT / chatgpt → ChatGPT，人工智能 → AI）。
- 权重：频次 × 新鲜度（24 小时内 1，7 天内线性降到 0.4，超过 7 天不计）× 来源权重（精选 1.0 > 热榜 0.85 > 雷达 0.6 > 需求 0.5 > 手动 0.45），归一化 0–1，取前 80 个。
- 分类：`hot` 热点 / `tool` 工具 / `policy` 政策 / `frontier` 前沿 / `career` 求职转行；站点分类与规则优先，规则不确定的词一次批量模型归类并缓存，同词不重复调用；模型不可用时按规则兜底。
- 快照：`keyword_cloud_snapshots` 每天一份；同日重算只覆盖当天的行，旧日期保留；没有新数据沿用上一份并标 `stale`。
- 调度：`scripts/ops-loop.mts` 在 AIHOT 采集后每天生成一次；手动「刷新词云」5 分钟冷却，只读本地已采集数据。
- 交互：字号随权重、颜色分五类；悬停显示来源条数与最近出现时间；点击加入 / 取消雷达关键词；最多 20 个词；移动端两列标签列表。

## 边界

- **只收条目页（ADR-086 修订）。** 搜索页会混进「大家都在搜」、首页、登录跳转等 UI 噪声；落库前按平台校验 URL：
  - 小红书：`/explore/<id>` 或 `/discovery/item/<id>`；
  - 抖音：`/video/<id>` 或 `/note/<id>`；
  - B站：`/video/BV…` 或 `/cheese/play/…`；
  - 公众号 / 视频号没有采集入口，任何 URL 都不收。

  不匹配的条目不写候选，运行记录里的 `filtered` 计数会把它记下来，便于核对「读到 / 过滤 / 新增 / 重复」。
- **只读。** 只打开公开列表 / 热点 / 搜索页，滚动首屏；不翻页、不进正文、不进私信、不点发布 / 点赞 / 关注 / 转发。
- **不搬正文。** 只存标题、公开链接、列表信号与 ≤120 字摘要；不存正文全文、图片或原始响应。
- **不存身份。** 标题与摘要先去掉账号 / 邮箱 / @ / 链接；不存作者、昵称、头像、uid、Cookie。
- **不绕风控。** 遇到登录、验证码、安全验证时记 `skipped` 并写原因，不重试、不换 IP、不模拟验证。
- **限速。** 每源每轮 1 次列表 / 搜索页；同源间隔 ≥30 秒；每源每天 ≤3 轮；运营循环每天固定窗口（默认 04:40 后）触发一轮。每日 3 轮只统计 `ok` / `failed`，`skipped` 不消耗额度；整轮都没有真正尝试时放开 `radar:last_run`，当天后续循环还能再试（已达到 3 轮或只有无公开入口的来源时不重试）。同源 30 秒间隔从最近一次真正尝试算起，「不到 30 秒」的限速跳过本身不算。
- **开关。** 总开关与每源开关默认开启；关闭后不抓、不写候选，手动「立即采集」也只返回 `skipped`。
- **只做 pending。** 通过候选只生成 `pending` 需求主题，不自动 `approved`、不送自动审核白名单、不自动装配、不打分、不进内库。

## 数据

- `radar_settings`：总开关、每源开关与 `keywords`（JSON 数组，ADR-086）。
- `radar_candidates`：候选；`status` 为 `pending / approved / dismissed / promoted`，`promoted_topic_id` 回指需求主题；`(owner_sub, fingerprint)` 唯一去重。
- `radar_collect_runs`：每轮每个来源的状态、读到 / 过滤 / 新增 / 重复与原因；不存页面原文。
- 关键词轮换索引：通用 `settings` 表的 `radar:keyword_index:<platform>`，成功读到一页后 +1。
- 词云：`keyword_cloud_snapshots` 存每日词（归一化键、分类、权重、来源统计、最近出现时间）；`keyword_cloud_category_cache` 存规则不确定词的模型分类；生成状态写 `settings` 的 `keyword-cloud:last_run / last_attempt / last_generated`。
- 需求渠道：`demand_topics.channel` 新增 `xiaohongshu / wechat_mp / bilibili / wechat_channels`；来源 `source_topic_id = radar:<候选 id>`。

## 失败与降级

- 桥接没启动 / 没配 token：每个开启来源记 `skipped`，页面与手工补题不受影响。
- 登录失效 / 页面改版 / 0 条目：`skipped`，写原因。
- 桥接返回失败或抛错：`failed`，写原因，不写假候选。
- 重复标题：按指纹去重，只计 `duplicates`，不覆盖旧候选。
- URL 噪声：搜索页 UI（首页、「大家都在搜」、登录跳转等）不是条目页，不写候选，只计 `filtered`。

## 真实抓取前置条件

- 启动桥接：`npm run media:bridge`。
- 在 ego lite 的 `media-publish` Space 保持小红书 / 抖音登录态（`npm run media:login` 可打开登录页）；B站搜索页通常不需要登录。抖音搜索在登录完成前会记 `skipped`，这是预期行为。
- 公众号与视频号在 v1 不需要也不会读取登录后台。
- 关键词在审核区维护；清空后雷达回到 v1 的公开首页 / 热点 feed。
