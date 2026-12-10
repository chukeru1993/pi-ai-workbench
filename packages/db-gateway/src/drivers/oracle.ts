import { connectionPoolKey } from "../pool-key.ts";
import { classifyDbError, sanitizeDbError } from "../errors.ts";
import { limitRows, normalizeRow } from "../format.ts";
import type {
  DbConnectionConfig,
  DbDescribeOutcome,
  DbQueryOutcome,
} from "../types.ts";

interface OracleProbe {
  version: string | null;
  database: string | null;
}

type OracleModule = typeof import("oracledb");
type OraclePool = import("oracledb").Pool;

let modulePromise: Promise<OracleModule> | null = null;
let clientInitialized = false;

/** One pool per configured connection: 10 connections max, idle 60s. */
const pools = new Map<string, Promise<{ oracledb: OracleModule; pool: OraclePool }>>();

/**
 * Oracle 11g has no thin-mode support, so thick mode is the only option.
 * Initialize lazily: a missing Instant Client must not break server startup.
 */
async function loadOracle(libDir: string | undefined): Promise<OracleModule> {
  // The driver is CommonJS; dynamic import exposes its API on `default`.
  modulePromise ??= import("oracledb").then((loaded) => {
    const mod = loaded as unknown as typeof loaded & { default?: typeof loaded };
    return mod.default ?? loaded;
  });
  const oracledb = await modulePromise;
  if (!clientInitialized) {
    oracledb.initOracleClient(libDir ? { libDir } : undefined);
    // Fetch CLOBs as strings so result rows stay JSON-serializable.
    oracledb.fetchAsString = [oracledb.CLOB, oracledb.NCLOB];
    clientInitialized = true;
  }
  return oracledb;
}

function connectString(config: DbConnectionConfig): string {
  // 11g commonly exposes a SID; the design keeps SID as the primary identifier.
  return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${config.host})(PORT=${config.port}))(CONNECT_DATA=(SID=${config.databaseName})))`;
}

async function getOraclePool(
  config: DbConnectionConfig,
  libDir: string | undefined,
): Promise<{ oracledb: OracleModule; pool: OraclePool }> {
  const key = connectionPoolKey(config);
  let pending = pools.get(key);
  if (!pending) {
    pending = (async () => {
      const oracledb = await loadOracle(libDir);
      const pool = await oracledb.createPool({
        user: config.username,
        password: config.password,
        connectString: connectString(config),
        poolMax: 10,
        poolMin: 0,
        poolIncrement: 1,
        poolTimeout: 60,
      });
      return { oracledb, pool };
    })();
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
export async function closeOraclePools(connectionId?: string): Promise<void> {
  const target = connectionId ? `id:${connectionId}` : null;
  for (const [key, pending] of [...pools]) {
    if (target && key !== target) continue;
    pools.delete(key);
    try {
      const { pool } = await pending;
      await pool.close(0);
    } catch {
      // A pool that failed to open has nothing left to close.
    }
  }
}

async function connect(config: DbConnectionConfig, libDir: string | undefined) {
  const { oracledb, pool } = await getOraclePool(config, libDir);
  const connection = await pool.getConnection();
  connection.callTimeout = config.timeoutMs;
  return { oracledb, connection };
}

export async function testOracle(
  config: DbConnectionConfig,
  libDir: string | undefined,
): Promise<OracleProbe> {
  const { connection } = await connect(config, libDir);
  try {
    let version: string | null = null;
    try {
      const result = await connection.execute("SELECT banner FROM v$version WHERE ROWNUM = 1");
      const rows = result.rows as unknown[][] | undefined;
      const banner = rows?.[0]?.[0];
      version = typeof banner === "string" ? banner : null;
    } catch {
      // v$version may be restricted for a read-only account; a trivial query is
      // enough to prove authentication and network reachability.
      await connection.execute("SELECT 1 FROM DUAL");
    }
    return { version, database: config.databaseName };
  } finally {
    await connection.close();
  }
}

export async function queryOracle(
  config: DbConnectionConfig,
  sqlText: string,
  maxRows: number,
  libDir: string | undefined,
): Promise<DbQueryOutcome> {
  const startedAt = Date.now();
  try {
    const { oracledb, connection } = await connect(config, libDir);
    try {
      const result = await connection.execute(sqlText, [], {
        maxRows: maxRows + 1,
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      });
      const columns = ((result.metaData ?? []) as Array<{ name: string }>).map((column) => column.name);
      const recordset = (result.rows ?? []) as Array<Record<string, unknown>>;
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
      await connection.close();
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

export async function describeOracle(
  config: DbConnectionConfig,
  schema: string | undefined,
  table: string | undefined,
  libDir: string | undefined,
): Promise<DbDescribeOutcome> {
  try {
    const { oracledb, connection } = await connect(config, libDir);
    try {
      if (!table) {
        // FETCH FIRST is 12c+; ROWNUM keeps 11g compatible.
        const result = await connection.execute(
          `SELECT * FROM (
             SELECT OWNER AS "schema", TABLE_NAME AS "name"
             FROM ALL_TABLES
             WHERE OWNER = NVL(UPPER(:owner), SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA'))
             ORDER BY TABLE_NAME
           ) WHERE ROWNUM <= 501`,
          { owner: schema ?? null },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
        const rows = (result.rows ?? []) as Array<{ schema: string; name: string }>;
        return {
          ok: true,
          tables: rows.slice(0, 500).map((row) => ({ schema: row.schema, name: row.name })),
          columns: [],
          truncated: rows.length > 500,
        };
      }

      const result = await connection.execute(
        `SELECT COLUMN_NAME AS "name", DATA_TYPE AS "type", NULLABLE AS "nullable",
                DATA_LENGTH AS "dataLength", DATA_PRECISION AS "precision", DATA_SCALE AS "scale"
         FROM ALL_TAB_COLUMNS
         WHERE OWNER = NVL(UPPER(:owner), SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA'))
           AND TABLE_NAME = UPPER(:table)
         ORDER BY COLUMN_ID`,
        { owner: schema ?? null, table },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
      const rows = (result.rows ?? []) as Array<{
        name: string;
        type: string;
        nullable: string;
        dataLength: number | null;
        precision: number | null;
        scale: number | null;
      }>;
      return {
        ok: true,
        tables: [],
        columns: rows.slice(0, 500).map((row) => ({
          name: row.name,
          type: formatOracleType(row),
          nullable: row.nullable === "Y",
        })),
        truncated: rows.length > 500,
      };
    } finally {
      await connection.close();
    }
  } catch (error) {
    return {
      ok: false,
      code: classifyDbError(error),
      message: sanitizeDbError(error, config.password),
    };
  }
}

function formatOracleType(row: {
  type: string;
  dataLength: number | null;
  precision: number | null;
  scale: number | null;
}): string {
  const base = row.type;
  if (["VARCHAR2", "CHAR", "NVARCHAR2", "NCHAR", "RAW"].includes(base) && row.dataLength != null) {
    return `${base}(${row.dataLength})`;
  }
  if (base === "NUMBER" && row.precision != null) {
    return `${base}(${row.precision},${row.scale ?? 0})`;
  }
  return base;
}
