import { and, count, desc, eq, gte, like, lt, lte, sql } from "drizzle-orm";
import type { WorkbenchDatabase } from "./client.ts";
import {
  agentProfiles,
  agentSessions,
  auditLogs,
  authSessions,
  capabilities,
  capabilityDbConnections,
  dbConnections,
  dbQueryAudits,
  extensionConfigs,
  knowledgeFeedback,
  knowledgeSearchEvents,
  knowledgeSynonyms,
  knowledgeTaxonomy,
  playbooks,
  tasks,
  uploads,
  users,
  workspaces,
  type AgentProfileRow,
  type AgentSessionRow,
  type AuthSessionRow,
  type CapabilityRow,
  type DbConnectionRow,
  type KnowledgeTaxonomyRow,
  type PlaybookRow,
  type TaskRow,
  type UserRow,
} from "./schema.ts";
import type {
  AgentProfileInfo,
  AuditLogInfo,
  CapabilityInfo,
  DbConnectionInfo,
  DbConnectionKind,
  DbConnectionOptions,
  DbQueryAuditInfo,
  KnowledgeEvidence,
  KnowledgeFeedbackResult,
  KnowledgeImage,
  KnowledgeSearchHit,
  KnowledgeStats,
  PlaybookInfo,
  ResourceInfo,
  SessionInfo,
  SessionMessage,
  SessionStatus,
  SynonymGroupInfo,
  TaskInfo,
  TaskStatus,
  TaxonomyInfo,
  UserInfo,
  UploadInfo,
  UserRole,
  UserStatus,
  WorkspaceInfo,
} from "@workbench/shared";

const now = () => new Date().toISOString();

/**
 * Knowledge ranking knobs. Session-distilled entries went through review, so
 * DingTalk imports are demoted (both in the SQL window and the final JS sort);
 * entries whose metadata a human confirmed get a small boost back.
 */
const IMPORT_RANK_PENALTY = 0.6;
const IMPORT_SCORE_FACTOR = 0.85;
const VERIFIED_SCORE_BOOST = 1.1;

/**
 * Upper bound on rows pulled from SQL before paging. Ranking happens in JS
 * (toSearchHits), so the window has to be wide enough that the real top-N is
 * inside it; 500 covers the few-hundred-entry library this tool targets.
 */
const CANDIDATE_LIMIT = 500;

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

/** State conflict (e.g. publishing over an already superseded entry). */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

/** Every lookup is scoped by workspaceId — no cross-workspace reads are possible here. */
function normalizeSynonymTerms(terms: string[]): string[] {
  const cleaned = [...new Set(terms.map((term) => String(term).trim()).filter(Boolean))];
  if (cleaned.length < 2) throw new Error("同义词组至少需要 2 个不同的词");
  return cleaned;
}


export class Repository {
  constructor(private readonly w: WorkbenchDatabase) {}

  createWorkspace(id: string, name: string): WorkspaceInfo {
    const row = { id, name, createdAt: now() };
    this.w.db.insert(workspaces).values(row).run();
    return row;
  }

  getWorkspace(id: string): WorkspaceInfo | null {
    const found = this.w.db.select().from(workspaces).where(eq(workspaces.id, id)).get();
    return found ?? null;
  }

  listWorkspaces(): WorkspaceInfo[] {
    return this.w.db.select().from(workspaces).all();
  }

  ensureDefaultWorkspace(id: string, name: string): WorkspaceInfo {
    const existing = this.getWorkspace(id);
    return existing ?? this.createWorkspace(id, name);
  }

  createUserAccount(input: {
    id?: string;
    username: string;
    displayName: string;
    passwordHash: string;
    role?: UserRole;
    mustChangePassword?: boolean;
  }): UserInfo {
    const row = {
      id: input.id ?? crypto.randomUUID(),
      username: input.username,
      displayName: input.displayName,
      passwordHash: input.passwordHash,
      role: input.role ?? ("member" as UserRole),
      status: "active" as UserStatus,
      mustChangePassword: input.mustChangePassword ? 1 : 0,
      createdAt: now(),
    };
    this.w.db.insert(users).values(row).run();
    return toUserInfo(row);
  }

  getUserByUsername(username: string): UserRow | null {
    return this.w.db.select().from(users).where(eq(users.username, username)).get() ?? null;
  }

  getUserById(id: string): UserRow | null {
    return this.w.db.select().from(users).where(eq(users.id, id)).get() ?? null;
  }

  listUsers(): UserInfo[] {
    return this.w.db.select().from(users).orderBy(desc(users.createdAt)).all().map(toUserInfo);
  }

  countAdmins(): number {
    return this.w.db.select().from(users).where(and(eq(users.role, "admin"), eq(users.status, "active"))).all().length;
  }

  updateUser(
    id: string,
    patch: Partial<Pick<UserRow, "displayName" | "role" | "status" | "passwordHash" | "mustChangePassword">>,
  ): UserInfo {
    const existing = this.getUserById(id);
    if (!existing) throw new NotFoundError(`User ${id} not found`);
    this.w.db.update(users).set(patch).where(eq(users.id, id)).run();
    return toUserInfo(this.getUserById(id)!);
  }

  createAuthSession(input: { tokenHash: string; userId: string; expiresAt: string }): void {
    this.w.db
      .insert(authSessions)
      .values({ tokenHash: input.tokenHash, userId: input.userId, createdAt: now(), expiresAt: input.expiresAt })
      .run();
  }

  getAuthSession(tokenHash: string): AuthSessionRow | null {
    return this.w.db.select().from(authSessions).where(eq(authSessions.tokenHash, tokenHash)).get() ?? null;
  }

  deleteAuthSession(tokenHash: string): void {
    this.w.db.delete(authSessions).where(eq(authSessions.tokenHash, tokenHash)).run();
  }

  deleteUserAuthSessions(userId: string): void {
    this.w.db.delete(authSessions).where(eq(authSessions.userId, userId)).run();
  }

  deleteExpiredAuthSessions(): void {
    this.w.sqlite.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now());
  }

  listSessions(workspaceId: string, userId?: string): SessionInfo[] {
    const conditions = [eq(agentSessions.workspaceId, workspaceId)];
    // Team mode: members see only their own sessions; admins call without userId.
    if (userId) conditions.push(eq(agentSessions.userId, userId));
    return this.w.db
      .select()
      .from(agentSessions)
      .where(and(...conditions))
      .orderBy(desc(agentSessions.updatedAt))
      .all()
      .map(toSessionInfo);
  }

  getSession(workspaceId: string, sessionId: string): SessionInfo {
    const row = this.w.db
      .select()
      .from(agentSessions)
      .where(and(eq(agentSessions.workspaceId, workspaceId), eq(agentSessions.id, sessionId)))
      .get();
    if (!row) throw new NotFoundError(`Session ${sessionId} not found in workspace ${workspaceId}`);
    return toSessionInfo(row);
  }

  getSessionRow(workspaceId: string, sessionId: string): AgentSessionRow {
    this.getSession(workspaceId, sessionId);
    return this.w.db
      .select()
      .from(agentSessions)
      .where(and(eq(agentSessions.workspaceId, workspaceId), eq(agentSessions.id, sessionId)))
      .get()!;
  }

  createSession(input: {
    id: string;
    workspaceId: string;
    userId?: string | null;
    capabilityId?: string | null;
    name?: string | null;
    cwd: string;
    agentProfileId?: string | null;
  }): SessionInfo {
    const timestamp = now();
    const row = {
      id: input.id,
      workspaceId: input.workspaceId,
      userId: input.userId ?? null,
      capabilityId: input.capabilityId ?? null,
      name: input.name ?? null,
      status: "idle" as SessionStatus,
      currentModel: null,
      agentProfileId: input.agentProfileId ?? null,
      sessionFile: null,
      cwd: input.cwd,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.w.db.insert(agentSessions).values(row).run();
    return toSessionInfo(row);
  }

  updateSession(
    workspaceId: string,
    sessionId: string,
    patch: Partial<Pick<AgentSessionRow, "status" | "currentModel" | "sessionFile" | "name" | "cwd">>,
  ): SessionInfo {
    this.getSession(workspaceId, sessionId);
    this.w.db
      .update(agentSessions)
      .set({ ...patch, updatedAt: now() })
      .where(and(eq(agentSessions.workspaceId, workspaceId), eq(agentSessions.id, sessionId)))
      .run();
    return this.getSession(workspaceId, sessionId);
  }

  archiveSession(workspaceId: string, sessionId: string): SessionInfo {
    return this.updateSession(workspaceId, sessionId, { status: "archived" });
  }

  /** Hard delete: removes tasks, upload rows, knowledge feedback, audit rows and the session row. */
  deleteSession(workspaceId: string, sessionId: string): void {
    this.getSession(workspaceId, sessionId);
    this.w.db.transaction((tx) => {
      tx.delete(tasks).where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.sessionId, sessionId))).run();
      tx
        .delete(uploads)
        .where(and(eq(uploads.workspaceId, workspaceId), eq(uploads.sessionId, sessionId)))
        .run();
      tx
        .delete(knowledgeFeedback)
        .where(and(eq(knowledgeFeedback.workspaceId, workspaceId), eq(knowledgeFeedback.sessionId, sessionId)))
        .run();
      tx.delete(auditLogs).where(and(eq(auditLogs.workspaceId, workspaceId), eq(auditLogs.resourceId, sessionId))).run();
      tx
        .delete(agentSessions)
        .where(and(eq(agentSessions.workspaceId, workspaceId), eq(agentSessions.id, sessionId)))
        .run();
    });
  }

  listTasks(workspaceId: string, sessionId?: string): TaskInfo[] {
    const conditions = [eq(tasks.workspaceId, workspaceId)];
    if (sessionId) conditions.push(eq(tasks.sessionId, sessionId));
    return this.w.db
      .select()
      .from(tasks)
      .where(and(...conditions))
      .orderBy(desc(tasks.updatedAt))
      .all()
      .map(toTaskInfo);
  }

  getTask(workspaceId: string, taskId: string): TaskInfo {
    const row = this.w.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.id, taskId)))
      .get();
    if (!row) throw new NotFoundError(`Task ${taskId} not found in workspace ${workspaceId}`);
    return toTaskInfo(row);
  }

  createTask(input: {
    id: string;
    workspaceId: string;
    sessionId: string | null;
    kind: string;
    input: string;
  }): TaskInfo {
    const timestamp = now();
    const row = {
      id: input.id,
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      kind: input.kind,
      status: "pending" as TaskStatus,
      input: input.input,
      error: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.w.db.insert(tasks).values(row).run();
    return toTaskInfo(row);
  }

  updateTask(workspaceId: string, taskId: string, status: TaskStatus, error?: string | null): TaskInfo {
    this.getTask(workspaceId, taskId);
    this.w.db
      .update(tasks)
      .set({ status, error: error ?? null, updatedAt: now() })
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.id, taskId)))
      .run();
    return this.getTask(workspaceId, taskId);
  }

  listAgentProfiles(workspaceId: string): AgentProfileInfo[] {
    return this.w.db
      .select()
      .from(agentProfiles)
      .where(eq(agentProfiles.workspaceId, workspaceId))
      .all()
      .map(toAgentProfileInfo);
  }

  getAgentProfile(workspaceId: string, profileId: string): AgentProfileInfo | null {
    const row = this.w.db
      .select()
      .from(agentProfiles)
      .where(and(eq(agentProfiles.workspaceId, workspaceId), eq(agentProfiles.id, profileId)))
      .get();
    return row ? toAgentProfileInfo(row) : null;
  }

  upsertAgentProfile(input: {
    id: string;
    workspaceId: string;
    name: string;
    modelProvider?: string | null;
    modelId?: string | null;
    tools?: string[];
    skills?: string[];
    systemPrompt?: string | null;
  }): AgentProfileInfo {
    this.w.db
      .insert(agentProfiles)
      .values({
        id: input.id,
        workspaceId: input.workspaceId,
        name: input.name,
        description: null,
        modelProvider: input.modelProvider ?? null,
        modelId: input.modelId ?? null,
        toolsJson: JSON.stringify(input.tools ?? []),
        skillsJson: JSON.stringify(input.skills ?? []),
        systemPrompt: input.systemPrompt ?? null,
      })
      .onConflictDoUpdate({
        target: [agentProfiles.workspaceId, agentProfiles.id],
        set: {
          name: input.name,
          modelProvider: input.modelProvider ?? null,
          modelId: input.modelId ?? null,
          toolsJson: JSON.stringify(input.tools ?? []),
          skillsJson: JSON.stringify(input.skills ?? []),
          systemPrompt: input.systemPrompt ?? null,
        },
      })
      .run();
    return this.getAgentProfile(input.workspaceId, input.id)!;
  }

  ensureDefaultProfile(workspaceId: string): AgentProfileInfo {
    const id = "default";
    const existing = this.getAgentProfile(workspaceId, id);
    if (existing) return existing;
    this.w.db
      .insert(agentProfiles)
      .values({
        id,
        workspaceId,
        name: "Default",
        description: "Stage 1 baseline profile",
        modelProvider: null,
        modelId: null,
        toolsJson: "[]",
        skillsJson: "[]",
      })
      .onConflictDoNothing()
      .run();
    return this.getAgentProfile(workspaceId, id)!;
  }

  createCapability(input: {
    id: string;
    workspaceId: string;
    name: string;
    description?: string | null;
    icon?: string | null;
    category?: string | null;
    profileId: string;
    intro?: string | null;
    examples?: string[];
    sortOrder?: number;
  }): CapabilityInfo {
    const timestamp = now();
    this.w.db
      .insert(capabilities)
      .values({
        id: input.id,
        workspaceId: input.workspaceId,
        name: input.name,
        description: input.description ?? null,
        icon: input.icon ?? null,
        category: input.category ?? null,
        profileId: input.profileId,
        intro: input.intro ?? null,
        examplesJson: JSON.stringify(input.examples ?? []),
        status: "draft",
        sortOrder: input.sortOrder ?? 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return this.getCapability(input.id)!;
  }

  getCapability(id: string): CapabilityInfo | null {
    const row = this.w.db.select().from(capabilities).where(eq(capabilities.id, id)).get();
    return row ? toCapabilityInfo(row) : null;
  }

  listCapabilities(workspaceId: string, status?: CapabilityInfo["status"]): CapabilityInfo[] {
    const conditions = [eq(capabilities.workspaceId, workspaceId)];
    if (status) conditions.push(eq(capabilities.status, status));
    return this.w.db
      .select()
      .from(capabilities)
      .where(and(...conditions))
      .orderBy(capabilities.sortOrder, capabilities.createdAt)
      .all()
      .map(toCapabilityInfo);
  }

  updateCapability(
    id: string,
    patch: Partial<{
      name: string;
      description: string | null;
      icon: string | null;
      category: string | null;
      profileId: string;
      intro: string | null;
      examples: string[];
      status: CapabilityInfo["status"];
      sortOrder: number;
    }>,
  ): CapabilityInfo {
    if (!this.getCapability(id)) throw new NotFoundError(`Capability ${id} not found`);
    const { examples, ...rest } = patch;
    this.w.db
      .update(capabilities)
      .set({ ...rest, ...(examples ? { examplesJson: JSON.stringify(examples) } : {}), updatedAt: now() })
      .where(eq(capabilities.id, id))
      .run();
    return this.getCapability(id)!;
  }

  deleteCapability(id: string): void {
    if (!this.getCapability(id)) throw new NotFoundError(`Capability ${id} not found`);
    this.w.db.delete(capabilities).where(eq(capabilities.id, id)).run();
  }

  createPlaybook(input: {
    id: string;
    workspaceId: string;
    title: string;
    symptom?: string | null;
    scope?: string | null;
    rootCause?: string | null;
    steps?: string[];
    solution?: string | null;
    commands?: string | null;
    notes?: string | null;
    product?: string | null;
    category?: string | null;
    tags?: string[];
    errorCodes?: string[];
    version?: number;
    supersedesId?: string | null;
    supersededBy?: string | null;
    evidence?: KnowledgeEvidence | null;
    publishedAt?: string | null;
    lastVerifiedAt?: string | null;
    usageCount?: number;
    helpfulCount?: number;
    notHelpfulCount?: number;
    status?: PlaybookInfo["status"];
    createdBy?: string | null;
    sourceSessionId?: string | null;
    /** Knowledge import fields (docs/钉钉知识库导入改造方案.md §10). */
    type?: PlaybookInfo["type"];
    origin?: PlaybookInfo["origin"];
    bodyMd?: string | null;
    images?: KnowledgeImage[];
    sourceUrl?: string | null;
    sourceTitle?: string | null;
    confidence?: PlaybookInfo["confidence"];
    metadataVerified?: boolean;
    parentId?: string | null;
    sectionPath?: string | null;
    prerequisite?: string | null;
  }): PlaybookInfo {
    const timestamp = now();
    this.w.db
      .insert(playbooks)
      .values({
        id: input.id,
        workspaceId: input.workspaceId,
        title: input.title,
        symptom: input.symptom ?? null,
        scope: input.scope ?? null,
        rootCause: input.rootCause ?? null,
        stepsJson: JSON.stringify(input.steps ?? []),
        solution: input.solution ?? null,
        commands: input.commands ?? null,
        notes: input.notes ?? null,
        product: input.product ?? null,
        category: input.category ?? null,
        tagsJson: JSON.stringify(input.tags ?? []),
        errorCodesJson: JSON.stringify(input.errorCodes ?? []),
        version: input.version ?? 1,
        supersedesId: input.supersedesId ?? null,
        supersededBy: input.supersededBy ?? null,
        evidenceJson: input.evidence ? JSON.stringify(input.evidence) : null,
        publishedAt: input.publishedAt ?? (input.status === "published" ? timestamp : null),
        lastVerifiedAt: input.lastVerifiedAt ?? null,
        usageCount: input.usageCount ?? 0,
        helpfulCount: input.helpfulCount ?? 0,
        notHelpfulCount: input.notHelpfulCount ?? 0,
        status: input.status ?? "draft",
        createdBy: input.createdBy ?? null,
        sourceSessionId: input.sourceSessionId ?? null,
        type: input.type ?? "troubleshooting",
        origin: input.origin ?? "session",
        bodyMd: input.bodyMd ?? null,
        imagesJson: input.images?.length ? JSON.stringify(input.images) : null,
        sourceUrl: input.sourceUrl ?? null,
        sourceTitle: input.sourceTitle ?? null,
        confidence: input.confidence ?? null,
        metadataVerified: input.metadataVerified ? 1 : 0,
        parentId: input.parentId ?? null,
        sectionPath: input.sectionPath ?? null,
        prerequisite: input.prerequisite ?? null,
        reviewNote: null,
        reviewedBy: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return this.getPlaybook(input.workspaceId, input.id)!;
  }

  getPlaybook(workspaceId: string, id: string): PlaybookInfo | null {
    const row = this.w.db
      .select()
      .from(playbooks)
      .where(and(eq(playbooks.workspaceId, workspaceId), eq(playbooks.id, id)))
      .get();
    return row ? toPlaybookInfo(row) : null;
  }

  /**
   * Idempotent write for imported documents: re-importing the same source replaces
   * the content but preserves reviewer state and usage counters. The caller owns
   * the image files; this only records the inventory.
   */
  upsertImportedPlaybook(input: {
    id: string;
    workspaceId: string;
    title: string;
    type: PlaybookInfo["type"];
    symptom?: string | null;
    scope?: string | null;
    rootCause?: string | null;
    steps?: string[];
    solution?: string | null;
    commands?: string | null;
    notes?: string | null;
    product?: string | null;
    category?: string | null;
    tags?: string[];
    errorCodes?: string[];
    bodyMd?: string | null;
    images?: KnowledgeImage[];
    sourceUrl?: string | null;
    sourceTitle?: string | null;
    confidence?: PlaybookInfo["confidence"];
    sectionPath?: string | null;
    prerequisite?: string | null;
    createdBy?: string | null;
  }): { created: boolean } {
    const existing = this.getPlaybook(input.workspaceId, input.id);
    if (!existing) {
      this.createPlaybook({ ...input, origin: "dingtalk", status: "published" });
      return { created: true };
    }
    this.w.db
      .update(playbooks)
      .set({
        title: input.title,
        type: input.type,
        symptom: input.symptom ?? null,
        scope: input.scope ?? null,
        rootCause: input.rootCause ?? null,
        stepsJson: JSON.stringify(input.steps ?? []),
        solution: input.solution ?? null,
        commands: input.commands ?? null,
        notes: input.notes ?? null,
        product: input.product ?? null,
        category: input.category ?? null,
        tagsJson: JSON.stringify(input.tags ?? []),
        errorCodesJson: JSON.stringify(input.errorCodes ?? []),
        bodyMd: input.bodyMd ?? null,
        imagesJson: input.images?.length ? JSON.stringify(input.images) : null,
        sourceUrl: input.sourceUrl ?? null,
        sourceTitle: input.sourceTitle ?? null,
        confidence: input.confidence ?? null,
        sectionPath: input.sectionPath ?? null,
        prerequisite: input.prerequisite ?? null,
        origin: "dingtalk",
        // Reviewer state and counters survive a re-import on purpose.
        updatedAt: now(),
      })
      .where(and(eq(playbooks.workspaceId, input.workspaceId), eq(playbooks.id, input.id)))
      .run();
    return { created: false };
  }

  listPlaybooks(filter: { workspaceId?: string; status?: PlaybookInfo["status"]; createdBy?: string }): PlaybookInfo[] {
    const conditions = [];
    if (filter.workspaceId) conditions.push(eq(playbooks.workspaceId, filter.workspaceId));
    if (filter.status) conditions.push(eq(playbooks.status, filter.status));
    if (filter.createdBy) conditions.push(eq(playbooks.createdBy, filter.createdBy));
    const query = conditions.length ? this.w.db.select().from(playbooks).where(and(...conditions)) : this.w.db.select().from(playbooks);
    return query.orderBy(desc(playbooks.updatedAt)).all().map(toPlaybookInfo);
  }

  updatePlaybook(
    workspaceId: string,
    id: string,
    patch: Partial<{
      title: string;
      symptom: string | null;
      scope: string | null;
      rootCause: string | null;
      steps: string[];
      solution: string | null;
      commands: string | null;
      notes: string | null;
      product: string | null;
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
      status: PlaybookInfo["status"];
      reviewNote: string | null;
      reviewedBy: string | null;
    }>,
  ): PlaybookInfo {
    if (!this.getPlaybook(workspaceId, id)) throw new NotFoundError(`Playbook ${id} not found`);
    const { steps, tags, errorCodes, evidence, ...rest } = patch;
    this.w.db
      .update(playbooks)
      .set({
        ...rest,
        ...(steps ? { stepsJson: JSON.stringify(steps) } : {}),
        ...(tags ? { tagsJson: JSON.stringify(tags) } : {}),
        ...(errorCodes ? { errorCodesJson: JSON.stringify(errorCodes) } : {}),
        ...(evidence !== undefined ? { evidenceJson: evidence ? JSON.stringify(evidence) : null } : {}),
        updatedAt: now(),
      })
      .where(and(eq(playbooks.workspaceId, workspaceId), eq(playbooks.id, id)))
      .run();
    return this.getPlaybook(workspaceId, id)!;
  }

  /**
   * Ranked knowledge search over the trigram FTS index. BM25 weights put the
   * strongest rank on exact error codes and titles. Tokens shorter than three
   * characters (common Chinese words) fall back to LIKE because trigram needs
   * at least three characters.
   *
   * Thin wrapper over searchKnowledgePaged() for callers that only need hits.
   */
  searchKnowledge(
    workspaceId: string,
    query: string,
    options: { limit?: number; offset?: number; product?: string | null; category?: string | null; type?: string | null } = {},
  ): KnowledgeSearchHit[] {
    return this.searchKnowledgePaged(workspaceId, query, options).hits;
  }

  /**
   * Paged variant used by the knowledge UI. Results are ranked over a bounded
   * candidate set (`CANDIDATE_LIMIT`) and then sliced, so `total` is exact for
   * libraries up to that size and a lower bound beyond it — acceptable for the
   * hundreds-of-entries target of this tool. `includeAllStatuses` powers the
   * admin review search (pending/rejected/offline included).
   */
  searchKnowledgePaged(
    workspaceId: string,
    query: string,
    options: {
      limit?: number;
      offset?: number;
      product?: string | null;
      category?: string | null;
      type?: string | null;
      includeAllStatuses?: boolean;
    } = {},
  ): { hits: KnowledgeSearchHit[]; total: number } {
    const limit = Math.min(Math.max(options.limit ?? 5, 1), options.includeAllStatuses ? 500 : 50);
    const offset = Math.max(options.offset ?? 0, 0);
    const normalized = normalizeSearchText(query);
    const baseTokens = normalized.split(/[\s,，、;；:：|]+/).filter(Boolean).slice(0, 8);
    const filters = ["p.workspace_id = ?"];
    const filterParams: unknown[] = [workspaceId];
    if (!options.includeAllStatuses) filters.push("p.status = 'published'");
    if (options.product) {
      filters.push("p.product = ?");
      filterParams.push(options.product);
    }
    if (options.category) {
      filters.push("p.category = ?");
      filterParams.push(options.category);
    }
    if (options.type) {
      filters.push("p.type = ?");
      filterParams.push(options.type);
    }
    const select = `p.id, p.title, p.product, p.category, p.symptom, p.updated_at, p.version,
      p.error_codes_json, p.root_cause, p.steps_json, p.solution, p.tags_json,
      p.usage_count, p.helpful_count, p.not_helpful_count,
      p.type, p.origin, p.metadata_verified, p.source_title`;
    const slice = (hits: KnowledgeSearchHit[]) => ({ hits: hits.slice(offset, offset + limit), total: hits.length });

    if (!baseTokens.length) {
      const rows = this.w.sqlite
        .prepare(`SELECT ${select} FROM playbooks p WHERE ${filters.join(" AND ")} ORDER BY p.updated_at DESC LIMIT ?`)
        .all(...filterParams, CANDIDATE_LIMIT) as KnowledgeSearchRow[];
      return slice(toSearchHits(rows, []));
    }

    // Alias expansion: if the query mentions a product/category alias, add the
    // canonical term so entries indexed under the official name still match.
    const aliasTokens: string[] = [];
    for (const item of this.listTaxonomy(workspaceId)) {
      const names = [item.name, ...item.aliases];
      if (names.some((name) => normalized.includes(name.toLowerCase()))) aliasTokens.push(item.name);
    }
    // Synonym expansion: any term of a group appearing in the query pulls in the
    // whole group (患者→病人, 就诊→接诊 …). Bidirectional by design. Terms already
    // present in the query are skipped — only the missing counterparts are added.
    const synonymTokens: string[] = [];
    for (const group of this.listSynonyms(workspaceId)) {
      const terms = group.terms.map((term: string) => term.toLowerCase()).filter(Boolean);
      if (terms.some((term: string) => normalized.includes(term))) {
        synonymTokens.push(...group.terms.filter((term: string) => !normalized.includes(term.toLowerCase())));
      }
    }
    // Base tokens keep their slots; alias/synonym expansions fill the rest.
    const tokens = [...new Set([...baseTokens, ...aliasTokens, ...synonymTokens])].slice(0, 12);

    const rows = new Map<string, KnowledgeSearchRow>();
    const ftsTokens = tokens.filter((token) => token.length >= 3);
    if (ftsTokens.length) {
      const match = ftsTokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(" OR ");
      // 10 weights over title..body. `body` takes the lowest weight so a caption or
      // a table name buried in the original text can still surface an entry, while
      // metadata hits keep outranking it (see §6.2 of the import plan).
      // Imports are demoted in SQL so the LIMIT window is not filled by them, and
      // again in toSearchHits() where the final ordering happens.
      const sql = `SELECT ${select},
          bm25(playbooks_fts, 5.0, 4.0, 3.0, 3.0, 5.0, 2.0, 2.0, 2.0, 1.0, 1.0) AS rank,
          snippet(playbooks_fts, -1, '【', '】', '…', 12) AS snippet
        FROM playbooks_fts
        JOIN playbooks p ON p.id = playbooks_fts.playbook_id
        WHERE playbooks_fts MATCH ? AND ${filters.join(" AND ")}
        ORDER BY rank + (CASE WHEN p.origin = 'dingtalk' THEN ${IMPORT_RANK_PENALTY} ELSE 0 END) ASC
        LIMIT ?`;
      try {
        for (const row of this.w.sqlite.prepare(sql).all(match, ...filterParams, CANDIDATE_LIMIT) as KnowledgeSearchRow[]) {
          rows.set(row.id, row);
        }
      } catch {
        // Malformed MATCH expressions fall back to LIKE below.
      }
    }

    if (rows.size < CANDIDATE_LIMIT) {
      const shortTokens = tokens.filter((token) => token.length < 3);
      const fallbackTokens = rows.size === 0 ? tokens : shortTokens;
      if (fallbackTokens.length) {
        const clauses = fallbackTokens.map(
          () => `(p.title LIKE ? OR p.symptom LIKE ? OR p.product LIKE ? OR p.category LIKE ?
            OR p.error_codes_json LIKE ? OR p.tags_json LIKE ? OR p.root_cause LIKE ?
            OR p.steps_json LIKE ? OR p.solution LIKE ? OR p.body_md LIKE ?)`,
        );
        // Keep in sync with the LIKE clause count above (10 columns per token).
        const likes = fallbackTokens.flatMap((token) => Array(10).fill(`%${token}%`));
        const sql = `SELECT ${select} FROM playbooks p
          WHERE ${filters.join(" AND ")} AND (${clauses.join(" OR ")})
          ORDER BY (CASE WHEN p.origin = 'dingtalk' THEN 1 ELSE 0 END),
                   p.metadata_verified DESC, p.updated_at DESC
          LIMIT ?`;
        try {
          for (const row of this.w.sqlite.prepare(sql).all(...filterParams, ...likes, CANDIDATE_LIMIT) as KnowledgeSearchRow[]) {
            if (!rows.has(row.id)) rows.set(row.id, row);
          }
        } catch {
          // Keep whatever FTS returned.
        }
      }
    }

    return slice(toSearchHits([...rows.values()], tokens));
  }

  /**
   * Edit only the classification metadata of an entry (any status). Used by the
   * reviewer to correct AI-generated metadata after import and to mark it as
   * human-verified, which lifts it in search ranking.
   */
  updatePlaybookMetadata(
    workspaceId: string,
    id: string,
    input: {
      product?: string | null;
      category?: string | null;
      tags?: string[];
      errorCodes?: string[];
      type?: string | null;
      confidence?: string | null;
      metadataVerified?: boolean;
    },
  ): PlaybookInfo {
    const current = this.getPlaybook(workspaceId, id);
    if (!current) throw new NotFoundError(`Playbook ${id} not found`);
    const patch: Record<string, unknown> = { updatedAt: now() };
    if (input.product !== undefined) patch.product = input.product;
    if (input.category !== undefined) patch.category = input.category;
    if (input.tags !== undefined) patch.tagsJson = JSON.stringify(input.tags);
    if (input.errorCodes !== undefined) patch.errorCodesJson = JSON.stringify(input.errorCodes);
    if (input.type !== undefined) patch.type = input.type;
    if (input.confidence !== undefined) patch.confidence = input.confidence;
    if (input.metadataVerified !== undefined) patch.metadataVerified = input.metadataVerified ? 1 : 0;
    this.w.db
      .update(playbooks)
      .set(patch)
      .where(and(eq(playbooks.workspaceId, workspaceId), eq(playbooks.id, id)))
      .run();
    return this.getPlaybook(workspaceId, id)!;
  }

  /** Full records in ranked order; used by the reviewer's similar history. */  searchPlaybooks(workspaceId: string, query: string, limit = 10): PlaybookInfo[] {
    return this.searchKnowledge(workspaceId, query, { limit })
      .map((hit) => this.getPlaybook(workspaceId, hit.id))
      .filter((playbook): playbook is PlaybookInfo => Boolean(playbook));
  }

  /**
   * Publish a pending/rejected submission. Replace mode supersedes an existing
   * published entry in one transaction; ops only ever see the new published row.
   */
  publishPlaybook(input: {
    workspaceId: string;
    id: string;
    product: string;
    category: string;
    tags?: string[];
    errorCodes?: string[];
    mode: "new" | "replace";
    supersedesId?: string | null;
    reviewedBy?: string | null;
    reviewNote?: string | null;
  }): PlaybookInfo {
    const current = this.getPlaybook(input.workspaceId, input.id);
    if (!current) throw new NotFoundError(`Playbook ${input.id} not found`);
    if (current.status === "published" || current.status === "superseded") {
      throw new ConflictError(`Playbook ${input.id} is already ${current.status}`);
    }
    const timestamp = now();
    if (input.mode === "replace") {
      if (!input.supersedesId) throw new ConflictError("supersedesId is required for replace");
      const target = this.getPlaybook(input.workspaceId, input.supersedesId);
      if (!target) throw new NotFoundError(`Playbook ${input.supersedesId} not found`);
      if (target.status !== "published") throw new ConflictError(`Playbook ${target.id} is not published`);
      if (target.id === current.id) throw new ConflictError("A playbook cannot supersede itself");
      const version = target.version + 1;
      this.w.sqlite.transaction(() => {
        this.updatePlaybook(input.workspaceId, target.id, { status: "superseded", supersededBy: current.id });
        this.updatePlaybook(input.workspaceId, current.id, {
          status: "published",
          product: input.product,
          category: input.category,
          tags: input.tags ?? [],
          errorCodes: input.errorCodes ?? [],
          version,
          supersedesId: target.id,
          supersededBy: null,
          publishedAt: timestamp,
          lastVerifiedAt: timestamp,
          reviewedBy: input.reviewedBy ?? null,
          reviewNote: input.reviewNote ?? null,
        });
      })();
      return this.getPlaybook(input.workspaceId, input.id)!;
    }
    return this.updatePlaybook(input.workspaceId, input.id, {
      status: "published",
      product: input.product,
      category: input.category,
      tags: input.tags ?? [],
      errorCodes: input.errorCodes ?? [],
      version: 1,
      supersedesId: null,
      supersededBy: null,
      publishedAt: timestamp,
      lastVerifiedAt: timestamp,
      reviewedBy: input.reviewedBy ?? null,
      reviewNote: input.reviewNote ?? null,
    });
  }

  listTaxonomy(workspaceId: string, type?: "product" | "category"): TaxonomyInfo[] {
    const conditions = [eq(knowledgeTaxonomy.workspaceId, workspaceId)];
    if (type) conditions.push(eq(knowledgeTaxonomy.type, type));
    return this.w.db
      .select()
      .from(knowledgeTaxonomy)
      .where(and(...conditions))
      .orderBy(knowledgeTaxonomy.sortOrder, knowledgeTaxonomy.name)
      .all()
      .map(toTaxonomyInfo);
  }

  getTaxonomy(workspaceId: string, id: string): TaxonomyInfo | null {
    const row = this.w.db
      .select()
      .from(knowledgeTaxonomy)
      .where(and(eq(knowledgeTaxonomy.workspaceId, workspaceId), eq(knowledgeTaxonomy.id, id)))
      .get();
    return row ? toTaxonomyInfo(row) : null;
  }

  /** 同义词组：全局词级映射，检索时组内任一词命中查询即扩展为整组（见 searchKnowledgePaged）。 */
  listSynonyms(workspaceId: string): SynonymGroupInfo[] {
    return this.w.db
      .select()
      .from(knowledgeSynonyms)
      .where(eq(knowledgeSynonyms.workspaceId, workspaceId))
      .orderBy(desc(knowledgeSynonyms.updatedAt))
      .all()
      .map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        terms: safeParseArray(row.termsJson) as string[],
        updatedAt: row.updatedAt,
      }));
  }

  createSynonym(input: { id: string; workspaceId: string; terms: string[] }): SynonymGroupInfo {
    const timestamp = now();
    this.w.db
      .insert(knowledgeSynonyms)
      .values({
        id: input.id,
        workspaceId: input.workspaceId,
        termsJson: JSON.stringify(normalizeSynonymTerms(input.terms)),
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return this.getSynonym(input.workspaceId, input.id)!;
  }

  getSynonym(workspaceId: string, id: string): SynonymGroupInfo | null {
    const row = this.w.db
      .select()
      .from(knowledgeSynonyms)
      .where(and(eq(knowledgeSynonyms.workspaceId, workspaceId), eq(knowledgeSynonyms.id, id)))
      .get();
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      terms: safeParseArray(row.termsJson) as string[],
      updatedAt: row.updatedAt,
    };
  }

  updateSynonym(workspaceId: string, id: string, terms: string[]): SynonymGroupInfo {
    this.w.db
      .update(knowledgeSynonyms)
      .set({ termsJson: JSON.stringify(normalizeSynonymTerms(terms)), updatedAt: now() })
      .where(and(eq(knowledgeSynonyms.workspaceId, workspaceId), eq(knowledgeSynonyms.id, id)))
      .run();
    return this.getSynonym(workspaceId, id)!;
  }

  deleteSynonym(workspaceId: string, id: string): boolean {
    const result = this.w.db
      .delete(knowledgeSynonyms)
      .where(and(eq(knowledgeSynonyms.workspaceId, workspaceId), eq(knowledgeSynonyms.id, id)))
      .run();
    return result.changes > 0;
  }

  createTaxonomy(input: {
    id: string;
    workspaceId: string;
    type: "product" | "category";
    name: string;
    aliases?: string[];
    sortOrder?: number;
  }): TaxonomyInfo {
    const timestamp = now();
    this.w.db
      .insert(knowledgeTaxonomy)
      .values({
        id: input.id,
        workspaceId: input.workspaceId,
        type: input.type,
        name: input.name,
        aliasesJson: JSON.stringify(input.aliases ?? []),
        sortOrder: input.sortOrder ?? 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return this.getTaxonomy(input.workspaceId, input.id)!;
  }

  updateTaxonomy(
    workspaceId: string,
    id: string,
    patch: Partial<{ name: string; aliases: string[]; sortOrder: number }>,
  ): TaxonomyInfo {
    if (!this.getTaxonomy(workspaceId, id)) throw new NotFoundError(`Taxonomy ${id} not found`);
    const { aliases, ...rest } = patch;
    this.w.db
      .update(knowledgeTaxonomy)
      .set({
        ...rest,
        ...(aliases ? { aliasesJson: JSON.stringify(aliases) } : {}),
        updatedAt: now(),
      })
      .where(and(eq(knowledgeTaxonomy.workspaceId, workspaceId), eq(knowledgeTaxonomy.id, id)))
      .run();
    return this.getTaxonomy(workspaceId, id)!;
  }

  deleteTaxonomy(workspaceId: string, id: string): void {
    if (!this.getTaxonomy(workspaceId, id)) throw new NotFoundError(`Taxonomy ${id} not found`);
    this.w.db
      .delete(knowledgeTaxonomy)
      .where(and(eq(knowledgeTaxonomy.workspaceId, workspaceId), eq(knowledgeTaxonomy.id, id)))
      .run();
  }

  /** Record ops feedback and increment the entry counters in one transaction. */
  createKnowledgeFeedback(input: {
    workspaceId: string;
    playbookId: string;
    userId?: string | null;
    sessionId?: string | null;
    helpful: boolean;
    query?: string | null;
  }): KnowledgeFeedbackResult {
    if (!this.getPlaybook(input.workspaceId, input.playbookId)) {
      throw new NotFoundError(`Playbook ${input.playbookId} not found`);
    }
    this.w.sqlite.transaction(() => {
      this.w.db
        .insert(knowledgeFeedback)
        .values({
          id: crypto.randomUUID(),
          workspaceId: input.workspaceId,
          playbookId: input.playbookId,
          userId: input.userId ?? null,
          sessionId: input.sessionId ?? null,
          helpful: input.helpful ? 1 : 0,
          query: input.query?.trim().slice(0, 200) || null,
          createdAt: now(),
        })
        .run();
      this.w.sqlite
        .prepare(`UPDATE playbooks
          SET usage_count = usage_count + 1,
              helpful_count = helpful_count + ?,
              not_helpful_count = not_helpful_count + ?
          WHERE workspace_id = ? AND id = ?`)
        .run(input.helpful ? 1 : 0, input.helpful ? 0 : 1, input.workspaceId, input.playbookId);
    })();
    const row = this.getPlaybook(input.workspaceId, input.playbookId)!;
    return {
      usageCount: row.usageCount,
      helpfulCount: row.helpfulCount,
      notHelpfulCount: row.notHelpfulCount,
    };
  }

  /** Telemetry for the admin dashboard; empty browse requests are ignored. */
  recordKnowledgeSearch(input: {
    workspaceId: string;
    userId?: string | null;
    query: string;
    hitCount: number;
    topPlaybookId?: string | null;
  }): void {
    const query = input.query.trim().slice(0, 200);
    if (!query) return;
    this.w.db
      .insert(knowledgeSearchEvents)
      .values({
        id: crypto.randomUUID(),
        workspaceId: input.workspaceId,
        userId: input.userId ?? null,
        query,
        hitCount: input.hitCount,
        topPlaybookId: input.topPlaybookId ?? null,
        createdAt: now(),
      })
      .run();
  }

  /** Published entries not verified in the last N days (or never verified). */
  listStalePlaybooks(workspaceId: string, days = 180): PlaybookInfo[] {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    return this.listPlaybooks({ workspaceId, status: "published" }).filter(
      (playbook) => !playbook.lastVerifiedAt || playbook.lastVerifiedAt < cutoff,
    );
  }

  verifyPlaybook(workspaceId: string, id: string): PlaybookInfo {
    const playbook = this.getPlaybook(workspaceId, id);
    if (!playbook) throw new NotFoundError(`Playbook ${id} not found`);
    if (playbook.status !== "published") throw new ConflictError(`Playbook ${id} is not published`);
    return this.updatePlaybook(workspaceId, id, { lastVerifiedAt: now() });
  }

  knowledgeStats(workspaceId: string): KnowledgeStats {
    const count = (sql: string) => (this.w.sqlite.prepare(sql).get(workspaceId) as { n: number }).n;
    const published = count("SELECT COUNT(*) AS n FROM playbooks WHERE workspace_id = ? AND status = 'published'");
    const pending = count("SELECT COUNT(*) AS n FROM playbooks WHERE workspace_id = ? AND status = 'pending'");
    const searches = count("SELECT COUNT(*) AS n FROM knowledge_search_events WHERE workspace_id = ?");
    const zeroHitSearches = count(
      "SELECT COUNT(*) AS n FROM knowledge_search_events WHERE workspace_id = ? AND hit_count = 0",
    );
    const feedback = count("SELECT COUNT(*) AS n FROM knowledge_feedback WHERE workspace_id = ?");
    const helpful = count("SELECT COUNT(*) AS n FROM knowledge_feedback WHERE workspace_id = ? AND helpful = 1");
    const topUnresolved = this.w.sqlite
      .prepare(`SELECT query, COUNT(*) AS count
        FROM knowledge_search_events
        WHERE workspace_id = ? AND hit_count = 0 AND query <> ''
        GROUP BY query
        ORDER BY count DESC
        LIMIT 10`)
      .all(workspaceId) as Array<{ query: string; count: number }>;
    return {
      published,
      pending,
      stale: this.listStalePlaybooks(workspaceId).length,
      searches,
      zeroHitSearches,
      hitRate: searches ? Number(((searches - zeroHitSearches) / searches).toFixed(3)) : 0,
      feedback,
      helpfulRate: feedback ? Number((helpful / feedback).toFixed(3)) : 0,
      topUnresolved,
    };
  }

  setExtensionEnabled(workspaceId: string, name: string, enabled: boolean, _description?: string): void {
    this.w.db
      .insert(extensionConfigs)
      .values({
        id: crypto.randomUUID(),
        workspaceId,
        name,
        enabled: enabled ? 1 : 0,
        configJson: "{}",
      })
      .onConflictDoUpdate({
        target: [extensionConfigs.workspaceId, extensionConfigs.name],
        set: { enabled: enabled ? 1 : 0 },
      })
      .run();
  }

  listExtensions(workspaceId: string): ResourceInfo[] {
    return this.w.db
      .select()
      .from(extensionConfigs)
      .where(eq(extensionConfigs.workspaceId, workspaceId))
      .all()
      .map((row) => ({
        name: row.name,
        description: "Workspace extension",
        enabled: Boolean(row.enabled),
        source: "extension" as const,
      }));
  }

  createUpload(input: {
    id: string;
    workspaceId: string;
    userId: string;
    sessionId: string;
    filename: string;
    storedPath: string;
    mimeType: string;
    sizeBytes: number;
  }): UploadInfo {
    const row = { ...input, createdAt: now() };
    this.w.db.insert(uploads).values(row).run();
    return row;
  }

  getUpload(id: string): UploadInfo | null {
    return this.w.db.select().from(uploads).where(eq(uploads.id, id)).get() ?? null;
  }

  listUploads(workspaceId: string, sessionId: string): UploadInfo[] {
    return this.w.db
      .select()
      .from(uploads)
      .where(and(eq(uploads.workspaceId, workspaceId), eq(uploads.sessionId, sessionId)))
      .orderBy(uploads.createdAt)
      .all();
  }

  createDbConnection(input: {
    id: string;
    workspaceId: string;
    name: string;
    kind: DbConnectionKind;
    host: string;
    port: number;
    databaseName: string;
    username: string;
    passwordEnc: string;
    options: DbConnectionOptions;
    enabled?: boolean;
    maxRows: number;
    timeoutMs: number;
    createdBy: string | null;
  }): DbConnectionInfo {
    const timestamp = now();
    this.w.db
      .insert(dbConnections)
      .values({
        id: input.id,
        workspaceId: input.workspaceId,
        name: input.name,
        kind: input.kind,
        host: input.host,
        port: input.port,
        databaseName: input.databaseName,
        username: input.username,
        passwordEnc: input.passwordEnc,
        optionsJson: JSON.stringify(input.options),
        environment: "test",
        enabled: input.enabled === false ? 0 : 1,
        maxRows: input.maxRows,
        timeoutMs: input.timeoutMs,
        createdBy: input.createdBy,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    return this.getDbConnection(input.id)!;
  }

  getDbConnection(id: string): DbConnectionInfo | null {
    const row = this.w.db.select().from(dbConnections).where(eq(dbConnections.id, id)).get();
    return row ? toDbConnectionInfo(row) : null;
  }

  /** Encrypted password for server-side test/query only; never expose in DTOs. */
  getDbConnectionSecret(id: string): string | null {
    const row = this.w.db
      .select({ passwordEnc: dbConnections.passwordEnc })
      .from(dbConnections)
      .where(eq(dbConnections.id, id))
      .get();
    return row?.passwordEnc ?? null;
  }

  listDbConnections(workspaceId: string): DbConnectionInfo[] {
    return this.w.db
      .select()
      .from(dbConnections)
      .where(eq(dbConnections.workspaceId, workspaceId))
      .orderBy(dbConnections.createdAt)
      .all()
      .map(toDbConnectionInfo);
  }

  updateDbConnection(
    id: string,
    patch: Partial<{
      name: string;
      kind: DbConnectionKind;
      host: string;
      port: number;
      databaseName: string;
      username: string;
      passwordEnc: string;
      options: DbConnectionOptions;
      enabled: boolean;
      maxRows: number;
      timeoutMs: number;
    }>,
  ): DbConnectionInfo {
    if (!this.getDbConnection(id)) throw new NotFoundError(`Database connection ${id} not found`);
    const { options, enabled, ...rest } = patch;
    this.w.db
      .update(dbConnections)
      .set({
        ...rest,
        ...(enabled === undefined ? {} : { enabled: enabled ? 1 : 0 }),
        ...(options ? { optionsJson: JSON.stringify(options) } : {}),
        updatedAt: now(),
      })
      .where(eq(dbConnections.id, id))
      .run();
    return this.getDbConnection(id)!;
  }

  updateDbConnectionTest(
    id: string,
    result: { ok: boolean; message: string | null },
  ): DbConnectionInfo {
    if (!this.getDbConnection(id)) throw new NotFoundError(`Database connection ${id} not found`);
    this.w.db
      .update(dbConnections)
      .set({
        lastTestedAt: now(),
        lastTestOk: result.ok ? 1 : 0,
        lastTestMessage: result.message,
        updatedAt: now(),
      })
      .where(eq(dbConnections.id, id))
      .run();
    return this.getDbConnection(id)!;
  }

  deleteDbConnection(id: string): void {
    if (!this.getDbConnection(id)) throw new NotFoundError(`Database connection ${id} not found`);
    this.w.db.delete(dbConnections).where(eq(dbConnections.id, id)).run();
  }

  listCapabilityDbConnections(capabilityId: string): string[] {
    return this.w.db
      .select({ connectionId: capabilityDbConnections.connectionId })
      .from(capabilityDbConnections)
      .where(eq(capabilityDbConnections.capabilityId, capabilityId))
      .all()
      .map((row) => row.connectionId);
  }

  setCapabilityDbConnections(capabilityId: string, connectionIds: string[]): void {
    this.w.db
      .delete(capabilityDbConnections)
      .where(eq(capabilityDbConnections.capabilityId, capabilityId))
      .run();
    const unique = [...new Set(connectionIds)];
    if (!unique.length) return;
    this.w.db
      .insert(capabilityDbConnections)
      .values(unique.map((connectionId) => ({ capabilityId, connectionId })))
      .run();
  }

  recordDbQueryAudit(input: {
    workspaceId: string;
    sessionId: string | null;
    userId: string | null;
    connectionId: string;
    sqlText: string;
    status: "ok" | "rejected" | "timeout" | "db_error";
    errorCode: string | null;
    durationMs: number;
    rowCount: number;
    truncated: boolean;
  }): void {
    this.w.db
      .insert(dbQueryAudits)
      .values({
        id: crypto.randomUUID(),
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        userId: input.userId,
        connectionId: input.connectionId,
        sqlText: input.sqlText.slice(0, 8000),
        status: input.status,
        errorCode: input.errorCode,
        durationMs: input.durationMs,
        rowCount: input.rowCount,
        truncated: input.truncated ? 1 : 0,
        createdAt: now(),
      })
      .run();
  }

  deleteDbQueryAuditsBefore(cutoff: string): number {
    return this.w.db
      .delete(dbQueryAudits)
      .where(lt(dbQueryAudits.createdAt, cutoff))
      .run().changes;
  }

  queryDbQueryAudits(
    workspaceId: string,
    filters: {
      connectionId?: string | null;
      userId?: string | null;
      status?: string | null;
      from?: string | null;
      to?: string | null;
      limit?: number;
      offset?: number;
    } = {},
  ): { items: DbQueryAuditInfo[]; total: number } {    const conditions = [eq(dbQueryAudits.workspaceId, workspaceId)];
    if (filters.connectionId) conditions.push(eq(dbQueryAudits.connectionId, filters.connectionId));
    if (filters.userId) conditions.push(eq(dbQueryAudits.userId, filters.userId));
    if (filters.status) conditions.push(eq(dbQueryAudits.status, filters.status));
    if (filters.from) conditions.push(gte(sql`substr(${dbQueryAudits.createdAt}, 1, 10)`, filters.from));
    if (filters.to) conditions.push(lte(sql`substr(${dbQueryAudits.createdAt}, 1, 10)`, filters.to));
    const where = and(...conditions);
    const limit = Math.min(Math.max(filters.limit ?? 30, 1), 200);
    const offset = Math.max(filters.offset ?? 0, 0);
    const items = this.w.db
      .select()
      .from(dbQueryAudits)
      .where(where)
      .orderBy(desc(dbQueryAudits.createdAt), desc(dbQueryAudits.id))
      .limit(limit)
      .offset(offset)
      .all()
      .map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        sessionId: row.sessionId,
        userId: row.userId,
        connectionId: row.connectionId,
        sqlText: row.sqlText,
        status: row.status as DbQueryAuditInfo["status"],
        errorCode: row.errorCode,
        durationMs: row.durationMs,
        rowCount: row.rowCount,
        truncated: Boolean(row.truncated),
        createdAt: row.createdAt,
      }));
    const total = this.w.db.select({ value: count() }).from(dbQueryAudits).where(where).all()[0]?.value ?? 0;
    return { items, total: Number(total) };
  }

  appendAudit(input: {
    workspaceId: string;
    userId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    detail?: string | null;
  }): void {
    this.w.db
      .insert(auditLogs)
      .values({
        id: crypto.randomUUID(),
        workspaceId: input.workspaceId,
        userId: input.userId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        detail: input.detail ?? null,
        createdAt: now(),
      })
      .run();
  }

  listAudit(workspaceId: string, limit = 50): AuditLogInfo[] {
    return this.w.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.workspaceId, workspaceId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .all()
      .map((row) => ({ ...row }));
  }

  /**
   * Filtered audit query for the admin audit page (M5). Dates compare the local
   * date prefix of `created_at` (`YYYY-MM-DD`), matching how logs are written.
   */
  queryAuditLogs(
    workspaceId: string,
    filters: {
      userId?: string | null;
      action?: string | null;
      resourceType?: string | null;
      from?: string | null;
      to?: string | null;
      limit?: number;
      offset?: number;
    } = {},
  ): { items: AuditLogInfo[]; total: number } {
    const conditions = [eq(auditLogs.workspaceId, workspaceId)];
    if (filters.userId) conditions.push(eq(auditLogs.userId, filters.userId));
    if (filters.action) conditions.push(like(auditLogs.action, `${filters.action}%`));
    if (filters.resourceType) conditions.push(eq(auditLogs.resourceType, filters.resourceType));
    if (filters.from) conditions.push(gte(sql`substr(${auditLogs.createdAt}, 1, 10)`, filters.from));
    if (filters.to) conditions.push(lte(sql`substr(${auditLogs.createdAt}, 1, 10)`, filters.to));
    const where = and(...conditions);
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const offset = Math.max(filters.offset ?? 0, 0);
    const items = this.w.db
      .select()
      .from(auditLogs)
      .where(where)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit)
      .offset(offset)
      .all()
      .map((row) => ({ ...row }));
    const total = this.w.db.select({ value: count() }).from(auditLogs).where(where).all()[0]?.value ?? 0;
    return { items, total: Number(total) };
  }
}

function toSessionInfo(row: AgentSessionRow): SessionInfo {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    capabilityId: row.capabilityId,
    name: row.name,
    status: row.status as SessionStatus,
    currentModel: row.currentModel,
    agentProfileId: row.agentProfileId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toUserInfo(row: UserRow): UserInfo {
  return {
    id: row.id,
    username: row.username ?? "",
    displayName: row.displayName,
    role: row.role as UserRole,
    status: row.status as UserStatus,
    mustChangePassword: Boolean(row.mustChangePassword),
    createdAt: row.createdAt,
  };
}

function toTaskInfo(row: TaskRow): TaskInfo {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    sessionId: row.sessionId,
    kind: row.kind as TaskInfo["kind"],
    status: row.status as TaskStatus,
    input: row.input,
    error: row.error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toAgentProfileInfo(row: AgentProfileRow): AgentProfileInfo {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    modelProvider: row.modelProvider,
    modelId: row.modelId,
    tools: safeParseArray(row.toolsJson),
    skills: safeParseArray(row.skillsJson),
    systemPrompt: row.systemPrompt,
  };
}

function toDbConnectionInfo(row: DbConnectionRow): DbConnectionInfo {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    kind: row.kind as DbConnectionInfo["kind"],
    host: row.host,
    port: row.port,
    databaseName: row.databaseName,
    username: row.username,
    options: safeParseDbOptions(row.optionsJson),
    environment: "test",
    enabled: Boolean(row.enabled),
    maxRows: row.maxRows,
    timeoutMs: row.timeoutMs,
    hasPassword: Boolean(row.passwordEnc),
    lastTestedAt: row.lastTestedAt,
    lastTestOk: row.lastTestOk === null ? null : Boolean(row.lastTestOk),
    lastTestMessage: row.lastTestMessage,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function safeParseDbOptions(value: string): DbConnectionOptions {
  try {
    const parsed = JSON.parse(value) as Partial<DbConnectionOptions> | null;
    return {
      encrypt: parsed?.encrypt === true,
      trustServerCertificate: parsed?.trustServerCertificate === true,
    };
  } catch {
    return { encrypt: false, trustServerCertificate: false };
  }
}

function toCapabilityInfo(row: CapabilityRow): CapabilityInfo {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    icon: row.icon,
    category: row.category,
    profileId: row.profileId,
    intro: row.intro,
    examples: safeParseArray(row.examplesJson),
    status: row.status as CapabilityInfo["status"],
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toPlaybookInfo(row: PlaybookRow): PlaybookInfo {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    symptom: row.symptom,
    scope: row.scope,
    rootCause: row.rootCause,
    steps: safeParseArray(row.stepsJson),
    solution: row.solution,
    commands: row.commands,
    notes: row.notes,
    product: row.product,
    category: row.category,
    type: (row.type ?? "troubleshooting") as PlaybookInfo["type"],
    origin: (row.origin ?? "session") as PlaybookInfo["origin"],
    bodyMd: row.bodyMd ?? null,
    images: safeParseImages(row.imagesJson),
    sourceUrl: row.sourceUrl ?? null,
    sourceTitle: row.sourceTitle ?? null,
    confidence: (row.confidence ?? null) as PlaybookInfo["confidence"],
    metadataVerified: Boolean(row.metadataVerified),
    parentId: row.parentId ?? null,
    sectionPath: row.sectionPath ?? null,
    prerequisite: row.prerequisite ?? null,
    tags: safeParseArray(row.tagsJson),
    errorCodes: safeParseArray(row.errorCodesJson),
    version: row.version,
    supersedesId: row.supersedesId,
    supersededBy: row.supersededBy,
    evidence: safeParseEvidence(row.evidenceJson),
    publishedAt: row.publishedAt,
    lastVerifiedAt: row.lastVerifiedAt,
    usageCount: row.usageCount,
    helpfulCount: row.helpfulCount,
    notHelpfulCount: row.notHelpfulCount,
    status: row.status as PlaybookInfo["status"],
    createdBy: row.createdBy,
    sourceSessionId: row.sourceSessionId,
    reviewNote: row.reviewNote,
    reviewedBy: row.reviewedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function safeParseArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Imported image inventory: [{ file, caption }]. Malformed rows degrade to []. */
function safeParseImages(value: string | null): KnowledgeImage[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        file: typeof item.file === "string" ? item.file : "",
        caption: typeof item.caption === "string" ? item.caption : null,
      }))
      .filter((item) => item.file.length > 0);
  } catch {
    return [];
  }
}

function safeParseEvidence(value: string | null): KnowledgeEvidence | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" ? (parsed as KnowledgeEvidence) : null;
  } catch {
    return null;
  }
}

function toTaxonomyInfo(row: KnowledgeTaxonomyRow): TaxonomyInfo {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    type: row.type as TaxonomyInfo["type"],
    name: row.name,
    aliases: safeParseArray(row.aliasesJson),
    sortOrder: row.sortOrder,
  };
}

interface KnowledgeSearchRow {
  id: string;
  title: string;
  product: string | null;
  category: string | null;
  symptom: string | null;
  updated_at: string;
  version: number;
  error_codes_json: string;
  root_cause: string | null;
  steps_json: string | null;
  solution: string | null;
  tags_json: string | null;
  usage_count: number;
  helpful_count: number;
  not_helpful_count: number;
  type: string | null;
  origin: string | null;
  metadata_verified: number | null;
  source_title: string | null;
  rank?: number;
  snippet?: string;
}

function normalizeSearchText(value: string): string {
  return value
    .replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, " ")
    .toLowerCase()
    .trim();
}

function toSearchHits(rows: KnowledgeSearchRow[], tokens: string[]): KnowledgeSearchHit[] {
  const scored = rows.map((row) => {
    const fields: Array<[string, string]> = [
      ["标题", row.title],
      ["现象", row.symptom ?? ""],
      ["产品", row.product ?? ""],
      ["分类", row.category ?? ""],
      ["错误码", safeParseArray(row.error_codes_json).join(" ")],
      ["根因", row.root_cause ?? ""],
      ["步骤", row.steps_json ?? ""],
      ["方案", row.solution ?? ""],
      ["标签", safeParseArray(row.tags_json ?? "[]").join(" ")],
    ];
    const matchedFields = fields
      .filter(([, value]) => tokens.some((token) => value.toLowerCase().includes(token.toLowerCase())))
      .map(([label]) => label);
    const feedbackTotal = row.helpful_count + row.not_helpful_count;
    const feedbackRatio = feedbackTotal ? row.helpful_count / feedbackTotal : 0.5;
    const confidence = Math.min(1, feedbackTotal / 5);
    const feedbackBoost = 1 + (feedbackRatio - 0.5) * 0.2 * confidence;
    const base = row.rank !== undefined
      ? Math.max(0, -row.rank)
      : Math.min(0.9, 0.3 + matchedFields.length * 0.1);
    // Imports rank below reviewed session entries; human-confirmed metadata lifts
    // an entry back up. Matching only inside the body (e.g. a caption or table
    // name) leaves no labelled field, so say so instead of showing an empty list.
    const originFactor = row.origin === "dingtalk" ? IMPORT_SCORE_FACTOR : 1;
    const verifiedFactor = row.metadata_verified ? VERIFIED_SCORE_BOOST : 1;
    return {
      row,
      matchedFields: matchedFields.length ? matchedFields : row.rank !== undefined ? ["正文"] : [],
      adjusted: base * feedbackBoost * originFactor * verifiedFactor,
    };
  });
  const maxAdjusted = Math.max(...scored.map((item) => item.adjusted), 1e-9);
  return scored
    .sort((left, right) => right.adjusted - left.adjusted)
    .map(({ row, matchedFields, adjusted }) => ({
      id: row.id,
      title: row.title,
      product: row.product,
      category: row.category,
      symptom: row.symptom,
      snippet: row.snippet?.trim() || (row.symptom ?? row.title).slice(0, 160),
      score: Number((adjusted / maxAdjusted).toFixed(3)),
      matchedFields,
      updatedAt: row.updated_at,
      version: row.version,
      type: (row.type ?? "troubleshooting") as KnowledgeSearchHit["type"],
      origin: (row.origin ?? "session") as KnowledgeSearchHit["origin"],
      metadataVerified: Boolean(row.metadata_verified),
      sourceTitle: row.source_title ?? null,
    }));
}

export type { SessionMessage };
