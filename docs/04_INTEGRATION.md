# 集成细节（RAGFlow / LightRAG / Logto）

> 本文件只记录已确认决策与已实测的集成事实。`待实测` 表示当前没有可填写的真实值；禁止把历史建议端口、规划地址或草案字段写成已可用配置。
>
> 当前环境：本机 Docker 可用（Docker 29.9.2 / Compose v5.6.1）；Logto 1.46.0 与 RAGFlow v0.20.5 已自托管部署并完成连通性 / API 实测；Logto 的浏览器端完整登录仍待人工验证；LightRAG 未部署。

## 填写规则

1. 服务启动并实际访问后，才填写版本、Base URL、端口与控制台地址。
2. 真实 API 调用验证后，才填写接口路径、请求/响应契约与 SDK 用法。
3. 密钥不在本文档记录；只记录经代码验证的环境变量名称。
4. 应用侧设计草案统一放在 `docs/drafts/`，不得视为真实集成事实。

## Logto

- 部署方式：Docker 自托管（ADR-003），编排文件 `infra/logto/docker-compose.yml`
- 当前状态：容器已启动并通过连通性验证（2026-11-11 实测）；管理员账号已创建，应用已配置，应用侧已接入并完成真实账号的完整登录 / 回调换码实测（2026-11-11）

| 字段 | 实测值 |
|---|---|
| 版本 | 1.46.0（镜像 label `org.opencontainers.image.version`，容器内 `@logto/core` package.json 一致） |
| 镜像 tag | `svhd/logto:1.46.0`；数据库 `postgres:14-alpine` |
| 容器名 | `logto`、`logto-postgres`（compose project `logto`，均 `Up (healthy)`） |
| 服务端口 | 3001（容器 3001→宿主 3001）；控制台 3002（容器 3002→宿主 3002） |
| Base URL | `http://localhost:3001`（`ENDPOINT`） |
| 控制台地址 | `http://localhost:3002/console`；未初始化时 302 → `http://localhost:3002/console/welcome`（Create account 页面） |
| 健康检查接口 | `GET /api/status` → 204 |
| 验证结果 | `curl -o /dev/null -w '%{http_code}' http://localhost:3001` → 302（Location `/unknown-session`，无会话时的正常跳转）；`http://localhost:3002` → 302（`/console/welcome`）；`/oidc/.well-known/openid-configuration` 返回正常 JSON |
| 已验证环境变量名 | 服务端（compose 传入）：`DB_URL`、`ENDPOINT`、`ADMIN_ENDPOINT`、`TRUST_PROXY_HEADER`；编排层：`POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`LOGTO_VERSION`、`LOGTO_PORT`、`LOGTO_ADMIN_PORT`（真实密码仅存在于 `infra/logto/.env`，不入库） |
| 应用类型 / 应用 ID | 传统 Web 应用（Next.js App Router 指南创建），应用名「个人资产与知识平台」，App ID `9nyn3ox0u36w37qu2adab` |
| OIDC 回调地址 | 登录回调 `http://localhost:3000/api/logto/sign-in-callback`；登出后回跳 `http://localhost:3000/`（控制台已保存） |
| Next.js 接入方式 | `@logto/next` 4.2.11 的 server-actions：`signIn` / `handleSignIn` / `getLogtoContext` / `signOut` |
| 应用侧路由 | `GET /api/logto/sign-in`（发起登录）、`GET /api/logto/sign-in-callback`（换码后进 `/workspace`）、`GET /api/logto/sign-out`（清会话并回首页） |
| 应用侧环境变量名 | `AUTH_MODE=logto`、`APP_URL`、`LOGTO_ENDPOINT`、`LOGTO_APP_ID`、`LOGTO_APP_SECRET`、`LOGTO_COOKIE_SECRET`；真实值只写 `.env.local`（已 gitignore），本文档不记录 |
| 登录 / 注册 / 会话验证结果 | 2026-11-11 实测（无头 Chromium + 真实 Logto）：`/api/logto/sign-in` → 302 到 `http://localhost:3001/sign-in`；填账号密码后 → `localhost:3000/api/logto/sign-in-callback?code=…` → 307 → `GET /workspace 200`，页面显示「晚上好，pakp_test」，`/workspace`、`/workspace/[id]`、`/search`、`/graph` 均 200 且内容渲染；匿名访问 `/api/objects` 返回 401。注册链路（用户名 → 设置密码 → submit）同样走通 |
| 账号与 ownerSub | 测试账号 `pakp_test`，Logto User ID（`sub`）`7vjekboa76zu`，对应 SQLite `objects.owner_sub`；本人账号 `JCzero001`，Logto User ID `gdv8t04dw4ca`（未在本轮做登录实测） |
| 回调换码的已知坑 | `@logto/next` 的 `handleSignIn(config, searchParams)` 会按 `${baseUrl}/callback` 自行拼回调地址，与登记的回调路径不一致时报 `callback_uri_verification.redirect_uri_mismatched`；必须传完整回调 URL（`new URL(request.url)`），见 `src/app/api/logto/sign-in-callback/route.ts` |
| 注册 / 改密依赖外网 | 服务端默认会用 `api.pwnedpasswords.com` 校验弱密码；本机无外网 DNS 时触发 `EAI_AGAIN` 并让 `POST /api/experience/profile` 返回 500。compose 已设 `ENABLE_PWNED_PASSWORD_API: "false"` |

**部署要点（实测）**：镜像只 `EXPOSE 3001`，但进程同时监听 3002（`ADMIN_PORT` 默认值）；控制台挂在 `ADMIN_ENDPOINT` 的 `/console` 路径下。默认 entrypoint 只跑 `npm start`，而启动时会校验数据库已 seed 且业务表已启用 RLS，因此 compose 中把入口覆盖为 `npm run cli db seed -- --swe && npm start`，`--swe` 保证已初始化时跳过、可重复执行。

**已完成的真实验证**：`AUTH_MODE=logto` 下用测试账号走通「发起登录 → Logto 登录页 → 回调换码 → `/workspace`」，会话可用；`ownerSub` 取自 Logto `sub`。测试账号仅用于验证，可由管理员在 Logto 控制台删除。

## RAGFlow

- 部署方式：本地 Docker Compose（`infra/ragflow/docker-compose.yml`，基于官方 v0.20.5 编排精简，只保留 elasticsearch 文档引擎）
- 内容职责：统一内容存储、解析、分块、向量化与检索（ADR-005）
- 当前状态：已部署并通过 API 实测（2026-11-11）；内容上传、meta 同步、解析、检索与下载已端到端跑通；归档后检索返回 0 条。失败重试路径只有假网关单测
- 应用侧适配器：`src/server/adapters/ragflow/client.ts`（`listDatasets` / `createDataset` / `createDocument` / `updateDocumentMetaFields` / `listDocuments` / `startParsing` / `retrieve` / `downloadDocument` / `deleteDocument` 等，mock 单测见 `tests/server/adapters/ragflow-client.test.ts`）

| 字段 | 实测值 |
|---|---|
| 版本 | 镜像 tag `infiniflow/ragflow:v0.20.5`（image id `sha256:e9438614aec3…`，即 22.6GB 的 full 版）；`GET /v1/system/version` → `{"code":0,"data":"v0.20.5 full"}` |
| 依赖镜像 | `mysql:8.0.39`、`elasticsearch:8.11.3`、`valkey/valkey:8`、`pgsty/minio:latest`（MinIO 官方镜像已无法匿名拉取，暂用社区重建版，命令与官方一致） |
| 容器名 / 状态 | `ragflow-server`、`ragflow-mysql`、`ragflow-minio`、`ragflow-redis`、`ragflow-es-01`，`docker compose ps` 均 `Up (healthy)` |
| Base URL | `http://localhost:9380` |
| 服务端口 | API 9380；Web UI 18080（容器 80，nginx）；MySQL 5455；Elasticsearch 1200；MinIO 19000 / 控制台 19001；Redis 16379（均为宿主机端口，刻意避开 Logto 的 3001/3002） |
| 管理界面地址 | `http://localhost:18080`（实测 HTTP 200） |
| 健康检查 | 容器自带 healthcheck：ragflow-server 用 Python 探 127.0.0.1:9380；ES 用带密码的 `_cluster/health` |
| 已验证环境变量名 | 编排层：`RAGFLOW_IMAGE`、`STACK_VERSION`、`MINIO_IMAGE`、`SVR_HTTP_PORT`、`SVR_WEB_PORT`、`MYSQL_PORT`、`ES_PORT`、`MINIO_PORT`、`MINIO_CONSOLE_PORT`、`REDIS_PORT`、`TIMEZONE`、`HF_ENDPOINT`、`MEM_LIMIT`、`MYSQL_DBNAME`、`MYSQL_PASSWORD`、`MINIO_USER`、`MINIO_PASSWORD`、`REDIS_PASSWORD`、`ELASTIC_PASSWORD`、`REGISTER_ENABLED`；应用侧：`RAGFLOW_BASE_URL`、`RAGFLOW_API_KEY`、`RAGFLOW_DATASET_ID`、`RAGFLOW_DATASET_NAME` |
| 鉴权方式 | `POST /v1/user/register`（密码需用容器内 `conf/private.pem` 对应公钥做 RSA 加密后 base64）→ `POST /v1/system/new_token` 返回 `token`（`ragflow-` 前缀）。后续 API 用 `Authorization: Bearer <token>`；该 token 对应 `api_token.token`，不是返回里的 `beta` |
| ES 前置条件 | Docker Desktop 的 Linux VM 需 `vm.max_map_count=262144`（本机实测已为该值） |
| 镜像拉取 | 本机从华为云镜像 `swr.cn-north-4.myhuaweicloud.com/infiniflow/ragflow:v0.20.5` 拉取后重打 tag；`docker pull` 需分段续传，见 `infra/ragflow/README.md` |
| Dataset / Document 接口契约 | 见下方“已验证 API 调用”，均为实测请求/响应 |
| 解析与检索验证结果 | 已实测（2026-11-11）：上传后触发 `POST /api/v1/datasets/{id}/chunks`，文档约 9–12 秒后转为 `DONE`、`chunk_count = 1`；`POST /api/v1/retrieval` 召回同一文档，相似度约 0.38–0.48；归档后同一检索返回 0 条 |
| Asset / Work 映射结果 | 已实测单对象内容上传 / 替换（2026-11-11 15:02）；附件、批量与对账未实测 |

### 已验证 API 调用（2026-11-11 14:52，全部使用上面的真实 API key）

| 动作 | 请求 | 实测响应 |
|---|---|---|
| 列 dataset（空库） | `GET /api/v1/datasets` | `{"code":0,"data":[]}` |
| 建 dataset | `POST /api/v1/datasets`，body `{"name":"phase0-smoke-test","description":"…"}` | `{"code":0,"data":{…"id":"6ef7a234…","name":"phase0-smoke-test","embedding_model":"BAAI/bge-large-zh-v1.5@BAAI",…}}`（未传 embedding_model 时落到租户默认模型） |
| 上传 document | `POST /api/v1/datasets/{dataset_id}/documents`，multipart 字段 `file` | `{"code":0,"data":[{"id":"779a934c…","name":"smoke.txt","dataset_id":"…","chunk_method":"naive","run":"UNSTART","size":56,"suffix":"txt",…}]}`（单次请求即落库，不是先建记录再 PUT） |
| 列 document | `GET /api/v1/datasets/{dataset_id}/documents?page=1&page_size=10` | `{"code":0,"data":{"docs":[{…"id":"779a934c…","chunk_count":0,…}],"total":1}}`（注意是 `data.docs`，不是数组） |
| 删 document | `DELETE /api/v1/datasets/{dataset_id}/documents`，body `{"ids":["779a934c…"]}` | `{"code":0}`；随后列表 `docs:[] , total:0` |
| 删 dataset | `DELETE /api/v1/datasets`，body `{"ids":["6ef7a234…"]}` | `{"code":0}`；随后 `GET /api/v1/datasets` → `{"code":0,"data":[]}`（测试数据已清理干净） |

### 内容上传契约（2026-11-11 15:02 实测，含应用侧端到端冒烟）

内容上传走 `src/server/services/content-service.ts`，适配器新增 `createDataset` / `updateDocumentMetaFields`。以下四条是**实测结论**，不是推测：

| 结论 | 实测依据 |
|---|---|
| 上传接口**不接受** `meta_fields` | `POST /api/v1/datasets/{id}/documents` 只读取 multipart 的 `file` 字段（服务端 `api/apps/sdk/doc.py` 的 `upload()` 里没有读取 `meta_fields`）；只能上传后再更新 |
| meta 写入用 `PUT /api/v1/datasets/{id}/documents/{doc_id}`，body `{"meta_fields":{…}}` | 实测返回 `code:0`；随后列表接口读回 `meta_fields` 与写入值完全一致（`content_key` / `owner_type` / `owner_id` / `library` / `archived` / `format` / `source`） |
| 该更新是**整体替换**，不是合并 | 服务端 `DocumentService.update_meta_fields()` 直接覆盖 `meta_fields` JSON 列；所以每次都要传完整字段集 |
| `GET /api/v1/datasets/{id}/documents/{doc_id}` 是**下载**接口（返回文件流） | 直接请求拿到的是原文内容而非 JSON；文档元数据（含 `meta_fields`）只能从列表接口 `data.docs[]` 读 |

建 dataset 契约：`POST /api/v1/datasets`，body `{name, description?, embedding_model?}`，响应 `data` 是**单个对象**（不是数组）；不传 `embedding_model` 时落到租户默认模型 `BAAI/bge-large-zh-v1.5@BAAI`。

应用侧 dataset 选择（ADR-007 单一 Dataset）：

- `RAGFLOW_DATASET_ID` 非空则直接用，不做查找；
- 否则按 `RAGFLOW_DATASET_NAME`（默认 `pakp-content`）调 `GET /api/v1/datasets?name=…` 精确匹配；RAGFlow 对不存在的名称返回**错误码**而不是空列表（`lacks permission for dataset '…'`），服务层把这种情况当作「没有」并新建；
- 本机已创建 `pakp-content`（id `cdca6016dd9d11f1820ba6aa99b57ab2`），作为统一内容库保留，冒烟测试产生的临时文档已删除，当前 `document_count = 0`。

端到端冒烟（真实 RAGFlow v0.20.5，内存 SQLite，临时 `pakp-smoke.txt`）：

1. 首次上传 → `document_id` 落库、`meta_fields` 写入并可读回；
2. 再次上传主内容 → 旧文档在列表中消失、`content_refs` 仍是同一行（`refIdStable: true`）、`content_key` 不变、`document_id` 换成新值；
3. 本地库：1 条 `primary` 引用 + 1 条 `pending` 的 `upsert` 同步任务；
4. 冒烟结束后删除临时文档，`docs:[] , total:0`。

### 解析、检索与下载（2026-11-11 实测）

- **解析触发**：上传时调用 `POST /api/v1/datasets/{id}/chunks`，body `{document_ids:[…]}`；触发失败不影响上传，引用停在 `pending`，由 `POST /api/parse/run` 兜底重试。
- **解析轮询**：读取 `GET /api/v1/datasets/{id}/documents` 的 `run`、`progress_msg`、`chunk_count`，回写 `content_refs.parse_status`；状态覆盖 `UNSTART / RUNNING / SCHEDULE / DONE / FAIL / CANCEL`。实测上传后为 `running`，约 9–12 秒转为 `succeeded`、`chunk_count = 1`。
- **检索**：`POST /api/v1/retrieval`，请求含 `question`、`dataset_ids`、`page_size`、`similarity_threshold`（默认 0.2）等字段；响应 `chunks[]` 带 `document_id` 与 `similarity`，应用层据此认回 `content_refs` 并做归属 / 归档 / 库别过滤。实测同一文档相似度 0.38–0.48，归档后同一检索 0 条。
- **下载**：`GET /api/v1/datasets/{id}/documents/{document_id}` 返回文件流（实测 `Content-Type: application/octet-stream`），内容与上传文件逐字节一致；该路径不是 JSON 详情接口。
- **失败路径**：解析 `FAIL` 回写、outbox 重试退避目前只有假网关单测覆盖，真实 RAGFlow 上的失败场景待实测。

### 还缺什么才能跑通问答

- 未配置任何 chat model API key。full 版镜像自带 embedding 模型（租户默认 `BAAI/bge-large-zh-v1.5@BAAI`），建库、上传、解析、向量化与检索均已够用；
- 问答 / 多轮会话、GraphRAG、RAPTOR 需要 chat model，当前不可用；应用侧 `GET /api/search` 只返回召回片段，不组装上下文、不调用生成模型；
- 若改用 `-slim` 镜像，必须额外配置外部 embedding 服务，否则创建 dataset 就会失败。

## LightRAG

- 部署方式：本机 Python 进程（ADR-010），不是 Docker；代码在 `infra/lightrag/`，venv 与数据目录已 gitignore
- 与 RAGFlow 关系：共用 Embedding 模型（同一份 `bge-large-zh-v1.5` 权重），独立图存储与向量存储（ADR-001）
- 当前状态：**已部署并实测**（2026-11-11）

| 字段 | 实测值 |
|---|---|
| 版本 / 部署方式 | `lightrag-hku[api]==1.5.7`，`lightrag-server` 本地进程；启动脚本 `infra/lightrag/start.ps1` |
| 地址与端口 | API `http://127.0.0.1:9621`；OpenAPI 文档 `/docs`；WebUI 随服务提供 |
| 鉴权 | `LIGHTRAG_API_KEY` → 请求头 `X-API-Key`；实测无 Key 为 **403**，带 Key 为 **200**。注意 `/health` 的 `auth_mode` 字段显示 `disabled`，与实际端点鉴权不一致，以实测状态码为准 |
| LLM | 2026-11-13 起生效：`openai` / `deepseek-chat` @ `https://api.deepseek.com/v1`（`LLM_TIMEOUT=300`）。此前的本机 Ollama `deepseek-r1:7b`（`http://127.0.0.1:11434`，纯 CPU 约 7 tok/s）在长文上必然 `ReadTimeout`，已弃用；配置经 `/admin/llm` 应用，写入 `infra/lightrag/.env` |
| Embedding | 本地 FastAPI 兼容服务 `infra/lightrag/embedding_server.py`，`http://127.0.0.1:9381/v1`；模型 `BAAI/bge-large-zh-v1.5`（从 RAGFlow 容器缓存复制到 `infra/lightrag/models/`），1024 维，归一化 |
| 图存储 / 向量存储位置 | 文件存储于 `infra/lightrag/data/rag_storage/`：NetworkX（`graph_chunk_entity_relation.graphml`）、NanoVectorDB（`vdb_*.json`）、JsonKV、JsonDocStatus；上传目录 `data/inputs/` |
| 构图与查询验证结果 | 118 字测试文本抽取约 **226 秒**完成（status `processed`，1 chunk）；产出 9 个实体 / 3 条关系；`GET /graph/label/list` 返回 9 个标签；`GET /graphs?label=#2B6CB0&max_depth=2` 返回 2 节点 / 1 边；`POST /query {mode:"mix"}` 约 **93.8 秒**返回中文答案 |
| 内容更新同步方式 | 业务侧 `POST /api/graph/sync` 按对象扫描主内容分块，`file_source=pakp:obj:{id}:{sha256 前 12 位}`；同哈希跳过，旧版本先删后写；LightRAG 后台异步抽取，进度用 `GET /api/graph/status` 查询 |

### 已验证 API 调用（2026-11-11）

| 方法 / 路径 | 请求要点 | 实测结果 |
|---|---|---|
| `GET /health` | 无鉴权 | `status=healthy`，返回版本、模型、存储与队列状态 |
| `POST /documents/text` | `{ text, file_source }` | 接受后返回 track_id，进入后台抽取 |
| `POST /documents/paginated` | `{ page, page_size }` | `page_size` **必须 ≥ 10**（小于 10 返回 422）；响应 `documents[]` 含 `file_path`、`status`、`error_msg` |
| `DELETE /documents/delete_document` | `{ doc_ids, delete_file, delete_llm_cache }` | 删除图文档与抽取缓存 |
| `GET /graph/label/list` | — | 返回实体名数组（按字典序；可能含抽取噪声，如 `#`） |
| `GET /graphs` | `label` / `max_depth` / `max_nodes` | 返回 `{ nodes[], edges[], is_truncated }`；`properties` 内含 `entity_type` / `description` |
| `POST /query` | `{ query, mode:"mix", include_references:true }` | 返回 `response` 与 `references[]`（`reference_id`、`file_path`），引用路径即写入时的 `file_source` |

### 已知行为与限制

- **子图按有向边展开**：实测 `#2B6CB0 → 品牌蓝` 存在边时，查 `#2B6CB0` 能返回两者，查 `品牌蓝` 返回空；UI 以入边实体为中心时会显示「没有邻居」。
- **单 workspace**：图与问答路由在服务端绑定默认 `rag` 实例，`LIGHTRAG-WORKSPACE` 头只在部分接口（如 `/health`）生效，无法给图谱 / 问答做按用户隔离。业务层改为**读侧过滤**（ADR-011）：标签列表、实体邻域、构图进度只保留 `properties.file_path` 能映射到当前账号对象（`pakp:obj:{objectId}:{hash}`）的节点 / 边 / 文档；问答若引用不到本账号文档则返回空答复。实测（2026-11-11）：第二个账号 0 条内容时 `/graph` 显示 0 个实体，此前会看到他人（已删除对象遗留）的 9 个实体。
- **抽取仍是全局的**：同事实体在 LightRAG 内部按名称合并，描述可能混合多个账号的原文；开放多用户前仍需拆分实例或工作目录。
- **引用过滤**：业务层只把 `pakp:obj:` 前缀且属于当前用户的引用展示为来源对象；未带前缀的图谱文档（如手工冒烟文档）不会出现在来源列表，但仍可能影响答案文本。
- **速度**：CPU 下 118 字文本约 3.8 分钟完成抽取、问答约 94 秒；文档越长越慢。`POST /api/graph/sync` 只负责入库，抽取在 LightRAG 后台继续，页面按 15 秒轮询进度。
- **抽取质量**：`deepseek-r1:7b` 会把 `#` 当成实体，关系描述偶发格式告警；当前结果可用于连通性与交互验收，不作为质量基线。

## 应用设置与 LightRAG 模型配置（ADR-025）

- **凭据密钥 `SETTINGS_ENC_KEY`**：应用侧只读环境变量，经 HKDF-SHA256 派生 AES-256-GCM 密钥，加密 `settings` 表里的整段配置 JSON（含 API Key）。已写入 `.env.local`，`.env.example` 留空占位。未配置时 `GET / PUT /api/settings/llm` 返回明确错误，**不做明文降级**。不要与 Logto / `AUTH_SECRET` 共用——轮换登录密钥会让已存 API Key 全部解不开；更换该变量等同于旧密文作废，需要重新保存一次配置。
- **`apply` 写入的键**：逐键改写 `infra/lightrag/.env` 的 `LLM_BINDING`（`ollama` 或 `openai`）、`LLM_MODEL`、`LLM_BINDING_HOST`、`LLM_BINDING_API_KEY`、`LLM_TIMEOUT`（秒）；文件里其它变量与注释原样保留，缺失的键追加到末尾。本机 Ollama 的 API Key 留空时写入占位值 `ollama`。
- **写入前的备份**：原 `.env` 复制为同目录带时间戳的备份文件，接口在失败时返回其路径。
- **重启范围**：通过 PowerShell 只查找并重启 `lightrag-server`（排除 `embedding_server` 与 9381 端口），不动 Ollama、Embedding 与 RAGFlow。重启期间 `/graph` 与图谱问答不可用（约 10–30 秒），在途抽取任务会中断。
- **重启是真的重启（2026-11-13 修）**：进程查询脚本的每一段必须用 `;` 分隔——用空格拼数组会让 PowerShell 把 `if (...)` 当成 `Select-Object` 的参数而直接失败。脚本退出码非 0、或查询结果为空时，`apply` **必须报错并回滚**，不能返回 `restarted: true`；否则旧进程会继续占用 9621 端口，健康检查照样 200，看起来「应用成功」，实际仍在跑旧模型。
- **启动进程的环境变量**：`spawn` 拉起 `lightrag-server.exe` 时带 `PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8`。stdout 被重定向到日志文件时，Python 默认用 GBK 编码，启动横幅里的 emoji 会触发 `UnicodeEncodeError` 直接退出。
- **健康检查与回滚**：重启后轮询 `GET /health` 最多 60 秒；超时或非 200 时把 `.env` 回滚为备份并重启回原配置，响应带 `rolledBack`；回滚后仍不通则提示手动检查服务。
- **平台约束**：自动重启只在 Windows 本机实现（依赖 PowerShell 查询进程），其它平台会返回「自动重启目前只支持 Windows 本机」，只能手动改 `.env` 并重启。
- **禁止在验收实例触发 `apply`**：它会真实重启正在服务的 LightRAG。配置页验收只做保存与 `test`；应用动作安排在无人使用的窗口，并先确认供应商可达。
- **本机模型上限（实测，已换云端）**：Ollama `deepseek-r1:7b` 纯 CPU 约 7 tok/s、单请求 300 秒，两篇长文双双 `ReadTimeout`——这是 2026-11-13 之前「图谱一个实体都没有」的直接原因。切换为 DeepSeek 后，三篇长文档（29 / 4 / 29 块）全部抽取成功；对仍失败的对象可调 `POST /api/graph/retry` 重抽。

## Embedding

- 决策：RAGFlow 与 LightRAG 共用 Embedding 模型，不共用向量库（ADR-001）
- 当前状态：**共用同一份权重已实测**——RAGFlow 使用镜像内置 `BAAI/bge-large-zh-v1.5@BAAI`；LightRAG 通过本地 OpenAI 兼容服务加载同一模型目录（1024 维、归一化）

| 字段 | 实测值 |
|---|---|
| 提供方 / 模型 | `BAAI/bge-large-zh-v1.5`（RAGFlow 内置 + LightRAG 本地服务共用同一份权重） |
| 服务地址 | RAGFlow 内置，无独立地址；LightRAG 使用 `http://127.0.0.1:9381/v1`（OpenAI 兼容，模型名 `bge-large-zh-v1.5`） |
| 维度与配置 | 1024 维；`normalize_embeddings=true`；`EMBEDDING_DIM=1024` |
| 两套系统验证结果 | RAGFlow 解析与检索已实测；LightRAG 文档向量化与检索已实测（中文 / 英文样例均返回 1024 维归一化向量） |

## 需求主题采集（代码已接，本环境未实测）

只记录代码读取的环境变量名和它调用的官方地址。本环境没有密钥，没有发出过真实请求，下面不是实测结果。

| 变量名 | 用途 |
|--------|------|
| `DEMAND_COLLECT_ENABLED` | `false` 时不挂每日任务 |
| `DEMAND_COLLECT_HOUR` | 每天几点之后跑，默认 4（即 04:10） |
| `DOUYIN_CLIENT_KEY` / `DOUYIN_CLIENT_SECRET` | 抖音开放平台应用密钥，不是个人登录 |
| `X_BEARER_TOKEN` | X 官方近期搜索的令牌 |
| `X_DEMAND_QUERY` | 你要搜索的题目关键词 |

代码调用的官方地址：`https://open.douyin.com/oauth/client_token/`、`https://open.douyin.com/hotsearch/sentences/`、`https://api.x.com/2/tweets/search/recent`。没有密钥或官方拒绝时只记跳过或失败。不要把真实密钥写进本文档。

## 生成知识包、闲鱼上架与收入（代码已接，本环境未实测）

本环境没有大模型之外的闲管家凭据，也没有发出真实上架请求。下面是代码实际读取的变量名与调用的官方地址，不是实测结果。

| 变量名 | 用途 |
|--------|------|
| `APP_URL` | 生成交付链接的站点地址；不填按 `http://localhost:3000` |
| `XIANYU_BUTLER_APP_ID` / `XIANYU_BUTLER_APP_SECRET` | 闲管家开放平台应用凭据 |
| `XIANYU_BUTLER_MCH_ID` / `XIANYU_BUTLER_MCH_SECRET` | 商户凭据 |
| `XIANYU_BUTLER_USER_NAME` | 闲鱼会员名 |
| `XIANYU_BUTLER_CHANNEL_CAT_ID` | 官方类目 hash |
| `XIANYU_BUTLER_IMAGE_URLS` | 至少一张公网封面图，多个用逗号分隔 |
| `XIANYU_BUTLER_PROVINCE` / `CITY` / `DISTRICT` | 发货地区编码 |
| `XIANYU_BUTLER_STOCK` | 库存，默认 100 |
| `XIANYU_BUTLER_ITEM_BIZ_TYPE` / `SP_BIZ_TYPE` | 商品业务类型，默认 2 / 1，需按官方类目确认 |

官方地址与调用方式：

- 基础地址 `https://open.goofish.pro`；
- 创建商品 `POST /api/open/product/create`；
- 上架商品 `POST /api/open/product/publish`；
- 查询参数 `appid`、`timestamp`、`sign`；签名 `md5(app_id,app_secret,body_md5,timestamp,mch_id,mch_secret)`，成功码 `code = 0`；
- 官方没有无物流的自动发货接口。系统生成 `GET /api/commerce/delivery/<token>` 的公开下载链接，由管家侧的自动发货消息发送；`listed` / `delisted` 才放行。

生成内容与个人资产隔离：写 `generated_packs`，不写 `objects`，不打分，不排评分队列。

交付链接要买家能打开。`APP_URL` 是 localhost 时只能自己测试；正式上架需要一个买家可访问的公网地址，或按哲学 Skill 的本地桥接方式暴露这一条下载路由。

## 自媒体发布桥接（ADR-068 / ADR-069）

平台不直接保存账号凭据。发布由本机 `scripts/media-bridge.mts` 执行，平台只通过 HTTP 下发任务：

| 变量名 | 用途 |
|--------|------|
| `MEDIA_BRIDGE_PORT` | 桥接端口，默认 `9400` |
| `MEDIA_BRIDGE_BASE_URL` | 平台调桥接的地址，默认 `http://127.0.0.1:9400` |
| `MEDIA_BRIDGE_TOKEN` | 平台与桥接之间的 Bearer token；只放 `.env.local` |
| `EGO_BROWSER_BIN` | ego-browser 可执行文件路径，默认从 PATH 找 |
| `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` | 公众号官方 API；不填则公众号退回 `manual` |
| `WECHAT_MP_AUTHOR` | 公众号作者名，可空 |

使用顺序：

1. `npm run media:check`：确认 ego-browser 与配置可读。
2. `npm run media:login`：在 ego lite 的 `media-publish` TaskSpace 里打开小红书创作页与公众号后台，各登录一次。登录态只在本机浏览器。
3. `npm run media:bridge`：启动桥接；`GET /health` 返回 `{ ok, ego, space, wechatApi }`。
4. 在 `/admin/media` 打开自动发布或保持 `manual`；自动模式受平台每日上限限制。

降级行为：桥接未启动、token 不匹配、ego-browser 缺失、公众号缺密钥，都只让对应文案退回 `manual` 或记 `failed`，平台其他功能照常可用。发布失败不重试到失控，也不伪造链接。

## 设计草案（非已验证集成）

- [DRAFT：元数据、content_ref、四阶段状态机与 Logto 清单](archive/01_PHASE1_DESIGN.md)
- 草案中的应用 env 名和 OIDC 路径均需正式实现后复核，不得据此判断服务已可用。
