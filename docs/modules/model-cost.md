# model-cost · 模型费用自动归集

## 能力

- 用现有 DeepSeek API Key 读官方余额接口，取总余额与充值 / 赠送明细。
- 通过本机桥接 + ego lite 只读打开 `platform.deepseek.com/usage`，取逐日 token 与费用。
- 每个本地日期一行写 `model_cost_snapshots`；同日重复采集 upsert。
- 失败 / 跳过写 `model_cost_sync_runs`，在交付与经营页可见原因。
- 运营循环每天 06:00 后跑一轮；开关与小时可在页面改，也可手动采集一次。

## 边界

- 余额只读 `GET https://api.deepseek.com/user/balance`；不调用任何扣费 / 充值接口。
- 用量页只读：不点任何按钮、不改设置、不充值；需要登录或页面改版时记 `skipped`。
- 金额按「分」存整数；余额接口返回元字符串，展示时再换算。
- 不写 `revenue_entries`，不自动写 `operating_costs`；收入看板口径不变。
- 不存 API Key、Authorization 或完整接口响应；`raw_summary` 只留脱敏字段摘要。
- 失败不写假数：拿不到余额或用量就只写运行记录。

## 表

- `model_cost_snapshots`：日期、provider、currency、余额、当日费用、输入 / 输出 / 合计 token、来源、状态、脱敏摘要。
- `model_cost_sync_runs`：每次采集的余额 / 用量状态与原因。
- `model_cost_settings`：`enabled` 默认开启、`sync_hour` 默认 6。

## 关联

ADR-093、ADR-025（Key 加密存储）、ADR-066（交付与经营）、ADR-084 / ADR-085（每日窗口与桥接接管）、ADR-057（收入口径）。页面入口见 `docs/modules/delivery.md`。
