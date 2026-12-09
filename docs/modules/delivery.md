# delivery · 交付与经营

## 能力

- 登记销售渠道：现在在用哪些、各自能做上架 / 自动发货 / 订单回写中的哪几件、由谁执行。
- 登记交付方式：网盘链接、聊天全文、邮件。
- 按本月收入与开支算净额、成交均价、还差几单够本、还差几单到月目标。
- 记一笔 / 删一笔经营开支。
- 从本机闲鱼工具回写成交订单：按订单号去重，桥接不可用就整轮跳过。
- 订单归因（自闭环第 5a 项）：同步订单按平台商品 ID、商品标题精确匹配、或高置信标题包含，归到平台 listing（知识包交付物），只填空的 `listingId`。命中多条或低置信不猜，进「待人工确认」；没有候选记「未匹配」。收入金额与口径不变。
- 商品 ↔ 资产（ADR-097）：闲鱼商品就是资产的延伸。`listing_asset_links` 只记「item_id → 资产」映射；商品列表 = 本机工具在售（只读，能读则读）∪ 订单里出现过的商品 ∪ 已关联记录。订单按 `item_id` 归到资产，页面「订单归因」增加「按资产」维度；解除关联只清空资产列，不删除商品记录。不新建商品主数据、不做商品 CRUD。
- 模型成本自动归集（ADR-093）：用现有 DeepSeek Key 读官方余额接口，逐日用量由本机桥接只读打开 `platform.deepseek.com/usage`；结果写独立表，在交付与经营页展示，**不进收入看板，也不自动写成经营开支**。

## 边界

- 不发上架 / 发货 / 改价 / 下架请求：只读订单列表与在售商品列表两类本机工具接口，其余动作仍由本机工具与 studio 承担。
- 订单回写的业务规则在 `logic/order-sync.ts`；调度在仓库内 `scripts/ops-loop.mts`，脚本不写业务判断。
- 商品关联的业务规则在 `logic/listing-asset-service.ts`：在售列表只读本机工具同一套 `XIANYU_BRIDGE_*`，未配置 / 未授权 / 不可用时只降级，不报错、不编数；`asset_object_id` 只接受本人未删除的资产，作品不行。
- 本机工具登录态（ADR-098 / ADR-114）在 `logic/xianyu-auth.ts`：优先读 `data/xianyu-auth.json`（30 秒缓存），文件不存在才回落 `XIANYU_BRIDGE_TOKEN`；请求遇 401（含工具 HTTP 200 + `code:401` 的业务响应）先用 refresh token 换新并重试一次，并发刷新合并成一个请求。refresh 缺失 / 过期 / 失败时，用 `.env.local` 的 `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD` 调 `/api/v1/auth/login` 换新 access + refresh 并写回文件；并发登录同样只跑一个，失败后进程内冷却 5 分钟，不反复尝试锁号。`scripts/ops-loop.mts` 每轮检查剩余有效期，< 6 小时就续期；页面「重新登录」走同一条 refresh → 密码登录链。
- 归因规则集中在 `logic/order-mapping.ts` 的纯函数：商品 ID → 标题精确 → 短标题 ≥ 6 字符的包含；命中多条或低置信一律不回填。只填空 `listingId`，不覆盖已有归因。商品 → 资产的归因另走 `xianyu_item_id`；历史订单只有标题时，仅在标题完全一致且对应商品唯一时匹配，否则保持未关联。
- 一次性回填用 `npm run delivery:map-orders`（默认 dry-run），加 `-- --apply` 才写库；只处理备注能还原商品标题的同步订单，手工记账不猜。
- 不把账号与密钥写进仓库 / 数据库 / 审计；闲鱼登录态只存本机 `data/xianyu-auth.json`（`/data/` 已 gitignore，文件权限按 0600 写）。密码只存在本机 `.env.local`（已 gitignore），代码 / 文档 / 测试 / 日志不写密码；失败信息也不包含密码。
- 收入只读 `revenue_entries`，开支只写 `operating_costs`；收入看板口径不变（ADR-057）。
- 模型成本只写 `model_cost_*` 三张表：余额只读官方接口，用量页只读、不点任何按钮；不写 `revenue_entries`，也不自动写 `operating_costs`。失败 / 跳过写运行记录，不写假数；不存 API Key 与完整响应。
- 没成交时不把「还差几单」算成 0。
- 不改评分、不自动降级；入口在「运营」目录，首页四项与三张卡不变。

## 页面结构

2026-12-08 起 `/admin/delivery` 带页内目录（ADR-088），分区顺序：

1. **本月概览**：收入 / 开支 / 净额 / 还差几单，以及本月目标；
2. **销售渠道**：在用什么渠道、能做什么、由谁执行；
3. **交付方式**：链接、文字或邮件；
4. **订单归因**：汇总、待人工确认清单、最近订单表（默认折叠）与「按资产」维度；
5. **商品 ↔ 资产**：在售 / 订单出现过 / 已关联的商品，商品标题、关联资产、订单数、成交额与关联 / 解除操作；资产用现有对象搜索选择；
6. **经营开支**：记一笔开支与开支记录，只在 `settings:write` 时显示；
7. **模型成本**：当前余额、本月合计、最后更新时间与来源、最近 7 天每日费用 / token、上次采集状态；可在页面开关自动采集、改小时、手动采集一次（ADR-093）；
8. **本月每日**：按日收入 / 开支 / 净额，默认折叠明细。

只重排与加目录，未改查询、收入口径、写接口与权限判断。

## 模型成本

- **余额**：读 `GET https://api.deepseek.com/user/balance`，只接受 DeepSeek 配置里的 Key；金额按分存整数。
- **逐日用量**：本机桥接 `POST /model-cost/usage` 只读打开用量页，表格行 / 文本行交由 `logic/usage-page.ts` 解析；改版或需要登录时记 `skipped`。
- **调度**：运营循环每天 06:00 后跑一轮；`model_cost_settings` 可关、可改小时；整轮跳过会放开当天额度。
- **口径**：模型成本不进入收入看板，也不自动成为经营开支；本月合计只累加已采集到的日期。

## 订单归因状态

`/admin/delivery` 的「订单归因」区只读展示最近 200 笔闲鱼收入：

- **已归因**：`revenue_entries.listing_id` 非空。
- **待确认**：标题命中多条、只满足低置信包含，或已有唯一命中但还没跑回填命令；页面单独列出，不自动写库。
- **未匹配**：没有任何 listing 候选。
- **手工记账**：备注不是本机工具同步写入，没有订单商品信息，不参与自动归因。

## 商品 ↔ 资产

- **表**：迁移 `0040_listing_asset_links.sql` 新建 `listing_asset_links`（`xianyu_item_id` 主键、`owner_sub`、`xianyu_item_title`、`asset_object_id → objects.id`、`note`、时间）；`revenue_entries` 只增一列 `xianyu_item_id` 与索引。
- **来源**：本机工具在售（`GET /api/v1/items`，同一套 `XIANYU_BRIDGE_*`，3 秒超时）∪ 订单同步里出现过的商品（`observeListingItem`）∪ 手动登记（`register`：商品 ID + 标题）∪ 已关联记录。token 失效 / 工具没起 / 返回形状不认识时，页面写明原因并只显示后三类。
- **口径**：一个商品最多关联一个资产；关联幂等 upsert，可改挂；解除只把 `asset_object_id` 置空。订单按 `xianyu_item_id` 归到资产；历史订单没有 item_id 时，只在商品标题完全一致且唯一时匹配。没有关联的订单保持未关联，不猜测。
- **接口**：`GET /api/admin/listing-assets`（`system:read`）返回商品行、按资产汇总与在售降级原因；`POST`（`settings:write`）支持 `{ action: "link", itemId, title, assetId, note? }`、`{ action: "unlink", itemId }` 与 `{ action: "register", itemId, title }`。
- **不做**：不建商品表主数据、不做商品 CRUD、不改订单金额 / 收入口径 / 首页入口 / 交付流程。

## 关联

ADR-066、ADR-065、ADR-057。订单回写见 ADR-067；第 5a 项见 `docs/24_SELF_LOOP_AUDIT.md`；商品 ↔ 资产见 ADR-097；模型成本见 ADR-093。
