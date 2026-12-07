import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, type WorkbenchDatabase } from "./client.ts";
import { Repository, NotFoundError } from "./repository.ts";
import { runMigrations } from "./migrate.ts";

describe("Repository workspace isolation", () => {
  let dir: string;
  let database: WorkbenchDatabase;
  let repo: Repository;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "repo-test-"));
    database = createDatabase({ file: join(dir, "test.db") });
    repo = new Repository(database);
    repo.createWorkspace("w1", "Team 1");
    repo.createWorkspace("w2", "Team 2");
    repo.ensureDefaultProfile("w1");
    repo.ensureDefaultProfile("w2");
  });

  afterEach(() => {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps sessions from different workspaces separate", () => {
    repo.createSession({ id: "s1", workspaceId: "w1", cwd: "/tmp/w1" });
    repo.createSession({ id: "s2", workspaceId: "w2", cwd: "/tmp/w2" });

    expect(repo.listSessions("w1").map((session) => session.id)).toEqual(["s1"]);
    expect(repo.listSessions("w2").map((session) => session.id)).toEqual(["s2"]);
    expect(() => repo.getSession("w2", "s1")).toThrow(NotFoundError);
  });

  it("allows a default agent profile per workspace", () => {
    expect(repo.listAgentProfiles("w1")).toHaveLength(1);
    expect(repo.listAgentProfiles("w2")).toHaveLength(1);
  });

  it("applies versioned migrations idempotently (D6)", () => {
    const dbFile = join(dir, "migrations.db");
    const first = runMigrations(dbFile);
    expect(first).toContain("0001_init");
    expect(first).toContain("0002_team_auth");
    expect(first).toContain("0004_knowledge");
    expect(first).toContain("0005_knowledge_feedback");
    const second = runMigrations(dbFile);
    expect(second).not.toContain("0001_init");
    expect(second).not.toContain("0002_team_auth");
    expect(second).not.toContain("0004_knowledge");
    expect(second).not.toContain("0005_knowledge_feedback");
  });

  it("scopes tasks and audit logs by workspace", () => {
    repo.createTask({ id: "t1", workspaceId: "w1", sessionId: null, kind: "custom", input: "a" });
    repo.createTask({ id: "t2", workspaceId: "w2", sessionId: null, kind: "custom", input: "b" });
    repo.appendAudit({ workspaceId: "w1", action: "a", resourceType: "session" });
    repo.appendAudit({ workspaceId: "w2", action: "b", resourceType: "session" });

    expect(repo.listTasks("w1").map((task) => task.id)).toEqual(["t1"]);
    expect(repo.listAudit("w1")).toHaveLength(1);
    expect(() => repo.getTask("w2", "t1")).toThrow(NotFoundError);
  });
});

describe("Repository accounts & auth sessions (M1)", () => {
  let dir: string;
  let database: WorkbenchDatabase;
  let repo: Repository;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "repo-auth-test-"));
    database = createDatabase({ file: join(dir, "test.db") });
    repo = new Repository(database);
    repo.createWorkspace("team", "Team");
  });

  afterEach(() => {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates accounts, enforces unique usernames, and never leaks hashes", () => {
    const admin = repo.createUserAccount({ username: "admin", displayName: "Admin", passwordHash: "hash-a", role: "admin", mustChangePassword: true });
    expect(admin.role).toBe("admin");
    expect(admin.mustChangePassword).toBe(true);
    expect(admin).not.toHaveProperty("passwordHash");
    expect(() => repo.createUserAccount({ username: "admin", displayName: "Dup", passwordHash: "hash-b" })).toThrow();

    const member = repo.createUserAccount({ username: "alice", displayName: "Alice", passwordHash: "hash-c" });
    expect(member.role).toBe("member");
    expect(repo.getUserByUsername("alice")?.passwordHash).toBe("hash-c");
    expect(repo.listUsers()).toHaveLength(2);
    expect(repo.countAdmins()).toBe(1);
  });

  it("updates status/role/password and rejects unknown users", () => {
    const user = repo.createUserAccount({ username: "bob", displayName: "Bob", passwordHash: "h1" });
    repo.updateUser(user.id, { status: "disabled" });
    expect(repo.getUserById(user.id)?.status).toBe("disabled");
    repo.updateUser(user.id, { passwordHash: "h2", mustChangePassword: 0, role: "admin", status: "active" });
    expect(repo.getUserById(user.id)?.passwordHash).toBe("h2");
    expect(repo.countAdmins()).toBe(1);
    expect(() => repo.updateUser("missing", { status: "active" })).toThrow(NotFoundError);
  });

  it("stores and revokes auth sessions; expiry cleanup works", () => {
    const user = repo.createUserAccount({ username: "carol", displayName: "Carol", passwordHash: "h" });
    repo.createAuthSession({ tokenHash: "tok-1", userId: user.id, expiresAt: new Date(Date.now() + 60_000).toISOString() });
    repo.createAuthSession({ tokenHash: "tok-expired", userId: user.id, expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(repo.getAuthSession("tok-1")?.userId).toBe(user.id);
    repo.deleteExpiredAuthSessions();
    expect(repo.getAuthSession("tok-expired")).toBeNull();
    expect(repo.getAuthSession("tok-1")).not.toBeNull();
    repo.deleteUserAuthSessions(user.id);
    expect(repo.getAuthSession("tok-1")).toBeNull();
  });

  it("filters sessions by owner in team mode", () => {
    const alice = repo.createUserAccount({ username: "alice", displayName: "Alice", passwordHash: "h" });
    const bob = repo.createUserAccount({ username: "bob", displayName: "Bob", passwordHash: "h" });
    repo.createSession({ id: "sa", workspaceId: "team", userId: alice.id, cwd: "/tmp/team" });
    repo.createSession({ id: "sb", workspaceId: "team", userId: bob.id, cwd: "/tmp/team" });
    repo.createSession({ id: "legacy", workspaceId: "team", cwd: "/tmp/team" });

    expect(repo.listSessions("team", alice.id).map((s) => s.id)).toEqual(["sa"]);
    expect(repo.listSessions("team", bob.id).map((s) => s.id)).toEqual(["sb"]);
    expect(repo.listSessions("team")).toHaveLength(3);
    expect(repo.getSession("team", "sa").userId).toBe(alice.id);
  });

  it("records the acting user in audit logs", () => {
    const user = repo.createUserAccount({ username: "dave", displayName: "Dave", passwordHash: "h" });
    repo.appendAudit({ workspaceId: "team", userId: user.id, action: "auth.login", resourceType: "user", resourceId: user.id });
    expect(repo.listAudit("team")[0].userId).toBe(user.id);
  });
});
