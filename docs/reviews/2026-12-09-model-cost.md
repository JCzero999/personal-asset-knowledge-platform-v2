# 2026-12-09 · DeepSeek 模型费用自动归集（ADR-093）

## 目标

把 DeepSeek API 的余额与逐日用量自动记进平台，在「交付与经营」页看到模型成本；不进入收入看板，不写密钥，不伪造数字。

## 落地

- 新模块 `src/modules/model-cost/`：余额解析 / 请求、用量页配置与解析、存储、调度。
- 迁移 `drizzle/0037_model_cost.sql`：
  - `model_cost_snapshots`（owner + provider + date 唯一，同日 upsert）
  - `model_cost_sync_runs`（每次采集的余额 / 用量状态与原因）
  - `model_cost_settings`（默认开启、06:00）
- 桥接 `scripts/media-bridge.mts` 新增 `POST /model-cost/usage`：在 `media-publish` Space 只读打开 `https://platform.deepseek.com/usage`，返回原始表格行 / 文本行；不点按钮、不改设置、不充值。
- 运营循环 `scripts/ops-loop.mts` 在作品数据采集之后调用 `runModelCostSyncTick`，结果写 `status.json` 的 `modelCost`。
- 交付与经营页新增「模型成本」区（锚点 `delivery-model-cost`，进页内目录）：当前余额、本月合计、最后更新与来源、最近 7 天每日费用 / token、上次采集原因；可开关、改小时、手动采集一次。
- 新增接口：`GET/POST /api/admin/model-cost/settings`、`POST /api/admin/model-cost/sync`。

## 真实验证

### 余额（成功）

- 使用现有 `llm` 设置里加密保存的 DeepSeek Key 调用 `GET https://api.deepseek.com/user/balance`。
- 返回 `balanceStatus=ok`，`currency=CNY`，`total_balance` 对应 **1380 分（¥13.80）**。
- 已写入 `model_cost_snapshots`：`snapshot_date=2026-12-08`，`source=api`。未打印 Key、Authorization 或完整响应。
- 真实库升级前自动备份：`data/app.db.bak-2026-12-08T12-24-15-441Z`。

### 用量页（跳过，未伪造）

- 重启本机桥接后 `/health` 显示 `modelCostReadOnly: true`、`modelCostSource=https://platform.deepseek.com/usage`。
- 两次调用 `POST /model-cost/usage` 均返回：
  `{"ok":false,"skipped":true,"reason":"读取模型用量页失败：Error: page.goto failed: net::ERR_PROXY_CONNECTION_FAILED"}`
- 原因在 ego 浏览器侧（代理不可用），不是平台代码错误；未登录态也未验证。运行记录写 `usageStatus=skipped`，没有写任何费用 / token 数字。

### 页面

- 用真实库的一致快照（`VACUUM INTO`）复制到临时库，把模型费用行的 `owner_sub` 改为 mock 身份，启动隔离的 `next start -p 3100`（`AUTH_MODE=mock`）。
- `GET /admin/delivery` 返回 200，HTML 含「模型成本」「当前余额」「13.80 元」「2026-12-08」「余额接口」「自动采集」。
- 真实库与运行中的 3000 应用未改页面数据；验证后已停止 3100 实例并删除临时库。

## 测试与闸门

- 新增 `tests/modules/model-cost.test.ts` 12 条：余额解析（正常 / 异常 / HTTP 401 / 超时）、用量页 fixture（表头 / 同日多行 / 斜杠日期 / 空页面）、同日 upsert 幂等、开关关闭不跑、失败不写假数、成本不进收入看板、每日窗口只跑一次。
- 更新 `tests/scripts/media-bridge-scripts.test.ts` 覆盖 `model_cost_usage` 脚本；更新 `tests/core/platform.test.ts` 模块 / 技能清单；迁移条数断言 37 → 38。
- `npm run typecheck`：通过。
- `npm run lint`：0 error，23 条既有 warning。
- `npm run build`：通过。
- `node node_modules/vitest/vitest.mjs run --maxWorkers=2`：125 个文件通过 / 3 跳过；1418 条通过 / 5 跳过。
- `npm run check:theme`：129 名、8 块集合一致、0 失败。
- `npm run check:contrast`：41/41 组通过。

## 残留风险

1. 用量页真实解析未验证：ego 浏览器当前 `ERR_PROXY_CONNECTION_FAILED`；修好代理并登录后，需要再跑一次 `/api/admin/model-cost/sync` 或页面「立即采集一次」确认表格行能解析。
2. DeepSeek 用量页若改版或列名变化，会按设计记 `skipped`，需要更新 `src/modules/model-cost/logic/usage-page.ts` 的选择器 / 表头关键词。
3. 余额接口返回多币种时只取 CNY（没有 CNY 时取第一条）；当前账号只有 CNY。
4. 本月合计只累加已采集到的日期；用量页连续失败时不会补历史，页面会显示原因。
5. 桥接需要重新启动才加载新端点；`scripts/autostart.ps1` 重启后会自动带上。
