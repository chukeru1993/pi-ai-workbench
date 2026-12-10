import type { Repository } from "@workbench/database";
import { validateReadOnlySql, type DbGatewayApi } from "@workbench/db-gateway";
import type { DbToolDeps } from "@workbench/extensions";

export interface DbAgentContext {
  repo: Repository;
  gateway: DbGatewayApi;
  workspaceId: string;
  sessionId: string;
  capabilityId: string | null;
  /** Per-session throttle (30 queries/minute), owned by createApp. */
  allowQuery: (sessionId: string) => boolean;
}

/**
 * Empty profile.tools means "all available tools" for legacy profiles. Database
 * tools are sensitive, so they require an explicit db_* opt-in even then.
 */
export function wantsDbTools(tools: string[] | null | undefined): boolean {
  return Boolean(tools?.some((tool) => tool.startsWith("db_")));
}

/**
 * Builds the database tool callbacks for one session. This is the security
 * boundary: capability allowlist, read-only validation, limits and auditing all
 * live here so the Pi adapter only forwards tool calls.
 */
export function createDbToolDeps(context: DbAgentContext): DbToolDeps {
  const { repo, gateway, workspaceId, sessionId, capabilityId, allowQuery } = context;

  const allowedIds = () => new Set(capabilityId ? repo.listCapabilityDbConnections(capabilityId) : []);
  const allowedConnections = () => {
    const ids = allowedIds();
    return repo.listDbConnections(workspaceId).filter((item) => item.enabled && ids.has(item.id));
  };
  const resolveConnection = (connectionId: string) => {
    const connection = repo.getDbConnection(connectionId);
    return connection && connection.workspaceId === workspaceId && allowedIds().has(connectionId)
      ? connection
      : null;
  };
  const sessionUserId = () => {
    try {
      return repo.getSessionRow(workspaceId, sessionId).userId;
    } catch {
      return null;
    }
  };
  const auditQuery = (
    connectionId: string,
    sqlText: string,
    status: "ok" | "rejected" | "timeout" | "db_error",
    errorCode: string | null,
    durationMs: number,
    rowCount = 0,
    truncated = false,
  ) => {
    repo.recordDbQueryAudit({
      workspaceId,
      sessionId,
      userId: sessionUserId(),
      connectionId,
      sqlText,
      status,
      errorCode,
      durationMs,
      rowCount,
      truncated,
    });
  };
  const connectionConfig = (connection: NonNullable<ReturnType<typeof resolveConnection>>) => {
    const secret = repo.getDbConnectionSecret(connection.id);
    if (!secret) throw new Error("连接密码缺失，请重新录入");
    return {
      connectionId: connection.id,
      kind: connection.kind,
      host: connection.host,
      port: connection.port,
      databaseName: connection.databaseName,
      username: connection.username,
      password: gateway.decrypt(secret),
      options: connection.options,
      timeoutMs: connection.timeoutMs,
    };
  };

  return {
    listConnections: () =>
      allowedConnections().map((connection) => ({
        id: connection.id,
        name: connection.name,
        kind: connection.kind,
        databaseName: connection.databaseName,
        environment: "test" as const,
      })),
    describe: async (connectionId, schema, table) => {
      const connection = resolveConnection(connectionId);
      if (!connection) {
        return { ok: false, code: "NOT_ALLOWED", message: "该能力未授权此数据库连接" };
      }
      if (!connection.enabled) {
        return { ok: false, code: "NOT_ALLOWED", message: "数据库连接已停用" };
      }
      try {
        return await gateway.describe(connectionConfig(connection), schema, table);
      } catch {
        return { ok: false, code: "DB_ERROR", message: "连接密码无法解密，请重新录入" };
      }
    },
    query: async (connectionId, sql, maxRows) => {
      const startedAt = Date.now();
      const connection = resolveConnection(connectionId);
      if (!connection) {
        auditQuery(connectionId, sql, "rejected", "NOT_ALLOWED", Date.now() - startedAt);
        return {
          ok: false,
          code: "NOT_ALLOWED",
          message: "该能力未授权此数据库连接",
          durationMs: Date.now() - startedAt,
        };
      }
      if (!connection.enabled) {
        auditQuery(connectionId, sql, "rejected", "NOT_ALLOWED", Date.now() - startedAt);
        return {
          ok: false,
          code: "NOT_ALLOWED",
          message: "数据库连接已停用",
          durationMs: Date.now() - startedAt,
        };
      }
      if (!allowQuery(sessionId)) {
        auditQuery(connectionId, sql, "rejected", "RATE_LIMITED", Date.now() - startedAt);
        return {
          ok: false,
          code: "RATE_LIMITED",
          message: "查询过于频繁，请稍后再试",
          durationMs: Date.now() - startedAt,
        };
      }
      const validation = validateReadOnlySql(sql, connection.kind);
      if (!validation.ok) {
        auditQuery(connectionId, sql, "rejected", "SQL_REJECTED", Date.now() - startedAt);
        return {
          ok: false,
          code: "SQL_REJECTED",
          message: validation.reason ?? "SQL 被拒绝",
          durationMs: Date.now() - startedAt,
        };
      }
      let dbConfig;
      try {
        dbConfig = connectionConfig(connection);
      } catch {
        auditQuery(connectionId, validation.sql, "db_error", "DB_ERROR", Date.now() - startedAt);
        return {
          ok: false,
          code: "DB_ERROR",
          message: "连接密码无法解密，请重新录入",
          durationMs: Date.now() - startedAt,
        };
      }
      const limit = Math.max(1, Math.min(maxRows ?? connection.maxRows, connection.maxRows, 200));
      const outcome = await gateway.query(dbConfig, validation.sql, limit);
      if (outcome.ok) {
        auditQuery(
          connectionId,
          validation.sql,
          "ok",
          null,
          outcome.durationMs,
          outcome.rowCount,
          outcome.truncated,
        );
      } else {
        const status =
          outcome.code === "TIMEOUT" ? "timeout" : outcome.code === "SQL_REJECTED" ? "rejected" : "db_error";
        auditQuery(connectionId, validation.sql, status, outcome.code, outcome.durationMs);
      }
      return outcome;
    },
  };
}
