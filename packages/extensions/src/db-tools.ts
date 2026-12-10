import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export interface DbToolConnection {
  id: string;
  name: string;
  kind: "sqlserver" | "oracle";
  databaseName: string;
  environment: "test";
}

export interface DbToolColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export interface DbToolTable {
  schema: string | null;
  name: string;
}

export interface DbToolQuerySuccess {
  ok: true;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  durationMs: number;
}

export interface DbToolFailure {
  ok: false;
  code: string;
  message: string;
  durationMs?: number;
}

export type DbToolQueryOutcome = DbToolQuerySuccess | DbToolFailure;

export interface DbToolDescribeSuccess {
  ok: true;
  tables: DbToolTable[];
  columns: DbToolColumn[];
  truncated: boolean;
}

export type DbToolDescribeOutcome = DbToolDescribeSuccess | DbToolFailure;

export interface DbToolDeps {
  listConnections: () => DbToolConnection[];
  describe: (connectionId: string, schema?: string, table?: string) => Promise<DbToolDescribeOutcome>;
  query: (connectionId: string, sql: string, maxRows?: number) => Promise<DbToolQueryOutcome>;
}

const LIST_DESCRIPTION =
  "List business test database connections available to this capability. " +
  "Call this before db_describe/db_query. An empty list means no database access is configured.";

const DESCRIBE_DESCRIPTION =
  "Inspect a business test database before writing SQL. Without `table`, lists schemas/tables " +
  "(max 500); with `table`, returns column names, types and nullability. Never guess table names.";

const QUERY_DESCRIPTION =
  "Execute one read-only SELECT/WITH statement against a business test database. " +
  "INSERT/UPDATE/DELETE/DDL/EXEC, SELECT INTO and multi-statement SQL are rejected. " +
  "SQL Server supports TOP and WITH (NOLOCK); Oracle 11g uses ROWNUM, while FETCH FIRST is only supported on 12c+. " +
  "Returns columns, rows (max 200), rowCount, truncated and durationMs.";

/** Advertised copy for /api/tools/catalog and capability publish validation. */
export const DB_TOOL_SUMMARY: ReadonlyArray<{ name: string; description: string }> = [
  { name: "db_list_connections", description: LIST_DESCRIPTION },
  { name: "db_describe", description: DESCRIBE_DESCRIPTION },
  { name: "db_query", description: QUERY_DESCRIPTION },
];

function textResult(payload: unknown, details: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    details,
  };
}

/**
 * Database tools are injected with callbacks so this package stays independent
 * of persistence and drivers. The server enforces the capability allowlist.
 */
export function createDbTools(deps: DbToolDeps) {
  const connectionOf = (connectionId: string) =>
    deps.listConnections().find((connection) => connection.id === connectionId) ?? null;

  const listConnections = defineTool({
    name: "db_list_connections",
    label: "List Database Connections",
    description: LIST_DESCRIPTION,
    promptSnippet: "db_list_connections(): allowed test databases for this capability",
    parameters: Type.Object({}),
    async execute() {
      const connections = deps.listConnections();
      return textResult(connections, { count: connections.length });
    },
  });

  const describe = defineTool({
    name: "db_describe",
    label: "Describe Database Tables",
    description: DESCRIBE_DESCRIPTION,
    promptSnippet: "db_describe(connectionId, schema?, table?): list tables or inspect columns",
    parameters: Type.Object({
      connectionId: Type.String({ description: "Connection id from db_list_connections", maxLength: 100 }),
      schema: Type.Optional(Type.String({ description: "Schema/owner; omit for the default schema", maxLength: 100 })),
      table: Type.Optional(Type.String({ description: "Table name; omit to list tables", maxLength: 200 })),
    }),
    async execute(_toolCallId, params) {
      const outcome = await deps.describe(params.connectionId, params.schema, params.table);
      if (!outcome.ok) {
        return textResult(
          {
            connectionId: params.connectionId,
            connection: connectionOf(params.connectionId),
            ok: false,
            error: { code: outcome.code, message: outcome.message },
          },
          { ok: false, code: outcome.code },
        );
      }
      return textResult(
        { connectionId: params.connectionId, connection: connectionOf(params.connectionId), ...outcome },
        { ok: true, tables: outcome.tables.length, columns: outcome.columns.length, truncated: outcome.truncated },
      );
    },
  });

  const query = defineTool({
    name: "db_query",
    label: "Query Database",
    description: QUERY_DESCRIPTION,
    promptSnippet: "db_query(connectionId, sql, maxRows?): run one read-only SELECT on a test database",
    parameters: Type.Object({
      connectionId: Type.String({ description: "Connection id from db_list_connections", maxLength: 100 }),
      sql: Type.String({ description: "One SELECT/WITH statement", minLength: 1, maxLength: 20000 }),
      maxRows: Type.Optional(Type.Number({ description: "Rows to return, default 100, max 200", minimum: 1, maximum: 200 })),
    }),
    async execute(_toolCallId, params) {
      const outcome = await deps.query(params.connectionId, params.sql, params.maxRows);
      if (!outcome.ok) {
        return textResult(
          {
            connectionId: params.connectionId,
            connection: connectionOf(params.connectionId),
            ok: false,
            error: { code: outcome.code, message: outcome.message },
          },
          { ok: false, code: outcome.code },
        );
      }
      return textResult(
        { connectionId: params.connectionId, connection: connectionOf(params.connectionId), ...outcome },
        { ok: true, rowCount: outcome.rowCount, truncated: outcome.truncated },
      );
    },
  });

  return [listConnections, describe, query];
}
