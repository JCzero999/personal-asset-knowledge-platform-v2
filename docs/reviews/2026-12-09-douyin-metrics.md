# 抖音作品数据采集：实现与真实一轮（2026-12-09）

## 结论

- 作品数据自动采集已从「只看小红书公开页」扩到「也能用 ego lite 只读抖音创作中心内容管理列表」。
- 抖音候选不要求 `external_url`；按标题对回已发布作品，0 命中 / 多条同名 / 一行对多作品 / 五项全空都 `skipped`，不猜。
- 2026-12-08 本机真实一轮：库内唯一已发布抖音作品「应届生转行简历初筛通过法」匹配成功，读出播放 7、点赞 0、评论 0、分享 0、收藏 0，发布日期 2026-12-08，已写入 `media_metrics`。
- 四项质量门全过。

## 端点与平台分支

`POST /metrics/collect`（本机桥接，Bearer token）现在接受：

```json
{ "platform": "douyin", "works": [{ "id": "<copyId>", "title": "<库内标题>" }], "minGapMs": 2500 }
```

- `platform=xiaohongshu`：保持原行为，工单带 `{id,url}`，读公开笔记页。
- `platform=douyin`：工单带 `{id,title}`，在 `media-publish` Space 打开
  `https://creator.douyin.com/creator-micro/content/manage`，按 ADR-085 的 ownership
  分支接管空闲空间；只读列表并向下滚动加载，不点开作品详情、不点赞 / 评论 / 关注、不改设置。
- 两个平台各自 1–5 条；服务端分批调用，一个平台不可用只影响该批。

## 列表解析与标题匹配

实现：`src/modules/media/logic/douyin-metrics.ts`（桥接与单测共用）。

- 页面结构：`article[class*="creator-work-card"]`，标题按钮
  `[class*="creator-work-card__title"]`，日期形如 `2026年12月08日 09:12`，指标是
  「标签 + 数值」相邻结构。
- 计数：只认「标签后紧跟数字」，支持千分位与 `万` / `亿` / `w`；读不到记 `null`。
  操作行里的「分享」后面接的是「删除作品」，不会串成指标。
- 标题：NFKC、首尾去空白、连续空白压缩后，完全相同或以库内标题开头且后一个字符是
  空白 / 标点 / 话题符号才算命中。这样「简历修改」不会被短标题「简历」误吃。
- 歧义：0 条命中、列表多于 1 条同名、同一列表行对上多个作品，都 `skipped` 并写明原因。
- 五项计数全空：`skipped`（可能改版），不写全 0 假数据。
- 写入：`media_metrics` 同表，`source=auto`，`note` 固定带「抖音创作中心」；列表未显示的
  字段写 0 并在备注逐项标注。同一天同一作品单行 upsert，人工值优先。

## 真实一轮

前置：主人抖音已登录；ego lite 的 `media-publish` Space 可用。本机系统代理
`127.0.0.1:36600` 当时没有监听，ego 直连报 `ERR_PROXY_CONNECTION_FAILED`；抓取期间临时关闭
系统代理，结束后已恢复为开启（`ProxyEnable=1`）。

1. 桥接探针（不写库）：

```json
{
  "ok": true,
  "results": [
    { "id": "probe", "status": "ok", "views": 7, "likes": 0, "comments": 0,
      "shares": 0, "collects": 0, "publishedAt": "2026-12-08", "reason": null }
  ]
}
```

2. 服务端完整路径 `collectAutoMetrics(..., { platforms: ["douyin"] })`：

```json
{
  "status": "ok",
  "attempted": 1,
  "collected": 1,
  "skipped": 0,
  "failed": 0,
  "works": [
    { "copyId": "01M99J1K2ZZYBR2947P79S6D6J", "platform": "douyin",
      "title": "应届生转行简历初筛通过法", "status": "ok",
      "views": 7, "likes": 0, "comments": 0, "collects": 0, "shares": 0,
      "publishedAt": "2026-12-08", "reason": null }
  ]
}
```

3. 库内结果：

| 表 | 关键字段 |
|----|----------|
| `media_metrics` `01M9ATJ25S7P9DZR9NSVZC0E47` | `copy_id=01M99J1K2ZZYBR2947P79S6D6J`、`collected_at=2026-12-08`、`views=7`、`likes=0`、`comments=0`、`shares=0`、`collects=0`、`source=auto`、`note=抖音创作中心，自动采集` |
| `media_metric_collect_runs` `01M9ATJ25V57P4ZAXYM5BTS2YT` | `platform=douyin`、`status=ok`、同五项计数、`reason=null`、`started_at=2026-12-08T12:37:41.294Z` |

4. 匹配情况：
   - 库内抖音已发布作品只有 1 条，列表首条即该作品，标题按钮展示为
     「应届生转行简历初筛通过法。#应届生简历 #转行简历 #简历初筛 #简历修改 #求职干货」。
   - 按「以库内标题开头且后一个字符是 `。`」规则命中，未误配列表里的其他作品。
   - 列表还显示 20 条其他作品，但不在本轮候选内，未读取、未落库、未改动。
   - 字段完整：播放 / 点赞 / 评论 / 分享 / 收藏五项都读到，没有「列表未显示」备注。

截图：`docs/reviews/assets/2026-12-09-douyin-metrics/creator-manage.png`
（创作中心内容管理列表，首条作品与五项指标可见）。

## 测试与质量门

- 新增 `tests/modules/douyin-metrics.test.ts`：计数含「万」/「亿」/ 千分位、日期、
  真实文本结构解析、操作行「分享」不串值、精确 / 边界匹配、0 命中、多条同名、
  一行对多作品、五项全空跳过。
- 扩展 `tests/modules/media-metrics-auto.test.ts`：抖音不要求 `external_url`、按标题
  发工单、缺字段备注、每平台各 5 条、平台间桥接降级、抖音 skipped 不占当天额度。
- 新增 `tests/server/douyin-metrics-migration.test.ts`：旧运行记录保留、平台 CHECK 扩到
  抖音、未知平台仍拒绝、重复打开不二次迁移。
- 桥接脚本语法回归加 `metrics_douyin`（共 10 类）。
- 实跑结果：
  - `npm run typecheck`：通过。
  - `npm run lint`：0 error，23 条既有 warning（其中 1 条来自未跟踪临时脚本），本次新增文件无 warning。
  - `node node_modules/vitest/vitest.mjs run --maxWorkers=2`：130 个文件（127 通过 / 3 跳过），1441 条（1436 通过 / 5 跳过）。
  - `npm run build`：通过。中间有一次重试因本机内存压力 OOM（exit 134），原样重跑即通过，不是代码错误。
  - `npm run check:theme`：3 套主题 PASS。
  - `npm run check:contrast`：41/41 组通过。

## 残留与风险

- 系统代理 `127.0.0.1:36600` 没有监听时，后续定时采集会记 `skipped`（代理 / 断网按环境
  不可用处理），恢复代理或直连后才能自动回数；不会写假数据。
- 创作中心页面结构由列表卡片类名前缀定位；平台大改版时可能读不到行或字段，届时记
  `skipped` / `failed` 并写原因，需要按新 DOM 更新 `douyin-metrics.ts` 与脚本选择器。
- 抖音列表标题带正文首行与话题，匹配采用带边界的开头匹配；如果平台把标题和正文拆成
  不同元素或改写标题，可能 0 命中并跳过，不会猜。
- 真实抓取只覆盖 1 条已发布抖音作品；多作品、同名作品、分页滚动加载的现场表现仍以
  后续真实轮次为准。
