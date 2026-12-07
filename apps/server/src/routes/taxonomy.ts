import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { NotFoundError, Repository, type WorkbenchDatabase } from "@workbench/database";
import type { TaxonomyInfo } from "@workbench/shared";
import type { ServerConfig } from "../config.ts";

function fail(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ error: message });
}

function workspaceOf(request: FastifyRequest, config: ServerConfig): string {
  const principal = request.principal;
  if (principal && !principal.dev) return principal.workspaceId ?? config.teamWorkspaceId;
  const header = request.headers["x-workspace-id"];
  return (Array.isArray(header) ? header[0] : header) ?? config.defaultWorkspaceId;
}

function asAliases(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，、\s]+/)
      : [];
  return [...new Set(items.map((item) => String(item).trim()).filter(Boolean))].slice(0, 20);
}

function isType(value: unknown): value is TaxonomyInfo["type"] {
  return value === "product" || value === "category";
}

export function registerTaxonomyRoutes(deps: {
  server: FastifyInstance;
  config: ServerConfig;
  database: WorkbenchDatabase;
}): void {
  const { server, config, database } = deps;
  const repo = new Repository(database);

  // Read-only dictionary for member filters; mutations stay under /api/admin.
  server.get("/api/taxonomy", async (request) => {
    const wid = workspaceOf(request, config);
    return repo.listTaxonomy(wid);
  });

  server.get("/api/admin/taxonomy", async (request) => {
    const wid = workspaceOf(request, config);
    const type = (request.query as { type?: string })?.type;
    return repo.listTaxonomy(wid, isType(type) ? type : undefined);
  });

  server.post("/api/admin/taxonomy", async (request, reply) => {
    const wid = workspaceOf(request, config);
    const body = request.body as { type?: unknown; name?: string; aliases?: unknown; sortOrder?: number };
    if (!isType(body?.type)) return fail(reply, 400, "type must be product or category");
    const name = body.name?.trim() ?? "";
    if (!name) return fail(reply, 400, "name is required");
    try {
      const created = repo.createTaxonomy({
        id: randomUUID(),
        workspaceId: wid,
        type: body.type,
        name,
        aliases: asAliases(body.aliases),
        sortOrder: typeof body.sortOrder === "number" ? body.sortOrder : 0,
      });
      repo.appendAudit({
        workspaceId: wid,
        userId: request.principal?.userId,
        action: "taxonomy.create",
        resourceType: "taxonomy",
        resourceId: created.id,
        detail: `${body.type}:${name}`,
      });
      return reply.status(201).send(created);
    } catch (error) {
      return fail(reply, 409, `分类已存在或无法创建：${String(error)}`);
    }
  });

  server.patch("/api/admin/taxonomy/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const body = request.body as { name?: string; aliases?: unknown; sortOrder?: number };
    const name = body?.name?.trim();
    if (body?.name !== undefined && !name) return fail(reply, 400, "name cannot be empty");
    try {
      const updated = repo.updateTaxonomy(wid, id, {
        ...(name ? { name } : {}),
        ...(body.aliases !== undefined ? { aliases: asAliases(body.aliases) } : {}),
        ...(typeof body.sortOrder === "number" ? { sortOrder: body.sortOrder } : {}),
      });
      repo.appendAudit({
        workspaceId: wid,
        userId: request.principal?.userId,
        action: "taxonomy.update",
        resourceType: "taxonomy",
        resourceId: id,
      });
      return updated;
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 409, String(error));
    }
  });

  server.delete("/api/admin/taxonomy/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    try {
      repo.deleteTaxonomy(wid, id);
      repo.appendAudit({
        workspaceId: wid,
        userId: request.principal?.userId,
        action: "taxonomy.delete",
        resourceType: "taxonomy",
        resourceId: id,
      });
      return { deleted: true, id };
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });
}
