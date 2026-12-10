import { connectionPoolKey } from "../pool-key.ts";
import { classifyDbError, sanitizeDbError } from "../errors.ts";
import { limitRows, normalizeRow } from "../format.ts";
import type {
  DbConnectionConfig,
  DbDescribeOutcome,
  DbQueryOutcome,
} from "../types.ts";

interface SqlServerProbe {
  version: string | null;
  database: string | null;
}

type SqlPool = import("mssql").ConnectionPool;
type SqlRequestCtor = new (
  parent: unknown,
  overrides?: { requestTimeout?: number },
) => {
  on: (event: string, listener: (metadata: Record<string, unknown>) => void) => void;
  query: (sql: string) => Promise<{ recordset?: Array<Record<string, unknown>> }>;
};

/** One pool per configured connection: 10 connections max, idle 60s. */
const pools = new Map<string, Promise<SqlPool>>();

function poolConfig(config: DbConnectionConfig) {
  return {
    server: config.host,
    port: config.port,
    database: config.databaseName,
    user: config.username,
    password: config.password,
    options: {
      encrypt: config.options.encrypt,
      trustServerCertificate: config.options.trustServerCertificate,
    },
    connectionTimeout: config.timeoutMs,
    requestTimeout: config.timeoutMs,
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 60_000,
    },
  };
}

async function getPool(config: DbConnectionConfig): Promise<SqlPool> {
  const key = connectionPoolKey(config);
  let pending = pools.get(key);
  if (!pending) {
    const sql = (await import("mssql")).default;
    const pool = new sql.ConnectionPool(poolConfig(config));
    pending = pool.connect().then(() => pool);
    pools.set(key, pending);
  }
  try {
    return await pending;
  } catch (error) {
    pools.delete(key);
    throw error;
  }
}

/** Close one connection's pool (config update/delete) or all pools (shutdown). */
export async function closeSqlServerPools(connectionId?: string): Promise<void> {
  const target = connectionId ? `id:${connectionId}` : null;
  for (const [key, pending] of [...pools]) {
    if (target && key !== target) continue;
    pools.delete(key);
    try {
      const pool = await pending;
      await pool.close();
    } catch {
      // A pool that failed to open has nothing left to close.
    }
  }
}

/** Connect with the shared pool; the Agent keeps no per-query socket. */
export async function testSqlServer(config: DbConnectionConfig): Promise<SqlServerProbe> {
  const pool = await getPool(config);
  const result = await pool.request().query("SELECT @@VERSION AS version, DB_NAME() AS databaseName");
  const row = (result.recordset?.[0] ?? null) as { version?: string; databaseName?: string } | null;
  return {
    version: row?.version ?? null,
    database: row?.databaseName ?? config.databaseName,
  };
}

export async function querySqlServer(
  config: DbConnectionConfig,
  sqlText: string,
  maxRows: number,
): Promise<DbQueryOutcome> {
  const startedAt = Date.now();
  try {
    const sql = (await import("mssql")).default;
    const pool = await getPool(config);
    // SET ROWCOUNT is session-scoped. Acquire one connection, run the query and
    // reset the setting on that same connection before returning it to the pool.
    const internals = pool as unknown as {
      pool: { acquire(): { promise: Promise<unknown> } };
      release(connection: unknown): void;
    };
    const connection = await internals.pool.acquire().promise;
    const RequestCtor = sql.Request as unknown as SqlRequestCtor;

    try {
      const request = new RequestCtor(connection, { requestTimeout: config.timeoutMs });
      const columns: string[] = [];
      // mssql emits column metadata before rows; capture it so an empty result
      // still returns the column names promised by DbQuerySuccess.
      request.on("recordset", (metadata) => {
        columns.splice(0, columns.length, ...Object.keys(metadata ?? {}));
      });
      const result = await request.query(`SET ROWCOUNT ${maxRows + 1};\n${sqlText}`);
      const recordset = (result.recordset ?? []) as Array<Record<string, unknown>>;
      if (!columns.length) columns.push(...Object.keys(recordset[0] ?? {}));
      const normalized = recordset.map((row) => normalizeRow(row, columns));
      const limited = limitRows(normalized.map((item) => item.row), maxRows);
      return {
        ok: true,
        columns,
        rows: limited.rows,
        rowCount: limited.rows.length,
        truncated: limited.truncated || normalized.some((item) => item.truncated),
        durationMs: Date.now() - startedAt,
      };
    } finally {
      try {
        const reset = new RequestCtor(connection, { requestTimeout: config.timeoutMs });
        await reset.query("SET ROWCOUNT 0");
      } catch {
        // The connection may already be broken; release will dispose it.
      }
      try {
        internals.release(connection);
      } catch {
        // Pool shutdown may race with release.
      }
    }
  } catch (error) {
    return {
      ok: false,
      code: classifyDbError(error),
      message: sanitizeDbError(error, config.password),
      durationMs: Date.now() - startedAt,
    };
  }
}

export async function describeSqlServer(
  config: DbConnectionConfig,
  schema: string | undefined,
  table: string | undefined,
): Promise<DbDescribeOutcome> {
  try {
    const sql = (await import("mssql")).default;
    const pool = await getPool(config);
    const request = pool.request();

    if (!table) {
      const result = await request.query(`
        SELECT TABLE_SCHEMA AS [schema], TABLE_NAME AS [name]
        FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_TYPE IN ('BASE TABLE', 'VIEW')
        ORDER BY TABLE_SCHEMA, TABLE_NAME`);
      const rows = (result.recordset ?? []) as Array<{ schema: string; name: string }>;
      return {
        ok: true,
        tables: rows.slice(0, 500).map((row) => ({ schema: row.schema, name: row.name })),
        columns: [],
        truncated: rows.length > 500,
      };
    }

    request.input("table", sql.NVarChar, table);
    request.input("schema", sql.NVarChar, schema ?? null);
    const result = await request.query(`
      SELECT COLUMN_NAME AS [name], DATA_TYPE AS [type], IS_NULLABLE AS [nullable],
             CHARACTER_MAXIMUM_LENGTH AS [maxLength], NUMERIC_PRECISION AS [precision],
             NUMERIC_SCALE AS [scale]
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME = @table AND (@schema IS NULL OR TABLE_SCHEMA = @schema)
      ORDER BY ORDINAL_POSITION`);
    const rows = (result.recordset ?? []) as Array<{
      name: string;
      type: string;
      nullable: string;
      maxLength: number | null;
      precision: number | null;
      scale: number | null;
    }>;
    return {
      ok: true,
      tables: [],
      columns: rows.slice(0, 500).map((row) => ({
        name: row.name,
        type: formatSqlServerType(row),
        nullable: row.nullable === "YES",
      })),
      truncated: rows.length > 500,
    };
  } catch (error) {
    return {
      ok: false,
      code: classifyDbError(error),
      message: sanitizeDbError(error, config.password),
    };
  }
}

function formatSqlServerType(row: {
  type: string;
  maxLength: number | null;
  precision: number | null;
  scale: number | null;
}): string {
  if (row.maxLength != null && row.maxLength > 0) {
    return `${row.type}(${row.maxLength === -1 ? "max" : row.maxLength})`;
  }
  if (row.precision != null) {
    return `${row.type}(${row.precision},${row.scale ?? 0})`;
  }
  return row.type;
}
