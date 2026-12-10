import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppAgentEvent, TaskStatus } from "@workbench/shared";
import { Repository, NotFoundError, type WorkbenchDatabase } from "@workbench/database";
import { reloadDotEnv, type AgentRuntime, type EnvCredentialStore, type ProfileRuntimeConfig } from "@workbench/agent-runtime";
import type { AgentProfileInfo } from "@workbench/shared";
import { stage1Tools } from "@workbench/extensions";
import { toolCatalog } from "../tool-catalog.ts";
import type { ServerConfig } from "../config.ts";
import { EventBus } from "../event-bus.ts";
import type { ExtensionManager } from "../extension-manager.ts";
import { resolveStoredPath, toStoredPath } from "../storage-paths.ts";
import { deleteSessionFiles } from "../session-cleanup.ts";
import { scanOrphans, cleanOrphans } from "../maintenance.ts";
import { createBackup, listBackups } from "../backup.ts";
import { APP_VERSION } from "../version.ts";

export interface RouteDeps {
  server: FastifyInstance;
  config: ServerConfig;
  database: WorkbenchDatabase;
  runtime: AgentRuntime;
  eventBus: EventBus;
  extensions: ExtensionManager;
  credentials: EnvCredentialStore;
}

/** Resolves the caller's workspace. Team mode: the authenticated principal's
 * workspace (header cannot override it). Dev mode: header or default. */
function workspaceIdOf(request: FastifyRequest, config: ServerConfig): string {
  const principal = request.principal;
  if (principal && !principal.dev) return principal.workspaceId ?? config.teamWorkspaceId;
  const header = request.headers["x-workspace-id"];
  const value = Array.isArray(header) ? header[0] : header;
  return value ?? config.defaultWorkspaceId;
}

/** Team mode: a session is only addressable by its owner. Dev mode: open. */
function canAccessSession(request: FastifyRequest, session: { userId: string | null }): boolean {
  const principal = request.principal;
  if (!principal || principal.dev) return true;
  return session.userId === principal.userId;
}

function actorId(request: FastifyRequest): string | null {
  return request.principal?.userId ?? null;
}

/** 首条消息自动生成会话名：取第一行、去掉客套前缀，最多 20 字。 */
const SESSION_TITLE_MAX = 20;
function deriveSessionTitle(text: string): string | null {
  const lines = text.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
  const line = lines.find((part) => !/^(你好|您好|hi|hello|在吗|在么)[！!。.\s]*$/iu.test(part)) ?? lines[0] ?? "";
  let title = line
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[>*\-•\s]+/, "")
    .trim();
  const prefixes = /^(你好|您好|请问|请|麻烦|帮我|帮忙|我想|需要你|能否|可以)[，,。！!：:\s]*/u;
  while (prefixes.test(title)) title = title.replace(prefixes, "").trim();
  title = title.replace(/[。！？!?；;：:，,、\s]+$/u, "").trim();
  if (!title) title = line.replace(/[。！？!?；;：:，,、\s]+$/u, "").trim();
  if ([...title].length < 2) return null;
  const chars = [...title];
  const truncated = chars.length > SESSION_TITLE_MAX ? `${chars.slice(0, SESSION_TITLE_MAX - 1).join("")}…` : title;
  return truncated.replace(/[的了吗呢啊呀哦]+$/u, "").trim() || truncated;
}

function workspaceDir(config: ServerConfig, workspaceId: string): string {
  const dir = `${config.workspaceRoot}/${workspaceId}`;
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Per-session working directory: workspaces/<wid>/<sessionId>. */
function sessionCwd(config: ServerConfig, workspaceId: string, sessionId: string): string {
  const dir = `${workspaceDir(config, workspaceId)}/${sessionId}`;
  mkdirSync(dir, { recursive: true });
  return dir;
}

function fail(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ error: message });
}

/** Resolve a stored Agent Profile into runtime config. Empty JSON arrays fall back to defaults. */
function profileConfig(profile: AgentProfileInfo | null, capabilityId?: string | null): ProfileRuntimeConfig {
  if (!profile) return {};
  return {
    ...(profile.modelProvider && profile.modelId
      ? { model: { provider: profile.modelProvider, modelId: profile.modelId } }
      : {}),
    ...(profile.tools.length ? { tools: profile.tools } : {}),
    ...(profile.skills.length ? { skills: profile.skills } : {}),
    ...(profile.systemPrompt ? { systemPrompt: profile.systemPrompt } : {}),
    ...(capabilityId ? { capabilityId } : {}),
  };
}

/** Read real skills from resources/skills/*\/SKILL.md frontmatter. */
function discoverSkills(root: string): Array<{ name: string; description: string; enabled: boolean }> {
  if (!existsSync(root)) return [];
  const result: Array<{ name: string; description: string; enabled: boolean }> = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = join(root, entry.name, "SKILL.md");
    if (!existsSync(skillFile)) continue;
    const text = readFileSync(skillFile, "utf-8");
    const frontmatter = text.match(/^---\s*\n([\s\S]*?)\n---/)?.[1] ?? "";
    const name = frontmatter.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? entry.name;
    const description = frontmatter.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
    result.push({ name, description, enabled: true });
  }
  return result;
}

export function registerRoutes({ server, config, database, runtime, eventBus, extensions, credentials }: RouteDeps): void {
  const repo = new Repository(database);
  repo.ensureDefaultWorkspace(config.defaultWorkspaceId, config.defaultWorkspaceName);
  repo.ensureDefaultProfile(config.defaultWorkspaceId);

  // B1 fix: enforce workspace ownership on every :wid route. In dev mode the
  // caller declares its workspace via x-workspace-id (or the default); a mismatch
  // with the URL's :wid is rejected. This does NOT replace real authentication,
  // but it stops one workspace from addressing another workspace's resources by
  // simply editing the URL. Production must swap workspaceIdOf() for a real
  // authenticated principal.
  server.addHook("preHandler", async (request, reply) => {
    const params = request.params as { wid?: string } | undefined;
    const wid = params?.wid;
    if (!wid) return;
    const callerWorkspace = workspaceIdOf(request, config);
    if (callerWorkspace !== wid) {
      reply.status(403).send({ error: `Access denied: workspace ${callerWorkspace} cannot access ${wid}` });
    }
  });

  server.get("/api/health", async () => ({
    ok: true,
    version: APP_VERSION,
    workspaceMode: config.devAuth ? "dev-single-user" : "production",
    tools: toolCatalog().map((tool) => tool.name),
  }));

  // ---- Admin maintenance: orphan scan & cleanup (docs/数据存储清单.md §10) ----

  server.get("/api/admin/maintenance/orphans", async () => scanOrphans(database, config.dataRoot));

  server.post("/api/admin/maintenance/orphans/clean", async (request) => {
    const result = cleanOrphans(database, config.dataRoot);
    repo.appendAudit({
      workspaceId: workspaceIdOf(request, config),
      userId: actorId(request),
      action: "maintenance.cleanup",
      resourceType: "maintenance",
      resourceId: "orphans",
      detail: `files=${result.deletedFiles} dirs=${result.deletedDirs} freed=${result.freedBytes} uploadsRows=${result.danglingUploadRows} feedbackRows=${result.danglingFeedbackRows}`,
    });
    return result;
  });

  server.get("/api/admin/maintenance/backups", async () => listBackups(config.dataRoot));

  server.post("/api/admin/maintenance/backups", async (request) => {
    const entry = await createBackup(database, config.dataRoot);
    repo.appendAudit({
      workspaceId: workspaceIdOf(request, config),
      userId: actorId(request),
      action: "maintenance.backup",
      resourceType: "backup",
      resourceId: entry.name,
      detail: `size=${entry.sizeBytes} db=${entry.databaseSizeBytes}`,
    });
    return entry;
  });

  // Single source for the capability editor's tool checklist. Serving it (instead of
  // a static list in the web app) is what guarantees a tool cannot be callable
  // without being maintainable on the card, or listed without being registrable.
  server.get("/api/tools/catalog", async () => toolCatalog());

  // B3: credential rotation without a process restart. Never returns secrets.
  server.get("/api/credentials", async () => ({
    providers: credentials.configuredProviders(),
  }));

  server.post("/api/credentials/refresh", async (_request, reply) => {
    if (!existsSync(config.envFile)) return fail(reply, 404, `${config.envFile} not found`);
    const changed = reloadDotEnv(readFileSync(config.envFile, "utf-8"));
    for (const provider of credentials.configuredProviders()) credentials.clearOverride(provider);
    return { reloaded: changed };
  });

  server.put("/api/credentials/:provider", async (request, reply) => {
    const { provider } = request.params as { provider: string };
    const body = request.body as { key?: string };
    if (!body?.key?.trim()) return fail(reply, 400, "key is required");
    // Runtime-only override: never written to disk, lost on restart.
    credentials.setOverride(provider, body.key.trim());
    return { provider, configured: true };
  });

  server.get("/api/workspaces", async () => repo.listWorkspaces());

  server.post("/api/workspaces", async (request, reply) => {
    const body = request.body as { id?: string; name?: string };
    const id = body.id ?? randomUUID();
    if (repo.getWorkspace(id)) return fail(reply, 409, `Workspace ${id} exists`);
    const workspace = repo.createWorkspace(id, body.name ?? id);
    repo.ensureDefaultProfile(id);
    workspaceDir(config, id);
    return reply.status(201).send(workspace);
  });

  server.get("/api/workspaces/:wid/sessions", async (request) => {
    const { wid } = request.params as { wid: string };
    const principal = request.principal;
    return repo.listSessions(wid, principal && !principal.dev ? principal.userId ?? undefined : undefined);
  });

  server.post("/api/workspaces/:wid/sessions", async (request, reply) => {
    const { wid } = request.params as { wid: string };
    if (!repo.getWorkspace(wid)) return fail(reply, 404, `Workspace ${wid} not found`);
    const body = (request.body ?? {}) as { name?: string; agentProfileId?: string; capabilityId?: string };
    // Members must start from a capability; generic sessions are admin/debug only.
    if (!body.capabilityId && request.principal?.role !== "admin") {
      return fail(reply, 400, "请从能力中心选择能力后再新建会话");
    }
    // M2: launching from a capability card binds its profile and records the link.
    let capabilityId: string | null = null;
    let profileId = body.agentProfileId ?? "default";
    let sessionName = body.name ?? null;
    if (body.capabilityId) {
      const capability = repo.getCapability(body.capabilityId);
      const isAdmin = request.principal?.role === "admin";
      if (!capability || capability.workspaceId !== wid || (capability.status !== "published" && !isAdmin)) {
        return fail(reply, 404, `Capability ${body.capabilityId} not found`);
      }
      capabilityId = capability.id;
      profileId = capability.profileId;
      sessionName = sessionName ?? capability.name;
    }
    const id = randomUUID();
    const cwd = sessionCwd(config, wid, id);
    const profile = repo.getAgentProfile(wid, profileId);
    const created = await runtime.createSession({ workspaceId: wid, cwd, id, profile: profileConfig(profile, capabilityId) });
    const info = repo.createSession({
      id,
      workspaceId: wid,
      userId: actorId(request),
      capabilityId,
      name: sessionName,
      cwd: toStoredPath(config.dataRoot, cwd),
      agentProfileId: profileId,
    });
    const updated = repo.updateSession(wid, id, {
      sessionFile: created.sessionFile ? toStoredPath(config.dataRoot, created.sessionFile) : null,
      currentModel: created.model,
    });
    // Wire application-layer events into SSE + task/session state. One subscription per session.
    runtime.subscribe(id, (event) => handleAppEvent(event, { wid, id, repo, eventBus }));
    repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "session.create", resourceType: "session", resourceId: id });
    return reply.status(201).send({ ...info, ...updated });
  });

  server.get("/api/workspaces/:wid/sessions/:sid", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    try {
      const session = repo.getSession(wid, sid);
      if (!canAccessSession(request, session)) return fail(reply, 404, `Session ${sid} not found`);
      return session;
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.patch("/api/workspaces/:wid/sessions/:sid", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    const body = request.body as { name?: string };
    if (typeof body?.name !== "string") return fail(reply, 400, "name is required");
    try {
      if (!canAccessSession(request, repo.getSession(wid, sid))) return fail(reply, 404, `Session ${sid} not found`);
      const updated = repo.updateSession(wid, sid, { name: body.name.trim() || null });
      repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "session.rename", resourceType: "session", resourceId: sid });
      return updated;
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.get("/api/workspaces/:wid/sessions/:sid/history", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    try {
      if (!canAccessSession(request, repo.getSession(wid, sid))) return fail(reply, 404, `Session ${sid} not found`);
      await ensureLive(wid, sid, repo, runtime, config, eventBus);
      return await runtime.getHistory(sid);
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.delete("/api/workspaces/:wid/sessions/:sid", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    const query = request.query as { hard?: string };
    const hard = query.hard === "true";
    try {
      const row = repo.getSessionRow(wid, sid);
      if (!canAccessSession(request, row)) return fail(reply, 404, `Session ${sid} not found`);
      await runtime.disposeSession(sid);
      if (hard) {
        // A6: hard delete — remove Pi's JSONL transcript, app records and every
        // on-disk artifact the session owns (uploads, workspace dir). Knowledge
        // entries keep their own copies under data/knowledge/, so they survive.
        const uploadRows = repo.listUploads(wid, sid);
        const sessionFile = resolveStoredPath(config.dataRoot, row.sessionFile);
        repo.deleteSession(wid, sid);
        if (sessionFile && existsSync(sessionFile)) {
          try { unlinkSync(sessionFile); } catch (error) { console.warn(`[server] could not delete session file ${sessionFile}`, error); }
        }
        const cleanup = deleteSessionFiles({ dataRoot: config.dataRoot, workspaceId: wid, sessionId: sid, uploads: uploadRows });
        if (cleanup.removedDirs.length > 0) {
          console.log(`[server] session ${sid} cleaned: ${cleanup.deletedFiles} upload file(s), ${cleanup.removedDirs.length} dir(s)`);
        }
        repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "session.delete", resourceType: "session", resourceId: sid });
        return { deleted: true, id: sid, cleanup: { deletedFiles: cleanup.deletedFiles, removedDirs: cleanup.removedDirs.length } };
      }
      const archived = repo.archiveSession(wid, sid);
      repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "session.archive", resourceType: "session", resourceId: sid });
      return archived;
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.post("/api/workspaces/:wid/sessions/:sid/messages", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    const body = request.body as { text?: string; uploadIds?: string[] };
    if (!body?.text) return fail(reply, 400, "text is required");
    try {
      const session = repo.getSession(wid, sid);
      if (!canAccessSession(request, session)) return fail(reply, 404, `Session ${sid} not found`);
      // M3: attachments owned by the caller and bound to this session.
      const images: Array<{ data: string; mimeType: string }> = [];
      const textPaths: string[] = [];
      for (const uploadId of body.uploadIds ?? []) {
        const upload = repo.getUpload(uploadId);
        const principal = request.principal;
        const mine = upload && upload.sessionId === sid && (!principal || principal.dev || upload.userId === principal.userId);
        if (!mine) return fail(reply, 404, `Upload ${uploadId} not found`);
        const storedPath = resolveStoredPath(config.dataRoot, upload!.storedPath);
        if (!storedPath) return fail(reply, 404, `Upload ${uploadId} not found`);
        if (upload!.mimeType.startsWith("image/")) {
          images.push({ data: readFileSync(storedPath).toString("base64"), mimeType: upload!.mimeType });
        } else {
          textPaths.push(`${storedPath}（${upload!.filename}）`);
        }
      }
      const text = textPaths.length
        ? `${body.text}\n\n[附件文件] 请用 read 工具读取以下路径并结合问题分析：\n${textPaths.map((path) => `- ${path}`).join("\n")}`
        : body.text;
      await ensureLive(wid, sid, repo, runtime, config, eventBus);
      const firstMessage = !repo.listTasks(wid, sid).some((task) => task.kind === "agent_message");
      if (firstMessage && !body.text.startsWith("请把本次排查沉淀")) {
        const capabilityName = session.capabilityId ? repo.getCapability(session.capabilityId)?.name ?? null : null;
        // 只在默认名（空或能力名）时自动命名，保留用户手动改名。
        if (!session.name || session.name === capabilityName) {
          const title = deriveSessionTitle(body.text);
          if (title) repo.updateSession(wid, sid, { name: title });
        }
      }
      const task = repo.createTask({ id: randomUUID(), workspaceId: wid, sessionId: sid, kind: "agent_message", input: body.text });
      repo.updateTask(wid, task.id, "running");
      repo.updateSession(wid, sid, { status: "running" });
      repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "task.start", resourceType: "task", resourceId: task.id, detail: body.text.slice(0, 200) });
      activeTasks.set(sid, task.id);
      // M2: submit asynchronously. Long agent runs must not hold the HTTP
      // request open (dev proxies drop slow sockets); progress and terminal
      // state arrive via SSE events, with a fallback only if still running.
      runtime
        .sendMessage(sid, text, task.id, images)
        .then(() => {
          // B2: events own terminal state; never overwrite e.g. interrupted.
          const current = repo.getTask(wid, task.id);
          if (current.status === "running") {
            repo.updateTask(wid, task.id, "completed");
            repo.updateSession(wid, sid, { status: "completed" });
          }
          activeTasks.delete(sid);
        })
        .catch((error) => {
          const taskId = activeTasks.get(sid);
          if (taskId) {
            repo.updateTask(wid, taskId, "failed", String(error));
            repo.updateSession(wid, sid, { status: "failed" });
            activeTasks.delete(sid);
          }
        });
      return reply.status(202).send({ taskId: task.id, queued: true });
    } catch (error) {
      return fail(reply, 500, String(error));
    }
  });

  server.post("/api/workspaces/:wid/sessions/:sid/steer", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    const body = request.body as { text?: string };
    if (!body?.text) return fail(reply, 400, "text is required");
    try {
      if (!canAccessSession(request, repo.getSession(wid, sid))) return fail(reply, 404, `Session ${sid} not found`);
      await ensureLive(wid, sid, repo, runtime, config, eventBus);
      const disposition = await runtime.steer(sid, body.text);
      repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "session.steer", resourceType: "session", resourceId: sid });
      return { disposition };
    } catch (error) {
      return fail(reply, 500, String(error));
    }
  });

  // 思考强度：会话级设置，SDK 按模型能力钳制并持久化到会话文件。
  const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

  server.get("/api/workspaces/:wid/sessions/:sid/thinking-level", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    try {
      if (!canAccessSession(request, repo.getSession(wid, sid))) return fail(reply, 404, `Session ${sid} not found`);
      await ensureLive(wid, sid, repo, runtime, config, eventBus);
      return runtime.getThinkingLevel(sid);
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.post("/api/workspaces/:wid/sessions/:sid/thinking-level", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    const body = request.body as { level?: string };
    if (!body?.level || !THINKING_LEVELS.has(body.level)) {
      return fail(reply, 400, "level must be one of off/minimal/low/medium/high/xhigh/max");
    }
    try {
      if (!canAccessSession(request, repo.getSession(wid, sid))) return fail(reply, 404, `Session ${sid} not found`);
      await ensureLive(wid, sid, repo, runtime, config, eventBus);
      const result = runtime.setThinkingLevel(sid, body.level);
      repo.appendAudit({
        workspaceId: wid,
        userId: actorId(request),
        action: "session.thinking_level",
        resourceType: "session",
        resourceId: sid,
        detail: body.level,
      });
      return result;
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.post("/api/workspaces/:wid/sessions/:sid/interrupt", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    try {
      if (!canAccessSession(request, repo.getSession(wid, sid))) return fail(reply, 404, `Session ${sid} not found`);
      await runtime.interrupt(sid);
      repo.updateSession(wid, sid, { status: "interrupted" });
      const taskId = activeTasks.get(sid);
      if (taskId) {
        repo.updateTask(wid, taskId, "interrupted");
        activeTasks.delete(sid);
      }
      repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "session.interrupt", resourceType: "session", resourceId: sid });
      return { interrupted: true };
    } catch (error) {
      return fail(reply, 500, String(error));
    }
  });

  server.get("/api/workspaces/:wid/sessions/:sid/events", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    try {
      if (!canAccessSession(request, repo.getSession(wid, sid))) return fail(reply, 404, `Session ${sid} not found`);
    } catch (error) {
      return fail(reply, 404, String(error));
    }
    await ensureLive(wid, sid, repo, runtime, config, eventBus);
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const send = (event: AppAgentEvent) => {
      raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    send({
      type: "session_updated",
      sessionId: sid,
      workspaceId: wid,
      timestamp: new Date().toISOString(),
    });
    const unsubscribe = eventBus.subscribe(sid, send);
    const heartbeat = setInterval(() => raw.write(": keep-alive\n\n"), 15_000);
    request.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  server.get("/api/workspaces/:wid/tasks", async (request) => {
    const { wid } = request.params as { wid: string };
    const principal = request.principal;
    const tasks = repo.listTasks(wid);
    if (!principal || principal.dev) return tasks;
    const mine = new Set(repo.listSessions(wid, principal.userId ?? undefined).map((session) => session.id));
    return tasks.filter((task) => task.sessionId && mine.has(task.sessionId));
  });

  server.get("/api/workspaces/:wid/tasks/:tid", async (request, reply) => {
    const { wid, tid } = request.params as { wid: string; tid: string };
    try {
      const task = repo.getTask(wid, tid);
      const principal = request.principal;
      if (principal && !principal.dev && task.sessionId) {
        const session = repo.getSession(wid, task.sessionId);
        if (!canAccessSession(request, session)) return fail(reply, 404, `Task ${tid} not found`);
      }
      // Execution record: if the task belongs to a session, include its transcript
      // so the task detail shows what actually happened.
      let execution: Awaited<ReturnType<AgentRuntime["getHistory"]>> = [];
      if (task.sessionId && runtime.hasSession(task.sessionId)) {
        execution = await runtime.getHistory(task.sessionId);
      }
      return { ...task, execution };
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.get("/api/workspaces/:wid/audit", async (request) => {
    const { wid } = request.params as { wid: string };
    const query = (request.query ?? {}) as {
      userId?: string;
      action?: string;
      resourceType?: string;
      from?: string;
      to?: string;
      limit?: string;
      offset?: string;
    };
    const str = (value: string | undefined) => (value && value.trim() ? value.trim() : undefined);
    const num = (value: string | undefined) => (value && Number.isFinite(Number(value)) ? Number(value) : undefined);
    return repo.queryAuditLogs(wid, {
      userId: str(query.userId),
      action: str(query.action),
      resourceType: str(query.resourceType),
      from: str(query.from),
      to: str(query.to),
      limit: num(query.limit),
      offset: num(query.offset),
    });
  });

  server.get("/api/workspaces/:wid/extensions", async (request) => {
    const { wid } = request.params as { wid: string };
    return extensions.list(repo, wid);
  });

  server.post("/api/workspaces/:wid/extensions/:name/enabled", async (request, reply) => {
    const { wid, name } = request.params as { wid: string; name: string };
    const body = request.body as { enabled?: boolean };
    if (typeof body?.enabled !== "boolean") return fail(reply, 400, "enabled (boolean) is required");
    if (!extensions.setEnabled(repo, wid, name, body.enabled)) return fail(reply, 404, `Extension ${name} not found`);
    repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: body.enabled ? "extension.enable" : "extension.disable", resourceType: "extension", resourceId: name });
    return { name, enabled: body.enabled };
  });

  // A3: create/update an Agent Profile (model, tool allowlist, skill allowlist).
  server.put("/api/workspaces/:wid/profiles/:pid", async (request, reply) => {
    const { wid, pid } = request.params as { wid: string; pid: string };
    const body = request.body as {
      name?: string;
      modelProvider?: string | null;
      modelId?: string | null;
      tools?: string[];
      skills?: string[];
      systemPrompt?: string | null;
    };
    if (!body?.name?.trim()) return fail(reply, 400, "name is required");
    if (body.tools && !Array.isArray(body.tools)) return fail(reply, 400, "tools must be an array");
    if (body.skills && !Array.isArray(body.skills)) return fail(reply, 400, "skills must be an array");
    const profile = repo.upsertAgentProfile({
      id: pid,
      workspaceId: wid,
      name: body.name.trim(),
      modelProvider: body.modelProvider ?? null,
      modelId: body.modelId ?? null,
      tools: body.tools ?? [],
      skills: body.skills ?? [],
      systemPrompt: body.systemPrompt ?? null,
    });
    repo.appendAudit({ workspaceId: wid, userId: actorId(request), action: "profile.upsert", resourceType: "profile", resourceId: pid });
    return reply.status(200).send(profile);
  });

  server.get("/api/workspaces/:wid/settings", async (request) => {
    const { wid } = request.params as { wid: string };
    return {
      workspace: repo.getWorkspace(wid),
      profiles: repo.listAgentProfiles(wid),
      extensions: extensions.list(repo, wid),
      skills: discoverSkills(config.skillsRoot),
      model: config.model ?? null,
      // The single catalog the UI renders and the publish gate validates against.
      // Every entry here is registrable; anything omitted is not callable.
      tools: toolCatalog(),
    };
  });
}

/** activeTasks[sid] = taskId currently awaiting a run reply. */
const activeTasks = new Map<string, string>();

interface EventHandlerDeps {
  wid: string;
  id: string;
  repo: Repository;
  eventBus: EventBus;
}

function handleAppEvent(event: AppAgentEvent, deps: EventHandlerDeps): void {
  deps.eventBus.publish(deps.id, event);
  const taskId = activeTasks.get(deps.id);
  if (!taskId) return;
  if (event.type === "agent_error") {
    deps.repo.updateTask(deps.wid, taskId, "failed", event.message);
  } else if (event.type === "execution_interrupted") {
    deps.repo.updateTask(deps.wid, taskId, "interrupted");
  }
}

async function ensureLive(
  wid: string,
  sid: string,
  repo: Repository,
  runtime: AgentRuntime,
  config: ServerConfig,
  eventBus: EventBus,
): Promise<void> {
  if (runtime.hasSession(sid)) return;
  const row = repo.getSessionRow(wid, sid);
  const sessionFile = resolveStoredPath(config.dataRoot, row.sessionFile);
  if (!sessionFile) throw new Error(`Session ${sid} has no persisted session file`);
  // Restore with the same profile config the session was created with.
  const profile = row.agentProfileId ? repo.getAgentProfile(wid, row.agentProfileId) : null;
  // Migrate legacy sessions that used the shared workspace root as cwd.
  const legacyRoot = workspaceDir(config, wid);
  const storedCwd = resolveStoredPath(config.dataRoot, row.cwd);
  const cwd = !storedCwd || storedCwd === legacyRoot ? sessionCwd(config, wid, sid) : storedCwd;
  if (cwd !== storedCwd) repo.updateSession(wid, sid, { cwd: toStoredPath(config.dataRoot, cwd) });
  await runtime.resumeSession(sid, sessionFile, cwd, wid, profileConfig(profile, row.capabilityId));
  runtime.subscribe(sid, (event) => {
    // Rebind after restart; bus subscriptions from dead SSE clients are gone.
    handleAppEvent(event, { wid, id: sid, repo, eventBus });
  });
}
