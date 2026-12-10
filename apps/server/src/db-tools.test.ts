import { describe, expect, it } from "vitest";
import { createDbTools, DB_TOOL_SUMMARY, type DbToolDeps } from "@workbench/extensions";

const call = {} as never;

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  const block = result.content[0];
  expect(block.type).toBe("text");
  return block.text ?? "";
}

function deps(overrides: Partial<DbToolDeps> = {}): DbToolDeps {
  return {
    listConnections: () => [
      {
        id: "db-1",
        name: "HIS 测试库",
        kind: "sqlserver",
        databaseName: "HISDB",
        environment: "test",
      },
    ],
    query: async () => ({
      ok: true,
      columns: ["ID"],
      rows: [{ ID: 1 }],
      rowCount: 1,
      truncated: false,
      durationMs: 3,
    }),
    ...overrides,
  };
}

describe("database agent tools", () => {
  it("advertises only db_list_connections and db_query", () => {
    expect(DB_TOOL_SUMMARY.map((tool) => tool.name)).toEqual(["db_list_connections", "db_query"]);
    expect(createDbTools(deps()).map((tool) => tool.name)).toEqual(["db_list_connections", "db_query"]);
  });

  it("describes Oracle 11g row limiting accurately", () => {
    const description = DB_TOOL_SUMMARY.find((tool) => tool.name === "db_query")?.description ?? "";
    expect(description).toContain("Oracle 11g uses ROWNUM");
    expect(description).toContain("FETCH FIRST is only supported on 12c+");
  });

  it("lists only the connections handed in by the server", async () => {
    const tool = createDbTools(deps()).find((item) => item.name === "db_list_connections")!;
    const payload = JSON.parse(textOf(await tool.execute("call-1", {}, undefined, undefined, call)));
    expect(payload).toEqual([
      { id: "db-1", name: "HIS 测试库", kind: "sqlserver", databaseName: "HISDB", environment: "test" },
    ]);
  });

  it("passes maxRows and serializes query results", async () => {
    let seen: { connectionId: string; sql: string; maxRows?: number } | null = null;
    const tool = createDbTools(
      deps({
        query: async (connectionId, sql, maxRows) => {
          seen = { connectionId, sql, maxRows };
          return {
            ok: true,
            columns: ["ID"],
            rows: [{ ID: 1 }],
            rowCount: 1,
            truncated: false,
            durationMs: 3,
          };
        },
      }),
    ).find((item) => item.name === "db_query")!;
    const payload = JSON.parse(
      textOf(
        await tool.execute(
          "call-2",
          { connectionId: "db-1", sql: "SELECT ID FROM t", maxRows: 20 },
          undefined,
          undefined,
          call,
        ),
      ),
    );
    expect(seen).toEqual({ connectionId: "db-1", sql: "SELECT ID FROM t", maxRows: 20 });
    expect(payload).toMatchObject({ connectionId: "db-1", ok: true, rowCount: 1, rows: [{ ID: 1 }] });
  });

  it("wraps rejections in a structured error", async () => {
    const tool = createDbTools(
      deps({
        query: async () => ({ ok: false, code: "SQL_REJECTED", message: "禁止关键字 UPDATE", durationMs: 1 }),
      }),
    ).find((item) => item.name === "db_query")!;
    const payload = JSON.parse(
      textOf(
        await tool.execute(
          "call-3",
          { connectionId: "db-1", sql: "UPDATE t SET x = 1" },
          undefined,
          undefined,
          call,
        ),
      ),
    );
    expect(payload.ok).toBe(false);
    expect(payload.error.code).toBe("SQL_REJECTED");
    expect(payload.error.message).toContain("UPDATE");
  });
});
