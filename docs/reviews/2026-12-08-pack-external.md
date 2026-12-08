# 2026-12-08 · 生成知识包自动进外库草稿（ADR-087）

## 结论

生成知识包现在会在生成成功后自动创建一条外库作品草稿，并带上 AI 判断的分类与标签。真实库已用一条已通过题目跑通，草稿可在外库作品星系与详情面板正常展示。

## 真实生成

- 题目：`01M94HPM2WHE1PDKNVDHV5VXRN` —「应届生和转行的人，简历怎么过初筛」
- 模型：`deepseek-chat`
- 生成物 `generated_packs`：`01M9A58S45Y3MWD6NS6MSCJWSJ`
- 外库草稿 `objects`：`01M9A58ST8KWFNPRSY0XH05QCM`

草稿字段（真实库查询）：

```text
type=work
library=external
status=draft
source=ai_extracted
origin=self
source_type=NULL
category_code=c-pjnm64qj（知识库）
source_note=生成知识包 01M9A58S45Y3MWD6NS6MSCJWSJ
tags=学习方法、批量导入、经验分享
```

`generated_packs.object_id` 已回写为同一草稿 id。

## 截图

- `docs/reviews/assets/2026-12-08-pack-external/pack-detail.png`
  - 生成知识包详情页：显示「生成内容」标记、模型、生成依据、以及新增的「外库草稿 → 打开草稿」。
- `docs/reviews/assets/2026-12-08-pack-external/workspace-draft.png`
  - 工作台作品星系与详情：草稿作为作品节点出现，详情显示 `作品 / 外库 / 草稿 / 知识库`、来源 `AI 提取`、来路 `自建`、标签 `学习方法 / 批量导入 / 经验分享`；星系大类节点为「知识库」，小类节点为对应标签。

截图方式说明：本机应用以 `AUTH_MODE=logto` 运行，worker 内没有 Logto 会话。截图使用真实库的 `VACUUM INTO` 快照（`data/app.screenshot.db`，用后即删），仅把该 pack 与草稿的 `owner_sub` 临时改成 `mock-local-user`，以 `AUTH_MODE=mock` 在 3100 端口启动同一份构建产物渲染；页面数据与主库一致，主库只改了新建的这条草稿与 `object_id`，没有改评分、收入或其他业务数据。

## 分类与标签规则

- 大类：分类模型从启用中的 `categories` 里选，生成知识包路径不新建分类；命中不了则落 `uncategorized`。
- 小类：没有独立字段，按现有惯例写成主题标签；模型从现有 `tags` 里选，未知标签丢弃并记说明，不新建。
- 复用：分类与标签决策走 `src/server/services/tagging-service.ts` 的 `classifyAndTag`，批量导入与生成知识包共用；批量导入仍保留 ADR-032 的「有条件新建词条」行为。
- 置信度：低于 0.7、模型不可用或返回脏数据时，草稿仍创建，分类「未分类」、标签空，写 `console.warn`。

## 批量导入回归

`src/server/services/import-service.ts` 的 classify 阶段改为调用 `classifyAndTag`，行为口径保持：允许新建分类 / 标签、作业指定大类时不新建分类、低置信度只记「待人工确认」不整体降级、模型异常仍走阶段失败重试。

## 质量门

| 闸门 | 命令 | 结果 |
|------|------|------|
| typecheck | `npm run typecheck` | 退出码 0 |
| lint | `npm run lint` | 0 error，20 warning（均为既有未使用变量） |
| test | `node node_modules/vitest/vitest.mjs run --maxWorkers=2` | 117 文件通过 / 3 跳过；1362 通过 / 5 跳过 |
| build | `npm run build` | 成功 |

新增 / 调整的测试：

- `tests/modules/pack-external-draft.test.ts`：草稿创建、分类与标签写入、未知标签不新建、低置信度降级、模型异常降级、星系查询取到分类标签。
- `tests/modules/generated-pack.test.ts`：生成后追加 `generated_packs` 并自动建外库作品草稿。
- `tests/modules/media-demand-assembly.test.ts`：自动装配同样落一条外库草稿。
- 迁移计数断言更新为 36。

## 改动文件

- `src/server/services/tagging-service.ts`（新增）
- `src/modules/studio/logic/pack-draft.ts`（新增）
- `src/modules/studio/logic/generation.ts`
- `src/modules/studio/logic/pack-service.ts`
- `src/server/services/import-service.ts`
- `src/server/db/schema.ts`、`drizzle/0035_pack_object.sql`、`drizzle/meta/_journal.json`
- `src/app/admin/generated-packs/[id]/page.tsx`
- 测试与文档（见 `docs/05_CHANGELOG.md`）
