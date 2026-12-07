import { createHash, randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Repository } from "@workbench/database";
import type { UserInfo, UserRole } from "@workbench/shared";
import { generatePassword, hashPassword, verifyPassword } from "./passwords.ts";

export const SESSION_COOKIE = "wb_session";

export interface Principal {
  userId: string | null;
  username: string;
  displayName: string;
  role: UserRole;
  /** Team workspace for authenticated users; null in dev mode (header/default). */
  workspaceId: string | null;
  dev: boolean;
}

export const DEV_PRINCIPAL: Principal = {
  userId: null,
  username: "dev",
  displayName: "Local Developer",
  role: "admin",
  workspaceId: null,
  dev: true,
};

declare module "fastify" {
  interface FastifyRequest {
    principal?: Principal;
  }
}

export interface AuthOptions {
  teamWorkspaceId: string;
  sessionTtlMs: number;
}

export class LoginRateLimitedError extends Error {}
export class InvalidCredentialsError extends Error {}
export class AccountDisabledError extends Error {}

/**
 * Server-side sessions: the cookie carries a random token; only its SHA-256
 * hash is stored in auth_sessions, so a DB leak does not yield usable cookies.
 */
export class AuthService {
  private readonly loginFailures = new Map<string, { fails: number; windowStart: number }>();

  constructor(private readonly repo: Repository, private readonly options: AuthOptions) {}

  login(username: string, password: string): { token: string; user: UserInfo } {
    this.assertLoginAllowed(username);
    const row = this.repo.getUserByUsername(username);
    if (!row || !row.passwordHash || !verifyPassword(password, row.passwordHash)) {
      this.recordLoginFailure(username);
      throw new InvalidCredentialsError("用户名或密码错误");
    }
    if (row.status !== "active") throw new AccountDisabledError("账号已停用，请联系管理员");
    this.loginFailures.delete(username);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + this.options.sessionTtlMs).toISOString();
    this.repo.createAuthSession({ tokenHash: hashToken(token), userId: row.id, expiresAt });
    return { token, user: toUserInfo(row) };
  }

  logout(token: string | undefined): void {
    if (token) this.repo.deleteAuthSession(hashToken(token));
  }

  /** Resolve the cookie to a principal; null when absent/expired/disabled. */
  resolve(request: FastifyRequest): Principal | null {
    const token = readCookie(request, SESSION_COOKIE);
    if (!token) return null;
    const session = this.repo.getAuthSession(hashToken(token));
    if (!session || session.expiresAt <= new Date().toISOString()) return null;
    const row = this.repo.getUserById(session.userId);
    if (!row || row.status !== "active") return null;
    return {
      userId: row.id,
      username: row.username ?? "",
      displayName: row.displayName,
      role: row.role as UserRole,
      workspaceId: this.options.teamWorkspaceId,
      dev: false,
    };
  }

  changePassword(userId: string, oldPassword: string, newPassword: string): void {
    const row = this.repo.getUserById(userId);
    if (!row?.passwordHash || !verifyPassword(oldPassword, row.passwordHash)) {
      throw new InvalidCredentialsError("原密码错误");
    }
    if (newPassword.length < 8) throw new Error("新密码至少 8 位");
    this.repo.updateUser(userId, { passwordHash: hashPassword(newPassword), mustChangePassword: 0 });
  }

  /** Create the first admin on startup. Returns the initial password when generated. */
  seedAdmin(username: string, password?: string): { user: UserInfo; generatedPassword: string | null } | null {
    if (this.repo.listUsers().some((user) => user.role === "admin")) return null;
    const initial = password ?? generatePassword();
    const user = this.repo.createUserAccount({
      username,
      displayName: "管理员",
      passwordHash: hashPassword(initial),
      role: "admin",
      mustChangePassword: true,
    });
    return { user, generatedPassword: password ? null : initial };
  }

  private assertLoginAllowed(username: string): void {
    const entry = this.loginFailures.get(username);
    if (!entry) return;
    if (Date.now() - entry.windowStart > 15 * 60_000) {
      this.loginFailures.delete(username);
      return;
    }
    if (entry.fails >= 5) throw new LoginRateLimitedError("失败次数过多，请 15 分钟后再试");
  }

  private recordLoginFailure(username: string): void {
    const entry = this.loginFailures.get(username);
    if (!entry || Date.now() - entry.windowStart > 15 * 60_000) {
      this.loginFailures.set(username, { fails: 1, windowStart: Date.now() });
    } else {
      entry.fails += 1;
    }
  }
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function readCookie(request: FastifyRequest, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

export function sessionCookie(token: string, ttlMs: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ttlMs / 1000)}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function toUserInfo(row: { id: string; username: string | null; displayName: string; role: string; status: string; mustChangePassword: number; createdAt: string }): UserInfo {
  return {
    id: row.id,
    username: row.username ?? "",
    displayName: row.displayName,
    role: row.role as UserRole,
    status: row.status as UserInfo["status"],
    mustChangePassword: Boolean(row.mustChangePassword),
    createdAt: row.createdAt,
  };
}