# structure · 内容结构模板库

## 能力

1. **采样本**：小红书 / 抖音 / B站走公开搜索页，公众号走公开搜索引擎或粘贴公开文章链接。
2. **拆结构**：只统计标题层级、段落数 / 长度、短段比例、图片数 / 位置、清单数、开头与结尾类型；正文不落库。
3. **归纳模板**：用已配置的模型把一批样本归纳成 ≤3 条平台模板，先落 `draft`。
4. **审核与启用**：在 `/admin/media` 的「结构模板」区查看样本与模板，改名称、启用 / 停用。
5. **注入生成**：`prepareCopies` 按平台读取 active 模板，作为「组织要求」注入公众号、抖音与小红书文案生成。

## 数据表

- `structure_samples`：样本（标题、URL、信号、结构统计、指纹、批次、状态）。
- `structure_templates`：模板（平台、名称、骨架 JSON、技巧标签、来源摘要、状态、来源）。
- `structure_runs`：采集批次（状态、各源结果 JSON、限速计数、原因）。

## 对外入口

- 页面：`/admin/media` 的「结构模板」区（锚点 `media-structures`）。
- HTTP：`/api/admin/structures` 与子路由，详见 `docs/06_API.md`。
- 跨模块：`src/shared/contracts/structure-templates.ts`，媒体文案生成只从这里取 active 模板。

## 边界

见 `policy.md`。一句话：只学结构，不搬内容；只读公开页，不碰后台与私域；模板先进草稿，人启用后才生效。
