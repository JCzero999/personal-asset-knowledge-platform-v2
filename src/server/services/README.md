# server/services

这里有两类文件，都还在被引用。阶段 5 不删兼容重新导出。

**兼容重新导出（ADR-051）。** content / asset / graph / admin 的实现在 `src/modules/<id>/logic`。下列文件只 `export *` 同一份函数。路由、测试、导入编排和 agent-tools 仍从这里引用：

- content：`content-service`、`parse-service`、`sync-service`、`search-service`、`lexical-search-service`
- asset：`object-service`、`asset-service`、`asset-ai`、`lifecycle-service`、`knowledge-pack-service`、`usage-service`、`reassess-service`
- graph：`graph-service`、`graph-answer-service`
- admin：`admin-service`、`value-metrics-service`

`src/lib/lifecycle-score.ts` 与 `src/lib/knowledge-pack.ts` 也是这种重新导出，不在本目录。`src/lib/nav-items.ts` 仍是界面读一级导航的唯一导入点，实现在 `src/core/layout/nav.ts`。

**仍写在这里的实现。** 导入编排、词表、用户、审计、大模型设置、模型探测，以及使用度复核的调度与状态。它们被多个模块共用，或处在一条事务里。阶段 3 没有搬，见 ADR-051。
