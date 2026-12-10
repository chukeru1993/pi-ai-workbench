import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, Repository, type WorkbenchDatabase } from "@workbench/database";
import type {
  DbConnectionConfig,
  DbDescribeOutcome,
  DbGatewayApi,
  DbQueryOutcome,
  DbTestResult,
} from "@workbench/db-gateway";
import { createDbToolDeps, wantsDbTools } from "./db-agent.ts";

class FakeGateway implements DbGatewayApi {
  lastConfig: DbConnectionConfig | null = null;
  lastMaxRows = 0;
  queryCalls = 0;
  decryptFails = false;

  encrypt(value: string): string {
    return `enc:${value}`;
  }

  decrypt(value: string): string {
    if (this.decryptFails) throw new Error("bad key");
    return value.replace(/^enc:/, "");
  }

  async testConnection(): Promise<DbTestResult> {
    return { ok: true, durationMs: 1, version: "test", database: "test", message: null };
  }

  async describe(): Promise<DbDescribeOutcome> {
    return { ok: true, tables: [], columns: [], truncated: false };
  }

  async query(config: DbConnectionConfig, _sql: string, maxRows: number): Promise<DbQueryOutcome> {
    this.queryCalls += 1;
    this.lastConfig = config;
    this.lastMaxRows = maxRows;
    return {
      ok: true,
      columns: ["ID"],
      rows: [{ ID: 1 }],
      rowCount: 1,
      truncated: false,
      durationMs: 2,
    };
  }
}

describe("database tool security boundary", () => {
  let dir: string;
  let database: WorkbenchDatabase;
  let repo: Repository;
  let gateway: FakeGateway;
  let allowedId: string;
  let otherId: string;

  it("requires an explicit db_* tool opt-in", () => {
    expect(wantsDbTools(undefined)).toBe(false);
    expect(wantsDbTools(null)).toBe(false);
    expect(wantsDbTools([])).toBe(false);
    expect(wantsDbTools(["read", "grep"])).toBe(false);
    expect(wantsDbTools(["db_query"])).toBe(true);
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "workbench-db-agent-"));
    database = createDatabase({ file: join(dir, "test.db") });
    repo = new Repository(database);
    repo.createWorkspace("team", "Team");
    const user = repo.createUserAccount({ username: "u", displayName: "U", passwordHash: "x" });
    repo.upsertAgentProfile({ id: "p", workspaceId: "team", name: "P" });
    repo.createCapability({ id: "cap", workspaceId: "team", name: "Cap", profileId: "p" });
    repo.createSession({
      id: "s1",
      workspaceId: "team",
      userId: user.id,
      capabilityId: "cap",
      cwd: "/tmp",
    });
    const base = {
      workspaceId: "team",
      kind: "sqlserver" as const,
      host: "127.0.0.1",
      port: 1433,
      databaseName: "HISDB",
      username: "readonly",
      passwordEnc: "enc:secret",
      options: { encrypt: false, trustServerCertificate: true },
      maxRows: 50,
      timeoutMs: 5000,
      createdBy: null,
    };
    allowedId = repo.createDbConnection({ ...base, id: "db-allowed", name: "HIS" }).id;
    otherId = repo.createDbConnection({ ...base, id: "db-other", name: "EMR" }).id;
    repo.setCapabilityDbConnections("cap", [allowedId]);
    gateway = new FakeGateway();
  });

  afterEach(() => {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const deps = (allowQuery = true) =>
    createDbToolDeps({
      repo,
      gateway,
      workspaceId: "team",
      sessionId: "s1",
      capabilityId: "cap",
      allowQuery: () => allowQuery,
    });

  const audits = () =>
    database.sqlite.prepare("SELECT * FROM db_query_audits ORDER BY rowid").all() as Array<
      Record<string, unknown>
    >;

  it("lists only allowed and enabled connections", () => {
    expect(deps().listConnections().map((item) => item.id)).toEqual([allowedId]);
    repo.updateDbConnection(allowedId, { enabled: false });
    expect(deps().listConnections()).toEqual([]);
  });

  it("executes allowed SQL with the connection row cap and records an audit", async () => {
    const outcome = await deps().query(allowedId, "SELECT * FROM t", 200);
    expect(outcome.ok).toBe(true);
    expect(gateway.lastMaxRows).toBe(50);
    expect(gateway.lastConfig?.password).toBe("secret");
    const [audit] = audits();
    expect(audit).toMatchObject({
      workspace_id: "team",
      session_id: "s1",
      connection_id: allowedId,
      status: "ok",
      error_code: null,
      row_count: 1,
      truncated: 0,
    });
    expect(String(audit.sql_text)).toContain("SELECT * FROM t");
  });

  it("rejects write SQL before touching the driver and audits the rejection", async () => {
    const outcome = await deps().query(allowedId, "UPDATE t SET x = 1", 10);
    expect(outcome).toMatchObject({ ok: false, code: "SQL_REJECTED" });
    expect(gateway.queryCalls).toBe(0);
    expect(audits()[0]).toMatchObject({ status: "rejected", error_code: "SQL_REJECTED" });
  });

  it("rejects connections not in the capability allowlist", async () => {
    const outcome = await deps().query(otherId, "SELECT 1", 10);
    expect(outcome).toMatchObject({ ok: false, code: "NOT_ALLOWED" });
    expect(gateway.queryCalls).toBe(0);
    expect(audits()[0]).toMatchObject({ connection_id: otherId, status: "rejected", error_code: "NOT_ALLOWED" });
  });

  it("throttles and reports decryption failures without leaking details", async () => {
    const limited = await deps(false).query(allowedId, "SELECT 1", 10);
    expect(limited).toMatchObject({ ok: false, code: "RATE_LIMITED" });

    gateway.decryptFails = true;
    const broken = await deps().query(allowedId, "SELECT 1", 10);
    expect(broken).toMatchObject({ ok: false, code: "DB_ERROR", message: "连接密码无法解密，请重新录入" });
    expect(audits().map((row) => row.status)).toEqual(["rejected", "db_error"]);
  });
});
