import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { seedPublishedCapability } from "./test-support.ts";
import { createDatabase } from "@workbench/database";
import type { AgentRuntime } from "@workbench/agent-runtime";
import type { SessionMessage } from "@workbench/shared";
import type { UserInfo } from "@workbench/shared";

/** Minimal runtime double: auth tests only need session create/send wiring. */
class StubRuntime implements AgentRuntime {
  private readonly live = new Set<string>();
  async createSession(input: { workspaceId: string; cwd: string; id: string }) {
    this.live.add(input.id);
    return { sessionFile: `/tmp/${input.id}.jsonl`, model: "test/model" };
  }
  async sendMessage(sessionId: string, _text: string, taskId?: string) {
    if (!this.live.has(sessionId)) throw new Error("not live");
    return { taskId: taskId ?? "t1", queued: false };
  }
  async steer() { return "handled" as const; }
  getThinkingLevel() { return { level: "high", available: ["off", "low", "high", "max"] }; }
  setThinkingLevel(_sessionId: string, level: string) { return { level, available: ["off", "low", "high", "max"] }; }
  async interrupt() {}
  async resumeSession(sessionId: string) { this.live.add(sessionId); }
  async getHistory(): Promise<SessionMessage[]> { return []; }
  subscribe() { return () => {}; }
  async disposeSession(sessionId: string) { this.live.delete(sessionId); }
  hasSession(sessionId: string) { return this.live.has(sessionId); }
}

function cookieOf(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers["set-cookie"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return String(value).split(";")[0];
}

describe("Team auth (M1)", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-auth-test-"));
    const config = {
      ...loadConfig(),
      devAuth: false,
      dataRoot: dir,
      dbFile: join(dir, "test.db"),
      sessionRoot: join(dir, "sessions"),
      workspaceRoot: join(dir, "workspaces"),
      authPath: join(dir, "secure/auth.json"),
    };
    const database = createDatabase({ file: config.dbFile });
    instance = await createApp({ config, database, runtime: new StubRuntime() });
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function login(username: string, password: string) {
    return instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password } });
  }

  async function seedAndLoginAdmin() {
    const seeded = instance.auth.seedAdmin("admin", "admin-pass-123")!;
    expect(seeded.user.mustChangePassword).toBe(true);
    const res = await login("admin", "admin-pass-123");
    expect(res.statusCode).toBe(200);
    return cookieOf(res);
  }

  async function createMember(adminCookie: string, username: string) {
    const res = await instance.app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie: adminCookie },
      payload: { username, displayName: username },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ user: UserInfo; initialPassword: string }>();
    expect(body.initialPassword).toBeTruthy();
    const memberLogin = await login(username, body.initialPassword);
    expect(memberLogin.statusCode).toBe(200);
    return { user: body.user, cookie: cookieOf(memberLogin), initialPassword: body.initialPassword };
  }

  it("rejects unauthenticated business calls but keeps health public", async () => {
    const health = await instance.app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);
    const sessions = await instance.app.inject({ method: "GET", url: "/api/workspaces/team/sessions" });
    expect(sessions.statusCode).toBe(401);
    const me = await instance.app.inject({ method: "GET", url: "/api/auth/me" });
    expect(me.statusCode).toBe(401);
  });

  it("admin login, forced password change, and me", async () => {
    const cookie = await seedAndLoginAdmin();
    const me = await instance.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { username: "admin", role: "admin", mustChangePassword: true }, devMode: false });

    const wrong = await instance.app.inject({ method: "POST", url: "/api/auth/change-password", headers: { cookie }, payload: { oldPassword: "nope", newPassword: "new-pass-123" } });
    expect(wrong.statusCode).toBe(401);

    const changed = await instance.app.inject({ method: "POST", url: "/api/auth/change-password", headers: { cookie }, payload: { oldPassword: "admin-pass-123", newPassword: "new-pass-123" } });
    expect(changed.statusCode).toBe(200);
    const meAfter = await instance.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(meAfter.json().user.mustChangePassword).toBe(false);

    const oldLogin = await login("admin", "admin-pass-123");
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await login("admin", "new-pass-123");
    expect(newLogin.statusCode).toBe(200);
  });

  it("member cannot access admin APIs; admin manages users", async () => {
    const adminCookie = await seedAndLoginAdmin();
    const alice = await createMember(adminCookie, "alice");

    const forbidden = await instance.app.inject({ method: "GET", url: "/api/admin/users", headers: { cookie: alice.cookie } });
    expect(forbidden.statusCode).toBe(403);
    const creds = await instance.app.inject({ method: "GET", url: "/api/credentials", headers: { cookie: alice.cookie } });
    expect(creds.statusCode).toBe(403);

    const list = await instance.app.inject({ method: "GET", url: "/api/admin/users", headers: { cookie: adminCookie } });
    expect(list.statusCode).toBe(200);
    expect(list.json().map((u: UserInfo) => u.username).sort()).toEqual(["admin", "alice"]);

    const dup = await instance.app.inject({ method: "POST", url: "/api/admin/users", headers: { cookie: adminCookie }, payload: { username: "alice", displayName: "dup" } });
    expect(dup.statusCode).toBe(409);
  });

  it("disabled account loses its session and cannot log in", async () => {
    const adminCookie = await seedAndLoginAdmin();
    const alice = await createMember(adminCookie, "alice");
    const disable = await instance.app.inject({ method: "PATCH", url: `/api/admin/users/${alice.user.id}`, headers: { cookie: adminCookie }, payload: { status: "disabled" } });
    expect(disable.statusCode).toBe(200);

    const after = await instance.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: alice.cookie } });
    expect(after.statusCode).toBe(401);
    const relogin = await login("alice", alice.initialPassword);
    expect(relogin.statusCode).toBe(403);
  });

  it("isolates sessions between members and ignores forged workspace headers", async () => {
    const adminCookie = await seedAndLoginAdmin();
    const alice = await createMember(adminCookie, "alice");
    const bob = await createMember(adminCookie, "bob");

    const capabilityId = seedPublishedCapability(instance.database);
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/team/sessions", headers: { cookie: alice.cookie }, payload: { capabilityId } });
    expect(created.statusCode).toBe(201);
    const sid = created.json().id;

    const bobList = await instance.app.inject({ method: "GET", url: "/api/workspaces/team/sessions", headers: { cookie: bob.cookie } });
    expect(bobList.json()).toEqual([]);
    const bobRead = await instance.app.inject({ method: "GET", url: `/api/workspaces/team/sessions/${sid}`, headers: { cookie: bob.cookie } });
    expect(bobRead.statusCode).toBe(404);
    const bobSend = await instance.app.inject({ method: "POST", url: `/api/workspaces/team/sessions/${sid}/messages`, headers: { cookie: bob.cookie }, payload: { text: "hi" } });
    expect(bobSend.statusCode).toBe(404);

    // Forged header cannot move a member into another workspace.
    const forged = await instance.app.inject({ method: "GET", url: "/api/workspaces/default/sessions", headers: { cookie: alice.cookie, "x-workspace-id": "default" } });
    expect(forged.statusCode).toBe(403);
    // Header is ignored in team mode: the principal's workspace wins.
    const ignored = await instance.app.inject({ method: "GET", url: "/api/workspaces/team/sessions", headers: { cookie: alice.cookie, "x-workspace-id": "default" } });
    expect(ignored.statusCode).toBe(200);
    expect(ignored.json().map((s: { id: string }) => s.id)).toEqual([sid]);
  });

  it("rate-limits repeated login failures", async () => {
    instance.auth.seedAdmin("admin", "admin-pass-123");
    for (let i = 0; i < 5; i += 1) {
      const res = await login("admin", "wrong");
      expect(res.statusCode).toBe(401);
    }
    const blocked = await login("admin", "wrong");
    expect(blocked.statusCode).toBe(429);
  });

  it("protects the last admin and self-disable", async () => {
    const adminCookie = await seedAndLoginAdmin();
    const me = await instance.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: adminCookie } });
    const adminId = me.json().user.id;

    const selfDisable = await instance.app.inject({ method: "PATCH", url: `/api/admin/users/${adminId}`, headers: { cookie: adminCookie }, payload: { status: "disabled" } });
    expect(selfDisable.statusCode).toBe(400);
    const selfDemote = await instance.app.inject({ method: "PATCH", url: `/api/admin/users/${adminId}`, headers: { cookie: adminCookie }, payload: { role: "member" } });
    expect(selfDemote.statusCode).toBe(400);
  });

  it("password reset revokes old sessions and forces change", async () => {
    const adminCookie = await seedAndLoginAdmin();
    const alice = await createMember(adminCookie, "alice");
    const reset = await instance.app.inject({ method: "PATCH", url: `/api/admin/users/${alice.user.id}`, headers: { cookie: adminCookie }, payload: { password: "" } });
    expect(reset.statusCode).toBe(200);
    const newPassword = reset.json().initialPassword as string;
    expect(newPassword).toBeTruthy();

    const oldCookie = await instance.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: alice.cookie } });
    expect(oldCookie.statusCode).toBe(401);
    const relogin = await login("alice", newPassword);
    expect(relogin.statusCode).toBe(200);
    expect(relogin.json().user.mustChangePassword).toBe(true);
  });

  it("logout clears the session", async () => {
    const cookie = await seedAndLoginAdmin();
    const logout = await instance.app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } });
    expect(logout.statusCode).toBe(200);
    const me = await instance.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });

  it("login session survives a backend restart", async () => {
    const cookie = await seedAndLoginAdmin();
    // Restart = a fresh app instance over the same database file.
    const restarted = await createApp({
      config: instance.config,
      database: createDatabase({ file: instance.config.dbFile }),
      runtime: new StubRuntime(),
    });
    try {
      const me = await restarted.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
      expect(me.statusCode).toBe(200);
      expect(me.json().user.username).toBe("admin");
    } finally {
      await restarted.close();
    }
  });
});