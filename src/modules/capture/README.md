# capture

内容抓取 v1（ADR-107，条目 42）。把公众号文章与 B站公开视频 / 专栏的公开信息抓成内部素材，进 `content_items`；每次抓取写 `content_fetch_runs`。

- 页面：`/admin/capture`（「运营」第二列），列表 + 粘贴链接抓取 + 按关键词抓取 + 单条转草稿。
- 数据接口：`GET /api/admin/capture`（列表 / 概览 / 最近运行），`POST /api/admin/capture/fetch`（关键词或链接），`POST /api/admin/capture/items/{id}/draft`（转草稿）。
- 调度：`scripts/ops-loop.mts` 每天本地 08:20 后调用 `runCaptureCollectTick`，复用雷达已保存关键词，每天轮换一个；`CAPTURE_COLLECT_TIME` 可改。
- 公开入口：`index.ts`。边界：`policy.md`。

平台边界：公众号没有公开搜索、robots 不允许自动抓取，直连还会被验证页拦截（未伪装 UA），v1 实际读不到；B站支持公开搜索页与视频链接，专栏接口常返回 -352；小红书、抖音、视频号 v1 如实 `skipped`。

转草稿复用现有 `需求主题 → 生成知识包 → 外库草稿`，不新建平行生成链路；生成物仍带「生成内容」标记，不自动打分、不进内库。
