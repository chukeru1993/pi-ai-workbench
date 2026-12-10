"use client";

import type {
  AgentProfileInfo, AppAgentEvent, AuthMeInfo, CapabilityDetail, ExtensionDescriptor, SessionInfo,
  SkillDescriptor, TaskInfo, UploadInfo, UserInfo, WorkspaceInfo, SessionMessage, PlaybookInfo,
  KnowledgeEvidence, KnowledgeFeedbackResult, KnowledgeSearchHit, KnowledgeSimilarMatch,
  KnowledgeStats, TaxonomyInfo, SynonymGroupInfo, ToolCatalogEntry, MemberStats, AuditLogInfo,
  DbConnectionInfo, DbConnectionTestResult, DbQueryAuditInfo,
} from "@workbench/shared";

export interface OrphanItemView {
  path: string;
  displayPath: string;
  sizeBytes: number;
  files: number;
}

export interface OrphanReport {
  sessionFiles: OrphanItemView[];
  workspaceDirs: OrphanItemView[];
  uploadDirs: OrphanItemView[];
  danglingUploadRows: number;
  danglingFeedbackRows: number;
}

export interface BackupPartStats {
  files: number;
  sizeBytes: number;
}

export interface BackupEntryView {
  name: string;
  createdAt: string;
  sizeBytes: number;
  databaseSizeBytes: number;
  parts: Record<string, BackupPartStats>;
}

export interface AuditQueryResult {
  items: AuditLogInfo[];
  total: number;
}

export interface CleanupResult {
  deletedFiles: number;
  deletedDirs: number;
  freedBytes: number;
  danglingUploadRows: number;
  danglingFeedbackRows: number;
}

/** Active workspace: dev default until /auth/me resolves the principal's workspace. */
let WORKSPACE_ID = process.env.NEXT_PUBLIC_WORKSPACE_ID ?? "default";

export function setActiveWorkspace(id: string): void {
  WORKSPACE_ID = id;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export interface CapabilityInput {
  name: string;
  description?: string | null;
  icon?: string | null;
  category?: string | null;
  intro?: string | null;
  examples?: string[];
  sortOrder?: number;
  dbConnectionIds?: string[];
  profile?: {
    modelProvider?: string | null;
    modelId?: string | null;
    tools?: string[];
    skills?: string[];
    systemPrompt?: string | null;
  };
}

export interface DbConnectionInput {
  name: string;
  kind: "sqlserver" | "oracle";
  host: string;
  port?: number;
  databaseName: string;
  username: string;
  /** Create requires it; update treats empty as "keep current". */
  password?: string;
  options?: { encrypt: boolean; trustServerCertificate: boolean };
  enabled?: boolean;
  maxRows?: number;
  timeoutMs?: number;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  // Fastify rejects an empty body when Content-Type is application/json.
  // Only set it when we actually send a body.
  const headers: Record<string, string> = {
    "x-workspace-id": WORKSPACE_ID,
    ...(init?.headers as Record<string, string> | undefined ?? {}),
  };
  if (init?.body != null) headers["Content-Type"] = "application/json";
  const response = await fetch(`/api${path}`, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError((payload as { error?: string }).error ?? `HTTP ${response.status}`, response.status);
  return payload as T;
}

export interface PlaybookInput {
  title: string;
  symptom?: string | null;
  scope?: string | null;
  rootCause?: string | null;
  steps?: string[];
  solution?: string | null;
  commands?: string | null;
  notes?: string | null;
}

export const apiClient = {
  auth: {
    me: () => api<AuthMeInfo>("/auth/me"),
    login: (username: string, password: string) =>
      api<{ user: UserInfo; teamWorkspaceId: string; devMode: boolean }>("/auth/login", {
        method: "POST", body: JSON.stringify({ username, password }),
      }),
    logout: () => api<{ ok: boolean }>("/auth/logout", { method: "POST", body: "{}" }),
    changePassword: (oldPassword: string, newPassword: string) =>
      api<{ mustChangePassword: boolean }>("/auth/change-password", {
        method: "POST", body: JSON.stringify({ oldPassword, newPassword }),
      }),
  },
  admin: {
    maintenance: {
      /** Orphan report; safe to call repeatedly — it never deletes anything. */
      scan: () => api<OrphanReport>("/admin/maintenance/orphans"),
      clean: () =>
        api<CleanupResult>("/admin/maintenance/orphans/clean", { method: "POST" }),
      backups: () => api<BackupEntryView[]>("/admin/maintenance/backups"),
      createBackup: () =>
        api<BackupEntryView>("/admin/maintenance/backups", { method: "POST" }),
    },
    users: () => api<UserInfo[]>("/admin/users"),
    createUser: (input: { username: string; displayName: string; role?: string; password?: string }) =>
      api<{ user: UserInfo; initialPassword?: string }>("/admin/users", {
        method: "POST", body: JSON.stringify(input),
      }),
    updateUser: (id: string, patch: { displayName?: string; role?: string; status?: string; password?: string }) =>
      api<{ user: UserInfo; initialPassword?: string }>(`/admin/users/${id}`, {
        method: "PATCH", body: JSON.stringify(patch),
      }),
    capabilities: () => api<CapabilityDetail[]>("/admin/capabilities"),
    createCapability: (input: CapabilityInput) =>
      api<CapabilityDetail>("/admin/capabilities", { method: "POST", body: JSON.stringify(input) }),
    updateCapability: (id: string, input: CapabilityInput) =>
      api<CapabilityDetail>(`/admin/capabilities/${id}`, { method: "PUT", body: JSON.stringify(input) }),
    setCapabilityStatus: (id: string, status: "published" | "offline" | "draft") =>
      api<CapabilityDetail>(`/admin/capabilities/${id}/status`, { method: "POST", body: JSON.stringify({ status }) }),
    deleteCapability: (id: string) =>
      api<{ deleted: boolean }>(`/admin/capabilities/${id}`, { method: "DELETE" }),
    dbConnections: () => api<DbConnectionInfo[]>("/admin/db-connections"),
    createDbConnection: (input: DbConnectionInput) =>
      api<DbConnectionInfo>("/admin/db-connections", { method: "POST", body: JSON.stringify(input) }),
    updateDbConnection: (id: string, input: Partial<DbConnectionInput>) =>
      api<DbConnectionInfo>(`/admin/db-connections/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteDbConnection: (id: string) =>
      api<{ deleted: boolean }>(`/admin/db-connections/${id}`, { method: "DELETE" }),
    testDbConnection: (id: string) =>
      api<DbConnectionTestResult>(`/admin/db-connections/${id}/test`, { method: "POST" }),
    dbQueryAudits: (filters: {
      connectionId?: string;
      userId?: string;
      status?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    }) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined && value !== "") params.set(key, String(value));
      }
      return api<{ items: DbQueryAuditInfo[]; total: number }>(
        `/admin/db-query-audits?${params.toString()}`,
      );
    },
    skills: () => api<SkillDescriptor[]>("/admin/skills"),
    skillFile: (folder: string) =>
      api<{ folder: string; name: string; content: string }>(`/admin/skills/${encodeURIComponent(folder)}/file`),
    createSkill: (content: string) =>
      api<{ folder: string; name: string }>("/admin/skills", {
        method: "POST",
        body: JSON.stringify({ content }),
      }),
    updateSkill: (folder: string, content: string) =>
      api<{ folder: string; name: string }>(`/admin/skills/${encodeURIComponent(folder)}/file`, {
        method: "PUT",
        body: JSON.stringify({ content }),
      }),
    playbooks: (status?: string) => api<PlaybookInfo[]>(`/admin/playbooks${status ? `?status=${status}` : ""}`),
    searchPlaybooks: (input: { q: string; limit?: number }) => {
      const params = new URLSearchParams();
      params.set("q", input.q);
      if (input.limit !== undefined) params.set("limit", String(input.limit));
      return api<{ hits: KnowledgeSearchHit[]; total: number }>(
        `/admin/playbooks/search-page?${params.toString()}`,
      );
    },
    updatePlaybook: (id: string, input: PlaybookInput) =>
      api<PlaybookInfo>(`/admin/playbooks/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    /** Correct classification metadata (any status) and/or mark it human-verified. */
    updatePlaybookMetadata: (
      id: string,
      input: {
        product?: string;
        category?: string;
        tags?: string[];
        errorCodes?: string[];
        type?: string;
        confidence?: string;
        metadataVerified?: boolean;
      },
    ) => api<PlaybookInfo>(`/admin/playbooks/${id}/metadata`, { method: "PATCH", body: JSON.stringify(input) }),
    reviewPlaybook: (id: string, action: "approve" | "reject" | "offline", note?: string) =>
      api<PlaybookInfo>(`/admin/playbooks/${id}/review`, { method: "POST", body: JSON.stringify({ action, note }) }),
    similarPlaybooks: (id: string) =>
      api<KnowledgeSimilarMatch[]>(`/admin/playbooks/${id}/similar`),
    publishPlaybook: (id: string, input: {
      mode: "new" | "replace";
      supersedesId?: string | null;
      product: string;
      category: string;
      tags?: string[];
      errorCodes?: string[];
      note?: string;
    }) =>
      api<PlaybookInfo>(`/admin/playbooks/${id}/review`, {
        method: "POST",
        body: JSON.stringify({ action: "approve", ...input }),
      }),
    /** 整篇 Markdown（仅导入条目）：编辑器打开时拉取。 */
    playbookSource: (id: string) =>
      api<{ id: string; markdown: string; updatedAt: string }>(`/admin/playbooks/${id}/source`),
    /** 保存整篇 Markdown：解析校验通过后回写全部字段与检索索引。 */
    savePlaybookSource: (id: string, markdown: string) =>
      api<PlaybookInfo>(`/admin/playbooks/${id}/source`, { method: "PUT", body: JSON.stringify({ markdown }) }),
    /** 补图：base64 → 落盘 data/knowledge/<id>/ → 追加图片清单。 */
    uploadPlaybookImage: (id: string, fileName: string, data: string) =>
      api<{ file: string; sizeBytes: number }>(`/admin/playbooks/${id}/images`, {
        method: "POST",
        body: JSON.stringify({ fileName, data }),
      }),
    stalePlaybooks: () => api<PlaybookInfo[]>("/admin/playbooks/stale"),
    verifyPlaybook: (id: string) =>
      api<PlaybookInfo>(`/admin/playbooks/${id}/verify`, { method: "POST", body: "{}" }),
    knowledgeStats: () => api<KnowledgeStats>("/admin/knowledge/stats"),
    taxonomy: (type?: "product" | "category") =>
      api<TaxonomyInfo[]>(`/admin/taxonomy${type ? `?type=${type}` : ""}`),
    createTaxonomy: (input: { type: "product" | "category"; name: string; aliases?: string[]; sortOrder?: number }) =>
      api<TaxonomyInfo>("/admin/taxonomy", { method: "POST", body: JSON.stringify(input) }),
    updateTaxonomy: (id: string, input: { name?: string; aliases?: string[]; sortOrder?: number }) =>
      api<TaxonomyInfo>(`/admin/taxonomy/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteTaxonomy: (id: string) =>
      api<{ deleted: boolean; id: string }>(`/admin/taxonomy/${id}`, { method: "DELETE" }),
    synonyms: () => api<SynonymGroupInfo[]>("/admin/taxonomy/synonyms"),
    createSynonym: (terms: string[]) =>
      api<SynonymGroupInfo>("/admin/taxonomy/synonyms", { method: "POST", body: JSON.stringify({ terms }) }),
    updateSynonym: (id: string, terms: string[]) =>
      api<SynonymGroupInfo>(`/admin/taxonomy/synonyms/${id}`, { method: "PATCH", body: JSON.stringify({ terms }) }),
    deleteSynonym: (id: string) =>
      api<{ deleted: boolean; id: string }>(`/admin/taxonomy/synonyms/${id}`, { method: "DELETE" }),
  },
  playbooks: {
    create: (sessionId: string, input: PlaybookInput, evidence?: KnowledgeEvidence) =>
      api<PlaybookInfo>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/playbooks`, {
        method: "POST",
        body: JSON.stringify({ ...input, ...(evidence ? { evidence } : {}) }),
      }),
    mine: () => api<PlaybookInfo[]>("/playbooks/mine"),
    search: (q: string, product?: string, category?: string) => {
      const params = new URLSearchParams({ q });
      if (product) params.set("product", product);
      if (category) params.set("category", category);
      return api<KnowledgeSearchHit[]>(`/playbooks/search?${params.toString()}`);
    },
    /** Paged search for the knowledge UI (returns the total for pagination). */
    searchPage: (input: {
      q?: string;
      product?: string;
      category?: string;
      type?: string;
      limit?: number;
      offset?: number;
    }) => {
      const params = new URLSearchParams();
      if (input.q) params.set("q", input.q);
      if (input.product) params.set("product", input.product);
      if (input.category) params.set("category", input.category);
      if (input.type) params.set("type", input.type);
      if (input.limit !== undefined) params.set("limit", String(input.limit));
      if (input.offset !== undefined) params.set("offset", String(input.offset));
      return api<{ hits: KnowledgeSearchHit[]; total: number }>(`/playbooks/search-page?${params.toString()}`);
    },
    get: (id: string) => api<PlaybookInfo>(`/playbooks/${id}`),
    related: (id: string) => api<KnowledgeSearchHit[]>(`/playbooks/${id}/related`),
    update: (id: string, input: PlaybookInput) =>
      api<PlaybookInfo>(`/playbooks/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    feedback: (id: string, helpful: boolean, query?: string) =>
      api<KnowledgeFeedbackResult>(`/playbooks/${id}/feedback`, {
        method: "POST",
        body: JSON.stringify({ helpful, ...(query ? { query } : {}) }),
      }),
  },
  taxonomy: () => api<TaxonomyInfo[]>("/taxonomy"),
  capabilities: () => api<CapabilityDetail[]>("/capabilities"),
  capability: (id: string) => api<CapabilityDetail>(`/capabilities/${id}`),
  session: (sessionId: string) => api<SessionInfo>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}`),
  health: () => api<{ ok: boolean; tools: string[] }>("/health"),
  /** Catalog of tools the runtime can register; the allowlist editor renders this. */
  toolCatalog: () => api<ToolCatalogEntry[]>("/tools/catalog"),
  credentials: () => api<{ providers: string[] }>("/credentials"),
  refreshCredentials: () =>
    api<{ reloaded: string[] }>("/credentials/refresh", { method: "POST", body: "{}" }),
  setCredential: (provider: string, key: string) =>
    api<{ provider: string; configured: boolean }>(`/credentials/${encodeURIComponent(provider)}`, {
      method: "PUT",
      body: JSON.stringify({ key }),
    }),
  workspaces: () => api<WorkspaceInfo[]>("/workspaces"),
  sessions: () => api<SessionInfo[]>(`/workspaces/${WORKSPACE_ID}/sessions`),
  tasks: () => api<TaskInfo[]>(`/workspaces/${WORKSPACE_ID}/tasks`),
  taskDetail: (taskId: string) => api<TaskInfo & { execution: SessionMessage[] }>(`/workspaces/${WORKSPACE_ID}/tasks/${taskId}`),
  settings: () => api<Record<string, unknown>>(`/workspaces/${WORKSPACE_ID}/settings`),
  /** 个人统计（统计查询页）：days 为时间范围天数。 */
  memberStats: (days: number) =>
    api<MemberStats>(`/workspaces/${WORKSPACE_ID}/mystats?days=${days}`),
  /** 审计查询（管理端）：action 为前缀匹配。 */
  auditLogs: (filters: { userId?: string; action?: string; resourceType?: string; from?: string; to?: string; limit?: number; offset?: number }) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    return api<AuditQueryResult>(`/workspaces/${WORKSPACE_ID}/audit?${params.toString()}`);
  },
  profiles: () =>
    api<{ profiles: AgentProfileInfo[] }>(`/workspaces/${WORKSPACE_ID}/settings`).then((s) => s.profiles),
  updateProfile: (id: string, input: {
    name: string;
    modelProvider: string | null;
    modelId: string | null;
    tools: string[];
    skills: string[];
    systemPrompt?: string | null;
  }) => api<AgentProfileInfo>(`/workspaces/${WORKSPACE_ID}/profiles/${id}`, {
    method: "PUT", body: JSON.stringify(input),
  }),
  extensions: () => api<ExtensionDescriptor[]>(`/workspaces/${WORKSPACE_ID}/extensions`),
  toggleExtension: (name: string, enabled: boolean) =>
    api<{ name: string; enabled: boolean }>(`/workspaces/${WORKSPACE_ID}/extensions/${name}/enabled`, {
      method: "POST", body: JSON.stringify({ enabled }),
    }),
  createSession: (profileId?: string, capabilityId?: string) =>
    api<SessionInfo>(`/workspaces/${WORKSPACE_ID}/sessions`, {
      method: "POST",
      body: JSON.stringify({
        ...(profileId ? { agentProfileId: profileId } : {}),
        ...(capabilityId ? { capabilityId } : {}),
      }),
    }),
  renameSession: (sessionId: string, name: string) =>
    api<SessionInfo>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}`, {
      method: "PATCH", body: JSON.stringify({ name }),
    }),
  deleteSession: (sessionId: string, hard = true) =>
    api<{ deleted?: boolean; status?: string }>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}${hard ? "?hard=true" : ""}`, {
      method: "DELETE",
    }),
  history: (sessionId: string) => api<SessionMessage[]>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/history`),
  send: (sessionId: string, text: string, uploadIds?: string[]) =>
    api<{ taskId: string; queued: boolean }>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/messages`, {
      method: "POST",
      body: JSON.stringify({ text, ...(uploadIds?.length ? { uploadIds } : {}) }),
    }),
  upload: (sessionId: string, file: File) =>
    new Promise<UploadInfo>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
      reader.onload = () => {
        const dataUrl = String(reader.result);
        const dataBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
        api<UploadInfo>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/uploads`, {
          method: "POST",
          body: JSON.stringify({ filename: file.name, mimeType: file.type, dataBase64 }),
        }).then(resolve, reject);
      };
      reader.readAsDataURL(file);
    }),
  uploads: (sessionId: string) => api<UploadInfo[]>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/uploads`),
  uploadContentUrl: (id: string) => `/api/uploads/${id}/content`,
  /** Image attached to an imported knowledge entry. */
  knowledgeImageUrl: (playbookId: string, file: string) =>
    `/api/knowledge/${playbookId}/images/${encodeURIComponent(file)}`,
  interrupt: (sessionId: string) =>
    api<{ interrupted: boolean }>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/interrupt`, { method: "POST", body: "{}" }),
  steer: (sessionId: string, text: string) =>
    api<{ disposition: "queued" | "handled" }>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/steer`, {
      method: "POST", body: JSON.stringify({ text }),
    }),
  thinkingLevel: (sessionId: string) =>
    api<{ level: string; available: string[] }>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/thinking-level`),
  setThinkingLevel: (sessionId: string, level: string) =>
    api<{ level: string; available: string[] }>(`/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/thinking-level`, {
      method: "POST", body: JSON.stringify({ level }),
    }),
};

export function subscribeEvents(
  sessionId: string,
  onEvent: (event: AppAgentEvent) => void,
  onConnectionError?: () => void,
): () => void {
  const source = new EventSource(`/api/workspaces/${WORKSPACE_ID}/sessions/${sessionId}/events`);
  source.onerror = () => onConnectionError?.();
  const handlers: Array<[string, (event: MessageEvent) => void]> = [];
  const types = [
    "agent_started", "agent_completed", "agent_error", "text_delta",
    "tool_call_started", "tool_call_completed", "tool_call_failed",
    "session_updated", "execution_interrupted",
  ];
  for (const type of types) {
    const handler = (event: MessageEvent) => {
      try {
        onEvent(JSON.parse(event.data) as AppAgentEvent);
      } catch (error) {
        console.error("SSE parse error", error);
      }
    };
    source.addEventListener(type, handler as EventListener);
    handlers.push([type, handler as (event: MessageEvent) => void]);
  }
  return () => {
    for (const [type, handler] of handlers) source.removeEventListener(type, handler as EventListener);
    source.close();
  };
}
