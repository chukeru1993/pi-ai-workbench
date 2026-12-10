/**
 * Shared application-layer contracts.
 *
 * These types are deliberately independent of Pi SDK types. Frontend and
 * business services only ever see these shapes; Pi types stay inside the
 * agent-runtime package.
 */

export type SessionStatus = "idle" | "running" | "completed" | "failed" | "interrupted" | "archived";
export type TaskStatus = "pending" | "running" | "completed" | "failed" | "interrupted";
export type TaskKind = "agent_message" | "custom";

export interface WorkspaceInfo {
  id: string;
  name: string;
  createdAt: string;
}

export type UserRole = "admin" | "member";
export type UserStatus = "active" | "disabled";

/** Account info returned to clients. Never contains password material. */
export interface UserInfo {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  mustChangePassword: boolean;
  createdAt: string;
}

export interface AuthMeInfo {
  user: UserInfo;
  teamWorkspaceId: string;
  devMode: boolean;
}

/** Product-layer capability card bound 1:1 to an Agent Profile (M2). */
export interface CapabilityInfo {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  icon: string | null;
  category: string | null;
  profileId: string;
  intro: string | null;
  examples: string[];
  status: "draft" | "published" | "offline";
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** Capability card with its bound profile resolved (API shape). */
export interface CapabilityDetail extends CapabilityInfo {
  profile: AgentProfileInfo | null;
  /** Test database connections this card may query through Agent tools. */
  dbConnectionIds: string[];
}

/** Skill inventory entry (server-maintained files). */
export interface SkillDescriptor {
  name: string;
  description: string;
  /** Stable folder name under resources/skills. */
  folder: string;
  referencedBy: string[];
}

export type PlaybookStatus = "draft" | "pending" | "published" | "rejected" | "offline" | "superseded";

/** Content type; drives which body sections are required. */
export type PlaybookType = "troubleshooting" | "config" | "sop" | "manual";

/** Where an entry came from. Session-distilled entries outrank imports. */
export type PlaybookOrigin = "session" | "dingtalk";

/** Import self-assessment of how complete the converted entry is. */
export type PlaybookConfidence = "high" | "medium" | "low";

/** An image attached to an imported entry. */
export interface KnowledgeImage {
  /** File name inside the entry's image directory. */
  file: string;
  /** Description generated at conversion time (also present inline in bodyMd). */
  caption: string | null;
}

/** Structured draft produced by playbook-distill before review. */
export interface PlaybookDraft {
  title: string;
  symptom?: string | null;
  scope?: string | null;
  rootCause?: string | null;
  steps: string[];
  solution?: string | null;
  commands?: string | null;
  notes?: string | null;
}

/** Attachment reference inside a review evidence package. */
export interface KnowledgeEvidenceUpload {
  id: string;
  filename: string;
  mimeType: string;
  kind: "image" | "text" | "other";
  /**
   * File name inside `data/knowledge/<playbookId>/` once the attachment was copied
   * into the entry's own directory. Entries distilled before this existed only have
   * `id` (served from `/api/uploads/:id/content`).
   */
  file?: string;
}

/** A short, user-side excerpt for reviewer context. Never a full transcript. */
export interface KnowledgeEvidenceMessage {
  role: "user" | "assistant";
  excerpt: string;
}

/** What the reviewer sees: original problem, attachments, AI draft. */
export interface KnowledgeEvidence {
  problemText: string;
  capabilityId?: string | null;
  uploads: KnowledgeEvidenceUpload[];
  keyMessages?: KnowledgeEvidenceMessage[];
  aiDraft?: PlaybookDraft | null;
}

/** A ranked retrieval hit shown to ops for their own judgment. */
export interface KnowledgeSearchHit {
  id: string;
  title: string;
  product: string | null;
  category: string | null;
  symptom: string | null;
  snippet: string;
  score: number;
  matchedFields: string[];
  updatedAt: string;
  version: number;
  /** Content type, so callers can tell a config note from a troubleshooting entry. */
  type: PlaybookType;
  /** `session` entries outrank `dingtalk` imports. */
  origin: PlaybookOrigin;
  /** Reviewer-confirmed metadata (sort boost). */
  metadataVerified: boolean;
  /** Source document title for imports; null for session-distilled entries. */
  sourceTitle: string | null;
}

/** Admin-maintained product/category dictionary entry. */
export interface TaxonomyInfo {
  id: string;
  workspaceId: string;
  type: "product" | "category";
  name: string;
  aliases: string[];
  sortOrder: number;
}

/** 全局同义词组（如 患者↔病人）：组内任一词命中查询即扩展为整组。 */
export interface SynonymGroupInfo {
  id: string;
  workspaceId: string;
  terms: string[];
  updatedAt: string;
}

/** Troubleshooting playbook distilled from a session (M4). */
export interface PlaybookInfo {
  id: string;
  workspaceId: string;
  title: string;
  symptom: string | null;
  scope: string | null;
  rootCause: string | null;
  steps: string[];
  solution: string | null;
  commands: string | null;
  notes: string | null;
  /** Product/business line, filled by the reviewer on publish. */
  product: string | null;
  /** Problem category, filled by the reviewer on publish. */
  category: string | null;
  /** Content type; `manual` is reserved for large handbooks. */
  type: PlaybookType;
  /** `session` = distilled from a conversation; `dingtalk` = imported document. */
  origin: PlaybookOrigin;
  /** Full original markdown with inline image markers (imports only). */
  bodyMd: string | null;
  /** Images referenced by the entry. */
  images: KnowledgeImage[];
  /** Source document link; empty for locally exported files. */
  sourceUrl: string | null;
  /** Source document title (or original file name). */
  sourceTitle: string | null;
  /** Import completeness self-assessment. */
  confidence: PlaybookConfidence | null;
  /** Reviewer confirmed the metadata (sort boost). */
  metadataVerified: boolean;
  /** Handbook parent entry — reserved. */
  parentId: string | null;
  /** Handbook section path — reserved. */
  sectionPath: string | null;
  /** Handbook shared prerequisites — reserved. */
  prerequisite: string | null;
  tags: string[];
  errorCodes: string[];
  version: number;
  supersedesId: string | null;
  supersededBy: string | null;
  evidence: KnowledgeEvidence | null;
  publishedAt: string | null;
  lastVerifiedAt: string | null;
  usageCount: number;
  helpfulCount: number;
  notHelpfulCount: number;
  status: PlaybookStatus;
  createdBy: string | null;
  sourceSessionId: string | null;
  reviewNote: string | null;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A similar published playbook shown to the reviewer before publishing. */
export interface KnowledgeSimilarMatch {
  playbook: PlaybookInfo;
  matchedKeywords: string[];
}

/** Counters returned after an ops member marks a knowledge entry helpful/not. */
export interface KnowledgeFeedbackResult {
  usageCount: number;
  helpfulCount: number;
  notHelpfulCount: number;
}

/** Admin knowledge dashboard metrics. */
export interface KnowledgeStats {
  published: number;
  pending: number;
  stale: number;
  searches: number;
  zeroHitSearches: number;
  hitRate: number;
  feedback: number;
  helpfulRate: number;
  topUnresolved: Array<{ query: string; count: number }>;
}

/** Uploaded attachment owned by a user within a session (M3). */
export interface UploadInfo {
  id: string;
  workspaceId: string;
  userId: string;
  sessionId: string | null;
  filename: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface SessionInfo {
  id: string;
  workspaceId: string;
  userId: string | null;
  capabilityId: string | null;
  name: string | null;
  status: SessionStatus;
  currentModel: string | null;
  agentProfileId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A tool invocation issued by an assistant message (history replay). */
export interface ToolCallInfo {
  id: string;
  name: string;
  args: unknown;
  argumentsError?: string;
}

/** Ordered assistant content used for correct streaming layout. */
export type SessionMessagePart =
  | { type: "text"; text: string }
  | { type: "toolCall"; toolCallId: string };

/** Image attached to a user message (history: data URL; live: upload URL). */
export interface SessionImage {
  mimeType: string;
  /** Empty when the image is too large to inline in history. */
  src: string;
}

export interface SessionMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "system" | "other";
  content: string;
  toolName?: string;
  isError?: boolean;
  timestamp: string;
  /** Tool calls issued by this assistant message, in order. */
  toolCalls?: ToolCallInfo[];
  /** For role="tool": the call this result belongs to. */
  toolCallId?: string;
  /** For role="tool": execution duration reported by Pi. */
  durationMs?: number;
  /** Ordered assistant content: text chunks and tool calls interleaved. */
  parts?: SessionMessagePart[];
  /** User message attachments (images). */
  images?: SessionImage[];
}

/** Extension metadata discovered from resources/extensions/*\/extension.json. */
export interface ExtensionDescriptor {
  name: string;
  version: string;
  description: string;
  /** Entry file relative to the extension directory. */
  entry: string;
  /** Absolute path to the extension directory (server-side only). */
  path: string;
  /** Per-workspace enabled state, from extension_configs. */
  enabled: boolean;
  defaultEnabled: boolean;
}

export interface TaskInfo {
  id: string;
  workspaceId: string;
  sessionId: string | null;
  kind: TaskKind;
  status: TaskStatus;
  input: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelOption {
  provider: string;
  modelId: string;
  label: string;
}

export interface AgentProfileInfo {
  id: string;
  name: string;
  description: string | null;
  modelProvider: string | null;
  modelId: string | null;
  tools: string[];
  skills: string[];
  systemPrompt: string | null;
}

export interface ResourceInfo {
  name: string;
  description: string;
  enabled: boolean;
  source: "builtin" | "extension" | "skill" | "mcp";
}

/** Grouping used by the tool whitelist editor. */
export type ToolGroup = "read" | "write" | "custom";

/** One day of the member stats trend. */
export interface MemberStatsDay {
  /** `YYYY-MM-DD`. */
  date: string;
  sessions: number;
  knowledge: number;
}

/** 个人统计（工作台「统计查询」）：只统计当前用户自己发起的数据。 */
export interface MemberStats {
  range: { from: string; to: string; days: number };
  overview: {
    sessions: number;
    activeDays: number;
    taskRuns: number;
    knowledgeSubmitted: number;
    knowledgePublished: number;
  };
  dailyTrend: MemberStatsDay[];
  byCapability: Array<{ capabilityId: string | null; name: string; count: number }>;
  statusBreakdown: Array<{ status: string; count: number }>;
  knowledgeByStatus: Record<string, number>;
}

/**
 * One entry of the tool catalog served by the backend. The web UI renders exactly
 * this list, so a tool can never be callable without being maintainable on the card.
 */
export interface ToolCatalogEntry {
  name: string;
  group: ToolGroup;
  description: string;
}

export type DbConnectionKind = "sqlserver" | "oracle";

/** SQL Server TLS switches. Oracle rows keep both false. */
export interface DbConnectionOptions {
  encrypt: boolean;
  trustServerCertificate: boolean;
}

/** Admin-facing connection view. Password material never leaves the server. */
export interface DbConnectionInfo {
  id: string;
  workspaceId: string;
  name: string;
  kind: DbConnectionKind;
  host: string;
  port: number;
  databaseName: string;
  username: string;
  options: DbConnectionOptions;
  environment: "test";
  enabled: boolean;
  maxRows: number;
  timeoutMs: number;
  hasPassword: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DbConnectionTestResult {
  ok: boolean;
  durationMs: number;
  version: string | null;
  database: string | null;
  message: string | null;
}

export type DbQueryAuditStatus = "ok" | "rejected" | "timeout" | "db_error";

/** One read-only query audit row. Never contains result data. */
export interface DbQueryAuditInfo {
  id: string;
  workspaceId: string;
  sessionId: string | null;
  userId: string | null;
  connectionId: string;
  sqlText: string;
  status: DbQueryAuditStatus;
  errorCode: string | null;
  durationMs: number;
  rowCount: number;
  truncated: boolean;
  createdAt: string;
  /** Filled by the admin API for display; null when the connection was deleted. */
  connectionName?: string | null;
  /** Filled by the admin API for display. */
  userDisplayName?: string | null;
}

export interface AuditLogInfo {
  id: string;
  workspaceId: string;
  userId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  detail: string | null;
  createdAt: string;
}

/** Application-layer events. Pi SDK event names never appear here. */
export type AppAgentEvent =
  | { type: "agent_started"; sessionId: string; workspaceId: string; runId: string; timestamp: string }
  | {
      type: "agent_completed";
      sessionId: string;
      workspaceId: string;
      runId: string;
      timestamp: string;
      aborted: boolean;
    }
  | { type: "agent_error"; sessionId: string; workspaceId: string; runId: string; timestamp: string; message: string }
  | {
      type: "text_delta";
      sessionId: string;
      workspaceId: string;
      runId: string;
      timestamp: string;
      delta: string;
    }
  | {
      type: "tool_call_started";
      sessionId: string;
      workspaceId: string;
      runId: string;
      timestamp: string;
      toolCallId: string;
      toolName: string;
      args: unknown;
    }
  | {
      type: "tool_call_completed";
      sessionId: string;
      workspaceId: string;
      runId: string;
      timestamp: string;
      toolCallId: string;
      toolName: string;
      result: unknown;
      durationMs?: number;
    }
  | {
      type: "tool_call_failed";
      sessionId: string;
      workspaceId: string;
      runId: string;
      timestamp: string;
      toolCallId: string;
      toolName: string;
      message: string;
    }
  | { type: "session_updated"; sessionId: string; workspaceId: string; timestamp: string }
  | {
      type: "execution_interrupted";
      sessionId: string;
      workspaceId: string;
      runId: string;
      timestamp: string;
    };

export interface CreateSessionInput {
  workspaceId: string;
  /** Isolated working directory for this workspace. */
  cwd: string;
  name?: string;
  agentProfileId?: string;
}

export interface SendMessageInput {
  sessionId: string;
  text: string;
  taskId?: string;
}

export interface SendMessageResult {
  taskId: string;
  queued: boolean;
}

/** 知识条目 Markdown 解析/序列化（导入器与后台编辑器共用）。 */
export * from "./knowledge-md.ts";
