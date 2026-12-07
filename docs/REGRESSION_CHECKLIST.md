# 原有已验证功能回归清单

> 用途：每个增强阶段结束后逐条勾选。未通过的条目不得被写成「原有功能不回退」。  
> 勾选表示**本阶段复跑通过**，不是历史曾经通过。新阶段开始时把勾选清回未选，或在文末「阶段记录」另开一节，避免旧勾选冒充新结果。  
> 权威关系：保护对象是当前已验证行为。增强目标以根目录 `goal.md`、`plan.md` 与 `docs/03_DECISIONS.md` 的 ADR-048 为准。`docs/00_SCOPE.md`、`docs/archive/01_PHASE1_DESIGN.md`、`docs/10_BACKLOG.md` 是既有阶段记录，不得覆盖上述三份。  
> 行为口径来自仓库现行文档（`README.md`、`docs/00_SCOPE.md`、`docs/06_API.md`、`docs/09_USER_GUIDE.md`、ADR-029）以及 2026-12-04 校准盘点。与这些文档冲突时，以代码与现行 API 文档为准，并先升维，不在回归里偷偷改规则。

## 怎么用

1. 先跑「G. 质量门」。质量门红，先停，不把功能回归写成通过。
2. 标了「单测可覆盖」的条目：对应 Vitest 文件全绿即可勾选，并写下测试文件名。
3. 标了「需真实服务」的条目：没连上 RAGFlow / LightRAG / Logto 时记「未测」，不要勾选。
4. 观察到与下列预期不一致：停手，写升维报告，禁止为了勾选去改核心规则或数据模型。

阶段 0 只建立本清单并实跑质量门。阶段 1 至阶段 5 都用全量 Vitest 勾了「单测可覆盖」且不依赖真实服务的条目。标了「需真实服务」或「需真实浏览器」的条目保持未勾选，除非该阶段用未配置 / 主动失败把该条钉住。下面的勾选是阶段 5 这次复跑，不是阶段 4 的旧结果。未勾选的条目写明「未接真实服务，不是已知失败」。

## A. 上传 / 解析 / 检索 / 下载

内容底座是 RAGFlow 单一 dataset。业务身份是 ULID，`document_id` 只是可变指针。`meta_fields` 镜像 `content_key`、`owner_type`、`owner_id`、`library`、`archived`、`format`、`source`，不镜像 `status`。

- [x] 上传主内容后出现 `content_ref`，并入队 `sync_jobs`（outbox）。单测可覆盖：`tests/server/content-service.test.ts`、`tests/server/sync-service.test.ts`。阶段 5：全量 Vitest 通过。
- [x] 解析可触发、可轮询；解析完成后状态为已解析。单测可覆盖：`tests/server/parse-service.test.ts`。阶段 5：全量 Vitest 通过。
- [x] `GET /api/search` 按相似度排序；摘要只渲染纯文本与 `<mark>`，不注入原始 HTML。单测可覆盖：`tests/server/search-service.test.ts`、`tests/lib/search-highlight.test.ts`。阶段 5：全量 Vitest 通过。
- [ ] 原文下载成功时是文件流，内容与上传字节一致。单测可覆盖：`tests/server/content-store.test.ts`、`tests/server/content-disposition.test.ts`。需真实服务：对真实 RAGFlow 再对一次字节。
- [ ] 归档后，同一条检索不再返回该内容。需真实服务（README 已记录的成功路径）。
- [ ] RAGFlow 未配置或不可用时，上传 / 解析 / 检索返回明确错误；工作台列表、状态机、其余页面仍可打开。单测可覆盖配置缺失路径；需真实服务确认「其余功能不被拖垮」。

## B. 四阶段工作流

作品状态只允许逐级前进：`draft → finished → published → practiced`。不可跳级、不可回退。作品只在外库；内库只有资产。

- [x] 合法迁移成功，`revision` 加 1。单测可覆盖：`tests/domain/workflow.test.ts`、`tests/server/object-service.test.ts`。阶段 5：全量 Vitest 通过。
- [x] 跳级、回退、对资产写状态，返回 409 `INVALID_TRANSITION` 或 400。单测可覆盖。阶段 5：全量 Vitest 通过。
- [x] 已归档作品推进状态返回 409 `CONFLICT`（`details.archivedAt`）；取消归档后可继续。单测可覆盖。阶段 5：全量 Vitest 通过。
- [x] 软删除只写 `deletedAt`，重复删除得到 404，不是幂等成功。单测可覆盖：`tests/server/object-repository.test.ts`。阶段 5：全量 Vitest 通过。
- [x] `expectedRevision` 冲突时返回 409，不覆盖新写入。单测可覆盖。阶段 5：全量 Vitest 通过。
- [x] 跨库迁移不能把外库资产直接改到内库（409 `LIBRARY_ENTRY_DENIED`）。内库资产可以降到外库。单测可覆盖。阶段 5：全量 Vitest 通过。

## C. practiced 沉淀

`published → practiced` 不是普通状态迁移。同一请求（`POST /api/objects/{id}/practice`，或状态接口 `to=practiced` 转交的同一结算）里完成沉淀。不存在「已实践但未沉淀」。

- [x] 同一事务创建内库资产：`type=asset`、`library=internal`、`sourceType=practiced_work`、`originWorkId` 指回作品、`aiStatus=approved`。单测可覆盖：`tests/server/practice.test.ts`。阶段 5：全量 Vitest 通过。本阶段没有改实践结算。
- [x] 作品写入 `status=practiced`、`practicedAt`、`practiceMetrics`、`settledAssetId`，且作品仍在外库。单测可覆盖。阶段 5：全量 Vitest 通过。
- [x] 任一步失败整笔回滚，作品留在 `published`。不出现无等级资产，也不出现没有资产的 practiced 作品。单测可覆盖。阶段 5：全量 Vitest 通过。
- [x] 已结算作品再次实践不新建第二条资产（`settled_asset_id` 已有则返回既有结果 / 409 `CONFLICT`）。单测可覆盖。阶段 5：全量 Vitest 通过。
- [ ] practiced 后作品不自动归档，仍出现在默认列表、检索与图谱。单测可覆盖列表过滤；图谱侧需真实服务或现有图谱测试。

## D. 价值评分

外库资产进内库只有打分 / 复核两条路。六维加权总分：≥75 自动入库并立刻五维评估；60–74 进入待复核；<60 留在外库。内库资产必须有五维分（各 1–5）和 S/A/B/C。等级阈值：S≥21，A 16–20，B 11–15，C≤10。

- [x] 六维打分三条出口与上述阈值一致，服务端算总分。单测可覆盖：`tests/server/asset-score.test.ts`、`tests/domain/value.test.ts`、`tests/server/lifecycle-score.test.ts`。阶段 5：全量 Vitest 通过。没有改 75 / 60 分档。
- [x] 仅 `needs_review` 可复核；通过则入库并评估，拒绝则留外库。单测可覆盖：`tests/server/asset-review.test.ts`。阶段 5：全量 Vitest 通过。自动评分不调用复核。
- [x] 新建时显式选择内库：跳过外库打分，建好后立刻五维评估并带等级。单测可覆盖。阶段 5：全量 Vitest 通过。
- [x] 内库资产缺少等级时数据库 CHECK 拒绝写入。单测可覆盖（含绕过应用层直写）。阶段 5：全量 Vitest 通过。
- [x] 实践沉淀与内库评估在模型不可用时走确定性兜底（五维各 2 分 → C，`valueScores.source=fallback`），不跳过评估，实践结算不因此失败。单测可覆盖：`tests/server/practice.test.ts`。阶段 5：全量 Vitest 通过。
- [ ] 价值重评、使用度复核不把「只改等级不改分」写成合法路径。单测可覆盖：`tests/server/reassess.test.ts`、`tests/server/usage-service.test.ts`。需真实服务：绑定真实模型时的打分不在本清单的假网关单测里。

## E. LightRAG 图谱与可视化

- [x] 实体列表、默认两层邻域、图问答、手动同步的接口形状与 `docs/06_API.md` 第 9 节一致。LightRAG 不可用时这些接口返回 500，而不是拖垮其他路由。单测可覆盖：`tests/server/graph-service.test.ts`、`tests/server/graph-query.test.ts`、`tests/server/graph-answer.test.ts`。阶段 5：全量 Vitest 通过。知识包在图谱失败时仍返回资产，见 `tests/server/knowledge-pack-service.test.ts`。
- [ ] `/graph` 有 2D 聚焦、3D 星系、列表三种视图。桌面默认 3D；移动端、无 WebGL、`prefers-reduced-motion` 回落 2D。单测可覆盖：`tests/lib/graph-quality.test.ts` 的 `selectGraphMode`。需真实浏览器确认默认入口。
- [x] 节点超过预算时 3D 布局走 Worker；画质分档抽稀；连续慢窗口只降档、不自动升档。单测可覆盖：`tests/lib/graph-layout-3d.test.ts`、`tests/lib/graph-quality.test.ts`。阶段 5：全量 Vitest 通过。
- [x] 2D / 3D / 列表消费同一 `GraphViewModel`，切换视图不重新发明一套实体映射。单测可覆盖：`tests/lib/graph-model.test.ts`、`tests/lib/graph-contract.test.ts`。阶段 5：全量 Vitest 通过。
- [ ] 读侧仍按账号归属过滤来源对象。答案正文的单租户限制保持文档中的现状，本阶段不把它改成多租户。单测可覆盖归属过滤；需真实 LightRAG 做一次手动同步与邻域查看。

## F. Logto 登录

- [x] `AUTH_MODE=mock` 时使用固定本地身份，可进入 `/workspace`，不依赖 Logto。单测可覆盖会话解析与 `tests/health.test.ts`（健康检查无需登录：`GET /api/health`）。阶段 5：全量 Vitest 通过。本阶段没有改登录，也没有用 Logto。
- [ ] `AUTH_MODE=logto` 且四项 `LOGTO_*` 齐全时：`/api/logto/sign-in` 跳转授权页，回调后进入 `/workspace`，`/api/logto/sign-out` 清会话并回到 `/`。需真实服务。历史成功路径见 `docs/08_RUN_LOG.md`（测试账号 `pakp_test`）。
- [x] 缺任一 Logto 变量时接口失败并可见，不静默降级成已登录。单测可覆盖：`tests/server/bridge-degradation.test.ts`。阶段 5：同一单测通过。四个变量逐个抛出带变量名的错误，文案以 `AUTH_MODE=logto 缺少环境变量` 开头，配置对象上没有 `isAuthenticated`。这次没有再起 `next start`。阶段 4 的 HTTP 记录仍在文末：四项都空时 `GET /api/logto/sign-in` 返回 500。
- [x] 未登录访问受保护页面 / 接口仍是 401 或既有跳转，不放行写操作。单测可覆盖：`tests/server/route-guard.test.ts`、`tests/server/authz.test.ts`、`tests/server/agent-tools.test.ts`。阶段 5：全量 Vitest 通过。`GET` / `POST /api/agent-tools` 都有 `requirePermission`。只读账号调知识包得到 403。
- [x] 管理员与 owner 引导仍按 ADR-012 / ADR-019：mock 恒为管理员；空库且 `sub` 在 `ADMIN_SUBS` 时授予 owner。单测可覆盖：`tests/server/user-service.test.ts`。阶段 5：全量 Vitest 通过。

## G. 质量门

在仓库根目录执行。文档与脚本规定的命令如下。Vitest 使用 `--maxWorkers=2`：`docs/07_PLAYBOOK.md` 与 `README.md` 写明默认 worker 池在内存偏紧时会 OOM，这不是测试失败。

下列勾选代表阶段 5（2026-12-04）这次实跑。阶段 0 至阶段 4 的结果留在文末，不再用上面的勾选表示。阶段 5 另跑了 `npm run build`，结果写在文末，不改「纯文档阶段可不跑 build」这条总规则。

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

## H. 自媒体运营（ADR-068 / ADR-069 / ADR-074，2026-12-06 / 2026-12-07）

代码级已验证：

- [x] `npm run typecheck` 退出码 0。
- [x] Vitest 全量通过（含 `media-episode`、`media-lead`、`media-publish`、`media-comments`）。
- [x] `npm run build` 成功（Next 16.4.3 安全告警会让首次 build 停下，重试同一命令通过；升级在工作树 `D:/projects/pakp-security-upgrade`）。
- [x] 迁移 `0025_media_operations` 已应用到 `data/app.db`，迁移前备份存在。
- [x] `npm run media:check` 返回 `ok: true`；桥接启动后 `/health` 返回 200。
- [x] 迁移 `0026_media_copy_images` 已应用：`media_copies.images`、`collection_id`、`media_collections`。
- [x] 真实发出一条小红书图文（2026-12-06 18:18，7 图，合集「简历与求职」），链接 `https://www.xiaohongshu.com/explore/6b153693000000001b028a05`。
- [x] 桥接与运营循环可由 `scripts/autostart.ps1` 拉起；`data/ops/status.json` 含 `bridge`、`tick_count`、`loop_started_at`，工作台与 `/admin/media` 的心跳行可见（2026-12-06 22:50）。
- [x] 迁移 `0027_media_comment_inbox` 已在内存库 / 迁移测试应用：`media_settings.comments_enabled`、`media_comment_syncs`。真实 `data/app.db` 会在下次启动时自动迁移并备份（本次未启动应用）。
- [x] 粘贴导入、去身份、去重、转待审核需求、桥接缺失记 `skipped`、失败退避均有 `tests/modules/media-comments.test.ts` 覆盖；`npm run media:check` 返回 `commentsReadOnly: true`。

仍需本人一次性操作：

- [x] `npm run media:login`，在 `media-publish` Space 登录小红书创作页与公众号后台（两个账号均已登录）。
- [ ] 公众号如需官方 API，填 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 并配 IP 白名单。
- [ ] 公众号真实发一条草稿，确认发布接口与 IP 白名单。未完成前不要把公众号自动发布当已验证。
- [x] 只读读取自己作品评论：2026-12-07 服务层实测通过——从自己主页点开 1 条已发布笔记，读到 1 条评论，写入 1 条匿名线索，无身份泄漏；直接打开笔记链接缺 `xsec_token` 会 404，桥接必须走自己主页进入。页面「立即读一次」仍需 Logto 登录态。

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

### 阶段 1（2026-12-04）

- 新增 `lifecycle_jobs` 与只读知识包。没有改六维权重、75 / 60 分档、五维等级或实践结算。
- 上面已勾选的 A–F 条目，依据是本次全量 Vitest，不是阶段 0 的旧勾选。未勾选的是需要真实 RAGFlow、LightRAG、Logto 或真实浏览器默认入口的条目，本环境没有这些服务。
- 新增单测：`tests/server/lifecycle-score.test.ts`、`tests/server/knowledge-pack-service.test.ts`、`tests/lib/knowledge-pack.test.ts`。
- `tests/server/import-migration.test.ts` 里「迁移已应用到 journal 头」的期望从 18 改为 19，因为多了 `0018_lifecycle_jobs`。
- 已跑 `npm run build`（新增了路由）。第一次在编译并列出路由之后被 Next.js 的 `SecurityFatalError` 拦住（它要求升级，并说明重试同一命令会继续原来的构建）；重试退出码 0。没有为了这次提示去升级 Next.js。
- 浏览器（`AUTH_MODE=mock`，无 Logto）：星系页不展开筛选也能看到两个按钮；点「评分未打分」得到「没有待评分的外库资产。」；点「导出知识包」得到「已下载知识包。源资产没有被修改。」并下载 `知识包-20261204.md`。列表页与 `/admin/system` 也有这两个按钮。1440 与 390 宽都没有横向溢出。

| 命令 | 退出码 | 结论 | 是否既有问题 |
|------|--------|------|----------------|
| `npm run typecheck` | 0 | 通过 | 否 |
| `npm run lint` | 0 | 0 error / 16 warning | 是。16 条仍是既有 `@typescript-eslint/no-unused-vars`，与阶段 0 相同，没有新增 |
| `node ./node_modules/vitest/vitest.mjs run --maxWorkers=2` | 0 | 83 个文件（80 通过 / 3 跳过），1,106 条（1,101 通过 / 5 跳过），耗时 20.88s | 否。比阶段 0 多 3 个测试文件、13 条用例 |
| `npm run check:theme` | 0 | 8 套主题各 98 tokens PASS；129 名（31 几何 + 98 主题），0 失败 | 否 |
| `npm run check:contrast` | 0 | 每套主题 41/41 组通过 | 否 |

未在云端复跑、因此保持未勾选：

- A：原文与真实 RAGFlow 的字节对照；归档后真实检索不再命中；RAGFlow 不可用时「其余页面不被拖垮」的真服务确认。
- C：practiced 作品仍出现在真实图谱（列表过滤的单测已通过）。
- D：绑定真实模型时的打分。
- E：`/graph` 的真实浏览器默认入口；真实 LightRAG 手动同步与邻域。
- F：Logto 登录跳转；缺 Logto 变量时的启动日志。本阶段没有配 Logto。

### 阶段 2（2026-12-04）

- 新增只读 `GET` / `POST /api/agent-tools`。没有改六维权重、75 / 60 分档、五维等级或实践结算，也没有改 `lifecycle_jobs` 和知识包的写出规则。
- 上面已勾选的 A–F 条目，依据是本次全量 Vitest。未勾选的仍是需要真实 RAGFlow、LightRAG、Logto 或真实浏览器的条目。本环境没有这些服务。
- 新增单测：`tests/server/agent-tools.test.ts`（8 条）。覆盖与原服务结果一致、跨用户 404、本人作品 `NOT_AN_ASSET`、未知工具、只读账号不能导出、调用前后库行不变。
- 已跑 `npm run build`（新增了路由）。第一次在编译并列出路由（含 `/api/agent-tools`）之后被 Next.js 的 `SecurityFatalError` 拦住；重试退出码 0。没有升级 Next.js。重试时有 5 条 Turbopack 动态文件访问警告，位置在既有的 `db/client.ts`、`admin-service.ts`、`llm-settings-service.ts`，不是本阶段改的文件。
- HTTP（`AUTH_MODE=mock`，临时库，`next start`）：`GET /api/agent-tools` 200，目录 8 个工具且 `readonly: true`；`tool=practice` 返回 400 `UNKNOWN_TOOL`；不存在的 id 返回 404 `NOT_FOUND`；`search` 的 `mode=lexical` 返回 200、`total=0`。没有打开页面，因为本阶段没有改界面。

| 命令 | 退出码 | 结论 | 是否既有问题 |
|------|--------|------|----------------|
| `npm run typecheck` | 0 | 通过 | 否 |
| `npm run lint` | 0 | 0 error / 16 warning | 是。16 条仍是既有 `@typescript-eslint/no-unused-vars`，与阶段 0、阶段 1 相同，没有新增 |
| `node ./node_modules/vitest/vitest.mjs run --maxWorkers=2` | 0 | 84 个文件（81 通过 / 3 跳过），1,114 条（1,109 通过 / 5 跳过），耗时 18.87s | 否。比阶段 1 多 1 个测试文件、8 条用例 |
| `npm run check:theme` | 0 | 8 套主题各 98 tokens PASS；129 名（31 几何 + 98 主题），0 失败 | 否 |
| `npm run check:contrast` | 0 | 每套主题 41/41 组通过 | 否 |
| `npm run build` | 0 | 重试后通过，路由表含 `/api/agent-tools` | 第一次退出码 1 是 Next.js 的升级提示，重试后继续原构建。5 条 Turbopack 警告是既有文件 |

未在云端复跑、因此保持未勾选：

- A：原文与真实 RAGFlow 的字节对照；归档后真实检索不再命中；RAGFlow 不可用时「其余页面不被拖垮」的真服务确认。`search` 的语义层没有连真实 RAGFlow。
- C：practiced 作品仍出现在真实图谱（列表过滤的单测已通过）。
- D：绑定真实模型时的打分。本阶段没有调用打分。
- E：`/graph` 的真实浏览器默认入口；真实 LightRAG 手动同步与邻域。`query_graph` 只用了假网关。
- F：Logto 登录跳转；缺 Logto 变量时的启动日志。本阶段没有配 Logto。HTTP 烟测用的是 `AUTH_MODE=mock`。

### 阶段 3（2026-12-04）

- 抽出 `src/core/`，并把 content / asset / graph / admin 的服务实现移进 `src/modules/<id>/logic`。没有改六维权重、75 / 60 分档、五维等级、实践结算、`lifecycle_jobs` 或知识包写出规则，也没有改 agent-tools 的目录和错误码。
- 上面已勾选的 A–F 条目，依据是本次全量 Vitest。未勾选的仍是需要真实 RAGFlow、LightRAG、Logto 或真实浏览器的条目。本环境没有这些服务。
- 新增单测：`tests/architecture/module-boundaries.test.ts`（5 条）、`tests/core/platform.test.ts`（4 条）。前者禁止 core 与其它模块 import 对方 logic；后者核对导航、路由文件、技能入口、工具名与 ADR-050 目录一致，并确认旧路径导出的函数与模块内是同一个函数。
- 已跑 `npm run build`。第一次在列出全部既有路由（含 `/api/agent-tools`）之后被 Next.js 的 `SecurityFatalError` 拦住；重试退出码 0。没有升级 Next.js。重试仍有 5 条 Turbopack 动态文件访问警告：`db/client.ts`、`llm-settings-service.ts` 的位置没变；`admin-service.ts` 的两处 `path.resolve` / `statSync` 跟着文件挪到了 `src/modules/admin/logic/admin-service.ts`，调用本身没改。
- HTTP（`AUTH_MODE=mock`，临时库，`next start`，未配 RAGFlow / LightRAG / Logto）：`GET /api/health` 200 且 `authMode=mock`；`GET /api/agent-tools` 200，目录 8 个工具且 `readonly: true`；`tool=practice` 返回 400 `UNKNOWN_TOOL`；不存在的资产 id 返回 404 `NOT_FOUND`；`search?mode=lexical` 返回 200、`total=0`；`GET /api/export/knowledge-pack` 200、0 项；`POST /api/lifecycle/score` 200、处理 0 条。`/`、`/workspace`、`/search`、`/graph`、`/admin`、`/import` 均为 200。`/graph` 在未配置 LightRAG 时服务日志里有 `VALIDATION_FAILED`（baseUrl 为空），页面仍返回 200。没有做真实浏览器点击。

| 命令 | 退出码 | 结论 | 是否既有问题 |
|------|--------|------|----------------|
| `npm run typecheck` | 0 | 通过 | 否 |
| `npm run lint` | 0 | 0 error / 16 warning | 是。16 条仍是既有 `@typescript-eslint/no-unused-vars`，与阶段 0、阶段 1、阶段 2 相同，没有新增 |
| `node ./node_modules/vitest/vitest.mjs run --maxWorkers=2` | 0 | 86 个文件（83 通过 / 3 跳过），1,123 条（1,118 通过 / 5 跳过），耗时 19.53s | 否。比阶段 2 多 2 个测试文件、9 条用例 |
| `npm run check:theme` | 0 | 8 套主题各 98 tokens PASS；129 名（31 几何 + 98 主题），0 失败 | 否 |
| `npm run check:contrast` | 0 | 每套主题 41/41 组通过 | 否 |
| `npm run build` | 0 | 重试后通过，路由表与阶段 2 相同，含 `/api/agent-tools` | 第一次退出码 1 是 Next.js 的升级提示，重试后继续原构建。5 条 Turbopack 警告是既有文件访问，其中管理服务的两条因搬家改了路径 |

未在云端复跑、因此保持未勾选：

- A：原文与真实 RAGFlow 的字节对照；归档后真实检索不再命中；RAGFlow 不可用时「其余页面不被拖垮」的真服务确认。`search` 的语义层没有连真实 RAGFlow。
- C：practiced 作品仍出现在真实图谱（列表过滤的单测已通过）。
- D：绑定真实模型时的打分。本阶段没有调用打分。
- E：`/graph` 的真实浏览器默认入口（2D / 3D / 列表切换）；真实 LightRAG 手动同步与邻域。页面在未配置 LightRAG 时返回 200，但没有用浏览器确认默认 3D。
- F：Logto 登录跳转；缺 Logto 变量时的启动日志。本阶段没有配 Logto。HTTP 烟测用的是 `AUTH_MODE=mock`。

### 阶段 4（2026-12-04）

- 评分失败三次后仍停在 `failed`，不自动重排。工作台和系统状态在原按钮旁显示「评分已停止」；系统总览的最近失败增加「评分」。空队列不额外加字。没有改六维权重、75 / 60、实践结算、知识包写出规则，也没有改阶段 2 已有八个工具的入参和错误码。
- 上面已勾选的 A–F 条目，依据是本次全量 Vitest，另加本阶段的降级单测与 mock 烟测。未勾选的仍是需要真实 RAGFlow、LightRAG、Logto 登录跳转或真实浏览器默认入口的条目。
- 新增单测：`tests/server/bridge-degradation.test.ts`（9 条）。`tests/server/lifecycle-score.test.ts`、`tests/server/agent-tools.test.ts`、`tests/server/admin-service.test.ts` 各加 1 条。
- F「缺任一 Logto 变量」本次勾选：单测对四个变量逐个抛出带变量名的错误；`GET /api/logto/sign-in` 在四项都空时返回 500，日志为 `AUTH_MODE=logto 缺少环境变量：LOGTO_ENDPOINT、LOGTO_APP_ID、LOGTO_APP_SECRET、LOGTO_COOKIE_SECRET`。响应体不是 JSON 信封。没有退回 mock 会话。
- 已跑 `npm run build`。第一次在列出全部既有路由（含 `/api/agent-tools`，没有新路径）之后被 Next.js 的 `SecurityFatalError` 拦住；重试退出码 0。没有升级 Next.js。重试仍有 5 条既有 Turbopack 动态文件访问警告：`db/client.ts`、`llm-settings-service.ts`、`admin-service.ts` 的 `path.resolve` / `statSync`，位置与阶段 3 相同。
- HTTP（`AUTH_MODE=mock`，临时库，`next start`，未配 RAGFlow / LightRAG / Logto）：`GET /api/health` 200 且 `authMode=mock`；`/`、`/workspace`、`/search`、`/graph`、`/admin`、`/admin/system`、`/import` 均为 200。`GET /api/graph/labels` 400 `VALIDATION_FAILED`（baseUrl 为空），`/graph` 仍 200，页内有「图谱服务暂时没有响应，请确认本机 LightRAG 已启动。」`GET /api/search?mode=lexical` 200、`semantic.status=skipped`。带检索词的 `/search` 200，服务日志里语义层降级为缺少 RAGFlow 配置，页面没有 500。`GET /api/agent-tools` 200，目录 9 个工具且 `readonly: true`。插入一条失败评分后，`get_lifecycle_status` 返回 `stopped: true`，请求里的 `ownerSub` 被忽略；`tool=practice` 仍是 400 `UNKNOWN_TOOL`。工作台、系统状态出现「评分已停止」和「模型连接失败」；系统总览出现「评分」。没有做真实浏览器点击。

| 命令 | 退出码 | 结论 | 是否既有问题 |
|------|--------|------|----------------|
| `npm run typecheck` | 0 | 通过 | 否 |
| `npm run lint` | 0 | 0 error / 16 warning | 是。16 条仍是既有 `@typescript-eslint/no-unused-vars`，与阶段 0 至阶段 3 相同，没有新增 |
| `node ./node_modules/vitest/vitest.mjs run --maxWorkers=2` | 0 | 87 个文件（84 通过 / 3 跳过），1,135 条（1,130 通过 / 5 跳过），耗时 15.19s | 否。比阶段 3 多 1 个测试文件、12 条用例 |
| `npm run check:theme` | 0 | 8 套主题各 98 tokens PASS；129 名（31 几何 + 98 主题），0 失败 | 否 |
| `npm run check:contrast` | 0 | 每套主题 41/41 组通过 | 否 |
| `npm run build` | 0 | 重试后通过。路由表与阶段 3 相同，含 `/api/agent-tools`，没有新的 Agent 路径 | 第一次退出码 1 是 Next.js 的升级提示，重试后继续原构建。5 条 Turbopack 警告是既有文件访问 |

未在云端复跑、因此保持未勾选：

- A：原文与真实 RAGFlow 的字节对照；归档后真实检索不再命中。RAGFlow 未配置时页面仍是 200 已在上面的 HTTP 里看到，但「检索返回明确错误」与现行混合检索降级（`semantic.status=unavailable`，整次仍 200）不一致，所以 A 的那一条没有改成勾选。上传缺配置是 `INTERNAL`，同步缺配置抛错且任务留在 `pending`，见 `tests/server/bridge-degradation.test.ts`。
- C：practiced 作品仍出现在真实图谱（列表过滤的单测已通过）。
- D：绑定真实模型时的打分。本阶段没有改打分。
- E：`/graph` 的真实浏览器默认入口（2D / 3D / 列表切换）；真实 LightRAG 手动同步与邻域。未配置时页面 200、接口 400，但没有用浏览器确认默认 3D。
- F：Logto 登录跳转。缺变量这一条已勾。HTTP 烟测的页面用的是 `AUTH_MODE=mock`。

已知限制：Agent 能看见评分停住，不能把失败任务放回队列。恢复仍是人点「评分未打分」。没有自动重排，避免改 ADR-049。

### 阶段 5（2026-12-04）

- 清理与文档收敛。没有改六维权重、75 / 60、实践结算、知识包写出规则，也没有改 agent-tools 目录、入参和错误码。没有删阶段 3 的兼容重新导出。没有升级 Next.js。没有阶段 6。
- 上面已勾选的 A–F 与 G，依据是本次全量 Vitest 与质量门。未勾选的仍是需要真实 RAGFlow、LightRAG、Logto 登录跳转或真实浏览器点选图谱的条目。未接真实服务，不是已知失败。
- 删掉 `agents/backups/` 里 2026-10-27 的五份快照。更正仍把 RAGFlow 客户端或服务目录说成「占位 / 只有三个动作」的注释。测试计数与阶段 4 相同，没有新增用例。
- 已跑 `npm run build`。第一次在列出全部既有路由（含 `/api/agent-tools`，没有新路径）之后被 Next.js 的 `SecurityFatalError` 拦住，退出码 1；重试同一命令退出码 0。没有升级。重试仍有 5 条既有 Turbopack 动态文件访问警告：`db/client.ts`、`llm-settings-service.ts`、`admin-service.ts` 的 `path.resolve` / `statSync`，位置与阶段 4 相同。
- 没有再起 `next start`，也没有用浏览器点选。阶段 4 的 mock HTTP 记录留在上一节。本阶段没有改页面或接口。

| 命令 | 退出码 | 结论 | 是否既有问题 |
|------|--------|------|----------------|
| `npm run typecheck` | 0 | 通过 | 否 |
| `npm run lint` | 0 | 0 error / 16 warning | 是。16 条仍是既有 `@typescript-eslint/no-unused-vars`，与阶段 0 至阶段 4 相同，没有新增 |
| `node ./node_modules/vitest/vitest.mjs run --maxWorkers=2` | 0 | 87 个文件（84 通过 / 3 跳过），1,135 条（1,130 通过 / 5 跳过），耗时 19.57s | 否。与阶段 4 的文件数、通过数、跳过数相同 |
| `npm run check:theme` | 0 | 8 套主题各 98 tokens PASS；129 名（31 几何 + 98 主题）· 8 块集合一致 · 0 失败 · 字面量 22 | 否。没有改主题文件 |
| `npm run check:contrast` | 0 | 每套主题 41/41 组通过 | 否 |
| `npm run build` | 0 | 重试后通过。路由表与阶段 4 相同，含 `/api/agent-tools`，没有新路径 | 第一次退出码 1 是 Next.js 的升级提示，重试后继续原构建。5 条 Turbopack 警告是既有文件访问 |

未在云端复跑、因此保持未勾选（未接真实服务，不是已知失败）：

- A：原文与真实 RAGFlow 的字节对照；归档后真实检索不再命中；RAGFlow 不可用时「检索返回明确错误，且其余页面不被拖垮」的真服务确认。混合检索在未配置时整次仍可 200，这一条因此继续不勾。缺配置的上传 / 同步错误码仍由 `tests/server/bridge-degradation.test.ts` 覆盖，该文件在本次全量 Vitest 里通过。
- C：practiced 作品仍出现在真实图谱。列表过滤的单测已通过。
- D：绑定真实模型时的打分。本阶段没有改打分。
- E：`/graph` 的真实浏览器默认入口（2D / 3D / 列表，桌面默认 3D）。真实 LightRAG 的手动同步与邻域。
- F：`AUTH_MODE=logto` 且四项齐全时的登录跳转、回调与退出。缺变量这一条已由单测勾上。这次没有配 Logto，也没有再请求 `/api/logto/sign-in`。

刻意留下的残留见 ADR-053：兼容重新导出、模块 `index.ts`、`src/core/index.ts`、CrewAI 工具、验收脚本、既有 16 条 lint warning。删它们会改调用面或模块形状，或者会改掉仍在使用的工具。
