# delivery · 交付与经营

- `logic/channels.ts`：渠道与交付介质的声明式登记表。
- `logic/analysis.ts`：本月收支、还差几单的纯算术。
- `logic/cost-service.ts`：`operating_costs` 的读写。
- `logic/order-sync.ts`：本机工具成交订单回写；新订单会按商品 ID / 标题尝试归因。
- `logic/order-mapping.ts`：订单 → listing 的纯函数匹配规则与阈值。
- `logic/order-attribution.ts`：归因候选、一次性回填、页面状态汇总。
- `logic/listing-asset-service.ts`：闲鱼商品 ↔ 资产关联、在售列表只读降级、按资产归因汇总。
- 入口：`/admin/delivery`，在「运营」目录里；首页左侧四项与右侧三张卡不变。
- 一次性回填：`npm run delivery:map-orders`（dry-run），`-- --apply` 写库。
- 商品关联：页面「商品↔资产」区，或 `GET/POST /api/admin/listing-assets`；不新建商品主数据。
- 约定见 `policy.md`，决策见 ADR-066、ADR-097。
