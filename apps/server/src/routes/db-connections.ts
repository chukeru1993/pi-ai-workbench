import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Repository, type WorkbenchDatabase } from "@workbench/database";
import type { DbConnectionInfo, DbConnectionKind, DbConnectionOptions } from "@workbench/shared";
import type { DbGatewayApi } from "@workbench/db-gateway";
import type { ServerConfig } from "../config.ts";

interface DbConnectionRouteDeps {
  server: FastifyInstance;
  config: ServerConfig;
  database: WorkbenchDatabase;
  gateway: DbGatewayApi;
}

interface DbConnectionBody {
  name?: unknown;
  kind?: unknown;
  host?: unknown;
  port?: unknown;
  databaseName?: unknown;
  username?: unknown;
  password?: unknown;
  options?: unknown;
  enabled?: unknown;
  maxRows?: unknown;
  timeoutMs?: unknown;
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

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isKind(value: unknown): value is DbConnectionKind {
  return value === "sqlserver" || value === "oracle";
}

function defaultPort(kind: DbConnectionKind): number {
  return kind === "oracle" ? 1521 : 1433;
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function tlsOptions(kind: DbConnectionKind, raw: unknown): DbConnectionOptions {
  if (kind !== "sqlserver" || !raw || typeof raw !== "object") {
    return { encrypt: false, trustServerCertificate: false };
  }
  const options = raw as Record<string, unknown>;
  return {
    encrypt: options.encrypt === true,
    trustServerCertificate: options.trustServerCertificate === true,
  };
}

function duplicateName(repo: Repository, workspaceId: string, name: string, exceptId?: string): boolean {
  return repo.listDbConnections(workspaceId).some((item) => item.name === name && item.id !== exceptId);
}

function findOwned(repo: Repository, id: string, workspaceId: string): DbConnectionInfo | null {
  const connection = repo.getDbConnection(id);
  return connection && connection.workspaceId === workspaceId ? connection : null;
}

export function registerDbConnectionRoutes(deps: DbConnectionRouteDeps): void {
  const { server, config, database, gateway } = deps;
  const repo = new Repository(database);

  server.get("/api/admin/db-connections", async (request) => {
    return repo.listDbConnections(workspaceOf(request, config));
  });

  server.get("/api/admin/db-query-audits", async (request) => {
    const wid = workspaceOf(request, config);
    const params = request.query as {
      connectionId?: string;
      userId?: string;
      status?: string;
      from?: string;
      to?: string;
      limit?: string;
      offset?: string;
    };
    const status =
      params.status === "ok" || params.status === "rejected" || params.status === "timeout" || params.status === "db_error"
        ? params.status
        : null;
    const limit = Number(params.limit ?? 30);
    const offset = Number(params.offset ?? 0);
    const result = repo.queryDbQueryAudits(wid, {
      connectionId: params.connectionId || null,
      userId: params.userId || null,
      status,
      from: params.from || null,
      to: params.to || null,
      limit: Number.isFinite(limit) ? limit : 30,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    const connectionNames = new Map(repo.listDbConnections(wid).map((item) => [item.id, item.name]));
    const userNames = new Map(repo.listUsers().map((item) => [item.id, item.displayName]));
    return {
      total: result.total,
      items: result.items.map((item) => ({
        ...item,
        connectionName: connectionNames.get(item.connectionId) ?? null,
        userDisplayName: item.userId ? userNames.get(item.userId) ?? null : null,
      })),
    };
  });

  server.post("/api/admin/db-connections", async (request, reply) => {
    const wid = workspaceOf(request, config);
    const body = (request.body ?? {}) as DbConnectionBody;
    const name = text(body.name);
    const kind = body.kind;
    const host = text(body.host);
    const databaseName = text(body.databaseName);
    const username = text(body.username);
    const password = typeof body.password === "string" ? body.password : "";
    if (!name) return fail(reply, 400, "名称不能为空");
    if (!isKind(kind)) return fail(reply, 400, "数据库类型必须是 sqlserver 或 oracle");
    if (!host) return fail(reply, 400, "主机不能为空");
    if (!databaseName) return fail(reply, 400, kind === "oracle" ? "SID 不能为空" : "数据库名不能为空");
    if (!username) return fail(reply, 400, "用户名不能为空");
    if (!password) return fail(reply, 400, "密码不能为空");
    if (duplicateName(repo, wid, name)) return fail(reply, 409, `连接名称 ${name} 已存在`);

    const id = randomUUID();
    const connection = repo.createDbConnection({
      id,
      workspaceId: wid,
      name,
      kind,
      host,
      port: boundedInt(body.port, defaultPort(kind), 1, 65535),
      databaseName,
      username,
      passwordEnc: gateway.encrypt(password),
      options: tlsOptions(kind, body.options),
      enabled: body.enabled !== false,
      maxRows: boundedInt(body.maxRows, 100, 1, 200),
      timeoutMs: boundedInt(body.timeoutMs, 15000, 1000, 60000),
      createdBy: request.principal?.userId ?? null,
    });
    repo.appendAudit({
      workspaceId: wid,
      userId: request.principal?.userId,
      action: "db_connection.create",
      resourceType: "db_connection",
      resourceId: id,
      detail: `${connection.name} (${connection.kind})`,
    });
    return reply.status(201).send(connection);
  });

  server.patch("/api/admin/db-connections/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const existing = findOwned(repo, id, wid);
    if (!existing) return fail(reply, 404, `连接 ${id} 不存在`);
    const body = (request.body ?? {}) as DbConnectionBody;

    const name = body.name === undefined ? existing.name : text(body.name);
    if (!name) return fail(reply, 400, "名称不能为空");
    if (name !== existing.name && duplicateName(repo, wid, name, id)) {
      return fail(reply, 409, `连接名称 ${name} 已存在`);
    }
    const kind = body.kind === undefined ? existing.kind : body.kind;
    if (!isKind(kind)) return fail(reply, 400, "数据库类型必须是 sqlserver 或 oracle");
    const host = body.host === undefined ? existing.host : text(body.host);
    if (!host) return fail(reply, 400, "主机不能为空");
    const databaseName = body.databaseName === undefined ? existing.databaseName : text(body.databaseName);
    if (!databaseName) return fail(reply, 400, kind === "oracle" ? "SID 不能为空" : "数据库名不能为空");
    const username = body.username === undefined ? existing.username : text(body.username);
    if (!username) return fail(reply, 400, "用户名不能为空");

    const password = typeof body.password === "string" ? body.password : "";
    const connection = repo.updateDbConnection(id, {
      name,
      kind,
      host,
      port:
        body.port === undefined
          ? kind === existing.kind
            ? existing.port
            : defaultPort(kind)
          : boundedInt(body.port, defaultPort(kind), 1, 65535),
      databaseName,
      username,
      ...(password ? { passwordEnc: gateway.encrypt(password) } : {}),
      ...(body.options === undefined ? {} : { options: tlsOptions(kind, body.options) }),
      ...(body.enabled === undefined ? {} : { enabled: body.enabled === true }),
      ...(body.maxRows === undefined ? {} : { maxRows: boundedInt(body.maxRows, existing.maxRows, 1, 200) }),
      ...(body.timeoutMs === undefined ? {} : { timeoutMs: boundedInt(body.timeoutMs, existing.timeoutMs, 1000, 60000) }),
    });
    await gateway.closePool?.(id);
    repo.appendAudit({
      workspaceId: wid,
      userId: request.principal?.userId,
      action: "db_connection.update",
      resourceType: "db_connection",
      resourceId: id,
      detail: connection.name,
    });
    return connection;
  });

  server.delete("/api/admin/db-connections/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const existing = findOwned(repo, id, wid);
    if (!existing) return fail(reply, 404, `连接 ${id} 不存在`);
    repo.deleteDbConnection(id);
    await gateway.closePool?.(id);
    repo.appendAudit({
      workspaceId: wid,
      userId: request.principal?.userId,
      action: "db_connection.delete",
      resourceType: "db_connection",
      resourceId: id,
      detail: existing.name,
    });
    return { deleted: true };
  });

  server.post("/api/admin/db-connections/:id/test", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const connection = findOwned(repo, id, wid);
    if (!connection) return fail(reply, 404, `连接 ${id} 不存在`);

    let password: string;
    try {
      const secret = repo.getDbConnectionSecret(id);
      if (!secret) return fail(reply, 500, "连接密码缺失，请重新录入");
      password = gateway.decrypt(secret);
    } catch {
      return fail(reply, 500, "连接密码无法解密，请重新录入密码");
    }

    const result = await gateway.testConnection({
      connectionId: id,
      kind: connection.kind,
      host: connection.host,
      port: connection.port,
      databaseName: connection.databaseName,
      username: connection.username,
      password,
      options: connection.options,
      timeoutMs: connection.timeoutMs,
    });
    repo.updateDbConnectionTest(id, {
      ok: result.ok,
      message: result.ok ? `连接成功（${result.durationMs}ms）` : result.message,
    });
    repo.appendAudit({
      workspaceId: wid,
      userId: request.principal?.userId,
      action: "db_connection.test",
      resourceType: "db_connection",
      resourceId: id,
      detail: JSON.stringify({ ok: result.ok, durationMs: result.durationMs }),
    });
    return result;
  });
}
