import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Repository, NotFoundError, type WorkbenchDatabase } from "@workbench/database";
import type { AgentProfileInfo, CapabilityInfo } from "@workbench/shared";
import type { EnvCredentialStore } from "@workbench/agent-runtime";
import type { ServerConfig } from "../config.ts";
import { isKnownTool } from "../tool-catalog.ts";

export interface CapabilityRouteDeps {
  server: FastifyInstance;
  config: ServerConfig;
  database: WorkbenchDatabase;
  credentials: EnvCredentialStore;
}

interface ProfileInput {
  modelProvider?: string | null;
  modelId?: string | null;
  tools?: string[];
  skills?: string[];
  systemPrompt?: string | null;
}

interface CapabilityInput {
  name?: string;
  description?: string | null;
  icon?: string | null;
  category?: string | null;
  intro?: string | null;
  examples?: string[];
  sortOrder?: number;
  dbConnectionIds?: string[];
  profile?: ProfileInput;
}

function fail(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ error: message });
}

function workspaceOf(request: FastifyRequest, config: ServerConfig): string {
  const principal = request.principal;
  if (principal && !principal.dev) return principal.workspaceId ?? config.teamWorkspaceId;
  const header = request.headers["x-workspace-id"];
  return (Array.isArray(header) ? header[0] : header) ?? config.defaultWorkspaceId;
}

/** Skill names actually present under resources/skills (frontmatter name wins). */
export function discoverSkillNames(root: string): Array<{ name: string; description: string; dir: string; folder: string }> {
  if (!existsSync(root)) return [];
  const result: Array<{ name: string; description: string; dir: string; folder: string }> = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = join(root, entry.name, "SKILL.md");
    if (!existsSync(skillFile)) continue;
    const text = readFileSync(skillFile, "utf-8");
    const frontmatter = text.match(/^---\s*\n([\s\S]*?)\n---/)?.[1] ?? "";
    const name = frontmatter.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? entry.name;
    const description = frontmatter.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
    result.push({ name, description, dir: join(root, entry.name), folder: entry.name });
  }
  return result;
}

const SKILL_EDIT_MAX = 512 * 1024;
const SKILL_FOLDER_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

function parseSkillFrontmatter(content: string): { name: string; description: string } | null {
  const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!block) return null;
  const name = block.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "";
  const description = block.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
  return name && description ? { name, description } : null;
}

/** Validate capability database links against the current workspace. */
function parseDbConnectionIds(
  repo: Repository,
  workspaceId: string,
  raw: unknown,
): { ids: string[]; error: string | null } {
  if (raw === undefined) return { ids: [], error: null };
  if (!Array.isArray(raw)) return { ids: [], error: "数据库连接参数格式不正确" };
  const ids = [
    ...new Set(
      raw
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim()),
    ),
  ];
  const known = new Set(repo.listDbConnections(workspaceId).map((connection) => connection.id));
  const missing = ids.find((id) => !known.has(id));
  return missing ? { ids: [], error: `数据库连接不存在：${missing}` } : { ids, error: null };
}

/** Publish gate: every referenced skill and tool must exist, and the model needs credentials. */
function publishBlockers(
  profile: AgentProfileInfo,
  skillsRoot: string,
  config: ServerConfig,
  credentials: EnvCredentialStore,
  dbConnectionIds: string[] = [],
): string[] {
  const problems: string[] = [];
  const known = new Set(discoverSkillNames(skillsRoot).map((skill) => skill.name));
  for (const skill of profile.skills) {
    if (!known.has(skill)) problems.push(`Skill 不存在：${skill}`);
  }
  // The allowlist is authoritative at runtime, so an unknown name here means the
  // card promises something the Agent can never call.
  for (const tool of profile.tools) {
    if (!isKnownTool(tool)) problems.push(`工具不存在：${tool}`);
  }
  const dbTools = profile.tools.filter((tool) => tool.startsWith("db_"));
  if (dbTools.length) {
    if (dbConnectionIds.length === 0) {
      problems.push("已勾选数据库工具但未配置数据库连接");
    }
    if (!dbTools.includes("db_list_connections")) {
      problems.push("启用数据库工具时必须同时勾选 db_list_connections");
    }
  }
  const provider = profile.modelProvider ?? config.model?.provider;
  if (!provider) problems.push("未配置模型（profile 与全局均为空）");
  else if (!credentials.configuredProviders().includes(provider)) problems.push(`模型 provider 未配置凭证：${provider}`);
  return problems;
}

export function registerCapabilityRoutes({ server, config, database, credentials }: CapabilityRouteDeps): void {
  const repo = new Repository(database);

  const withProfile = (capability: CapabilityInfo) => ({
    ...capability,
    profile: repo.getAgentProfile(capability.workspaceId, capability.profileId),
    dbConnectionIds: repo.listCapabilityDbConnections(capability.id),
  });

  // ---- Member surface: published cards only ----

  server.get("/api/capabilities", async (request) => {
    const wid = workspaceOf(request, config);
    return repo.listCapabilities(wid, "published").map(withProfile);
  });

  server.get("/api/capabilities/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const capability = repo.getCapability(id);
    const isAdmin = request.principal?.role === "admin";
    if (!capability || (capability.status !== "published" && !isAdmin)) {
      return fail(reply, 404, `Capability ${id} not found`);
    }
    return withProfile(capability);
  });

  // ---- Admin surface ----

  server.get("/api/admin/capabilities", async (request) => {
    const wid = workspaceOf(request, config);
    return repo.listCapabilities(wid).map(withProfile);
  });

  server.post("/api/admin/capabilities", async (request, reply) => {
    const wid = workspaceOf(request, config);
    const body = (request.body ?? {}) as CapabilityInput;
    if (!body.name?.trim()) return fail(reply, 400, "name is required");
    const dbConnections = parseDbConnectionIds(repo, wid, body.dbConnectionIds);
    if (dbConnections.error) return fail(reply, 400, dbConnections.error);
    const id = randomUUID();
    const profileId = `cap-${id}`;
    repo.upsertAgentProfile({ id: profileId, workspaceId: wid, name: body.name.trim(), ...profileFields(body.profile) });
    const capability = repo.createCapability({
      id,
      workspaceId: wid,
      name: body.name.trim(),
      description: body.description ?? null,
      icon: body.icon ?? null,
      category: body.category ?? null,
      profileId,
      intro: body.intro ?? null,
      examples: body.examples ?? [],
      sortOrder: body.sortOrder ?? 0,
    });
    repo.setCapabilityDbConnections(id, dbConnections.ids);
    repo.appendAudit({ workspaceId: wid, userId: request.principal?.userId, action: "capability.create", resourceType: "capability", resourceId: id });
    return reply.status(201).send(withProfile(capability));
  });

  server.put("/api/admin/capabilities/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const body = (request.body ?? {}) as CapabilityInput;
    const existing = repo.getCapability(id);
    if (!existing || existing.workspaceId !== wid) return fail(reply, 404, `Capability ${id} not found`);
    if (!body.name?.trim()) return fail(reply, 400, "name is required");
    const dbConnections =
      body.dbConnectionIds === undefined
        ? null
        : parseDbConnectionIds(repo, wid, body.dbConnectionIds);
    if (dbConnections?.error) return fail(reply, 400, dbConnections.error);
    if (body.profile) {
      repo.upsertAgentProfile({ id: existing.profileId, workspaceId: wid, name: body.name.trim(), ...profileFields(body.profile) });
    }
    const updated = repo.updateCapability(id, {
      name: body.name.trim(),
      description: body.description ?? null,
      icon: body.icon ?? null,
      category: body.category ?? null,
      intro: body.intro ?? null,
      examples: body.examples ?? [],
      sortOrder: body.sortOrder ?? existing.sortOrder,
    });
    if (dbConnections) repo.setCapabilityDbConnections(id, dbConnections.ids);
    repo.appendAudit({ workspaceId: wid, userId: request.principal?.userId, action: "capability.update", resourceType: "capability", resourceId: id });
    return withProfile(updated);
  });

  server.post("/api/admin/capabilities/:id/status", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const body = request.body as { status?: string };
    if (body?.status !== "published" && body?.status !== "offline" && body?.status !== "draft") {
      return fail(reply, 400, "status must be published / offline / draft");
    }
    const existing = repo.getCapability(id);
    if (!existing || existing.workspaceId !== wid) return fail(reply, 404, `Capability ${id} not found`);
    if (body.status === "published") {
      const profile = repo.getAgentProfile(wid, existing.profileId);
      const blockers = profile
        ? publishBlockers(
            profile,
            config.skillsRoot,
            config,
            credentials,
            repo.listCapabilityDbConnections(id),
          )
        : ["绑定的 Profile 不存在"];
      if (blockers.length) return fail(reply, 400, `无法发布：${blockers.join("；")}`);
    }
    const updated = repo.updateCapability(id, { status: body.status });
    repo.appendAudit({ workspaceId: wid, userId: request.principal?.userId, action: `capability.${body.status}`, resourceType: "capability", resourceId: id });
    return withProfile(updated);
  });

  server.delete("/api/admin/capabilities/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const existing = repo.getCapability(id);
    if (!existing || existing.workspaceId !== wid) return fail(reply, 404, `Capability ${id} not found`);
    try {
      repo.deleteCapability(id);
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
    repo.appendAudit({ workspaceId: wid, userId: request.principal?.userId, action: "capability.delete", resourceType: "capability", resourceId: id });
    return { deleted: true, id };
  });

  // Skill inventory + SKILL.md maintenance (files under resources/skills).
  server.get("/api/admin/skills", async (request) => {
    const wid = workspaceOf(request, config);
    const caps = repo.listCapabilities(wid);
    return discoverSkillNames(config.skillsRoot).map((skill) => ({
      name: skill.name,
      description: skill.description,
      folder: skill.folder,
      referencedBy: caps
        .filter((capability) => repo.getAgentProfile(wid, capability.profileId)?.skills.includes(skill.name))
        .map((capability) => capability.name),
    }));
  });

  server.get("/api/admin/skills/:folder/file", async (request, reply) => {
    const { folder } = request.params as { folder: string };
    if (!SKILL_FOLDER_RE.test(folder)) return fail(reply, 400, "非法 Skill 目录名");
    const file = join(config.skillsRoot, folder, "SKILL.md");
    if (!existsSync(file)) return fail(reply, 404, `Skill ${folder} 不存在`);
    const content = readFileSync(file, "utf-8");
    return { folder, name: parseSkillFrontmatter(content)?.name ?? folder, content };
  });

  server.post("/api/admin/skills", { bodyLimit: SKILL_EDIT_MAX * 2 }, async (request, reply) => {
    const wid = workspaceOf(request, config);
    const content = (request.body as { content?: string })?.content?.replace(/^\uFEFF/, "");
    if (!content?.trim()) return fail(reply, 400, "content is required");
    if (Buffer.byteLength(content, "utf8") > SKILL_EDIT_MAX) return fail(reply, 400, "SKILL.md 超过 512KB 上限");
    const meta = parseSkillFrontmatter(content);
    if (!meta) return fail(reply, 400, "SKILL.md 需要 YAML frontmatter 且包含 name 与 description");
    if (!SKILL_FOLDER_RE.test(meta.name)) {
      return fail(reply, 400, "name 只能使用小写字母、数字、连字符（2-64 位）");
    }
    const dir = join(config.skillsRoot, meta.name);
    if (existsSync(dir)) return fail(reply, 409, `Skill ${meta.name} 已存在`);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), content, "utf8");
    } catch (error) {
      return fail(reply, 500, `写入失败：${String(error)}`);
    }
    repo.appendAudit({
      workspaceId: wid,
      userId: request.principal?.userId,
      action: "skill.create",
      resourceType: "skill",
      resourceId: meta.name,
    });
    return reply.status(201).send({ folder: meta.name, name: meta.name });
  });

  server.put("/api/admin/skills/:folder/file", { bodyLimit: SKILL_EDIT_MAX * 2 }, async (request, reply) => {
    const { folder } = request.params as { folder: string };
    if (!SKILL_FOLDER_RE.test(folder)) return fail(reply, 400, "非法 Skill 目录名");
    const file = join(config.skillsRoot, folder, "SKILL.md");
    if (!existsSync(file)) return fail(reply, 404, `Skill ${folder} 不存在`);
    const content = (request.body as { content?: string })?.content?.replace(/^\uFEFF/, "");
    if (!content?.trim()) return fail(reply, 400, "content is required");
    if (Buffer.byteLength(content, "utf8") > SKILL_EDIT_MAX) return fail(reply, 400, "SKILL.md 超过 512KB 上限");
    const meta = parseSkillFrontmatter(content);
    if (!meta) return fail(reply, 400, "SKILL.md 需要 YAML frontmatter 且包含 name 与 description");
    if (meta.name !== folder) return fail(reply, 400, "frontmatter name 必须与目录名一致");
    try {
      writeFileSync(file, content, "utf8");
    } catch (error) {
      return fail(reply, 500, `写入失败：${String(error)}`);
    }
    repo.appendAudit({
      workspaceId: workspaceOf(request, config),
      userId: request.principal?.userId,
      action: "skill.update",
      resourceType: "skill",
      resourceId: folder,
    });
    return { folder, name: meta.name };
  });
}

function profileFields(input: ProfileInput | undefined) {
  return {
    modelProvider: input?.modelProvider ?? null,
    modelId: input?.modelId ?? null,
    tools: input?.tools ?? [],
    skills: input?.skills ?? [],
    systemPrompt: input?.systemPrompt ?? null,
  };
}