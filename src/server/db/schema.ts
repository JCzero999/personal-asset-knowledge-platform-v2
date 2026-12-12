import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

/**
 * 业务库表结构。时间统一 TEXT UTC ISO-8601，id 使用 ULID。
 *
 * 约束分工：允许的取值尽量用 CHECK 钉死在数据库里，应用层再给出可读错误；
 * 领域规则（状态机）在 `src/domain/workflow.ts` 重复实现，两层都不能省。
 */

/**
 * 分类词表（ADR-023）。`code` 是主键且一经创建不可改——改名只动 label，
 * 因此 `objects.category_code` 的存量值天然就是合法的外键值。
 *
 * `normalized` 是查重键：`displayLabel`（NFKC、连续空白压成一个、trim）后小写；
 * 重命名只改 label，同时重算 normalized，冲突返回 409。
 */
export const categories = sqliteTable(
  "categories",
  {
    code: text("code").primaryKey(),
    label: text("label").notNull(),
    normalized: text("normalized").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** active 才出现在新建面板；archived 只影响新建，历史对象照常显示。 */
    state: text("state").notNull().default("active"),
    /** 内置分类不可删除（只能改名、排序、停用）。 */
    isSystem: integer("is_system", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("categories_state_check", sql`state in ('active', 'archived')`),
    uniqueIndex("categories_normalized_uq").on(table.normalized),
    index("categories_sort_idx").on(table.sortOrder),
  ],
);

/** 标签词表：`normalized` 唯一，重命名只改 label（object_tags 存的是 id）。 */
export const tags = sqliteTable(
  "tags",
  {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    normalized: text("normalized").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("tags_normalized_uq").on(table.normalized)],
);

export const objects = sqliteTable(
  "objects",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    /** 检索影子列（ADR-024）：NFKC + 小写 + 空白收敛，写入与查询共用 normalizeSearchText。 */
    titleNorm: text("title_norm"),
    descriptionNorm: text("description_norm"),
    library: text("library").notNull(),
    source: text("source").notNull(),
    origin: text("origin").notNull(),
    /** 分类（ADR-023）：作品必有、资产可空；外键指向 categories.code。 */
    categoryCode: text("category_code").references(() => categories.code),
    priority: text("priority").notNull(),
    archivedAt: text("archived_at"),
    libraryChangedAt: text("library_changed_at"),
    ownerSub: text("owner_sub").notNull(),
    revision: integer("revision").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    deletedAt: text("deleted_at"),
    // 以下两列只有 work 有值，asset 必须为 NULL（status 由 CHECK 钉死）。
    status: text("status"),
    sourceNote: text("source_note"),
    // ---- 作品生命周期（ADR-029）：只有 work 有值 ----
    publishedAt: text("published_at"),
    practicedAt: text("practiced_at"),
    /** 实践数据快照（跳出率等），JSON 文本。 */
    practiceMetrics: text("practice_metrics"),
    /** 实践结算出的内库资产 id：一个作品最多结算一次（唯一索引）。 */
    settledAssetId: text("settled_asset_id").references((): AnySQLiteColumn => objects.id),
    // ---- 资产流转（ADR-029）：只有 asset 有值 ----
    sourceType: text("source_type"),
    aiStatus: text("ai_status"),
    aiScore: integer("ai_score"),
    aiScoreDetail: text("ai_score_detail"),
    valueLevel: text("value_level"),
    valueScores: text("value_scores"),
    valueAssessedAt: text("value_assessed_at"),
    useCount: integer("use_count").notNull().default(0),
    lastUsedAt: text("last_used_at"),
    /** 手动锁定等级：自动升降级跳过锁定资产（v2.1 §2）。 */
    valueLevelLocked: integer("value_level_locked", { mode: "boolean" })
      .notNull()
      .default(false),
    /** 沉淀时的正文 sha256 与前 2000 字快照（v2.1 §4）。 */
    contentHash: text("content_hash"),
    contentSnapshot: text("content_snapshot"),
    contentSnapshotAt: text("content_snapshot_at"),
    /** 最近一次自动升降级时间：24 小时内不再调整（v2.1 §2 安全阀）。 */
    lastLevelAdjustAt: text("last_level_adjust_at"),
    /** practiced_work 资产的来源作品。 */
    originWorkId: text("origin_work_id").references((): AnySQLiteColumn => objects.id),
  },
  (table) => [
    check("objects_type_check", sql`type in ('asset', 'work')`),
    check("objects_library_check", sql`library in ('internal', 'external')`),
    check("objects_priority_check", sql`priority in ('low', 'medium', 'high')`),
    check(
      "objects_source_check",
      sql`source in ('handwritten', 'ai_extracted', 'imported')`,
    ),
    check("objects_origin_check", sql`origin in ('self', 'imported')`),
    check(
      "objects_status_only_for_work",
      sql`type = 'work' OR status IS NULL`,
    ),
    // 作品只存在于外库（ADR-029 取代 ADR-008）：内库只有资产。
    check("objects_work_must_be_external", sql`type = 'asset' OR library = 'external'`),
    // 「已实践」是外库作品的手动确认，内库不存在作品，因此这是冗余但廉价的护栏。
    check(
      "objects_practiced_requires_external",
      sql`status IS NULL OR status <> 'practiced' OR library = 'external'`,
    ),
    // 取值域：应用层已收敛，这里钉死，避免绕过服务层写入脏值。
    check(
      "objects_status_check",
      sql`status IS NULL OR status IN ('draft', 'finished', 'published', 'practiced')`,
    ),
    // 分类已词表化（ADR-023），取值由 categories 外键保证。
    // 资产不带来源说明；作品必须有分类。
    check(
      "objects_asset_has_no_source_note",
      sql`type = 'work' OR source_note IS NULL`,
    ),
    check("objects_work_requires_category", sql`type = 'asset' OR category_code IS NOT NULL`),
    // 作品专属字段对资产为 NULL；资产专属字段对作品为 NULL（use_count 保持 0）。
    check(
      "objects_work_only_fields",
      sql`type = 'work' OR (published_at IS NULL AND practiced_at IS NULL
            AND practice_metrics IS NULL AND settled_asset_id IS NULL)`,
    ),
    check(
      "objects_asset_only_fields",
      sql`type = 'asset' OR (source_type IS NULL AND ai_status IS NULL AND ai_score IS NULL
            AND ai_score_detail IS NULL AND value_level IS NULL AND value_scores IS NULL
            AND value_assessed_at IS NULL AND use_count = 0 AND last_used_at IS NULL
            AND origin_work_id IS NULL)`,
    ),
    check(
      "objects_source_type_check",
      sql`source_type IS NULL OR source_type IN ('ai_extract', 'external_direct', 'practiced_work')`,
    ),
    check(
      "objects_ai_status_check",
      sql`ai_status IS NULL OR ai_status IN
            ('unscored', 'auto_pass', 'needs_review', 'low_value', 'approved', 'rejected')`,
    ),
    check("objects_ai_score_check", sql`ai_score IS NULL OR (ai_score >= 0 AND ai_score <= 100)`),
    check("objects_value_level_check", sql`value_level IS NULL OR value_level IN ('S','A','B','C')`),
    check("objects_use_count_check", sql`use_count >= 0`),
    // 规格 v2.0 规则 4：内库资产必须有 5 维分与等级。服务层在自动入库、
    // 人工复核、实践结算时都会写这三列；数据库这里做最后一道，防止崩溃或
    // 绕过服务层的直写留下「进了内库却没评估」的资产。
    check(
      "objects_internal_asset_requires_value",
      sql`type <> 'asset' OR library <> 'internal'
            OR (value_level IS NOT NULL AND value_scores IS NOT NULL
                AND value_assessed_at IS NOT NULL)`,
    ),
    index("objects_category_code_idx").on(table.categoryCode),
    /** 词法检索的候选面（ADR-024）：owner + 未删除 + 未归档。 */
    index("objects_owner_scope_idx").on(table.ownerSub, table.deletedAt, table.archivedAt),
    index("objects_type_status_idx").on(table.type, table.status),
    index("objects_library_idx").on(table.library),
    index("objects_updated_at_idx").on(table.updatedAt),
    index("objects_ai_status_idx").on(table.type, table.aiStatus),
    index("objects_value_level_idx").on(table.type, table.valueLevel),
    // 一个作品最多结算出一个内库资产：并发点两次「已实践」也不会产生两条资产。
    // 只约束 practiced_work：同一草稿可以产出多条 ai_extract 资产（origin_work_id
    // 是来源线索，不是唯一键）；提炼幂等由服务层查重保证。
    uniqueIndex("objects_origin_work_uq")
      .on(table.originWorkId)
      .where(sql`origin_work_id IS NOT NULL AND source_type = 'practiced_work'`),
  ],
);

/**
 * 对象 ↔ 标签。标签是内容的属性，资产也允许打标签（R2）。
 *
 * 两侧都 ON DELETE CASCADE：真删对象 / 删标签时链接自然消失；对象是软删除，
 * 行还在，级联不会触发——因此「使用次数」统计必须显式 join objects 并排除
 * `deleted_at`（ADR-016 风险 R3）。
 */
export const objectTags = sqliteTable(
  "object_tags",
  {
    objectId: text("object_id")
      .notNull()
      .references(() => objects.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.objectId, table.tagId] }),
    index("object_tags_tag_idx").on(table.tagId),
  ],
);

export const contentRefs = sqliteTable(
  "content_refs",
  {
    id: text("id").primaryKey(),
    ownerType: text("owner_type").notNull(),
    ownerId: text("owner_id").notNull(),
    /** 固定为 ragflow（单一内容底座，ADR-005/007）。 */
    provider: text("provider").notNull(),
    datasetId: text("dataset_id").notNull(),
    /**
     * 可变指针，不是身份：RAGFlow 正文更新是「删除 + 重传」，document_id 会变。
     * 身份/幂等键是 content_key。
     */
    documentId: text("document_id").notNull(),
    contentKey: text("content_key").notNull(),
    role: text("role").notNull(),
    documentName: text("document_name"),
    contentHash: text("content_hash"),
    mime: text("mime"),
    sizeBytes: integer("size_bytes"),
    parseStatus: text("parse_status").notNull().default("pending"),
    parseError: text("parse_error"),
    syncState: text("sync_state").notNull().default("pending"),
    lastSyncedAt: text("last_synced_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    deletedAt: text("deleted_at"),
  },
  (table) => [
    check("content_refs_owner_type_check", sql`owner_type in ('asset', 'work')`),
    check("content_refs_provider_check", sql`provider = 'ragflow'`),
    check("content_refs_role_check", sql`role in ('primary', 'attachment')`),
    check("content_refs_dataset_id_check", sql`length(dataset_id) > 0`),
    check("content_refs_document_id_check", sql`length(document_id) > 0`),
    check("content_refs_content_key_check", sql`length(content_key) > 0`),
    check(
      "content_refs_parse_status_check",
      sql`parse_status in ('pending', 'running', 'succeeded', 'failed')`,
    ),
    check(
      "content_refs_sync_state_check",
      sql`sync_state in ('pending', 'synced', 'sync_failed', 'deleted')`,
    ),
    uniqueIndex("content_refs_dataset_document_uq").on(table.datasetId, table.documentId),
    uniqueIndex("content_refs_dataset_content_key_uq").on(table.datasetId, table.contentKey),
    // 每个对象最多一个有效的主内容引用。
    uniqueIndex("content_refs_primary_owner_uq")
      .on(table.ownerType, table.ownerId)
      .where(sql`role = 'primary' AND deleted_at IS NULL`),
    index("content_refs_owner_idx").on(table.ownerType, table.ownerId),
  ],
);

export const libraryEvents = sqliteTable(
  "library_events",
  {
    id: text("id").primaryKey(),
    objectId: text("object_id")
      .notNull()
      .references(() => objects.id),
    fromLibrary: text("from_library").notNull(),
    toLibrary: text("to_library").notNull(),
    /** 迁移理由，必填：内库是「已验证」的承诺，需要可追溯。 */
    reason: text("reason").notNull(),
    /** 谁做的：当前为 Logto sub，Phase 1 单用户也照实记录。 */
    actorSub: text("actor_sub").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("library_events_from_check", sql`from_library in ('internal', 'external')`),
    check("library_events_to_check", sql`to_library in ('internal', 'external')`),
    // 迁移记录必须真正跨库，同库记录没有审计意义。
    check("library_events_cross_check", sql`from_library <> to_library`),
    index("library_events_object_idx").on(table.objectId, table.createdAt),
  ],
);

/**
 * 同步 outbox：内容变更即入队，Phase 3 由 LightRAG worker 消费。
 * 这里只负责可靠落队，不实现投递。
 */
export const syncJobs = sqliteTable(
  "sync_jobs",
  {
    id: text("id").primaryKey(),
    ownerType: text("owner_type").notNull(),
    ownerId: text("owner_id").notNull(),
    contentRefId: text("content_ref_id").references(() => contentRefs.id),
    action: text("action").notNull(),
    state: text("state").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    availableAt: text("available_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("sync_jobs_action_check", sql`action in ('upsert', 'delete')`),
    check("sync_jobs_state_check", sql`state in ('pending', 'running', 'done', 'failed')`),
    // 同一对象同一动作最多一个活跃任务：重复入队直接返回已有任务（outbox 去重）。
    uniqueIndex("sync_jobs_active_uq")
      .on(
        table.ownerType,
        table.ownerId,
        sql`coalesce(${table.contentRefId}, '')`,
        table.action,
      )
      .where(sql`state in ('pending', 'running')`),
    index("sync_jobs_state_idx").on(table.state, table.availableAt),
  ],
);

/**
 * 授权六表（ADR-019）。Logto 只证明 `sub`，授权真相源全在这里。
 *
 * 时间统一 TEXT UTC ISO-8601；`id` 仍是 ULID。`users.sub` 唯一但不作主键：
 * 将来换 IdP 只改 sub 一处，外键与审计不受影响。
 */
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    sub: text("sub").notNull(),
    displayName: text("display_name").notNull(),
    email: text("email"),
    state: text("state").notNull().default("active"),
    createdAt: text("created_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
  },
  (table) => [
    uniqueIndex("users_sub_uq").on(table.sub),
    check("users_state_check", sql`state in ('active', 'disabled')`),
  ],
);

export const roles = sqliteTable("roles", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  isSystem: integer("is_system", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const permissions = sqliteTable("permissions", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  groupKey: text("group_key").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const rolePermissions = sqliteTable(
  "role_permissions",
  {
    roleKey: text("role_key")
      .notNull()
      .references(() => roles.key, { onDelete: "cascade" }),
    permissionKey: text("permission_key")
      .notNull()
      .references(() => permissions.key, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.roleKey, table.permissionKey] })],
);

export const userRoles = sqliteTable(
  "user_roles",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleKey: text("role_key")
      .notNull()
      .references(() => roles.key, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.roleKey] }),
    index("user_roles_role_idx").on(table.roleKey),
  ],
);

/**
 * 审计表。`actor_user_id` 故意不加外键：用户被删或 `sub` 变更后审计仍要可读，
 * 因此只存 `actor_sub` 快照（ADR-019 第 8 条）。表本身不级联删除。
 */
export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    actorSub: text("actor_sub").notNull(),
    actorUserId: text("actor_user_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    detail: text("detail"),
    result: text("result").notNull().default("ok"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("audit_events_result_check", sql`result in ('ok', 'error', 'denied')`),
    index("audit_events_created_idx").on(table.createdAt),
    index("audit_events_actor_idx").on(table.actorUserId, table.createdAt),
    index("audit_events_target_idx").on(table.targetType, table.targetId),
  ],
);

/**
 * 资产使用事件（规格 v2.1 §2）：一次记录 = 一次明确动作。
 *
 * `use_count` 是累计快照，事件流才是「最近 30 天用了几次」的事实来源；
 * 同一资产同一动作同一人 1 小时内只记一次（服务层去重）。
 */
export const assetUsageEvents = sqliteTable(
  "asset_usage_events",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => objects.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    occurredAt: text("occurred_at").notNull(),
    actorSub: text("actor_sub").notNull(),
  },
  (table) => [
    check(
      "asset_usage_events_kind_check",
      sql`kind in ('detail_dwell', 'open_source', 'copy', 'reference')`,
    ),
    index("asset_usage_events_asset_time_idx").on(table.assetId, table.occurredAt),
  ],
);

/**
 * 价值评估历史（规格 v2.1 §3，append-only）。
 *
 * 所有写 `objects.value_*` 的路径都先插一条历史再更新主表；`prev_*` 是更新前
 * 的旧值，创建/沉淀/复核时为 NULL。`assessed_by` 存 actor sub、`system` 或
 * `migration`，不设外键——用户删除后历史仍要可读。
 */
export const valueAssessmentHistory = sqliteTable(
  "value_assessment_history",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => objects.id, { onDelete: "cascade" }),
    assessedAt: text("assessed_at").notNull(),
    assessedBy: text("assessed_by").notNull(),
    trigger: text("trigger").notNull(),
    valueLevel: text("value_level").notNull(),
    valueScores: text("value_scores"),
    prevLevel: text("prev_level"),
    prevScores: text("prev_scores"),
    reason: text("reason"),
  },
  (table) => [
    check(
      "value_assessment_history_level_check",
      sql`value_level in ('S', 'A', 'B', 'C')`,
    ),
    check(
      "value_assessment_history_prev_level_check",
      sql`prev_level is null or prev_level in ('S', 'A', 'B', 'C')`,
    ),
    check(
      "value_assessment_history_trigger_check",
      sql`"trigger" in ('create', 'settle', 'review', 'manual_reassess',
            'auto_upgrade', 'auto_downgrade', 'migration')`,
    ),
    index("value_assessment_history_asset_time_idx").on(table.assetId, table.assessedAt),
  ],
);

/**
 * 系统设置（ADR-025）。
 *
 * 值整段加密（`v1.<iv>.<tag>.<ciphertext>`，AES-256-GCM），密钥由
 * 独立变量 `SETTINGS_ENC_KEY` 经 HKDF-SHA256 派生；读取路径只在内存里解密，
 * 接口只回掩码。不做外键：`updated_by` 是 sub 快照，用户删除后仍要可读。
 */
export const settings = sqliteTable(
  "settings",
  {
    key: text("key").primaryKey(),
    valueEncrypted: text("value_encrypted").notNull(),
    updatedAt: text("updated_at").notNull(),
    updatedBy: text("updated_by").notNull(),
  },
  () => [check("settings_key_check", sql`length(key) > 0`)],
);

export type ObjectRow = typeof objects.$inferSelect;
export type NewObjectRow = typeof objects.$inferInsert;
export type CategoryRow = typeof categories.$inferSelect;
export type NewCategoryRow = typeof categories.$inferInsert;
export type TagRow = typeof tags.$inferSelect;
export type NewTagRow = typeof tags.$inferInsert;
export type ObjectTagRow = typeof objectTags.$inferSelect;
export type ContentRefRow = typeof contentRefs.$inferSelect;
export type NewContentRefRow = typeof contentRefs.$inferInsert;
export type LibraryEventRow = typeof libraryEvents.$inferSelect;
export type NewLibraryEventRow = typeof libraryEvents.$inferInsert;
export type SyncJobRow = typeof syncJobs.$inferSelect;
export type NewSyncJobRow = typeof syncJobs.$inferInsert;
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type RoleRow = typeof roles.$inferSelect;
export type PermissionRow = typeof permissions.$inferSelect;
export type AuditEventRow = typeof auditEvents.$inferSelect;
export type NewAuditEventRow = typeof auditEvents.$inferInsert;
export type AssetUsageEventRow = typeof assetUsageEvents.$inferSelect;
export type NewAssetUsageEventRow = typeof assetUsageEvents.$inferInsert;
export type ValueAssessmentHistoryRow = typeof valueAssessmentHistory.$inferSelect;
export type NewValueAssessmentHistoryRow = typeof valueAssessmentHistory.$inferInsert;
export type SettingRow = typeof settings.$inferSelect;
export type NewSettingRow = typeof settings.$inferInsert;

/**
 * 批量导入作业（ADR-032）：一次导入 = 一个作业。
 *
 * `total/done/failed/skipped` 是派生计数的缓存：每次条目阶段变化后由服务层
 * 按 `import_items` 重算，避免「作业说完成 3 条、实际 2 条」这类漂移。
 * `summary_json` 存本次新建的标签 / 分类与停止原因，供详情页与事后合并。
 */
export const importJobs = sqliteTable(
  "import_jobs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("queued"),
    /** 1 = 草稿准备就绪后自动提炼；0 = 只停在「待提炼」。 */
    autoExtract: integer("auto_extract", { mode: "boolean" }).notNull().default(true),
    /** 指定大类（ADR-036）：非空时本作业的草稿一律落在该分类，AI 只判断标签。 */
    categoryCode: text("category_code").references(() => categories.code),
    total: integer("total").notNull().default(0),
    done: integer("done").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    /** 停在「未提炼」的条目数（ADR-040）；与其余计数字段一样由 refreshJob 重算。 */
    pendingExtract: integer("pending_extract").notNull().default(0),
    /** 本作业累计的模型调用次数（分类 + 提炼 + 打分），只是观察值。 */
    modelCalls: integer("model_calls").notNull().default(0),
    /** 提炼专用计数；本批已用 = extractCalls - extractBudgetBase（ADR-040）。 */
    extractCalls: integer("extract_calls").notNull().default(0),
    extractBudgetBase: integer("extract_budget_base").notNull().default(0),
    /** 本批开始时间：连续失败闸门与批次窗口以它为界。 */
    extractStartedAt: text("extract_started_at"),
    summaryJson: text("summary_json"),
    error: text("error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "import_jobs_status_check",
      sql`status in ('queued', 'running', 'paused', 'done', 'partial', 'failed', 'cancelled')`,
    ),
    check(
      "import_jobs_counts_check",
      sql`total >= 0 AND done >= 0 AND failed >= 0 AND skipped >= 0 AND pending_extract >= 0
          AND model_calls >= 0 AND extract_calls >= 0 AND extract_budget_base >= 0`,
    ),
    index("import_jobs_owner_idx").on(table.ownerSub, table.createdAt),
    index("import_jobs_status_idx").on(table.status),
  ],
);

/**
 * 导入条目（ADR-032）：一个文件 = 一个条目 = 一个外库作品草稿。
 *
 * `stage` 是 worker 唯一的推进依据，进程重启后从库里续跑；
 * `resume_stage` 在失败时记住失败前的阶段，重试从那里继续，不清空已完成阶段；
 * `retry_at` 是指数退避的下次可推进时间。
 */
export const importItems = sqliteTable(
  "import_items",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => importJobs.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    mime: text("mime"),
    /** 原文件 SHA-256：同 hash 去重（跨库对照 content_refs）。 */
    contentHash: text("content_hash"),
    /** 条目对应的外库作品草稿；上传失败时已软删，置 NULL。 */
    objectId: text("object_id").references(() => objects.id, { onDelete: "set null" }),
    stage: text("stage").notNull().default("uploaded"),
    resumeStage: text("resume_stage"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    aiCategory: text("ai_category"),
    aiTagsJson: text("ai_tags_json"),
    aiConfidence: real("ai_confidence"),
    assetsCreated: integer("assets_created").notNull().default(0),
    retryAt: text("retry_at"),
    /**
     * 本批入队时刻（= 入队时的 `import_jobs.extract_started_at`）。
     * 批次归属的唯一依据：`stage` 决定完成 / 失败，接口据此算本批进度。
     */
    extractBatchAt: text("extract_batch_at"),
    /** 推进租约（ADR-036）：被某个推进者认领到此刻，其它推进者不再选中。 */
    claimedAt: text("claimed_at"),
    claimedBy: text("claimed_by"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "import_items_stage_check",
      sql`stage in ('uploaded', 'parsing', 'converting', 'classifying',
            'ready', 'extracting', 'done', 'pending_extract', 'failed', 'skipped')`,
    ),
    check(
      "import_items_resume_stage_check",
      sql`resume_stage IS NULL OR resume_stage in ('uploaded', 'parsing', 'converting',
            'classifying', 'ready', 'extracting')`,
    ),
    check("import_items_attempts_check", sql`attempts >= 0`),
    check("import_items_assets_check", sql`assets_created >= 0`),
    check(
      "import_items_confidence_check",
      sql`ai_confidence IS NULL OR (ai_confidence >= 0 AND ai_confidence <= 1)`,
    ),
    uniqueIndex("import_items_job_hash_uq")
      .on(table.jobId, table.contentHash)
      .where(sql`content_hash IS NOT NULL AND stage <> 'skipped'`),
    index("import_items_hash_idx").on(table.contentHash),
    index("import_items_stage_idx").on(table.stage),
    index("import_items_job_idx").on(table.jobId, table.createdAt),
  ],
);

export type ImportJobRow = typeof importJobs.$inferSelect;
export type NewImportJobRow = typeof importJobs.$inferInsert;
export type ImportItemRow = typeof importItems.$inferSelect;
export type NewImportItemRow = typeof importItems.$inferInsert;

/**
 * 生命周期 outbox（ADR-049）。
 *
 * 只排队「给未打分外库资产跑现有六维打分」。认领、退避、活跃去重与
 * `sync_jobs` 同一套做法，但不往 sync_jobs 里加动作——那张表的 CHECK
 * 与活跃唯一索引是内容同步契约。
 *
 * 不排队实践结算、人工复核或等级改写。对象删除时任务一起消失。
 */
export const lifecycleJobs = sqliteTable(
  "lifecycle_jobs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    objectId: text("object_id")
      .notNull()
      .references(() => objects.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    state: text("state").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    availableAt: text("available_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("lifecycle_jobs_action_check", sql`action in ('score')`),
    check("lifecycle_jobs_state_check", sql`state in ('pending', 'running', 'done', 'failed')`),
    check("lifecycle_jobs_attempts_check", sql`attempts >= 0`),
    uniqueIndex("lifecycle_jobs_active_uq")
      .on(table.objectId, table.action)
      .where(sql`state in ('pending', 'running')`),
    index("lifecycle_jobs_due_idx").on(table.state, table.availableAt),
    index("lifecycle_jobs_owner_idx").on(table.ownerSub, table.state),
  ],
);

export type LifecycleJobRow = typeof lifecycleJobs.$inferSelect;
export type NewLifecycleJobRow = typeof lifecycleJobs.$inferInsert;

/**
 * 需求主题（ADR-054）。
 *
 * 只存题目和来源说明（渠道、收集时间、可选公开地址或题目编号）。
 * 不存评论者、作者、账号、头像或原始响应。
 * 新条目一律 pending，人点通过或拒绝之后才离开队列。
 * 不关联 objects，不参与个人资产打分。
 */
export const demandTopics = sqliteTable(
  "demand_topics",
  {
    id: text("id").primaryKey(),
    topicText: text("topic_text").notNull(),
    channel: text("channel").notNull(),
    sourceUrl: text("source_url"),
    sourceTopicId: text("source_topic_id"),
    status: text("status").notNull().default("pending"),
    collectedAt: text("collected_at").notNull(),
    reviewedAt: text("reviewed_at"),
    /** 点审核的登录身份，不是评论者。 */
    reviewedBy: text("reviewed_by"),
    reviewNote: text("review_note"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "demand_topics_channel_check",
      sql`channel in ('manual', 'douyin', 'x', 'lead', 'xiaohongshu', 'wechat_mp', 'bilibili', 'wechat_channels', 'aihot')`,
    ),
    check(
      "demand_topics_status_check",
      sql`status in ('pending', 'approved', 'rejected')`,
    ),
    check(
      "demand_topics_text_check",
      sql`length(topic_text) >= 2 AND length(topic_text) <= 200`,
    ),
    check(
      "demand_topics_source_url_check",
      sql`source_url IS NULL OR (length(source_url) > 0 AND length(source_url) <= 500)`,
    ),
    check(
      "demand_topics_source_id_check",
      sql`source_topic_id IS NULL OR (length(source_topic_id) > 0 AND length(source_topic_id) <= 200)`,
    ),
    check(
      "demand_topics_note_check",
      sql`review_note IS NULL OR length(review_note) <= 200`,
    ),
    uniqueIndex("demand_topics_source_uq")
      .on(table.channel, table.sourceTopicId)
      .where(sql`source_topic_id IS NOT NULL`),
    index("demand_topics_status_idx").on(table.status, table.collectedAt),
  ],
);

export type DemandTopicRow = typeof demandTopics.$inferSelect;
export type NewDemandTopicRow = typeof demandTopics.$inferInsert;

/**
 * 生成的知识包（ADR-055）。
 *
 * 与 `objects` 完全隔离：这是模型根据已通过需求主题写出的草稿，
 * 不是使用者实践过的原始知识，不参与现有六维 / 五维打分，也不写进内库。
 * `generated` 始终为 1，作为「生成内容」标记的数据库护栏。
 *
 * 每次生成追加一行，不覆盖旧结果；`demand_topic_id` 只做来源线索，
 * 同一题目可以生成多版。
 */
export const generatedPacks = sqliteTable(
  "generated_packs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    demandTopicId: text("demand_topic_id")
      .notNull()
      .references(() => demandTopics.id),
    /** 生成时的题目快照：题目以后被改，也还能看出这一版依据什么。 */
    topicText: text("topic_text").notNull(),
    sourceUrl: text("source_url"),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    /** 已带「生成内容」标记的完整 Markdown，下载时原样返回。 */
    bodyMarkdown: text("body_markdown").notNull(),
    /** 生成时引用的内库资产，JSON 数组 [{ id, title }]。 */
    evidence: text("evidence").notNull(),
    model: text("model").notNull(),
    /** manual = 人点生成；auto-assembly = 运营循环每日装配（ADR-079）。 */
    generatedBy: text("generated_by").notNull().default("manual"),
    /** 生成后自动创建的外库作品草稿；人工「存进知识库」另见 pack_asset_links。 */
    objectId: text("object_id").references(() => objects.id),
    generated: integer("generated", { mode: "boolean" }).notNull().default(true),
    generatedAt: text("generated_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("generated_packs_generated_check", sql`generated = 1`),
    check(
      "generated_packs_generated_by_check",
      sql`generated_by in ('manual', 'auto-assembly')`,
    ),
    check(
      "generated_packs_topic_text_check",
      sql`length(topic_text) >= 2 AND length(topic_text) <= 200`,
    ),
    check("generated_packs_title_check", sql`length(title) >= 1 AND length(title) <= 60`),
    check("generated_packs_summary_check", sql`length(summary) >= 1 AND length(summary) <= 300`),
    check("generated_packs_body_check", sql`length(body_markdown) > 0`),
    check("generated_packs_model_check", sql`length(model) > 0`),
    index("generated_packs_owner_time_idx").on(table.ownerSub, table.generatedAt),
    index("generated_packs_topic_idx").on(table.demandTopicId, table.generatedAt),
  ],
);

export type GeneratedPackRow = typeof generatedPacks.$inferSelect;
export type NewGeneratedPackRow = typeof generatedPacks.$inferInsert;

/**
 * 生成知识包 → 内/外库资产的去向（ADR-067）。
 *
 * 一份生成物最多入库一次；删掉资产不回收这条记录，避免同一份包被重复入库。
 */
export const packAssetLinks = sqliteTable(
  "pack_asset_links",
  {
    packId: text("pack_id")
      .primaryKey()
      .references(() => generatedPacks.id),
    ownerSub: text("owner_sub").notNull(),
    objectId: text("object_id")
      .notNull()
      .references(() => objects.id),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("pack_asset_links_object_uq").on(table.objectId),
    index("pack_asset_links_owner_idx").on(table.ownerSub),
  ],
);

export type PackAssetLinkRow = typeof packAssetLinks.$inferSelect;
export type NewPackAssetLinkRow = typeof packAssetLinks.$inferInsert;

/**
 * 闲鱼上架记录（ADR-056）。
 *
 * 只通过闲管家开放平台（open.goofish.pro）的官方接口创建与发布商品，
 * 不抓网页、不用个人 Cookie。没有配置完整的应用密钥、闲鱼会员名、
 * 类目、图片与地区时，记录为 skipped，不发起请求，也不猜默认值。
 *
 * `delivery_token` 是公开下载链接的随机凭据；管家侧的自动发货消息
 * 可以填这个链接。token 本身不是密钥，泄露只影响这一份知识包。
 */
export const commerceListings = sqliteTable(
  "commerce_listings",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    packId: text("pack_id")
      .notNull()
      .references(() => generatedPacks.id),
    packTitle: text("pack_title").notNull(),
    priceFen: integer("price_fen").notNull(),
    provider: text("provider").notNull().default("xianyu_butler"),
    state: text("state").notNull(),
    externalProductId: text("external_product_id"),
    shopName: text("shop_name"),
    deliveryToken: text("delivery_token").notNull(),
    lastError: text("last_error"),
    listedAt: text("listed_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "commerce_listings_state_check",
      sql`state in ('skipped', 'creating', 'listed', 'failed', 'delisted')`,
    ),
    check("commerce_listings_provider_check", sql`provider in ('xianyu_butler')`),
    check("commerce_listings_price_check", sql`price_fen >= 0`),
    check("commerce_listings_title_check", sql`length(pack_title) >= 1 AND length(pack_title) <= 60`),
    check("commerce_listings_token_check", sql`length(delivery_token) >= 20`),
    uniqueIndex("commerce_listings_token_uq").on(table.deliveryToken),
    uniqueIndex("commerce_listings_active_uq")
      .on(table.packId)
      .where(sql`state in ('creating', 'listed')`),
    index("commerce_listings_owner_state_idx").on(table.ownerSub, table.state),
    index("commerce_listings_pack_idx").on(table.packId, table.createdAt),
  ],
);

export type CommerceListingRow = typeof commerceListings.$inferSelect;
export type NewCommerceListingRow = typeof commerceListings.$inferInsert;

/**
 * 闲鱼收入（ADR-057）。
 *
 * 这一期只记闲鱼收入，不记 AI 成本或其他开支。
 * 一条记录 = 一笔收入；`entry_date` 是本地日期，看板按天汇总。
 * `listing_id` 选填，填了才能把收入归因到某份知识包，用于销售反馈。
 */
export const revenueEntries = sqliteTable(
  "revenue_entries",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    source: text("source").notNull().default("xianyu"),
    entryDate: text("entry_date").notNull(),
    amountFen: integer("amount_fen").notNull(),
    listingId: text("listing_id").references(() => commerceListings.id),
    externalOrderId: text("external_order_id"),
    /** 本机工具订单里的平台商品 ID；历史同步记录没有这一列，保持 NULL。 */
    xianyuItemId: text("xianyu_item_id"),
    note: text("note"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("revenue_entries_source_check", sql`source in ('xianyu')`),
    check("revenue_entries_date_check", sql`length(entry_date) = 10`),
    check("revenue_entries_amount_check", sql`amount_fen >= 1`),
    check("revenue_entries_note_check", sql`note IS NULL OR length(note) <= 200`),
    check(
      "revenue_entries_order_check",
      sql`external_order_id IS NULL OR (length(external_order_id) > 0 AND length(external_order_id) <= 64)`,
    ),
    uniqueIndex("revenue_entries_order_uq")
      .on(table.ownerSub, table.source, table.externalOrderId)
      .where(sql`external_order_id IS NOT NULL`),
    index("revenue_entries_owner_date_idx").on(table.ownerSub, table.entryDate),
    index("revenue_entries_listing_idx").on(table.listingId, table.entryDate),
    index("revenue_entries_item_idx").on(table.xianyuItemId),
  ],
);

export type RevenueEntryRow = typeof revenueEntries.$inferSelect;
export type NewRevenueEntryRow = typeof revenueEntries.$inferInsert;

/**
 * 闲鱼商品 ↔ 资产关联（ADR-097）。
 *
 * 商品不是独立主数据：这张表只记录「这个闲鱼 item_id 对应哪个资产」。
 * 订单同步先把出现过的商品写成 `asset_object_id` 为空的记录，
 * 页面再把它关联到资产；解除关联只清空资产列，不删除商品记录。
 * 一个商品最多关联一个资产（v1），主键就是闲鱼 item_id。
 */
export const listingAssetLinks = sqliteTable(
  "listing_asset_links",
  {
    xianyuItemId: text("xianyu_item_id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    /** 冗余标题，便于列表展示；同步 / 在售列表可刷新它。 */
    xianyuItemTitle: text("xianyu_item_title").notNull(),
    /** 关联的资产；NULL 表示只在订单里见过、还没关联。 */
    assetObjectId: text("asset_object_id").references(() => objects.id),
    note: text("note"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "listing_asset_links_item_check",
      sql`length(xianyu_item_id) >= 1 AND length(xianyu_item_id) <= 80`,
    ),
    check(
      "listing_asset_links_title_check",
      sql`length(xianyu_item_title) >= 1 AND length(xianyu_item_title) <= 200`,
    ),
    check("listing_asset_links_note_check", sql`note IS NULL OR length(note) <= 200`),
    index("listing_asset_links_owner_asset_idx").on(table.ownerSub, table.assetObjectId),
    index("listing_asset_links_asset_idx").on(table.assetObjectId),
  ],
);

export type ListingAssetLinkRow = typeof listingAssetLinks.$inferSelect;
export type NewListingAssetLinkRow = typeof listingAssetLinks.$inferInsert;

/**
 * 经营开支（ADR-066）。
 *
 * 只记「这一期为了把东西卖出去，实际花出去的钱」：模型调用、网盘、工具订阅。
 * 收入仍只写 revenue_entries，两块数据各记各的，收入看板口径不变。
 */
export const operatingCosts = sqliteTable(
  "operating_costs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    /** 本地日期 YYYY-MM-DD。 */
    spentAt: text("spent_at").notNull(),
    category: text("category").notNull(),
    label: text("label").notNull(),
    amountFen: integer("amount_fen").notNull(),
    note: text("note"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("operating_costs_date_check", sql`length(spent_at) = 10`),
    check("operating_costs_amount_check", sql`amount_fen >= 1`),
    check(
      "operating_costs_category_check",
      sql`category in ('ai', 'storage', 'tool', 'other')`,
    ),
    check(
      "operating_costs_label_check",
      sql`length(label) >= 1 AND length(label) <= 40`,
    ),
    check("operating_costs_note_check", sql`note IS NULL OR length(note) <= 200`),
    index("operating_costs_owner_date_idx").on(table.ownerSub, table.spentAt),
  ],
);

export type OperatingCostRow = typeof operatingCosts.$inferSelect;
export type NewOperatingCostRow = typeof operatingCosts.$inferInsert;

/**
 * 模型费用快照（ADR-093）。
 *
 * 每个本地日期一行：余额来自 DeepSeek 官方余额接口，逐日费用与 token 来自
 * 用量页只读采集。同一天重复采集 upsert，不产生重复行。
 *
 * 边界：金额存「分」整数；不存 API Key / Authorization；不写收入表，也
 * 不自动写 `operating_costs`——模型成本单独展示，收入口径不变。
 */
export const modelCostSnapshots = sqliteTable(
  "model_cost_snapshots",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    provider: text("provider").notNull().default("deepseek"),
    /** 本地日期 YYYY-MM-DD。 */
    snapshotDate: text("snapshot_date").notNull(),
    currency: text("currency").notNull().default("CNY"),
    /** 当前总余额；只有余额接口成功时才有值。 */
    balanceFen: integer("balance_fen"),
    dailyCostFen: integer("daily_cost_fen"),
    dailyInputTokens: integer("daily_input_tokens"),
    dailyOutputTokens: integer("daily_output_tokens"),
    dailyTotalTokens: integer("daily_total_tokens"),
    /** 这一行数据来自哪里：余额 api / 用量 page / 两者合并 api+page。 */
    source: text("source").notNull().default("page"),
    status: text("status").notNull().default("ok"),
    /** 脱敏后的接口字段摘要，不含密钥与完整响应。 */
    rawSummary: text("raw_summary"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("model_cost_snapshots_provider_check", sql`provider in ('deepseek')`),
    check("model_cost_snapshots_date_check", sql`length(snapshot_date) = 10`),
    check(
      "model_cost_snapshots_currency_check",
      sql`length(currency) >= 3 AND length(currency) <= 8`,
    ),
    check("model_cost_snapshots_balance_check", sql`balance_fen IS NULL OR balance_fen >= 0`),
    check("model_cost_snapshots_cost_check", sql`daily_cost_fen IS NULL OR daily_cost_fen >= 0`),
    check(
      "model_cost_snapshots_input_tokens_check",
      sql`daily_input_tokens IS NULL OR daily_input_tokens >= 0`,
    ),
    check(
      "model_cost_snapshots_output_tokens_check",
      sql`daily_output_tokens IS NULL OR daily_output_tokens >= 0`,
    ),
    check(
      "model_cost_snapshots_total_tokens_check",
      sql`daily_total_tokens IS NULL OR daily_total_tokens >= 0`,
    ),
    check("model_cost_snapshots_source_check", sql`source in ('api', 'page', 'api+page')`),
    check(
      "model_cost_snapshots_status_check",
      sql`status in ('ok', 'partial', 'skipped', 'failed')`,
    ),
    check(
      "model_cost_snapshots_raw_check",
      sql`raw_summary IS NULL OR length(raw_summary) <= 2000`,
    ),
    uniqueIndex("model_cost_snapshots_day_uq").on(
      table.ownerSub,
      table.provider,
      table.snapshotDate,
    ),
    index("model_cost_snapshots_owner_date_idx").on(table.ownerSub, table.snapshotDate),
  ],
);

export type ModelCostSnapshotRow = typeof modelCostSnapshots.$inferSelect;
export type NewModelCostSnapshotRow = typeof modelCostSnapshots.$inferInsert;

/**
 * 模型费用采集运行记录（ADR-093）。
 *
 * 每次尝试写一条；失败 / 跳过也留 `balance_status`、`usage_status` 与原因，
 * 页面上能看出「是没配密钥、桥接没起、需要登录，还是页面改版」，不写假数。
 */
export const modelCostSyncRuns = sqliteTable(
  "model_cost_sync_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    provider: text("provider").notNull().default("deepseek"),
    snapshotDate: text("snapshot_date").notNull(),
    status: text("status").notNull(),
    balanceStatus: text("balance_status").notNull(),
    usageStatus: text("usage_status").notNull(),
    reason: text("reason"),
    balanceFen: integer("balance_fen"),
    dailyCostFen: integer("daily_cost_fen"),
    dailyTotalTokens: integer("daily_total_tokens"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check("model_cost_sync_runs_provider_check", sql`provider in ('deepseek')`),
    check(
      "model_cost_sync_runs_status_check",
      sql`status in ('ok', 'partial', 'skipped', 'failed')`,
    ),
    check(
      "model_cost_sync_runs_balance_status_check",
      sql`balance_status in ('ok', 'skipped', 'failed', 'unavailable')`,
    ),
    check(
      "model_cost_sync_runs_usage_status_check",
      sql`usage_status in ('ok', 'skipped', 'failed', 'unavailable')`,
    ),
    check("model_cost_sync_runs_reason_check", sql`reason IS NULL OR length(reason) <= 300`),
    check("model_cost_sync_runs_balance_check", sql`balance_fen IS NULL OR balance_fen >= 0`),
    check("model_cost_sync_runs_cost_check", sql`daily_cost_fen IS NULL OR daily_cost_fen >= 0`),
    check(
      "model_cost_sync_runs_tokens_check",
      sql`daily_total_tokens IS NULL OR daily_total_tokens >= 0`,
    ),
    index("model_cost_sync_runs_owner_started_idx").on(table.ownerSub, table.startedAt),
  ],
);

export type ModelCostSyncRunRow = typeof modelCostSyncRuns.$inferSelect;
export type NewModelCostSyncRunRow = typeof modelCostSyncRuns.$inferInsert;

/** 模型费用采集设置（ADR-093）：默认开启，每日 06:00 之后跑一轮。 */
export const modelCostSettings = sqliteTable(
  "model_cost_settings",
  {
    ownerSub: text("owner_sub").primaryKey(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    /** 本地小时 0–23；默认 06:00。 */
    syncHour: integer("sync_hour").notNull().default(6),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("model_cost_settings_enabled_check", sql`enabled in (0, 1)`),
    check("model_cost_settings_hour_check", sql`sync_hour between 0 and 23`),
  ],
);

export type ModelCostSettingsRow = typeof modelCostSettings.$inferSelect;
export type NewModelCostSettingsRow = typeof modelCostSettings.$inferInsert;

/**
 * 需求自动审核规则（ADR-069）。
 *
 * 让「需求 → 内容」这一段不再卡在人工点通过上：
 * 来源白名单、关键词、每日上限命中即自动通过，并写审计留痕。
 * 生成内容仍然带「生成内容」标记，不自动打分、不进内库。
 */
export const demandAutoReviewSettings = sqliteTable(
  "demand_auto_review_settings",
  {
    ownerSub: text("owner_sub").primaryKey(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    /** JSON 数组：允许自动通过的需求渠道。 */
    channels: text("channels").notNull().default('["manual","douyin","x"]'),
    /** JSON 数组：题目命中任一关键词才自动通过；空数组表示不限制关键词。 */
    keywords: text("keywords").notNull().default("[]"),
    dailyLimit: integer("daily_limit").notNull().default(10),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("demand_auto_review_limit_check", sql`daily_limit between 1 and 50`),
  ],
);

export type DemandAutoReviewSettingsRow = typeof demandAutoReviewSettings.$inferSelect;
export type NewDemandAutoReviewSettingsRow = typeof demandAutoReviewSettings.$inferInsert;

/**
 * 已通过需求 → 知识包 → 一期的每日自动装配记录（ADR-079）。
 *
 * 默认关闭；打开后每天最多尝试一次。成功的记录用来做 7 天内同主题去重，
 * 失败的记录写清原因，并让当天不再重试。只写这一张表与 generated_packs /
 * media_*，不写 objects、不排评分任务。
 */
export const demandAssemblyRuns = sqliteTable(
  "demand_assembly_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    demandTopicId: text("demand_topic_id")
      .notNull()
      .references(() => demandTopics.id),
    /** 题目规范化后的指纹：NFKC、小写、去空白与标点。 */
    topicFingerprint: text("topic_fingerprint").notNull(),
    packId: text("pack_id"),
    episodeId: text("episode_id"),
    status: text("status").notNull(),
    reason: text("reason"),
    runAt: text("run_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("demand_assembly_runs_status_check", sql`status in ('done', 'failed')`),
    check(
      "demand_assembly_runs_fingerprint_check",
      sql`length(topic_fingerprint) >= 1 AND length(topic_fingerprint) <= 200`,
    ),
    check(
      "demand_assembly_runs_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    index("demand_assembly_runs_owner_run_idx").on(table.ownerSub, table.runAt),
    index("demand_assembly_runs_owner_fingerprint_idx").on(
      table.ownerSub,
      table.topicFingerprint,
      table.runAt,
    ),
  ],
);

export type DemandAssemblyRunRow = typeof demandAssemblyRuns.$inferSelect;
export type NewDemandAssemblyRunRow = typeof demandAssemblyRuns.$inferInsert;

/**
 * 自媒体运营设置（ADR-068）。
 *
 * publish_mode = manual：平台只准备文案，发布由人完成；
 * publish_mode = auto：到点后交给本机桥接自动发布（仍受每日上限约束）。
 */
export const mediaSettings = sqliteTable(
  "media_settings",
  {
    ownerSub: text("owner_sub").primaryKey(),
    publishMode: text("publish_mode").notNull().default("manual"),
    dailyLimit: integer("daily_limit").notNull().default(3),
    /** 1 = 允许运营循环只读读取自己作品下的评论；默认关闭（ADR-074）。 */
    commentsEnabled: integer("comments_enabled").notNull().default(0),
    /** 1 = 允许运营循环把已通过需求自动装配成知识包与一期；默认关闭（ADR-079）。 */
    demandDailyAssembly: integer("demand_daily_assembly").notNull().default(0),
    /** 1 = 新线索按规则自动转成待审核需求；默认关闭（ADR-080）。 */
    leadAutoDemand: integer("lead_auto_demand").notNull().default(0),
    /** 1 = 把没有 publishAt 的待发布期自动排到下一个可用发布日；默认开启（ADR-081）。 */
    autoScheduleEnabled: integer("auto_schedule_enabled").notNull().default(1),
    /** 每天自动排期的本地时间，`HH:mm`；默认 20:00（ADR-081）。 */
    autoScheduleTime: text("auto_schedule_time").notNull().default("20:00"),
    /** 1 = 运营循环每天只读采集自己已发布作品的公开数据；默认开启（ADR-084）。 */
    metricsAutoEnabled: integer("metrics_auto_enabled").notNull().default(1),
    /** 1 = 运营循环每周固定窗口跑一次数据反馈分析；默认开启（ADR-096）。 */
    feedbackAutoEnabled: integer("feedback_auto_enabled").notNull().default(1),
    /** 每周自动分析的本地星期：1=周一 … 7=周日；默认周一。 */
    feedbackWeekday: integer("feedback_weekday").notNull().default(1),
    /** 每周自动分析的本地时间，`HH:mm`；默认 06:30。 */
    feedbackTime: text("feedback_time").notNull().default("06:30"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("media_settings_mode_check", sql`publish_mode in ('manual', 'auto')`),
    check("media_settings_limit_check", sql`daily_limit between 1 and 20`),
    check("media_settings_comments_check", sql`comments_enabled in (0, 1)`),
    check(
      "media_settings_demand_assembly_check",
      sql`demand_daily_assembly in (0, 1)`,
    ),
    check("media_settings_lead_auto_demand_check", sql`lead_auto_demand in (0, 1)`),
    check(
      "media_settings_auto_schedule_enabled_check",
      sql`auto_schedule_enabled in (0, 1)`,
    ),
    check(
      "media_settings_auto_schedule_time_check",
      sql`length(auto_schedule_time) = 5
        and substr(auto_schedule_time, 3, 1) = ':'
        and cast(substr(auto_schedule_time, 1, 2) as integer) between 0 and 23
        and cast(substr(auto_schedule_time, 4, 2) as integer) between 0 and 59`,
    ),
    check(
      "media_settings_metrics_auto_enabled_check",
      sql`metrics_auto_enabled in (0, 1)`,
    ),
  ],
);

export type MediaSettingsRow = typeof mediaSettings.$inferSelect;
export type NewMediaSettingsRow = typeof mediaSettings.$inferInsert;

/**
 * 自媒体运营的一期内容（ADR-068）。
 *
 * 一期只记录来源、标题、正文和计划时间；各平台文案另存 media_copies。
 * 来源可以是生成知识包、平台资产，或手写一条；来源只做引用，不复制评分。
 */
export const mediaEpisodes = sqliteTable(
  "media_episodes",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    sourceKind: text("source_kind").notNull(),
    sourceId: text("source_id"),
    title: text("title").notNull(),
    topicText: text("topic_text").notNull(),
    bodyMarkdown: text("body_markdown").notNull(),
    status: text("status").notNull().default("draft"),
    publishAt: text("publish_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("media_episodes_source_kind_check", sql`source_kind in ('asset', 'pack', 'free')`),
    check(
      "media_episodes_source_id_check",
      sql`(source_kind = 'free' AND source_id IS NULL) OR (source_kind IN ('asset', 'pack') AND source_id IS NOT NULL)`,
    ),
    check(
      "media_episodes_status_check",
      sql`status in ('draft', 'ready', 'scheduled', 'publishing', 'published', 'partial', 'failed', 'paused')`,
    ),
    check("media_episodes_title_check", sql`length(title) >= 1 AND length(title) <= 120`),
    check(
      "media_episodes_topic_check",
      sql`length(topic_text) >= 2 AND length(topic_text) <= 200`,
    ),
    check("media_episodes_body_check", sql`length(body_markdown) > 0`),
    index("media_episodes_owner_status_idx").on(table.ownerSub, table.status, table.createdAt),
  ],
);

export type MediaEpisodeRow = typeof mediaEpisodes.$inferSelect;
export type NewMediaEpisodeRow = typeof mediaEpisodes.$inferInsert;

/**
 * 一期内容在单个平台上的文案与发布状态（ADR-068）。
 * 平台取值与 `src/lib/media.ts` 保持一致；每期每平台最多一条。
 */
export const mediaCopies = sqliteTable(
  "media_copies",
  {
    id: text("id").primaryKey(),
    episodeId: text("episode_id")
      .notNull()
      .references(() => mediaEpisodes.id),
    platform: text("platform").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** JSON 字符串数组，最多 10 个。 */
    tags: text("tags").notNull().default("[]"),
    /** JSON 字符串数组，按发布顺序排列的本地图片路径；空数组时退回 cover_path。 */
    images: text("images").notNull().default("[]"),
    /** 生成这份文案时实际注入的结构模板 id，JSON 字符串数组；未注入时为空数组（ADR-096）。 */
    structureTemplateIds: text("structure_template_ids").notNull().default("[]"),
    /**
     * 内容发散度（ADR-119）：faithful / polish / creative。
     * 旧记录或非资产发布路径没有显式选择时为 NULL，不猜。
     */
    divergence: text("divergence"),
    collectionId: text("collection_id"),
    /** 发布前内容管理结果（ADR-135）：合集、补齐字段与留空项的 JSON。 */
    contentManagement: text("content_management"),
    coverPath: text("cover_path"),
    mediaPath: text("media_path"),
    status: text("status").notNull().default("draft"),
    externalUrl: text("external_url"),
    error: text("error"),
    publishedAt: text("published_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "media_copies_platform_check",
      sql`platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels')`,
    ),
    check(
      "media_copies_status_check",
      sql`status in ('draft', 'queued', 'publishing', 'published', 'manual', 'failed', 'paused')`,
    ),
    check(
      "media_copies_divergence_check",
      sql`divergence IS NULL OR divergence in ('faithful', 'polish', 'creative')`,
    ),
    check("media_copies_title_check", sql`length(title) >= 1 AND length(title) <= 120`),
    check("media_copies_body_check", sql`length(body) > 0`),
    check(
      "media_copies_url_check",
      sql`external_url IS NULL OR (length(external_url) > 0 AND length(external_url) <= 800)`,
    ),
    check("media_copies_error_check", sql`error IS NULL OR length(error) <= 300`),
    uniqueIndex("media_copies_episode_platform_uq").on(table.episodeId, table.platform),
  ],
);

export type MediaCopyRow = typeof mediaCopies.$inferSelect;
export type NewMediaCopyRow = typeof mediaCopies.$inferInsert;

/**
 * 平台合集 / 系列（ADR-068）。
 * 小红书叫「合集」，公众号叫「合集 / 话题」；这里只存映射，不代替平台创建。
 */
export const mediaCollections = sqliteTable(
  "media_collections",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    platformCollectionId: text("platform_collection_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "media_collections_platform_check",
      sql`platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels')`,
    ),
    check(
      "media_collections_name_check",
      sql`length(name) >= 1 AND length(name) <= 20`,
    ),
    uniqueIndex("media_collections_owner_platform_name_idx").on(
      table.ownerSub,
      table.platform,
      table.name,
    ),
  ],
);

export type MediaCollectionRow = typeof mediaCollections.$inferSelect;
export type NewMediaCollectionRow = typeof mediaCollections.$inferInsert;

/**
 * 每期每平台每天一条数据快照（ADR-068 / ADR-084）。
 * 平台数据来自本机桥接只读采集自己作品的公开页（ADR-084）或人工登记。
 * 平台本身不抓页面，也不采集他人作品。
 */
export const mediaMetrics = sqliteTable(
  "media_metrics",
  {
    id: text("id").primaryKey(),
    copyId: text("copy_id")
      .notNull()
      .references(() => mediaCopies.id),
    collectedAt: text("collected_at").notNull(),
    views: integer("views").notNull().default(0),
    likes: integer("likes").notNull().default(0),
    comments: integer("comments").notNull().default(0),
    /** 小红书「收藏」数；其他平台或人工没填时为 0。 */
    collects: integer("collects").notNull().default(0),
    shares: integer("shares").notNull().default(0),
    followersDelta: integer("followers_delta").notNull().default(0),
    note: text("note"),
    /** manual = 人工登记；auto = 本机桥接只读采集（ADR-084）。 */
    source: text("source").notNull().default("manual"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("media_metrics_date_check", sql`length(collected_at) = 10`),
    check(
      "media_metrics_values_check",
      sql`views >= 0 AND likes >= 0 AND comments >= 0 AND collects >= 0 AND shares >= 0`,
    ),
    check("media_metrics_note_check", sql`note IS NULL OR length(note) <= 200`),
    check("media_metrics_source_check", sql`source in ('manual', 'auto')`),
    uniqueIndex("media_metrics_copy_date_uq").on(table.copyId, table.collectedAt),
  ],
);

export type MediaMetricRow = typeof mediaMetrics.$inferSelect;
export type NewMediaMetricRow = typeof mediaMetrics.$inferInsert;

/**
 * 作品数据自动采集的尝试记录（ADR-084）。
 *
 * 每条记录对应「今天已经试过一次某个作品」，成功 / 跳过 / 失败都写，
 * 用来保证每个作品每天最多读一次；只存计数与原因，不存 Cookie、页面内容
 * 或他人公开信息。采集失败不写 media_metrics，不伪造数字。
 */
export const mediaMetricCollectRuns = sqliteTable(
  "media_metric_collect_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    copyId: text("copy_id")
      .notNull()
      .references(() => mediaCopies.id),
    platform: text("platform").notNull(),
    status: text("status").notNull(),
    views: integer("views"),
    likes: integer("likes"),
    comments: integer("comments"),
    collects: integer("collects"),
    shares: integer("shares"),
    reason: text("reason"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check(
      "media_metric_collect_runs_platform_check",
      sql`platform in ('xiaohongshu', 'douyin')`,
    ),
    check(
      "media_metric_collect_runs_status_check",
      sql`status in ('ok', 'skipped', 'failed')`,
    ),
    check(
      "media_metric_collect_runs_values_check",
      sql`(views IS NULL OR views >= 0)
        AND (likes IS NULL OR likes >= 0)
        AND (comments IS NULL OR comments >= 0)
        AND (collects IS NULL OR collects >= 0)
        AND (shares IS NULL OR shares >= 0)`,
    ),
    check(
      "media_metric_collect_runs_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    index("media_metric_collect_runs_owner_started_idx").on(
      table.ownerSub,
      table.startedAt,
    ),
    index("media_metric_collect_runs_owner_copy_idx").on(
      table.ownerSub,
      table.copyId,
      table.startedAt,
    ),
  ],
);

export type MediaMetricCollectRunRow = typeof mediaMetricCollectRuns.$inferSelect;
export type NewMediaMetricCollectRunRow = typeof mediaMetricCollectRuns.$inferInsert;

/**
 * 匿名线索（ADR-068）：自媒体评论/私信里出现的问题。
 *
 * 只存题目文字、渠道、时间和可选公开链接；不存评论者名字、账号、头像。
 * 转成需求主题后回填 demand_topic_id；原始渠道保留在这张表里。
 */
export const mediaLeads = sqliteTable(
  "media_leads",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    channel: text("channel").notNull(),
    questionText: text("question_text").notNull(),
    /** 题目文字的归一化哈希，用来阻止同一句话反复进队列。 */
    fingerprint: text("fingerprint").notNull(),
    sourceUrl: text("source_url"),
    collectedAt: text("collected_at").notNull(),
    status: text("status").notNull().default("pending"),
    demandTopicId: text("demand_topic_id").references(() => demandTopics.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "media_leads_channel_check",
      sql`channel in ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels', 'other')`,
    ),
    check("media_leads_status_check", sql`status in ('pending', 'converted', 'ignored')`),
    check(
      "media_leads_question_check",
      sql`length(question_text) >= 2 AND length(question_text) <= 200`,
    ),
    check(
      "media_leads_url_check",
      sql`source_url IS NULL OR (length(source_url) > 0 AND length(source_url) <= 500)`,
    ),
    uniqueIndex("media_leads_owner_fingerprint_uq").on(table.ownerSub, table.fingerprint),
    index("media_leads_owner_status_idx").on(table.ownerSub, table.status, table.collectedAt),
  ],
);

export type MediaLeadRow = typeof mediaLeads.$inferSelect;
export type NewMediaLeadRow = typeof mediaLeads.$inferInsert;

/**
 * 线索自动转需求的运行记录（ADR-080）。
 *
 * 只记「这条线索有没有生成需求、为什么跳过」，不存评论原文或评论者身份。
 * 同一线索只会有一条 created；skipped 用于重复、每日上限等可回溯原因。
 */
export const mediaLeadDemandRuns = sqliteTable(
  "media_lead_demand_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    leadId: text("lead_id")
      .notNull()
      .references(() => mediaLeads.id),
    demandTopicId: text("demand_topic_id").references(() => demandTopics.id),
    fingerprint: text("fingerprint").notNull(),
    status: text("status").notNull(),
    reason: text("reason"),
    runAt: text("run_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check(
      "media_lead_demand_runs_status_check",
      sql`status in ('created', 'skipped')`,
    ),
    check(
      "media_lead_demand_runs_fingerprint_check",
      sql`length(fingerprint) >= 1 AND length(fingerprint) <= 200`,
    ),
    check(
      "media_lead_demand_runs_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    index("media_lead_demand_runs_owner_run_idx").on(table.ownerSub, table.runAt),
    index("media_lead_demand_runs_owner_fingerprint_idx").on(
      table.ownerSub,
      table.fingerprint,
      table.runAt,
    ),
  ],
);

export type MediaLeadDemandRunRow = typeof mediaLeadDemandRuns.$inferSelect;
export type NewMediaLeadDemandRunRow = typeof mediaLeadDemandRuns.$inferInsert;

/**
 * 数据反馈与内容迭代的一次分析（ADR-096）。
 *
 * 只读汇总近 N 天的已发布作品与作品数据，按平台分别分桶；统计表与
 * 「样本是否足够」写进 summary。一天最多一行，手动与每周任务共用，
 * 同日重复触发直接返回已有结果。不改评分、收入口径与发布流程。
 */
export const feedbackAnalysisRuns = sqliteTable(
  "feedback_analysis_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    /** 本地日期 `YYYY-MM-DD`，用于同日幂等。 */
    runDate: text("run_date").notNull(),
    trigger: text("trigger").notNull(),
    status: text("status").notNull(),
    llmStatus: text("llm_status").notNull(),
    windowDays: integer("window_days").notNull().default(90),
    sampleCount: integer("sample_count").notNull().default(0),
    sufficientPlatforms: integer("sufficient_platforms").notNull().default(0),
    /** 视频样本数与达标视频平台数；与图文的两个列分开，不混算（ADR-101）。 */
    videoSampleCount: integer("video_sample_count").notNull().default(0),
    videoSufficientPlatforms: integer("video_sufficient_platforms").notNull().default(0),
    /** JSON：各平台分桶统计与门槛结论。 */
    summary: text("summary").notNull().default("{}"),
    reason: text("reason"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("feedback_analysis_runs_date_check", sql`length(run_date) = 10`),
    check(
      "feedback_analysis_runs_trigger_check",
      sql`trigger in ('manual', 'weekly')`,
    ),
    check(
      "feedback_analysis_runs_status_check",
      sql`status in ('ok', 'partial', 'insufficient', 'failed')`,
    ),
    check(
      "feedback_analysis_runs_llm_status_check",
      sql`llm_status in ('ok', 'skipped', 'failed')`,
    ),
    check(
      "feedback_analysis_runs_window_check",
      sql`window_days between 1 and 365`,
    ),
    check("feedback_analysis_runs_reason_check", sql`reason IS NULL OR length(reason) <= 300`),
    uniqueIndex("feedback_analysis_runs_owner_date_uq").on(table.ownerSub, table.runDate),
    index("feedback_analysis_runs_owner_finished_idx").on(
      table.ownerSub,
      table.finishedAt,
    ),
  ],
);

export type FeedbackAnalysisRunRow = typeof feedbackAnalysisRuns.$inferSelect;
export type NewFeedbackAnalysisRunRow = typeof feedbackAnalysisRuns.$inferInsert;

/**
 * 数据反馈的 AI 建议（ADR-096）。
 *
 * 每条建议带平台、置信度与依据样本数；只供人看，不自动修改模板、
 * 不自动调整评分或发布设置。模型不可用时没有建议行，统计表照常保留。
 */
export const feedbackInsights = sqliteTable(
  "feedback_insights",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => feedbackAnalysisRuns.id),
    ownerSub: text("owner_sub").notNull(),
    /** article = 图文；video = 视频。两套口径并列，不混算（ADR-101）。 */
    kind: text("kind").notNull().default("article"),
    platform: text("platform").notNull(),
    rank: integer("rank").notNull(),
    text: text("text").notNull(),
    confidence: text("confidence").notNull(),
    sampleCount: integer("sample_count").notNull(),
    /** JSON 字符串数组：建议引用的分桶键，用于人回查。 */
    basis: text("basis").notNull().default("[]"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check(
      "feedback_insights_kind_check",
      sql`kind in ('article', 'video')`,
    ),
    check(
      "feedback_insights_platform_check",
      sql`platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'wechat_channels', 'bilibili')`,
    ),
    check("feedback_insights_rank_check", sql`rank between 1 and 5`),
    check(
      "feedback_insights_text_check",
      sql`length(text) >= 4 AND length(text) <= 300`,
    ),
    check(
      "feedback_insights_confidence_check",
      sql`confidence in ('low', 'medium', 'high')`,
    ),
    check("feedback_insights_sample_check", sql`sample_count >= 0`),
    index("feedback_insights_run_idx").on(table.runId, table.rank),
    index("feedback_insights_owner_platform_idx").on(
      table.ownerSub,
      table.platform,
      table.createdAt,
    ),
  ],
);

export type FeedbackInsightRow = typeof feedbackInsights.$inferSelect;
export type NewFeedbackInsightRow = typeof feedbackInsights.$inferInsert;

/**
 * 只读评论采集的一轮记录（ADR-074）。
 *
 * 平台只记「这一轮读了几条作品、拿到几条评论、进了几条线索、为什么跳过」，
 * 不存评论原文、评论者身份、Cookie 或桥接返回的原始响应。
 * 桥接 / 登录不可用时状态写 skipped，失败写 failed，都不抛 500。
 */
export const mediaCommentSyncs = sqliteTable(
  "media_comment_syncs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    status: text("status").notNull(),
    worksScanned: integer("works_scanned").notNull().default(0),
    commentsFound: integer("comments_found").notNull().default(0),
    leadsCreated: integer("leads_created").notNull().default(0),
    duplicates: integer("duplicates").notNull().default(0),
    message: text("message"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check(
      "media_comment_syncs_platform_check",
      sql`platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels')`,
    ),
    check(
      "media_comment_syncs_status_check",
      sql`status in ('ok', 'skipped', 'failed')`,
    ),
    check(
      "media_comment_syncs_counts_check",
      sql`works_scanned >= 0 AND comments_found >= 0 AND leads_created >= 0 AND duplicates >= 0`,
    ),
    check(
      "media_comment_syncs_message_check",
      sql`message IS NULL OR length(message) <= 300`,
    ),
    index("media_comment_syncs_owner_started_idx").on(table.ownerSub, table.startedAt),
  ],
);

export type MediaCommentSyncRow = typeof mediaCommentSyncs.$inferSelect;
export type NewMediaCommentSyncRow = typeof mediaCommentSyncs.$inferInsert;

/**
 * 选题雷达设置（ADR-083）。
 *
 * 总开关默认开启（主人已批）；每个来源再单独开关。关闭后运营循环不抓，
 * 页面上的「立即采集」也只返回 skipped，不悄悄读公开页面。
 */
export const radarSettings = sqliteTable(
  "radar_settings",
  {
    ownerSub: text("owner_sub").primaryKey(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    /** 领域搜索关键词 JSON 数组；空数组表示退回公开首页 feed（ADR-086）。 */
    keywords: text("keywords")
      .notNull()
      .default('["简历","求职","转行","面试","应届"]'),
    xiaohongshuEnabled: integer("xiaohongshu_enabled", { mode: "boolean" })
      .notNull()
      .default(true),
    wechatMpEnabled: integer("wechat_mp_enabled", { mode: "boolean" }).notNull().default(true),
    douyinEnabled: integer("douyin_enabled", { mode: "boolean" }).notNull().default(true),
    bilibiliEnabled: integer("bilibili_enabled", { mode: "boolean" }).notNull().default(true),
    wechatChannelsEnabled: integer("wechat_channels_enabled", { mode: "boolean" })
      .notNull()
      .default(true),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("radar_settings_enabled_check", sql`enabled in (0, 1)`),
    check("radar_settings_xhs_check", sql`xiaohongshu_enabled in (0, 1)`),
    check("radar_settings_wechat_mp_check", sql`wechat_mp_enabled in (0, 1)`),
    check("radar_settings_douyin_check", sql`douyin_enabled in (0, 1)`),
    check("radar_settings_bilibili_check", sql`bilibili_enabled in (0, 1)`),
    check(
      "radar_settings_wechat_channels_check",
      sql`wechat_channels_enabled in (0, 1)`,
    ),
  ],
);

export type RadarSettingsRow = typeof radarSettings.$inferSelect;
export type NewRadarSettingsRow = typeof radarSettings.$inferInsert;

/**
 * 选题雷达候选（ADR-083）。
 *
 * 只存公开列表页能看到的信号：标题、公开链接、列表里的热度 / 点赞 / 排名
 * 等 JSON、≤120 字摘要与指纹。不存正文全文、不下载图片、不存作者或账号。
 * 新候选一律 pending；通过后生成一条 pending 需求主题并把候选标成 promoted。
 */
export const radarCandidates = sqliteTable(
  "radar_candidates",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    title: text("title").notNull(),
    url: text("url").notNull(),
    /** 列表页能拿到的信号 JSON：点赞 / 阅读 / 评论 / 热度 / 排名等。 */
    signals: text("signals").notNull().default("{}"),
    /** 列表页标题或摘要，最多 120 字；不是正文。 */
    summary: text("summary").notNull().default(""),
    /** NFKC + 小写 + 去空白与标点的标题指纹，用于去重。 */
    fingerprint: text("fingerprint").notNull(),
    firstSeenAt: text("first_seen_at").notNull(),
    status: text("status").notNull().default("pending"),
    /** 通过后生成的需求主题；忽略时为空。 */
    promotedTopicId: text("promoted_topic_id").references(() => demandTopics.id),
    batchId: text("batch_id").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "radar_candidates_platform_check",
      sql`platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'bilibili', 'wechat_channels')`,
    ),
    check(
      "radar_candidates_status_check",
      sql`status in ('pending', 'approved', 'dismissed', 'promoted')`,
    ),
    check(
      "radar_candidates_title_check",
      sql`length(title) >= 2 AND length(title) <= 200`,
    ),
    check(
      "radar_candidates_url_check",
      sql`length(url) > 0 AND length(url) <= 500`,
    ),
    check(
      "radar_candidates_summary_check",
      sql`length(summary) <= 120`,
    ),
    check(
      "radar_candidates_fingerprint_check",
      sql`length(fingerprint) >= 1 AND length(fingerprint) <= 200`,
    ),
    uniqueIndex("radar_candidates_fingerprint_uq").on(table.ownerSub, table.fingerprint),
    index("radar_candidates_status_idx").on(table.ownerSub, table.status, table.firstSeenAt),
  ],
);

export type RadarCandidateRow = typeof radarCandidates.$inferSelect;
export type NewRadarCandidateRow = typeof radarCandidates.$inferInsert;

/**
 * 选题雷达每轮采集记录（ADR-083）。
 *
 * 只记「这一轮每个来源看了几次、拿到几条、为什么跳过」，不存页面原文或
 * 原始响应。页面异常、登录缺失、限速命中一律 skipped，不抛 500。
 */
export const radarCollectRuns = sqliteTable(
  "radar_collect_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    batchId: text("batch_id").notNull(),
    status: text("status").notNull(),
    candidatesFound: integer("candidates_found").notNull().default(0),
    filtered: integer("filtered").notNull().default(0),
    inserted: integer("inserted").notNull().default(0),
    duplicates: integer("duplicates").notNull().default(0),
    reason: text("reason"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check(
      "radar_collect_runs_platform_check",
      sql`platform in ('xiaohongshu', 'wechat_mp', 'douyin', 'bilibili', 'wechat_channels')`,
    ),
    check("radar_collect_runs_status_check", sql`status in ('ok', 'skipped', 'failed')`),
    check(
      "radar_collect_runs_counts_check",
      sql`candidates_found >= 0 AND filtered >= 0 AND inserted >= 0 AND duplicates >= 0`,
    ),
    check(
      "radar_collect_runs_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    index("radar_collect_runs_owner_started_idx").on(table.ownerSub, table.startedAt),
    index("radar_collect_runs_owner_platform_idx").on(
      table.ownerSub,
      table.platform,
      table.startedAt,
    ),
  ],
);

export type RadarCollectRunRow = typeof radarCollectRuns.$inferSelect;
export type NewRadarCollectRunRow = typeof radarCollectRuns.$inferInsert;

/**
 * 需求主题页的领域关键词词云快照（ADR-106）。
 *
 * 每天一份，一个词一行；同一天重算时只覆盖这份 owner 当天的行，旧日期
 * 的历史保留。只存词、归一化键、分类、权重、来源条数与最近出现时间，
 * 不存标题正文。数据来自 AIHOT、选题雷达、需求主题与手动关键词。
 */
export const keywordCloudSnapshots = sqliteTable(
  "keyword_cloud_snapshots",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    /** 本机日期键 YYYY-MM-DD。 */
    localDate: text("local_date").notNull(),
    generatedAt: text("generated_at").notNull(),
    trigger: text("trigger").notNull().default("schedule"),
    word: text("word").notNull(),
    /** NFKC + 小写后的键，用于同日覆盖与去重。 */
    normalized: text("normalized").notNull(),
    category: text("category").notNull(),
    /** 0–1 的归一化权重。 */
    weight: real("weight").notNull(),
    rank: integer("rank").notNull(),
    sourceCount: integer("source_count").notNull().default(0),
    /** 来源条数 JSON：selected / hot / radar / demand / manual。 */
    sourceStats: text("source_stats").notNull().default("{}"),
    lastSeenAt: text("last_seen_at"),
  },
  (table) => [
    check("keyword_cloud_snapshots_date_check", sql`length(local_date) = 10`),
    check(
      "keyword_cloud_snapshots_trigger_check",
      sql`trigger in ('schedule', 'manual')`,
    ),
    check(
      "keyword_cloud_snapshots_category_check",
      sql`category in ('hot', 'tool', 'policy', 'frontier', 'career')`,
    ),
    check(
      "keyword_cloud_snapshots_word_check",
      sql`length(word) >= 1 AND length(word) <= 40`,
    ),
    check(
      "keyword_cloud_snapshots_weight_check",
      sql`weight >= 0 AND weight <= 1`,
    ),
    check("keyword_cloud_snapshots_rank_check", sql`rank >= 1`),
    check(
      "keyword_cloud_snapshots_source_count_check",
      sql`source_count >= 0`,
    ),
    check(
      "keyword_cloud_snapshots_source_stats_check",
      sql`length(source_stats) <= 500`,
    ),
    uniqueIndex("keyword_cloud_snapshots_owner_date_word_uq").on(
      table.ownerSub,
      table.localDate,
      table.normalized,
    ),
    index("keyword_cloud_snapshots_owner_date_rank_idx").on(
      table.ownerSub,
      table.localDate,
      table.rank,
    ),
  ],
);

export type KeywordCloudSnapshotRow = typeof keywordCloudSnapshots.$inferSelect;
export type NewKeywordCloudSnapshotRow = typeof keywordCloudSnapshots.$inferInsert;

/**
 * 词云分类缓存（ADR-106）。规则不确定的词交给模型归一次类后写这里，
 * 同一个归一化键以后直接读缓存，不重复调用模型。
 */
export const keywordCloudCategoryCache = sqliteTable(
  "keyword_cloud_category_cache",
  {
    normalized: text("normalized").primaryKey(),
    word: text("word").notNull(),
    category: text("category").notNull(),
    /** ai = 模型归类；manual 预留给人工修正。 */
    source: text("source").notNull().default("ai"),
    updatedAt: text("updated_at").notNull(),
  },
  () => [
    check(
      "keyword_cloud_category_cache_category_check",
      sql`category in ('hot', 'tool', 'policy', 'frontier', 'career')`,
    ),
    check(
      "keyword_cloud_category_cache_source_check",
      sql`source in ('ai', 'manual')`,
    ),
    check(
      "keyword_cloud_category_cache_word_check",
      sql`length(word) >= 1 AND length(word) <= 40`,
    ),
  ],
);

export type KeywordCloudCategoryCacheRow =
  typeof keywordCloudCategoryCache.$inferSelect;
export type NewKeywordCloudCategoryCacheRow =
  typeof keywordCloudCategoryCache.$inferInsert;

/**
 * 内容结构模板（ADR-091）。
 *
 * 平台各一套：从小红书 / 抖音 / B站公开列表与公众号公开文章里拆结构，
 * 再由模型归纳成模板。`skeleton` 只存开头钩子、分段角色、节奏、结尾、
 * 图片节奏这类骨架；`tricks` 是独立技巧标签数组；`source_summary` 只留
 * 平台 + 示例标题 + URL，不存原文。状态 draft → active / archived，
 * 只有 active 会注入文案生成。
 */
export const structureTemplates = sqliteTable(
  "structure_templates",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    /** 结构属于图文还是视频；旧数据默认 article（ADR-099）。 */
    kind: text("kind").notNull().default("article"),
    name: text("name").notNull(),
    /** 结构骨架 JSON；见 `src/modules/structure/logic/features.ts`。 */
    skeleton: text("skeleton").notNull().default("{}"),
    /** 技巧标签 JSON 数组，独立于标签词表。 */
    tricks: text("tricks").notNull().default("[]"),
    /** 来源摘要 JSON：{ platform, sampleTitle, url }，不存正文。 */
    sourceSummary: text("source_summary").notNull().default("{}"),
    /** 视频模板的目标时长（秒）；图文模板为空（ADR-099）。 */
    videoDurationSec: integer("video_duration_sec"),
    videoHookType: text("video_hook_type"),
    videoShotCount: integer("video_shot_count"),
    videoSubtitleStyle: text("video_subtitle_style"),
    videoCta: text("video_cta"),
    /** 模板版本号；修改生成新版本，旧任务仍指向旧版（ADR-104）。 */
    version: integer("version").notNull().default(1),
    /** 同一模板家族的根 id（首版 id）；首版自己为空。 */
    rootTemplateId: text("root_template_id"),
    /** 从哪一版派生出来；首版为空。 */
    parentTemplateId: text("parent_template_id"),
    status: text("status").notNull().default("draft"),
    origin: text("origin").notNull().default("ai_extracted"),
    /** 归纳这批模板所用的样本批次。 */
    sampleBatchId: text("sample_batch_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "structure_templates_platform_check",
      sql`platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'bilibili', 'wechat_channels')`,
    ),
    check(
      "structure_templates_kind_check",
      sql`kind in ('article', 'video')`,
    ),
    check(
      "structure_templates_status_check",
      sql`status in ('draft', 'active', 'archived')`,
    ),
    check(
      "structure_templates_origin_check",
      sql`origin in ('ai_extracted', 'manual')`,
    ),
    check(
      "structure_templates_name_check",
      sql`length(name) >= 2 AND length(name) <= 60`,
    ),
    check("structure_templates_skeleton_check", sql`length(skeleton) <= 8000`),
    check("structure_templates_tricks_check", sql`length(tricks) <= 2000`),
    check("structure_templates_source_check", sql`length(source_summary) <= 1000`),
    check(
      "structure_templates_video_duration_check",
      sql`video_duration_sec IS NULL OR video_duration_sec between 1 and 3600`,
    ),
    check(
      "structure_templates_video_shot_check",
      sql`video_shot_count IS NULL OR video_shot_count between 1 and 200`,
    ),
    check(
      "structure_templates_video_hook_check",
      sql`video_hook_type IS NULL OR (length(video_hook_type) >= 1 AND length(video_hook_type) <= 20)`,
    ),
    check(
      "structure_templates_video_subtitle_check",
      sql`video_subtitle_style IS NULL OR (length(video_subtitle_style) >= 1 AND length(video_subtitle_style) <= 40)`,
    ),
    check(
      "structure_templates_video_cta_check",
      sql`video_cta IS NULL OR (length(video_cta) >= 1 AND length(video_cta) <= 80)`,
    ),
    check("structure_templates_version_check", sql`version >= 1`),
    index("structure_templates_owner_platform_idx").on(
      table.ownerSub,
      table.platform,
      table.status,
    ),
    index("structure_templates_owner_root_idx").on(
      table.ownerSub,
      table.rootTemplateId,
    ),
    index("structure_templates_owner_kind_idx").on(
      table.ownerSub,
      table.kind,
      table.status,
    ),
  ],
);

export type StructureTemplateRow = typeof structureTemplates.$inferSelect;
export type NewStructureTemplateRow = typeof structureTemplates.$inferInsert;

/**
 * 结构样本（ADR-091）。
 *
 * 只存公开条目的标题、URL、列表信号与结构统计 JSON；不存正文、不下载图片、
 * 不存作者或账号。指纹按标题 + URL 去重；状态 pending / used / dismissed。
 */
export const structureSamples = sqliteTable(
  "structure_samples",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    /** 结构属于图文还是视频；旧数据默认 article（ADR-099）。 */
    kind: text("kind").notNull().default("article"),
    title: text("title").notNull(),
    /** 公开链接；视频样本允许为空（主人手工整理时不一定有来源链接）。 */
    url: text("url"),
    /** 结构统计 JSON：标题层级、段落数 / 长度、图片数 / 位置、开头结尾类型等。 */
    structure: text("structure").notNull().default("{}"),
    /** 列表页可见信号 JSON：点赞 / 播放 / 热度等。 */
    signals: text("signals").notNull().default("{}"),
    /** 视频样本的目标时长（秒）、钩子类型、分镜数、字幕风格与 CTA（ADR-099）。 */
    videoDurationSec: integer("video_duration_sec"),
    videoHookType: text("video_hook_type"),
    videoShotCount: integer("video_shot_count"),
    videoSubtitleStyle: text("video_subtitle_style"),
    videoCta: text("video_cta"),
    /** public = 公开页面采集；manual = 手工录入；local_recording = 本地录屏（ADR-104）。 */
    sourceType: text("source_type").notNull().default("public"),
    /** 作者粉丝量（页面可见时）；读不到为空，不估算。 */
    authorFollowers: integer("author_followers"),
    /** 列表公开点赞数；读不到为空。 */
    likeCount: integer("like_count"),
    /** 公开发布时间（ISO 或页面原样）；读不到为空。 */
    publishedAt: text("published_at"),
    /** 低粉高赞标记：粉丝量可见且达到门槛才置 1（ADR-104）。 */
    lowFollowerHighLike: integer("low_follower_high_like").notNull().default(0),
    /** 人工确认可参与模板归纳的时间；为空表示还没确认。 */
    confirmedAt: text("confirmed_at"),
    /** 本地录屏导入后的仓库相对路径；只在本机读写。 */
    sourceFilePath: text("source_file_path"),
    fingerprint: text("fingerprint").notNull(),
    /** 采集方式：search（公开搜索列表）、paste（主人粘贴公众号链接）、manual。 */
    source: text("source").notNull().default("search"),
    batchId: text("batch_id").notNull(),
    status: text("status").notNull().default("pending"),
    collectedAt: text("collected_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "structure_samples_platform_check",
      sql`platform in ('xiaohongshu', 'douyin', 'wechat_mp', 'bilibili', 'wechat_channels')`,
    ),
    check("structure_samples_kind_check", sql`kind in ('article', 'video')`),
    check(
      "structure_samples_status_check",
      sql`status in ('pending', 'used', 'dismissed')`,
    ),
    check(
      "structure_samples_source_check",
      sql`source in ('search', 'paste', 'manual')`,
    ),
    check(
      "structure_samples_title_check",
      sql`length(title) >= 2 AND length(title) <= 200`,
    ),
    check(
      "structure_samples_url_check",
      sql`url IS NULL OR (length(url) > 0 AND length(url) <= 500)`,
    ),
    check("structure_samples_structure_check", sql`length(structure) <= 8000`),
    check("structure_samples_signals_check", sql`length(signals) <= 1000`),
    check(
      "structure_samples_video_duration_check",
      sql`video_duration_sec IS NULL OR video_duration_sec between 1 and 3600`,
    ),
    check(
      "structure_samples_video_shot_check",
      sql`video_shot_count IS NULL OR video_shot_count between 1 and 200`,
    ),
    check(
      "structure_samples_video_hook_check",
      sql`video_hook_type IS NULL OR (length(video_hook_type) >= 1 AND length(video_hook_type) <= 20)`,
    ),
    check(
      "structure_samples_video_subtitle_check",
      sql`video_subtitle_style IS NULL OR (length(video_subtitle_style) >= 1 AND length(video_subtitle_style) <= 40)`,
    ),
    check(
      "structure_samples_video_cta_check",
      sql`video_cta IS NULL OR (length(video_cta) >= 1 AND length(video_cta) <= 80)`,
    ),
    check(
      "structure_samples_source_type_check",
      sql`source_type in ('public', 'manual', 'local_recording')`,
    ),
    check(
      "structure_samples_followers_check",
      sql`author_followers IS NULL OR author_followers >= 0`,
    ),
    check("structure_samples_like_count_check", sql`like_count IS NULL OR like_count >= 0`),
    check(
      "structure_samples_low_follower_check",
      sql`low_follower_high_like in (0, 1)`,
    ),
    check(
      "structure_samples_source_file_check",
      sql`source_file_path IS NULL OR (length(source_file_path) >= 1 AND length(source_file_path) <= 500)`,
    ),
    check(
      "structure_samples_fingerprint_check",
      sql`length(fingerprint) >= 1 AND length(fingerprint) <= 200`,
    ),
    uniqueIndex("structure_samples_fingerprint_uq").on(
      table.ownerSub,
      table.fingerprint,
    ),
    index("structure_samples_owner_status_idx").on(
      table.ownerSub,
      table.status,
      table.collectedAt,
    ),
    index("structure_samples_owner_kind_source_idx").on(
      table.ownerSub,
      table.kind,
      table.sourceType,
      table.status,
    ),
    index("structure_samples_owner_kind_idx").on(
      table.ownerSub,
      table.kind,
      table.status,
    ),
  ],
);

export type StructureSampleRow = typeof structureSamples.$inferSelect;
export type NewStructureSampleRow = typeof structureSamples.$inferInsert;

/**
 * 结构采集批次（ADR-091）。
 *
 * 每轮记一次：`results` 是各来源的 status / 条数 / 跳过原因，`rate_limited`
 * 是本轮被限速拦下的来源数。页面异常、登录失效、页面改版都只记 skipped。
 */
export const structureRuns = sqliteTable(
  "structure_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    batchId: text("batch_id").notNull(),
    status: text("status").notNull(),
    results: text("results").notNull().default("[]"),
    rateLimited: integer("rate_limited").notNull().default(0),
    reason: text("reason"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check(
      "structure_runs_status_check",
      sql`status in ('ok', 'partial', 'skipped', 'failed')`,
    ),
    check("structure_runs_rate_limited_check", sql`rate_limited >= 0`),
    check("structure_runs_results_check", sql`length(results) <= 20000`),
    check(
      "structure_runs_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    index("structure_runs_owner_started_idx").on(
      table.ownerSub,
      table.startedAt,
    ),
  ],
);

export type StructureRunRow = typeof structureRuns.$inferSelect;
export type NewStructureRunRow = typeof structureRuns.$inferInsert;

/**
 * 视频工单（ADR-099 / ADR-100）。
 *
 * 一条工单 = 一个来源（生成知识包或已通过需求）在一个视频平台上的一版脚本。
 * 状态 draft → qa_passed / qa_failed → reviewed → exported；重新生成会重跑
 * 质检并回到 qa_*，不删除旧行。second phase 只把人工从剪映导出的成片路径与
 * 草稿箱上传结果记在本行，不保存视频文件本身。
 */
export const videoJobs = sqliteTable(
  "video_jobs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    sourceKind: text("source_kind").notNull(),
    sourceId: text("source_id").notNull(),
    platform: text("platform").notNull(),
    /** 生成时实际注入的视频结构模板 id，JSON 字符串数组。 */
    structureTemplateIds: text("structure_template_ids").notNull().default("[]"),
    title: text("title").notNull(),
    status: text("status").notNull().default("draft"),
    /** 标题候选、3 秒钩子、口播、字幕、封面、话题与预计时长。 */
    scriptJson: text("script_json").notNull().default("{}"),
    /** 分镜表与素材清单。 */
    storyboardJson: text("storyboard_json").notNull().default("{}"),
    /** 生成状态、失败原因、模型、检查项、告警与第二期质检结果。 */
    qaJson: text("qa_json").notNull().default("{}"),
    /** 素材包导出目录（仓库相对路径）；未导出为空。 */
    exportPath: text("export_path"),
    /** 人工从剪映导出的成片路径；未登记为空。本地合成成功后会写这里（ADR-103）。 */
    finalVideoPath: text("final_video_path"),
    /** 本地合成状态：none / rendering / ready / failed（ADR-103，应用层校验）。 */
    renderStatus: text("render_status").notNull().default("none"),
    renderStartedAt: text("render_started_at"),
    renderFinishedAt: text("render_finished_at"),
    /** 实测成片时长与宽高；未合成成功时为空。 */
    renderDurationSec: real("render_duration_sec"),
    renderWidth: integer("render_width"),
    renderHeight: integer("render_height"),
    /** 合成进度或最后完成的一步；失败时保留失败前进度。 */
    renderNote: text("render_note"),
    renderError: text("render_error"),
    /** 合成报告：TTS 引擎、时间码对齐、分镜取图、成片参数等。 */
    renderReportJson: text("render_report_json").notNull().default("{}"),
    /** 合成时选用的本地录屏素材 id，JSON 字符串数组（ADR-104）。 */
    renderRecordingIds: text("render_recording_ids").notNull().default("[]"),
    /** 草稿箱上传状态：none / uploading / uploaded / manual / failed / skipped。 */
    draftStatus: text("draft_status").notNull().default("none"),
    /** 平台草稿链接（平台能给时）；不给就为空。 */
    draftUrl: text("draft_url"),
    draftUploadedAt: text("draft_uploaded_at"),
    draftNote: text("draft_note"),
    /** 人工在平台发布后登记的时间；为空表示还没发布，不参与指标采集（ADR-101）。 */
    publishedAt: text("published_at"),
    /** 平台上的实际标题；抖音按它对回创作中心列表，为空时退回 title。 */
    publishedTitle: text("published_title"),
    /** 小红书等平台的公开链接；抖音不要求。 */
    externalUrl: text("external_url"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("video_jobs_source_kind_check", sql`source_kind in ('pack', 'demand')`),
    check(
      "video_jobs_platform_check",
      sql`platform in ('douyin', 'wechat_channels', 'xiaohongshu', 'bilibili')`,
    ),
    check(
      "video_jobs_status_check",
      sql`status in ('draft', 'qa_passed', 'qa_failed', 'reviewed', 'exported')`,
    ),
    check(
      "video_jobs_draft_status_check",
      sql`draft_status in ('none', 'uploading', 'uploaded', 'manual', 'failed', 'skipped')`,
    ),
    check("video_jobs_title_check", sql`length(title) >= 1 AND length(title) <= 120`),
    check(
      "video_jobs_source_id_check",
      sql`length(source_id) >= 1 AND length(source_id) <= 80`,
    ),
    check("video_jobs_script_check", sql`length(script_json) <= 60000`),
    check("video_jobs_storyboard_check", sql`length(storyboard_json) <= 40000`),
    check("video_jobs_qa_check", sql`length(qa_json) <= 20000`),
    check(
      "video_jobs_export_path_check",
      sql`export_path IS NULL OR length(export_path) <= 500`,
    ),
    check(
      "video_jobs_final_video_path_check",
      sql`final_video_path IS NULL OR (length(final_video_path) >= 1 AND length(final_video_path) <= 500)`,
    ),
    check(
      "video_jobs_render_recording_ids_check",
      sql`length(render_recording_ids) <= 4000`,
    ),
    check(
      "video_jobs_draft_url_check",
      sql`draft_url IS NULL OR length(draft_url) <= 500`,
    ),
    check(
      "video_jobs_draft_note_check",
      sql`draft_note IS NULL OR length(draft_note) <= 500`,
    ),
    index("video_jobs_owner_status_idx").on(
      table.ownerSub,
      table.status,
      table.updatedAt,
    ),
    index("video_jobs_owner_source_idx").on(
      table.ownerSub,
      table.sourceKind,
      table.sourceId,
    ),
  ],
);

export type VideoJobRow = typeof videoJobs.$inferSelect;
export type NewVideoJobRow = typeof videoJobs.$inferInsert;

/**
 * 视频作品的每日累计快照（ADR-101）。
 *
 * 与 media_metrics 并列但不混表：五个计数与完播率都允许 NULL，读不到就是
 * 读不到，不写 0、不估算。同一视频同一天只有一行，再次采集走 upsert。
 * 完播率存 0–1 的小数；后台不给就保持 NULL。
 */
export const videoMetrics = sqliteTable(
  "video_metrics",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    jobId: text("job_id")
      .notNull()
      .references(() => videoJobs.id),
    /** 本地日期 `YYYY-MM-DD`。 */
    collectedAt: text("collected_at").notNull(),
    views: integer("views"),
    likes: integer("likes"),
    comments: integer("comments"),
    shares: integer("shares"),
    collects: integer("collects"),
    /** 完播率 0–1；后台列表不显示时为 NULL。 */
    completionRate: real("completion_rate"),
    /** 平台级涨粉，可选；当前没有可读来源时为 NULL。 */
    followersDelta: integer("followers_delta"),
    note: text("note"),
    /** manual = 人工登记；auto = 本机桥接只读采集。 */
    source: text("source").notNull().default("auto"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("video_metrics_date_check", sql`length(collected_at) = 10`),
    check(
      "video_metrics_values_check",
      sql`(views IS NULL OR views >= 0)
        AND (likes IS NULL OR likes >= 0)
        AND (comments IS NULL OR comments >= 0)
        AND (shares IS NULL OR shares >= 0)
        AND (collects IS NULL OR collects >= 0)`,
    ),
    check(
      "video_metrics_completion_check",
      sql`completion_rate IS NULL OR (completion_rate >= 0 AND completion_rate <= 1)`,
    ),
    check("video_metrics_note_check", sql`note IS NULL OR length(note) <= 200`),
    check("video_metrics_source_check", sql`source in ('manual', 'auto')`),
    uniqueIndex("video_metrics_job_date_uq").on(table.jobId, table.collectedAt),
    index("video_metrics_owner_collected_idx").on(table.ownerSub, table.collectedAt),
    index("video_metrics_owner_job_idx").on(
      table.ownerSub,
      table.jobId,
      table.collectedAt,
    ),
  ],
);

export type VideoMetricRow = typeof videoMetrics.$inferSelect;
export type NewVideoMetricRow = typeof videoMetrics.$inferInsert;

/**
 * 视频指标自动采集的尝试记录（ADR-101）。
 *
 * 成功 / 跳过 / 失败都写一行；跳过不当作「今天已尝试」，30 分钟后可重试，
 * 每个视频每天最多 3 次。只存计数与原因，不存 Cookie 或页面内容。
 */
export const videoMetricCollectRuns = sqliteTable(
  "video_metric_collect_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    jobId: text("job_id")
      .notNull()
      .references(() => videoJobs.id),
    platform: text("platform").notNull(),
    status: text("status").notNull(),
    views: integer("views"),
    likes: integer("likes"),
    comments: integer("comments"),
    shares: integer("shares"),
    collects: integer("collects"),
    completionRate: real("completion_rate"),
    reason: text("reason"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check(
      "video_metric_collect_runs_platform_check",
      sql`platform in ('douyin', 'wechat_channels', 'xiaohongshu', 'bilibili')`,
    ),
    check(
      "video_metric_collect_runs_status_check",
      sql`status in ('ok', 'skipped', 'failed')`,
    ),
    check(
      "video_metric_collect_runs_values_check",
      sql`(views IS NULL OR views >= 0)
        AND (likes IS NULL OR likes >= 0)
        AND (comments IS NULL OR comments >= 0)
        AND (shares IS NULL OR shares >= 0)
        AND (collects IS NULL OR collects >= 0)`,
    ),
    check(
      "video_metric_collect_runs_completion_check",
      sql`completion_rate IS NULL OR (completion_rate >= 0 AND completion_rate <= 1)`,
    ),
    check(
      "video_metric_collect_runs_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    index("video_metric_collect_runs_owner_started_idx").on(
      table.ownerSub,
      table.startedAt,
    ),
    index("video_metric_collect_runs_owner_job_idx").on(
      table.ownerSub,
      table.jobId,
      table.startedAt,
    ),
  ],
);

export type VideoMetricCollectRunRow = typeof videoMetricCollectRuns.$inferSelect;
export type NewVideoMetricCollectRunRow = typeof videoMetricCollectRuns.$inferInsert;

/**
 * AIHOT 热点与精选（ADR-102）。
 *
 * 只读 AIHOT 的公开 JSON 接口，存公开标题、AI 摘要、来源站点、分类、
 * 发布时间、AIHOT 评分与热榜排名。不存正文全文、不下载图片、不存作者
 * 账号或 Cookie；原文版权归各来源。`url` 是原文链接（没有则退回站内页），
 * `title_hash` 用于同题去重。通过条目生成的是 pending 需求主题，不自动
 * approved、不打分、不进内库。
 */
export const aiNewsItems = sqliteTable(
  "ai_news_items",
  {
    id: text("id").primaryKey(),
    /** AIHOT 条目 id；热榜与精选可能共享同一 id。 */
    externalId: text("external_id"),
    /** 原文链接；原文不可用时退回 AIHOT 站内阅读页。 */
    url: text("url").notNull(),
    aihotUrl: text("aihot_url").notNull(),
    /** 热榜事件页，只有热榜条目有。 */
    storyUrl: text("story_url"),
    title: text("title").notNull(),
    /** NFKC + 小写 + 去空白与标点后的 SHA-256，用于同题去重。 */
    titleHash: text("title_hash").notNull(),
    /** AIHOT 生成的中文摘要，不是原文全文。 */
    summary: text("summary").notNull().default(""),
    /** 来源站点 / 栏目名，已去 @ 账号、邮箱与链接。 */
    sourceName: text("source_name"),
    /** 站点分类 slug：ai-models / ai-products / industry / paper / tip / opinion，缺失时推断。 */
    category: text("category").notNull().default("other"),
    /** 1 = 分类由本地关键词粗分，不是站点自带分类。 */
    categoryInferred: integer("category_inferred", { mode: "boolean" })
      .notNull()
      .default(false),
    /** AIHOT 对精选条目的评分，不是热榜热度值。 */
    score: integer("score"),
    /** 热榜名次与讨论信号；非热榜条目为 NULL。 */
    hotRank: integer("hot_rank"),
    hotSignalCount: integer("hot_signal_count"),
    hotSourceCount: integer("hot_source_count"),
    isSelected: integer("is_selected", { mode: "boolean" }).notNull().default(false),
    isHot: integer("is_hot", { mode: "boolean" }).notNull().default(false),
    publishedAt: text("published_at"),
    discoveredAt: text("discovered_at"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    /** 通过后生成的需求主题；未通过为 NULL。 */
    promotedTopicId: text("promoted_topic_id").references(() => demandTopics.id),
    /** 原始公开条目，只保留接口返回的这一条，不存整段响应。 */
    rawJson: text("raw_json").notNull().default("{}"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("ai_news_items_selected_check", sql`is_selected in (0, 1)`),
    check("ai_news_items_hot_check", sql`is_hot in (0, 1)`),
    check("ai_news_items_inferred_check", sql`category_inferred in (0, 1)`),
    check("ai_news_items_title_check", sql`length(title) >= 1 AND length(title) <= 300`),
    check("ai_news_items_url_check", sql`length(url) > 0 AND length(url) <= 500`),
    check("ai_news_items_aihot_url_check", sql`length(aihot_url) > 0 AND length(aihot_url) <= 500`),
    check("ai_news_items_story_url_check", sql`story_url IS NULL OR length(story_url) <= 500`),
    check("ai_news_items_hash_check", sql`length(title_hash) = 64`),
    check("ai_news_items_summary_check", sql`length(summary) <= 1000`),
    check("ai_news_items_source_check", sql`source_name IS NULL OR length(source_name) <= 200`),
    check("ai_news_items_category_check", sql`length(category) >= 1 AND length(category) <= 40`),
    check("ai_news_items_score_check", sql`score IS NULL OR (score >= 0 AND score <= 100)`),
    check(
      "ai_news_items_counts_check",
      sql`(hot_rank IS NULL OR hot_rank >= 1)
        AND (hot_signal_count IS NULL OR hot_signal_count >= 0)
        AND (hot_source_count IS NULL OR hot_source_count >= 0)`,
    ),
    check("ai_news_items_raw_check", sql`length(raw_json) <= 200000`),
    uniqueIndex("ai_news_items_url_uq").on(table.url),
    index("ai_news_items_title_hash_idx").on(table.titleHash),
    index("ai_news_items_last_seen_idx").on(table.lastSeenAt),
    index("ai_news_items_category_idx").on(table.category, table.lastSeenAt),
    index("ai_news_items_published_idx").on(table.publishedAt),
  ],
);

export type AiNewsItemRow = typeof aiNewsItems.$inferSelect;
export type NewAiNewsItemRow = typeof aiNewsItems.$inferInsert;

/**
 * AIHOT 每次抓取的运行记录（ADR-102）。
 *
 * 每次自动 / 手动抓取一条；成功、部分成功、跳过、失败都写原因。
 * 不存页面原文或接口整段响应。
 */
export const aiNewsRuns = sqliteTable(
  "ai_news_runs",
  {
    id: text("id").primaryKey(),
    trigger: text("trigger").notNull(),
    status: text("status").notNull(),
    itemsFetched: integer("items_fetched").notNull().default(0),
    hotFetched: integer("hot_fetched").notNull().default(0),
    inserted: integer("inserted").notNull().default(0),
    updated: integer("updated").notNull().default(0),
    /** 本轮取得的分类 -> 条数，JSON 对象。 */
    categoryCounts: text("category_counts").notNull().default("{}"),
    reason: text("reason"),
    httpStatusItems: integer("http_status_items"),
    httpStatusHot: integer("http_status_hot"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
  },
  (table) => [
    check("ai_news_runs_trigger_check", sql`trigger in ('schedule', 'manual')`),
    check("ai_news_runs_status_check", sql`status in ('ok', 'partial', 'skipped', 'failed')`),
    check(
      "ai_news_runs_counts_check",
      sql`items_fetched >= 0 AND hot_fetched >= 0 AND inserted >= 0 AND updated >= 0 AND duration_ms >= 0`,
    ),
    check("ai_news_runs_reason_check", sql`reason IS NULL OR length(reason) <= 300`),
    index("ai_news_runs_started_idx").on(table.startedAt),
  ],
);

export type AiNewsRunRow = typeof aiNewsRuns.$inferSelect;
export type NewAiNewsRunRow = typeof aiNewsRuns.$inferInsert;

/**
 * 花费渠道配置（ADR-105）。
 *
 * 让「花费看板」可以接多个渠道：DeepSeek 只是第一行，以后加渠道只加一行
 * 配置 + 一个取数函数，不改表结构、不改页面。旧的 `model_cost_*` 表保持
 * 不动，新页面统一读 `cost_channels / cost_snapshots / cost_sync_runs`。
 */
export const costChannels = sqliteTable(
  "cost_channels",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    /** 稳定渠道码，例如 `deepseek`。 */
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** 供应商标识，例如 `deepseek`。 */
    provider: text("provider").notNull(),
    /** 余额单位 / 币种，例如 `CNY`。 */
    unit: text("unit").notNull().default("CNY"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    /** 轮询间隔（分钟）；运营循环每 10 分钟一轮，到点才取数。 */
    pollIntervalMinutes: integer("poll_interval_minutes").notNull().default(10),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("cost_channels_code_check", sql`length(code) between 1 and 40`),
    check("cost_channels_name_check", sql`length(name) between 1 and 80`),
    check("cost_channels_unit_check", sql`length(unit) between 1 and 16`),
    check("cost_channels_enabled_check", sql`enabled in (0, 1)`),
    check(
      "cost_channels_interval_check",
      sql`poll_interval_minutes between 1 and 1440`,
    ),
    uniqueIndex("cost_channels_owner_code_uq").on(table.ownerSub, table.code),
    index("cost_channels_owner_idx").on(table.ownerSub),
  ],
);

export type CostChannelRow = typeof costChannels.$inferSelect;
export type NewCostChannelRow = typeof costChannels.$inferInsert;

/**
 * 花费余额快照（ADR-105）。
 *
 * 每成功取数一次写一行，同一天保留多条，不做按日 upsert。金额统一存「分」
 * 整数；`consumption_fen` 是当天截至这条快照的累计消耗（不含充值），
 * `recharge_fen` 是当天截至这条快照的累计充值。跨天从 0 重新累计。
 *
 * 失败不写快照，写 `cost_sync_runs` 的 status / reason；raw_summary 只存
 * 脱敏后的字段摘要，不存 API Key、Authorization 或完整响应。
 */
export const costSnapshots = sqliteTable(
  "cost_snapshots",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    channelCode: text("channel_code").notNull(),
    /** 取数时间，UTC ISO。 */
    capturedAt: text("captured_at").notNull(),
    /** 本机日期 YYYY-MM-DD，用来跨天重置与按日汇总。 */
    localDate: text("local_date").notNull(),
    currency: text("currency").notNull().default("CNY"),
    balanceFen: integer("balance_fen"),
    /** 当天累计消耗（同币种、不含充值）。 */
    consumptionFen: integer("consumption_fen"),
    /** 当天累计充值（余额上升的部分）。 */
    rechargeFen: integer("recharge_fen").notNull().default(0),
    source: text("source").notNull().default("api"),
    status: text("status").notNull().default("ok"),
    rawSummary: text("raw_summary"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("cost_snapshots_date_check", sql`length(local_date) = 10`),
    check(
      "cost_snapshots_balance_check",
      sql`balance_fen IS NULL OR balance_fen >= 0`,
    ),
    check(
      "cost_snapshots_consumption_check",
      sql`consumption_fen IS NULL OR consumption_fen >= 0`,
    ),
    check("cost_snapshots_recharge_check", sql`recharge_fen >= 0`),
    check("cost_snapshots_status_check", sql`status in ('ok', 'partial')`),
    check(
      "cost_snapshots_raw_check",
      sql`raw_summary IS NULL OR length(raw_summary) <= 2000`,
    ),
    index("cost_snapshots_owner_channel_time_idx").on(
      table.ownerSub,
      table.channelCode,
      table.capturedAt,
    ),
    index("cost_snapshots_owner_channel_date_idx").on(
      table.ownerSub,
      table.channelCode,
      table.localDate,
    ),
  ],
);

export type CostSnapshotRow = typeof costSnapshots.$inferSelect;
export type NewCostSnapshotRow = typeof costSnapshots.$inferInsert;

/**
 * 花费取数运行记录（ADR-105）。
 *
 * 每次尝试（成功 / 失败 / 跳过）写一条，失败也保留可读原因。页面用最近一条
 * 判断「数据滞后」的原因；不写假快照。
 */
export const costSyncRuns = sqliteTable(
  "cost_sync_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    channelCode: text("channel_code").notNull(),
    status: text("status").notNull(),
    reason: text("reason"),
    balanceFen: integer("balance_fen"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check("cost_sync_runs_status_check", sql`status in ('ok', 'failed', 'skipped')`),
    check("cost_sync_runs_reason_check", sql`reason IS NULL OR length(reason) <= 300`),
    check(
      "cost_sync_runs_balance_check",
      sql`balance_fen IS NULL OR balance_fen >= 0`,
    ),
    index("cost_sync_runs_owner_channel_started_idx").on(
      table.ownerSub,
      table.channelCode,
      table.startedAt,
    ),
  ],
);

export type CostSyncRunRow = typeof costSyncRuns.$inferSelect;
export type NewCostSyncRunRow = typeof costSyncRuns.$inferInsert;

/**
 * DeepSeek 用量页逐日逐模型用量（ADR-117）。
 *
 * 唯一事实源是 platform.deepseek.com 用量页背后的三个只读接口：
 * `get_user_summary`、`usage/by_api_key/amount`、`usage/by_api_key/cost`。
 * 日期一律 GMT+8；金额存「分」整数；同一天同一模型重复采集做 upsert，
 * 历史保留。
 *
 * 不存 API Key、Cookie、Authorization 或完整响应，只存聚合后的
 * 请求数、tokens 与金额。不写收入表，也不自动写经营开支。
 */
export const modelCostDailyUsage = sqliteTable(
  "model_cost_daily_usage",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    provider: text("provider").notNull().default("deepseek"),
    /** GMT+8 本地日期 YYYY-MM-DD。 */
    usageDate: text("usage_date").notNull(),
    /** 模型或服务工具名，例如 deepseek-flash / server-tool-search。 */
    model: text("model").notNull(),
    requests: integer("requests").notNull().default(0),
    /** 输入 + 输出 + 缓存命中的总 tokens；服务工具没有 tokens 时为 0。 */
    tokens: integer("tokens").notNull().default(0),
    amountFen: integer("amount_fen").notNull().default(0),
    source: text("source").notNull().default("usage_api"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check("model_cost_daily_usage_provider_check", sql`provider in ('deepseek')`),
    check("model_cost_daily_usage_date_check", sql`length(usage_date) = 10`),
    check("model_cost_daily_usage_model_check", sql`length(model) between 1 and 80`),
    check("model_cost_daily_usage_requests_check", sql`requests >= 0`),
    check("model_cost_daily_usage_tokens_check", sql`tokens >= 0`),
    check("model_cost_daily_usage_amount_check", sql`amount_fen >= 0`),
    check("model_cost_daily_usage_source_check", sql`source in ('usage_api')`),
    uniqueIndex("model_cost_daily_usage_day_uq").on(
      table.ownerSub,
      table.provider,
      table.usageDate,
      table.model,
    ),
    index("model_cost_daily_usage_owner_date_idx").on(table.ownerSub, table.usageDate),
  ],
);

export type ModelCostDailyUsageRow = typeof modelCostDailyUsage.$inferSelect;
export type NewModelCostDailyUsageRow = typeof modelCostDailyUsage.$inferInsert;

/**
 * DeepSeek 用量汇总快照（ADR-117）。
 *
 * 每次采集写一条：成功行带余额 / 累计消费 / 近 30 天消费、请求与 tokens；
 * 失败或跳过行只带 status 与原因。展示时取「最新一条成功行」的数字，
 * 再看「最新一条运行」判断是否 stale 并给出原因。这样采集失败不会把上次
 * 成功数据擦掉，也不会写 0 假数。
 *
 * `cumulative_cost_fen` 来自官方累计消费，是累计口径；展示必须取最新值，
 * 不能把多条快照相加。
 */
export const modelCostUsageSnapshots = sqliteTable(
  "model_cost_usage_snapshots",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    provider: text("provider").notNull().default("deepseek"),
    /** 采集完成时间，UTC ISO。 */
    capturedAt: text("captured_at").notNull(),
    status: text("status").notNull(),
    reason: text("reason"),
    currency: text("currency").notNull().default("CNY"),
    /** 充值余额（normal_wallets）。 */
    balanceFen: integer("balance_fen"),
    /** 赠送余额（bonus_wallets）。 */
    bonusBalanceFen: integer("bonus_balance_fen"),
    /** 充值 + 赠送。 */
    totalBalanceFen: integer("total_balance_fen"),
    cumulativeCostFen: integer("cumulative_cost_fen"),
    periodDays: integer("period_days").notNull().default(30),
    periodStartDate: text("period_start_date"),
    periodEndDate: text("period_end_date"),
    periodCostFen: integer("period_cost_fen"),
    periodRequests: integer("period_requests"),
    periodTokens: integer("period_tokens"),
    source: text("source").notNull().default("usage_api"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    check("model_cost_usage_snapshots_provider_check", sql`provider in ('deepseek')`),
    check(
      "model_cost_usage_snapshots_status_check",
      sql`status in ('ok', 'failed', 'skipped')`,
    ),
    check(
      "model_cost_usage_snapshots_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    check(
      "model_cost_usage_snapshots_currency_check",
      sql`length(currency) >= 3 AND length(currency) <= 8`,
    ),
    check(
      "model_cost_usage_snapshots_balance_check",
      sql`balance_fen IS NULL OR balance_fen >= 0`,
    ),
    check(
      "model_cost_usage_snapshots_bonus_check",
      sql`bonus_balance_fen IS NULL OR bonus_balance_fen >= 0`,
    ),
    check(
      "model_cost_usage_snapshots_total_check",
      sql`total_balance_fen IS NULL OR total_balance_fen >= 0`,
    ),
    check(
      "model_cost_usage_snapshots_cumulative_check",
      sql`cumulative_cost_fen IS NULL OR cumulative_cost_fen >= 0`,
    ),
    check(
      "model_cost_usage_snapshots_period_days_check",
      sql`period_days between 1 and 366`,
    ),
    check(
      "model_cost_usage_snapshots_period_cost_check",
      sql`period_cost_fen IS NULL OR period_cost_fen >= 0`,
    ),
    check(
      "model_cost_usage_snapshots_period_requests_check",
      sql`period_requests IS NULL OR period_requests >= 0`,
    ),
    check(
      "model_cost_usage_snapshots_period_tokens_check",
      sql`period_tokens IS NULL OR period_tokens >= 0`,
    ),
    check(
      "model_cost_usage_snapshots_source_check",
      sql`source in ('usage_api')`,
    ),
    index("model_cost_usage_snapshots_owner_time_idx").on(
      table.ownerSub,
      table.provider,
      table.capturedAt,
    ),
    index("model_cost_usage_snapshots_owner_status_idx").on(
      table.ownerSub,
      table.provider,
      table.status,
    ),
  ],
);

export type ModelCostUsageSnapshotRow = typeof modelCostUsageSnapshots.$inferSelect;
export type NewModelCostUsageSnapshotRow = typeof modelCostUsageSnapshots.$inferInsert;

/**
 * 内容抓取到的公开条目（ADR-107）。
 *
 * 只存公开页面能看到的字段：平台、规范化链接、标题、公开作者名、发布时间、
 * 摘要、正文纯文本、平台分类、命中标签与白名单元数据。不存 HTML、Cookie、
 * 登录态、头像或账号编号。`url_key` 去参数后唯一，同一篇不会被抓两次。
 */
export const contentItems = sqliteTable(
  "content_items",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    url: text("url").notNull(),
    /** 去跟踪参数 / 短链后的规范链接，只用于去重与展示。 */
    urlKey: text("url_key").notNull(),
    title: text("title").notNull(),
    /** NFKC + 小写 + 去空白标点后的 SHA-256，仅作统计与同题观察，不做拦截。 */
    titleHash: text("title_hash").notNull(),
    /** 公开显示名（公众号昵称 / B站 UP 主昵称），不含账号编号或头像。 */
    author: text("author"),
    publishedAt: text("published_at"),
    summary: text("summary").notNull().default(""),
    /** 公众号正文或 B站简介里的纯文本；不是 HTML。 */
    bodyText: text("body_text").notNull().default(""),
    /** 平台自带分类（B站分区名）；公众号没有则为 NULL。 */
    category: text("category"),
    /** JSON 字符串数组：命中的关键词或平台标签。 */
    tags: text("tags").notNull().default("[]"),
    sourceType: text("source_type").notNull(),
    status: text("status").notNull().default("candidate"),
    /** 白名单字段的 JSON，不含整段响应或 HTML。 */
    rawJson: text("raw_json").notNull().default("{}"),
    fetchedAt: text("fetched_at").notNull(),
    failReason: text("fail_reason"),
    /** 转草稿后回指需求主题、生成知识包与外库草稿，便于追溯。 */
    demandTopicId: text("demand_topic_id").references(() => demandTopics.id),
    generatedPackId: text("generated_pack_id").references(() => generatedPacks.id),
    draftObjectId: text("draft_object_id").references(() => objects.id),
    convertedAt: text("converted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "content_items_platform_check",
      sql`platform in ('wechat_mp', 'bilibili', 'xiaohongshu', 'douyin', 'wechat_channels')`,
    ),
    check(
      "content_items_source_type_check",
      sql`source_type in ('search', 'url', 'radar')`,
    ),
    check(
      "content_items_status_check",
      sql`status in ('candidate', 'draft', 'used', 'archived')`,
    ),
    check("content_items_url_check", sql`length(url) > 0 AND length(url) <= 1000`),
    check(
      "content_items_url_key_check",
      sql`length(url_key) > 0 AND length(url_key) <= 1000`,
    ),
    check(
      "content_items_title_check",
      sql`length(title) >= 1 AND length(title) <= 300`,
    ),
    check("content_items_title_hash_check", sql`length(title_hash) = 64`),
    check(
      "content_items_author_check",
      sql`author IS NULL OR length(author) <= 100`,
    ),
    check("content_items_summary_check", sql`length(summary) <= 1000`),
    check("content_items_body_check", sql`length(body_text) <= 200000`),
    check(
      "content_items_category_check",
      sql`category IS NULL OR length(category) <= 60`,
    ),
    check("content_items_tags_check", sql`length(tags) <= 1000`),
    check("content_items_raw_check", sql`length(raw_json) <= 20000`),
    check(
      "content_items_fail_reason_check",
      sql`fail_reason IS NULL OR length(fail_reason) <= 300`,
    ),
    uniqueIndex("content_items_owner_url_uq").on(table.ownerSub, table.urlKey),
    index("content_items_owner_platform_time_idx").on(
      table.ownerSub,
      table.platform,
      table.fetchedAt,
    ),
    index("content_items_owner_status_time_idx").on(
      table.ownerSub,
      table.status,
      table.fetchedAt,
    ),
    index("content_items_owner_title_hash_idx").on(
      table.ownerSub,
      table.titleHash,
    ),
  ],
);

export type ContentItemRow = typeof contentItems.$inferSelect;
export type NewContentItemRow = typeof contentItems.$inferInsert;

/**
 * 内容抓取的运行记录（ADR-107）。
 *
 * 成功、部分成功、跳过、失败都写一条；跳过也留原因（例如公众号没有公开搜索、
 * 小红书链接需要登录）。条数只统计本次真实处理过的条目，不写假数据。
 */
export const contentFetchRuns = sqliteTable(
  "content_fetch_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    mode: text("mode").notNull(),
    sourceType: text("source_type").notNull(),
    keyword: text("keyword"),
    url: text("url"),
    status: text("status").notNull(),
    fetched: integer("fetched").notNull().default(0),
    inserted: integer("inserted").notNull().default(0),
    duplicates: integer("duplicates").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    reason: text("reason"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (table) => [
    check(
      "content_fetch_runs_platform_check",
      sql`platform in ('wechat_mp', 'bilibili', 'xiaohongshu', 'douyin', 'wechat_channels')`,
    ),
    check("content_fetch_runs_mode_check", sql`mode in ('keyword', 'url')`),
    check(
      "content_fetch_runs_source_check",
      sql`source_type in ('search', 'url', 'radar')`,
    ),
    check(
      "content_fetch_runs_status_check",
      sql`status in ('ok', 'partial', 'skipped', 'failed')`,
    ),
    check(
      "content_fetch_runs_keyword_check",
      sql`keyword IS NULL OR length(keyword) <= 60`,
    ),
    check("content_fetch_runs_url_check", sql`url IS NULL OR length(url) <= 1000`),
    check(
      "content_fetch_runs_counts_check",
      sql`fetched >= 0 AND inserted >= 0 AND duplicates >= 0 AND failed >= 0`,
    ),
    check(
      "content_fetch_runs_reason_check",
      sql`reason IS NULL OR length(reason) <= 300`,
    ),
    index("content_fetch_runs_owner_started_idx").on(
      table.ownerSub,
      table.startedAt,
    ),
  ],
);

export type ContentFetchRunRow = typeof contentFetchRuns.$inferSelect;
export type NewContentFetchRunRow = typeof contentFetchRuns.$inferInsert;

/**
 * 运营登录状态快照（ADR-109）。
 *
 * 每次只读检测一个平台写一行，只增不删；页面取每个平台最新一条。
 * 只存状态、原因与来源，不存 Cookie、密码、token、二维码或页面内容。
 */
export const loginStatusSnapshots = sqliteTable(
  "login_status_snapshots",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    platform: text("platform").notNull(),
    checkedAt: text("checked_at").notNull(),
    /** ok = 已登录 / 可用；missing = 未登录 / 未配置；unknown = 探不到。 */
    status: text("status").notNull(),
    detail: text("detail"),
    /** ops-loop = 每日检测；manual = 页面立即刷新；pre-publish = 发布前预检。 */
    source: text("source").notNull(),
  },
  (table) => [
    check(
      "login_status_snapshots_platform_check",
      sql`platform in ('douyin', 'xiaohongshu', 'wechat_channels', 'wechat_mp', 'xianyu', 'deepseek', 'ragflow', 'lightrag')`,
    ),
    check(
      "login_status_snapshots_status_check",
      sql`status in ('ok', 'missing', 'unknown')`,
    ),
    check(
      "login_status_snapshots_source_check",
      sql`source in ('ops-loop', 'manual', 'pre-publish')`,
    ),
    check(
      "login_status_snapshots_detail_check",
      sql`detail IS NULL OR length(detail) <= 300`,
    ),
    index("login_status_snapshots_owner_platform_time_idx").on(
      table.ownerSub,
      table.platform,
      table.checkedAt,
    ),
    index("login_status_snapshots_owner_time_idx").on(
      table.ownerSub,
      table.checkedAt,
    ),
  ],
);

export type LoginStatusSnapshotRow = typeof loginStatusSnapshots.$inferSelect;
export type NewLoginStatusSnapshotRow = typeof loginStatusSnapshots.$inferInsert;

/**
 * 内容获取 → 资产化的原始条目（ADR-136）。
 *
 * 只存公开页面能看到的字段：来源、规范链接、标题、摘要、公开作者名、
 * 发布时间、互动数据、抓取时间与去重键。不存 HTML、Cookie、登录态或
 * 个人账号编号。URL 规范化后按 owner 唯一；同来源同标题 7 天内只留一条。
 *
 * AI 初判只写分数、一句话理由与 3–5 条要点；转草稿后回指对象，便于追溯。
 */
export const ingestItems = sqliteTable(
  "ingest_items",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    source: text("source").notNull(),
    url: text("url").notNull(),
    /** 去掉跟踪参数后的规范链接，只用于去重与展示。 */
    urlKey: text("url_key").notNull(),
    title: text("title").notNull(),
    /** NFKC + 小写 + 去空白标点后的 SHA-256，用于同来源 7 天同题去重。 */
    titleHash: text("title_hash").notNull(),
    summary: text("summary").notNull().default(""),
    /** 公开正文 / 摘要的纯文本；不是 HTML，最多 20 万字符。 */
    bodyText: text("body_text").notNull().default(""),
    /** 公开显示名（AIHOT 来源名 / GitHub owner / HF 作者列表），不含账号编号。 */
    author: text("author"),
    publishedAt: text("published_at"),
    /** 公开互动数据 JSON：star 数、点赞、趋势等。 */
    signalsJson: text("signals_json").notNull().default("{}"),
    /** 白名单字段的 JSON，不含整段响应或 HTML。 */
    rawJson: text("raw_json").notNull().default("{}"),
    fetchedAt: text("fetched_at").notNull(),
    status: text("status").notNull().default("candidate"),
    /** 处置去向：asset / news / archive；初判前为 NULL。 */
    destination: text("destination"),
    aiStatus: text("ai_status").notNull().default("pending"),
    /** AI 判断的内容类型：news=时效新闻；evergreen=方法论/常青。 */
    aiKind: text("ai_kind"),
    aiKindReason: text("ai_kind_reason"),
    aiScore: integer("ai_score"),
    aiReason: text("ai_reason"),
    /** AI 提炼的 3–5 条要点，JSON 字符串数组。 */
    aiKeyPoints: text("ai_key_points").notNull().default("[]"),
    aiModel: text("ai_model"),
    assessedAt: text("assessed_at"),
    categoryCode: text("category_code").references(() => categories.code),
    /** 转草稿时实际写进对象的标签，JSON 字符串数组。 */
    tags: text("tags").notNull().default("[]"),
    draftObjectId: text("draft_object_id").references(() => objects.id),
    convertedAt: text("converted_at"),
    failReason: text("fail_reason"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    check(
      "ingest_items_source_check",
      sql`source in ('aihot', 'github_trending', 'hf_papers')`,
    ),
    check(
      "ingest_items_status_check",
      sql`status in ('candidate', 'news', 'archived', 'draft', 'failed')`,
    ),
    check(
      "ingest_items_destination_check",
      sql`destination IS NULL OR destination in ('asset', 'news', 'archive')`,
    ),
    check(
      "ingest_items_ai_status_check",
      sql`ai_status in ('pending', 'passed', 'rejected', 'news', 'failed')`,
    ),
    check(
      "ingest_items_ai_kind_check",
      sql`ai_kind IS NULL OR ai_kind in ('news', 'evergreen')`,
    ),
    check("ingest_items_url_check", sql`length(url) > 0 AND length(url) <= 1000`),
    check(
      "ingest_items_url_key_check",
      sql`length(url_key) > 0 AND length(url_key) <= 1000`,
    ),
    check(
      "ingest_items_title_check",
      sql`length(title) >= 1 AND length(title) <= 300`,
    ),
    check("ingest_items_title_hash_check", sql`length(title_hash) = 64`),
    check("ingest_items_summary_check", sql`length(summary) <= 4000`),
    check("ingest_items_body_check", sql`length(body_text) <= 200000`),
    check(
      "ingest_items_author_check",
      sql`author IS NULL OR length(author) <= 200`,
    ),
    check("ingest_items_signals_check", sql`length(signals_json) <= 4000`),
    check("ingest_items_raw_check", sql`length(raw_json) <= 20000`),
    check(
      "ingest_items_ai_score_check",
      sql`ai_score IS NULL OR (ai_score >= 0 AND ai_score <= 100)`,
    ),
    check(
      "ingest_items_ai_reason_check",
      sql`ai_reason IS NULL OR length(ai_reason) <= 300`,
    ),
    check(
      "ingest_items_ai_kind_reason_check",
      sql`ai_kind_reason IS NULL OR length(ai_kind_reason) <= 300`,
    ),
    check("ingest_items_ai_key_points_check", sql`length(ai_key_points) <= 2000`),
    check("ingest_items_tags_check", sql`length(tags) <= 1000`),
    check(
      "ingest_items_fail_reason_check",
      sql`fail_reason IS NULL OR length(fail_reason) <= 300`,
    ),
    uniqueIndex("ingest_items_owner_url_uq").on(table.ownerSub, table.urlKey),
    index("ingest_items_owner_source_time_idx").on(
      table.ownerSub,
      table.source,
      table.fetchedAt,
    ),
    index("ingest_items_owner_status_time_idx").on(
      table.ownerSub,
      table.status,
      table.fetchedAt,
    ),
    index("ingest_items_owner_ai_status_idx").on(table.ownerSub, table.aiStatus),
    index("ingest_items_owner_destination_idx").on(table.ownerSub, table.destination),
    index("ingest_items_owner_title_hash_idx").on(
      table.ownerSub,
      table.source,
      table.titleHash,
    ),
  ],
);

export type IngestItemRow = typeof ingestItems.$inferSelect;
export type NewIngestItemRow = typeof ingestItems.$inferInsert;

/**
 * 内容获取运行记录（ADR-136）。
 *
 * 每次运行写一条；成功、部分成功、跳过、失败都留原因。`sources_json`
 * 保存每个源的抓取 / 去重 / 跳过明细，页面不用再猜。条数只统计真实
 * 处理过的条目，不写假数据。
 */
export const ingestRuns = sqliteTable(
  "ingest_runs",
  {
    id: text("id").primaryKey(),
    ownerSub: text("owner_sub").notNull(),
    trigger: text("trigger").notNull(),
    status: text("status").notNull(),
    sourcesJson: text("sources_json").notNull().default("[]"),
    fetched: integer("fetched").notNull().default(0),
    inserted: integer("inserted").notNull().default(0),
    duplicates: integer("duplicates").notNull().default(0),
    passed: integer("passed").notNull().default(0),
    rejected: integer("rejected").notNull().default(0),
    news: integer("news").notNull().default(0),
    drafted: integer("drafted").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    reason: text("reason"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
  },
  (table) => [
    check("ingest_runs_trigger_check", sql`trigger in ('schedule', 'manual')`),
    check(
      "ingest_runs_status_check",
      sql`status in ('ok', 'partial', 'skipped', 'failed')`,
    ),
    check("ingest_runs_sources_check", sql`length(sources_json) <= 20000`),
    check(
      "ingest_runs_counts_check",
      sql`fetched >= 0 AND inserted >= 0 AND duplicates >= 0 AND passed >= 0
          AND rejected >= 0 AND news >= 0 AND drafted >= 0 AND failed >= 0`,
    ),
    check("ingest_runs_reason_check", sql`reason IS NULL OR length(reason) <= 300`),
    index("ingest_runs_owner_started_idx").on(table.ownerSub, table.startedAt),
  ],
);

export type IngestRunRow = typeof ingestRuns.$inferSelect;
export type NewIngestRunRow = typeof ingestRuns.$inferInsert;
