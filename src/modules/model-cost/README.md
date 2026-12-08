# model-cost · 模型费用自动归集

## 能力

- 用现有 DeepSeek API Key 调用官方余额接口，取总余额与充值 / 赠送明细。
- 通过本机桥接 + ego lite 只读打开 `platform.deepseek.com` 用量页，取逐日 token 与费用。
- 每个本地日期一行写 `model_cost_snapshots`，同日重复采集 upsert。
- 失败 / 跳过写 `model_cost_sync_runs`，页面可见原因。
- 每天固定窗口（默认 06:00 后）由运营循环跑一轮；开关默认开启。

## 边界

- 余额只读 `GET https://api.deepseek.com/user/balance`；不调用任何扣费 / 充值接口。
- 用量页只读：不点任何按钮、不修改设置、不充值；需要登录时如实记 `skipped`。
- 金额按「分」存整数；余额接口返回元字符串，展示时再换算。
- 不写 `revenue_entries`，不自动写 `operating_costs`，收入看板口径不变。
- 不存 API Key、Authorization 或完整接口响应；`raw_summary` 只留脱敏字段摘要。
- 失败不写假数：拿不到余额或用量就只写运行记录。
