# 内容模块

上传、解析轮询、同步 outbox、词法检索与搜索编排。

适用：文件进 RAGFlow、按关键词找内容。
不适用：打分、实践结算、图谱写入、管理后台。

依赖：领域类型、数据库、RAGFlow 适配器、内容仓储，以及资产模块的对象服务（只经 `@/shared/contracts/object-service`）。
公开入口是 `index.ts`。旧路径 `src/server/services/*` 只做兼容重导出。
