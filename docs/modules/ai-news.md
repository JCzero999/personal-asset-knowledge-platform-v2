# ai-news · AI 热点

## 能力

- 只读 aihot.news 公开 JSON 接口：精选（最近 24 小时）与热榜（过去 48 小时 Top 10）。
- 每条按 `external_id / url / title_hash` 去重；同题合并，热榜补齐名次、信号数与来源数。
- 分类优先用站点 slug（模型 / 产品 / 行业 / 论文 / 教程 / 观点）；缺失或热榜条目按关键词粗分并标「推断」。
- 运营循环本机 07:10 后每天抓一次；`AI_NEWS_COLLECT_TIME` 可改。手动刷新与每日调度共用同一服务，手动 5 分钟冷却。
- `/admin/ai-news` 显示今日条数、上次抓取时间、分类分布与时间倒序列表；标题新窗口打开原文。
- 一条热点可「通过」为 pending 需求主题（channel `aihot`），重复通过幂等；不自动 approved、不自动装配、不发文。

## 边界

- 只用公开接口；不登录、不用 Cookie / API Key、不抓 HTML、不渲浏览器、不绕频率限制。
- 每次采集固定 2 个请求；站点限制 150 次/小时、同一接口 60 秒，远低于上限。
- 不存正文全文、图片、作者账号或接口整段响应；`raw_json` 只留单条公开字段。
- 接口失败记 `partial / failed` 与原因，不写假条目；冷却期记 `skipped`，不访问站点。
- 分类推断只作展示标注，不冒充站点分类；热度没有平台数值时显示热榜名次 / 信号数或 AIHOT 评分。
- 不自动生成知识包、不自动发布、不改需求审核与雷达流程。
- `demand_topics` 重建只为放宽 channel 约束，旧行原样保留；迁移只增不删。

## 表

- `ai_news_items`：`external_id`、原文 / 站内 / 事件页链接、标题、`title_hash`、摘要、来源、分类与是否推断、AIHOT 评分、热榜名次 / 信号数 / 来源数、精选 / 热榜标记、发布 / 发现 / 首次 / 最近入库时间、`promoted_topic_id`、原始单条。
- `ai_news_runs`：触发方式、状态（`ok / partial / skipped / failed`）、精选 / 热榜条数、新增 / 更新、分类统计、HTTP 状态、原因、起止时间与耗时。
- `settings`：只存 `ai-news:last_run`、`ai-news:last_attempt` 与两条接口的 ETag。

## 关联

ADR-102、ADR-054（需求主题）、ADR-055（生成知识包）、`src/lib/ai-news.ts`（对外形状）、`src/shared/contracts/demand-topics`。页面入口见运营第二列「AI 热点」。
