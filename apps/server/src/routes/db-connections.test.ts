import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { createDatabase, Repository } from "@workbench/database";
import type { AgentRuntime } from "@workbench/agent-runtime";
import type {
  DbConnectionConfig,
  DbDescribeOutcome,
  DbGatewayApi,
  DbQueryOutcome,
  DbTestResult,
} from "@workbench/db-gateway";
import type { DbConnectionInfo, SessionMessage } from "@workbench/shared";

class StubRuntime implements AgentRuntime {
  private readonly live = new Set<string>();
  async createSession(input: { id: string }) { this.live.add(input.id); return { sessionFile: `/tmp/${input.id}.jsonl`, model: "test/model" }; }
  async sendMessage(sessionId: string, _text: string, taskId?: string) { if (!this.live.has(sessionId)) throw new Error("not live"); return { taskId: taskId ?? "t1", queued: false }; }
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

class FakeGateway implements DbGatewayApi {
  lastConfig: DbConnectionConfig | null = null;

  encrypt(value: string): string {
    return `enc:${value}`;
  }

  decrypt(value: string): string {
    return value.replace(/^enc:/, "");
  }

  async testConnection(config: DbConnectionConfig): Promise<DbTestResult> {
    this.lastConfig = config;
    if (config.host === "fail") {
      return { ok: false, durationMs: 3, version: null, database: null, message: "登录失败" };
    }
    return { ok: true, durationMs: 5, version: "Microsoft SQL Server 2019", database: config.databaseName, message: null };
  }

  async describe(): Promise<DbDescribeOutcome> {
    return { ok: true, tables: [], columns: [], truncated: false };
  }

  async query(): Promise<DbQueryOutcome> {
    return { ok: true, columns: [], rows: [], rowCount: 0, truncated: false, durationMs: 0 };
  }
}

function cookieOf(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers["set-cookie"];
  return String(Array.isArray(raw) ? raw[0] : raw).split(";")[0];
}

const BASE = {
  name: "HIS 测试库",
  kind: "sqlserver",
  host: "127.0.0.1",
  port: 1433,
  databaseName: "HISDB",
  username: "readonly",
  password: "secret-pass",
  options: { encrypt: false, trustServerCertificate: true },
  maxRows: 50,
  timeoutMs: 8000,
};

describe("Database connections (P1)", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;
  let adminCookie: string;
  let gateway: FakeGateway;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-db-test-"));
    const config = {
      ...loadConfig(),
      devAuth: false,
      dataRoot: dir,
      dbFile: join(dir, "test.db"),
      sessionRoot: join(dir, "sessions"),
      workspaceRoot: join(dir, "workspaces"),
      uploadRoot: join(dir, "uploads"),
      knowledgeRoot: join(dir, "knowledge"),
      authPath: join(dir, "secure/auth.json"),
    };
    gateway = new FakeGateway();
    instance = await createApp({
      config,
      database: createDatabase({ file: config.dbFile }),
      runtime: new StubRuntime(),
      dbGateway: gateway,
    });
    instance.auth.seedAdmin("admin", "admin-pass-123");
    adminCookie = cookieOf(
      await instance.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "admin-pass-123" },
      }),
    );
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates, lists, tests, edits and deletes a connection without leaking the password", async () => {
    const created = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
      payload: BASE,
    });
    expect(created.statusCode).toBe(201);
    const connection = created.json() as DbConnectionInfo;
    expect(connection).toMatchObject({
      name: BASE.name,
      kind: "sqlserver",
      port: 1433,
      databaseName: "HISDB",
      hasPassword: true,
      environment: "test",
      enabled: true,
      maxRows: 50,
      timeoutMs: 8000,
    });
    expect(created.body).not.toContain("secret-pass");
    expect((connection as unknown as Record<string, unknown>).password).toBeUndefined();

    const listed = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
    });
    expect(listed.json() as DbConnectionInfo[]).toHaveLength(1);

    const tested = await instance.app.inject({
      method: "POST",
      url: `/api/admin/db-connections/${connection.id}/test`,
      headers: { cookie: adminCookie },
    });
    expect(tested.json()).toMatchObject({ ok: true, version: "Microsoft SQL Server 2019" });
    expect(gateway.lastConfig?.password).toBe("secret-pass");
    expect(gateway.lastConfig?.databaseName).toBe("HISDB");

    const afterTest = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
    });
    expect((afterTest.json() as DbConnectionInfo[])[0]).toMatchObject({
      lastTestOk: true,
      lastTestMessage: expect.stringContaining("连接成功"),
    });

    const edited = await instance.app.inject({
      method: "PATCH",
      url: `/api/admin/db-connections/${connection.id}`,
      headers: { cookie: adminCookie },
      payload: { name: "HIS 测试库-2", maxRows: 80 },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json() as DbConnectionInfo).toMatchObject({ name: "HIS 测试库-2", maxRows: 80, hasPassword: true });

    // Blank password on edit must keep the old one.
    await instance.app.inject({
      method: "POST",
      url: `/api/admin/db-connections/${connection.id}/test`,
      headers: { cookie: adminCookie },
    });
    expect(gateway.lastConfig?.password).toBe("secret-pass");

    const deleted = await instance.app.inject({
      method: "DELETE",
      url: `/api/admin/db-connections/${connection.id}`,
      headers: { cookie: adminCookie },
    });
    expect(deleted.json()).toEqual({ deleted: true });
    const empty = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
    });
    expect(empty.json()).toEqual([]);
  });

  it("rejects duplicates, incomplete input and non-admin access", async () => {
    const first = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
      payload: BASE,
    });
    expect(first.statusCode).toBe(201);

    const duplicate = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
      payload: { ...BASE },
    });
    expect(duplicate.statusCode).toBe(409);

    const noPassword = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
      payload: { ...BASE, name: "无密码", password: "" },
    });
    expect(noPassword.statusCode).toBe(400);

    const badKind = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
      payload: { ...BASE, name: "坏类型", kind: "mysql" },
    });
    expect(badKind.statusCode).toBe(400);

    const bobCreated = await instance.app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie: adminCookie },
      payload: { username: "bob", displayName: "Bob" },
    });
    const bobCookie = cookieOf(
      await instance.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "bob", password: bobCreated.json().initialPassword },
      }),
    );
    const forbidden = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-connections",
      headers: { cookie: bobCookie },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it("stores Oracle SID and records failed tests", async () => {
    const created = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
      payload: {
        ...BASE,
        name: "EMR 测试库",
        kind: "oracle",
        port: 1521,
        databaseName: "ORCL",
        host: "fail",
        options: { encrypt: true, trustServerCertificate: true },
      },
    });
    expect(created.statusCode).toBe(201);
    const connection = created.json() as DbConnectionInfo;
    expect(connection).toMatchObject({
      kind: "oracle",
      databaseName: "ORCL",
      options: { encrypt: false, trustServerCertificate: false },
    });

    const tested = await instance.app.inject({
      method: "POST",
      url: `/api/admin/db-connections/${connection.id}/test`,
      headers: { cookie: adminCookie },
    });
    expect(tested.json()).toMatchObject({ ok: false, message: "登录失败" });
    expect(gateway.lastConfig).toMatchObject({ kind: "oracle", databaseName: "ORCL", password: "secret-pass" });

    const listed = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
    });
    expect((listed.json() as DbConnectionInfo[])[0]).toMatchObject({
      lastTestOk: false,
      lastTestMessage: "登录失败",
    });
  });

  it("lists query audits with display names, filters and paging", async () => {
    const created = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: { cookie: adminCookie },
      payload: BASE,
    });
    const connection = created.json() as DbConnectionInfo;

    const bobCreated = await instance.app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie: adminCookie },
      payload: { username: "bob", displayName: "Bob" },
    });
    const bobId = bobCreated.json().user.id as string;

    const repo = new Repository(instance.database);
    const wid = instance.config.teamWorkspaceId;
    repo.recordDbQueryAudit({
      workspaceId: wid,
      sessionId: "s1",
      userId: bobId,
      connectionId: connection.id,
      sqlText: "SELECT * FROM t",
      status: "ok",
      errorCode: null,
      durationMs: 5,
      rowCount: 1,
      truncated: false,
    });
    repo.recordDbQueryAudit({
      workspaceId: wid,
      sessionId: "s1",
      userId: bobId,
      connectionId: connection.id,
      sqlText: "UPDATE t SET x = 1",
      status: "rejected",
      errorCode: "SQL_REJECTED",
      durationMs: 1,
      rowCount: 0,
      truncated: false,
    });

    const list = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-query-audits",
      headers: { cookie: adminCookie },
    });
    expect(list.statusCode).toBe(200);
    const payload = list.json() as { total: number; items: Array<Record<string, unknown>> };
    expect(payload.total).toBe(2);
    expect(payload.items[0]).toMatchObject({
      connectionId: connection.id,
      connectionName: BASE.name,
      userDisplayName: "Bob",
    });

    const filtered = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-query-audits?status=rejected",
      headers: { cookie: adminCookie },
    });
    expect(filtered.json()).toMatchObject({
      total: 1,
      items: [{ status: "rejected", errorCode: "SQL_REJECTED" }],
    });

    const paged = await instance.app.inject({
      method: "GET",
      url: "/api/admin/db-query-audits?limit=1&offset=1",
      headers: { cookie: adminCookie },
    });
    expect(paged.json()).toMatchObject({ total: 2, items: [{ connectionName: BASE.name }] });
  });
});
