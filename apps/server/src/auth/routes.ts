import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Repository, type WorkbenchDatabase } from "@workbench/database";
import type { UserInfo, UserRole } from "@workbench/shared";
import type { ServerConfig } from "../config.ts";
import {
  AccountDisabledError,
  AuthService,
  DEV_PRINCIPAL,
  InvalidCredentialsError,
  LoginRateLimitedError,
  clearedSessionCookie,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
} from "./auth-service.ts";
import { generatePassword, hashPassword } from "./passwords.ts";

const PUBLIC_PATHS = new Set(["/api/auth/login", "/api/health"]);
const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{2,32}$/;

function pathOf(request: FastifyRequest): string {
  return request.url.split("?")[0];
}

/** Admin-only surfaces in team mode. Dev principal is admin, so dev mode is unaffected. */
function isAdminOnly(path: string): boolean {
  if (path.startsWith("/api/admin/") || path.startsWith("/api/credentials")) return true;
  if (path === "/api/workspaces") return true;
  return /\/(audit|settings|extensions|profiles)(\/|$)/.test(path);
}

function fail(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ error: message });
}

export function registerAuthRoutes(deps: {
  server: FastifyInstance;
  config: ServerConfig;
  database: WorkbenchDatabase;
  auth: AuthService;
}): void {
  const { server, config, database, auth } = deps;
  const repo = new Repository(database);
  repo.ensureDefaultWorkspace(config.teamWorkspaceId, "Team Workspace");

  // Global auth gate. Runs before route handlers and before the workspace
  // ownership hook in registerRoutes (hooks execute in registration order).
  server.addHook("preHandler", async (request, reply) => {
    const path = pathOf(request);
    if (PUBLIC_PATHS.has(path)) return;
    const principal = auth.resolve(request);
    if (principal) {
      request.principal = principal;
      return;
    }
    if (config.devAuth) {
      request.principal = DEV_PRINCIPAL;
      return;
    }
    return fail(reply, 401, "Authentication required");
  });

  server.addHook("preHandler", async (request, reply) => {
    if (!isAdminOnly(pathOf(request))) return;
    if (request.principal?.role !== "admin") {
      return fail(reply, 403, "Admin access required");
    }
  });

  server.post("/api/auth/login", async (request, reply) => {
    const body = request.body as { username?: string; password?: string };
    if (!body?.username?.trim() || !body?.password) return fail(reply, 400, "username and password are required");
    try {
      const { token, user } = auth.login(body.username.trim(), body.password);
      reply.header("Set-Cookie", sessionCookie(token, config.sessionTtlHours * 3_600_000));
      repo.appendAudit({ workspaceId: config.teamWorkspaceId, userId: user.id, action: "auth.login", resourceType: "user", resourceId: user.id });
      return { user, teamWorkspaceId: config.teamWorkspaceId, devMode: false };
    } catch (error) {
      if (error instanceof InvalidCredentialsError) return fail(reply, 401, error.message);
      if (error instanceof AccountDisabledError) return fail(reply, 403, error.message);
      if (error instanceof LoginRateLimitedError) return fail(reply, 429, error.message);
      throw error;
    }
  });

  server.post("/api/auth/logout", async (request, reply) => {
    const principal = request.principal;
    auth.logout(readCookie(request, SESSION_COOKIE));
    reply.header("Set-Cookie", clearedSessionCookie());
    if (principal && !principal.dev) {
      repo.appendAudit({ workspaceId: config.teamWorkspaceId, userId: principal.userId, action: "auth.logout", resourceType: "user", resourceId: principal.userId });
    }
    return { ok: true };
  });

  server.get("/api/auth/me", async (request, reply) => {
    const principal = request.principal!;
    if (principal.dev) {
      return {
        user: {
          id: "dev",
          username: "dev",
          displayName: principal.displayName,
          role: "admin",
          status: "active",
          mustChangePassword: false,
          createdAt: new Date(0).toISOString(),
        } satisfies UserInfo,
        teamWorkspaceId: config.defaultWorkspaceId,
        devMode: true,
      };
    }
    const row = repo.getUserById(principal.userId!);
    if (!row) return fail(reply, 401, "Account no longer exists");
    return {
      user: {
        id: row.id,
        username: row.username ?? "",
        displayName: row.displayName,
        role: row.role as UserRole,
        status: row.status as UserInfo["status"],
        mustChangePassword: Boolean(row.mustChangePassword),
        createdAt: row.createdAt,
      } satisfies UserInfo,
      teamWorkspaceId: config.teamWorkspaceId,
      devMode: false,
    };
  });

  server.post("/api/auth/change-password", async (request, reply) => {
    const principal = request.principal!;
    if (principal.dev) return fail(reply, 400, "开发模式账号无密码");
    const body = request.body as { oldPassword?: string; newPassword?: string };
    if (!body?.oldPassword || !body?.newPassword) return fail(reply, 400, "oldPassword and newPassword are required");
    try {
      auth.changePassword(principal.userId!, body.oldPassword, body.newPassword);
    } catch (error) {
      if (error instanceof InvalidCredentialsError) return fail(reply, 401, error.message);
      return fail(reply, 400, String(error instanceof Error ? error.message : error));
    }
    repo.appendAudit({ workspaceId: config.teamWorkspaceId, userId: principal.userId, action: "auth.change_password", resourceType: "user", resourceId: principal.userId });
    const row = repo.getUserById(principal.userId!)!;
    return { mustChangePassword: Boolean(row.mustChangePassword) };
  });

  // ---- Admin: user management ----

  server.get("/api/admin/users", async () => repo.listUsers());

  server.post("/api/admin/users", async (request, reply) => {
    const body = request.body as { username?: string; displayName?: string; password?: string; role?: string };
    const username = body?.username?.trim() ?? "";
    if (!USERNAME_PATTERN.test(username)) return fail(reply, 400, "用户名需为 2-32 位字母/数字/_.-");
    if (!body?.displayName?.trim()) return fail(reply, 400, "displayName is required");
    if (body.role && body.role !== "admin" && body.role !== "member") return fail(reply, 400, "role must be admin or member");
    if (body.password && body.password.length < 8) return fail(reply, 400, "密码至少 8 位");
    if (repo.getUserByUsername(username)) return fail(reply, 409, `用户名 ${username} 已存在`);
    const initialPassword = body.password ?? generatePassword();
    const user = repo.createUserAccount({
      username,
      displayName: body.displayName.trim(),
      passwordHash: hashPassword(initialPassword),
      role: (body.role ?? "member") as UserRole,
      mustChangePassword: true,
    });
    repo.appendAudit({ workspaceId: config.teamWorkspaceId, userId: request.principal?.userId, action: "user.create", resourceType: "user", resourceId: user.id, detail: username });
    return reply.status(201).send({ user, initialPassword: body.password ? undefined : initialPassword });
  });

  server.patch("/api/admin/users/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { displayName?: string; role?: string; status?: string; password?: string };
    const target = repo.getUserById(id);
    if (!target) return fail(reply, 404, `User ${id} not found`);
    if (body.role && body.role !== "admin" && body.role !== "member") return fail(reply, 400, "role must be admin or member");
    if (body.status && body.status !== "active" && body.status !== "disabled") return fail(reply, 400, "status must be active or disabled");
    if (body.password && body.password.length < 8) return fail(reply, 400, "密码至少 8 位");

    const actorId = request.principal?.userId ?? null;
    const demotesSelf = id === actorId && (body.status === "disabled" || body.role === "member");
    if (demotesSelf) return fail(reply, 400, "不能停用或降级自己");
    const removesLastAdmin =
      target.role === "admin" &&
      target.status === "active" &&
      (body.status === "disabled" || body.role === "member") &&
      repo.countAdmins() <= 1;
    if (removesLastAdmin) return fail(reply, 400, "至少保留一名活跃管理员");

    const patch: Parameters<Repository["updateUser"]>[1] = {};
    if (body.displayName?.trim()) patch.displayName = body.displayName.trim();
    if (body.role) patch.role = body.role;
    if (body.status) patch.status = body.status;
    let initialPassword: string | undefined;
    if (body.password !== undefined) {
      initialPassword = body.password || generatePassword();
      patch.passwordHash = hashPassword(initialPassword);
      patch.mustChangePassword = 1;
      repo.deleteUserAuthSessions(id);
    }
    const user = repo.updateUser(id, patch);
    if (body.status === "disabled") repo.deleteUserAuthSessions(id);
    repo.appendAudit({
      workspaceId: config.teamWorkspaceId,
      userId: actorId,
      action: body.password !== undefined ? "user.reset_password" : "user.update",
      resourceType: "user",
      resourceId: id,
      detail: JSON.stringify({ role: body.role, status: body.status }),
    });
    return { user, initialPassword: body.password ? undefined : initialPassword };
  });
}