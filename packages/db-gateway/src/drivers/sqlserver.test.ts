import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbConnectionConfig } from "../types.ts";
import { closeSqlServerPools, querySqlServer } from "./sqlserver.ts";

const state = vi.hoisted(() => ({
  metadata: {} as Record<string, unknown>,
  recordset: [] as Array<Record<string, unknown>>,
  queries: [] as string[],
  poolCreations: 0,
}));

vi.mock("mssql", () => {
  class FakeRequest {
    private listener: ((metadata: Record<string, unknown>) => void) | null = null;
    on(event: string, listener: (metadata: Record<string, unknown>) => void) {
      if (event === "recordset") this.listener = listener;
    }
    async query(sql: string) {
      state.queries.push(sql);
      if (sql.trim() === "SET ROWCOUNT 0") return {};
      this.listener?.(state.metadata);
      return { recordset: state.recordset };
    }
  }

  class FakePool {
    pool = { acquire: () => ({ promise: Promise.resolve({ fake: "connection" }) }) };
    constructor() {
      state.poolCreations += 1;
    }
    async connect() {}
    request() {
      return new FakeRequest();
    }
    release() {}
    async close() {}
  }

  return { default: { ConnectionPool: FakePool, Request: FakeRequest, NVarChar: "NVarChar", BigInt: "BigInt" } };
});

const config: DbConnectionConfig = {
  kind: "sqlserver",
  host: "127.0.0.1",
  port: 1433,
  databaseName: "HISDB",
  username: "readonly",
  password: "secret",
  options: { encrypt: false, trustServerCertificate: true },
  timeoutMs: 5000,
};

describe("sqlserver query driver", () => {
  beforeEach(async () => {
    await closeSqlServerPools();
    state.metadata = {};
    state.recordset = [];
    state.queries = [];
    state.poolCreations = 0;
  });

  it("keeps column metadata for an empty result set", async () => {
    state.metadata = { ID: {}, NAME: {} };
    const outcome = await querySqlServer(config, "SELECT ID, NAME FROM t WHERE 1 = 0", 100);
    expect(outcome).toMatchObject({
      ok: true,
      columns: ["ID", "NAME"],
      rows: [],
      rowCount: 0,
      truncated: false,
    });
    expect(state.queries.some((sql) => sql.includes("SET ROWCOUNT 101"))).toBe(true);
    expect(state.queries).toContain("SET ROWCOUNT 0");
  });

  it("returns rows and columns for a non-empty result", async () => {
    state.metadata = { ID: {} };
    state.recordset = [{ ID: 1 }];
    const outcome = await querySqlServer(config, "SELECT ID FROM t", 100);
    expect(outcome).toMatchObject({
      ok: true,
      columns: ["ID"],
      rows: [{ ID: 1 }],
      rowCount: 1,
    });
  });

  it("reuses one pool for repeated queries", async () => {
    state.metadata = { ID: {} };
    state.recordset = [{ ID: 1 }];
    await querySqlServer(config, "SELECT ID FROM t", 10);
    await querySqlServer(config, "SELECT ID FROM t", 10);
    expect(state.poolCreations).toBe(1);
  });
});
