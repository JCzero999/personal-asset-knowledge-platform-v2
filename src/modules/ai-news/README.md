# ai-news

AIHOT 热点与精选源。只读 `https://aihot.news` 的公开 JSON 接口，把标题、AI 摘要、来源站点、分类、发布时间、AIHOT 评分与热榜名次写进 `ai_news_items`；每次采集写 `ai_news_runs`。

- 页面：`/admin/ai-news`（「运营」第二列新增「AI 热点」），极简列表，不新增首页入口。
- 数据接口：`GET /api/admin/ai-news`（列表 / 按分类 / 按日期），`POST /api/admin/ai-news/refresh`，`POST /api/admin/ai-news/{id}`（通过 → pending 需求）。
- 调度：`scripts/ops-loop.mts` 每天本地 07:10 后调用 `runAiNewsCollectTick`；`AI_NEWS_COLLECT_TIME` 可改。
- 需求候选：`/admin/demand-topics` 的「AI 热点候选」显示最近 5 条未进需求的条目，通过后走既有需求审核 / 装配链路。
- 公开入口：`index.ts`。边界：`policy.md`。

不存正文全文、图片、作者账号、Cookie 或密钥；不自动发文、不自动通过需求、不打分、不进内库。
