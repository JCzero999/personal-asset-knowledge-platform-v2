RAGFlow 适配层（唯一外部内容入口）。

客户端在 `client.ts`。方法与文件里的实现一致，HTTP 路径以各方法注释为准（RAGFlow v0.20.5）：

| 方法 | 调用 |
|---|---|
| `listDatasets` | `GET /api/v1/datasets` |
| `createDataset` | `POST /api/v1/datasets` |
| `createDocument` | `POST /api/v1/datasets/{id}/documents`（multipart，字段 `file`） |
| `listDocuments` | `GET /api/v1/datasets/{id}/documents` |
| `listChunks` | `GET /api/v1/datasets/{id}/documents/{docId}/chunks` |
| `retrieve` | `POST /api/v1/retrieval` |
| `downloadDocument` | `GET /api/v1/datasets/{id}/documents/{docId}`（文件流，不走 JSON 信封） |
| `startParsing` | `POST /api/v1/datasets/{id}/chunks` |
| `updateDocumentMetaFields` | `PUT /api/v1/datasets/{id}/documents/{docId}`，body `{ meta_fields }` |
| `renameDocument` | `PUT /api/v1/datasets/{id}/documents/{docId}`，body `{ name }` |
| `deleteDocument` | `DELETE /api/v1/datasets/{id}/documents`，body `{ ids }` |

约定：

- 鉴权用 `Authorization: Bearer <token>`，token 来自 RAGFlow `api_token.token`（`ragflow-` 前缀）。
- 业务错误统一抛 `src/domain/errors.ts` 里的错误：404/未找到 → `NotFoundError`，参数错误（code 102）→ `ValidationError`，其余外部/鉴权失败 → `DomainError("INTERNAL")`。
- 客户端不做重试、outbox 与业务映射，那些属于 `src/server/services`（其中 content / asset / graph / admin 的服务文件是重新导出，实现在 `src/modules`）。
- 环境变量：`RAGFLOW_BASE_URL`、`RAGFLOW_API_KEY`，可用 `createRagflowClientFromEnv()` 构造。

真实接口契约与实测记录见 `docs/04_INTEGRATION.md` 与 `docs/06_API.md`。单测使用 mock fetch，不依赖本地服务。
