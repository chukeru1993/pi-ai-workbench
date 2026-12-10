import { integer, sqliteTable, text, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: text("created_at").notNull(),
});

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash"),
  role: text("role").notNull().default("member"),
  status: text("status").notNull().default("active"),
  mustChangePassword: integer("must_change_password").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

/** Server-side login sessions. Cookie carries the raw token; only its SHA-256 hash is stored. */
export const authSessions = sqliteTable(
  "auth_sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (table) => [index("auth_sessions_user_idx").on(table.userId)],
);

export const workspaceMembers = sqliteTable(
  "workspace_members",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").notNull().default("member"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("workspace_members_unique").on(table.workspaceId, table.userId)],
);

/** Application-owned metadata. Pi's transcript lives in session files, not here. */
export const agentSessions = sqliteTable(
  "agent_sessions",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    /** Owner in team mode; null for legacy/dev-mode sessions. */
    userId: text("user_id"),
    /** Capability card this session was launched from (M2). */
    capabilityId: text("capability_id"),
    name: text("name"),
    status: text("status").notNull().default("idle"),
    currentModel: text("current_model"),
    agentProfileId: text("agent_profile_id"),
    /** Absolute path to the Pi JSONL session file; Pi owns its format. */
    sessionFile: text("session_file"),
    /** Isolated working directory for this workspace. */
    cwd: text("cwd").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("agent_sessions_workspace_idx").on(table.workspaceId)],
);

/** Business task state. Distinct from an Agent Session (one session may have many tasks). */
export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    sessionId: text("session_id").references(() => agentSessions.id),
    kind: text("kind").notNull().default("agent_message"),
    status: text("status").notNull().default("pending"),
    input: text("input").notNull(),
    error: text("error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("tasks_workspace_idx").on(table.workspaceId)],
);

export const agentProfiles = sqliteTable(
  "agent_profiles",
  {
    id: text("id").notNull(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    name: text("name").notNull(),
    description: text("description"),
    modelProvider: text("model_provider"),
    modelId: text("model_id"),
    /** JSON arrays stored as text; decoded at the data-access boundary. */
    toolsJson: text("tools_json").notNull().default("[]"),
    skillsJson: text("skills_json").notNull().default("[]"),
    /** Appended to Pi's base system prompt for sessions using this profile. */
    systemPrompt: text("system_prompt"),
  },
  (table) => [uniqueIndex("agent_profiles_workspace_id").on(table.workspaceId, table.id)],
);

export const extensionConfigs = sqliteTable(
  "extension_configs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    name: text("name").notNull(),
    enabled: integer("enabled").notNull().default(1),
    configJson: text("config_json").notNull().default("{}"),
  },
  (table) => [uniqueIndex("extension_configs_workspace_name").on(table.workspaceId, table.name)],
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    userId: text("user_id"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    detail: text("detail"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("audit_logs_workspace_idx").on(table.workspaceId)],
);

/** Capability cards: product metadata on top of agent_profiles (M2). */
export const capabilities = sqliteTable(
  "capabilities",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    name: text("name").notNull(),
    description: text("description"),
    icon: text("icon"),
    category: text("category"),
    profileId: text("profile_id").notNull(),
    intro: text("intro"),
    examplesJson: text("examples_json").notNull().default("[]"),
    status: text("status").notNull().default("draft"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("capabilities_workspace_idx").on(table.workspaceId)],
);

/** Troubleshooting playbooks: draft -> pending -> published -> superseded (M4). */
export const playbooks = sqliteTable(
  "playbooks",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    title: text("title").notNull(),
    symptom: text("symptom"),
    scope: text("scope"),
    rootCause: text("root_cause"),
    stepsJson: text("steps_json").notNull().default("[]"),
    solution: text("solution"),
    commands: text("commands"),
    notes: text("notes"),
    /** Product/business line, e.g. HIS-住院. Filled by the reviewer on publish. */
    product: text("product"),
    /** Problem category, e.g. 数据库对象缺失. Filled by the reviewer on publish. */
    category: text("category"),
    /**
     * Content type. Drives which body sections are required.
     * `manual` is reserved for large handbooks (not imported yet).
     */
    type: text("type").notNull().default("troubleshooting"),
    /** Where the entry came from: session distillation or a DingTalk import. */
    origin: text("origin").notNull().default("session"),
    /** Full original markdown (includes inline image markers). */
    bodyMd: text("body_md"),
    /** Image inventory: [{ file, caption }] with data-root-relative paths. */
    imagesJson: text("images_json"),
    /** DingTalk document link. Empty for locally exported files. */
    sourceUrl: text("source_url"),
    /** DingTalk document title (or original file name). */
    sourceTitle: text("source_title"),
    /** Import self-assessment: high | medium | low. */
    confidence: text("confidence"),
    /** Reviewer has confirmed the metadata (sort boost). */
    metadataVerified: integer("metadata_verified").notNull().default(0),
    /** Handbook parent entry — reserved, always null until handbooks are imported. */
    parentId: text("parent_id"),
    /** Handbook section path — reserved, always null until handbooks are imported. */
    sectionPath: text("section_path"),
    /** Handbook shared prerequisites — reserved, always null until handbooks are imported. */
    prerequisite: text("prerequisite"),
    tagsJson: text("tags_json").notNull().default("[]"),
    errorCodesJson: text("error_codes_json").notNull().default("[]"),
    /** Version chain; ops only ever see the latest published row. */
    version: integer("version").notNull().default(1),
    supersedesId: text("supersedes_id"),
    supersededBy: text("superseded_by"),
    /** Reviewer evidence package; never contains the full chat transcript. */
    evidenceJson: text("evidence_json"),
    publishedAt: text("published_at"),
    lastVerifiedAt: text("last_verified_at"),
    usageCount: integer("usage_count").notNull().default(0),
    helpfulCount: integer("helpful_count").notNull().default(0),
    notHelpfulCount: integer("not_helpful_count").notNull().default(0),
    status: text("status").notNull().default("draft"),
    createdBy: text("created_by"),
    sourceSessionId: text("source_session_id"),
    reviewNote: text("review_note"),
    reviewedBy: text("reviewed_by"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("playbooks_workspace_idx").on(table.workspaceId),
    index("playbooks_workspace_status_idx").on(table.workspaceId, table.status),
  ],
);

/** Admin-maintained product/category dictionary with aliases for lexical recall. */
export const knowledgeTaxonomy = sqliteTable(
  "knowledge_taxonomy",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    /** "product" | "category" */
    type: text("type").notNull(),
    name: text("name").notNull(),
    aliasesJson: text("aliases_json").notNull().default("[]"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("knowledge_taxonomy_workspace_type_name").on(table.workspaceId, table.type, table.name),
  ],
);

/** Global synonym groups (e.g. 患者↔病人) maintained on the taxonomy page; the
 * retrieval pipeline expands any matching term into the whole group. */
export const knowledgeSynonyms = sqliteTable(
  "knowledge_synonyms",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    /** Equivalent terms, JSON array with ≥2 entries (e.g. ["患者","病人"]). */
    termsJson: text("terms_json").notNull().default("[]"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("knowledge_synonyms_workspace_idx").on(table.workspaceId)],
);

/** Ops feedback on a published knowledge entry (Phase 3). */
export const knowledgeFeedback = sqliteTable(
  "knowledge_feedback",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    playbookId: text("playbook_id").notNull(),
    userId: text("user_id"),
    sessionId: text("session_id"),
    /** 1 = helpful, 0 = not helpful. */
    helpful: integer("helpful").notNull(),
    query: text("query"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("knowledge_feedback_workspace_idx").on(table.workspaceId),
    index("knowledge_feedback_playbook_idx").on(table.playbookId),
  ],
);

/** Search telemetry for the admin knowledge dashboard (Phase 3). */
export const knowledgeSearchEvents = sqliteTable(
  "knowledge_search_events",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    userId: text("user_id"),
    query: text("query").notNull(),
    hitCount: integer("hit_count").notNull(),
    topPlaybookId: text("top_playbook_id"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("knowledge_search_events_workspace_idx").on(table.workspaceId, table.createdAt),
  ],
);

/** Uploaded attachments, isolated per user and session (M3). */
export const uploads = sqliteTable(
  "uploads",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    userId: text("user_id").notNull(),
    sessionId: text("session_id"),
    filename: text("filename").notNull(),
    storedPath: text("stored_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("uploads_user_idx").on(table.userId)],
);

/** External business test databases the Agent may query read-only. */
export const dbConnections = sqliteTable(
  "db_connections",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    host: text("host").notNull(),
    port: integer("port").notNull(),
    databaseName: text("database_name").notNull(),
    username: text("username").notNull(),
    passwordEnc: text("password_enc").notNull(),
    optionsJson: text("options_json").notNull().default("{}"),
    environment: text("environment").notNull().default("test"),
    enabled: integer("enabled").notNull().default(1),
    maxRows: integer("max_rows").notNull().default(100),
    timeoutMs: integer("timeout_ms").notNull().default(15000),
    lastTestedAt: text("last_tested_at"),
    lastTestOk: integer("last_test_ok"),
    lastTestMessage: text("last_test_message"),
    createdBy: text("created_by"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("db_connections_workspace_idx").on(table.workspaceId),
    uniqueIndex("db_connections_workspace_name_idx").on(table.workspaceId, table.name),
  ],
);

/** Capability-level allowlist: which test databases a card may query. */
export const capabilityDbConnections = sqliteTable(
  "capability_db_connections",
  {
    capabilityId: text("capability_id")
      .notNull()
      .references(() => capabilities.id, { onDelete: "cascade" }),
    connectionId: text("connection_id")
      .notNull()
      .references(() => dbConnections.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("capability_db_connections_unique").on(table.capabilityId, table.connectionId),
  ],
);

/** Read-only query audit. Stores SQL and metrics, never result rows. */
export const dbQueryAudits = sqliteTable(
  "db_query_audits",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    sessionId: text("session_id"),
    userId: text("user_id"),
    connectionId: text("connection_id").notNull(),
    sqlText: text("sql_text").notNull(),
    status: text("status").notNull(),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms").notNull().default(0),
    rowCount: integer("row_count").notNull().default(0),
    truncated: integer("truncated").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("db_query_audits_workspace_idx").on(table.workspaceId, table.createdAt),
    index("db_query_audits_connection_idx").on(table.connectionId),
    index("db_query_audits_created_idx").on(table.createdAt),
  ],
);

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type AuthSessionRow = typeof authSessions.$inferSelect;
export type AgentSessionRow = typeof agentSessions.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type AgentProfileRow = typeof agentProfiles.$inferSelect;
export type CapabilityRow = typeof capabilities.$inferSelect;
export type PlaybookRow = typeof playbooks.$inferSelect;
export type KnowledgeTaxonomyRow = typeof knowledgeTaxonomy.$inferSelect;
export type UploadRow = typeof uploads.$inferSelect;
export type DbConnectionRow = typeof dbConnections.$inferSelect;
export type CapabilityDbConnectionRow = typeof capabilityDbConnections.$inferSelect;
export type DbQueryAuditRow = typeof dbQueryAudits.$inferSelect;
