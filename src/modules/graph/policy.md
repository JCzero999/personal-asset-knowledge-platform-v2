# 图谱模块

LightRAG 构图、邻域、标签、来源文档，以及问答生成所用的模型 HTTP 辅助。

适用：看子图、列标签、按实体找来源对象。
不适用：代替搜索、改对象状态、在只读 agent-tools 里调用图问答。

依赖：LightRAG / RAGFlow 适配器、内容仓储，以及对象服务与词法检索（只经 contracts）。
2D/3D 舞台与布局 Worker 仍在 `src/components/graph` 与 `src/workers`，因为 Worker URL 相对组件文件解析。
