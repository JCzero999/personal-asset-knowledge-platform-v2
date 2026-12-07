# radar

选题雷达：只读公开列表 / 热点页，把标题、公开链接、列表里的热度 / 点赞 / 排名与 ≤120 字摘要写进 `radar_candidates`。通过后生成一条 `pending` 需求主题，审核与装配仍走 demand / media。

- 页面：嵌在 `/admin/demand-topics` 的「选题雷达」区，不新增首页入口。
- 采集：本机桥接 `scripts/media-bridge.mts` 的 `POST /radar/collect`，每个来源只开 1 次公开页面。
- 调度：`scripts/ops-loop.mts` 每天固定窗口调用 `runRadarCollectTick`。
- 公开入口：`index.ts`。边界：`policy.md`。

来源可访问性见 `logic/adapters.ts`；公众号与视频号没有公开发现入口，固定返回 `skipped` 并写原因。真实抓取依赖各站登录态（小红书 / 抖音可能要求扫码），没有登录时不会伪造成功。
