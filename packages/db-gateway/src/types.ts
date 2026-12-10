/** PostgreSQL-style naming is avoided: these are the only two kinds the product supports. */
export type DbConnectionKind = "sqlserver" | "oracle";

export interface DbConnectionTlsOptions {
  encrypt: boolean;
  trustServerCertificate: boolean;
}

/** Plaintext config used only inside the server process. Never serialize this. */
export interface DbConnectionConfig {
  /** Internal pool key; never exposed to the Agent or UI. */
  connectionId?: string;
  kind: DbConnectionKind;
  host: string;
  port: number;
  databaseName: string;
  username: string;
  password: string;
  options: DbConnectionTlsOptions;
  timeoutMs: number;
}

export interface DbTestResult {
  ok: boolean;
  durationMs: number;
  version: string | null;
  database: string | null;
  message: string | null;
}

export type DbErrorCode =
  | "CONNECTION_NOT_FOUND"
  | "NOT_ALLOWED"
  | "SQL_REJECTED"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "DB_ERROR";

export interface DbQuerySuccess {
  ok: true;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  durationMs: number;
}

export interface DbQueryFailure {
  ok: false;
  code: DbErrorCode;
  message: string;
  durationMs: number;
}

export type DbQueryOutcome = DbQuerySuccess | DbQueryFailure;

export interface DbTableInfo {
  schema: string | null;
  name: string;
}

export interface DbColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
}

export interface DbDescribeSuccess {
  ok: true;
  tables: DbTableInfo[];
  columns: DbColumnInfo[];
  truncated: boolean;
}

export interface DbDescribeFailure {
  ok: false;
  code: DbErrorCode;
  message: string;
}

export type DbDescribeOutcome = DbDescribeSuccess | DbDescribeFailure;

export type SqlDialect = "sqlserver" | "oracle";
