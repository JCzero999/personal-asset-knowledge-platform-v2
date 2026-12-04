# 管理模块

只读总览、服务探测、价值兜底计数。页面仍在 `src/app/admin`。

适用：管理员看规模、失败任务和兜底次数。最近失败包含同步、解析和评分。
不适用：登录、授权判定、词表写入、大模型密钥存储。那些留在平台层（`user-service`、`audit-service`、`vocabulary-service`、`llm-settings-service`）。

本模块不 import 内容、资产、图谱的 logic。
