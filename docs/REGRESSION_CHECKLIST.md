# 原有已验证功能回归清单

> 用途：每个增强阶段结束后逐条勾选。未通过的条目不得被写成「原有功能不回退」。  
> 勾选表示**本阶段复跑通过**，不是历史曾经通过。新阶段开始时把勾选清回未选，或在文末「阶段记录」另开一节，避免旧勾选冒充新结果。  
> 权威关系：保护对象是当前已验证行为。增强目标以根目录 `goal.md`、`plan.md` 与 `docs/03_DECISIONS.md` 的 ADR-048 为准。`docs/00_SCOPE.md`、`docs/drafts/01_PHASE1_DESIGN.md`、`docs/10_BACKLOG.md` 是既有阶段记录，不得覆盖上述三份。  
> 行为口径来自仓库现行文档（`README.md`、`docs/00_SCOPE.md`、`docs/06_API.md`、`docs/09_USER_GUIDE.md`、ADR-029）以及 2026-12-04 校准盘点。与这些文档冲突时，以代码与现行 API 文档为准，并先升维，不在回归里偷偷改规则。

## 怎么用

1. 先跑「G. 质量门」。质量门红，先停，不把功能回归写成通过。
2. 标了「单测可覆盖」的条目：对应 Vitest 文件全绿即可勾选，并写下测试文件名。
3. 标了「需真实服务」的条目：没连上 RAGFlow / LightRAG / Logto 时记「未测」，不要勾选。
4. 观察到与下列预期不一致：停手，写升维报告，禁止为了勾选去改核心规则或数据模型。

阶段 0 只建立本清单并实跑质量门，不重跑需要界面或外部服务的条目。那些条目保持未勾选。

## A. 上传 / 解析 / 检索 / 下载

内容底座是 RAGFlow 单一 dataset。业务身份是 ULID，`document_id` 只是可变指针。`meta_fields` 镜像 `content_key`、`owner_type`、`owner_id`、`library`、`archived`、`format`、`source`，不镜像 `status`。

- [ ] 上传主内容后出现 `content_ref`，并入队 `sync_jobs`（outbox）。单测可覆盖：`tests/server/content-service.test.ts`、`tests/server/sync-service.test.ts`。
- [ ] 解析可触发、可轮询；解析完成后状态为已解析。单测可覆盖：`tests/server/parse-service.test.ts`。
- [ ] `GET /api/search` 按相似度排序；摘要只渲染纯文本与 `<mark>`，不注入原始 HTML。单测可覆盖：`tests/server/search-service.test.ts`、`tests/lib/search-highlight.test.ts`。
- [ ] 原文下载成功时是文件流，内容与上传字节一致。单测可覆盖：`tests/server/content-store.test.ts`、`tests/server/content-disposition.test.ts`。需真实服务：对真实 RAGFlow 再对一次字节。
- [ ] 归档后，同一条检索不再返回该内容。需真实服务（README 已记录的成功路径）。
- [ ] RAGFlow 未配置或不可用时，上传 / 解析 / 检索返回明确错误；工作台列表、状态机、其余页面仍可打开。单测可覆盖配置缺失路径；需真实服务确认「其余功能不被拖垮」。

## B. 四阶段工作流

作品状态只允许逐级前进：`draft → finished → published → practiced`。不可跳级、不可回退。作品只在外库；内库只有资产。

- [ ] 合法迁移成功，`revision` 加 1。单测可覆盖：`tests/domain/workflow.test.ts`、`tests/server/object-service.test.ts`。
- [ ] 跳级、回退、对资产写状态，返回 409 `INVALID_TRANSITION` 或 400。单测可覆盖。
- [ ] 已归档作品推进状态返回 409 `CONFLICT`（`details.archivedAt`）；取消归档后可继续。单测可覆盖。
- [ ] 软删除只写 `deletedAt`，重复删除得到 404，不是幂等成功。单测可覆盖：`tests/server/object-repository.test.ts`。
- [ ] `expectedRevision` 冲突时返回 409，不覆盖新写入。单测可覆盖。
- [ ] 跨库迁移不能把外库资产直接改到内库（409 `LIBRARY_ENTRY_DENIED`）。内库资产可以降到外库。单测可覆盖。

## C. practiced 沉淀

`published → practiced` 不是普通状态迁移。同一请求（`POST /api/objects/{id}/practice`，或状态接口 `to=practiced` 转交的同一结算）里完成沉淀。不存在「已实践但未沉淀」。

- [ ] 同一事务创建内库资产：`type=asset`、`library=internal`、`sourceType=practiced_work`、`originWorkId` 指回作品、`aiStatus=approved`。单测可覆盖：`tests/server/practice.test.ts`。
- [ ] 作品写入 `status=practiced`、`practicedAt`、`practiceMetrics`、`settledAssetId`，且作品仍在外库。单测可覆盖。
- [ ] 任一步失败整笔回滚，作品留在 `published`。不出现无等级资产，也不出现没有资产的 practiced 作品。单测可覆盖。
- [ ] 已结算作品再次实践不新建第二条资产（`settled_asset_id` 已有则返回既有结果 / 409 `CONFLICT`）。单测可覆盖。
- [ ] practiced 后作品不自动归档，仍出现在默认列表、检索与图谱。单测可覆盖列表过滤；图谱侧需真实服务或现有图谱测试。

## D. 价值评分

外库资产进内库只有打分 / 复核两条路。六维加权总分：≥75 自动入库并立刻五维评估；60–74 进入待复核；<60 留在外库。内库资产必须有五维分（各 1–5）和 S/A/B/C。等级阈值：S≥21，A 16–20，B 11–15，C≤10。

- [ ] 六维打分三条出口与上述阈值一致，服务端算总分。单测可覆盖：`tests/server/asset-score.test.ts`、`tests/domain/value.test.ts`。
- [ ] 仅 `needs_review` 可复核；通过则入库并评估，拒绝则留外库。单测可覆盖：`tests/server/asset-review.test.ts`。
- [ ] 新建时显式选择内库：跳过外库打分，建好后立刻五维评估并带等级。单测可覆盖。
- [ ] 内库资产缺少等级时数据库 CHECK 拒绝写入。单测可覆盖（含绕过应用层直写）。
- [ ] 实践沉淀与内库评估在模型不可用时走确定性兜底（五维各 2 分 → C，`valueScores.source=fallback`），不跳过评估，实践结算不因此失败。单测可覆盖：`tests/server/practice.test.ts`。
- [ ] 价值重评、使用度复核不把「只改等级不改分」写成合法路径。单测可覆盖：`tests/server/reassess.test.ts`、`tests/server/usage-service.test.ts`。需真实服务：绑定真实模型时的打分不在本清单的假网关单测里。

## E. LightRAG 图谱与可视化

- [ ] 实体列表、默认两层邻域、图问答、手动同步的接口形状与 `docs/06_API.md` 第 9 节一致。LightRAG 不可用时这些接口返回 500，而不是拖垮其他路由。单测可覆盖：`tests/server/graph-service.test.ts`、`tests/server/graph-query.test.ts`、`tests/server/graph-answer.test.ts`。
- [ ] `/graph` 有 2D 聚焦、3D 星系、列表三种视图。桌面默认 3D；移动端、无 WebGL、`prefers-reduced-motion` 回落 2D。单测可覆盖：`tests/lib/graph-quality.test.ts` 的 `selectGraphMode`。需真实浏览器确认默认入口。
- [ ] 节点超过预算时 3D 布局走 Worker；画质分档抽稀；连续慢窗口只降档、不自动升档。单测可覆盖：`tests/lib/graph-layout-3d.test.ts`、`tests/lib/graph-quality.test.ts`。
- [ ] 2D / 3D / 列表消费同一 `GraphViewModel`，切换视图不重新发明一套实体映射。单测可覆盖：`tests/lib/graph-model.test.ts`、`tests/lib/graph-contract.test.ts`。
- [ ] 读侧仍按账号归属过滤来源对象。答案正文的单租户限制保持文档中的现状，本阶段不把它改成多租户。单测可覆盖归属过滤；需真实 LightRAG 做一次手动同步与邻域查看。

## F. Logto 登录

- [ ] `AUTH_MODE=mock` 时使用固定本地身份，可进入 `/workspace`，不依赖 Logto。单测可覆盖会话解析与 `tests/health.test.ts`（健康检查无需登录：`GET /api/health`）。
- [ ] `AUTH_MODE=logto` 且四项 `LOGTO_*` 齐全时：`/api/logto/sign-in` 跳转授权页，回调后进入 `/workspace`，`/api/logto/sign-out` 清会话并回到 `/`。需真实服务。历史成功路径见 `docs/08_RUN_LOG.md`（测试账号 `pakp_test`）。
- [ ] 缺任一 Logto 变量时接口失败并可见，不静默降级成已登录。单测或启动日志可覆盖。
- [ ] 未登录访问受保护页面 / 接口仍是 401 或既有跳转，不放行写操作。单测可覆盖：`tests/server/route-guard.test.ts`、`tests/server/authz.test.ts`。
- [ ] 管理员与 owner 引导仍按 ADR-012 / ADR-019：mock 恒为管理员；空库且 `sub` 在 `ADMIN_SUBS` 时授予 owner。单测可覆盖：`tests/server/user-service.test.ts`。

## G. 质量门

在仓库根目录执行。文档与脚本规定的命令如下。Vitest 使用 `--maxWorkers=2`：`docs/07_PLAYBOOK.md` 与 `README.md` 写明默认 worker 池在内存偏紧时会 OOM，这不是测试失败。

下列勾选只代表阶段 0（2026-12-04）这次实跑。下一阶段开始前清回未选并重跑。

```bash
npm run typecheck
npm run lint
node ./node_modules/vitest/vitest.mjs run --maxWorkers=2
npm run check:theme
npm run check:contrast
```

`npm test` 等于不带 `--maxWorkers=2` 的 `vitest run`。内存充足时可作对照；OOM 时以带 `--maxWorkers=2` 的命令为准。  
`npm run build` 只在改了构建配置或路由时必跑。纯文档阶段不把它算进本清单的必跑项。

通过标准：

- [x] `npm run typecheck` 退出码 0
- [x] `npm run lint` 退出码 0。既有基线是 0 error；`docs/07_PLAYBOOK.md` 记录 16 条既有 warning。新增 error 即失败。warning 数量增加时要在阶段记录里写明是不是既有问题
- [x] Vitest（`--maxWorkers=2`）退出码 0。历史计数只作参照，不以旧数字否定已经长大的测试树：README 2026-11-13 为 46 文件 / 675 项（672 通过 / 3 跳过）；Playbook 后记 74 文件 / 973 通过 / 4 跳过；`docs/05_CHANGELOG.md` 2026-11-15 第十七轮为 80 文件（77 通过 / 3 跳过）、1,093 条（1,088 通过 / 5 跳过）
- [x] `npm run check:theme` 退出码 0
- [x] `npm run check:contrast` 退出码 0（Playbook 记 41/41；更早的 README 记 37/37，以当前脚本输出为准）

质量门失败时：不要为了变绿去改 `src/`。把命令、退出码、失败摘要写入当次阶段记录，并判断是不是改动引入的。

## 阶段记录

### 阶段 0（2026-12-04）

- 本阶段只落地文档、ADR 与本清单，没有修改 `src/`，没有启动应用，没有连接 RAGFlow / LightRAG / Logto。
- A–F 保持未勾选：表示增强阶段尚未复跑，不是已知失败。
- G 已按本次实跑勾选。环境：Node v22.23.5，`npm ci` 按锁文件安装，未把 `node_modules` 或锁文件改动纳入提交。`npm run build` 未跑：Playbook 只在构建配置或路由变化时要求它，本阶段没有这类改动。

| 命令 | 退出码 | 结论 | 是否既有问题 |
|------|--------|------|----------------|
| `npm run typecheck` | 0 | 通过，无输出 | 否 |
| `npm run lint` | 0 | 0 error / 16 warning | 是。16 条均为既有 `@typescript-eslint/no-unused-vars`（`fail` 或脚本未使用变量），与 Playbook「0 error / 16 warning」一致，不是本次文档改动引入的 |
| `node ./node_modules/vitest/vitest.mjs run --maxWorkers=2` | 0 | 80 个文件（77 通过 / 3 跳过），1,093 条（1,088 通过 / 5 跳过），耗时 13.67s | 否。计数与 2026-11-15 第十七轮 changelog 基线一致 |
| `npm run check:theme` | 0 | 8 套主题各 98 tokens PASS；129 名（31 几何 + 98 主题），0 失败 | 否 |
| `npm run check:contrast` | 0 | 每套主题 41/41 组通过 | 否 |
