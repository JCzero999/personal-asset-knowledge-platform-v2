# HTTP API 参考

> **适用对象**：调用本服务接口的前端 / 脚本开发者，以及需要核对接口契约的后端开发者。
> **文档范围**：只记录 `src/app/api/` 下**当前已实现**的路由。未实现的能力统一列在第 13 节，避免把规划当成契约。
> **核对依据**（2026-11-14）：`src/app/api/**/route.ts`、`src/server/http/respond.ts`、`src/server/http/guard.ts`、`src/server/authz.ts`、`src/server/services/{object,content,sync,parse,search,graph,vocabulary,user,audit,import}-service.ts`、`src/server/services/{import-ai,import-markdown}.ts`、`src/server/sync-worker-runtime.ts`、`src/server/import-worker-runtime.ts`、`src/server/adapters/ragflow/client.ts`、`src/server/adapters/lightrag/client.ts`、`src/server/session.ts`、`src/domain/{errors,objects,workflow,content-ref,import}.ts`、`src/lib/import-formats.ts`、`src/server/repositories/{sqlite-object-repository,sqlite-content-store}.ts`。代码与本文不一致时以代码为准，并回头修本文。

---

## 1. 通用约定

### 1.1 Base URL 与运行方式

| 项 | 值 |
|----|----|
| 开发环境默认地址 | `http://localhost:3000` |
| 可配置项 | `APP_URL`（Logto 回调与跳转使用；未设置时按 `http://localhost:3000`） |
| 路由运行时 | 全部为 `runtime = "nodejs"`、`dynamic = "force-dynamic"`，响应不做静态缓存 |
| 启动 | `npm run dev`（Next.js 16） |

除三条 Logto 登录路由（浏览器跳转，见第 10 节）与两条词表旧路径（308 跳转，见 6.9）外，所有接口返回 JSON；另有两点形状差异：内容上传收 `multipart/form-data` 请求体（见 4.10），内容下载成功时返回二进制文件流而非 JSON（见 4.12）。

### 1.2 数据格式

- 请求体与响应体均为 JSON，UTF-8（内容上传除外）。
- 带 JSON 请求体的接口应发送 `Content-Type: application/json`。
- 时间字段为 UTC ISO-8601 字符串，例如 `2026-11-11T06:00:00.000Z`。
- 对象 `id` 为 ULID 字符串，由服务端生成，调用方不传。

### 1.3 鉴权与会话

身份统一从 `src/server/session.ts` 的 `getSession()` 获取，接口不各自判断环境变量。行为由 `AUTH_MODE` 决定：

| `AUTH_MODE` | 生效条件 | 会话 |
|-------------|----------|------|
| `mock` | 显式设置，或**开发环境未设置**时的默认值 | 固定本地身份：`sub = "mock-local-user"`、`name = "林默"`、`email = null` |
| `logto` | 显式设置 | 读取 Logto 会话 Cookie；会话失效按未登录处理 |
| 其他任意值，或生产环境未设置 | — | 无身份：所有业务接口返回 `401 UNAUTHORIZED`，`/workspace` 跳回首页 |

要点：

- **开发时无需登录即可调接口**：`AUTH_MODE=mock`（开发默认）下，所有 `/api/objects*` 请求都按 `mock-local-user` 执行。
- **归属隔离**：所有对象读写都按当前会话的 `sub` 过滤。访问不属于自己的对象时返回 `404 NOT_FOUND`（与「不存在」不区分，避免用 id 探测他人数据）。该规则对详情、编辑、删除、状态迁移、跨库迁移、归档、迁移审计、内容上传、内容列表、内容下载与内容检索**全部生效**。
- **权限判定（ADR-019）**：授权来自本地 `users` / `roles` / `permissions` / `role_permissions` / `user_roles` 五张表，**15 项权限 × 4 个系统角色**（`owner` / `admin` / `editor` / `viewer`）。每个接口在 route 层调用 `requirePermission()`（`src/server/authz.ts`，唯一强制层）；缺权限返回 `403 FORBIDDEN`，`details.permission` 指出缺哪一项。矩阵见 7.4，账号与审计接口见 7.5–7.8。
- **`ADMIN_SUBS` 只剩引导作用**：仅当库中没有任何 `active` 的 `owner` 时，白名单命中的 `sub` 首次登录会被写入 `users` 并授予 `owner`；一旦存在 active owner，它不再参与任何授权判断。`AUTH_MODE=mock` 的固定身份恒为 `owner`（`src/server/roles.ts`、`src/server/services/user-service.ts`）。
- **未登录**：业务接口返回 `401`，响应体 `message` 为「请先登录」。页面侧由 `requireSession()` 重定向到 `/`。
- **配置缺失不降级**：`AUTH_MODE=logto` 但 `LOGTO_*` 环境变量不全时，会话解析直接抛错，请求以 500 失败——不会静默当成「未登录」，避免把配置问题藏起来。

### 1.4 响应信封与错误码

**成功响应**：直接返回数据本体（单个对象、对象数组或内容引用），不额外包 `data` 字段。

**失败响应**：固定为下面的信封，`details` 可选：

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "title 不能为空",
    "details": { "field": "title" }
  }
}
```

错误码与 HTTP 状态映射（`src/server/http/respond.ts`）：

| 错误码 | HTTP | 触发场景 |
|--------|------|----------|
| `VALIDATION_FAILED` | 400 | 请求体不是合法 JSON / 不是对象；查询参数取值非法或越界；字段类型、取值、长度不合规；编辑时改动不可变字段；RAGFlow 返回 400 / 422 |
| `QUERY_SYNTAX` | 400 | 检索语句语法错误；`details.position` 为原文中的 0 基出错位置（见 5.1） |
| `TAG_NOT_FOUND` | 400 | 写对象时 `tags` 里出现词表没有的标签（不再静默创建，ADR-023）；`details.tag` 是原值，`details.normalized` 是归一化键 |
| `UNAUTHORIZED` | 401 | 无会话（`AUTH_MODE` 为 `logto` 且未登录，或 `disabled`） |
| `FORBIDDEN` | 403 | 已登录但缺少该接口要求的权限（`requirePermission` 拒绝，ADR-019）；`details.permission` 是缺失的权限键；「任一满足」的接口（词表内联创建）用 `details.permissions` 给出可选集合 |
| `NOT_FOUND` | 404 | 对象不存在、已删除、或不属于当前用户；用户 id 不存在；RAGFlow 返回 404 |
| `CONFLICT` | 409 | 乐观锁版本不一致（`expectedRevision` 与库中 `revision` 不符）；唯一约束冲突；RAGFlow 返回 409 |
| `INVALID_TRANSITION` | 409 | 作品状态迁移不在允许的迁移表中（跳级、回退、原地迁移） |
| `WORK_MUST_BE_EXTERNAL` | 409 | 作品只能存在于外库：把作品建在内库、迁进内库，或在内库标记「已实践」（ADR-029） |
| `LIBRARY_ENTRY_DENIED` | 409 | 外库资产想通过迁移接口进内库。合法入口只有 AI 高分、人工复核、实践结算三条（见 4.7） |
| `EXTRACT_DUPLICATE` | 409 | 同一草稿已经提炼过资产，`details.assetId` 指向已有那条（见 4.13） |
| `UNKNOWN_TOOL` | 400 | 只由 `POST /api/agent-tools` 抛出：`tool` 不在目录里。`details.tool` 是传入值，`details.allowed` 是合法名字。旧接口不返回这个码（见第 15 节） |
| `NOT_AN_ASSET` | 422 | 只由 agent-tools 的 `get_asset` / `list_asset_content` 抛出：id 属于当前用户，但对象是作品。`details.id` 与 `details.type`。不存在、已删除或他人的对象仍是 404 `NOT_FOUND` |
| `CATEGORY_EXISTS` | 409 | 同名词表分类已存在（ADR-023，见 6.2） |
| `CATEGORY_ARCHIVED` | 409 | 命中的分类已停用，或迁移目标已停用（ADR-023，见 6.2、6.4） |
| `CONSTRAINT_VIOLATION` | 422 | 数据库 CHECK 约束拒绝写入（服务层漏校验时的最后防线）；`details.reason = "LAST_OWNER"` 表示要移除或停用最后一个所有者（见 7.6） |
| `NO_CONTENT` | 422 | 提炼时作品没有可读正文：没有内容引用，或正文还没解析出分块（见 4.13） |
| `AUDIT_FAILED` | 500 | 审计写入失败，业务事务回滚（审计与业务写同一事务，见 7.8） |
| `INTERNAL` | 500 | 未预期异常；RAGFlow 配置缺失、响应非 JSON、返回 5xx 或结构不符；日志记录原始错误，响应不暴露内部信息 |

异常统一由 `fromError()` 收敛，未识别的异常一律转为 `INTERNAL`。两个不走信封的例外：`GET /api/health`（保持原有形状）与内容下载（成功是文件流，未登录是纯文本 401，见 4.12）。

### 1.5 请求体校验通则

- JSON 请求体必须是**对象**；`null`、数组、字符串等返回 400「请求体必须是 JSON 对象」。
- 请求体不是合法 JSON 文本 → 400「请求体不是合法 JSON」。
- **空请求体**：可选请求体的接口（「点一下按钮」类，如 12.8 / 12.10）按 `{}` 处理；必填请求体的接口按「不是合法 JSON」返回 400。
- 字符串字段会先 `trim()`；必填字段 trim 后为空 → 400。
- `tags` 必须是字符串数组；元素逐个 trim，空串被丢弃，去重后最多 10 项，单项最长 20 字。
- 枚举字段只接受下文列出的取值，其他值 → 400「取值非法」，不做静默回退。
- 请求体中出现未知字段时**不报错**，会被忽略。

### 1.6 查询参数校验通则

- 只对**已实现**的参数做校验；未知参数被忽略。
- 空字符串等同未传（`?q=` 不参与筛选）。
- 非法取值一律 `400`，不静默回退为默认值——分页与排序参数尤其如此，避免调用方以为筛选生效其实没有。

---

## 2. 对象数据结构

`GET` / `POST` / `PATCH` 及动作接口返回的都是同一个对象结构；`GET /api/objects` 的数组元素也与之**完全一致**（没有列表专用的裁剪字段）。资产与作品共用基础字段，其余字段按 `type` 分成两组、互斥出现（ADR-029）：作品侧 `status` / `sourceNote` / `publishedAt` / `practicedAt` / `practiceMetrics` / `settledAssetId`，资产侧 `sourceType` / `aiStatus` / `aiScore` / `aiScoreDetail` / `valueLevel` / `valueScores` / `valueAssessedAt` / `useCount` / `lastUsedAt` / `originWorkId`（ADR-030 起再加 `valueLevelLocked` / `lastLevelAdjustAt` / `contentHash` / `contentSnapshot` / `contentSnapshotAt`）。不属于自己那组的一律为 `null`（`useCount` 为 `0`，`valueLevelLocked` 为 `false`），由数据库 CHECK 钉死。

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | ULID，服务端生成 |
| `type` | `"asset" \| "work"` | 资产 / 作品，创建后不可改 |
| `title` | string | 标题，最长 200 字符 |
| `description` | string \| null | 描述，最长 5000 字符 |
| `library` | `"internal" \| "external"` | 内库 = 已验证；外库 = 输入与待验证。创建后只能通过迁移接口改 |
| `source` | `"handwritten" \| "ai_extracted"` | 谁写的（与验证程度正交） |
| `origin` | `"self" \| "imported"` | 自己的还是导入的 |
| `tags` | string[] | 标签名称数组，最多 10 项、单项 ≤ 20 字；写入时按词表归一化去重。**词表里没有的标签会被拒绝**（400 `TAG_NOT_FOUND`），要先通过 `POST /api/vocabulary/tags` 建出来（真相源是 `object_tags`，见第 6 节） |
| `priority` | `"low" \| "medium" \| "high"` | 优先级 |
| `archivedAt` | string \| null | 归档时间；归档只改元数据 |
| `libraryChangedAt` | string \| null | 最近一次跨库迁移时间；对应 `library_events` 审计流水 |
| `ownerSub` | string | 所属用户，取当前会话 `sub` |
| `revision` | number | 乐观锁版本号，每次写入 +1 |
| `createdAt` / `updatedAt` | string | UTC ISO-8601 |
| `deletedAt` | string \| null | 软删除时间；已删除对象不会出现在任何接口结果中 |
| `category` | 作品：分类 code（非空）；资产：code 或 `null` | 分类（ADR-023 把原「作品形态」并入分类）。取值以 `GET /api/vocabulary` 的启用项为准，没有固定名单；不存在或已停用 → `404` |
| `status` | 作品：`"draft" \| "finished" \| "published" \| "practiced"`；资产：`null` | 作品状态 |
| `sourceNote` | 作品：string \| null；资产：`null` | 来源说明 |
| `publishedAt` | 作品：string \| null；资产：`null` | 进入「已发布」的时间 |
| `practicedAt` | 作品：string \| null；资产：`null` | 标记「已实践」的时间，与 `settledAssetId` 同时写入 |
| `practiceMetrics` | 作品：object \| null；资产：`null` | 实践数据快照（平台 / 浏览量 / 跳出率 / 反馈摘要等），原样存 JSON，接口不解释字段 |
| `settledAssetId` | 作品：string \| null；资产：`null` | 实践结算出的内库资产 id；非空即视为已结算，一个作品最多一条 |
| `sourceType` | 资产：`"ai_extract" \| "external_direct" \| "practiced_work"`；作品：`null` | 资产的来路（AI 提炼 / 外部直入 / 作品实践沉淀） |
| `aiStatus` | 资产：`"unscored" \| "auto_pass" \| "needs_review" \| "low_value" \| "approved" \| "rejected"`；作品：`null` | 六维打分的处置结果；`approved` 只出现在内库资产（高分自动 / 人工通过 / 实践沉淀） |
| `aiScore` | 资产：number \| null；作品：`null` | 六维加权总分 0–100（服务端按权重计算） |
| `aiScoreDetail` | 资产：object \| null；作品：`null` | 各维度得分与理由，复核痕迹并进 `review` 子对象 |
| `valueLevel` | 资产：`"S" \| "A" \| "B" \| "C"` \| null；作品：`null` | 5 维价值等级；**内库资产必有值**（数据库 CHECK 兜底） |
| `valueScores` | 资产：object \| null；作品：`null` | 5 维明细 + `level` + `source`（`model` / `fallback` / `migration`）+ `assessedAt` |
| `valueAssessedAt` | 资产：string \| null；作品：`null` | 最近一次价值评估时间 |
| `useCount` | 资产：number；作品恒为 `0` | 有效调用次数（v2.1 起由 `POST /api/objects/{id}/use` 累加，1 小时内同动作同人不重复计） |
| `lastUsedAt` | 资产：string \| null；作品：`null` | 最近一次有效调用时间 |
| `valueLevelLocked` | 资产：boolean；作品恒为 `false` | 手动锁定等级后为 `true`，自动升降级跳过该资产（见 4.19） |
| `lastLevelAdjustAt` | 资产：string \| null；作品：`null` | 最近一次**自动**升降级时间，24 小时节流据此判断 |
| `contentHash` | 资产：string \| null；作品：`null` | 沉淀 / 新建内库资产时正文的 SHA-256 |
| `contentSnapshot` | 资产：string \| null；作品：`null` | 正文前 2000 字快照，作品删除或大改后仍可自证来源 |
| `contentSnapshotAt` | 资产：string \| null；作品：`null` | 快照写入时间 |
| `originWorkId` | 资产：string \| null；作品：`null` | 这条资产从哪个作品来的：AI 提炼指回草稿，实践沉淀指回已实践作品 |

作品响应示例：

```json
{
  "id": "01JBDEMO000000000000000000",
  "type": "work",
  "title": "第一篇长文",
  "description": null,
  "library": "external",
  "source": "handwritten",
  "origin": "self",
  "tags": ["长文"],
  "priority": "medium",
  "archivedAt": null,
  "libraryChangedAt": null,
  "ownerSub": "mock-local-user",
  "revision": 1,
  "createdAt": "2026-11-11T06:00:00.000Z",
  "updatedAt": "2026-11-11T06:00:00.000Z",
  "deletedAt": null,
  "category": "article",
  "status": "published",
  "sourceNote": null,
  "publishedAt": "2026-11-12T02:00:00.000Z",
  "practicedAt": null,
  "practiceMetrics": null,
  "settledAssetId": null,
  "sourceType": null,
  "aiStatus": null,
  "aiScore": null,
  "aiScoreDetail": null,
  "valueLevel": null,
  "valueScores": null,
  "valueAssessedAt": null,
  "useCount": 0,
  "lastUsedAt": null,
  "originWorkId": null
}
```

资产响应示例（内库，实践沉淀产物）：

```json
{
  "id": "01JBDEMO111111111111111111",
  "type": "asset",
  "title": "第一篇长文",
  "description": null,
  "library": "internal",
  "source": "handwritten",
  "origin": "self",
  "tags": ["长文"],
  "priority": "medium",
  "archivedAt": null,
  "libraryChangedAt": null,
  "ownerSub": "mock-local-user",
  "revision": 1,
  "createdAt": "2026-11-13T06:00:00.000Z",
  "updatedAt": "2026-11-13T06:00:00.000Z",
  "deletedAt": null,
  "category": "article",
  "status": null,
  "sourceNote": null,
  "publishedAt": null,
  "practicedAt": null,
  "practiceMetrics": null,
  "settledAssetId": null,
  "sourceType": "practiced_work",
  "aiStatus": "approved",
  "aiScore": null,
  "aiScoreDetail": null,
  "valueLevel": "B",
  "valueScores": {
    "dimensions": [
      { "key": "practice", "label": "实践验证强度", "score": 3, "reason": "有浏览量数据，尚未形成方法" },
      { "key": "reuse", "label": "复用频率 / 复利潜力", "score": 3, "reason": "可反复引用" },
      { "key": "transferability", "label": "可迁移性", "score": 2, "reason": "偏具体场景" },
      { "key": "uniqueness", "label": "独特性 / 稀缺性", "score": 4, "reason": "个人视角明显" },
      { "key": "timeliness", "label": "时效性 / 衰减速度", "score": 4, "reason": "底层逻辑长期有效" }
    ],
    "average": 3.2,
    "level": "B",
    "model": "deepseek-chat",
    "assessedAt": "2026-11-13T06:00:00.000Z",
    "source": "model"
  },
  "valueAssessedAt": "2026-11-13T06:00:00.000Z",
  "useCount": 0,
  "lastUsedAt": null,
  "originWorkId": "01JBDEMO000000000000000000"
}
```

资产对象的 `status` / `sourceNote` 恒为 `null`，`category` 可为 `null`；作品对象反过来，资产侧那组字段恒为 `null`（`useCount` 为 `0`）。

> 对象结构里**没有**内容字段。正文存在 RAGFlow，业务侧用 `content_refs` 记录映射；内容引用、原文下载与内容检索走独立接口（4.11、4.12、5.1），不塞进对象结构。

---

## 3. 端点总览

| 方法 | 路径 | 用途 | 成功状态 |
|------|------|------|----------|
| GET | `/api/health` | 健康检查（无需登录） | 200 |
| GET | `/api/objects` | 列出 / 筛选 / 分页当前用户的对象 | 200 |
| POST | `/api/objects` | 新建资产 / 作品 | 201 |
| GET | `/api/objects/{id}` | 读取单个对象 | 200 |
| PATCH | `/api/objects/{id}` | 编辑对象字段 | 200 |
| DELETE | `/api/objects/{id}` | 软删除对象 | 204 |
| POST | `/api/objects/{id}/status` | 作品状态迁移 | 200 |
| POST | `/api/objects/{id}/library` | 跨库迁移（内库 ↔ 外库） | 200 |
| GET | `/api/objects/{id}/library` | 查询该对象的跨库迁移记录 | 200 |
| POST | `/api/objects/{id}/archive` | 归档 / 取消归档 | 200 |
| POST | `/api/objects/{id}/extract` | AI 从草稿作品提炼资产（产物落外库） | 201 |
| POST | `/api/objects/{id}/practice` | 标记「已实践」，同事务沉淀内库资产 | 200 |
| POST | `/api/objects/{id}/score` | 外库资产六维打分，按分数决定去向 | 200 |
| POST | `/api/lifecycle/score` | 入队并评分当前用户的未打分外库资产（最多 5 条，需 `object:write`） | 200 |
| GET | `/api/export/knowledge-pack` | 只读导出高价值内库知识包（Markdown + 元数据，需 `object:export`） | 200 |
| GET | `/api/agent-tools` | 只读工具目录（需 `object:read`） | 200 |
| POST | `/api/agent-tools` | 调用一个只读工具（见第 15 节） | 200 |
| POST | `/api/objects/{id}/review` | 人工复核待复核资产（通过 / 拒绝） | 200 |
| POST | `/api/objects/{id}/value-assess` | 内库资产重做 5 维价值评估 | 200 |
| POST | `/api/objects/{id}/use` | 记录一次有效调用（停留 / 打开原文 / 复制 / 引用） | 200 |
| POST | `/api/objects/{id}/value-lock` | 锁定 / 解锁资产的价值等级 | 200 |
| GET | `/api/objects/{id}/value-history` | 资产的价值评估历史（倒序） | 200 |
| POST | `/api/objects/reassess` | 批量重评内库资产（按 id 或筛选，≤50 条） | 200 |
| POST | `/api/admin/usage-review` | 按使用度跑一轮自动升降级（需 `settings:write`） | 200 |
| GET | `/api/admin/value-metrics` | 兜底次数、重评失败数与等级分布（需 `settings:read`） | 200 |
| POST | `/api/objects/{id}/content` | 上传 / 替换内容（multipart） | 201 |
| GET | `/api/objects/{id}/content` | 列出对象的内容引用 | 200 |
| GET | `/api/objects/{id}/content/{refId}` | 下载内容原文（二进制流） | 200 |
| GET | `/api/search` | 内容检索（词法 + 语义混合召回，`mode` 可切单层） | 200 |
| POST | `/api/sync/run` | 手动触发一轮 outbox 投递（需 `content:sync`，403 否则） | 200 |
| POST | `/api/parse/run` | 手动推进一轮解析状态轮询（需 `content:parse`，403 否则） | 200 |
| GET | `/api/import/jobs` | 列出当前账号最近的导入作业（≤50 条） | 200 |
| POST | `/api/import/jobs` | 建一个批量导入作业（`{ name?, autoExtract? }`） | 201 |
| GET | `/api/import/jobs/{id}` | 作业详情 + 逐条进度 | 200 |
| POST | `/api/import/jobs/{id}/items` | 逐份上传文件（multipart，字段 `file`） | 201 |
| POST | `/api/import/jobs/{id}/cancel` | 取消作业（保留已建草稿与资产） | 200 |
| POST | `/api/import/items/{id}/retry` | 单条从失败前的阶段重试 | 200 |
| POST | `/api/import/jobs/{id}/extract` | 「提炼这批」：把未提炼条目放回队列（只入队） | 200 |
| POST | `/api/import/extract` | 「一键提炼」：多个作业的未提炼条目一次入队（缺省＝本人全部） | 200 |
| GET | `/api/settings/import` | 导入提炼预算：本批 / 每日上限与今日已用（需 `settings:read`） | 200 |
| PUT | `/api/settings/import` | 保存导入提炼预算（需 `settings:write`） | 200 |
| GET | `/api/admin/users` | 后台账号列表（需 `user:read`） | 200 |
| PATCH | `/api/admin/users/{id}` | 改角色 / 停用账号 / 改 `sub`（需 `user:write`，默认仅 `owner`） | 200 |
| GET | `/api/admin/roles` | 角色 × 权限矩阵（需 `user:read`） | 200 |
| GET | `/api/admin/audit` | 审计日志，游标分页（需 `audit:read`） | 200 |
| GET | `/api/vocabulary` | 读取分类与标签词表（含使用次数） | 200 |
| POST | `/api/vocabulary/categories` | 新增分类（`object:write` 即可内联创建，`reuseExisting` 命中同名启用项时 200 复用） | 201 |
| PATCH | `/api/vocabulary/categories/{code}` | 分类改名 / 排序 / 停用（需 `vocabulary:category:write`） | 200 |
| DELETE | `/api/vocabulary/categories/{code}` | 删除分类，`?migrateTo=` 先迁移（需 `vocabulary:category:write`） | 200 |
| POST | `/api/vocabulary/tags` | 新增标签，归一化命中即复用（`object:write` 即可内联创建，有 `vocabulary:tag:write` 亦放行） | 201 |
| PATCH | `/api/vocabulary/tags/{id}` | 标签改名（需 `vocabulary:tag:write`） | 200 |
| DELETE | `/api/vocabulary/tags/{id}` | 删除标签，可选一并从对象移除（需 `vocabulary:tag:write`） | 200 |
| POST | `/api/vocabulary/tags/{id}/merge` | 合并标签到目标标签（需 `vocabulary:tag:write`） | 200 |
| GET/POST/PATCH/DELETE/PUT | `/api/vocabulary/formats` | 旧路径 → `/api/vocabulary/categories`，只做 308 跳转（ADR-023） | 308 |
| GET/POST/PATCH/DELETE/PUT | `/api/vocabulary/formats/{code}` | 旧路径 → `/api/vocabulary/categories/{code}`，只做 308 跳转（ADR-023） | 308 |
| GET | `/api/graph/labels` | 图谱实体标签列表 | 200 |
| GET | `/api/graph` | 实体邻域子图 | 200 |
| GET | `/api/graph/entity/documents` | 某实体来源的本账号对象（≤10 条） | 200 |
| POST | `/api/graph/sync` | 把对象内容同步进 LightRAG（最多 50 个） | 200 |
| GET | `/api/graph/status` | 本系统图文档的抽取状态 | 200 |
| POST | `/api/graph/retry` | 重新抽取失败对象（1–20 个） | 200 |
| POST | `/api/graph/query` | 图增强问答（`mix`，可能约 90 秒） | 200 |
| GET | `/api/settings/llm` | 大模型配置（密钥掩码） | 200 |
| PUT | `/api/settings/llm` | 保存大模型配置 | 200 |
| POST | `/api/settings/llm/test` | 测试与模型服务的连通性 | 200 |
| POST | `/api/settings/llm/apply` | 写入 .env 并重启 LightRAG | 200 |
| GET | `/api/logto/sign-in` | 跳转 Logto 登录（浏览器） | 307 |
| GET | `/api/logto/sign-in-callback` | 登录回调（浏览器） | 307 |
| GET | `/api/logto/sign-out` | 退出并清会话（浏览器） | 307 |
| GET | `/api/admin/demand-topics` | 需求主题队列（需 `system:read`） | 200 |
| POST | `/api/admin/demand-topics` | 自己补一条需求题目（需 `settings:write`） | 201 |
| POST | `/api/admin/demand-topics/{id}` | 通过或拒绝一条待审核题目 | 200 |
| POST | `/api/admin/demand-topics/collect` | 马上按官方渠道收一轮；缺密钥则跳过 | 200 |
| GET | `/api/admin/generated-packs` | 生成知识包列表（需 `system:read`） | 200 |
| POST | `/api/admin/demand-topics/{id}/generate` | 从已通过题目生成知识包（需 `settings:write`） | 201 |
| GET | `/api/admin/generated-packs/{id}/export` | 下载生成知识包（需 `object:export`） | 200 |
| POST | `/api/admin/generated-packs/{id}/list` | 上架到闲鱼（需 `settings:write`） | 201 |
| GET | `/api/admin/commerce/listings` | 闲鱼上架记录（需 `system:read`） | 200 |
| GET | `/api/commerce/delivery/{token}` | 公开交付链接（随机 token，无需登录） | 200 |
| GET | `/api/admin/revenue` | 收入汇总与记录（需 `system:read`） | 200 |
| POST | `/api/admin/revenue` | 记一笔闲鱼收入（需 `settings:write`） | 201 |
| GET | `/api/admin/delivery` | 交付渠道与本月收支（需 `system:read`） | 200 |
| GET | `/api/admin/delivery/costs` | 经营开支列表（需 `system:read`） | 200 |
| POST | `/api/admin/delivery/costs` | 记一笔经营开支（需 `settings:write`） | 201 |
| DELETE | `/api/admin/delivery/costs/{id}` | 删一笔经营开支（需 `settings:write`） | 200 |
| POST | `/api/admin/generated-packs/{id}/promote` | 把生成知识包存进知识库（需 `object:write`） | 201 |
| POST | `/api/admin/delivery/orders/sync` | 从本机工具回写成交订单（需 `settings:write`）；桥接不可用时 200 + `skipped` | 200 |
| GET | `/api/admin/listing-assets` | 闲鱼商品 ↔ 资产列表与按资产归因（需 `system:read`） | 200 |
| POST | `/api/admin/listing-assets` | 关联 / 解除商品与资产（需 `settings:write`） | 200 |

合计 **112 条**「方法 × 路径」接口：**109 条业务 / 系统** + **3 条 Logto 跳转**，分布在 **88 个导出 JSON 接口的 `route.ts` 文件**上。差额 24 条来自挂了多个方法的文件（例如 `/api/objects`、`/api/objects/{id}`、`/api/settings/llm`、`/api/agent-tools`、`/api/admin/revenue`、`/api/admin/media/episodes`、`/api/admin/media/asset-publish`、`/api/admin/media/settings`）。

另有 2 条**只做 308 跳转**的旧路径（`/api/vocabulary/formats`、`/api/vocabulary/formats/{code}`，见 6.9）：它们各接受 5 个方法，但语义只是跳到 `/api/vocabulary/categories*`，表中单列、**不计入** 112 条能力数，也不在 88 个 JSON 文件里。仓库里 `src/app/api` 下共 **90 个 `route.ts`**（88 + 这 2 个）。

> 2026-12-06 按代码重核：`src/app/api/**/route.ts` 共 87 个文件，导出 HTTP 方法 118 个；减去 2 条 308 跳转文件的 10 个方法，能力数为 **108**（105 业务 / 系统 + 3 Logto），JSON 接口文件 **85** 个。此前各节末尾的增量注记保留当时口径，不再逐个回填。

> 2026-11-14 按代码逐条重核：上一版写的「47 条 / 39 个文件」比实际少 6 条，表格行数当时已含这 6 条但汇总数字没改。以后以「表格行数 − 2 条 308 行 = 能力数」与 `route.ts` 实际导出为准。
>
> 2026-11-15（ADR-041）：新增 `POST /api/import/extract`（12.10），62 → 63 条、52 → 53 个 JSON 文件、54 → 55 个 `route.ts`。该文件只有一个 POST 方法，不改变「9 个多方法文件」那条差额。
> 2026-12-04（ADR-049）：新增 `POST /api/lifecycle/score` 与 `GET /api/export/knowledge-pack`，63 → 65 条、53 → 55 个 JSON 文件、55 → 57 个 `route.ts`。两个文件都只有一个方法，不改变「9 个多方法文件」那条差额。
> 2026-12-04（ADR-050）：新增 `GET` 与 `POST /api/agent-tools`，65 → 67 条、55 → 56 个 JSON 文件、57 → 58 个 `route.ts`。该文件有两个方法，多方法文件 9 → 10 个，差额 10 → 11 条。

权限：除 `/api/health` 与 `/api/logto/*` 外，每个接口都先过 `requirePermission()`，所需权限键写在各行说明里，矩阵见 7.4；`/api/graph/*` 在 LightRAG 不可用时返回 500。

---

## 4. 业务对象接口

### 4.1 `GET /api/objects`

列出当前用户的对象，支持关键字、分类、标签、状态、库别、类型筛选与排序分页。

**查询参数**（全部可选）：

| 参数 | 取值 | 说明 |
|------|------|------|
| `type` | `asset` \| `work` | 按类型筛选；其他值 → 400 |
| `library` | `internal` \| `external` | 按库别筛选；其他值 → 400 |
| `status` | `draft` \| `finished` \| `published` \| `practiced` | 按作品状态筛选；其他值 → 400。资产 `status` 为 `null`，不会命中任何状态筛选 |
| `aiStatus` | `unscored` \| `auto_pass` \| `needs_review` \| `low_value` \| `approved` \| `rejected` | 按资产的 AI 处置状态筛选；其他值 → 400。作品该项为 `null`，不会命中（见 4.14） |
| `valueLevel` | `S` \| `A` \| `B` \| `C` | 按资产的价值等级筛选；其他值 → 400。作品该项为 `null`，不会命中（见 4.17） |
| `added` | `1d` \| `7d` \| `30d` | 只看最近 1 / 7 / 30 天**创建**的对象（映射为 `createdSince = now − N 天`，按 `createdAt` 过滤，不是 `updatedAt`）；其他值 → 400。首页「本周新增」用它 |
| `q` | 字符串，trim 后 ≤ 100 字符 | 标题或描述包含该关键字；大小写不敏感（SQLite `LIKE` 语义，ASCII 字母不区分大小写）。`%` 与 `_` **按字面量匹配**，不会被当成通配符；超长 → 400 |
| `category` | 字符串，≤ 64 字符 | 按对象的 `category` **code 精确匹配**（单值，ADR-023 起不再有分类数组）；传入未知 code 返回空数组；超长 → 400 |
| `tag` | 字符串，≤ 64 字符 | 标签名称精确匹配：先按词表归一化（全角转半角、空白压缩、小写）再解析到 `tag_id`，`Tool` 与 ` tool ` 命中同一条；词表里没有该标签时返回空数组，不报错；超长 → 400 |
| `sort` | `updated`（默认）\| `created` \| `title` | 排序字段；其他值 → 400 |
| `limit` | 1–200 的整数，**默认 100** | 返回条数上限；`0`、`201`、小数、非数字 → 400 |
| `offset` | ≥ 0 的整数，默认 `0` | 跳过的条数；负数、小数、非数字 → 400 |
| `archived` | `true` \| `false` \| `only` | `true`：**连已归档一起返回**；`only`：**只返回已归档**；`false` 或不传：只要未归档的。其他值 → 400 |

**默认行为**：

- 只返回当前会话用户的对象；
- **默认过滤已软删除与已归档**；`archived=only` 则反过来只看已归档（仍过滤已删除）；
- 排序：`updated` → `updatedAt` 倒序；`created` → `createdAt` 倒序；`title` → 标题升序；三者都以 `id` 升序作为稳定的第二排序键；
- `limit` 不传时取 100 条（数据层默认值），上限 200。

**响应**：`200`，对象数组（元素结构见第 2 节），**没有**总数、页码或游标信封。

```json
[
  {
    "id": "01JBDEMO000000000000000000",
    "type": "work",
    "title": "第一篇长文",
    "library": "internal",
    "status": "draft",
    "revision": 1
  }
]
```

> 上面的数组元素只保留了关键字段，实际响应包含第 2 节的全部字段。

**主要错误**：`400`（任一筛选 / 分页参数取值非法或越界，含 `archived` 不是 `true` / `false` / `only`）、`401`。

**分页注意**：响应里没有 `total`，调用方只能靠「本页条数 < limit」判断是否取完；翻页期间若有写入，按 `updatedAt` 排序会出现记录跨页漂移。

---

### 4.2 `POST /api/objects`

新建资产或作品。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `type` | `asset` \| `work` | 是 | 对象类型 |
| `title` | string | 是 | 1–200 字符 |
| `library` | `internal` \| `external` | 是 | 所属库 |
| `description` | string \| null | 否 | 最长 5000 字符 |
| `tags` | string[] | 否 | 最多 10 项，单项 ≤ 20 字；按词表归一化去重（全角 / 大小写变体算同一个）。只接受**词表里已有**的标签，未知标签 → 400 `TAG_NOT_FOUND` |
| `priority` | `low` \| `medium` \| `high` | 否 | 默认 `medium` |
| `source` | `handwritten` \| `ai_extracted` | 否 | 默认 `handwritten` |
| `origin` | `self` \| `imported` | 否 | 默认 `self` |
| `category` | string | 作品必填；资产可选 | 分类词表里的 code，且必须是**启用状态**（`active`）；取值从 `GET /api/vocabulary` 取。不存在或已停用 → `404 NOT_FOUND`（不是 400）。资产传 `null` 等同未传 |
| `sourceNote` | string \| null | 否 | 仅作品有效；最长 5000 字符 |
| `status` | — | 否 | **作品禁止传**：任何非 `null` 值都返回 400；资产会忽略该字段 |

规则：

- **新建作品固定为 `draft`**，状态只能通过 `POST /api/objects/{id}/status` 迁移。
- **作品的 `library` 只能是 `external`**（ADR-029）：传 `internal` → `409 WORK_MUST_BE_EXTERNAL`。内库只放资产，作品「已实践」时由结算自动生成那条内库资产。
- **新建内库资产当场评估**：`type=asset` 且 `library=internal` 时，服务层在写库前完成 5 维评估，响应里直接带 `valueLevel` / `valueScores` / `valueAssessedAt`；模型不可用则走确定性兜底（C 级，`valueScores.source = "fallback"`）——「内库资产必有等级」不因模型抖动而破。外库资产的 `value_*` 三列保持 `null`，打分或复核后才会有值。
- 不再接受旧字段 `format` / `categories` / `primaryCategory`，传了直接 400；资产的 `category` 可传 `null`；`sourceNote` 对资产无意义，会被忽略。
- `id`、`revision`、时间戳、`ownerSub` 均由服务端生成，请求体中传入会被忽略。
- 标签走词表（第 6 节）：`tags` 只接受**已存在**的标签，出现词表没有的名称 → 400 `TAG_NOT_FOUND`（`details.tag` 是原值），不会静默新建；要加新标签先调 6.5（`object:write` 即可内联创建）。同一对象里的重复标签（含全角 / 大小写变体）被去重而不是报错。
- 新建只写业务元数据，**不创建内容、不入队同步任务**；正文要再调 4.10 上传。

**响应**：`201`，新建的完整对象。

**主要错误**：`400`（字段缺失 / 类型错误 / 取值非法 / 作品带 `status` / 标签超 10 个或单项超 20 字 / 标签不在词表里 → `TAG_NOT_FOUND`）、`401`、`404`（`category` 不在词表里或已停用，`details.category`）、`409`（作品建在内库 → `WORK_MUST_BE_EXTERNAL`）。

---

### 4.3 `GET /api/objects/{id}`

按会话身份读取单个对象。响应结构与应用第 2 节完全一致，包含 `revision`、`library`、`status`、`archivedAt`、`deletedAt` 等全部字段。

**路径参数**：`id` —— 对象 ULID。

**响应**：`200`，单个对象（示例见第 2 节）。

**主要错误**：

| 状态 | 场景 |
|------|------|
| 401 | 未登录 |
| 404 | 对象不存在、已软删除、或不属于当前用户（三者不区分） |

> 已归档对象仍可读——归档只影响列表默认筛选，不影响读取。

---

### 4.4 `PATCH /api/objects/{id}`

编辑对象。只改传入的字段。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `expectedRevision` | 正整数 | **是** | 乐观锁版本号，须与对象当前 `revision` 一致 |
| `title` | string | 否 | 不可为空，≤ 200 字符 |
| `description` | string \| null | 否 | ≤ 5000 字符；显式 `null` 清空 |
| `tags` | string[] \| null | 否 | `null` 等同于清空为 `[]`；最多 10 项、单项 ≤ 20 字，整体替换。只接受词表里已有的标签，未知标签 → 400 `TAG_NOT_FOUND` |
| `priority` | `low` \| `medium` \| `high` | 否 | **不接受 `null`** |
| `source` | `handwritten` \| `ai_extracted` | 否 | **不接受 `null`** |
| `origin` | `self` \| `imported` | 否 | **不接受 `null`** |
| `category` | string | null | 否 | 必须是词表里**启用状态**的分类 code；作品不接受 `null`（清空 → 400），资产可以传 `null` 清空。原样传回当前值（哪怕该分类已停用）不会被拒绝 |
| `sourceNote` | string \| null | 否 | 仅作品；显式 `null` 清空 |

语义：

- **字段缺席 = 保持不变**。
- **显式 `null` = 清空**，仅对 `description`、`sourceNote`、`category`（资产）、`tags` 成立；`title`、`priority`、`source`、`origin` 传 `null` 会返回 400（这些字段没有空值语义）。
- **不可变字段**：`type`、`library`、`status` 只要出现在请求体里（包括 `null`）就返回 400。改库别用 `/library`，改状态用 `/status`。
- 资产携带 `sourceNote` → 400；作品把 `category` 传 `null` → 400。
- 写入成功后 `revision + 1`、`updatedAt` 刷新，并在**同一事务**内入队一条 `sync_jobs(action = upsert)`；后台 worker（5.2）会把它投递到 RAGFlow，`meta_fields` 因此跟随业务字段变化。

**响应**：`200`，更新后的完整对象。

**主要错误**：

| 状态 | 场景 |
|------|------|
| 400 | 缺 `expectedRevision` / 不是正整数；改动不可变字段；字段校验失败；`tags` 含词表里不存在的标签（`TAG_NOT_FOUND`） |
| 401 | 未登录 |
| 404 | 对象不存在、已删除、或不属于当前用户；或改 `category` 时目标分类不存在 / 已停用（`details.category`） |
| 409 | `expectedRevision` 与当前 `revision` 不一致 |

---

### 4.5 `DELETE /api/objects/{id}`

软删除对象：只写 `deletedAt`，不物理删行，便于审计与对账。删除在**同一事务**内入队一条 `delete` 同步任务（`sync_jobs`）；RAGFlow 侧文档由 worker 异步删除（5.2），**不是**立即删除——worker 未跑或失败时文档仍在。

**请求体**：无。

**响应**：`204`，无响应体。

**主要错误**：`401`、`404`（不存在、已删除或不属于当前用户）。

> 重复删除同一对象会得到 `404`，不是幂等成功。

---

### 4.6 `POST /api/objects/{id}/status`

迁移作品状态。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `to` | `draft` \| `finished` \| `published` \| `practiced` | 是 | 目标状态 |
| `expectedRevision` | 正整数 | 否 | 省略时以本次读取到的 `revision` 为准；仍能挡住读取之后的并发写入 |

**允许的迁移**（逐级前进，不可跳级、不可回退）：

```text
draft ──► finished ──► published ──► practiced
```

额外规则：

- **`to = practiced` 不是普通状态迁移**：该值仍被接受，但接口内部转交实践结算（4.14）处理——同事务创建内库资产、完成 5 维评估、写 `practiced_at` 与 `settled_asset_id`，响应返回**作品对象**（不是 `{ work, asset }`）。想同时带上实践数据快照、或要拿到新资产，直接调 `POST /api/objects/{id}/practice`。
- 作品只存在于外库（ADR-029），所以 `practiced` 只可能发生在外部库；库别不是 `external` 时 → `409 WORK_MUST_BE_EXTERNAL`。数据库 CHECK `objects_practiced_requires_external` 是最后防线。
- 已归档作品不能推进状态：归档表示退出工作台，先 `POST /api/objects/{id}/archive` 传 `{"archived": false}` 取消归档，再按原状态机继续。

**响应**：`200`，状态已更新、`revision + 1` 的对象；`to = practiced` 时返回结算后的作品（含 `settledAssetId`）。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `to` 非法；目标是资产（资产没有状态）；`expectedRevision` 非正整数 |
| 401 `UNAUTHORIZED` | 未登录 |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `INVALID_TRANSITION` | 跳级、回退、或与当前状态相同（`details` 带 `from` / `to`，跳级时另带 `allowed`） |
| 409 `WORK_MUST_BE_EXTERNAL` | 目标状态是 `practiced` 但作品不在外库 |
| 409 `CONFLICT` | 版本号不一致；作品已归档（`details.archivedAt`）；`to = practiced` 但当前不是 `published`；或该作品已经结算过（`details.settledAssetId`） |

---

### 4.7 `POST /api/objects/{id}/library`

跨库迁移。ADR-029 之后这条路径**只剩「内库 → 外库」一个方向**：进内库的三条出口是 AI 高分、人工复核、实践结算，手工改库别会绕过打分与 5 维评估。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `to` | `internal` \| `external` | 是 | 目标库 |
| `reason` | string | **是** | 迁移理由，trim 后不能为空，≤ 5000 字符 |
| `expectedRevision` | 正整数 | 否 | 省略时以本次读取到的 `revision` 为准 |

规则：

- `reason` 必填，因为「内库 = 已验证」是承诺，理由要写入 `library_events` 审计表。
- 库别更新与审计写入在**同一事务**内完成，不会出现「库别已变但没有记录」；数据库另有 `from_library <> to_library` CHECK（迁移 `0004`）兜底，同库记录写不进去。
- 作品不能迁进内库：`409 WORK_MUST_BE_EXTERNAL`。作品只存在于外库，内库资产只能由实践结算生成。
- 外库资产不能迁进内库：`409 LIBRARY_ENTRY_DENIED`（`details.aiStatus` 给出当前 AI 处置状态）。要么让它跑完打分（4.14），要么走人工复核（4.15）。
- 目标库与当前库相同 → 400「对象已处于目标库，无需迁移」。
- 迁移只改元数据，不移动内容、不换内容引用；RAGFlow `meta_fields` 里的 `library` 由 worker 异步同步（5.2），因此 RAGFlow 侧的库别标记**有延迟**。

**响应**：`200`，更新后的对象（`library`、`libraryChangedAt` 已变，`revision + 1`）。

**主要错误**：`400`（`to` 非法 / 缺 `reason` / 同库迁移 / `expectedRevision` 非法）、`401`、`404`、`409`（`WORK_MUST_BE_EXTERNAL` / `LIBRARY_ENTRY_DENIED` / `CONFLICT`）。

---

### 4.8 `GET /api/objects/{id}/library`

读取该对象的跨库迁移审计记录。这是 `POST /api/objects/{id}/library` 的读侧：此前审计只写不可读。

**路径参数**：`id` —— 对象 ULID。

**响应**：`200`，迁移记录数组，**按 `createdAt` 正序**（最早的在前）。从未迁移过的对象返回 `[]`，不是 404。

字段（`LibraryChangeEvent`）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 审计记录 ULID |
| `objectId` | string | 所属对象 |
| `fromLibrary` | `internal` \| `external` | 迁移前库别 |
| `toLibrary` | `internal` \| `external` | 迁移后库别 |
| `reason` | string | 迁移理由（迁移时必填） |
| `actorSub` | string | 执行迁移的用户 `sub` |
| `createdAt` | string | UTC ISO-8601 |

```json
[
  {
    "id": "01JBEVENT00000000000000000",
    "objectId": "01JBDEMO000000000000000000",
    "fromLibrary": "external",
    "toLibrary": "internal",
    "reason": "已复盘确认",
    "actorSub": "mock-local-user",
    "createdAt": "2026-11-11T07:10:00.000Z"
  }
]
```

**主要错误**：`401`、`404`（对象不存在 / 已删除 / 不属于当前用户——**鉴权发生在审计查询之前**，不会因为对象是谁的而泄露迁移历史）。

> 没有分页参数。同一个对象反复迁移时会返回全部历史，条数由实际迁移次数决定。

---

### 4.9 `POST /api/objects/{id}/archive`

归档或取消归档。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `archived` | boolean | 是 | `true` 归档，`false` 取消归档；缺失或非布尔 → 400 |

规则：

- 归档只写 `archivedAt`，不动内容、不改状态。
- **幂等**：对象已处于目标归档状态时原样返回，`revision` 不变，也不入队重复任务。

**响应**：`200`，对象。

**主要错误**：`400`、`401`、`404`。

---

### 4.10 `POST /api/objects/{id}/content`

上传对象内容：把文件写进 RAGFlow，落一条 `content_refs` + 一条 `sync_jobs(upsert)`，并立即触发一次解析。内容列表、原文下载与检索见 4.11、4.12、5.1。

**请求**：`Content-Type: multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `file` | 文件 | **是** | 空文件（0 字节）→ 400；单次上限 **25 MB**（`25 * 1024 * 1024` 字节），超限 → 400 |
| `role` | `primary` \| `attachment` | 否 | 默认 `primary`；其他值 → 400；空串等同未传 |
| `documentName` | 字符串 | 否 | 写入 RAGFlow 的文件名。只取最后一段（客户端传的路径会被剥掉），≤ 200 **字节**（按 UTF-8 计，避免中文名被拒）；缺扩展名时自动继承 `file` 的原后缀；未传则用 `file` 的原文件名，都没有时用 `content.txt` |

**语义**：

- **归属校验先于一切外部调用**：对象不存在 / 已删除 / 不属于当前用户 → `404`，且**不会**向 RAGFlow 发任何请求。
- **单一 Dataset（ADR-007）**：`RAGFLOW_DATASET_ID` 非空则直接用；否则按 `RAGFLOW_DATASET_NAME`（默认 `pakp-content`）查找，找不到就自动创建一个。RAGFlow 对不存在的名称返回错误码而不是空列表，服务层把这种情况当「没有」处理。
- **`content_key` 是幂等键**：主内容固定 `obj:{objectId}:primary`（同一对象重复上传只会更新同一条 `content_refs` 行）；附件带 ULID，即 `obj:{objectId}:attachment:{ULID}`，每次上传都是新引用，同一对象可挂多个附件。
- **`meta_fields` 镜像**：只写 `content_key`、`owner_type`、`owner_id`、`library`、`archived`、`format`（作品才有）、`source`；**不镜像 `status`**。
- **替换主内容的顺序**（关键）：临时名上传新文档 → 写 `meta_fields` → 落 `content_refs` 并入队 → 删除旧文档 → 把新文档改回原名。任一步失败时：
  - 上传或写 meta 失败：删掉刚上传的新文档，旧文档与旧引用**原样保留**；
  - 本地落库失败：删掉新文档，旧引用不变；
  - 旧文档删除失败：只记警告，本次上传仍算成功（留下一个待对账的重复文档）；
  - 改名失败：文档保留临时名，内容不受影响。
- **`meta_fields` 必须整体替换**：RAGFlow 的上传接口**不接受** meta，只能上传后 `PUT` 更新；该 `PUT` 是整体覆盖而非合并，因此每次都传完整字段集。
- **解析触发**：本地落库并入队后，立即调用 RAGFlow `POST /api/v1/datasets/{dataset_id}/chunks`（body `{ document_ids: [documentId] }`），成功后把引用置为 `running`，响应里的 `parseStatus` 即 `running`。触发失败**不影响上传**——异常只记日志，接口仍返回 201，引用停在 `pending`，由解析轮询在下一轮按 `UNSTART` 补触发（见 7.3）。
- **解析进度不由上传接口保证**：上传只负责触发。`running → succeeded / failed` 由后台 worker 每轮轮询 RAGFlow 文档状态回写（默认 30 秒，行为见 7.3）。本机实测（RAGFlow v0.20.5）：上传后立即为 `running`，约 9–12 秒变为 `succeeded`，`chunk_count = 1`。
- **`syncState` 与解析状态相互独立**：`syncState` 写入时是 `pending`；上传成功后入队的那条 `upsert` 被 worker 投递成功时变为 `synced` 并写 `lastSyncedAt`。若 RAGFlow 侧该文档已不存在，worker 把引用标为 `sync_failed` 且不重试——重新上传正文会生成新的 `document_id`，状态随之回到 `synced`。
- 上传**不改**对象 `revision`、`updatedAt` 或任何业务元数据。

**响应**：`201`，内容引用（`ContentRef`）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | `content_refs` 行 ULID |
| `ownerType` | `asset` \| `work` | 所属对象类型 |
| `ownerId` | string | 所属对象 id |
| `provider` | `ragflow` | 内容提供方，当前只有这一个 |
| `datasetId` | string | RAGFlow dataset id |
| `documentId` | string | RAGFlow 文档 id。**可变指针**：替换主内容后必变，不要拿它当身份 |
| `contentKey` | string | 幂等键，见上文 |
| `role` | `primary` \| `attachment` | 内容角色 |
| `documentName` | string \| null | 写入 RAGFlow 的文件名 |
| `contentHash` | string \| null | 文件内容的 SHA-256（hex） |
| `mime` | string \| null | 客户端声明的 MIME；未声明为 `null` |
| `sizeBytes` | number \| null | 字节数 |
| `parseStatus` | `pending` \| `running` \| `succeeded` \| `failed` | 上传触发解析成功后为 `running`；触发失败则为 `pending`，之后由轮询推进 |
| `parseError` | string \| null | 解析失败原因；`failed` 时取 RAGFlow `progress_msg` 最后一行（最多 1000 字符），其余情况为 `null` |
| `syncState` | `pending` \| `synced` \| `sync_failed` \| `deleted` | 刚上传时为 `pending`；worker 投递成功后 `synced`，文档已被删则 `sync_failed`，删除任务完成后 `deleted` |
| `lastSyncedAt` | string \| null | 最近一次成功同步时间；从未同步为 `null` |
| `createdAt` / `updatedAt` | string | UTC ISO-8601 |
| `deletedAt` | string \| null | 软删除时间 |

```json
{
  "id": "01JBREF0000000000000000000",
  "ownerType": "work",
  "ownerId": "01JBDEMO000000000000000000",
  "provider": "ragflow",
  "datasetId": "cdca6016dd9d11f1820ba6aa99b57ab2",
  "documentId": "9f3c1e7a2b4d4c8e",
  "contentKey": "obj:01JBDEMO000000000000000000:primary",
  "role": "primary",
  "documentName": "note.txt",
  "contentHash": "3f786850e387550fdab836ed7e6dc881de23001b…",
  "mime": "text/plain",
  "sizeBytes": 42,
  "parseStatus": "running",
  "parseError": null,
  "syncState": "pending",
  "lastSyncedAt": null,
  "createdAt": "2026-11-11T07:20:00.000Z",
  "updatedAt": "2026-11-11T07:20:00.000Z",
  "deletedAt": null
}
```

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | 请求体不是 multipart；缺 `file` 或 `file` 不是文件；空文件；> 25 MB；`role` 非法；`documentName` 非字符串或超 200 字节；RAGFlow 返回 400 / 422 |
| 401 `UNAUTHORIZED` | 未登录 |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户（不触达 RAGFlow）；RAGFlow 返回 404 |
| 409 `CONFLICT` | RAGFlow 返回 409 |
| 500 `INTERNAL` | 缺 `RAGFLOW_BASE_URL` / `RAGFLOW_API_KEY`；RAGFlow 返回 5xx 或非 JSON；上传响应里没有 `document_id`；其他未预期异常 |

**已知限制**：没有删除单条内容 / 解绑附件的接口（删除仍走对象级 `DELETE` + worker）；同名文档在 RAGFlow 上的行为不确定（第二次上传会返回新 id，但列表里可能出现 `(1)` 后缀），因此替换流程一律走「临时名 + 改名」，调用方不要依赖 RAGFlow 侧的文件名去认文档。

---

### 4.11 `GET /api/objects/{id}/content`

列出该对象的内容引用（含解析与同步状态），按 `createdAt` 正序。已软删除的引用不返回。对象本身不存在 / 已删除 / 不属于当前用户 → `404`，与详情接口口径一致。

**路径参数**：`id` —— 对象 ULID。

**响应**：`200`，`ContentRef` 数组，**没有外层包装**（不是 `{ items: [...] }`）。

字段与 4.10 的响应表完全一致，常用字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 内容引用 ULID，下载时作为 `refId` |
| `role` | `primary` \| `attachment` | 内容角色；每个对象至多一个有效主引用 |
| `documentId` | string | RAGFlow 文档 id，**可变指针**，不要当身份 |
| `documentName` | string \| null | 写入 RAGFlow 的文件名 |
| `parseStatus` | `pending` \| `running` \| `succeeded` \| `failed` | 解析进度 |
| `parseError` | string \| null | 解析失败原因 |
| `syncState` | `pending` \| `synced` \| `sync_failed` \| `deleted` | outbox 对账状态 |
| `sizeBytes` | number \| null | 文件字节数 |
| `createdAt` | string | UTC ISO-8601 |

完整字段（`ownerType`、`provider`、`datasetId`、`contentKey`、`contentHash`、`mime`、`lastSyncedAt`、`updatedAt`、`deletedAt`）以 `src/domain/content-ref.ts` 的 `ContentRef` 为准。

```json
[
  {
    "id": "01JBREF0000000000000000000",
    "ownerType": "work",
    "ownerId": "01JBDEMO000000000000000000",
    "provider": "ragflow",
    "datasetId": "cdca6016dd9d11f1820ba6aa99b57ab2",
    "documentId": "9f3c1e7a2b4d4c8e",
    "contentKey": "obj:01JBDEMO000000000000000000:primary",
    "role": "primary",
    "documentName": "note.txt",
    "contentHash": "3f786850e387550fdab836ed7e6dc881de23001b…",
    "mime": "text/plain",
    "sizeBytes": 42,
    "parseStatus": "succeeded",
    "parseError": null,
    "syncState": "synced",
    "lastSyncedAt": "2026-11-11T07:20:05.000Z",
    "createdAt": "2026-11-11T07:20:00.000Z",
    "updatedAt": "2026-11-11T07:20:05.000Z",
    "deletedAt": null
  }
]
```

没有内容时返回 `[]`，不是 404。

**主要错误**：`401`、`404`（对象不存在 / 已删除 / 不属于当前用户）。

---

### 4.12 `GET /api/objects/{id}/content/{refId}`

下载内容原文：服务端从 RAGFlow 取文件流并透传，不落本地磁盘、不做转码。

**路径参数**：

| 参数 | 说明 |
|------|------|
| `id` | 对象 ULID |
| `refId` | 内容引用 ULID，取自 4.11 列表 |

**成功响应**：`200`，二进制文件流，不是 JSON。

| 响应头 | 值 |
|--------|----|
| `Content-Type` | 透传 RAGFlow 的响应头；本机实测为 `application/octet-stream`，不保证与实际文件类型一致；本地记录的 `mime` 更准确，前端按扩展名/本地记录判断文件类型 |
| `Content-Disposition` | 默认 `attachment; filename*=UTF-8''<URL 编码文件名>`；文件名优先取 RAGFlow 响应里的名字，其次 `documentName`，都没有时用 `content`；带 `?inline=1` 时改为 `inline`，供浏览器内联展示（PDF / 图片），文件名规则不变 |
| `Content-Length` | 仅当 RAGFlow 返回了有效长度时携带 |
| `Cache-Control` | `private, no-store` |

> 这条链路对应 RAGFlow 的 `GET /api/v1/datasets/{dataset_id}/documents/{document_id}`——它返回文件流，**不是** JSON 详情接口。要文档元数据（解析状态、chunk 数）请走列表接口 `GET /documents?page=&page_size=`，不要拿这个路径当详情用。

```bash
curl -s -D headers.txt -o downloaded.bin \
  "$BASE/api/objects/<id>/content/<refId>"
```

实测（RAGFlow v0.20.5，本机）：下载得到的字节与上传文件逐字节一致；响应头里是 `application/octet-stream`，因此不要用它判断文件类型，按 `documentName` 的扩展名或本地记录的 `mime` 判断。

**失败响应**：

| 状态 / 错误码 | 响应体 | 场景 |
|---------------|--------|------|
| 401 | **纯文本**「请先登录」 | 未登录。该 401 是本接口唯一不走 JSON 信封的响应 |
| 404 `NOT_FOUND` | JSON 信封 | 对象不存在 / 已删除 / 不属于当前用户；`refId` 不存在、已软删除或不属于该对象 |
| 500 `INTERNAL` | JSON 信封 | 缺 `RAGFLOW_BASE_URL` / `RAGFLOW_API_KEY`；RAGFlow 5xx、超时或网络错误 |

> `refId` 的归属会在取文件前校验，拿别的对象的 `refId` 拼到自己的对象下只会得到 404。

---

### 4.13 `POST /api/objects/{id}/extract`

用 AI 把**外库作品的草稿**拆成若干知识资产。这是「草稿 → 外库资产」这一步，不改变作品状态。

**权限**：`object:write`。

**路径参数**：`id` —— 作品 ULID。

**请求体**：无字段。传 `{}` 或不传均可（体只校验是合法 JSON 对象）。

行为：

1. 校验对象是作品、在外库、状态为 `draft`，拿不到就 409（三种情况用不同提示语，`details` 带当前 `type` / `library` / `status`）。
2. 读作品的已解析正文；没有内容引用或还没解析出分块 → `422 NO_CONTENT`。
3. 调绑定的模型抽候选资产（标题 / 描述 / 标签 / 正文）。**产物一律落外库**：`library = "external"`、`source = "ai_extracted"`、`sourceType = "ai_extract"`、`aiStatus = "unscored"`、`originWorkId` 指回这条草稿；分类、标签、优先级沿用作品，标签只保留词表里已有的。
4. 逐条立即打分（同 4.15）。单条打分失败只让那条停在 `unscored`，不回滚整批、不影响其余资产。
5. 幂等：同一草稿已有未删除的提炼产物时直接拒绝（删掉旧资产后可重新提炼）——覆盖会抹掉人工编辑过的内容。

**响应**：`201`，`{ "assets": [ ...对象 ] }`，元素结构见第 2 节（内库转正的那条在数组里就是内库资产）。模型没抽出候选时返回 `{ "assets": [] }`，不是错误。

```json
{
  "assets": [
    {
      "id": "01JBDEMO222222222222222222",
      "type": "asset",
      "title": "先写卡片再归档",
      "library": "external",
      "source": "ai_extracted",
      "sourceType": "ai_extract",
      "aiStatus": "needs_review",
      "aiScore": 68,
      "valueLevel": null,
      "originWorkId": "01JBDEMO000000000000000000",
      "revision": 1
    }
  ]
}
```

> 上面只保留关键字段，实际元素包含第 2 节的全部字段。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | 请求体不是 JSON 对象 |
| 401 / 403 | 未登录 / 缺 `object:write` |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `CONFLICT` | 不是作品；不在外库；状态不是 `draft` |
| 409 `EXTRACT_DUPLICATE` | 该草稿已经提炼过，`details.assetId` 是已有那条资产 |
| 422 `NO_CONTENT` | 还没有可提炼的正文（没上传，或解析没出分块） |
| 500 `INTERNAL` | 未绑定大模型、模型调用失败或返回内容无法解析 |

---

### 4.14 `POST /api/objects/{id}/practice`

标记「已实践」：作品的**已发布 → 已实践**这一步，同时把这次实践沉淀成一条内库资产。规格 v2.0 的核心规则——两者必须在同一次请求里完成，不存在「已实践但没沉淀」的中间状态。

**权限**：`object:write`。

**路径参数**：`id` —— 作品 ULID。

**请求体**（全部可选）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `metrics` | object \| null | 否 | 实践数据快照，如 `{"platform":"公众号","views":1280,"bounceRate":0.42,"feedback":"..."}`。原样存 JSON，接口不解释字段；序列化后 ≤ 4000 字节，超了 → 400 |
| `expectedRevision` | 正整数 | 否 | 省略时以本次读取到的 `revision` 为准；仍能挡住读取之后的并发写入 |

**同一事务内依次完成**：

1. 新建内库资产：`type = "asset"`、`library = "internal"`、`sourceType = "practiced_work"`、`originWorkId` 指回作品、`aiStatus = "approved"`，标题 / 描述 / 分类 / 标签 / 优先级 / `source` / `origin` 复制自作品。
2. 立即做 5 维价值评估，写 `valueLevel` / `valueScores` / `valueAssessedAt`。模型不可用走确定性兜底（全维 2 分 → C 级，`valueScores.source = "fallback"`），**不因此失败**。
3. 作品写 `status = "practiced"`、`practicedAt`、`practiceMetrics`、`settledAssetId`。
4. 写审计 `object.practice`；资产与作品各入队一条 `sync_jobs`。

任一步失败整笔回滚，作品留在 `published`。**作品不自动归档**：`practiced` 的作品照常出现在列表、检索与图谱里，历史不被藏起来。

**响应**：`200`。

```json
{
  "work": {
    "id": "01JBDEMO000000000000000000",
    "type": "work",
    "status": "practiced",
    "library": "external",
    "practicedAt": "2026-11-14T02:30:00.000Z",
    "practiceMetrics": { "platform": "公众号", "views": 1280 },
    "settledAssetId": "01JBDEMO111111111111111111",
    "revision": 4
  },
  "asset": {
    "id": "01JBDEMO111111111111111111",
    "type": "asset",
    "library": "internal",
    "sourceType": "practiced_work",
    "aiStatus": "approved",
    "valueLevel": "B",
    "originWorkId": "01JBDEMO000000000000000000",
    "revision": 1
  }
}
```

> 两个元素都是第 2 节的完整对象，这里只列关键字段。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `metrics` 不是对象或超过 4000 字节；`expectedRevision` 非正整数 |
| 401 / 403 | 未登录 / 缺 `object:write` |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `WORK_MUST_BE_EXTERNAL` | 作品不在外库（ADR-029 之后正常数据不会走到这里） |
| 409 `CONFLICT` | 不是作品；状态不是 `published`（`details.status`）；已经结算过（`details.settledAssetId`）；`expectedRevision` 与库中 `revision` 不符 |

> 「已实践」是终点：重复调用只会得到 409，不会生成第二条资产。

---

### 4.15 `POST /api/objects/{id}/score`

对外库资产做六维打分，并据此决定去向。这是「外库资产 → 内库」的第一条合法出口。

**权限**：`object:write`。

**路径参数**：`id` —— 资产 ULID。

**请求体**：无字段（`{}` 或省略）。

打分口径（服务端计算，**忽略模型自报的总分**）：

| 维度 key | 名称 | 权重 |
|----------|------|------|
| `completeness` | 内容完整度与结构清晰度 | 20 |
| `insight` | 洞察深度 / 非显而易见性 | 25 |
| `actionability` | 可操作性 / 可落地性 | 20 |
| `relevance` | 与已有内库资产的关联与互补性 | 15 |
| `timeliness` | 时效性与长期价值潜力 | 10 |
| `credibility` | 来源可信度与验证痕迹 | 10 |

各维 0–100 分，总分 `Σ(分 × 权重) / 100` 四舍五入到整数，再按三档处置：

| 总分 | `aiStatus` | 结果 |
|------|-----------|------|
| ≥ 75 | `auto_pass` | **同一事务**转内库并完成 5 维评估（写 `value*` 三列），资产此刻就在内库 |
| 60–74 | `needs_review` | 留在外库待人工复核（4.16） |
| < 60 | `low_value` | 留在外库，标记低价值 |

打分**没有兜底**：未绑定模型、调用失败或返回脏数据都直接 500——它决定资产去留，编不出来就是不通过。内库资产没有「打分」入口，要重评走 4.17。

**响应**：`200`，`{ "asset": { ... } }`。`aiScoreDetail` 结构：

| 字段 | 类型 | 说明 |
|------|------|------|
| `dimensions` | array | 六项，每项 `{ key, label, weight, score, weighted, reason }` |
| `total` | number | 四舍五入后的加权总分 0–100 |
| `verdict` | `auto_pass` \| `needs_review` \| `low_value` | 三档处置 |
| `model` | string | 实际打分的模型名 |
| `scoredAt` | string | UTC ISO-8601 |
| `source` | `"model"` | 打分只由模型产出（没有 fallback） |
| `review` | object，可选 | 人工复核痕迹 `{ decision, note, at, actorSub }`，复核过才有 |

```json
{
  "asset": {
    "id": "01JBDEMO222222222222222222",
    "type": "asset",
    "library": "internal",
    "aiStatus": "auto_pass",
    "aiScore": 82,
    "aiScoreDetail": {
      "dimensions": [
        { "key": "completeness", "label": "内容完整度与结构清晰度", "weight": 20, "score": 85, "weighted": 17, "reason": "问题-方法-结论齐全" },
        { "key": "insight", "label": "洞察深度 / 非显而易见性", "weight": 25, "score": 80, "weighted": 20, "reason": "有个人视角" },
        { "key": "actionability", "label": "可操作性 / 可落地性", "weight": 20, "score": 80, "weighted": 16, "reason": "给了步骤" },
        { "key": "relevance", "label": "与已有内库资产的关联与互补性", "weight": 15, "score": 85, "weighted": 12.75, "reason": "补充现有方法" },
        { "key": "timeliness", "label": "时效性与长期价值潜力", "weight": 10, "score": 80, "weighted": 8, "reason": "底层逻辑稳定" },
        { "key": "credibility", "label": "来源可信度与验证痕迹", "weight": 10, "score": 80, "weighted": 8, "reason": "有数据支撑" }
      ],
      "total": 82,
      "verdict": "auto_pass",
      "model": "deepseek-chat",
      "scoredAt": "2026-11-14T02:40:00.000Z",
      "source": "model"
    },
    "valueLevel": "A",
    "valueAssessedAt": "2026-11-14T02:40:00.000Z",
    "revision": 2
  }
}
```

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 401 / 403 | 未登录 / 缺 `object:write` |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `CONFLICT` | 不是资产；资产已在**内库**（要重评用 4.17） |
| 500 `INTERNAL` | 未绑定大模型、模型调用失败、返回内容无法解析或分数越界 |

---

### 4.15.1 `POST /api/lifecycle/score`

把当前用户名下「外库、未打分、未归档」的资产放进 `lifecycle_jobs`，并立刻用 **4.15 的同一套打分** 处理最多 5 条。其余留在队列，由进程内 worker 继续（每轮 1 条；`LIFECYCLE_SCORE_ENABLED=false` 只关后台，不关这个接口）。

**权限**：`object:write`。空 body 即可。

**不做的事**：不把作品标成已实践，不通过或拒绝 `needs_review`，不改六维权重和 75 / 60 阈值。模型连续失败 3 次后该条停在 `failed`；再调本接口会把当前用户的失败任务放回队列。

**响应**：`200`

```json
{
  "enqueued": 2,
  "requeued": 0,
  "processed": 2,
  "scored": 2,
  "skipped": 0,
  "failed": 0,
  "remaining": 0,
  "outcomes": { "auto_pass": 1, "needs_review": 1, "low_value": 0 }
}
```

`outcomes` 只统计本轮新打完的三条去向，口径与 4.15 相同。

---

### 4.15.2 `GET /api/export/knowledge-pack`

只读导出当前用户的高价值内库资产，做成一份 Markdown。文件里有一块 JSON 元数据（`kind = "knowledge-pack"`，`readonly: true`，`billing: false`）。不写对象、内容、图谱或队列。

**权限**：`object:export`。

**查询参数**：

| 参数 | 说明 |
|------|------|
| `minLevel` | `S` / `A` / `B` / `C`，默认 `A`（含 S）。其他值 → 400 |
| `graphLabel` | 可选。有值，或环境里配置了 `LIGHTRAG_BASE_URL` 时，额外取该中心的 LightRAG 邻域。失败不让整包失败，元数据记 `lightrag.status = "unavailable"` |
| `graph` | `local` 时不请求 LightRAG，只保留库内「资产 → 来源作品」子图 |

正文用资产上已有的快照，没有快照再用描述，不回 RAGFlow 取原文。单包最多 200 条。不返回图谱节点的 `file_path`。响应是 JSON：`{ filename, markdown, metadata }`，由页面触发下载。不计费、不上架。

---

### 4.16 `POST /api/objects/{id}/review`

人工复核 60–74 分的资产：通过就进内库，拒绝就留在外库。

**权限**：`object:write`。

**路径参数**：`id` —— 资产 ULID。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `decision` | `"approve"` \| `"reject"` | **是** | 通过 / 拒绝；其他值 → 400（`details.allowed` 给出两个合法值） |
| `note` | string \| null | 否 | 复核备注，trim 后 ≤ 500 字；超长 → 400 |
| `expectedRevision` | 正整数 | 否 | 乐观锁版本号 |

行为：

- 只接受 `aiStatus = "needs_review"` 的资产，其他状态 → `409 CONFLICT`（`details.aiStatus` 给出当前值）。
- `approve`：同一事务写入内库、完成 5 维评估、`aiStatus = "approved"`。
- `reject`：`aiStatus = "rejected"`，留在外库等清理，不评估价值。
- 复核痕迹（决定、备注、时间、操作者）并进 `aiScoreDetail.review`，**不另建表**；审计写 `object.ai.review`。

**响应**：`200`，`{ "asset": { ... } }`（第 2 节完整对象）。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `decision` 缺失或取值非法；`note` 超 500 字；`expectedRevision` 非正整数；请求体不是 JSON 对象 |
| 401 / 403 | 未登录 / 缺 `object:write` |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `CONFLICT` | 不是资产；`aiStatus` 不是 `needs_review`；`expectedRevision` 不符 |

---

### 4.17 `POST /api/objects/{id}/value-assess`

对**内库**资产重做 5 维价值评估，只更新 `value*` 三列。

**权限**：`object:write`。

**路径参数**：`id` —— 内库资产 ULID。

**请求体**：无字段。

评估维度（各 1–5 分，按五维总分 5–25 定级）：

| 维度 key | 名称 | 1 分 | 5 分 |
|----------|------|------|------|
| `practice` | 实践验证强度 | 仅感觉有用 | 多次实践形成可复现方法论 |
| `reuse` | 复用频率 / 复利潜力 | 一次性 | 高频调用或能衍生新资产 |
| `transferability` | 可迁移性 | 只解决当前问题 | 可抽象为通用原则 |
| `uniqueness` | 独特性 / 稀缺性 | 公开常识 | 高度个人化、难以替代 |
| `timeliness` | 时效性 / 衰减速度 | 很快过时 | 长期有效 |

等级：总分 **≥21 S / ≥16 A / ≥11 B / 其余 C**。

**模型失败直接报错（500 `INTERNAL`），不静默降级**：用户点「重新评估」的预期是拿到新结果，把好资产悄悄判成 C 比明确失败更伤人；已有的 `value*` 保持不动。这与结算 / 复核 / 打分的兜底策略不同，后者保证硬规则不破，前者是用户显式要求的重算。

**响应**：`200`，`{ "asset": { ... } }`，`valueLevel` / `valueScores` / `valueAssessedAt` 已更新；审计写 `object.value.assess`。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 401 / 403 | 未登录 / 缺 `object:write` |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `CONFLICT` | 不是资产；资产在**外库**（外库请先打分，见 4.15） |
| 500 `INTERNAL` | 未绑定大模型、模型调用失败或返回内容无法解析 |

---

### 4.18 `POST /api/objects/{id}/use`

记录一次**有效调用**（ADR-030）。一次调用指用户在详情页停留 ≥ 8 秒、点「查看原文」、复制正文，或引用到新作品——前端在这些明确动作发生时上报，不按浏览量计。

**权限**：`object:write`。

**请求体**：

| 字段 | 取值 | 说明 |
|------|------|------|
| `kind` | `detail_dwell` \| `open_source` \| `copy` \| `reference` | 必填；其他值 → 400 |

**去重**：同一 `asset + kind + actor` 在 **1 小时内只计一次**。重复上报返回 `200` + `recorded: false`，`useCount` 不变——既不报错也不重复计数（前端刷新详情时可能连续触发）。

**副作用**：写一条 `asset_usage_events`，`useCount += 1`、`lastUsedAt = now`，审计 `object.use`；**只记调用、当场不改等级**。升降级由 `POST /api/admin/usage-review`（7.9）按 30 天窗口统一判定——这样同一资产不会因为一天点了几次就在 A / B 之间来回跳。

**响应**：`200`，`{ "object": { ... }, "recorded": true }`。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `kind` 缺失或非法 |
| 401 / 403 | 未登录 / 缺 `object:write` |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `CONFLICT` | 对象是作品（只有资产能记使用） |

---

### 4.19 `POST /api/objects/{id}/value-lock`

手动锁定 / 解锁资产的价值等级。锁定是给别人（和给模型）看的信号：这条资产重要，别被自动降级。

**权限**：`object:write`。

**请求体**：`{ "locked": true }` 或 `{ "locked": false }`，布尔值必填；其他类型 → 400。

**响应**：`200`，`{ "object": { ... } }`，`valueLevelLocked` 已更新；审计写 `object.value.lock`，`detail.locked` 是新的锁定状态。

**边界**：锁定只阻止**自动**升降级；用户主动点「重新评估」（4.17）仍可改等级，重评后锁定状态保持。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `locked` 不是布尔值 |
| 401 / 403 | 未登录 / 缺 `object:write` |
| 404 `NOT_FOUND` | 对象不存在 / 已删除 / 不属于当前用户 |
| 409 `CONFLICT` | 对象是作品 |

---

### 4.20 `GET /api/objects/{id}/value-history`

资产的价值评估历史，按评估时间倒序。回答「为什么从 B 变成 A」。

**权限**：`object:read`。

**查询参数**：`limit`，1–50 的整数，默认 20；越界或非数字 → 400。

**响应**：`200`，`{ "items": [...] }`，每项：

| 字段 | 说明 |
|------|------|
| `id` | 历史记录 id |
| `assessedAt` | 评估时间 |
| `assessedBy` | 操作者 `sub`；自动升降级记录的是触发那一轮复核的账号 |
| `trigger` | `create` \| `settle` \| `review` \| `manual_reassess` \| `auto_upgrade` \| `auto_downgrade` \| `migration` |
| `valueLevel` | 本次评估后的等级 |
| `valueScores` | 本次 5 维明细（含 `source`） |
| `prevLevel` | 前一个等级（首次为 `null`） |
| `reason` | 说明文案，自动调级会写清依据（如「93 天未使用…复用维度降至 1 分，B → C」） |

历史是 **append-only**：所有写 `value_*` 的路径先插一条历史再改主表，同一事务；不提供修改 / 删除接口。

**主要错误**：401 / 403 / 404（对象不存在或不属于当前用户）/ 400（`limit` 非法）。

---

### 4.21 `POST /api/objects/reassess`

批量重评内库资产：逐条重新跑 5 维模型评估，一条失败不影响其余条。

**权限**：`object:write`。

**请求体**（二选一，都不传则 400）：

```json
{ "ids": ["01J...", "01J..."] }
```

```json
{ "filter": { "level": "C", "source": "fallback" } }
```

- `ids`：显式列表，最多 50 条，超过 → 400。
- `filter.level`：`S` / `A` / `B` / `C`；`filter.source`：`model` / `fallback` / `rule` / `migration`（按 `valueScores.source` 筛，用来捞「模型挂了被判 C」的那批）；命中超过 50 条时只处理前 50 条。

**响应**：`200`，逐条结果：

```json
{
  "ok": [{ "id": "01J...", "title": "…", "valueLevel": "B" }],
  "failed": [{ "id": "01J...", "message": "模型调用失败" }]
}
```

失败写审计 `value.reassess_failed`，后台指标按这条计数（见 7.10）。批量重评会真实消耗模型额度。

**主要错误**：400（既没 `ids` 也没 `filter`、取值非法、`ids` 超过 50 条）/ 401 / 403。

---

## 5. 内容检索

### 5.1 `GET /api/search`

检索分**词法层**与**语义层**（ADR-024）：**词法层**在 SQLite 里对标题 / 描述 / 分类 / 标签做子串匹配，**语义层**在 RAGFlow 里召回正文片段，两者按对象合并。返回的永远是当前用户**未归档**的对象——归属、归档与库别过滤都在业务库完成，不能把 RAGFlow 的原始结果直接当接口响应。正文只存在于 RAGFlow，词法层搜不到正文，这是明确的产品边界。

**查询参数**：

| 参数 | 必填 | 取值 | 说明 |
|------|------|------|------|
| `q` | **是** | trim 后 1–200 字符 | 检索词；缺失、空白或超长 → 400；语法错误 → 400 `QUERY_SYNTAX` |
| `limit` | 否 | 1–50 的整数，**默认 10** | 返回条数上限；0、51、小数、非数字 → 400 |
| `library` | 否 | `internal` \| `external` | 只返回该库的对象；其他值 → 400（`details.allowed` 给出合法取值） |
| `threshold` | 否 | 0–1 的小数，**默认 0.2** | 相似度阈值，**只影响语义结果**；越界或非数字 → 400 |
| `mode` | 否 | `hybrid` \| `lexical` \| `semantic`，**默认 `hybrid`** | `lexical` 完全不碰 RAGFlow；`semantic` 保持改造前的纯语义输出；其他值 → 400（`details.allowed` 给出三项） |

**检索语法**（只作用于词法层，语义层收原文）：

| 写法 | 含义 |
|------|------|
| `复盘 模板` | 空格分隔 = AND，每条都要命中 |
| `AND` | AND 的同义词（大写） |
| `"每周回顾"` | 引号短语，整体匹配 |
| `title:x` / `标题:x` | 只在标题里找 |
| `desc:x` / `描述:x` | 只在描述里找 |
| `category:x` / `分类:x` | 只在分类名里找 |
| `tag:x` / `标签:x` | 只在标签名里找 |
| `-x` / `NOT x` | 排除；可带字段前缀，如 `-tag:模板` |
| `~` | 不支持操作符，按字面量匹配并在 `lexical.hint` 里提示一次 |
| `x:y`（未知前缀） | 当普通文本处理，不报错 |
| `OR` / `(` `)` | **不支持** → 400 `QUERY_SYNTAX`，`details.position` 是原文中的 0 基位置 |

归一化后不足 2 个字时返回 200 空结果，`lexical.hint = "至少输入 2 个字"`，**不做任何查询**。

**执行规则**：

- **词法层**：对 `title_norm` / `description_norm` / 分类名 / 标签名做 `instr()` 子串匹配，参数化 SQL，`%` 与 `_` 都是字面量。归一化只有一个实现（NFKC → 空白折叠 → trim → 小写），写入、回填、查询共用。
- **六级权重**：标题精确 100 → 标题包含 80（前缀再加 10）→ 分类精确 70 → 标签精确 65 → 分类或标签包含 50 → 描述 20；对象级去重，同分按 `updatedAt` 倒序、再按 id 升序。词法单次最多 500 条，取 `limit + 1` 判断 `truncated`。
- **语义层**：Dataset 解析与上传一致（`RAGFLOW_DATASET_ID` 优先，否则按 `RAGFLOW_DATASET_NAME`，默认 `pakp-content`）。找不到 dataset 不是错误，`semantic.status = "no_dataset"`。先按 `limit * 3`（上限 50）多召回，再用 `content_refs` 认回对象，过滤归属 / 归档 / 库别。语义分数 `30 + 15 × similarity`（30–45）。
- **超时与降级**：`hybrid` 下两层 `Promise.all` 并行，语义侧 3 秒硬截止。超时只回词法，`semantic.status = "timeout"`；RAGFlow 报错则为 `"unavailable"`。两种情况都是 200，不向前端抛错。
- **合并**：按对象 id 去重，同一对象只出一条，`source` 取 `both`，`score` 取两侧较高者，`chunkCount` 记该对象命中的语义片段数；排序按 `score` 倒序 → `updatedAt` 倒序 → id 升序。
- **`mode=semantic`**：保持改造前的 chunk 顺序与字段（不做对象级合并），只补新键，旧调用方不用改。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `question` | string | 回显 trim 后的查询词 |
| `mode` | `hybrid` \| `lexical` \| `semantic` | 实际执行的模式 |
| `total` | number | **合并去重后的对象数**（不是命中片段数；`mode=semantic` 下等于 `hits.length`） |
| `counts.lexical` / `semantic` / `merged` | number | 词法命中对象数 / 语义命中对象数 / 合并后对象数 |
| `lexical.total` | number | 词法层的命中总数（未按 `limit` 截断前） |
| `lexical.truncated` | boolean | 词法结果超过 500 条上限被截断 |
| `lexical.hint` | string \| null | 提示，如「至少输入 2 个字」「~ 按普通字符处理」 |
| `semantic.total` | number | 语义层过滤后的片段数 |
| `semantic.status` | `ok` \| `timeout` \| `unavailable` \| `no_dataset` \| `skipped` | `skipped` 表示 `mode=lexical` 未调用语义 |
| `semantic.thresholdApplied` | boolean | 本次是否应用了 `threshold` |
| `library` | `internal` \| `external` \| null | 回显库别过滤 |
| `hits[].source` | `lexical` \| `semantic` \| `both` | 命中来自哪一层 |
| `hits[].score` | number | 统一分数（词法 20–110，语义 30–45） |
| `hits[].matchedFields` | string[] | 词法命中的字段：`title` / `description` / `category` / `tag` |
| `hits[].highlightTerms` | string[] | 需要高亮的词；语义命中为空数组 |
| `hits[].chunkCount` | number | 该对象命中的语义片段数（`both` 时仍给出） |
| `hits[].chunkId` | string \| null | RAGFlow chunk id；纯词法命中为 `null` |
| `hits[].content` | string | 片段正文；纯词法命中为摘要（标题或描述） |
| `hits[].highlight` | string \| null | RAGFlow 返回的高亮片段；纯词法为 `null` |
| `hits[].similarity` | number \| null | 相似度 0–1；纯词法为 `null` |
| `hits[].documentId` / `documentName` / `refId` / `role` | — | 同改造前；纯词法命中均为 `null`，`refId` 可空时不能用 4.12 下载 |
| `hits[].object.id` / `type` / `title` / `library` / `status` / `category` / `tags` | — | 所属对象的关键字段；资产的 `status` 为 `null`、`category` 可为 `null` |

```json
{
  "question": "复盘",
  "mode": "hybrid",
  "total": 2,
  "counts": { "lexical": 2, "semantic": 1, "merged": 2 },
  "lexical": { "total": 2, "truncated": false, "hint": null },
  "semantic": { "total": 1, "status": "ok", "thresholdApplied": true },
  "library": null,
  "hits": [
    {
      "chunkId": "a1b2c3d4e5f6",
      "content": "固定五个问题，十五分钟完成一次周复盘",
      "highlight": null,
      "similarity": 0.42,
      "documentId": "9f3c1e7a2b4d4c8e",
      "documentName": "note.txt",
      "refId": "01JBREF0000000000000000000",
      "role": "primary",
      "source": "both",
      "score": 100,
      "matchedFields": ["title", "description", "tag"],
      "chunkCount": 1,
      "highlightTerms": ["复盘"],
      "object": {
        "id": "01JBDEMO000000000000000000",
        "type": "asset",
        "title": "复盘模板：每周回顾",
        "library": "internal",
        "status": null,
        "category": "article",
        "tags": ["复盘"]
      }
    },
    {
      "chunkId": null,
      "content": "从收集、整理到复用的完整流程，含每周复盘模板",
      "highlight": null,
      "similarity": null,
      "documentId": null,
      "documentName": null,
      "refId": null,
      "role": null,
      "source": "lexical",
      "score": 20,
      "matchedFields": ["description", "tag"],
      "chunkCount": 0,
      "highlightTerms": ["复盘"],
      "object": {
        "id": "01JBDEMO000000000000000001",
        "type": "asset",
        "title": "个人知识系统的搭建方法",
        "library": "internal",
        "status": null,
        "category": "article",
        "tags": ["复盘", "模板"]
      }
    }
  ]
}
```

实测（RAGFlow v0.20.5，本机，单文档单 chunk）：命中的相似度约 0.38–0.48；对象归档后再查同一关键词返回 0 条。语义挂起时 `semantic.status = "timeout"`，整体在 3.0 秒左右返回词法结果。1 万对象基准下词法 p95 7–12ms、预览 8 条 p95 4–6ms。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `q` 缺失 / 空白 / 超 200 字符；`limit` 非 1–50 整数；`library` 非法；`threshold` 不在 0–1；`mode` 不在三项内 |
| 400 `QUERY_SYNTAX` | 用了 `OR` 或括号、引号未闭合、`-` 后为空、`category:` 后为空等；`details.position` 是原文中的 0 基位置，`message` 说明原因 |
| 401 `UNAUTHORIZED` | 未登录 |
| 500 `INTERNAL` | `mode=semantic` 下缺 `RAGFLOW_BASE_URL` / `RAGFLOW_API_KEY` 或 RAGFlow 响应结构不符（`hybrid` 下这类错误只会降级为 `semantic.status = "unavailable"`，不会 500） |

> 空查询 `?q=` 是 400，不是「返回全部」。这与列表接口「空串等同未传」的约定不同，因为检索没有「不筛选」的语义。

---

## 6. 词表接口（分类与标签）

分类与标签已经**词表化**（ADR-016 / ADR-023）：分类在 `categories` 表（原 `work_formats`），标签在 `tags` + `object_tags` 两张表；`objects.categories` / `objects.tags` JSON 列与 `objects.format` 均已删除，换成指向 `categories(code)` 的 `objects.category_code` 外键。`GET /api/vocabulary` 是**唯一读取入口**——前端所有分类 chips、标签 chips、筛选与导出都从这里取，代码里不再保留分类名单常量。

- **读**（6.1）：登录即可，不限管理员。
- **写**（6.2–6.8）：维护动作（改名 / 排序 / 停用 / 删除 / 合并）需要词表权限——分类是 `vocabulary:category:write`、标签是 `vocabulary:tag:write`，默认只有 `owner` / `admin` 拥有（矩阵见 7.4）；分类与标签的**内联创建**（6.2、6.5）另向 `object:write` 开放，`editor` 也能在新建 / 编辑弹窗里「＋ 自定义」（ADR-019 / ADR-023）。
- **上限**：分类名称 1–12 字，标识 2–32 位小写字母 / 数字 / 连字符 / 下划线，启用分类最多 30 个；标签 1–20 字，每个对象最多 10 个，标签总数软上限 500。
- **旧地址**：`/api/vocabulary/formats*` 仍保留，但只做 **308** 跳到 `/api/vocabulary/categories*`；管理页 `/admin/vocabulary/formats` 同样 308 到 `/admin/vocabulary/categories`。
- **界面**：管理页 `/admin/vocabulary/categories`（分类）与 `/admin/vocabulary/tags`（标签）就是这套接口的前端，入口在第二列目录底部的「管理」分组（仅管理员可见）；操作方法见 [09_USER_GUIDE.md](09_USER_GUIDE.md) 4.2。

### 6.1 `GET /api/vocabulary`

读取全量词表，含使用次数。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `categories[].code` | string | 分类标识，主键；创建后不可改 |
| `categories[].label` | string | 展示名称，1–12 字 |
| `categories[].normalized` | string | 归一化键，与标签同一套规则；唯一 |
| `categories[].sortOrder` | number | 排序值，升序 |
| `categories[].state` | `active` \| `archived` | 停用（`archived`）不出现在新建 / 编辑面板，历史对象照常显示 |
| `categories[].isSystem` | boolean | 内置分类；`true` 时不能删除，只能改名、排序、停用 |
| `categories[].usage` | number | 引用它的未删除对象数（作品 + 资产） |
| `tags[].id` | string | 标签 ULID |
| `tags[].label` | string | 展示名称，保留首次创建时的写法（不做小写化） |
| `tags[].normalized` | string | 归一化键：全角转半角、连续空白压成一个、去首尾空白、小写；唯一 |
| `tags[].sortOrder` | number | 排序值，升序 |
| `tags[].usage` | number | 引用它的未删除对象数 |

排序：分类按 `sortOrder` 升序、同值按 `code`；标签按 `sortOrder` 升序、同值按 `label`。

使用次数**排除已软删除的对象**（对象是软删，外键不会级联清链接），所以 `usage = 0` 才是真的可以删。

```json
{
  "categories": [
    { "code": "article", "label": "文章", "normalized": "文章", "sortOrder": 10, "state": "active", "isSystem": true, "usage": 4 },
    { "code": "podcast", "label": "播客", "normalized": "播客", "sortOrder": 70, "state": "active", "isSystem": false, "usage": 0 },
    { "code": "uncategorized", "label": "未分类", "normalized": "未分类", "sortOrder": 999, "state": "active", "isSystem": true, "usage": 0 }
  ],
  "tags": [
    { "id": "01JBTAG000000000000000000", "label": "AI", "normalized": "ai", "sortOrder": 0, "usage": 2 }
  ]
}
```

**主要错误**：`401`。

---

### 6.2 `POST /api/vocabulary/categories`

新增分类，写入后全站立即可选（面板只显示 `active` 的分类）。命中同名启用项时可传 `reuseExisting: true` 直接复用（内联「＋ 自定义」走这条，返回 `200` 而不是 `201`）。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `label` | string | 是 | 1–12 字；先做 NFKC、空白压缩、去首尾空白再计数，超长或为空 → 400 |
| `code` | string | 否 | 2–32 位 `[a-z0-9_-]`，首字符必须是字母或数字；不传则从名称推导：能转出至少 2 位 ASCII slug 就用它（如「Podcast Show」→ `podcast-show`），转不出来（纯中文名）回退成 `c-` 加 8 位 ULID 片段；推导出的 code 已存在时自动追加 `-2`、`-3` |
| `reuseExisting` | boolean | 否 | 仅内联创建用：`true` 时命中同名启用分类直接返回已有项（`200`）；命中停用项仍报 `CATEGORY_ARCHIVED` |
| `sortOrder` | number | 否 | 不传取「现有最大排序值 + 10」 |

规则：

- 启用中的分类最多 **30** 个，到上限返回 400，`details.max` 为 30。
- 新建的分类一定是 `state = active`、`isSystem = false`。
- `code` 是不可变主键：写错只能删掉重建（删除见 6.4）。
- 同名判定按 `normalized`（NFKC、空白压缩、去首尾、小写）：命中启用项 → 409 `CATEGORY_EXISTS`（传 `reuseExisting: true` 则 200 复用）；命中停用项 → 409 `CATEGORY_ARCHIVED`，不会自动复活。

**响应**：`201`

```json
{ "code": "podcast", "label": "播客", "sortOrder": 70, "state": "active", "isSystem": false, "usage": 0 }
```

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | 请求体不是 JSON 对象；`label` 为空或超 12 字；`code` 格式非法；启用分类已达 30 个 |
| 401 `UNAUTHORIZED` | 未登录 |
| 409 `CATEGORY_EXISTS` | 同名分类已存在（未传 `reuseExisting`），或显式传入的 `code` 已存在 |
| 409 `CATEGORY_ARCHIVED` | 同名分类已停用；内联创建不自动复活 |

---

### 6.3 `PATCH /api/vocabulary/categories/{code}`

改名、排序、停用 / 恢复。`code` 是主键，不可修改。

**请求体**（至少给一个，全部可选）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `label` | string | 1–12 字 |
| `sortOrder` | number | **必须是整数**，小数或字符串 → 400 |
| `state` | `active` \| `archived` | `archived` 即停用 |
| `expectedUpdatedAt` | string | 乐观校验：与库中 `updatedAt` 不一致返回 409，`details.actualUpdatedAt` 给出当前值 |

规则：

- 停用（`archived`）后不出现在新建 / 编辑面板，历史对象照常显示原名称；恢复传 `active`。
- 内置的 `uncategorized`（未分类）**不能停用**，它同时是删除分类时的默认迁移目标。
- 至少要保留一个启用分类，停掉最后一个 → 409。
- 改名只改 `label`；`objects.category_code` 存的是 `code`，所以改名**不需要回写任何对象**，全站立即生效（列表、详情、导出、筛选同一份数据）。

**响应**：`200`，更新后的词表元素（含实时 `usage`）。

**主要错误**：`400`（`sortOrder` 非整数、`state` 取值非法、`label` 校验失败）、`401`、`403`（缺 `vocabulary:category:write`）、`404`（code 不存在，`details.code`）、`409`（`expectedUpdatedAt` 不一致；停用 `uncategorized`；这是最后一个启用分类）。

---

### 6.4 `DELETE /api/vocabulary/categories/{code}`

删除分类。被引用时必须先迁移，否则拒绝。

**查询参数**：

| 参数 | 必填 | 说明 |
|------|------|------|
| `migrateTo` | 否 | 目标分类 `code`；被引用时**必须**给，否则 409 |

规则：

- 内置分类（`isSystem = true`）**不能删除** → 409，只能改名或停用。
- 仍被引用（`usage > 0`）且没给 `migrateTo` → 409：`details.usage` 是引用数，`details.sample` 是前 5 个对象（`{ id, title }`）。
- 给了 `migrateTo` 时在**一个事务**里：把该分类下所有未删除对象的 `category_code` 改成目标分类、`revision + 1`、逐条入队 `sync_jobs(action = upsert)`，然后删除分类。迁移后这些对象的元数据会由 worker 推送到 RAGFlow。
- `migrateTo` 不能等于自身（400）；目标分类必须存在（404），且必须处于 `active`（409 `CATEGORY_ARCHIVED`）。
- 至少要留一个启用分类。

**响应**：`200`

```json
{ "deleted": "podcast", "migrated": 3, "migrateTo": "uncategorized" }
```

没有引用时 `migrated` 为 `0`，并且响应里**没有** `migrateTo` 字段。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `migrateTo` 等于被删的 code |
| 401 / 403 | 未登录 / 不是管理员 |
| 404 `NOT_FOUND` | `code` 不存在；`migrateTo` 指向的分类不存在 |
| 409 `CONFLICT` | 内置分类；有引用却没给 `migrateTo`（`details.usage` / `details.sample`）；删掉后没有启用分类；`migrateTo` 指向已停用分类（`CATEGORY_ARCHIVED`） |

---

### 6.5 `POST /api/vocabulary/tags`

新增标签。按归一化键命中已有标签时**直接复用，不报错也不产生重复记录**。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `label` | string | 是 | 1–20 字；全角转半角、连续空白压成一个、去首尾空白后计数 |

规则：

- 归一化键 = 上述展示文本再转小写，因此 `ＴＯＯＬ`、`Tool`、` tool ` 是同一条标签，命中后返回**已有那条**（保留首次写法）。
- 标签总数超过 **500**（软上限）时仍然创建成功，响应体多一个 `warning` 字段提示合并同义标签。
- 加新标签**只能**走这个接口：对象写入时 `tags` 只接受已有标签，未知标签返回 400 `TAG_NOT_FOUND`（见 4.2、4.4）。`object:write` 即可调用（内联创建，不必是管理员），界面上的「＋ 自定义」走的就是这条。

**响应**：`201`（复用已有标签也是 201）

```json
{ "id": "01JBTAG000000000000000000", "label": "AI", "normalized": "ai", "sortOrder": 0, "usage": 0 }
```

**主要错误**：`400`（请求体不是 JSON 对象、`label` 缺失 / 为空 / 超 20 字）、`401`、`403`。

---

### 6.6 `PATCH /api/vocabulary/tags/{id}`

标签改名。只接受 `label`，`sortOrder` 目前没有写入路径。

规则：

- 只改 `tags` 表一行；`object_tags` 存的是 `tag_id`，所以改名是 O(1)，详情、列表、导出、筛选四处同时变化，不需要回写对象。
- 归一化后与**另一条**标签同名 → 409，`details.normalized` 与 `details.existing`（`{ id, label }`）给出撞车的那条；这种情况应改用合并（6.8），而不是硬改名。

**请求体**：`{ "label": "人工智能" }`（1–20 字，必填）

**响应**：`200`，更新后的标签元素（含实时 `usage`）。

**主要错误**：`400`（`label` 缺失或超长）、`401`、`403`、`404`（标签不存在，`details.id`）、`409`（归一化后与已有标签重名）。

---

### 6.7 `DELETE /api/vocabulary/tags/{id}`

删除标签。默认**只拒绝，不动对象**；显式要求才会连对象上的标签一起摘掉。

**请求体**（可选）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `removeFromObjects` | boolean | 必须是字面量 `true` 才生效；缺省或 `false` 走拒绝路径 |

规则：

- 仍被引用且没给 `removeFromObjects: true` → 409，`details.usage` 是引用它的未删除对象数，提示改用合并。
- `removeFromObjects: true` → 同一事务里删除该标签的全部 `object_tags` 链接，再删标签；这些对象会**失去这个标签**，且没有撤销接口。
- 请求体不是合法 JSON 时按「没带参数」处理（不会因此报 400）。

**响应**：`200`

```json
{ "deleted": "01JBTAG000000000000000000", "removedFrom": 3 }
```

拒绝路径走不到这里；`removeFromObjects: true` 时 `removedFrom` 是被摘掉链接的对象数，否则为 `0`（仅无引用时才会删成功）。

**主要错误**：`401`、`403`、`404`（标签不存在）、`409`（仍被引用且未显式要求一并移除）。

---

### 6.8 `POST /api/vocabulary/tags/{id}/merge`

合并标签：把源标签（路径里的 `{id}`）的全部引用改到目标标签，再删源标签。

**请求体**（`targetId` 与 `targetLabel` 二选一）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `targetId` | string | 目标标签 id |
| `targetLabel` | string | 目标标签名称；按归一化键查找 |

规则：

- 目标必须已存在：`targetId` 查不到或 `targetLabel` 归一化后没有对应标签 → 400「合并目标不存在」。合并**不会**顺手创建新标签，要新建目标请先调 6.5。
- 目标不能是源标签自己 → 400。
- 链接写入用 `ON CONFLICT DO NOTHING`：某个对象同时挂了两个标签时只保留一条，不会因为主键冲突中断整次合并。
- 整个「补链接 → 删源链接 → 删源标签」在一个事务里完成。

**响应**：`200`，合并后的**目标标签**元素，`usage` 是合并后的新计数

```json
{ "id": "01JBTAGAI0000000000000000", "label": "AI", "normalized": "ai", "sortOrder": 0, "usage": 5 }
```

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | 请求体不是 JSON 对象；没给 `targetId` / `targetLabel`；目标不存在；目标是自己 |
| 401 / 403 | 未登录 / 不是管理员 |
| 404 `NOT_FOUND` | 源标签不存在，`details.id` |

---

### 6.9 旧地址 `/api/vocabulary/formats*`（308 兼容跳转）

ADR-023 把「作品形态」改名为「分类」，接口路径一并从 `/api/vocabulary/formats` 改为 `/api/vocabulary/categories`。**旧地址仍然存在，但不承载任何业务逻辑**——没有独立的请求体校验、没有独立权限，只是把请求原样转给新地址：

| 旧路径 | 跳到 | 接受的方法 | 状态 |
|--------|------|-----------|------|
| `/api/vocabulary/formats` | `/api/vocabulary/categories` | GET / POST / PATCH / DELETE / PUT | 308 |
| `/api/vocabulary/formats/{code}` | `/api/vocabulary/categories/{code}` | GET / POST / PATCH / DELETE / PUT | 308 |

- 308（Permanent Redirect）按 RFC 7538 保留原方法与请求体，查询串原样带过去；`/api/vocabulary/formats/abc?x=1` 跳到 `/api/vocabulary/categories/abc?x=1`。
- 跳转前不做鉴权：未登录调用旧地址会先拿到 308，随后新地址返回 401。想看权限 / 校验错误，请看 6.2–6.8。
- 页面对应关系：`/admin/vocabulary/formats` 同样 308 到 `/admin/vocabulary/categories`。
- **新代码请直接调用 `/api/vocabulary/categories*`**。这两个旧路径是给尚未升级的调用方留的一个版本窗口，不要在上面继续开发。
- 页面源码里这两个 route 文件只导出跳转函数（`src/app/api/vocabulary/formats/route.ts`、`.../[code]/route.ts`），method × path 上是 10 个组合，但对调用方而言只是 2 条跳转入口，所以第 3 节不把它们计入 43 条能力数。

---

## 7. 系统接口

### 7.1 `GET /api/health`

健康检查，无需登录，**不使用**统一错误信封（保持原有形状，便于探活脚本）。

**响应**：`200`

```json
{
  "status": "ok",
  "service": "personal-asset-knowledge-platform",
  "timestamp": "2026-11-11T06:00:00.000Z",
  "authMode": "mock"
}
```

`authMode` 是当前生效的身份模式（`mock` / `logto` / `disabled`），用于一眼看出是否误把 `mock` 当生产部署（ADR-019 风险 A6）。

该接口不检查数据库与外部依赖（RAGFlow / Logto）可达性，只表示 Next.js 进程可响应。

### 7.2 `POST /api/sync/run`

手动触发**一轮** outbox 投递：认领已到期的 `sync_jobs` 并调用 RAGFlow。后台 worker 跑的是同一段逻辑（`runSyncOnce`），这个端点用于排障、脚本化或想立刻生效时手动催一次。

**权限**：需要 `content:sync`（ADR-019 矩阵里 `owner` / `admin` 拥有，`editor` / `viewer` 没有），否则 `403 FORBIDDEN`；`AUTH_MODE=mock` 的固定身份是 `owner`，本地开发可直接调用。

**请求体**：无（传了也不读）。

**执行规则**：

- 单次最多认领 **20** 条任务；`running` 超过 5 分钟视为租约过期，可被重新认领。
- `upsert`：按 `content_key` 认回文档，用对象**当前**的 `library` / `archived` / `format` / `source` 整体重写 `meta_fields`，成功后引用标 `synced` 并写 `lastSyncedAt`。对象已软删除时该任务直接完成（目标不存在）。
- `delete`：删除该对象在 RAGFlow 的全部文档，再软删本地引用；RAGFlow 返回 404 视为已达成目标。
- 失败的任务回到 `pending` 按指数退避重试，达到上限置 `failed`；**失败不影响 HTTP 状态**——端点仍返回 200，失败明细在 `errors` 里。
- **不按调用者归属过滤**：队列里属于任何对象（含其他 `ownerSub`）的到期任务都会被处理，worker 以系统身份运行；因此端点要求 `content:sync` 权限。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `claimed` | number | 本轮认领的任务数 |
| `done` | number | 成功完成数 |
| `failed` | number | 失败数（已按退避安排重试） |
| `errors` | array | 失败明细：`jobId`、`ownerType`、`ownerId`、`action`、`message` |

```json
{
  "claimed": 2,
  "done": 1,
  "failed": 1,
  "errors": [
    {
      "jobId": "01JBJOB0000000000000000000",
      "ownerType": "work",
      "ownerId": "01JBDEMO000000000000000000",
      "action": "upsert",
      "message": "RAGFlow PUT /api/v1/datasets/{id}/documents/{doc_id} 返回 HTTP 502"
    }
  ]
}
```

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 401 `UNAUTHORIZED` | 未登录 |
| 403 `FORBIDDEN` | 缺少 `content:sync` 权限（ADR-019），`details.permission = "content:sync"` |
| 500 `INTERNAL` | 缺 `RAGFLOW_BASE_URL` / `RAGFLOW_API_KEY`（构造客户端时即失败，此时一条任务也不会被认领） |

> `errors` 里的 `message` 来自 RAGFlow 的错误响应，属于外部系统文案，**不要**把它当作稳定字段解析。

**后台 worker（不是 HTTP 接口，但影响可观察行为）**：

| 项 | 行为 |
|----|------|
| 启动方式 | `src/instrumentation.ts` 在 Node 运行时调用 `startSyncWorker()` |
| 启动条件 | 必须同时配置 `RAGFLOW_BASE_URL` 与 `RAGFLOW_API_KEY`；`SYNC_WORKER_ENABLED=false` 显式关闭 |
| 间隔 | `SYNC_WORKER_INTERVAL_MS`，默认 30000 ms；小于 5000 按默认值处理。该间隔同时驱动 outbox 投递与解析轮询 |
| 每轮做什么 | 先跑一轮 outbox 投递（最多 20 条），再跑一轮解析状态轮询（最多 50 条，见 7.3）；两段互不影响 |
| 并发保护 | 进程内用标志位避免重入；多进程部署各自认领，靠 `claimJobs` 的原子认领保证同一任务不被处理两次 |

---

### 7.3 `POST /api/parse/run`

手动推进**一轮**解析状态轮询：把 RAGFlow 的文档解析进度回写到 `content_refs.parse_status`。后台 worker 每轮跑的是同一段逻辑（`pollParsingOnce`），这个端点用于排障或想让状态立刻更新时手动催一次。

**权限**：需要 `content:parse`，规则同 7.2（ADR-019）。

**请求体**：无（传了也不读）。

**执行规则**：

- 每轮最多检查 **50** 条引用：`parseStatus` 为 `pending` 或 `running`、且未软删除的，按 `updatedAt` 正序取前 50 条。
- 按 `datasetId` 分组，逐组调用 `GET /api/v1/datasets/{id}/documents?page=&page_size=`（`page_size` 默认 100，每组最多翻 50 页），建立 `documentId → 文档` 索引。
- 状态映射：

| RAGFlow `run` | 应用侧动作 | 计入结果 |
|---------------|-----------|----------|
| `UNSTART` | 补触发一次解析（`POST /chunks`） | `started` |
| `RUNNING` / `SCHEDULE` | 引用置 `running`，清空 `parseError` | `running` |
| `DONE` | 引用置 `succeeded`，清空 `parseError` | `succeeded` |
| `FAIL` / `CANCEL` | 引用置 `failed`，`parseError` 取 `progress_msg` 最后一行（最多 1000 字符）；`CANCEL` 不计入 `errors` | `failed` |
| 文档不存在 | 引用置 `failed`，`parseError` 为「RAGFlow 文档不存在（可能已被删除）」 | `failed`，同时进 `errors` |
| 其他未知值 | 不改状态 | 进 `errors` |

- **单条失败不拖垮整轮**：某个 dataset 的文档列表请求失败时，该组的引用只进 `errors`、状态不变，其他组照常处理，接口仍返回 200。
- **不按调用者归属过滤**：与其他引用一样，轮询会处理队列中任何 `ownerSub` 的引用，以系统身份运行；因此端点要求 `content:parse` 权限。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `checked` | number | 本轮取到的引用数（≤ 50） |
| `started` | number | 本轮补触发解析的文档数 |
| `running` | number | RAGFlow 侧仍在解析的数 |
| `succeeded` | number | 本轮确认为解析成功的数 |
| `failed` | number | 失败数（含文档不存在） |
| `errors` | array | 失败明细：`refId`、`documentId`、`message` |

```json
{
  "checked": 2,
  "started": 0,
  "running": 1,
  "succeeded": 1,
  "failed": 0,
  "errors": []
}
```

没有待处理的引用时返回全 0 且 `errors: []`，不报错。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 401 `UNAUTHORIZED` | 未登录 |
| 403 `FORBIDDEN` | 缺少 `content:parse` 权限（ADR-019），`details.permission = "content:parse"` |
| 500 `INTERNAL` | 缺 `RAGFLOW_BASE_URL` / `RAGFLOW_API_KEY`（仅在本轮确实有待处理引用、需要构造客户端时才触发；没有待处理引用时正常返回全 0） |

> 实测（RAGFlow v0.20.5，本机）：上传后引用立即为 `running`，约 9–12 秒后解析完成，下一轮轮询回写 `succeeded`，文档 `chunk_count = 1`。

---

### 7.4 权限矩阵（管理员接口的判定依据）

授权模型见 ADR-019：15 项权限、4 个系统角色，唯一强制层是 `src/server/authz.ts` 的 `requirePermission()`。管理员接口的权限如下：

| 方法 | 路径 | 需要的权限 | 默认拥有该权限的角色 | 详见 |
|------|------|-----------|--------------------|------|
| GET | `/api/admin/users` | `user:read` | owner、admin | 7.5 |
| PATCH | `/api/admin/users/{id}` | `user:write` | **仅 owner** | 7.6 |
| GET | `/api/admin/roles` | `user:read` | owner、admin | 7.7 |
| GET | `/api/admin/audit` | `audit:read` | owner、admin | 7.8 |

完整矩阵（与 `ROLE_PERMISSIONS` 逐格一致）：

| 权限 | 说明 | owner | admin | editor | viewer |
|------|------|:-:|:-:|:-:|:-:|
| `object:read` | 看列表 / 详情 / 正文 / 检索 | ✓ | ✓ | ✓ | ✓ |
| `object:write` | 新建、编辑、归档、库别迁移、写正文 | ✓ | ✓ | ✓ | |
| `object:delete` | 删除对象（软删） | ✓ | ✓ | | |
| `object:export` | 导出 Markdown | ✓ | ✓ | | |
| `vocabulary:category:write` | 分类词表维护（第 6 节） | ✓ | ✓ | | |
| `vocabulary:tag:write` | 标签词表维护（第 6 节） | ✓ | ✓ | | |
| `content:sync` | 手动同步队列（7.2） | ✓ | ✓ | | |
| `content:parse` | 推进解析状态（7.3） | ✓ | ✓ | | |
| `system:read` | 查看运行时信息 | ✓ | ✓ | | |
| `audit:read` | 查看审计日志（7.8） | ✓ | ✓ | | |
| `user:read` | 查看用户与角色（7.5、7.7） | ✓ | ✓ | | |
| `user:write` | 改用户角色与状态（7.6） | ✓ | | | |
| `role:write` | 修改角色定义（预留，v1 无写入接口） | ✓ | | | |
| `settings:read` | 查看大模型配置（8.1）、价值兜底指标（7.10） | ✓ | ✓ | | |
| `settings:write` | 修改 / 测试 / 应用大模型配置（8.2–8.4）、跑使用度复核（7.9） | ✓ | ✓ | | |

要点：

- 多角色取**并集**：表结构允许一个账号挂多个角色，v1 每人一个。
- 权限来自库表（`roles` / `role_permissions` / `permissions`），代码常量只用于启动期一致性校验；两边不一致时进程拒绝启动，不会带着「代码有、库里没有」的判定空洞运行。
- 角色 key 只有四个系统角色（`owner` / `admin` / `editor` / `viewer`），不可自定义；`role:write` 存在但**没有**任何写入路径。
- 被停用（`state = disabled`）的账号权限为空：任何需要权限的接口返回 `403 FORBIDDEN`（不是 401——身份仍在，只是没有权限）。
- 每次 403 都会写一条审计：`action = "authz.denied"`、`result = "denied"`、`targetId` 为缺失的权限键。这条写入失败只打应用日志，**不改变**拒绝结果。

---

### 7.5 `GET /api/admin/users`

后台账号列表。账号在**首次登录时**自动落库（`users` 表），没有「新建用户」「删除用户」接口——停用是唯一的移除方式。

**权限**：`user:read`。

**查询参数**：

| 参数 | 必填 | 说明 |
|------|------|------|
| `query` | 否 | 模糊匹配 `sub` / 显示名 / 邮箱，大小写不敏感；空串等同未传 |
| `state` | 否 | `active` \| `disabled`；其他取值 400 |

**响应**：`200`，`{ "items": [...] }`，按 `createdAt` 升序（先注册的在前）。

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 本地用户 ULID，**不是** Logto `sub` |
| `sub` | string | Logto 身份标识，唯一 |
| `displayName` | string | 显示名，登录时按 Logto 返回刷新 |
| `email` | string \| null | Logto 未提供时为 `null` |
| `state` | `active` \| `disabled` | 停用后权限为空 |
| `roles` | string[] | 角色 key，已排序 |
| `createdAt` | string | 首次落库时间，UTC ISO-8601 |
| `lastSeenAt` | string | 最近一次取会话的时间 |
| `objects` | number | 归属该账号的**未删除**对象数（按 `owner_sub` 统计） |

```json
{
  "items": [
    {
      "id": "01JBUSER000000000000000000",
      "sub": "pakp_test",
      "displayName": "林默",
      "email": null,
      "state": "active",
      "roles": ["owner"],
      "createdAt": "2026-11-11T06:00:00.000Z",
      "lastSeenAt": "2026-11-13T04:20:00.000Z",
      "objects": 12
    }
  ]
}
```

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `state` 取值非法（`details.field = "state"`） |
| 401 `UNAUTHORIZED` | 未登录 |
| 403 `FORBIDDEN` | 缺 `user:read` |
| 500 `INTERNAL` | 数据库异常 |

---

### 7.6 `PATCH /api/admin/users/{id}`

改角色、停用 / 恢复账号、改身份标识。三个字段全部可选，但**至少给一个**。

**权限**：

- `user:write` ——默认只有 `owner` 拥有；`admin` 角色**没有**这个权限，调用返回 403（提示「只有所有者可以修改账号」）。
- 改 `sub` 时还额外要求 `role:write`（同样只有 `owner`）；缺了返回 403，`details.field = "sub"`。

**路径参数**：`id` 是本地用户 ULID（7.5 响应里的 `id`），不是 `sub`。

**请求体**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `roles` | string[] | 角色 key 数组；会去重；含未知角色 → 400，`details.role` 指出是哪个。传空数组表示收回全部角色 |
| `state` | `active` \| `disabled` | 停用 / 恢复 |
| `sub` | string | 改身份标识；空串或全空白 → 400；与别的用户重复 → 409 |

**执行规则**：

- 一个事务里完成：更新 `users` 行 → 重写 `user_roles` → 写审计，任一步失败整体回滚。
- 只给**实际变化**的字段写审计：`user.roles.update`（`detail.from` / `detail.to`）、`user.state.update`（`detail.from` / `detail.to`）、`user.sub.update`（同上）。`roles` 传入相同集合视为无变化，不写审计。
- **不能移除或停用最后一个 active owner**：若该用户当前是 active owner，而变更后不再是（角色里去掉 `owner` 或 `state` 改为 `disabled`），且没有其他 active owner → `422 CONSTRAINT_VIOLATION`，`details.reason = "LAST_OWNER"`，事务回滚。
  - 恢复通道：`ADMIN_SUBS` 逃生舱（库里没有 active owner 时白名单重新生效），或离线执行 `npm run admin:grant -- <sub> owner`。两者都写审计。
- 改 `sub` 只改本地 `users.sub`，不影响 Logto 侧的账号；下一次登录必须使用新的 `sub` 才对得上。

**响应**：`200`，返回改动后的**完整用户对象**（字段同 7.5 的列表项，含实时 `objects` 计数）。

```json
{
  "id": "01JBUSER000000000000000000",
  "sub": "pakp_test",
  "displayName": "林默",
  "email": null,
  "state": "disabled",
  "roles": ["viewer"],
  "createdAt": "2026-11-11T06:00:00.000Z",
  "lastSeenAt": "2026-11-13T04:20:00.000Z",
  "objects": 12
}
```

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | 请求体不是 JSON 对象；三个字段都没给（「没有可修改的字段」）；`roles` 不是字符串数组或含未知角色；`state` 取值非法；`sub` 为空 |
| 401 `UNAUTHORIZED` | 未登录 |
| 403 `FORBIDDEN` | 缺 `user:write`（`owner` 以外的所有角色）；或改 `sub` 时缺 `role:write`（`details.field = "sub"`） |
| 404 `NOT_FOUND` | `id` 对应用户不存在（`details.id`） |
| 409 `CONFLICT` | `sub` 已被其他用户占用（`details.field = "sub"`） |
| 422 `CONSTRAINT_VIOLATION` | 移除 / 停用最后一个 active owner（`details.reason = "LAST_OWNER"`） |

> 403 的提示文案由调用方权限决定：缺 `user:write` 时是「只有所有者可以修改账号」；内层服务对改 `sub` 再判一次 `role:write` 时是「只有所有者可以修改账号标识」。两者都是 403，不要按 `message` 分支，按 `details.permission` / `details.field` 判断。

---

### 7.7 `GET /api/admin/roles`

角色 × 权限矩阵，**只读**。权限目录随响应一起返回，不单开 `/api/admin/permissions`。

**权限**：`user:read`（注意不是 `role:write`——查看矩阵与修改角色是两件事）。

**请求参数**：无。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `items[]` | array | 角色目录，按 `sortOrder` 升序 |
| `items[].key` | string | `owner` / `admin` / `editor` / `viewer` |
| `items[].label` | string | 中文名（所有者 / 管理员 / 编辑 / 只读） |
| `items[].isSystem` | boolean | v1 恒为 `true`（角色不可自定义） |
| `items[].sortOrder` | number | 排序值 |
| `items[].permissions` | string[] | 该角色的权限 key，**不保证顺序** |
| `permissions[]` | array | 权限目录，每项含 `key`、`label`、`groupKey`、`sortOrder` |

```json
{
  "items": [
    { "key": "owner", "label": "所有者", "isSystem": true, "sortOrder": 10, "permissions": ["object:read", "object:write", "object:delete", "object:export", "vocabulary:category:write", "vocabulary:tag:write", "content:sync", "content:parse", "system:read", "audit:read", "user:read", "user:write", "role:write"] },
    { "key": "viewer", "label": "只读", "isSystem": true, "sortOrder": 40, "permissions": ["object:read"] }
  ],
  "permissions": [
    { "key": "object:read", "label": "查看内容", "groupKey": "内容", "sortOrder": 10 }
  ]
}
```

（示例有删节：真实响应返回全部 4 个角色与 15 项权限。）

**主要错误**：`401`、`403`（缺 `user:read`）、`500`。

---

### 7.8 `GET /api/admin/audit`

审计日志，游标分页。审计与业务写在同一事务里落库（审计写入失败即业务回滚），所以这里看到的每条 `ok` 记录都对应一次已提交的写操作。

**权限**：`audit:read`。

**查询参数**：

| 参数 | 必填 | 说明 |
|------|------|------|
| `action` | 否 | 精确匹配动作名，取值见下方清单；未知动作名不报错，只返回空列表 |
| `result` | 否 | `ok` \| `error` \| `denied`；其他取值 400 |
| `actor` | 否 | 操作者 `sub`，精确匹配 |
| `from` | 否 | 起始时间（含），字符串比较，传 UTC ISO-8601 即可 |
| `to` | 否 | 结束时间（含），同上 |
| `limit` | 否 | 1–200 的整数，默认 50；小数、越界 → 400 |
| `cursor` | 否 | 上一页的 `nextCursor`；**解码失败时静默忽略**，从第一页重新开始（不返回 400） |

动作名全量清单（`AUDIT_ACTIONS`）：

`object.delete`、`object.archive`、`object.unarchive`、`object.library.change`、`vocabulary.category.create`、`vocabulary.category.update`、`vocabulary.category.delete`、`vocabulary.tag.create`、`vocabulary.tag.update`、`vocabulary.tag.delete`、`vocabulary.tag.merge`、`content.sync.run`、`content.parse.run`、`user.roles.update`、`user.state.update`、`user.sub.update`、`user.bootstrap`、`authz.denied`。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `items[]` | array | 审计行，按 `createdAt` 降序、同值按 `id` 降序 |
| `items[].id` | string | ULID |
| `items[].actorSub` | string | 操作者 `sub` 快照；CLI 恢复为 `cli:admin-grant` |
| `items[].actorUserId` | string \| null | 本地用户 id；用户已删除或 CLI 操作时为 `null`（审计不级联删除） |
| `items[].action` | string | 动作名 |
| `items[].targetType` | string \| null | 目标类型：`object`、`user`、`category`、`tag`、`permission` 等 |
| `items[].targetId` | string \| null | 目标 id；403 记录里是缺失的权限键 |
| `items[].detail` | string \| null | **JSON 字符串**，不是对象；需要自己 `JSON.parse` |
| `items[].result` | `ok` \| `error` \| `denied` | `denied` 专指 403 拒绝 |
| `items[].createdAt` | string | UTC ISO-8601 |
| `nextCursor` | string \| null | 下一页游标；没有更多时为 `null` |

```json
{
  "items": [
    {
      "id": "01JBAUD0000000000000000000",
      "actorSub": "pakp_test",
      "actorUserId": "01JBUSER000000000000000000",
      "action": "user.state.update",
      "targetType": "user",
      "targetId": "01JBUSER000000000000000000",
      "detail": "{\"from\":\"active\",\"to\":\"disabled\"}",
      "result": "ok",
      "createdAt": "2026-11-13T04:35:00.000Z"
    }
  ],
  "nextCursor": "MjAyNi0xMS0xM1QwNDozNTowMC4wMDBafDAxSkJBVUQwMDAwMDAwMDAwMDAwMDAwMDAw"
}
```

- 游标不透明：不要解析、不要自己拼；翻页期间有新写入也不会重复或漏行（不是 offset 分页）。
- 审计**只增不删**：没有自动清理，也没有归档脚本（ADR-019 只是约定了「10 万行阈值 + 按 `created_at` 归档到 `data/audit-YYYY-MM.jsonl`」，代码里尚未实现）。
- 只有读取接口：没有删除、也没有导出（CSV / JSONL）接口或页面按钮。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | `result` 取值非法（`details.field = "result"`）；`limit` 不是 1–200 的整数（`details.field = "limit"`） |
| 401 `UNAUTHORIZED` | 未登录 |
| 403 `FORBIDDEN` | 缺 `audit:read` |
| 500 `INTERNAL` | 数据库异常 |

---

### 7.9 `POST /api/admin/usage-review`

按使用度跑一轮自动升降级（ADR-030）。遍历当前账号的内库资产，按「近 30 天调用次数」与「闲置天数」判定是否调级。

**权限**：`settings:write`（会批量改价值等级，属于系统级操作；不新开权限项）。

**请求体**：无字段。

**规则**（全部在 `src/domain/value.ts`，此处只描述结果）：

- **降级优先**：闲置 >90 天，或 90 天窗口里有 60 天零调用 → 降一级。
- **升级**：近 30 天 ≥5 次调用且最近调用在 30 天内 → 升一级。
- **约束**：单次最多动一级；S 封顶、C 兜底；同一资产 24 小时内只自动调整一次；`valueLevelLocked` 的资产直接跳过；调级只替换复用维度后按原阈值重算，不出现「只改等级」。降级时若复用维度单独下调跨不过 5 分档差，会从当前最高分维度继续逐点下调直到真正降一级（`valueScores.source = "rule"`，实际变化以历史里的 `prev_scores` 为准）。
- 每次调级先写 `value_assessment_history`（`trigger = auto_upgrade | auto_downgrade`）再改主表。

**响应**：`200`：

```json
{
  "scanned": 24,
  "adjusted": 2,
  "skippedLocked": 1,
  "failed": [{ "id": "01J...", "title": "…", "message": "…" }],
  "items": [
    { "id": "01J...", "title": "…", "from": "B", "to": "C", "trigger": "auto_downgrade", "reason": "93 天未使用…" }
  ]
}
```

逐条独立提交，一条失败不影响其他条。当前**没有后台定时任务**，只能手动触发；重复执行由 24 小时节流兜底。

**主要错误**：401 / 403（缺 `settings:write`）/ 500。

---

### 7.10 `GET /api/admin/value-metrics`

价值兜底与分布指标：一眼看出「模型是不是又挂了」。

**权限**：`settings:read`。

**响应**：`200`：

| 字段 | 说明 |
|------|------|
| `fallbackToday` | 今天（UTC 零点起）因模型失败走确定性兜底的次数（审计 `value.fallback`） |
| `fallback7d` | 近 7 天的兜底次数 |
| `reassessFailed7d` | 近 7 天重评失败次数（审计 `value.reassess_failed`） |
| `levelDistribution` | 当前账号内库资产的 `{ S, A, B, C }` 条数 |

**主要错误**：401 / 403（缺 `settings:read`）。

---

### 7.11 需求主题（ADR-054）

只记题目。不记评论者。未审核的条目不能当成确认需求。

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/demand-topics?status=pending\|approved\|rejected\|all` | `system:read` | 列出题目。默认待审核 |
| POST | `/api/admin/demand-topics` | `settings:write` | 自己补一条。正文 `{ topicText, sourceUrl?, sourceTopicId? }`。成功 201 |
| POST | `/api/admin/demand-topics/{id}` | `settings:write` | `{ status: "approved" \| "rejected" }`。只有待审核能改，否则 409 |
| POST | `/api/admin/demand-topics/collect` | `settings:write` | 马上收一轮。没配密钥时 200，渠道状态是跳过，不是 500 |

成功的题目对象只有：`id`、`topicText`、`channel`（`manual` / `douyin` / `x` / `lead`）、`sourceUrl`、`sourceTopicId`、`status`、`collectedAt`、`reviewedAt`。

2026-12-04：上面四条使方法×路径由 67 增至 71，JSON 路由文件由 56 增至 59，`route.ts` 由 58 增至 61。

### 7.12 生成知识包、闲鱼上架与收入（ADR-055～ADR-058）

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/generated-packs` | `system:read` | 当前账号生成过的知识包 |
| POST | `/api/admin/demand-topics/{id}/generate` | `settings:write` | 从已通过题目生成；未通过返回 409 |
| GET | `/api/admin/generated-packs/{id}/export` | `object:export` | 返回 `{ filename, markdown, generated: true }` |
| POST | `/api/admin/generated-packs/{id}/list` | `settings:write` | 正文 `{ priceFen }`；配置不全时仍 201，状态 `skipped` |
| GET | `/api/admin/commerce/listings` | `system:read` | 上架记录与交付链接 |
| GET | `/api/commerce/delivery/{token}` | 随机 token | 公开下载；只放行 `listed` / `delisted` |
| GET | `/api/admin/revenue` | `system:read` | `{ summary, entries }`，只含闲鱼收入 |
| POST | `/api/admin/revenue` | `settings:write` | `{ entryDate?, amountFen, listingId?, externalOrderId?, note? }` |
| GET | `/api/admin/delivery` | `system:read` | `{ channels, mediums, costs, analysis }`；渠道是声明式登记，不发请求 |
| GET | `/api/admin/delivery/costs` | `system:read` | 经营开支列表（ADR-066） |
| POST | `/api/admin/delivery/costs` | `settings:write` | `{ spentAt?, category, label, amountFen, note? }` |
| DELETE | `/api/admin/delivery/costs/{id}` | `settings:write` | 只删自己名下的记录 |
| POST | `/api/admin/generated-packs/{id}/promote` | `object:write` | `{ packId, objectId, title }`；已入过库返回 409 |
| POST | `/api/admin/delivery/orders/sync` | `settings:write` | `{ skipped, reason, fetched, created, duplicated, rejected, attributed, pending, unmatched, createdOrders }`；新订单会按商品 ID / 标题尝试归因到 listing |
| GET | `/api/admin/listing-assets` | `system:read` | `{ rows, assetTotals, onSale: { ok, reason }, orderWindow }`；在售列表读不到时 `ok=false` 并给原因 |
| POST | `/api/admin/listing-assets` | `settings:write` | `{ action: "link", itemId, title, assetId, note? }`、`{ action: "unlink", itemId }` 或 `{ action: "register", itemId, title }`；只写 `listing_asset_links` |

生成物正文写 `generated_packs`；生成成功后自动建一条外库作品草稿（`objects`：`type=work / library=external / status=draft / source=ai_extracted / origin=self`），不打分、不自动进内库。草稿 id 回写 `generated_packs.object_id`，`GET /api/admin/generated-packs`、`GET /api/admin/generated-packs/{id}` 的响应对象因此多一个 `objectId: string | null`（旧包或草稿创建失败为 `null`）；生成接口 `POST /api/admin/demand-topics/{id}/generate` 的 201 响应同样带它。分类来自现有分类词表、标签来自现有标签词表，不新建；分类模型不可用或置信度低时草稿照常创建，分类为「未分类」、标签为空（ADR-087）。闲鱼上架只走闲管家开放平台官方接口；官方没有无物流发货接口，自动发货由管家侧发送交付链接。

订单归因（自闭环第 5a 项）：`attributed` 是唯一高置信命中并写入 `listing_id` 的条数，`pending` 是命中多条或低置信、留给人工确认的条数，`unmatched` 是没有任何候选的条数。`GET /api/admin/delivery` 的响应形状不变；归因状态在 `/admin/delivery` 页面直接读库展示。一次性回填用 `npm run delivery:map-orders`（默认 dry-run，`-- --apply` 才写库）。

商品 ↔ 资产（ADR-097）：`GET /api/admin/listing-assets` 返回 `rows`（商品标题、关联资产、订单数、成交额、在售 / 订单出现过标记）、`assetTotals`（按资产汇总，只计已关联）与 `onSale`（本机工具在售列表是否读到；读不到时 `ok=false` 并给原因）。商品来源 = 在售 ∪ 订单同步里出现过的商品 ∪ 已关联记录。`POST` 只接受 `link` / `unlink` / `register`：`link` 幂等 upsert，`assetId` 必须是本人未删除的资产；`unlink` 只清空 `asset_object_id`，不删除商品记录；`register` 手动登记商品 ID 与标题（在售与订单都读不到时的降级来源），登记后仍未关联。订单按 `revenue_entries.xianyu_item_id` 归到商品，再归到资产；历史订单没有 item_id 时只在标题完全一致且唯一时匹配，未关联的保持原状，不猜测。

2026-12-05：新增 7 个 `route.ts`、8 条方法；当前 83 条方法、69 个 JSON 路由文件、共 71 个 `route.ts`。
2026-12-06：新增交付与经营接口 3 个 `route.ts`、4 条方法（ADR-066）；再新增入库与订单回写 2 个 `route.ts`、2 条方法（ADR-067）。
2026-12-08：生成知识包响应增加 `objectId`（自动建的外库草稿）；不新增 HTTP 路径（ADR-087）。

### 7.13 自媒体运营（ADR-068）

平台只做中控：期、各平台文案、数据、线索、规则。它**不存账号密码，也不存 Cookie**；真正的发布动作在本机桥接 `scripts/media-bridge.mts`，桥接不可用时自动模式退回「等你自己发」，平台本身照常可用。

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/media` | `system:read` | 总览：设置、自动审核、平台注册表、期与文案、待处理线索、今日运营 |
| GET | `/api/admin/media/asset-publish` | `system:read` | 选资产发布的可选资产：`?q=` 标题 / 描述关键字，`?library=internal\|external`，最多 50 条；只返回本人资产 |
| POST | `/api/admin/media/asset-publish` | `settings:write` | 选资产批量发布 `{ assetIds: string[], platforms: ["xiaohongshu"\|"wechat_mp"\|"douyin"], timing: "now"\|"schedule", publishAt?, divergence? }`。`divergence` 为 `faithful`（缺省）/ `polish` / `creative`；每条资产各建一期；`now` 按当前运营规则走既有 `publishEpisode`（auto 才交桥接，manual / 没桥接停在发布前），`schedule` 只写 `publishAt` 并转 `queued` / `scheduled`，到点仍由运营循环调度。单条失败只记该条，不中断整批；一次最多 20 条 |
| GET | `/api/admin/media/asset-publish/recent` | `system:read` | 最近资产发布记录；`?limit=`（默认 12，最大 100）。每行带 `copyId`、资产标题、平台、状态、`divergence`、链接、错误、排期与更新时间；直接读 `media_copies`，不另建提交表 |
| POST | `/api/admin/media/asset-publish/republish` | `settings:write` | 按渠道重发 `{ copyId, channel }` 或 `{ allFailed: true }`（一批最多 20 条）。只接受 `failed / paused / manual`；先把该条置 `queued` 并写审计 `media.copy.republish`，再用 `publishEpisode` 的 `copyIds` 只尝试这一条，登录预检 / 每日上限 / 配图 / 桥接降级规则不变；不新建期、不重新生成文案、不动其他渠道 |
| GET | `/api/admin/media/episodes` | `system:read` | 列出期；`?limit=` |
| POST | `/api/admin/media/episodes` | `settings:write` | 起一期 `{ sourceKind: "pack"\|"asset"\|"free", sourceId?, title?, topicText?, bodyMarkdown?, publishAt?, platforms?, prepare? }`。默认按 `platforms`（目标平台，缺省用全部已接入图文平台：小红书 / 公众号 / 抖音）一次生成文案；`prepare: false` 只起期。成功 201，响应带 `prepare` 摘要 |
| GET | `/api/admin/media/episodes/{id}` | `system:read` | 一期详情，含各平台文案 |
| PATCH | `/api/admin/media/episodes/{id}` | `settings:write` | 改标题、正文、排期或状态；已发布的期不能倒回 |
| POST | `/api/admin/media/episodes/{id}/prepare` | `settings:write` | `{ platforms?: ["xiaohongshu"\|"wechat_mp"\|"douyin"] }`。按平台规则生成或刷新文案；公众号会先等一次模型改写，抖音图文会等一次口语化改写，失败都退回原稿 / 纯文本；其余平台即时生成。不带 `platforms` 时沿用已有文案的平台。有 `publishAt` 时新文案 `queued`、期 `scheduled`，否则 `draft` / `ready`。落库后自动生成这一期封面与正文图，写回 `images` / `coverPath` 并替换正文占位（ADR-077） |
| POST | `/api/admin/media/episodes/{id}/publish` | `settings:write` | `{ publishMode?: "manual"\|"auto" }`。手动只标成待你发；自动先确认封面与正文图存在，缺图改记 `manual` 并写入原因，正常才交给本机桥接，失败只记 `failed` |
| PATCH | `/api/admin/media/copies/{id}` | `settings:write` | 改单平台文案（标题 / 正文 / 标签 / `images` 轮播图 / `collectionId`）；小红书最多 18 张、抖音图文最多 12 张（至少 1 张）、公众号最多 6 张（前两张为正文图，封面单独走 `coverPath`）；抖音标题最多 20 字、话题最多 5 个；超出平台字数 400，已发布 409 |
| POST | `/api/admin/media/copies/{id}` | `settings:write` | 标记已发布 `{ externalUrl? }`；URL 先清洗，非法值不落库 |
| GET | `/api/admin/media/metrics` | `system:read` | 近期数据；`?episodeId=`。每行带 `collects` 与 `source`（`manual` / `auto`） |
| POST | `/api/admin/media/metrics` | `settings:write` | 记一条 `{ copyId, collectedAt?, views?, likes?, collects?, comments?, shares?, followersDelta? }`；同文案同时间幂等更新，来源记 `manual` |
| GET | `/api/admin/media/leads` | `system:read` | 线索列表；`?status=pending\|converted\|ignored\|all` |
| POST | `/api/admin/media/leads` | `settings:write` | 收一条线索 `{ channel, questionText }`。只留题目文字；同一句话重复 409；打开 `leadAutoDemand` 时同步按规则转成 `pending` 需求（ADR-080） |
| POST | `/api/admin/media/leads/import` | `settings:write` | 粘贴 / 批量导入 `{ channel, text, sourceUrl?, collectedAt?, convert? }`。`text` 一行一条，最多 100 行；去身份、重复行计数；`convert: true` 时逐条转成待审核需求主题并跑一次自动审核。响应带 `autoDemand: { created, skipped, ignored }`；打开线索自动转需求时，合格线索已同步生成 `pending`，不再重复人工转换，也不送自动审核（ADR-080） |
| POST | `/api/admin/media/leads/{id}` | `settings:write` | `{ action: "convert"\|"ignore"\|"get" }`。convert 建需求主题并跑一次自动审核 |
| GET | `/api/admin/media/comments` | `system:read` | 只读评论采集历史：`{ enabled, runs, latest }`；只含状态与计数，不含评论原文 |
| POST | `/api/admin/media/comments/collect` | `settings:write` | 立即跑一轮 `{ force? }`。开关没开、桥接 / 登录不可用只返回 200 + `skipped`；桥接失败返回 200 + `failed`，不报 500 |
| GET | `/api/admin/media/collections` | `system:read` | 合集 / 系列列表 |
| POST | `/api/admin/media/collections` | `settings:write` | 登记合集 `{ platform, name, description?, platformCollectionId? }`；同名 409 |
| GET | `/api/admin/media/collections/{id}` | `system:read` | 单个合集 |
| PATCH | `/api/admin/media/collections/{id}` | `settings:write` | 改名字、简介或平台合集 ID |
| GET | `/api/admin/media/settings` | `system:read` | 发布模式、每日上限、只读评论开关、需求自动装配开关、线索自动转需求开关、自动排期开关与时间、作品数据自动采集开关 |
| PATCH | `/api/admin/media/settings` | `settings:write` | `{ publishMode: "manual"\|"auto", dailyLimit, commentsEnabled?, demandDailyAssembly?, leadAutoDemand?, autoScheduleEnabled?, autoScheduleTime?, metricsAutoEnabled? }`；上限 1–20；`autoScheduleTime` 为 `HH:mm`（00:00–23:59） |
| GET | `/api/admin/demand-topics/auto-review` | `system:read` | 需求自动审核设置（ADR-069） |
| PATCH | `/api/admin/demand-topics/auto-review` | `settings:write` | `{ enabled, channels, keywords, dailyLimit }`；审计 `demand.auto_review.settings` |
| POST | `/api/admin/demand-topics/{id}/revoke` | `settings:write` | 撤回自动通过，退回待审核；只接受备注以「自动通过」开头的条目 |

几条边界：

- **平台状态机**：期 `draft → ready → scheduled → publishing → published`，异常为 `partial` / `failed` / `paused`；单平台文案 `draft → queued → publishing → published`，退回人工或失败为 `manual` / `failed` / `paused`。有排期时生成文案直接进 `queued`、期进 `scheduled`；没有排期时是 `draft` / `ready`。已发布文案冻结，改内容要新起一期。
- **统一分发**：起一期时勾选目标平台，一次生成这些平台的文案；目标平台只接受已接入的图文平台（小红书、公众号、抖音），空数组或视频号（视频）返回 400。重新生成沿用已有平台，不悄悄补建未选的平台。公众号正文先由模型按真人语气改写并做结构检查，缺步骤 / 缺自查项或调用失败时退回原稿；抖音图文先做口语化改写，失败退回纯文本，都不阻塞生成。
- **发布执行**：小红书走 ego lite 的 `media-publish` TaskSpace（一次 `npm run media:login` 登录后复用）；抖音图文用同一个 Space，打开创作中心「发布图文」，上传 3:4 封面与正文图、填短标题 / 口语正文 / 3–5 个话题后点发布（ADR-082）；公众号有 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时走官方 `draft/add` + `freepublish/submit`，没配就在已登录的 `mp.weixin.qq.com` 编辑器里填好标题 / 正文 / 封面，停在「发表」前并返回 `manual`，不点发表、不写假 URL。视频号只在注册表里标 `planned`，当前不发布；不做抖音视频。
- **自动配图（ADR-077）**：`prepare` 与 `publish` 都会检查这一期配图，同一期按内容 hash 只画一次。产物在 `data/ops/media-assets/episodes/<episodeId>/`，不通过 HTTP 暴露；小红书 `images` 顺序为封面 / 流程图 / 数据或金句，公众号 `images` 为流程图 / 数据或金句、`coverPath` 为 2.35:1 封面。找不到 Chrome 时只降级为 `manual` 并写原因，接口不返回 500。手工重画用 `npm run media:visuals -- --episode <id>`。
- **每日上限**：自动模式按「每个平台当天已发布条数」计算，到达上限就跳过并说明原因，不连发。
- **自动审核**：只对白名单渠道、命中关键词（没设关键词则不限）、去重后未重复、且没超每日上限的待审核题目生效。通过备注写「自动通过：命中规则」，审计动作 `demand.topic.auto_review`，任何一条可撤回。生成内容仍带「生成内容」标记，**不自动打分、不自动写进内库**。
- **线索**：只记渠道与题目文字，不记评论者名字、账号、头像；转成需求后仍走同一套审核，不直接进知识库。粘贴导入每次最多 100 行，重复行只计数；单行太长或只有账号时返回行号与原因，不打回整批。
- **只读评论（ADR-074）**：`commentsEnabled` 默认关闭。打开后运营循环每天最多跑一次；只把当前账号已发布且有公开链接的小红书作品交给本机桥接，每次最多 5 条作品 / 50 条评论，作品间至少 2.5 秒，失败退避 30 分钟。桥接 / 登录不可用记 `skipped`，桥接失败记 `failed`；两者都返回 200 与可读原因，不报 500，不伪造成功。采集记录只存计数与原因，不存评论原文或评论者身份。
- **需求自动装配（ADR-079）**：`demandDailyAssembly` 默认关闭。打开后运营循环每天最多 1 次，只取 `approved`；7 天内同一题目指纹去重；生成知识包（`generatedBy=auto-assembly`）并起一期、生成平台文案；不自动发布、不打分、不进内库。装配完成后按自动排期规则补 `publishAt`（ADR-081）；自动排期关闭时不设。失败写 `demand_assembly_runs` 的 `failed` 与原因，当天不重试；`/admin/media` 只读显示最近记录。
- **线索自动转需求（ADR-080）**：`leadAutoDemand` 默认关闭。打开后，粘贴导入、评论采集或单条新增线索写入时同步判断：有效字符 ≥ 8、非纯表情 / 链接的新线索生成 1 条 `pending` 需求，来源 `channel=lead`、`source_topic_id=lead:<leadId>`，线索行回填 `demand_topic_id`。7 天内同指纹（NFKC、小写、去空白与标点）已有需求主题就跳过；每天最多 3 条。重复与超限写 `media_lead_demand_runs.skipped`，审计 `media.lead.auto_demand`；不送自动审核、不自动 approved、不新增长轮询。
- **内容自动排期（ADR-081）**：`autoScheduleEnabled` 默认开启、`autoScheduleTime` 默认 `20:00`（本机时区）。运营循环每轮先把 `publishAt` 为空且状态 `draft` / `ready` 的期排到下一个可用本地发布日的该时间；当天时间已过排次日；每天最多 1 期，已有 `publishAt` 不覆盖，已有排期的本地日期占位并顺延。排期后 `draft` 文案转 `queued`、期转 `scheduled`，审计 `media.episode.auto_schedule`；不直接调桥接，到期仍走既有发布。关闭时不读候选、不写业务表。
- **作品数据自动采集（ADR-084 / ADR-094）**：`metricsAutoEnabled` 默认开启。运营循环每天固定窗口（默认本地 `05:20` 后，`METRICS_COLLECT_HOUR` 可改）跑一轮。小红书取本人已发布、有公开链接的作品；抖音取本人已发布作品（不要求 `external_url`），按标题对回创作中心列表。两个平台每轮各最多 5 个，每个作品每天最多一次；桥接 `POST /metrics/collect` 的 `platform` 取 `xiaohongshu`（公开页点赞 / 收藏 / 评论）或 `douyin`（创作中心列表播放 / 点赞 / 评论 / 分享 / 收藏）。数据写进同一张 `media_metrics`，来源 `auto`；当天已有人工登记时不覆盖，人工后记会覆盖自动值。失败 / 跳过写 `media_metric_collect_runs` 与 `status.json`，不写假数据、不报 500。小红书点赞 / 收藏 / 评论任一读不到整条记 `failed`；抖音五项全空记 `failed`，缺的字段写 0 并在 `note` 注明「列表未显示」；抖音标题 0 命中 / 多条同名 / 一行对多作品都记 `skipped`。
- **数据与收入分开**：阅读、点赞、收藏、评论、涨粉只进 `media_metrics` 与「今日运营」，不写收入看板；收入看板口径不变。

2026-12-06：新增 12 个 `route.ts`、19 条方法（ADR-068 / ADR-069）；随后新增轮播图与合集，补 2 个 `route.ts`、4 条方法。仓库当前 108 条能力、85 个 JSON 文件、87 个 `route.ts`。
2026-12-07：新增评论导入与只读采集 3 个 `route.ts`、3 条方法（ADR-074）。
2026-12-07：自媒体期生成 / 发布接入自动配图，不新增 HTTP 路径；`prepare` 会写回 `images` / `coverPath`，公众号 `images` 上限改为 6（ADR-077）。
2026-12-07：`/api/admin/media/settings` 增加 `demandDailyAssembly`；运营循环按开关自动装配，不新增 HTTP 路径（ADR-079）。
2026-12-07：`/api/admin/media/settings` 增加 `leadAutoDemand`；`/api/admin/media/leads/import` 响应增加 `autoDemand` 计数；线索写入时按开关同步转 `pending` 需求，不新增 HTTP 路径（ADR-080）。
2026-12-07：`/api/admin/media/settings` 增加 `autoScheduleEnabled` / `autoScheduleTime`；运营循环每轮自动排期，不新增 HTTP 路径（ADR-081）。
2026-12-07：抖音从 `planned` 改为可发布的图文平台，`platforms` 允许 `douyin`，发布走本机桥接的图文页面；不新增 HTTP 路径，接口路径与字段不变（ADR-082）。
2026-12-07：作品数据自动采集：`/api/admin/media/settings` 增加 `metricsAutoEnabled`，`POST /api/admin/media/metrics` 接受 `collects`，指标响应增加 `collects` / `source`；桥接新增 `POST /metrics/collect`；运营循环每天固定窗口跑一轮，不新增平台侧 HTTP 路径（ADR-084）。
2026-12-08：新增选资产发布 1 个 `route.ts`、2 条方法（`GET` / `POST /api/admin/media/asset-publish`）；资产→一期走既有 `createEpisode` / `prepareCopies` / `publishEpisode` / `publishAt`，不新增发布器或调度器（ADR-089）。
2026-12-08：作品数据自动采集扩到抖音：桥接 `POST /metrics/collect` 的 `platform` 增加 `douyin`，工单 `works` 用 `{id,title}`；平台侧 HTTP 路径与字段不变，不新增 route（ADR-094）。
2026-12-09：新增发布记录自动刷新与按渠道重发 2 个 `route.ts`、2 条方法（`GET /api/admin/media/asset-publish/recent`、`POST /api/admin/media/asset-publish/republish`）；`POST /api/admin/media/asset-publish` 增加可选 `divergence`。仓库当前 112 条能力、88 个 JSON 文件、90 个 `route.ts`（ADR-119）。

### 7.14 选题雷达（ADR-083）

只读公开列表 / 热点页，给需求页提供待审核候选。它**不搬正文、不下图、不存作者账号**；采集动作在本机桥接，桥接或登录不可用时只记 `skipped`，不报 500。

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/radar?status=pending\|all` | `system:read` | `{ settings, counts, candidates, runs, lastRun, collectTrigger }`；默认待审核；`settings.keywords` 是当前领域词 |
| PATCH | `/api/admin/radar` | `settings:write` | `{ enabled, sources?, keywords? }`；`sources` 里只更新显式给出的平台；`keywords` 接受数组或逗号 / 空格分隔字符串，空数组表示退回 feed；审计 `radar.settings.update` |
| POST | `/api/admin/radar/collect` | `settings:write` | 马上抓一轮。不看每日窗口，但仍受总开关、每源开关、30 秒间隔与每天每源 3 轮上限约束；有关键词时每个来源每轮只搜 1 个词；桥接 / 登录不可用返回 200 + `skipped` |
| POST | `/api/admin/radar/candidates/{id}` | `settings:write` | `{ action: "approve" \| "dismiss" }`。approve 生成一条 `pending` 需求主题并把候选标成 `promoted`；重复 approve 幂等 |

几条边界：

- **来源**：有关键词时，小红书走公开搜索页、B站走搜索结果页、抖音走公开搜索入口（登录态不可用时 `skipped`）；关键词为空时退回各自的公开发现页 / 热点页。公众号、视频号没有公开的列表 / 热点 / 搜索页，固定 `skipped` 并写原因，不读登录后台。
- **关键词（ADR-086）**：`radar_settings.keywords` 默认 `简历 / 求职 / 转行 / 面试 / 应届`；每源每轮只取 1 个词，成功读到一页后轮换；搜索候选的 `signals` 带 `信号源=搜索:<词>`。清空关键词回到 feed。
- **限速**：每源每轮 1 次列表 / 搜索页；同源两轮间隔 ≥30 秒；每源每天 ≤3 轮；运营循环每天固定窗口（默认 `04:40` 后，`RADAR_COLLECT_HOUR` 可改小时）触发一轮。`skipped` 不消耗每日额度。
- **开关**：总开关与每源开关默认开启；关闭后不抓、不写候选，「立即采集」也只返回 `skipped`。
- **候选对象**：`id`、`platform`、`title`、`url`、`signals`（JSON，点赞 / 阅读 / 热度 / 排名等）、`summary`（≤120 字）、`firstSeenAt`、`status`、`promotedTopicId`。不包含正文、图片、作者或账号。落库前按平台只收条目页 URL（小红书 `/explore` / `/discovery/item`，抖音 `/video` / `/note`，B站 `/video/BV…` / `/cheese/play`），其余不写候选。
- **运行记录**：`runs` 每条含 `candidatesFound` / `filtered` / `inserted` / `duplicates` / `reason`；`filtered` 是被条目页 URL 规则过滤掉的搜索页 UI 噪声数。
- **通过之后**：写 `demand_topics`，`status=pending`，渠道按平台记 `xiaohongshu` / `wechat_mp` / `douyin` / `bilibili` / `wechat_channels`，`source_topic_id = radar:<候选 id>`；不自动 `approved`、不送自动审核白名单、不自动装配。
- **去重**：标题按 NFKC、小写、去空白与标点生成指纹；`(owner_sub, fingerprint)` 唯一，重复只计 `duplicates`。

2026-12-07：新增选题雷达 3 个 `route.ts`、4 条方法（ADR-083）。
2026-12-08：选题雷达支持领域关键词搜索；`PATCH /api/admin/radar` 增加 `keywords`，`settings.keywords` 返回当前词；不新增 HTTP 路径（ADR-086）。

### 7.15 内容结构模板（ADR-091）

从公开样本里拆结构、由模型归纳成各平台模板；`active` 模板作为「组织要求」注入文案生成。只读公开页面，不存正文、不下图、不存作者，也不读微信后台；桥接或登录不可用时只记 `skipped`，不报 500。

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/structures` | `system:read` | `{ settings, counts, samples, templates, runs, platforms }`；`samples` 默认取最近 50 条，`templates` 含 `draft / active / archived`，`runs` 是最近采集轮次 |
| PATCH | `/api/admin/structures` | `settings:write` | `{ enabled?, minLikes?, minPlays? }`；只改总开关与阈值，不触发采集、不改已有模板；审计 `structure.settings.update` |
| POST | `/api/admin/structures/collect` | `settings:write` | 马上采一轮，四个平台各一次。仍受同源 60 秒间隔、每天每源 3 轮、每源每轮 ≤3 条约束；桥接 / 登录不可用返回 200 + 每源 `skipped` |
| POST | `/api/admin/structures/article` | `settings:write` | `{ url }`，只接受公开 `mp.weixin.qq.com/s...` 文章；成功写入一条 `source=paste` 的公众号样本，重复链接返回 `skipped` |
| POST | `/api/admin/structures/generate` | `settings:write` | `{ platform }`；取该平台待归纳样本（≤10 条）交给当前模型，最多生成 3 条 `draft` 模板；样本不足 / 模型不可用 / 输出不合法返回 200 + `skipped` / `failed` |
| PATCH | `/api/admin/structures/templates/{id}` | `settings:write` | `{ name?, status? }`；`status` 只接受 `draft / active / archived`，改名 2–40 字；只改本人模板 |
| PATCH | `/api/admin/structures/samples/{id}` | `settings:write` | `{ status: "dismissed" }`；只把本人样本标 `dismissed`，不删除数据 |

几条边界：

- **来源**：小红书 / 抖音 / B站复用选题雷达的公开搜索页与关键词轮换；公众号走粘贴公开文章链接或 Bing `site:mp.weixin.qq.com <词>` 结果页。抖音登录态不可用时 `skipped`。
- **结构统计**：只返回标题层级、段落数与长度、短段比例、图片数量与首中尾位置、清单数、开头 / 结尾类型与节奏；正文只在页面内用于分类，不落库。
- **模板对象**：`id`、`platform`、`name`、`skeleton`（开头 / 分段角色与占比 / 节奏 / 结尾 / 图片节奏 / 标题风格）、`tricks`、`sourceSummary`（平台 + 示例标题 + 公开 URL）、`status`、`origin`、`sampleBatchId`。
- **生成时注入**：`copy-service` 读 `active` 模板，公众号 / 抖音把骨架作为「组织要求」追加进 prompt；小红书只在有 active 模板时走一次结构化改写。没有 active 模板或总开关关闭时路径与原来一致。
- **限速**：同平台两轮间隔 ≥60 秒、每天每平台 ≤3 轮；被限速拦下的轮次不消耗当天额度。
- **去重**：标题按 NFKC、小写、去空白与标点生成指纹；`(owner_sub, fingerprint)` 唯一，重复只计 `duplicates`。

2026-12-08：新增结构模板 6 个 `route.ts` 与 `docs/modules/structure.md`（ADR-091）。

### 7.16 模型费用（ADR-093）

余额走 DeepSeek 官方接口，逐日用量由本机桥接只读打开 `platform.deepseek.com/usage`。结果写独立的 `model_cost_*` 表，**不进入收入看板，也不自动写经营开支**。

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/model-cost/settings` | `system:read` | `{ ownerSub, enabled, syncHour, updatedAt }`；默认 `enabled=true`、`syncHour=6` |
| POST | `/api/admin/model-cost/settings` | `settings:write` | `{ enabled?, syncHour? }`；小时 0–23，写审计 `model_cost.settings.update`，不触发采集 |
| POST | `/api/admin/model-cost/sync` | `settings:write` | 立即跑一次采集；返回 `{ status, balanceStatus, usageStatus, reason, balanceFen, dailyCostFen, dailyTotalTokens, snapshotCount }`。没 Key / 桥接没起 / 需要登录返回 200 + `skipped` 与原因，不报 500 |

几条边界：

- **金额单位**：接口里一律用「分」整数；页面展示时换算成元。余额接口返回的是元字符串。
- **余额**：`GET https://api.deepseek.com/user/balance`，只接受 DeepSeek 配置里的 Key；不是 DeepSeek 时不调用。
- **用量页**：桥接 `POST /model-cost/usage`（本机 9400，Bearer token）只读打开页面并返回表格行 / 文本行；不点按钮、不改设置、不充值。解析不到记 `skipped`，不写假数。
- **同日 upsert**：`(owner_sub, provider, snapshot_date)` 唯一；重复采集合并余额与用量，来源合并为 `api+page`。
- **调度**：运营循环默认本地 06:00 后跑一轮；整轮 `skipped` 释放当天额度，失败保留当天额度。

### 7.17 AI 热点（ADR-102）

只读 aihot.news 的公开 JSON 接口，条目写 `ai_news_items`，每次抓取写 `ai_news_runs`。列表供 `/admin/ai-news` 与后续关键词云复用；**不返回 `raw_json`，不写库**。

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/ai-news` | `system:read` | 列表 + 今日概览；`category`（站点 slug）、`date`（`YYYY-MM-DD`，本机日期）、`limit`（1–100） |
| POST | `/api/admin/ai-news/refresh` | `settings:write` | 立即抓取一次；与每日调度共用采集服务，受 5 分钟冷却 |
| POST | `/api/admin/ai-news/{id}` | `settings:write` | body `{ "action": "approve" }`；生成一条 pending 需求主题，重复通过幂等 |

`GET` 响应：

```json
{
  "items": [
    {
      "id": "01…",
      "title": "标题",
      "url": "https://example.com/article",
      "aihotUrl": "https://aihot.news/items/…",
      "storyUrl": null,
      "summary": "AIHOT 摘要",
      "sourceName": "来源站点",
      "category": "ai-models",
      "categoryLabel": "模型",
      "categoryInferred": false,
      "score": 88,
      "hotRank": null,
      "hotSignalCount": null,
      "hotSourceCount": null,
      "isSelected": true,
      "isHot": false,
      "publishedAt": "2026-12-08T03:00:00.000Z",
      "occurredAt": "2026-12-08T03:00:00.000Z",
      "promotedTopicId": null
    }
  ],
  "summary": {
    "total": 29,
    "todayCount": 29,
    "todayCategories": [{ "category": "industry", "label": "行业", "count": 7 }],
    "lastFetchedAt": "2026-12-08T15:53:29.048Z"
  },
  "lastRun": {
    "trigger": "manual",
    "status": "ok",
    "itemsFetched": 19,
    "hotFetched": 10,
    "inserted": 29,
    "updated": 0,
    "reason": null
  }
}
```

`refresh` 响应即采集报告：`{ at, trigger, status, itemsFetched, hotFetched, inserted, updated, categoryCounts, notModified, reason, durationMs }`。冷却期返回 200 + `status="skipped"` 与原因；接口失败返回 200 + `partial / failed` 与原因，不伪造条目。

几条边界：

- **公开接口**：只调 `/api/v1/items?mode=selected&window=24h` 与 `/api/v1/hot-topics`，匿名只读；不登录、不抓 HTML、不绕频率限制。
- **频率**：每次采集固定 2 个请求；手动刷新最短 5 分钟；每日默认本机 07:10 后一次。
- **去重**：`url` 唯一，另按 `external_id` 与 `title_hash` 查重；同题合并，热榜只补名次 / 信号数。
- **转需求**：只生成 `channel=aihot`、`status=pending` 的需求主题，不自动 approved、不自动装配、不发文。
- **失败可见**：一个接口失败记 `partial`，两个都失败记 `failed`，原因写 `ai_news_runs` 并在页面显示。

### 7.18 领域关键词词云（ADR-106）

需求主题页顶部的词云。数据只来自已采集的 AIHOT 精选 / 热榜、选题雷达候选、需求主题与手动关键词；**不新增外部采集**，不抓私域，不编词。

| 方法 | 路径 | 权限 | 作用 |
|------|------|------|------|
| GET | `/api/admin/keyword-cloud` | `system:read` | `{ snapshot, keywords, cooldownRemainingMs, lastAttemptAt }`；快照含日期、生成时间、`stale`、词列表（`word / normalized / category / categoryLabel / weight / rank / sourceCount / sourceStats / lastSeenAt`）；只读 |
| POST | `/api/admin/keyword-cloud` | `settings:write` | 手动重算一次；受 5 分钟冷却；返回 `{ status: "ok" \| "skipped" \| "stale" \| "failed", reason, generatedAt, wordCount, snapshot }` |
| POST | `/api/admin/radar/keywords` | `settings:write` | `{ action: "add" \| "remove", keyword }`；复用 `radar_settings.keywords`，返回 `{ keywords, changed, reason }`；重复 / 超上限 / 不存在都返回 `changed=false` 与原因 |

几条边界：

- **五类**：`hot` 热点、`tool` 工具、`policy` 政策、`frontier` 前沿、`career` 求职转行；优先站点分类与本地规则，规则不确定的词一次批量模型归类并缓存进 `keyword_cloud_category_cache`，同词不重复调用。
- **权重**：频次 × 新鲜度（24 小时内 1，超过 24 小时到 7 天线性降到 0.4，超过 7 天不计）× 来源权重（精选 1.0 > 热榜 0.85 > 雷达 0.6 > 需求 0.5 > 手动 0.45），归一化 0–1，取前 80 个。
- **快照**：`keyword_cloud_snapshots` 每天一份；同一天重算只覆盖当天这份 owner 的行，旧日期保留。调度在没有新数据时沿用上一份并标 `stale`。
- **点选**：加入 / 移除直接改雷达关键词；下一轮选题雷达抓取会用到。最多 20 个词，超出不静默丢弃，返回原因。
- **刷新冷却**：手动重算 5 分钟一次；生成只读本地已采集数据，不触发 AIHOT 或平台请求。

---


## 8. 大模型配置（`settings:*`，仅管理员）

「系统 → 大模型」（页面 `/admin/llm`）背后的接口（ADR-025）。图谱抽取默认走本机 Ollama，慢到会超时；这组接口让管理员换成外部 OpenAI 兼容服务。

四条接口对应四步操作，**保存与应用是分开的**：`PUT` 只落库，`POST /apply` 才写进 LightRAG 并重启它。这样「改个超时」不会每次都重启服务。

- **密钥只写不读**：任何响应都不含明文 API Key，只有 `hasKey` 与 `keyMasked`（形如 `sk-…abcd`）。
- **落库加密**：配置整体加密后写入 `settings` 表，密钥派生自环境变量 `SETTINGS_ENC_KEY`（缺这个变量时保存直接报错，不会降级成明文）。
- **`apiKey` 的三种写法**：省略 = 保持原值；显式空串 = 清除；非空字符串 = 替换。
- **`baseUrl` 约束**：必须 `https://`；`http://` 只允许 `localhost` / `127.0.0.1` / `::1`（本机 Ollama 走这条）；地址里不能带账号密码、查询串或锚点。
- **超时范围**：`timeoutMs` 30 000–1 800 000（默认 300 000）。

### 8.1 `GET /api/settings/llm`

读取当前配置。库里有保存值就返回保存值，否则回落到 `infra/lightrag/.env`，再否则用内置默认（Ollama `deepseek-r1:7b`）。

**权限**：`settings:read`。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `provider` | `openai` \| `deepseek` \| `qwen` \| `ollama` \| `custom` | 供应商 |
| `baseUrl` | string | 接口地址（如 `https://api.deepseek.com`） |
| `model` | string | 模型名，≤ 120 字符 |
| `timeoutMs` | number | 单次请求超时 |
| `hasKey` | boolean | 是否已保存密钥 |
| `keyMasked` | string \| null | 掩码后的密钥；没有密钥为 `null` |
| `appliedToLightrag` | boolean | 已保存配置是否与 `infra/lightrag/.env` 一致（不一致说明「待应用」） |
| `updatedAt` | string \| null | 最近一次保存时间；`null` 表示当前值来自 `.env` / 内置默认，还没在页面保存过 |

```json
{
  "provider": "deepseek",
  "baseUrl": "https://api.deepseek.com",
  "model": "deepseek-chat",
  "timeoutMs": 300000,
  "hasKey": true,
  "keyMasked": "sk-…abcd",
  "appliedToLightrag": false,
  "updatedAt": "2026-11-13T09:10:00.000Z"
}
```

**主要错误**：401 未登录；403 缺 `settings:read`；500 `SETTINGS_ENC_KEY` 缺失或解密失败。

---

### 8.2 `PUT /api/settings/llm`

保存配置。**不重启、不自动应用。**

**权限**：`settings:write`。

**请求体**（全部可选，缺省沿用当前生效值）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `provider` | 五个枚举之一 | 其他值 → 400 |
| `baseUrl` | string | 见上文约束 |
| `model` | string | 非空，≤ 120 字符 |
| `timeoutMs` | number | 30 000–1 800 000 的整数 |
| `apiKey` | string | 省略 = 保持；`""` = 清除；有值 = 替换，≤ 512 字符 |

**响应**：`200`，与 8.1 同形的配置视图（`updatedAt` 已刷新，密钥仍是掩码）。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | 请求体不是 JSON 对象；`provider` 取值非法；`baseUrl` 不是合法 URL / 用了 `http` 且非本机 / 带账号密码或查询串；`model` 为空或超长；`timeoutMs` 越界或非整数；`apiKey` 超长 |
| 401 / 403 | 未登录 / 缺 `settings:write` |
| 500 `INTERNAL` | `SETTINGS_ENC_KEY` 缺失或加解密失败 |

> 保存会写一条审计 `settings.llm.update`，`detail` 里只有 `provider` / `model` / `baseUrl` / `keyChanged`，**不含密钥**。

---

### 8.3 `POST /api/settings/llm/test`

向供应商发一个最小请求（`max_tokens: 8`，内容 `ping`），验证地址、模型与密钥是否可用。**只测不写**：请求体里可以带尚未保存的新密钥，测试通过也不会落库。

**权限**：`settings:write`。

**请求体**：可选，字段同 8.2（通常只带刚输入、还没保存的 `apiKey` 或 `baseUrl`）。请求体不是 JSON 时按「全部沿用已保存值」处理。

**响应**：`200`（失败原因也是业务结果，不用错误信封）

| 字段 | 类型 | 说明 |
|------|------|------|
| `ok` | boolean | 是否可用 |
| `latencyMs` | number | 往返耗时 |
| `status` | number \| null | 上游 HTTP 状态；网络层失败为 `null` |
| `error` | string（可选） | 失败原因，已归一到四类之一 |

失败原因分两类给出：**上游拒绝**（`401` / `403` → 「鉴权失败（API Key 无效或权限不足）」；`404` → 「接口地址不对」；其它 → 「供应商返回 HTTP <状态码>」，并附上游响应体前 300 字，密钥会被替换成掩码）；**网络层**（「请求超时」「无法连接：目标地址未监听」「无法解析域名」「证书校验失败」或原始错误摘要）。测试请求的超时上限固定为 30 秒，不跟随配置里的长超时。

**主要错误**：401 / 403；400（`baseUrl` / `provider` 等字段非法；未填 API Key 且供应商不是 Ollama）。

---

### 8.4 `POST /api/settings/llm/apply`

把已保存的配置写进 `infra/lightrag/.env`，然后**只重启 `lightrag-server`**（不碰 embedding 服务），并轮询 `/health` 最多 60 秒。

**权限**：`settings:write`。

**请求体**：无。

**执行步骤**：

1. 读库里的配置；没有保存过 → 400「请先保存大模型配置再应用」。
2. 备份现有 `.env` 到 `<同一目录>/.env.bak-<时间戳>`。
3. 重写 `.env` 里的 `LLM_BINDING` / `LLM_MODEL` / `LLM_BINDING_HOST` / `LLM_BINDING_API_KEY` / `LLM_TIMEOUT` 五个键，其他行原样保留；文件中缺失的键追加到末尾。本机 Ollama 的密钥为空时写入占位值 `ollama`。
4. 结束 `lightrag-server` 进程并重新拉起。
5. 每 2 秒请求一次 `/health`，最多 60 秒。

**响应**：`200`

| 字段 | 类型 | 说明 |
|------|------|------|
| `applied` | boolean | 恒为 `true`（失败走错误） |
| `restarted` | boolean | 是否真的重启了服务 |
| `rolledBack` | `false` | 成功响应里恒为 `false` |
| `backup` | string | 备份文件名（不是完整路径） |
| `healthLatencyMs` | number \| null | 健康检查耗时；未重启（演练模式）为 `null` |
| `updatedAt` | string | 应用完成时间 |

**失败与回滚**：写盘之后的任何失败（重启失败、健康检查超时）都会把备份 `.env` 还原回去，再尝试重启回原配置，然后抛出 `500 INTERNAL`；`details.rolledBack` 为 `true` 表示已还原，错误信息里会说明「回滚后服务是否恢复」。**这是唯一会改动运行中服务的接口**，验收实例或 CI 里禁止调用（会把验收实例的 LightRAG 一起重启）。

**主要错误**：

| 状态 / 错误码 | 场景 |
|---------------|------|
| 400 `VALIDATION_FAILED` | 还没有保存过配置 |
| 401 / 403 | 未登录 / 缺 `settings:write` |
| 500 `INTERNAL` | 找不到 `infra/lightrag/.env`；写盘失败；重启失败；60 秒内健康检查未通过（`details.rolledBack`、`details.backup`）；平台不是 Windows（自动重启目前只支持本机 Windows） |

> 成功后写审计 `settings.llm.apply`，`detail` 含 `provider` / `model` / `baseUrl` / `backup` / `restarted`，**不含密钥**。

---

## 9. 知识图谱

图谱接口把业务对象的主内容同步进 LightRAG，并提供实体、邻域与图增强问答。读接口要求 `object:read`，同步接口要求 `content:sync`；LightRAG 不可用时返回 `500 INTERNAL`。

> **单租户限制**：LightRAG 的图 / 问答路由绑定默认 workspace，不按 `ownerSub` 隔离实体与答案正文。当前仅适用于单用户本机部署；`POST /api/graph/query` 的来源对象会按归属过滤，但答案文本仍可能包含其他用户写入的内容。开放多用户前必须先做实例级隔离。

### 9.1 `GET /api/graph/labels`

返回图谱中的全部实体标签，供实体列表使用。

**请求**：无参数。

**响应**：`200`

```json
{ "labels": ["#2B6CB0", "前端设计团队", "品牌蓝"] }
```

排序由 LightRAG 决定（字典序），可能包含抽取噪声（如单独的 `#`）；前端只在展示时把含文字 / 数字的实体排在前面，不删除数据。

**主要错误**：401 未登录；500 LightRAG 请求失败或响应格式异常。

---

### 9.2 `GET /api/graph`

读取一个实体的邻域子图。

**查询参数**：

| 参数 | 必填 | 说明 |
|------|------|------|
| `label` | 是 | 实体名，1–100 字符；空或超长返回 400 |
| `depth` | 否 | 1–3 的整数，默认 2；非法值返回 400 |
| `maxNodes` | 否 | 50–600 的整数，默认 150；非整数 / 越界返回 400（`details.field = "maxNodes"`） |

**响应**：`200`

```json
{
  "nodes": [
    { "id": "#2B6CB0", "type": "UNKNOWN", "description": "用于统一产品界面配色的深色系主色调。" },
    { "id": "品牌蓝", "type": "UNKNOWN", "description": "用于统一产品界面配色的深色系主色调。" }
  ],
  "edges": [
    { "source": "#2B6CB0", "target": "品牌蓝", "description": "用于统一产品界面配色的深色系主色调。" }
  ]
}
```

- `type` 取 LightRAG 的 `entity_type`，缺省为 `UNKNOWN`；`description` 缺失时为空字符串。
- 节点上限由 `maxNodes` 决定（50–600，默认 150）；子图沿**有向边**展开，只有入边的实体会返回空图。
- 图谱页的 `/graph?maxNodes=` 是同一参数的验收 / 诊断入口，页面不提供 UI 控件；`/graph` 只在 50–600 的整数取值，其余回落 150。

**主要错误**：400 参数非法；401 未登录；500 LightRAG 失败。

---

### 9.3 `POST /api/graph/sync`

把当前用户的对象内容同步进 LightRAG。**只负责入库**，实体抽取在 LightRAG 后台异步进行，进度看 9.4。

**请求体**：无（忽略）。

**执行规则**：

- 最多检查 **50** 个未归档、未删除的对象（`listObjects` 默认顺序）。
- 只取 `role=primary`、`parseStatus=succeeded`、未软删除的内容引用；按 `pageSize=100` 拉取 RAGFlow 分块，拼成图谱文本（标题、类型、库别、状态、描述、分类、标签 + 正文）。
- `file_source` 为 `pakp:obj:{objectId}:{sha256 前 12 位}`；同一对象已有相同哈希的文档 → 计入 `unchanged`，不重复抽取。
- 内容变化时先删除该对象的旧版本文档，再写入新版本。
- 没有解析成功主内容的对象进 `skipped`，不算失败。

**响应**：`200`

```json
{
  "candidates": 12,
  "submitted": 3,
  "unchanged": 8,
  "skipped": [{ "objectId": "01...", "title": "示例", "reason": "还没有解析成功的主内容" }],
  "removed": 1,
  "errors": []
}
```

| 字段 | 说明 |
|------|------|
| `candidates` | 本轮参与检查的对象数（≤ 50） |
| `submitted` | 已送进 LightRAG、等待抽取的对象数 |
| `unchanged` | 内容哈希未变、跳过的对象数 |
| `skipped` | 无可构图内容的对象及原因 |
| `removed` | 清理掉的旧版本图文档数 |
| `errors` | 单个对象处理失败明细（`objectId`、`title`、`message`），不影响其他对象 |

**主要错误**：401 未登录；500 无法构造 LightRAG / RAGFlow 客户端。

---

### 9.4 `GET /api/graph/status`

汇总 LightRAG 中**当前账号拥有**的业务对象的图文档状态（按 `file_path` 的 `pakp:obj:{objectId}:` 前缀映射回对象，再按归属过滤）。

**响应**：`200`

```json
{
  "total": 2,
  "byStatus": { "PROCESSED": 1, "FAILED": 1 },
  "counts": { "processed": 1, "extracting": 0, "queued": 0, "failed": 1, "unknown": 0 },
  "objects": [
    {
      "objectId": "01...",
      "title": "FDE100 案例集_江苏篇",
      "docId": "doc-...",
      "status": "FAILED",
      "state": "failed",
      "error": "抽取超时：本地模型过慢",
      "errorRaw": "C[1/4]: doc-...-chunk-000: ",
      "chunksCount": 4,
      "updatedAt": "2026-11-13T08:12:00"
    }
  ],
  "failed": [{ "objectId": "01...", "error": "抽取失败（未返回原因）" }],
  "diagnosis": {
    "checkedAt": "2026-11-13T13:56:02.110Z",
    "ok": true,
    "latencyMs": 210,
    "message": "模型服务可连接（api.deepseek.com，210ms），但抽取仍然失败，请查看 LightRAG 引擎日志；也可以到「系统 → 大模型」测试连接后重新抽取。"
  }
}
```

- `byStatus` 的键是 LightRAG 原始状态（实测 `PENDING` / `PROCESSING` / `PROCESSED` / `FAILED`），按对象选中那条文档的状态计数。
- `counts` 把原始状态归并为五个应用态：`processed` / `extracting` / `queued` / `failed` / `unknown`，供页面直接显示。
- `state = failed` 时，`error` 是归一后的可读原因（六类：``抽取超时：本地模型过慢``、``抽取服务连接失败：请确认 LightRAG 与模型服务已启动``、``抽取失败：模型接口的密钥或权限被拒绝``、``抽取失败：模型接口限流或额度不足``、``抽取失败（未返回原因）``、``抽取失败：<首行摘要>``），`errorRaw` 始终是 LightRAG 原文；非失败态两者都为 `null`。
- `diagnosis` 是**模型端点探测结论**，只在本次统计里存在失败对象时才有值，否则为 `null`：`ok` 为 `true` 表示端点可达、`false` 表示不可达或用不了、`null` 表示拿不到可探测地址；`message` 是可直接展示的中文结论与下一步。探测按当前生效配置（库内 → 环境变量 → `infra/lightrag/.env` → 内置默认）发起 `GET {baseUrl}/models`（Ollama 原生走 `/api/tags`），3 秒超时、结论缓存 30 秒；密钥只进请求头，不出现在响应或文案里。
- 同一对象存在多个版本时只取当前应展示的一条（按状态优先级挑选），不做逐条罗列。
- 手工放入 LightRAG、未带 `pakp:` 前缀的文档，以及其他账号的对象都不计入。

**主要错误**：401 未登录；500 LightRAG 失败。

---

### 9.5 `POST /api/graph/retry`

重新抽取**失败**态的对象（当前账号拥有的对象）。只重投当前状态为 `failed` 的图文档，非失败对象返回 `skipped`，抽取仍在 LightRAG 后台进行，进度以 `GET /api/graph/status` 为准。不会同步 RAGFlow 内容，只针对图抽取层——若对象主内容还没解析成功，直接返回失败并提示先完成内容解析。

**权限**：`content:sync`。

**请求体**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `objectIds` | `string[]` | 要重新抽取的对象 id 数组，1–20 个；重复项按一次算，非字符串项被忽略 |

**示例**：

```json
{ "objectIds": ["01M786QGYP6NXAPHPPW4GCHJCF"] }
```

**响应**：`200`

```json
{
  "requested": 1,
  "resubmitted": 1,
  "results": [
    { "objectId": "01M786QGYP6NXAPHPPW4GCHJCF", "title": "FDE100 案例集_江苏篇", "outcome": "resubmitted", "message": null }
  ]
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `requested` | number | 去重后请求的对象数（≥ 1，≤ 20） |
| `resubmitted` | number | 已重新投递抽取的数量 |
| `results[]` | array | 每个对象的处理结果，顺序与去重后的请求 id 一致 |
| `results[].objectId` | string | 对象 id |
| `results[].title` | string | 对象标题（用于前端展示，不是 id 短码） |
| `results[].outcome` | `"resubmitted" \| "skipped" \| "failed"` | `resubmitted` 已投递；`skipped` 不是失败态（已完成 / 抽取中 / 排队 / 无记录）；`failed` 这次重试没投递 |
| `results[].message` | string \| null | 未投递时的原因：对象不存在或不属于当前账号 / 已经完成抽取，无需重试 / 正在抽取，等它结束再试 / 还在排队，等它开始再试 / 没有可重试的失败记录，先刷新进度 / 还没有解析成功的主内容，先完成内容解析再重试 |

**主要错误**：
- 400 `objectIds` 不是数组；为空；超过 20 个。
- 401 未登录；403 缺 `content:sync`。
- 500 无法构造 LightRAG / RAGFlow 客户端。

> 重试不等于同步：同步（`POST /api/graph/sync`）负责把内容写进 LightRAG；重试（本接口）只负责对已经入图但抽取失败的对象重发。若失败原因是「模型接口限流或额度不足」，短期内重复重试大概率再次失败，建议先在「系统 → 大模型」里换外部模型或补充额度。

---

### 9.6 `POST /api/graph/query`

图增强问答：同时使用实体关系与内容片段，返回答案与来源业务对象。

**请求体**：

```json
{ "q": "品牌蓝是什么？它的对比度要求是多少？" }
```

- `q` 必填，1–200 字符；缺失或非字符串返回 400。
- 查询模式固定 `mix`（图谱 + 向量）。

**响应**：`200`

```json
{
  "question": "品牌蓝是什么？",
  "response": "品牌蓝是……",
  "references": [
    { "objectId": "01...", "title": "设计系统色彩规范", "type": "asset", "library": "internal" }
  ]
}
```

- `response` 为纯文本（可能含 Markdown 标题），前端按 `white-space: pre-wrap` 渲染。
- `references` 只包含 `pakp:obj:` 前缀且属于当前用户的对象；同一对象去重。没有可映射引用时为空数组。
- **可能很慢**：本机 CPU 实测约 94 秒，适配器超时 180 秒。调用方应设置 ≥ 180 秒的超时，不要在页面同步阻塞之外的地方重试。

**主要错误**：400 `q` 非法；401 未登录；500 LightRAG 请求失败或超时。

---

### 9.7 `GET /api/graph/entity/documents`

按实体名反查「哪些本账号的对象提到了它」——图谱详情卡「相关文档」用的就是这条。

**查询参数**：

| 参数 | 取值 | 说明 |
|------|------|------|
| `label` | 字符串，trim 后 1–100 字符 | 实体名（与 `GET /api/graph/labels` 返回的标签一致）；缺失或空 → 400，超长 → 400 |

行为：取该实体在 LightRAG 的 1 跳子图，从节点的 `file_path` 解析出 `pakp:obj:` 归属，只保留当前账号拥有、且未删除的对象；最多回查 50 个候选、按标题（中文排序）返回前 10 条。来源路径为空或一个都解析不出时，退回按实体名做词法检索。

**响应**：`200`，**空数组是正常结果**（实体属于别的账号的文档，或来源信息缺失且词法也没命中），不返回 404。

```json
{
  "documents": [
    {
      "objectId": "01JBDEMO000000000000000000",
      "title": "第一篇长文",
      "type": "work",
      "library": "external"
    }
  ],
  "truncated": false
}
```

| 字段 | 说明 |
|------|------|
| `documents[].objectId` | 对象 ULID，前端据此跳 `/workspace/{id}` |
| `documents[].title` | 标题 |
| `documents[].type` | `asset` \| `work` |
| `documents[].library` | `internal` \| `external` |
| `truncated` | 候选被截断或命中超过 10 条时为 `true` |

**主要错误**：400 `VALIDATION_FAILED`（`label` 缺失 / 空 / 超长）、401、403（缺 `object:read`）、500 LightRAG 请求失败。

---

## 10. Logto 登录路由（浏览器跳转，非 JSON 接口）

三条路由供页面跳转使用，**不要**在脚本里当 JSON API 调用。

| 方法 | 路径 | 行为 |
|------|------|------|
| GET | `/api/logto/sign-in` | 302/307 跳转到 Logto 授权页；回调地址为 `${APP_URL}/api/logto/sign-in-callback`，登录成功后回 `/workspace` |
| GET | `/api/logto/sign-in-callback` | 处理授权码、写入会话 Cookie，然后重定向到 `/workspace` |
| GET | `/api/logto/sign-out` | 清除会话，重定向到 `/` |

前提条件：

- 仅在 `AUTH_MODE=logto` 且 `LOGTO_ENDPOINT`、`LOGTO_APP_ID`、`LOGTO_APP_SECRET`、`LOGTO_COOKIE_SECRET` 均已配置时可用；缺任一变量会抛错（接口返回 500），**不会**静默降级为未登录。
- `AUTH_MODE=mock` / `disabled` 时页面不展示登录入口；路由本身仍存在，但调用会因缺少 Logto 配置而失败。
- 生产环境 Cookie 带 `Secure`；`APP_URL` 默认 `http://localhost:3000`。

前端入口：首页在 `AUTH_MODE=logto` 时显示「登录」按钮（`/api/logto/sign-in`），工作台侧栏显示「退出」（`/api/logto/sign-out`）；`mock` / `disabled` 下两个入口都不渲染。

> 浏览器内完整登录（换码并进入 `/workspace`）已于 2026-11-11 用测试账号 `pakp_test` 端到端验证；操作过程见 [08_RUN_LOG.md](08_RUN_LOG.md)。

---

## 11. curl 示例（`AUTH_MODE=mock`，本地直接可用）

开发环境默认就是 `AUTH_MODE=mock`，无需登录、无需 Cookie。

```bash
BASE=http://localhost:3000

# 1. 健康检查
curl -s $BASE/api/health

# 2a. 先确保标签在词表里（未知标签会让下一步报 400 TAG_NOT_FOUND）
curl -s -X POST $BASE/api/vocabulary/tags \
  -H 'Content-Type: application/json' \
  -d '{"label": "长文"}'

# 2. 新建作品（作品固定从 draft 开始；category 必须是启用中的分类 code）
curl -s -X POST $BASE/api/objects \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "work",
    "title": "第一篇长文",
    "library": "internal",
    "category": "article",
    "tags": ["长文"]
  }'

# 3. 列出作品：默认不含已归档、已删除，默认 100 条
curl -s "$BASE/api/objects?type=work&library=internal"

# 4. 关键字 + 分类 + 排序 + 分页（非法值一律 400）
curl -s -G "$BASE/api/objects" \
  --data-urlencode "q=知识" \
  --data-urlencode "category=article" \
  -d "status=draft&sort=created&limit=20&offset=0"

# 5. 读取单个对象（他人对象 / 已删除 都返回 404）
curl -s $BASE/api/objects/<id>

# 6. 编辑标题（expectedRevision 必填，取上一步返回的 revision）
curl -s -X PATCH $BASE/api/objects/<id> \
  -H 'Content-Type: application/json' \
  -d '{ "expectedRevision": 1, "title": "第一篇长文（修订）" }'

# 7. 状态迁移 draft -> finished
curl -s -X POST $BASE/api/objects/<id>/status \
  -H 'Content-Type: application/json' \
  -d '{ "to": "finished", "expectedRevision": 2 }'

# 8. 跨库迁移（reason 必填）
curl -s -X POST $BASE/api/objects/<id>/library \
  -H 'Content-Type: application/json' \
  -d '{ "to": "external", "reason": "来源待核验", "expectedRevision": 3 }'

# 9. 查迁移审计（时间正序；从未迁移返回 []）
curl -s $BASE/api/objects/<id>/library

# 10. 归档 / 取消归档
curl -s -X POST $BASE/api/objects/<id>/archive \
  -H 'Content-Type: application/json' \
  -d '{ "archived": true }'

# 11. 上传主内容（multipart；25 MB 以内，空文件会被拒绝）
curl -s -X POST $BASE/api/objects/<id>/content \
  -F "file=@note.txt" \
  -F "role=primary" \
  -F "documentName=第一篇长文.txt"

# 12. 追加一个附件（每次上传生成新的 content_key）
curl -s -X POST $BASE/api/objects/<id>/content \
  -F "file=@appendix.pdf" \
  -F "role=attachment"

# 13. 手动催一轮 outbox 投递（返回 claimed / done / failed）
curl -s -X POST $BASE/api/sync/run

# 14. 手动催一轮解析状态轮询（返回 checked / started / running / succeeded / failed / errors）
curl -s -X POST $BASE/api/parse/run

# 15. 列出对象的内容引用（含 parseStatus / syncState）
curl -s $BASE/api/objects/<id>/content

# 16. 下载内容原文（refId 取自上一步返回的 id；响应是文件流）
curl -s -D headers.txt -o downloaded.bin \
  "$BASE/api/objects/<id>/content/<refId>"

# 17. 内容检索（q 必填；limit 1-50，默认 10；threshold 0-1，默认 0.2；mode 默认 hybrid）
curl -s -G "$BASE/api/search" \
  --data-urlencode "q=知识管理" \
  -d "limit=10&library=internal&threshold=0.2&mode=hybrid"

# 17b. 只用词法（首页预览走这条，不碰 RAGFlow）
curl -s -G "$BASE/api/search" \
  --data-urlencode "q=复盘 -tag:模板" \
  -d "mode=lexical&limit=8"

# 18. 软删除（预期 204，无响应体）
curl -s -i -X DELETE $BASE/api/objects/<id>

# 19. 图谱实体列表与某个实体的两层邻域
curl -s $BASE/api/graph/labels
curl -s -G "$BASE/api/graph" \
  --data-urlencode "label=品牌蓝" -d "depth=2"

# 20. 同步对象内容进 LightRAG（返回后仍在后台抽取，在 LightRAG 里耗时数分钟）
curl -s -X POST $BASE/api/graph/sync
curl -s $BASE/api/graph/status

# 21. 图增强问答（可能约 90 秒，curl 不要设太短的超时）
curl -s --max-time 180 -X POST $BASE/api/graph/query \
  -H "Content-Type: application/json" \
  --data-binary @question.json

# 22. 读词表：分类 + 标签 + 使用次数
curl -s $BASE/api/vocabulary

# 23. 新增分类 → 改名 / 排序 → 删除（被引用时先迁移到 uncategorized）
curl -s -X POST $BASE/api/vocabulary/categories \
  -H "Content-Type: application/json" \
  -d '{"label":"podcast"}'
curl -s -X PATCH $BASE/api/vocabulary/categories/podcast \
  -H "Content-Type: application/json" \
  -d '{"label":"Podcast","sortOrder":70}'
curl -s -X DELETE "$BASE/api/vocabulary/categories/podcast?migrateTo=uncategorized"

# 24. 标签：新增 / 改名 / 合并 / 删除
curl -s -X POST $BASE/api/vocabulary/tags \
  -H "Content-Type: application/json" \
  -d '{"label":"ai"}'
curl -s -X PATCH $BASE/api/vocabulary/tags/<tagId> \
  -H "Content-Type: application/json" \
  -d '{"label":"AI"}'
curl -s -X POST $BASE/api/vocabulary/tags/<tagId>/merge \
  -H "Content-Type: application/json" \
  -d '{"targetLabel":"AI"}'
curl -s -X DELETE $BASE/api/vocabulary/tags/<tagId> \
  -H "Content-Type: application/json" \
  -d '{"removeFromObjects":true}'

# 25. 大模型配置：读 → 保存 → 测试 → 应用（密钥只写不读）
curl -s $BASE/api/settings/llm
curl -s -X PUT $BASE/api/settings/llm \
  -H "Content-Type: application/json" \
  -d '{"provider":"deepseek","baseUrl":"https://api.deepseek.com","model":"deepseek-chat","apiKey":"sk-…"}'
curl -s -X POST $BASE/api/settings/llm/test \
  -H "Content-Type: application/json" \
  -d '{"baseUrl":"https://api.deepseek.com","model":"deepseek-chat","apiKey":"sk-…"}'
curl -s -X POST $BASE/api/settings/llm/apply

# 26. 重新抽取失败对象（1–20 个）
curl -s -X POST $BASE/api/graph/retry \
  -H "Content-Type: application/json" \
  -d '{"objectIds":["01M786QGYP6NXAPHPPW4GCHJCF"]}'

# 27. 批量导入：建作业（autoExtract 省略即 true；返回 201）
curl -s -X POST $BASE/api/import/jobs \
  -H "Content-Type: application/json" \
  -d '{"name":"十一月资料"}'

# 28. 逐份上传（一次一个文件，字段名固定为 file）
curl -s -X POST $BASE/api/import/jobs/<jobId>/items \
  -F "file=@选题四象限法.md"

# 29. 看进度与总结（items 逐条给 stage / error / assetsCreated）
curl -s $BASE/api/import/jobs/<jobId>
curl -s $BASE/api/import/jobs

# 30. 单条重试 / 取消作业（取消不删已建草稿与资产）
curl -s -X POST $BASE/api/import/items/<itemId>/retry
curl -s -X POST $BASE/api/import/jobs/<jobId>/cancel

# 31. 提炼这批（只入队；返回 { job, queued }，重复调用 409）
curl -s -X POST $BASE/api/import/jobs/<jobId>/extract

# 32. 看 / 调提炼预算（0 表示不限，其余 20–20000；越界 400 并指名 field）
curl -s $BASE/api/settings/import
curl -s -X PUT $BASE/api/settings/import \
  -H "Content-Type: application/json" \
  -d '{"batchLimit":800,"dailyLimit":2000}'
```

`<id>` 替换为上一步返回的对象 `id`，`<refId>` 替换为内容引用列表里的 `id`，`<tagId>` 替换为 `GET /api/vocabulary` 返回的标签 `id`；示例里的 `revision` 需要按实际返回值调整。中文请写进 `.json` 文件再用 `--data-binary @x.json` 提交（例如 `{"label":"播客"}`），Windows 下不要把中文直接内联在 `-d` 里。词表写接口在 `AUTH_MODE=mock` 下直接放行（本地身份恒为管理员）。

内容上传、解析轮询、内容下载与检索都依赖真实 RAGFlow：`.env.local` 里要有 `RAGFLOW_BASE_URL` 与 `RAGFLOW_API_KEY`，缺任一项这些接口返回 500（对象增删改查与 `/api/health` 不受影响）。检索在 dataset 尚未创建时返回空结果而不是错误。

图谱接口依赖本机 LightRAG：`.env.local` 里要有 `LIGHTRAG_BASE_URL`（默认 `http://127.0.0.1:9621`）与 `LIGHTRAG_API_KEY`；LightRAG 未启动或密钥不对时返回 500。图谱内容来自 RAGFlow 已解析的主内容，两者都可用才有意义。

---

## 12. 批量导入（ADR-032）

批量导入把「一堆杂格式文件」变成「外库作品草稿 + 可选的 AI 分类与自动提炼」。导入接口都要 `object:write`，只能看到 / 操作自己账号下的作业（跨账号一律 404）；提炼预算接口另需 `settings:read` / `settings:write`（见 12.9）。页面入口是 `/import`，ADR-041 起分「批量导入 / 批量提炼」两个分区（`/import?tab=import|extract`，缺省 `import`），两个分区共用同一套接口。

阶段顺序就是进度真相：`uploaded → parsing → converting → classifying → ready → extracting → done`；任一步失败落 `failed`，内容重复落 `skipped`；自动提炼被停下（未开自动提炼 / 达到上限 / 未绑模型）的条目落终态 `pending_extract`（界面「未提炼」），只能被「提炼这批」放回 `ready`（界面「待提炼」）。两个中文说法不同：「待提炼」是在队列里等提炼的中间阶段，「未提炼」是已经停下来等人处理的终态。服务端每 5 秒跑一轮 `import-worker-runtime` 推进条目，只按数据库状态工作，进程重启自动续跑；`IMPORT_WORKER_ENABLED=false` 可整体关掉（`IMPORT_WORKER_INTERVAL_MS` 可调间隔，下限 5 秒）。

每个文件落成一个草稿：`type=work`、`library=external`、`status=draft`、`origin=imported`、`source=imported`，并自动挂标签「批量导入」。`.md` / `.markdown` / `.txt` 直接作主内容（跳过 converting）；其余格式先以 `attachment` 交给 RAGFlow 解析，解析完成后把分块拼成 Markdown，再以 `primary` 挂回同一草稿。分类与标签来自词表，模型可以新建缺失词条，但要过置信度闸门（标签 0.7、分类 0.8），新建标签每次作业最多 5 个、分类最多 2 个。

| 限制项 | 值 |
|---|---|
| 单作业文件数 | 100 |
| 单文件大小 | 25 MB |
| 允许扩展名 | `.pdf` `.doc` `.docx` `.ppt` `.pptx` `.xls` `.xlsx` `.txt` `.md` `.markdown` `.csv` `.json` `.html` `.htm` `.eml` `.png` `.jpg` `.jpeg` `.webp` |
| 提炼调用上限（本批） | 默认 400 次（`import:extract:batch_limit`，见 12.9）；0 表示不限，可调 20–20000。分类调用不计入 |
| 提炼调用上限（每日） | 默认 1200 次（`import:extract:daily_limit`，全部导入作业当天合计）；0 表示不限 |
| 单条越界余量 | 预算在进入提炼前判定，最后一条最多越界 6 次调用（1 次提炼 + 至多 5 条候选各 1 次评分） |
| 单条自动重试 | 2 次（不含首次） |
| 连续失败熔断 | 同一作业连续 5 条失败即整单 `failed` |
| 解析等待上限 | 30 分钟，超时判该条失败 |

### 12.1 `POST /api/import/jobs`

建作业。正文可省略；`name` 默认「批量导入 YYYY-MM-DD HH:mm」（服务端本机时间），最长 100 字；`autoExtract` 默认 `true`，设 `false` 就只做解析 → 转 Markdown → 分类，草稿落终态「未提炼」（`stage=pending_extract`），作业收尾为「部分完成」。建作业时顺带确保词表里有「批量导入」标签。

`category`（可选，ADR-036）：把这个作业的大类钉死，名称或分类 code 都可以。命中现有分类就直接用；没有就按词表规则新建一个；分类已停用则拒绝。给了 `category` 之后，AI 只判断小类（标签），不再新建分类，也不会改大类。

请求：

```json
{ "name": "十一月资料", "autoExtract": true, "category": "姜胡说知识库" }
```

响应 `201`：作业对象（字段见 12.5）。

错误：`400 VALIDATION_FAILED` —— `name` 不是字符串或超过 100 字，`autoExtract` 不是布尔值，`category` 不是字符串 / 超过 12 字 / 名称为空，或该分类已停用。

### 12.2 `POST /api/import/jobs/{id}/items`

逐份上传，`multipart/form-data`，文件字段名固定为 `file`。刻意一次一个文件：`formData()` 会把整包读进内存，100 × 20 MB 不可接受；逐份还能量出单文件进度与重复。

响应 `201`：

```json
{
  "item": { "id": "…", "stage": "uploaded", "filename": "选题四象限法.md", "objectId": "…" },
  "duplicate": false,
  "duplicateOf": null
}
```

命中重复（同一作业内重复，或本账号其它对象已有相同内容）不报错：插入一条 `stage=skipped` 的条目，返回 `duplicate: true` 与 `duplicateOf: { objectId, filename, title }`，不再消耗解析与模型额度。上传 RAGFlow 失败时请求仍是 `201`，但该条目为 `failed` 并写 `error`，不让整个请求无痕失败。

错误：`400`（缺 `file`、文件名为空、文件为空、扩展名不在白名单、超过 25 MB、已满 100 个）、`404`（作业不存在或不属于你）、`409 CONFLICT`（作业已 `done` / `partial` / `failed` / `cancelled`，文案「作业已结束，不能再上传文件」）。

### 12.3 `GET /api/import/jobs`

返回 `{ "jobs": [作业对象…] }`：当前账号最近 50 条，按创建时间倒序。

### 12.4 `GET /api/import/jobs/{id}`

返回 `{ "job": {…}, "items": [条目对象…] }`，条目按上传顺序。跨账号 404。

### 12.5 作业与条目字段

作业对象：

| 字段 | 说明 |
|---|---|
| `id` / `name` | 作业标识与名称 |
| `status` | `queued` / `running` / `done` / `partial` / `failed` / `cancelled`（`paused` 只在数据模型里预留，worker 不会写入）。`partial`（「部分完成」）是收尾态：没有进行中的条目、但还有未提炼的草稿，只能「提炼这批」继续 |
| `autoExtract` | 是否自动提炼 |
| `categoryCode` | 作业钉死的大类 code；`null` 表示交给 AI 判断（ADR-036） |
| `total` / `done` / `failed` / `skipped` / `pendingExtract` | 进度计数；`pendingExtract` 是停在「未提炼」的条目数。四个计数由条目派生，恒有 `done + failed + skipped + pendingExtract = total` |
| `modelCalls` | 已用模型调用累计数（分类 + 提炼 + 评分；分类计入这里，但不计入提炼预算） |
| `modelCallLimit` | **本批提炼上限**（取设置项 `batch_limit`，默认 400；字段名沿用旧名，语义自 ADR-040 起改为「本批」） |
| `extractCallsUsed` | 本批已用的提炼调用数 = `extract_calls − extract_budget_base` |
| `extractBatch` | 最近一次入队的**批次进度**：`{ total, done, failed, remaining, startedAt }`；从未入队（或这一批一条都没放回）时为 `null`。口径见下方说明 |
| `summary.newTags` | 本次新建的标签 |
| `summary.newCategories` | 本次新建的分类 `[{ code, label }]`，`code` 可直接链到词表页 |
| `summary.modelCalls` / `summary.assetsCreated` | 与 `modelCalls`、条目 `assetsCreated` 之和一致 |
| `summary.stopReason` | 非空表示这一批自动提炼没跑完：未开自动提炼 / 达到本批上限 / 今日额度用完 / 未绑定大模型；此时对应草稿的 `stage` 是 `pending_extract` |
| `error` | 整单失败原因（例如连续 5 条失败） |
| `createdAt` / `updatedAt` | ISO 时间 |

条目对象：`id`、`jobId`、`filename`、`sizeBytes`、`mime`、`contentHash`、`objectId`（对应草稿，重复文件为被命中的对象）、`stage`（`uploaded` / `parsing` / `converting` / `classifying` / `ready` / `extracting` / `done` / `pending_extract` / `failed` / `skipped`；`pending_extract` 是终态，只能被 12.8 / 12.10 放回 `ready`）、`attempts`、`error`（`pending_extract` 时是停止原因文案）、`aiCategory`（分类名称；作业钉了大类时恒为该大类名，模型没给出分类时为 `null`）、`aiTags`、`aiConfidence`、`assetsCreated`、`createdAt`、`updatedAt`。

**`extractBatch` 的口径**（迁移 `drizzle/0017_import_extract_batch.sql`）：

- `total` 是**这一批真的被放回队列**的条目数，不是作业总条目数——额度半路停下时，停下后归位的条目仍算在本批里，落进 `remaining`。`done` / `failed` 是这批条目当前的阶段；`remaining = max(0, total − done − failed)`。
- 批次归属只看条目上的 `import_items.extract_batch_at`：入队时与 `import_jobs.extract_started_at` 写成同一个时间戳，`startedAt` 就是它。**不用 `updated_at` 推导**——重试、租约归位都会改写它，按时间窗算会把上一批或后来重试的条目混进来。
- 百分比不在接口里算：`remaining` 每天推进都会变，界面按 `(done + failed) / total` 显示进度，所以「完成 + 失败」满格即这批结束（失败的不重试就永远不算完成）。
- 0017 的回填只照顾迁移瞬间 `status = 'running'` 且本批窗口内更新过条目的作业；其余历史批次没有可信基线，`extract_batch_at` 保持 `NULL`，接口如实返回 `extractBatch: null`，不臆造数字。旧作业要看到进度，重新点一次 12.8 / 12.10 即可。
- 索引 `import_items_batch_idx (job_id, extract_batch_at)` 支撑上面两个查询（按作业 + 批次读条目）。

### 12.6 `POST /api/import/jobs/{id}/cancel`

只停止后续推进，**不删除**已建草稿与已提炼资产（ADR-032 第 10 条）。已取消的作业再取消是幂等的；对 `done` / `partial` / `failed` 作业取消返回 `409 CONFLICT`（「作业已结束，不能取消」——`partial` 已收尾，此时只能「提炼这批」，见 12.8）。响应为作业对象。

### 12.7 `POST /api/import/items/{id}/retry`

单条从失败前的阶段继续（`resumeStage`），不清空已完成步骤，`attempts` 归零，并把所属作业拉回 `running`。响应为条目对象。

错误：`404`（条目不存在或不属于你）、`409 CONFLICT`（作业已取消 / 该条已完成 / 重复已跳过 / 仍在处理中 / 没有可重试的内容 / **该条停在未提炼**——文案「该条停在未提炼，请用「提炼这批」或打开草稿单独提炼」）。

### 12.8 `POST /api/import/jobs/{id}/extract`

「提炼这批」：把停在「未提炼」的草稿放回队列。接口**只做 CAS 入队**，不跑长任务；执行仍由同一个 worker、同一套租约推进，状态机只有一条路径：`pending_extract → ready → extracting → done | failed`。无请求体。

响应 `200`：

```json
{ "job": { "id": "…", "status": "running", "pendingExtract": 3, "extractCallsUsed": 0 }, "queued": 3 }
```

`queued` 是本次放回队列的条目数（含该作业遗留的 `ready`）。

判定顺序（一个事务，先读后 CAS）：

1. 作业不存在或不属于你 → `404`；
2. `cancelled` → `409`「作业已取消，不能提炼」；`queued` / `running` → `409`「作业正在推进，不能重复提炼」；
3. `done` 且没有未提炼条目 → `200 { "queued": 0 }`，不改状态；
4. CAS：`status IN ('partial','failed') → 'running'`，同时把批次基线重置为当前 `extract_calls`、写 `extract_started_at`、清空上一轮 `stopReason`；`changes = 0` → `409`「作业没有待提炼的草稿，或状态已变化，请刷新后重试」；
5. 把该作业 `stage IN ('pending_extract','ready')` 且未被租用的条目改回 `ready`，`attempts` 归零。

幂等与并发：效果幂等（重复点击不会二次入队，也不会二次重置预算基线），但**响应不幂等**——第二次调用返回 `409`。客户端在请求飞行期间必须禁用按钮，服务端 CAS 兜底；实测对同一作业并发两次只会有一次 `200 { "queued": 3 }`，另一次 `409`。

日志：入队成功打一行 `[import] batch start job=<id> queued=<N> base=<批次基线>`；每次因预算 / 模型 / 开关停下打一行 `[import] batch stop job=<id> reason=<per_batch|daily|no_model|auto_off> used=<u>/<l> pending=<n>`。

这一批的进度不在响应里，随后续轮询 `GET /api/import/jobs` 或 `GET /api/import/jobs/{id}` 读作业对象的 `extractBatch`（见 12.5）。要一次提炼多个作业，用 12.10。

### 12.9 导入提炼预算：`GET` / `PUT /api/settings/import`

导入提炼预算（ADR-040），仅管理员。两个上限**只约束提炼**：分类调用不计入。

`GET`（需 `settings:read`）响应：

```json
{
  "batchLimit": 400,
  "dailyLimit": 1200,
  "dailyUsed": 0,
  "dailyDate": "2026-11-15",
  "source": "default"
}
```

| 字段 | 说明 |
|---|---|
| `batchLimit` | 一次「提炼这批」最多消耗的提炼调用数；作业运行期那一次自动提炼算第 0 批，同样受它约束。`0` 表示不限 |
| `dailyLimit` | 全部导入作业当天累计的提炼调用数；`0` 表示不限 |
| `dailyUsed` / `dailyDate` | 当天已用与对应的本地日期（`YYYY-MM-DD`） |
| `source` | `saved` 表示两个上限都保存过；否则 `default`（任一缺失或非法时回退默认值，前端文案「含默认值」与此一致；不回退到逐字段来源） |

`PUT`（需 `settings:write`）请求体只写想改的字段，至少给一项：

```json
{ "batchLimit": 800, "dailyLimit": 2000 }
```

合法值是整数 `0`（不限）或 `20–20000`。非整数、越界、两项都没给 → `400 VALIDATION_FAILED`，`details.field` 指名 `batchLimit` / `dailyLimit`，不静默纠正。上限在每次进入提炼前读取，所以保存后**下一次判定**就用新值（正在跑的批次也会受影响），已经跑完的批次不变；响应与 `GET` 同形。

保存写一条审计：动作 `settings.import.update`（`targetType: settings`、`targetId: import:extract`，`detail` 只含本次改动的字段）。

> 逐份继续提炼仍走草稿侧 `POST /api/objects/{id}/extract`（见 4.13），本接口是「整单继续提炼」的入口（取代 ADR-032 第 7 条「没有整单续跑接口」的口径）。

### 12.10 `POST /api/import/extract`（一键提炼全部）

把**多个作业**里停在「未提炼」的草稿一次放回队列（ADR-041）。与 12.8 的差别只有两点：目标可以是多个作业；**单个作业被拒不影响其余作业**。入队逻辑完全复用 `queueExtractBatch`——同一个事务、同一套 CAS、同一条 `pending_extract → ready → extracting → done | failed` 状态机，本接口不重写入队规则，仍然只入队、不跑长任务。

**请求体可省略**：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `jobIds` | string[] | 否 | 要入队的作业 id。省略或 `null` → 本人**全部**「状态为 `partial` / `failed` 且未提炼数 > 0」的作业，按建作业时间正序；显式 `[]` → 一个都不选，返回全零结果 |

`jobIds` 元素必须是字符串：去首尾空白、丢弃空串、按出现顺序去重后最多 **100** 个。元素不是字符串、或去重后超过 100 个 → `400 VALIDATION_FAILED`（`details.field = "jobIds"`，超限时另带 `details.max = 100`）；请求体不是合法 JSON → `400`「请求体不是合法 JSON」；是合法 JSON 但不是对象（数组、字符串、数字、`null`）→ `400`「请求体必须是 JSON 对象」。空请求体按 `{}` 处理，等同「本人全部」（通则见 1.5）。

```json
{ "jobIds": ["01JBDEMO000000000000000001", "01JBDEMO000000000000000002"] }
```

**响应** `200`：

```json
{
  "queued": 587,
  "jobs": [
    { "id": "01JBDEMO000000000000000001", "queued": 402 },
    { "id": "01JBDEMO000000000000000002", "queued": 185 }
  ],
  "blocked": [
    { "id": "01JBDEMO000000000000000003", "reason": "作业正在推进，不能重复提炼" }
  ],
  "skipped": 1
}
```

| 字段 | 说明 |
|---|---|
| `queued` | 所有作业合计放回队列的条目数（含各作业遗留的 `ready`） |
| `jobs` | 真正入队了的作业与各自的条数；`queued` 为 0 的作业不出现在这里 |
| `blocked` | 被拒的作业与原因，逐条给界面展示；不影响其余作业 |
| `skipped` | 传了（或命中缺省集合）但这次没有可入队条目的作业数（含 `done` 作业），这些作业一个字段都不改 |

`blocked[].reason` 的取值：

| 文案 | 何时 |
|---|---|
| `不存在或无权访问` | 作业不存在，或属于别的账号（逐单的 404 不进 HTTP 状态，统一记成这句） |
| `作业已取消，不能提炼` | 作业 `cancelled` |
| `作业正在推进，不能重复提炼` | 作业 `queued` / `running`，含并发的另一次点击已抢先入队 |
| `作业没有待提炼的草稿` | 单作业 CAS 时状态已变化（并发抢占等），该单拿到的 409 归到这句 |
| `入队失败，请稍后重试` | 服务端意外异常（另打一行 `console.error`） |

**部分成功语义**：逐单 `requireJobRow` + `queueExtractBatch`，每单单独 try/catch。8 个作业里 1 个正在跑、1 个已取消，其余 6 个照常入队，整次请求仍是 `200`。调用方**不要把 `blocked` 当请求失败**，也不要因为 `blocked` 非空就整体重试——重试只会让已入队的作业再撞一次「作业正在推进」。

**缺省集合的边界**：只有 `status IN ('partial','failed')` 且作业计数 `pendingExtract > 0` 的作业会被选中，`queued` / `running` / `done` / `cancelled` 不在缺省集合内。显式 `jobIds` 有 100 个的硬上限，缺省集合本身不截断——想一次覆盖全部就省略 `jobIds`；非要逐个指定时按 `GET /api/import/jobs`（≤50 条）分批传。

日志：`[import] bulk extract jobs=<候选数> queued=<合计条数> blocked=<被拒数>`。

> 12.8 的单作业入口不废弃：它回整份作业对象，适合「就这一单」；一键提炼只回汇总，进度看 12.5 的 `extractBatch`。

---

## 13. 尚未实现（不要按这些能力设计调用方）

以下能力**当前代码中不存在**，本文不作契约承诺：

| 能力 | 现状 |
|------|------|
| 内容删除 / 附件解绑 | 未实现。没有删除某条 `content_ref`、列出对象全部附件或解绑单个附件的接口；删除只能走对象级 `DELETE` + worker（整对象全部文档） |
| RAGFlow 问答会话 | 未实现。检索接口只返回召回片段，不组装上下文、不调用 chat model，也没有多轮会话 |
| 图谱多用户隔离 | 未实现。LightRAG 图 / 问答路由绑定单实例默认 workspace，`/api/graph/*` 只适用于单用户本机部署（见第 9 节顶部说明） |
| 图谱自动同步 | 未实现。没有定时同步或对象变更后自动入图；只能手动 `POST /api/graph/sync`，且单轮最多 50 个对象 |
| 图谱实体 / 关系编辑 | 未实现。实体与关系只来自 LightRAG 抽取，不能改名、合并或手工补边 |
| 列表总数 / 游标 | 未实现。`GET /api/objects` 只返回数组，没有 `total`、页码或游标 |
| 多用户权限 / 角色 / 共享 | 部分实现（ADR-019）：15 项权限 × 4 个系统角色，接口层统一由 `requirePermission()` 强制（矩阵与管理员接口见 7.4–7.8）。仍**没有**自定义角色（`role:write` 预留、无写入接口）、协作、共享或对象级 ACL；对象继续按 `owner_sub` 归属过滤，跨账号只能看到自己的对象（见 1.3） |
| 审计归档与导出 | 未实现。`audit_events` 只增不删，没有归档脚本、没有导出接口；ADR-019 约定的「10 万行后归档到 `data/audit-YYYY-MM.jsonl`」尚未落地 |
| 资产动态调整 | 未实现。`useCount` / `lastUsedAt` 只有字段，没有自动累加、也没有「调用次数上升自动升档 / 长期未调用提醒 / C 级归档」的定时任务；改等级只能手工调 4.17 |
| OpenAPI / Swagger 描述文件 | 未实现。本文是唯一接口说明 |
| 词表界面之外的维护方式 | 管理页已实现（`/admin/vocabulary/categories`、`/admin/vocabulary/tags`），界面以外没有批量导入 / 导出词表、没有分类或标签的回收站，删除即不可撤销 |
| 同步投递与解析轮询的失败路径实测 | 失败重试 / 退避 / 解析失败回写目前只有假网关单测覆盖；真实 RAGFlow 上验证的是成功路径（上传 → 解析完成 → 检索 → 下载 → 归档后检索为 0） |
| 导入的其它格式实测 | 部分实现。`.md` / `.txt` / `.html` 已用真 RAGFlow + 真模型端到端验收；PDF / DOC / DOCX / PPT / PPTX / XLS / XLSX / CSV / JSON / EML / 图片只过了格式白名单与单测，没有逐类实机样本。图片依赖 RAGFlow 侧 OCR 配置，失败只落单条 `failed`，不影响同批 |
| 提炼预算的真实模型停机 | 部分验证。每日上限触发与「未绑定大模型」两条停因只在单测 + 关闭自动提炼的真实链路上覆盖过，没有在真实模型环境跑到耗尽；真实模型环境下只验到「作业回到 `partial`、`stopReason` 写明停因」这一层 |

> 检索的相似度由 RAGFlow 的 embedding 模型决定，换模型或换解析器后同样的查询会得到不同的分数与排序。阈值 0.2 只是默认值，不是质量承诺。

---

## 14. 变更记录

| 日期 | 变更 |
|------|------|
| 2026-11-11 | 首版：覆盖 `health`、`objects` 七个端点与三条 Logto 跳转路由；补充错误码表与未实现清单 |
| 2026-11-11（HEAD `49e26de`） | 补入四个新能力：`GET /api/objects/{id}`（对象详情）、`GET /api/objects/{id}/library`（迁移审计读取）、`POST /api/objects/{id}/content`（multipart 内容上传与 RAGFlow 映射）、`GET /api/objects` 的 `q` / `category` / `tag` / `status` / `sort` / `limit` / `offset`。端点总览更新为 14 条；未实现清单删去已实现的条目 |
| 2026-11-11（HEAD `1ea0b86`） | 补入 outbox 消费端：新增 `POST /api/sync/run` 与后台 worker 行为（启动条件、间隔、认领上限、失败退避），端点总数 15 条；更新 PATCH / DELETE / 跨库迁移里「只入队不投递」的旧表述；未实现清单移除「同步 worker 未实现」，保留解析轮询、检索、下载与 OpenAPI 等当时仍缺失的能力。同日已在真实 RAGFlow 上端到端验证投递：迁移库别后 meta 回读为 `library=external`、删除对象后文档从数据集消失；失败重试仍为假网关单测 |
| 2026-11-11（HEAD `a7aa5f3`） | 列表 `archived` 参数扩展为 `true` / `false` / `only`，非法取值改为 400（此前非 `true` 的值被静默忽略） |
| 2026-11-11（HEAD `b860530`） | 补入四条内容链路接口：`POST /api/parse/run`（手动解析轮询，单轮 50 条）、`GET /api/objects/{id}/content`（内容引用列表）、`GET /api/objects/{id}/content/{refId}`（原文下载，二进制流）、`GET /api/search`（内容检索，含归属 / 归档 / 库别过滤）；端点总数 19 条。上传章节改为「上传即触发解析」，第 10 节移除已实现的解析轮询、检索、下载与内容列表。实测（RAGFlow v0.20.5）：上传即 `running`，9–12 秒后 `succeeded`、`chunk_count=1`；检索相似度 0.38–0.48；下载与上传文件逐字节一致；归档后同一检索 0 条 |
| 2026-11-11（Phase 3） | 新增第 7 节「知识图谱」五条接口：`GET /api/graph/labels`、`GET /api/graph`、`POST /api/graph/sync`、`GET /api/graph/status`、`POST /api/graph/query`；端点总数 24 条。标注单 workspace 限制、50 对象同步上限、`pakp:obj:` 来源前缀、问答 180 秒超时。未实现清单移除「LightRAG 知识图谱」，新增图谱多用户隔离、自动同步、实体编辑三条。实测（LightRAG 1.5.7，本机 CPU）：118 字文档抽取约 3.8 分钟、9 实体 / 3 关系；`mix` 问答 93.8 秒 |
| 2026-11-11（ADR-012） | 新增错误码 `FORBIDDEN`（403）：已登录但不在 `ADMIN_SUBS` 白名单时调用管理员接口。`POST /api/sync/run`、`POST /api/parse/run` 收紧为仅管理员，端点总览与 7.2 / 7.3 执行规则、响应表同步更新；未实现清单的「多用户权限 / 角色」由「未实现」改为「部分实现（单一管理员布尔角色）」。正文编辑复用 `POST /api/objects/{id}/content`，不新增路由，总数仍为 24 条 |
| 2026-11-12（ADR-016 词表化） | 新增第 6 节「词表接口」8 条：`GET /api/vocabulary`（形态 + 标签 + 使用次数，唯一读取入口）、`POST /api/vocabulary/categories`、`PATCH` 与 `DELETE /api/vocabulary/categories/{code}`（`?migrateTo=` 先迁移再删）、`POST /api/vocabulary/tags`、`PATCH` 与 `DELETE /api/vocabulary/tags/{id}`（可选 `removeFromObjects`）、`POST /api/vocabulary/tags/{id}/merge`；写接口仅管理员（403）。端点总数 24 → 32 条。对象结构同步改为词表口径：`tags` 最多 10 项、单项 ≤ 20 字，写入时自动创建缺失标签；`format` 改为 `work_formats` 的 code 且必须是启用状态（不存在或已停用返回 404，不再按「固定六个取值」返回 400）。第 11 节原「词表管理页面未实现」一条由「界面已实现、仅缺批量导入 / 回收站」取代 |
| 2026-11-13（ADR-024 检索） | `GET /api/search` 扩展：新增 `mode=hybrid\|lexical\|semantic`（默认 hybrid）、检索语法表（空格 AND / `"短语"` / `title:` `desc:` `category:` `tag:` 与中文同义前缀 / `-` 与 `NOT` 排除 / 未知前缀按文本 / `OR`、括号报错）；新增错误码 `QUERY_SYNTAX`（400，`details.position` 为 0 基位置）；`total` 语义改为合并去重后的对象数，新增 `counts` / `lexical` / `semantic` 块与 `hits[].source` / `score` / `matchedFields` / `chunkCount` / `highlightTerms`，旧字段在纯词法命中时为 `null`；`threshold` 明确只作用于语义；`hybrid` 下语义 3 秒硬超时只降级不报错。端点总数不变（32 条） |
| 2026-11-13（文档补全：形态与管理员接口） | 补入 4 条管理员接口并新增 7.4–7.8：`GET /api/admin/users`（`user:read`）、`PATCH /api/admin/users/{id}`（`user:write`，改 `sub` 另需 `role:write`；最后一个 active owner 被移除 / 停用时 422 `CONSTRAINT_VIOLATION` + `details.reason = "LAST_OWNER"`）、`GET /api/admin/roles`（`user:read`，角色 × 权限矩阵 + 权限目录只读）、`GET /api/admin/audit`（`audit:read`，游标分页，`detail` 是 JSON 字符串）。**`/api/vocabulary/formats*` 按代码核实为 ADR-023 的 308 跳转壳，不是独立词表接口**，故未按「POST /api/vocabulary/formats」另立端点，改为 6.9 说明跳转行为。端点数核实：`src/app/api/**/route.ts` 共 **31 个文件 / 31 条路径**，按本文既有的「方法 × 路径」口径展开为 **36 条**（33 业务 / 系统 + 3 Logto；此前记 32 条漏了这 4 条管理员接口，差额来自 4 个多方法文件），另有 2 条 308 旧路径单列不计。按 ADR-019 现状同步更正 §1.3 权限判定（`ADMIN_SUBS` 只剩引导作用）、§1.4 错误码（补 `QUERY_SYNTAX` / `TAG_NOT_FOUND` / `CATEGORY_EXISTS` / `CATEGORY_ARCHIVED` / `AUDIT_FAILED`，`FORBIDDEN` 改为缺权限）、§7.1 响应加 `authMode`、§7.2 / §7.3 权限表述、§11「多用户权限」现状。另按代码更正对象结构口径：`categories` / `primaryCategory` 已删除（传入即 400），`tags` 里的未知标签改为 400 `TAG_NOT_FOUND`（不再隐式创建，ADR-023），§4.1 `category` 筛选改为 code 精确匹配，§10 示例补建标签步骤。§8.2 未改动 |
| 2026-11-13（ADR-025 / ADR-026） | 新增第 8 节「大模型配置」四条接口（GET / PUT / POST test / POST apply，需 settings:read / settings:write，权限总数 13 → 15）、`GET /api/objects/{id}/content/{refId}` 的 `?inline=1` 与内容预览弹窗，以及第 9.5 节 `POST /api/graph/retry`（需 content:sync）… 端点总数 36 → 43 条（按实际表格行核对，原文档口径少算 2 条，一并更正），route.ts 文件 31 → 35 个 |
| 2026-11-14（ADR-029：规格 v2.0 资产生命周期） | 新增 5 条对象接口并新增 4.13–4.17：`POST /api/objects/{id}/extract`（201，`{assets}`；409 `EXTRACT_DUPLICATE` / `CONFLICT`、422 `NO_CONTENT`）、`/practice`（200，`{work, asset}`；`metrics` 与 `expectedRevision` 可选）、`/score`（200，`{asset}`；六维 20/25/20/15/10/10，服务端算总分，≥75 / 60–74 / <60 三档）、`/review`（200，`{asset}`；`decision: approve\|reject`，只接受 `needs_review`）、`/value-assess`（200，`{asset}`；只对内库资产，模型失败直接 500）。`GET /api/objects` 新增 `aiStatus` / `valueLevel` 筛选；§2 对象结构补 14 个新字段（作品侧 `publishedAt` / `practicedAt` / `practiceMetrics` / `settledAssetId`，资产侧 `sourceType` / `aiStatus` / `aiScore` / `aiScoreDetail` / `valueLevel` / `valueScores` / `valueAssessedAt` / `useCount` / `lastUsedAt` / `originWorkId`）并给出内库资产示例。按 ADR-029 更正旧口径：§4.2 作品只能建在外库（409 `WORK_MUST_BE_EXTERNAL`）、新建内库资产当场评估；§4.6 `to = practiced` 改走实践结算、错误码 `EXTERNAL_LIBRARY_PRACTICED` → `WORK_MUST_BE_EXTERNAL`；§4.7 跨库迁移只剩内→外，外库资产进内库 → 409 `LIBRARY_ENTRY_DENIED`；§1.4 错误码表补 `WORK_MUST_BE_EXTERNAL` / `LIBRARY_ENTRY_DENIED` / `EXTRACT_DUPLICATE` / `NO_CONTENT`，删掉已不存在的 `EXTERNAL_LIBRARY_PRACTICED`。补入 9.7 `GET /api/graph/entity/documents`（Phase 6H 实现、此前漏记）。端点总数按实际导出方法重核为 **47 条**（44 业务 / 系统 + 3 Logto），39 个导出接口的 route.ts + 2 个 308 跳转文件，共 41 个；此前「43 条」含 2 条 308 旧路径 |
| 2026-11-14（ADR-032：批量导入） | 新增第 12 节「批量导入」6 条接口：`GET /api/import/jobs`（≤50 条）、`POST /api/import/jobs`（201，`{ name?, autoExtract? }`）、`GET /api/import/jobs/{id}`（作业 + 条目）、`POST /api/import/jobs/{id}/items`（multipart 逐份上传，命中重复返回 201 + `skipped` 条目）、`POST /api/import/jobs/{id}/cancel`（保留草稿与资产）、`POST /api/import/items/{id}/retry`；均需 `object:write`，跨账号 404。补入阶段机、格式白名单、100 文件 / 25 MB / 200 次模型调用 / 连续 5 条熔断等限制、作业与条目字段，以及「没有整单继续提炼接口」与「其它格式未逐类实机验收」两条未实现说明。同时按代码逐条重核端点总数：此前「47 条 / 39 个文件」少算 6 条（表格行数当时已含），本轮更正为 **59 条**（56 业务 / 系统 + 3 Logto，50 个 JSON route.ts + 2 个 308 文件 = 52）。第 11 节补 27–30 号 curl 示例；原「尚未实现」「变更记录」顺延为第 13、14 节 |
| 2026-11-15（ADR-040：导入未提炼与提炼预算） | 新增第 12.8 / 12.9 两节、3 条方法 × 路径接口：`POST /api/import/jobs/{id}/extract`（「提炼这批」，`object:write` + owner，只入队，200 `{ job, queued }`；`cancelled` / 正在推进 / CAS 失败均 409）、`GET` 与 `PUT /api/settings/import`（`settings:read` / `settings:write`，`{ batchLimit, dailyLimit, dailyUsed, dailyDate, source }`，合法值 0 或 20–20000，越界 400 + `details.field`，审计动作 `settings.import.update`）。条目阶段加终态 `pending_extract`（「未提炼」，只能被「提炼这批」放回 `ready`）、作业状态加 `partial`（「部分完成」）；作业视图加 `pendingExtract` / `extractCallsUsed`，`modelCallLimit` 语义改为「本批提炼上限」（默认 400，取设置项），新增每日上限 1200；上传 / 取消闸门与单条重试（409）同步补 `partial` / `pending_extract`。第 13 节删掉「没有整单继续提炼接口」，改为提炼预算的真实模型停机验证边界。端点总数 59 → **62 条**（59 业务 / 系统 + 3 Logto），52 个 JSON `route.ts`（多方法文件 8 → 9 个，多出 9 → 10 条），`src/app/api` 下共 54 个 `route.ts`；第 11 节补 31–32 号 curl 示例 |
| 2026-11-15（ADR-041：一键提炼与批次进度） | 新增 12.10 `POST /api/import/extract`（1 条方法 × 路径）：body 可省略，`{ jobIds?: string[] }`，缺省＝本人全部「`partial` / `failed` 且有未提炼」的作业，显式 `[]` 表示一个都不选；去空去重后 ≤100 个，形状或数量不合法 → 400 + `details.field = "jobIds"`；响应 `{ queued, jobs:[{id,queued}], blocked:[{id,reason}], skipped }`，**单个作业被拒（404 / 已取消 / 正在推进 / CAS 失败）只进 `blocked`，整次仍是 200**，与 12.8 的单作业 409 语义不同。作业字段新增 `extractBatch`（`{ total, done, failed, remaining, startedAt }`，按 `import_items.extract_batch_at` 归属批次，历史批次为 `null`），对应迁移 `drizzle/0017_import_extract_batch.sql`（加列 + `(job_id, extract_batch_at)` 索引，只回填迁移时在跑的作业）。12.8 补一句「进度看作业对象的 `extractBatch`」。端点总数 62 → **63 条**（60 业务 / 系统 + 3 Logto），53 个 JSON `route.ts`，`src/app/api` 下共 55 个 `route.ts` |
| 2026-12-04（ADR-050：只读 agent-tools） | 新增第 15 节：`GET` 与 `POST /api/agent-tools`。成功体 `{ tool, data }`，`data` 与所映射接口相同。新增错误码 `UNKNOWN_TOOL`（400）、`NOT_AN_ASSET`（422），旧接口不抛。端点总数 65 → **67 条**（64 业务 / 系统 + 3 Logto），56 个 JSON `route.ts`，`src/app/api` 下共 58 个 `route.ts` |
| 2026-12-04（ADR-052：评分队列只读） | 第 15 节目录 8 → **9** 项，新增只读 `get_lifecycle_status`。没有新的 HTTP 路径，端点总数仍是 **67 条**。阶段 2 已有八个工具的入参、成功体和错误码不变 |

---

## 15. 只读 agent-tools（ADR-050）

给调用方的只读入口。不写对象、内容、队列、图谱或评分。原有接口保持原样，这里是同一套服务的另一层。

### 15.1 `GET /api/agent-tools`

**权限**：`object:read`。

**响应**：`200`

```json
{
  "readonly": true,
  "tools": [
    {
      "name": "search",
      "permission": "object:read",
      "mapsTo": "GET /api/search",
      "summary": "检索当前用户的内容。词法与语义规则、命中形状与搜索接口相同，作品命中也会出现。"
    }
  ]
}
```

`tools` 固定 9 项，名字见下表。未登录 401。没有 `object:read` 为 403。九项都是只读，`readonly` 仍是 `true`。

### 15.2 `POST /api/agent-tools`

**权限**：先要 `object:read`。`get_knowledge_pack` 还要 `object:export`（与 4.15.2 相同）。当前角色里，能导出的账号本来就有 `object:read`。

**请求体**：

```json
{ "tool": "get_asset", "input": { "id": "01J..." } }
```

`input` 可省略，视为 `{}`。未知字段忽略。数字可以是 JSON 数字或数字字符串，不接受布尔。

**成功**：`200`，`{ "tool": "<名字>", "data": <与映射接口相同的成功体> }`。

**失败**：与第 1.4 节相同的信封。本入口额外使用 `UNKNOWN_TOOL` 与 `NOT_AN_ASSET`。

| tool | 权限 | data 与谁相同 | input |
|------|------|----------------|-------|
| `search` | `object:read` | `GET /api/search` | `q`（必填）、`limit`、`library`、`threshold`、`mode`。作品命中会留下。语义层超时或不可用时只降级，与原接口相同 |
| `get_asset` | `object:read` | `GET /api/objects/{id}` | `id`。只返回资产。本人的作品 → 422 `NOT_AN_ASSET`（`details.type = "work"`）。不存在、已删除、他人的资产或作品 → 404 `NOT_FOUND` |
| `list_assets` | `object:read` | `GET /api/objects?type=asset` | 与 4.1 相同的筛选，但 `type` 固定为 `asset`。传入 `type=work` → 400。`ownerSub` 忽略，只看会话 |
| `list_asset_content` | `object:read` | `GET /api/objects/{id}/content` | `id`。作品同样是 `NOT_AN_ASSET`。不下载原文 |
| `query_graph` | `object:read` | `GET /api/graph` | `label`、`depth`（1–3）、`maxNodes`（50–600）。这是邻域子图，**不是** `POST /api/graph/query` |
| `list_graph_labels` | `object:read` | `GET /api/graph/labels` | 无。LightRAG 不可用时与原接口一样失败，不拖垮其他工具 |
| `list_graph_documents` | `object:read` | `GET /api/graph/entity/documents` | `label`。最多 10 条，按当前账号过滤 |
| `get_knowledge_pack` | `object:export` | `GET /api/export/knowledge-pack` | `minLevel`、`graph`、`graphLabel`。`graph=local` 或未配置且未给 `graphLabel` 时不请求 LightRAG。只读，不计费 |
| `get_lifecycle_status` | `object:read` | 无单独人机 HTTP。页面渲染时读的是同一个只读函数 | 无必填字段。`ownerSub` 忽略。`data` 为 `{ workerEnabled, pending, running, failed, stopped, latestFailure }`。`latestFailure` 为 `null` 或 `{ objectId, title, message, attempts, updatedAt }`。不重排、不打分、不写库 |

归属只认会话里的 `sub`。请求体里写别人的 `ownerSub` 不会改查询范围。

没有这些写入工具：评分、实践、复核、上传、同步、图谱写入、图增强问答、原文二进制下载。那些仍走原来的接口。`get_lifecycle_status` 只报告评分队列有没有停住。

---

## 16. 数据反馈（ADR-096）

只读归因 + 可选建议。读取近 N 天（默认 90）已发布作品的 `media_metrics` 与文案属性，按平台分别统计；不改评分、收入口径、发布流程与结构模板。

### 16.1 `POST /api/admin/media/feedback/analyze`

**权限**：`settings:write`。

**请求体**：无。窗口固定默认 90 天，手动触发固定 `trigger=manual`。

**成功**：`200`，返回本次分析结果：

```json
{
  "id": "01J...",
  "runDate": "2026-12-09",
  "trigger": "manual",
  "status": "ok | partial | insufficient | failed",
  "llmStatus": "ok | skipped | failed",
  "windowDays": 90,
  "sampleCount": 2,
  "sufficientPlatforms": 0,
  "summary": {
    "windowDays": 90,
    "startDate": "2026-09-11",
    "endDate": "2026-12-09",
    "templates": {},
    "platforms": [
      {
        "platform": "xiaohongshu",
        "label": "小红书",
        "works": 1,
        "observationDays": 3,
        "sufficient": false,
        "reason": "样本不足：只有 1 条带数据的已发布作品（至少 3 条）；观测期 3 天（至少 7 天），不下结论",
        "buckets": [
          {
            "dimension": "template | titleLength | bodyLength | tagCount | imageCount | publishHour",
            "key": "tpl-... | none | 11-20 | 300-599 | 3-5 | 2-3 | 12-17",
            "label": "小红书清单开场法",
            "works": 1,
            "likesAvg": 4,
            "collectsAvg": 4,
            "commentsAvg": 1,
            "sharesAvg": 0,
            "viewsAvg": null,
            "sufficient": false
          }
        ]
      }
    ]
  },
  "reason": "没有平台同时满足每桶 ≥3 条作品且观测 ≥7 天，样本不足，不下结论",
  "startedAt": "2026-12-09T06:30:02.000Z",
  "finishedAt": "2026-12-09T06:30:03.000Z"
}
```

- 同一天已有非 `failed` 结果时，直接返回已有结果，不重复写入。
- 没有平台达到门槛：`status=insufficient`、`llmStatus=skipped`，`reason` 写明「样本不足，不下结论」，不产生建议。
- 模型未配置 / 读取失败：`llmStatus=skipped`，统计表照常返回。
- 模型调用失败或输出不合格：`status=partial`、`llmStatus=failed`，统计表照常返回。

**失败**：未登录 401；没有 `settings:write` 403；其余错误沿用第 1.4 节信封。

### 16.2 相关设置

`PATCH /api/admin/media/settings` 新增三个可选字段：

| 字段 | 取值 | 默认 | 说明 |
|------|------|------|------|
| `feedbackAutoEnabled` | 布尔 | `true` | 是否允许运营循环每周自动分析 |
| `feedbackWeekday` | 1–7 | `1` | 1=周一 … 7=周日 |
| `feedbackTime` | `HH:mm` | `"06:30"` | 本机时区 |

`GET /api/admin/media/settings` 会一并返回这三个字段。建议列表没有单独接口，随页面读取 `feedback_analysis_runs` / `feedback_insights` 展示。

## 17. 视频工位（ADR-099 / ADR-100 / ADR-101 / ADR-103）

从知识包或已通过需求生成脚本 / 字幕 / 分镜，生成后自动跑本地质检；人工审后导出文本素材包 / 剪映导入包，可在本机低成本合成 mp4（TTS + 画面 + 烧字幕），并把成片送进抖音 / 视频号草稿箱。草稿箱只填不发布，视频号 / 公众号永远由人点发表。人工在平台发布后可登记发布时间 / 实际标题 / 公开链接，系统只读采集视频指标。读用 `system:read`，写用 `settings:write`。

### 17.1 `GET /api/admin/media/video-jobs`

**成功**：`200`：

```json
{
  "items": [
    {
      "id": "01J...",
      "sourceKind": "pack | demand",
      "sourceId": "01J...",
      "platform": "douyin | wechat_channels | xiaohongshu | bilibili",
      "structureTemplateIds": ["tpl-..."],
      "title": "把零散笔记整理成可复用资料",
      "status": "draft | qa_passed | qa_failed | reviewed | exported",
      "durationSec": 45,
      "script": {
        "version": 1,
        "sourceTitle": "...",
        "titleCandidates": ["...", "...", "..."],
        "hook3s": "...",
        "segments": [
          { "index": 1, "section": "钩子", "line": "...", "startSec": 0, "endSec": 4, "start": "00:00", "end": "00:04" }
        ],
        "subtitles": [
          { "index": 1, "text": "...", "startSec": 0, "endSec": 2, "start": "00:00", "end": "00:02" }
        ],
        "coverText": "...",
        "hashtags": ["..."],
        "estimatedDurationSec": 45,
        "structureTemplateIds": ["tpl-..."],
        "model": "...",
        "generatedAt": "2026-12-08T00:00:00.000Z"
      },
      "storyboard": {
        "version": 1,
        "shots": [
          { "shot": 1, "durationSec": 4, "visual": "...", "material": "..." }
        ],
        "materials": [
          { "id": "m01", "kind": "image | video | tts | bgm | other", "label": "...", "path": "materials/01-video.mp4", "placeholder": true, "note": "..." }
        ]
      },
      "qa": {
        "version": 1,
        "status": "ok | failed | pending",
        "reason": null,
        "model": "...",
        "checks": ["..."],
        "warnings": ["..."],
        "structureTemplateIds": ["tpl-..."],
        "generatedAt": "2026-12-08T00:00:00.000Z",
        "review": {
          "version": 1,
          "status": "pending | passed | failed",
          "platform": "douyin",
          "checks": [
            { "id": "hook_3s", "label": "3 秒钩子", "status": "pass | warn | fail", "detail": "..." }
          ],
          "runAt": "2026-12-08T00:00:00.000Z",
          "override": { "reason": "人工覆盖理由", "at": "2026-12-08T00:00:00.000Z" }
        }
      },
      "exportPath": "data/exports/video-01J...",
      "finalVideoPath": "data/uploads/videos/01J....mp4 | null",
      "draftStatus": "none | uploading | uploaded | manual | failed | skipped",
      "draftUrl": null,
      "draftUploadedAt": "2026-12-08T00:00:00.000Z | null",
      "draftNote": "... | null",
      "publishedAt": "2026-12-08T12:00:00.000Z | null",
      "publishedTitle": "平台实际标题 | null",
      "externalUrl": "https://... | null",
      "latestMetric": {
        "id": "01J...",
        "jobId": "01J...",
        "collectedAt": "2026-12-08",
        "views": 7,
        "likes": 0,
        "comments": 0,
        "shares": 0,
        "collects": 0,
        "completionRate": null,
        "followersDelta": null,
        "note": "后台未显示：完播率",
        "source": "auto | manual",
        "createdAt": "2026-12-08T00:00:00.000Z"
      },
      "lastCollect": {
        "id": "01J...",
        "jobId": "01J...",
        "platform": "douyin",
        "status": "ok | skipped | failed",
        "views": 7,
        "likes": 0,
        "comments": 0,
        "shares": 0,
        "collects": 0,
        "completionRate": null,
        "reason": "... | null",
        "startedAt": "2026-12-08T00:00:00.000Z",
        "finishedAt": "2026-12-08T00:00:02.000Z"
      },
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "sources": {
    "packs": [{ "id": "01J...", "label": "...", "detail": "..." }],
    "demands": [{ "id": "01J...", "label": "...", "detail": "已通过 · ..." }]
  }
}
```

`script` / `storyboard` 在生成失败时为 `null`；`qa.status=failed` 且 `qa.reason` 写明原因。`latestMetric` 为最新一条视频指标，尚未采集时为 `null`；`lastCollect` 为最近一次采集尝试，用于显示 `skipped / failed` 原因。`VideoJobView` 另含本地合成字段 `renderStatus / renderStartedAt / renderFinishedAt / renderDurationSec / renderWidth / renderHeight / renderNote / renderError / renderReport`，未合成时为 `none / null`。

### 17.2 `POST /api/admin/media/video-jobs`

**请求体**：

```json
{
  "sourceKind": "pack | demand",
  "sourceId": "01J...",
  "platform": "douyin | wechat_channels | xiaohongshu | bilibili",
  "title": "可选；空时用来源标题"
}
```

**成功**：`201`，返回新建的 `VideoJobView`。生成同步执行；模型不可用或缺关键字段时仍返回这一行，`qa.status=failed`。

**失败**：来源不存在 / 需求未审核通过 / 平台或来源类型不合法 → `400`；没有 `settings:write` → `403`。

### 17.3 `PATCH /api/admin/media/video-jobs/{id}`

两种写入，二选一：

- **标记已审**：`{ "status": "reviewed", "overrideReason": "可选" }`，只接受 `status=reviewed`。`qa.review.status=failed` 时 `overrideReason` 必填（≤500 字），理由与时间写进 `qa_json.review.override`；`qa_passed` 可省略。
- **登记发布**：`{ "publishedAt": "2026-12-08T12:00:00.000Z", "publishedTitle": "可选", "externalUrl": "可选" }`。只允许 `reviewed / exported`；`publishedAt` 必填且不能晚于当前时间；`publishedTitle` 缺省用当前标题；`externalUrl` 只接受 http(s) 且 ≤500 字。只记录发布信息，不改状态、不发布。

**成功**：`200`，返回更新后的 `VideoJobView`。没有可用脚本、质检未运行、已导出或状态不允许时 → `409 INVALID_TRANSITION`；质检失败未填理由、发布时间 / 链接不合法 → `400 VALIDATION_FAILED`。

### 17.4 `POST /api/admin/media/video-jobs/{id}/regenerate`

**请求体**：无。

**成功**：`200`，返回更新后的 `VideoJobView`。`draft / qa_passed / qa_failed / reviewed` 可重生成；会重新跑质检并落 `qa_passed` / `qa_failed`（失败退回 `draft`）；模型失败时保留上一版脚本，只把 `qa` 写成 `failed` 并留原因。`exported` → `409`。

### 17.5 `POST /api/admin/media/video-jobs/{id}/export`

**请求体**：无。

**成功**：`200`：

```json
{
  "id": "01J...",
  "exportPath": "data/exports/video-01J...",
  "files": ["script.md", "subtitles.srt", "storyboard.md", "materials.json", "import-steps.md"],
  "status": "exported",
  "reexported": false
}
```

只接受 `reviewed` / `exported`；重复导出只覆盖五个同名文件。`draft / qa_passed / qa_failed` → `409`。`materials.json` 里的 `path` 是素材包内相对占位，当前没有实际素材文件；`import-steps.md` 是剪映导入说明（剪映工程加密，本期不生成工程）。

### 17.6 `POST /api/admin/media/video-jobs/{id}/qa`

**请求体**：无。

**成功**：`200`，返回更新后的 `VideoJobView`。重新跑八项本地规则，写 `qa_json.review`，状态落 `qa_passed` / `qa_failed`。

**失败**：`reviewed / exported` → `409 INVALID_TRANSITION`；没有脚本 → `409`；未登录 / 无权限沿用第 1.4 节。

### 17.7 `GET/POST /api/admin/media/video-jobs/{id}/video-file`

`GET` 用于页面 `<video>` 预览已登记的成片：支持 `Range`（返回 `206` 与 `Content-Range`），没有成片或文件不存在返回 `404`。只读当前账号自己的记录，不接受路径参数。

`POST` 登记剪映导出的成片。

**请求体 A（JSON）**：

```json
{ "path": "D:/exports/成片.mp4" }
```

`path` 可以是本机绝对路径或仓库相对路径；文件必须存在、非空，扩展名 `.mp4 / .mov / .m4v`。

**请求体 B（multipart）**：字段 `file`，≤500MB；文件写到 `data/uploads/videos/`，返回仓库相对路径。

**成功**：`200`，返回更新后的 `VideoJobView`；会清空上一次 `draftStatus / draftUrl / draftUploadedAt / draftNote`。

**失败**：文件不存在 / 类型不对 / 太大 → `400 VALIDATION_FAILED`。

### 17.8 `POST /api/admin/media/video-jobs/{id}/draft`

**请求体**（可选）：

```json
{
  "title": "覆盖默认标题",
  "body": "覆盖默认简介",
  "tags": ["笔记整理", "知识管理"]
}
```

不传时用脚本第一个标题候选、3 秒钩子与脚本话题。只有 `reviewed / exported` 且已登记成片可传；平台只支持 `douyin / wechat_channels`。

**成功**：`200`：

```json
{
  "draftStatus": "uploaded | manual | skipped | failed",
  "note": "已存储草稿，没有点发布 | 视频号没有登录，已跳过 | ...",
  "job": { "id": "01J...", "draftStatus": "uploaded", "draftUploadedAt": "...", "draftNote": "..." }
}
```

`uploaded` = 桥接点了暂存 / 存草稿；`manual` = 只填写、停在发布前；`skipped` = 未登录或没配置桥接；`failed` = 桥接异常。桥接端点不可用时返回 `200` + `skipped` 或 `failed` 并写原因，不伪造成功；桥接内部永不点「发布 / 发表」。

**失败**：状态不是 `reviewed / exported`、没有成片、平台不支持 → `409` / `400`；成片文件被移走 → `400`；未登录 `401`；没有 `system:read` / `settings:write` `403`；其余错误沿用第 1.4 节信封。

### 17.9 `GET/POST /api/admin/media/video-jobs/{id}/render`

本地低成本合成（ADR-103）。只接受 `reviewed / exported` 且有脚本 + 分镜的记录。读用 `system:read`，写用 `settings:write`。

**POST**：无请求体。先检查本机 ffmpeg；缺失直接 `400 VALIDATION_FAILED`，不写 `rendering`。通过后写 `renderStatus=rendering` 并立即返回 `VideoJobView`，实际配音 / 拼图 / 烧字幕在服务进程内异步执行。同一记录正在合成时 → `409 CONFLICT`；开始超过 20 分钟仍未结束的 `rendering` 允许重新发起。未审 / 未导出或没有脚本分镜 → `409 INVALID_TRANSITION`。

**GET**：返回当前 `VideoJobView`，页面每 2 秒轮询到 `renderStatus` 变为 `ready / failed`。成功字段：

```json
{
  "renderStatus": "ready",
  "renderDurationSec": 106.033,
  "renderWidth": 1080,
  "renderHeight": 1920,
  "renderNote": "成片完成",
  "renderError": null,
  "finalVideoPath": "data/exports/video-01J.../final.mp4",
  "renderReport": {
    "version": 1,
    "ffmpeg": "ffmpeg version ...",
    "ttsEngine": "edge-tts | sapi | mixed",
    "ttsVoice": "zh-CN-XiaoxiaoNeural",
    "segments": [{ "index": 1, "engine": "edge-tts", "plannedSec": 4, "durationSec": 5.16, "driftSec": 1.16 }],
    "sync": { "mode": "audio | script", "maxDriftSec": 4.512, "retimed": true },
    "shots": [{ "shot": 1, "source": "episode-visual | placeholder", "image": "data/...", "durationSec": 5.167, "frames": 155 }],
    "placeholders": 0,
    "subtitleCount": 31,
    "warnings": ["..."],
    "files": { "final": "data/...", "video": "data/...", "audio": "data/...", "subtitles": "data/..." },
    "output": { "bytes": 3984047, "durationSec": 106.033, "width": 1080, "height": 1920, "fps": 30 },
    "startedAt": "...",
    "finishedAt": "..."
  }
}
```

失败时 `renderStatus=failed`，`renderError` 写失败阶段与原因，`renderNote` 保留失败前进度，`finalVideoPath` 保持原值（不覆盖旧成片），中间产物留在 `data/exports/video-<id>/render/`。

## 18. 内容入库（ADR-136）

只读采集三个固定 AI 源，去重后由 AI 初判内容类型与价值；news 只进新闻池，evergreen 达到阈值才转外库资产草稿。所有接口走管理员会话；不发布、不操作发布页、不碰闲鱼。

### 18.1 `GET /api/admin/ingest`

权限 `system:read`。返回条目、概览、最近运行、每日开关与最近词表变更。

查询参数：

| 参数 | 说明 |
| --- | --- |
| `source` | `aihot` / `github_trending` / `hf_papers` |
| `status` | `candidate` / `news` / `archived` / `draft` / `failed` |
| `destination` | `asset` / `news` / `archive`（`news` 即新闻池） |
| `limit` | 1–100，默认 60 |

返回字段：`items[]`（含 `aiKind`、`aiKindReason`、`destination`、`destinationLabel`、`aiScore`、`aiReason`、`categoryCode`、`tags`、`draftObjectId`）、`summary`（含 `news`）、`lastRun`、`runs`、`vocabularyChanges`、`enabled`、`collectTime`、`minScore`。

### 18.2 `POST /api/admin/ingest`

权限 `settings:write`。body `{ "enabled": true | false }`。只切换每日自动调度；关闭后手工 `npm run ingest:run` 仍可跑。写 `ingest.settings` 审计。

### 18.3 桥接 `POST /ingest/collect`（127.0.0.1，Bearer `MEDIA_BRIDGE_TOKEN`）

只接受 `github_trending` 或 `hf_papers`，body `{ "source": "...", "limit": 1–30 }`。在独立只读 Space `read-ingest` 打开公开页，返回 `{ ok, items[], skipped?, reason?, proxy? }`；每项含 `title / url / summary / author / publishedAt / signals`。GitHub Trending 的 `title` 固定为 `owner/repo` 全名，`/sponsors/...` 等非仓库链接会被跳过。桥接未启动、页面要求登录或改版时返回 `skipped` 与原因，不伪造数据。该路径在平台暂停映射里归入 `radar` 范围。

### 18.4 手工与调度

- `npm run ingest:run -- --dry-run`：只抓取与统计，不写库、不调模型；`--limit N` 控制每源条数。
- `npm run ingest:run`：真实入库、AI 初判、转草稿、入评分队列；需要主人 sub（`OPS_OWNER_SUB` 或 `--owner`）与本机桥接 / 已绑定大模型。
- `npm run ingest:run -- --repair-drafts --owner SUB [--repo owner/repo]`：只修复该 owner 下历史 `status=draft / destination=asset` 的入库草稿——赞助位标题 `Sponsor`（或尚非 `owner/repo`）、旧形态分类、空标签。分类与标签走与新建草稿相同的规则；每条写 `ingest.repair` 审计，整轮写 `trigger=manual` 的 `ingest_runs` 与 `ingest.run` 审计。目标仓库 URL 已被独立条目占用时保留原赞助 URL 并在审计记 `duplicateOf`，不抢唯一键、不改其他资产。`--repo` 只用于赞助位解析失败时的显式兜底；不能与 `--dry-run` 同用。
- 自动调度在既有 `ops-loop` 内：本地时间过 `INGEST_COLLECT_TIME`（默认 `07:00`）且当天没跑过才跑一次；开关 `settings.ingest:daily_enabled` 默认开。不新增常驻进程。
