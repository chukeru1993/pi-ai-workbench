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
}

/** Read-only skill inventory entry (server-maintained files). */
export interface SkillDescriptor {
  name: string;
  description: string;
  dir: string;
  referencedBy: string[];
}

export type PlaybookStatus = "draft" | "pending" | "published" | "rejected" | "offline" | "superseded";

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
