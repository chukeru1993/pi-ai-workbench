import { decryptSecret, encryptSecret, loadOrCreateKey } from "./crypto.ts";
import { sanitizeDbError } from "./errors.ts";
import { closeOraclePools, describeOracle, queryOracle, testOracle } from "./drivers/oracle.ts";
import { closeSqlServerPools, describeSqlServer, querySqlServer, testSqlServer } from "./drivers/sqlserver.ts";
import type {
  DbConnectionConfig,
  DbDescribeOutcome,
  DbQueryOutcome,
  DbTestResult,
} from "./types.ts";
import { validateReadOnlySql } from "./validate.ts";

export { sanitizeDbError } from "./errors.ts";

export interface DbGatewayOptions {
  /** `data/.db-connection-key` unless DB_CONNECTION_KEY is set. */
  keyFile: string;
  /** Optional Oracle Instant Client directory (thick mode). */
  oracleLibDir?: string;
}

/** Narrow contract so tests and P2 tool wiring can substitute the gateway. */
export interface DbGatewayApi {
  encrypt(password: string): string;
  decrypt(payload: string): string;
  testConnection(config: DbConnectionConfig): Promise<DbTestResult>;
  describe(config: DbConnectionConfig, schema?: string, table?: string): Promise<DbDescribeOutcome>;
  query(config: DbConnectionConfig, sql: string, maxRows: number): Promise<DbQueryOutcome>;
  /** Close the pool for one edited/deleted connection. */
  closePool?(connectionId: string): Promise<void>;
  /** Close all pools on server shutdown. */
  close?(): Promise<void>;
}

/** Server-side facade: credentials never leave this boundary in plaintext. */
export class DbGateway implements DbGatewayApi {
  private readonly key: Buffer;
  private readonly oracleLibDir: string | undefined;

  constructor(options: DbGatewayOptions) {
    this.key = loadOrCreateKey(options.keyFile);
    this.oracleLibDir = options.oracleLibDir;
  }

  encrypt(password: string): string {
    return encryptSecret(password, this.key);
  }

  decrypt(payload: string): string {
    return decryptSecret(payload, this.key);
  }

  async testConnection(config: DbConnectionConfig): Promise<DbTestResult> {
    const startedAt = Date.now();
    try {
      const probe =
        config.kind === "oracle"
          ? await testOracle(config, this.oracleLibDir)
          : await testSqlServer(config);
      return {
        ok: true,
        durationMs: Date.now() - startedAt,
        version: probe.version,
        database: probe.database,
        message: null,
      };
    } catch (error) {
      return {
        ok: false,
        durationMs: Date.now() - startedAt,
        version: null,
        database: null,
        message: sanitizeDbError(error, config.password),
      };
    }
  }

  async describe(
    config: DbConnectionConfig,
    schema?: string,
    table?: string,
  ): Promise<DbDescribeOutcome> {
    return config.kind === "oracle"
      ? describeOracle(config, schema, table, this.oracleLibDir)
      : describeSqlServer(config, schema, table);
  }

  async query(config: DbConnectionConfig, sql: string, maxRows: number): Promise<DbQueryOutcome> {
    const validation = validateReadOnlySql(sql, config.kind);
    if (!validation.ok) {
      return {
        ok: false,
        code: "SQL_REJECTED",
        message: validation.reason ?? "SQL 被拒绝",
        durationMs: 0,
      };
    }
    return config.kind === "oracle"
      ? queryOracle(config, validation.sql, maxRows, this.oracleLibDir)
      : querySqlServer(config, validation.sql, maxRows);
  }

  async closePool(connectionId: string): Promise<void> {
    await Promise.all([closeSqlServerPools(connectionId), closeOraclePools(connectionId)]);
  }

  async close(): Promise<void> {
    await Promise.all([closeSqlServerPools(), closeOraclePools()]);
  }
}

