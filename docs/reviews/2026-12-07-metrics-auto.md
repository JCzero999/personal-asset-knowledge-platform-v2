# 2026-12-07 · 作品数据自动采集 v1（小红书，ADR-084）

- 契约：Orca 派单「作品数据自动采集（先只小红书，ego lite 读自己的作品）」。
- 结论：succeeded；未 push。代码、迁移、测试与文档已交付。
- 未做：未在真实登录态下抓取小红书页面；公众号 / 抖音 / 视频号数据不在本轮；未做多账号、他人作品或创作后台采集。

## 一、做了什么

1. **范围**：只取 `media_copies` 中 `platform=xiaohongshu`、`status=published`、有 `external_url` 的本人作品；每次最多 5 个，按「最久没读」排序；每个作品每天最多一次（成功 / 跳过 / 失败都写运行记录）；当天已有数据（人工或自动）的作品直接排除。
2. **桥接只读端点**：`scripts/media-bridge.mts` 新增 `POST /metrics/collect`，只接受 1–5 条小红书公开笔记链接；复用 `media-publish` Space 从自己的主页点开笔记（直接打开缺 `xsec_token` 会 404），只滚动与读取；不点赞、不收藏、不评论、不关注。`--check` / `/health` 增加 `metricsReadOnly` / `metricsMaxWorks`。
3. **字段映射**：点赞 → `media_metrics.likes`；收藏 → 新增 `collects`；评论数 → `comments`；浏览优先读 `.view-count` 或正文「N 浏览」，读不到桥接返回 `null`，平台写 `views=0` 并在 `note` 写「浏览未公开」；分享 / 涨粉公开页不提供，记 0。点赞 / 收藏 / 评论任一读不到，整条记 `failed`，不把 0 当真实值。
4. **写库**：人工与自动共用 `metrics-service` 的 `writeMetric`，同表同字段；唯一键仍是 `(copy_id, collected_at)`。新增 `source` 列（`manual` / `auto`）。当天已有人工登记时自动采集跳过、不覆盖；人工后记会覆盖自动值并把来源改回 `manual`。
5. **调度与开关**：`media_settings.metrics_auto_enabled` 默认开启；`/admin/media` 的「运营规则」可关。运营循环每天固定窗口（本地 `05:20` 后，`METRICS_COLLECT_HOUR` 可改小时）跑一轮；`status.json` 增加 `metricsAutoEnabled` / `metricsCollect`，页面列出最近 12 条采集记录。
6. **迁移**：`drizzle/0032_metrics_auto.sql`：`media_metrics.collects` / `source`、`media_settings.metrics_auto_enabled`、新表 `media_metric_collect_runs`；旧指标默认 `collects=0`、`source=manual`。
7. **测试**：新增 `tests/modules/media-metrics-auto.test.ts` 11 条、`tests/server/metrics-migration.test.ts` 1 条；`tests/server/import-migration.test.ts` 迁移数更新为 33。
8. **文档**：ADR-084、`docs/modules/media.md`、`docs/06_API.md` 7.13、`docs/05_CHANGELOG.md`、`HANDOFF_PROMPT.md`、`plan.md`、`docs/22_TODO.md` P0-3。

## 二、证据

### EV-CMD

```text
$ npm run typecheck
> node node_modules/typescript/bin/tsc --noEmit
EXIT:0
```

```text
$ npm run lint
✖ 20 problems (0 errors, 20 warnings)
EXIT:0
```

说明：20 条警告都是既有的未使用变量（`fail` / `table`），本轮没有新增 warning；0 error。

```text
$ npm run build
...（Next.js 16.4.6 构建完成，路由表输出正常）
EXIT:0
```

```text
$ npm test
Test Files  114 passed | 3 skipped (117)
     Tests  1336 passed | 5 skipped (1341)
EXIT:0
```

```text
$ node node_modules/vitest/vitest.mjs run tests/modules/media-metrics-auto.test.ts tests/server/metrics-migration.test.ts
Test Files  2 passed (2)
     Tests  12 passed (12)
EXIT:0
```

### EV-FILE

- `drizzle/0032_metrics_auto.sql`：`collects` / `source`、`metrics_auto_enabled`、`media_metric_collect_runs`；`drizzle/meta/_journal.json` idx 32。
- `src/server/db/schema.ts`：`mediaMetrics.collects` / `source`、`mediaSettings.metricsAutoEnabled`、`mediaMetricCollectRuns` 与 CHECK / 索引。
- `src/modules/media/logic/metrics-service.ts`：`writeMetric` 共用写入、`recordAutoMetric`、`MetricSource`；`collects` 进入 `MetricView` / `MetricWindowRow` / `todayOperations`。
- `src/modules/media/logic/metrics-auto.ts`：桥接适配器、候选筛选、每作品每天一次、失败 / 跳过留痕、`runAutoMetricCollectTick`、`METRICS_LAST_RUN_KEY`。
- `src/modules/media/logic/settings-service.ts`：`metricsAutoEnabled` 默认 `true`，保存写审计。
- `scripts/media-bridge.mts`：`METRICS_SCRIPT`、`collectXiaohongshuMetrics`、`POST /metrics/collect`、`metricsReadOnly` / `metricsMaxWorks`。
- `scripts/ops-loop.mts`：每轮调用 `runAutoMetricCollectTick`，`status.json` 写 `metricsAutoEnabled` / `metricsCollect`。
- `src/app/admin/media/page.tsx`、`src/components/media-controls.tsx`：开关、收藏 / 来源列、自动采集记录区。
- `tests/modules/media-metrics-auto.test.ts`、`tests/server/metrics-migration.test.ts`、`tests/server/import-migration.test.ts`。
- `docs/03_DECISIONS.md` ADR-084、`docs/modules/media.md`、`docs/06_API.md` 7.13、`docs/05_CHANGELOG.md`、`HANDOFF_PROMPT.md`、`plan.md`、`docs/22_TODO.md` P0-3。

## 三、调度与幂等规则

- 每日窗口：`shouldRunDaily(lastRun, now, 05, 20)`；当天认领写 `settings.key = metrics:last_run`，认领失败（今天已跑）直接返回 `null`，不调桥接。
- 每作品每天一次：候选排除当天任何 `media_metrics` 行与当天任何 `media_metric_collect_runs` 行；因此同一天第二轮的 tick 不会再读同一作品。
- 写库幂等：沿用 `(copy_id, collected_at)` 唯一索引与 `onConflictDoUpdate`；同日同作品只有一行。
- 人工优先：自动写前再查一次当天行，存在则记 `skipped` 并保留人工值；人工写入直接覆盖并改 `source=manual`。

## 四、真实采集前置与风险

- 需要本机 ego lite 的 `media-publish` Space 保持小红书登录态；登录失效时整轮 `skipped`，不写假数据。
- 小红书笔记直接链接缺 `xsec_token` 会 404，桥接必须从自己的主页点开；主页找不到、笔记删除、页面改版都会 `skipped`。
- 公开页通常不显示浏览数，自动数据里 `views` 多为 0 且带「浏览未公开」备注；需要阅读数时仍可人工补录。
- 小红书页面选择器（`.like-wrapper .count` 等）可能随改版变化；失效时整条 `failed`，不会写 0。选择器集中在桥接脚本的 `METRICS_SCRIPT` 内，后续改版只改这一处。
- 每天只跑一轮并认领当天额度；桥接在窗口时不可用则当天不自动重试，人工登记仍可用；如需当天补跑，下一次升级可考虑“失败释放额度”，本轮未做。
