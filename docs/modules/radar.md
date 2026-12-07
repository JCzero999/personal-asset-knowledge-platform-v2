# radar · 选题雷达 v1

只读公开列表 / 热点页，把标题、公开链接、列表里的热度 / 点赞 / 排名与 ≤120 字摘要写进 `radar_candidates`。候选先等人审核，通过后生成一条 `pending` 需求主题，再走 demand 的审核与 media 的装配。见 ADR-083。

## 入口

- 页面：嵌在 `/admin/demand-topics` 的「选题雷达」区，不新增首页入口。
- 接口：`GET/PATCH /api/admin/radar`、`POST /api/admin/radar/collect`、`POST /api/admin/radar/candidates/{id}`。
- 桥接：`POST /radar/collect`（本机 9400，Bearer token），只接受平台名，不接受任意 URL。

## 来源

| 来源 | 公开入口 | v1 行为 |
|------|----------|---------|
| 小红书 | `https://www.xiaohongshu.com/explore`（列表页） | 尝试读取首屏笔记标题 / 链接 / 点赞；登录弹窗或 0 条目记 `skipped` |
| 抖音 | `https://www.douyin.com/hot`（热点页） | 尝试读取热词标题 / 链接 / 热度；登录 / 风控或 0 条目记 `skipped` |
| B站 | `https://www.bilibili.com/v/popular/all`（热门页） | 读取视频标题 / 链接 / 播放 / 简介摘要 / 排名；0 条目记 `skipped` |
| 公众号 | 无 | 没有公开的列表 / 热点 / 搜索页；适配器登记但固定 `skipped`，不读登录后台 |
| 视频号 | 无 | 没有公开发现入口；固定 `skipped` |

选择器集中在 `src/modules/radar/logic/adapters.ts`。页面改版时只改这一处；读到 0 条目时桥接返回 `skipped`，不崩溃、不点任何按钮。

## 边界

- **只读。** 只打开公开列表 / 热点页，滚动首屏；不翻页、不进私信、不点发布 / 点赞 / 关注 / 转发。
- **不搬正文。** 只存标题、公开链接、列表信号与 ≤120 字摘要；不存正文全文、图片或原始响应。
- **不存身份。** 标题与摘要先去掉账号 / 邮箱 / @ / 链接；不存作者、昵称、头像、uid、Cookie。
- **不绕风控。** 遇到登录、验证码、安全验证时记 `skipped` 并写原因，不重试、不换 IP、不模拟验证。
- **限速。** 每源每轮 1 次列表页；同源间隔 ≥30 秒；每源每天 ≤3 轮；运营循环每天固定窗口（默认 04:40 后）触发一轮。每日 3 轮只统计 `ok` / `failed`，`skipped` 不消耗额度；整轮都没有真正尝试时放开 `radar:last_run`，当天后续循环还能再试（已达到 3 轮或只有无公开入口的来源时不重试）。同源 30 秒间隔从最近一次真正尝试算起，「不到 30 秒」的限速跳过本身不算。
- **开关。** 总开关与每源开关默认开启；关闭后不抓、不写候选，手动「立即采集」也只返回 `skipped`。
- **只做 pending。** 通过候选只生成 `pending` 需求主题，不自动 `approved`、不送自动审核白名单、不自动装配、不打分、不进内库。

## 数据

- `radar_settings`：总开关与每源开关。
- `radar_candidates`：候选；`status` 为 `pending / approved / dismissed / promoted`，`promoted_topic_id` 回指需求主题；`(owner_sub, fingerprint)` 唯一去重。
- `radar_collect_runs`：每轮每个来源的状态、读到 / 新增 / 重复与原因；不存页面原文。
- 需求渠道：`demand_topics.channel` 新增 `xiaohongshu / wechat_mp / bilibili / wechat_channels`；来源 `source_topic_id = radar:<候选 id>`。

## 失败与降级

- 桥接没启动 / 没配 token：每个开启来源记 `skipped`，页面与手工补题不受影响。
- 登录失效 / 页面改版 / 0 条目：`skipped`，写原因。
- 桥接返回失败或抛错：`failed`，写原因，不写假候选。
- 重复标题：按指纹去重，只计 `duplicates`，不覆盖旧候选。

## 真实抓取前置条件

- 启动桥接：`npm run media:bridge`。
- 在 ego lite 的 `media-publish` Space 保持小红书 / 抖音登录态（`npm run media:login` 可打开登录页）；B站公开页通常不需要登录。
- 公众号与视频号在 v1 不需要也不会读取登录后台。
