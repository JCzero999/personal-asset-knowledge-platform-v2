# delivery · 交付与经营

- `logic/channels.ts`：渠道与交付介质的声明式登记表。
- `logic/analysis.ts`：本月收支、还差几单的纯算术。
- `logic/cost-service.ts`：`operating_costs` 的读写。
- 入口：`/admin/delivery`，在「系统」目录里；首页左侧四项与右侧三张卡不变。
- 约定见 `policy.md`，决策见 ADR-066。
