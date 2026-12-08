import { existsSync, readFileSync, readdirSync } from "node:fs";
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
export function discoverSkillNames(root: string): Array<{ name: string; description: string; dir: string }> {
  if (!existsSync(root)) return [];
  const result: Array<{ name: string; description: string; dir: string }> = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = join(root, entry.name, "SKILL.md");
    if (!existsSync(skillFile)) continue;
    const text = readFileSync(skillFile, "utf-8");
    const frontmatter = text.match(/^---\s*\n([\s\S]*?)\n---/)?.[1] ?? "";
    const name = frontmatter.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? entry.name;
    const description = frontmatter.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
    result.push({ name, description, dir: join(root, entry.name) });
  }
  return result;
}

/** Publish gate: every referenced skill and tool must exist, and the model needs credentials. */
function publishBlockers(profile: AgentProfileInfo, skillsRoot: string, config: ServerConfig, credentials: EnvCredentialStore): string[] {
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
      const blockers = profile ? publishBlockers(profile, config.skillsRoot, config, credentials) : ["绑定的 Profile 不存在"];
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

  // Read-only skill inventory with capability reference counts (Q6: file-maintained).
  server.get("/api/admin/skills", async (request) => {
    const wid = workspaceOf(request, config);
    const caps = repo.listCapabilities(wid);
    return discoverSkillNames(config.skillsRoot).map((skill) => ({
      ...skill,
      referencedBy: caps
        .filter((capability) => repo.getAgentProfile(wid, capability.profileId)?.skills.includes(skill.name))
        .map((capability) => capability.name),
    }));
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